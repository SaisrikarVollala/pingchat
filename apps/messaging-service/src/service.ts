import { chatDb } from "@pingchat/chat-db";

export type MessageType = "text" | "image" | "gif";

export interface SendMessageInput {
  chatId: string;
  senderId: string;
  clientMessageId: string;
  type: MessageType;
  body: string;
}

export interface UpdateMembershipWatermarkInput {
  chatId: string;
  userId: string;
  lastDeliveredSequenceNumber?: number;
  lastReadSequenceNumber?: number;
}

/**
 * Monotonically advances a member's delivered/read sequence watermarks.
 * Uses GREATEST(...) so out-of-order ACKs never regress a watermark.
 */
export async function updateMembershipWatermark(
  input: UpdateMembershipWatermarkInput
): Promise<string[]> {
  const delivered = input.lastDeliveredSequenceNumber ?? 0;
  const read = input.lastReadSequenceNumber ?? 0;

  if (delivered <= 0 && read <= 0) {
    return [];
  }

  await chatDb.$executeRaw`
    UPDATE "memberships"
    SET
      "lastDeliveredSequenceNumber" = GREATEST("lastDeliveredSequenceNumber", ${delivered}),
      "lastReadSequenceNumber" = GREATEST("lastReadSequenceNumber", ${read})
    WHERE "chatId" = ${input.chatId} AND "userId" = ${input.userId}
  `;

  const otherMembers = await chatDb.membership.findMany({
    where: {
      chatId: input.chatId,
      userId: { not: input.userId },
    },
    select: { userId: true },
  });

  return otherMembers.map((m) => m.userId);
}

const TX_MAX_WAIT_MS = Number(process.env.TX_MAX_WAIT_MS || 10000);
const TX_TIMEOUT_MS = Number(process.env.TX_TIMEOUT_MS || 15000);

export async function processSendMessage(input: SendMessageInput) {
  try {
    // Single local ACID transaction in PostgreSQL:
    // 1. Verify membership
    // 2. Increment chat.lastSequenceNumber
    // 3. Insert Message
    // 4. Update sender's membership watermarks
    // 5. Snapshot group members
    // 6. Insert Outbox row
    const result = await chatDb.$transaction(async (tx) => {
      const membership = await tx.membership.findUnique({
        where: {
          chatId_userId: {
            chatId: input.chatId,
            userId: input.senderId,
          },
        },
      });

      if (!membership) {
        throw new Error("Sender is not a member of this chat");
      }

      const updatedChat = await tx.chat.update({
        where: { id: input.chatId },
        data: {
          lastSequenceNumber: { increment: 1 },
        },
        select: { lastSequenceNumber: true },
      });

      const nextSequence = updatedChat.lastSequenceNumber;

      const message = await tx.message.create({
        data: {
          chatId: input.chatId,
          senderId: input.senderId,
          clientMessageId: input.clientMessageId,
          sequenceNumber: nextSequence,
          type: input.type,
          body: input.body,
        },
      });

      // Update sender's read and delivered sequence number
      await tx.membership.update({
        where: {
          chatId_userId: {
            chatId: input.chatId,
            userId: input.senderId,
          },
        },
        data: {
          lastDeliveredSequenceNumber: nextSequence,
          lastReadSequenceNumber: nextSequence,
        },
      });

      // Member snapshot for fan-out (embedded in Outbox event)
      const allMembers = await tx.membership.findMany({
        where: { chatId: input.chatId },
        select: { userId: true },
      });
      const recipientUserIds = allMembers.map((m) => m.userId);

      const payload = {
        id: message.id,
        chatId: message.chatId,
        senderId: message.senderId,
        clientMessageId: message.clientMessageId,
        sequenceNumber: message.sequenceNumber,
        type: message.type,
        body: message.body,
        createdAt: message.createdAt.toISOString(),
        recipientUserIds,
      };

      await tx.outbox.create({
        data: {
          messageId: message.id,
          recipientUserIds,
        },
      });

      return payload;
    }, {
      maxWait: TX_MAX_WAIT_MS,
      timeout: TX_TIMEOUT_MS,
    });

    return { message: result, duplicate: false };
  } catch (error: any) {
    // Direct Postgres idempotency: unique violation on (chatId, senderId, clientMessageId)
    // means this message was already committed — return the existing row with duplicate: true.
    if (error?.code === "P2002") {
      const existing = await chatDb.message.findUnique({
        where: {
          chatId_senderId_clientMessageId: {
            chatId: input.chatId,
            senderId: input.senderId,
            clientMessageId: input.clientMessageId,
          },
        },
      });

      if (existing) {
        return {
          message: {
            id: existing.id,
            chatId: existing.chatId,
            senderId: existing.senderId,
            clientMessageId: existing.clientMessageId,
            sequenceNumber: existing.sequenceNumber,
            type: existing.type,
            body: existing.body,
            createdAt: existing.createdAt.toISOString(),
          },
          duplicate: true,
        };
      }
    }
    throw error;
  }
}
