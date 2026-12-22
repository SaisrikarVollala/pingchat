import { lookupUsersPresence, isGatewayAlive } from "@pingchat/redis";
import { inboxPrisma } from "./db/inboxPrisma";

// Map of active gateway streams: gatewayId -> gRPC ServerWritableStream
const gatewayStreams = new Map<string, any>();

export function registerGatewayStream(gatewayId: string, stream: any) {
  gatewayStreams.set(gatewayId, stream);
  console.log(`[delivery-worker] Registered stream for gateway ${gatewayId}. Total: ${gatewayStreams.size}`);
}

export function unregisterGatewayStream(gatewayId: string) {
  gatewayStreams.delete(gatewayId);
  console.log(`[delivery-worker] Unregistered stream for gateway ${gatewayId}. Total: ${gatewayStreams.size}`);
}

export interface DeliveryEventPayload {
  eventType: string;
  chatId: string;
  aggregateId: string;
  sequenceNumber: number;
  recipientUserIds: string[];
  excludeUserId?: string;
  payloadJson: string;
}

export async function handlePushEvent(req: DeliveryEventPayload) {
  const payload = JSON.parse(req.payloadJson);
  let deliveredCount = 0;

  const targetUserIds = req.recipientUserIds.filter(
    (uid) => !req.excludeUserId || uid !== req.excludeUserId
  );

  // 1. Write to Per-User Pending Inbox FIRST (for message.created) so each user gets their real offset.
  // Skip ephemeral real-time events (e.g. watermark.updated) — Postgres memberships holds source of truth.
  const userOffsets = new Map<string, number>();

  if (req.eventType === "message.created") {
    for (const userId of targetUserIds) {
      const assignedOffset = await inboxPrisma.$transaction(async (tx) => {
        // Idempotency guard: if this message was already written on a previous attempt,
        // reuse its offset instead of bumping user_inbox_cursor or failing with P2002.
        const existing = await tx.pendingInbox.findUnique({
          where: {
            userId_messageId: {
              userId,
              messageId: req.aggregateId,
            },
          },
          select: { offset: true },
        });
        if (existing) {
          return existing.offset;
        }

        const [{ last_offset }] = await tx.$queryRaw<
          Array<{ last_offset: number }>
        >`
          INSERT INTO "user_inbox_cursor" ("user_id", "last_offset")
          VALUES (${userId}, 1)
          ON CONFLICT ("user_id")
          DO UPDATE SET "last_offset" = "user_inbox_cursor"."last_offset" + 1
          RETURNING "last_offset"
        `;

        await tx.pendingInbox.create({
          data: {
            userId,
            offset: last_offset,
            chatId: req.chatId,
            messageId: req.aggregateId,
            sequenceNumber: req.sequenceNumber,
            payload,
          },
        });

        return last_offset;
      });

      userOffsets.set(userId, assignedOffset);
    }
  }

  // 2. Look up all active user presences from Redis routing directory
  const activePresences = await lookupUsersPresence(targetUserIds);

  for (const presence of activePresences) {
    // 3. Check if the gateway holding this user's socket is alive (via Gateway TTL Lease)
    const alive = await isGatewayAlive(presence.gatewayId);
    const stream = gatewayStreams.get(presence.gatewayId);

    if (alive && stream) {
      // 4. Push real-time event with that user's assigned PendingInbox offset
      const offset = userOffsets.get(presence.userId);
      const eventPayloadJson =
        offset !== undefined
          ? JSON.stringify({ ...payload, offset })
          : req.payloadJson;

      try {
        stream.write({
          type: req.eventType,
          chatId: req.chatId,
          sequenceNumber: req.sequenceNumber,
          targetSocketId: presence.socketId,
          targetUserId: presence.userId,
          payloadJson: eventPayloadJson,
        });
        deliveredCount++;
      } catch (err) {
        console.error(`[delivery-worker] Push to gateway ${presence.gatewayId} failed:`, err);
      }
    }
  }

  return { deliveredCount };
}

export async function handleSyncBacklog(
  userId: string,
  lastOffset: number,
  limit = 50
) {
  const pendingRows = await inboxPrisma.pendingInbox.findMany({
    where: {
      userId,
      offset: { gt: lastOffset },
    },
    orderBy: { offset: "asc" },
    take: limit + 1,
  });

  const hasMore = pendingRows.length > limit;
  const items = pendingRows.slice(0, limit).map((row) => ({
    offset: row.offset,
    messageId: row.messageId,
    chatId: row.chatId,
    sequenceNumber: row.sequenceNumber,
    payloadJson: JSON.stringify(row.payload),
    createdAt: row.createdAt.toISOString(),
  }));

  return { items, hasMore };
}

export async function handleAckDelivery(userId: string, offset: number) {
  // Deliver -> Ack -> Delete
  await inboxPrisma.pendingInbox.deleteMany({
    where: {
      userId,
      offset: { lte: offset },
    },
  });
}
