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

  // 1. Look up all active user presences from Redis routing directory
  const activePresences = await lookupUsersPresence(targetUserIds);

  for (const presence of activePresences) {
    // 2. Check if the gateway holding this user's socket is alive (via Gateway TTL Lease)
    const alive = await isGatewayAlive(presence.gatewayId);
    const stream = gatewayStreams.get(presence.gatewayId);

    if (alive && stream) {
      // 3. Push real-time event directly down the gRPC server stream to that Gateway
      try {
        stream.write({
          type: req.eventType,
          chatId: req.chatId,
          sequenceNumber: req.sequenceNumber,
          targetSocketId: presence.socketId,
          targetUserId: presence.userId,
          payloadJson: req.payloadJson,
        });
        deliveredCount++;
      } catch (err) {
        console.error(`[delivery-worker] Push to gateway ${presence.gatewayId} failed:`, err);
      }
    }
  }

  // 4. Per-User Pending Inbox write for offline or catch-up delivery
  // Option B: Lock per-user cursor row via atomic upsert inside a transaction
  // so offsets are allocated and committed strictly in order with zero gaps.
  try {
    for (const userId of targetUserIds) {
      await inboxPrisma.$transaction(async (tx) => {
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
      });
    }
  } catch (error) {
    console.error("[delivery-worker] Error writing to pending inbox:", error);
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
