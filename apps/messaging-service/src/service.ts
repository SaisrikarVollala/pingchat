import { prisma, redis, redisKeys, redisTtl } from "@pingchat/db";
import { SendMessageInput, ReceiptInput } from "@pingchat/shared";

export async function processSendMessage(input: SendMessageInput) {
  const idempotencyKey = redisKeys.idempotency(input.chatId, input.clientId, input.clientMessageId);
  const claimed = await redis.set(idempotencyKey, "pending", "EX", redisTtl.idempotencySeconds, "NX");

  if (!claimed) {
    const existing = await prisma.message.findUnique({
      where: {
        chatId_clientId_clientMessageId: {
          chatId: input.chatId,
          clientId: input.clientId,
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
          clientId: existing.clientId,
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
    const result = await prisma.$transaction(async (tx) => {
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
          clientId: input.clientId,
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
        clientId: message.clientId,
        clientMessageId: message.clientMessageId,
        sequenceNumber: message.sequenceNumber,
        type: message.type,
        body: message.body,
        createdAt: message.createdAt.toISOString(),
        recipientUserIds,
      };

      await tx.outbox.create({
        data: {
          aggregateId: message.id,
          chatId: message.chatId,
          eventType: "message.created",
          payload,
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

export async function processUpdateReceipt(input: ReceiptInput) {
  const chat = await prisma.chat.findUnique({
    where: { id: input.chatId },
    select: { lastSequenceNumber: true },
  });

  if (!chat) throw new Error("Chat not found");

  const validSequence = Math.min(input.sequenceNumber, chat.lastSequenceNumber);

  await prisma.$transaction(async (tx) => {
    const dataToUpdate: Record<string, number> = {
      lastDeliveredSequenceNumber: validSequence,
    };
    if (input.kind === "read") {
      dataToUpdate.lastReadSequenceNumber = validSequence;
    }

    await tx.membership.update({
      where: {
        chatId_userId: {
          chatId: input.chatId,
          userId: input.userId,
        },
      },
      data: dataToUpdate,
    });

    const members = await tx.membership.findMany({
      where: { chatId: input.chatId },
      select: { userId: true },
    });

    await tx.outbox.create({
      data: {
        aggregateId: input.chatId,
        chatId: input.chatId,
        eventType: "receipt.updated",
        payload: {
          chatId: input.chatId,
          userId: input.userId,
          kind: input.kind,
          sequenceNumber: validSequence,
          excludeClientId: input.clientId,
          recipientUserIds: members.map((m) => m.userId),
        },
      },
    });
  });
}
