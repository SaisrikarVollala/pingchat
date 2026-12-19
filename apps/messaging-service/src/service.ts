import { redis, redisKeys, redisTtl } from "@pingchat/redis";
import { getSingleChatShard } from "@pingchat/chat-db";

export type MessageType = "text" | "image" | "gif";

export interface SendMessageInput {
  chatId: string;
  senderId: string;
  clientMessageId: string;
  type: MessageType;
  body: string;
}

let chatDbInstance: ReturnType<typeof getSingleChatShard> | null = null;
function getChatDb() {
  if (!chatDbInstance) {
    chatDbInstance = getSingleChatShard();
  }
  return chatDbInstance;
}

export async function processSendMessage(input: SendMessageInput) {
  const chatDb = getChatDb();
  const idempotencyKey = redisKeys.idempotency(input.chatId, input.senderId, input.clientMessageId);
  const claimed = await redis.set(idempotencyKey, "pending", "EX", redisTtl.idempotencySeconds, "NX");

  if (!claimed) {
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
    });

    await redis.set(idempotencyKey, result.id, "EX", redisTtl.idempotencySeconds);
    return { message: result, duplicate: false };
  } catch (error) {
    await redis.del(idempotencyKey);
    throw error;
  }
}
