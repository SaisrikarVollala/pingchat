import mongoose, { Types } from "mongoose";
import { Chat, Membership, Message, Outbox } from "../model";
import redis from "../config/redisClient";
import { redisKeys, redisTtl } from "../model/rediskeys";
import { isActiveMember } from "./membership.service";
import { ChatNotFoundError, ForbiddenError } from "./errors";

export type MessageType = "text" | "image" | "gif";

export type SendMessageInput = {
  chatId: string;
  senderId: string;
  clientId: string;
  clientMessageId: string;
  type: MessageType;
  body: string;
};

export type MessagePayload = {
  _id: string;
  chatId: string;
  senderId: string;
  clientId: string;
  clientMessageId: string;
  sequenceNumber: number;
  type: MessageType;
  body: string;
  createdAt: string;
};

export type MessageRecord = {
  _id: Types.ObjectId;
  chatId: Types.ObjectId;
  senderId: Types.ObjectId;
  clientId: string;
  clientMessageId: string;
  sequenceNumber: number;
  type: MessageType;
  body: string;
  createdAt: Date;
};

const PREVIEW_LENGTH = 100;
const DUPLICATE_KEY_ERROR = 11000;

export function toPayload(record: MessageRecord): MessagePayload {
  return {
    _id: record._id.toString(),
    chatId: record.chatId.toString(),
    senderId: record.senderId.toString(),
    clientId: record.clientId,
    clientMessageId: record.clientMessageId,
    sequenceNumber: record.sequenceNumber,
    type: record.type,
    body: record.body,
    createdAt: record.createdAt.toISOString(),
  };
}
//small wrapper to return clean data

function isDuplicateKeyError(error: unknown) {
  return (error as { code?: number })?.code === DUPLICATE_KEY_ERROR;
}

async function findExisting(input: SendMessageInput) {
  const record = await Message.findOne({
    chatId: input.chatId,
    clientId: input.clientId,
    clientMessageId: input.clientMessageId,
  }).lean<MessageRecord>();
  return record ? toPayload(record) : null;
}

async function persist(input: SendMessageInput) {
  //take the messagedata  and  inset it in mongo db and outbox and updates last read sequence and  and also return the message payloada 

  const session = await mongoose.startSession();
  try {
    let payload!: MessagePayload;

    await session.withTransaction(async () => {
      const chat = await Chat.findByIdAndUpdate(
        input.chatId,
        { $inc: { lastSequenceNumber: 1 } },
        { new: true, session }
      );
      if (!chat) throw new ChatNotFoundError("chat not found");

      const [message] = await Message.create(
        [
          {
            chatId: chat._id,
            senderId: input.senderId,
            clientId: input.clientId,
            clientMessageId: input.clientMessageId,
            sequenceNumber: chat.lastSequenceNumber,
            type: input.type,
            body: input.body,
          },
        ],
        { session }
      );
      payload = toPayload(message as unknown as MessageRecord);
      //update the current user reada  and delivered 
      await Membership.updateOne(
        { chatId: chat._id, userId: input.senderId },
        {
          $max: {
            lastReadSequenceNumber: chat.lastSequenceNumber,
            lastDeliveredSequenceNumber: chat.lastSequenceNumber,
          },
        },
        { session }
      );

      await Chat.updateOne(
        { _id: chat._id },
        {
          $set: {
            lastMessage: {
              messageId: message._id,
              senderId: message.senderId,
              type: input.type,
              body: input.type === "text" ? input.body.slice(0, PREVIEW_LENGTH) : input.body,
              sequenceNumber: chat.lastSequenceNumber,
              createdAt: payload.createdAt,
            },
          },
        },
        { session }
      );

      await Outbox.create(
        [
          {
            aggregateId: message._id,
            chatId: chat._id,
            eventType: "message.created",
            payload,
          },
        ],
        { session }
      );
    });

    return payload;
  } finally {
    await session.endSession();
  }
}

export async function sendMessage(input: SendMessageInput) {
  if (!(await isActiveMember(input.chatId, input.senderId))) {
    throw new ForbiddenError("not a member of this chat");
  }

  const idempotencyKey = redisKeys.idempotency(input.chatId, input.clientId, input.clientMessageId);
  //reutns `idem:${chatId}:${clientId}:${clientMessageId}`
  const claimed = await redis.set(idempotencyKey, "pending", "EX", redisTtl.idempotencySeconds, "NX");
  //returns false if alreday set as NX->set only if not exists


  if (!claimed) {
    const existing = await findExisting(input);
    //chek in db if exists  if it does send it is duplicate 
    if (existing) return { message: existing, duplicate: true };
  }

  try {
    const payload = await persist(input);
    await redis.set(idempotencyKey, payload._id, "EX", redisTtl.idempotencySeconds);
    return { message: payload, duplicate: false };
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      const existing = await findExisting(input);
      //if 2 req form the same device comes and hits  server one did not  commits and other is still in processing 
      if (existing) return { message: existing, duplicate: true };
    }
    await redis.del(idempotencyKey);
    //Deleting the key releases the claim after an unsuccessful attempt. Redis is a temporary coordination mechanism; MongoDB's unique index remains the durable guarantee against duplicate messages.
    throw error;
  }
}
