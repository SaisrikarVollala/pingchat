import mongoose, { Types } from "mongoose";
import { Chat, Membership, Outbox, User, buildDirectKey } from "../model";
import { findOnlineUsers } from "../realtime/presence";
import { ValidationError, ChatNotFoundError } from "./errors";

const DUPLICATE_KEY_ERROR = 11000;

type ChatRecord = {
  _id: Types.ObjectId;
  type: "direct" | "group";
  name?: string | null;
  avatarUrl?: string | null;
  createdBy: Types.ObjectId;
  memberCount: number;
  lastSequenceNumber: number;
  lastMessage?: {
    messageId?: Types.ObjectId | null;
    senderId?: Types.ObjectId | null;
    type?: string | null;
    body?: string | null;
    sequenceNumber?: number | null;
    createdAt?: Date | null;
  } | null;
  createdAt: Date;
  updatedAt: Date;
};

type MembershipRecord = {
  chatId: Types.ObjectId;
  userId: Types.ObjectId;
  lastDeliveredSequenceNumber: number;
  lastReadSequenceNumber: number;
};

type UserRecord = {
  _id: Types.ObjectId;
  username: string;
  displayName: string;
  avatarUrl?: string | null;
};



function toUserSummary(user: UserRecord) {
  return {
    _id: user._id.toString(),
    username: user.username,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl || null,
  };
}

function toChatSummary(chat: ChatRecord) {
  const last = chat.lastMessage;
  return {
    _id: chat._id.toString(),
    type: chat.type,
    name: chat.name ?? null,
    avatarUrl: chat.avatarUrl ?? null,
    memberCount: chat.memberCount,
    lastSequenceNumber: chat.lastSequenceNumber,
    lastMessage:
      last && last.messageId
        ? {
            messageId: last.messageId.toString(),
            senderId: last.senderId?.toString() ?? null,
            type: last.type ?? null,
            body: last.body ?? null,
            sequenceNumber: last.sequenceNumber ?? null,
            createdAt: last.createdAt?.toISOString() ?? null,
          }
        : null,
    updatedAt: chat.updatedAt.toISOString(),
  };
}

async function insertChat(
  fields: { type: "direct" | "group"; directKey?: string; name?: string; createdBy: string },
  memberIds: string[]
) {
  const session = await mongoose.startSession();
  try {
    let chatId!: string;
    await session.withTransaction(async () => {
      const [chat] = await Chat.create([{ ...fields, memberCount: memberIds.length }], { session });
      chatId = chat._id.toString();

      await Membership.insertMany(
        memberIds.map((userId) => ({ chatId: chat._id, userId })),
        { session }
      );

      await Outbox.create(
        [
          {
            aggregateId: chat._id,
            chatId: chat._id,
            eventType: "chat.updated",
            payload: { reason: "created", chatId },
          },
        ],
        { session }
      );
    });
    return chatId;
  } finally {
    await session.endSession();
  }
}

export async function createDirectChat(creatorId: string, peerId: string) {
  if (creatorId === peerId) throw new ValidationError("cannot create a chat with yourself");

  const directKey = buildDirectKey(creatorId, peerId);
  const findExisting = () => Chat.findOne({ directKey }).select("_id").lean();

  const existing = await findExisting();
  if (existing) return { chatId: existing._id.toString(), created: false };

  try {
    const chatId = await insertChat({ type: "direct", directKey, createdBy: creatorId }, [
      creatorId,
      peerId,
    ]);
    return { chatId, created: true };
  } catch (error) {
    if ((error as { code?: number })?.code !== DUPLICATE_KEY_ERROR) throw error;
    const raced = await findExisting();
    if (!raced) throw error;
    return { chatId: raced._id.toString(), created: false };
  }
}

export async function createGroupChat(input: { creatorId: string; name: string; memberIds: string[] }) {
  const memberIds = [...new Set(input.memberIds)].filter((id) => id !== input.creatorId);
  if (memberIds.length === 0) throw new ValidationError("a group needs at least one other member");

  const found = await User.countDocuments({ _id: { $in: memberIds } });
  if (found !== memberIds.length) throw new ValidationError("one or more users do not exist");

  return insertChat({ type: "group", name: input.name, createdBy: input.creatorId }, [
    input.creatorId,
    ...memberIds,
  ]);
}

async function buildListItems(
  userId: string,
  chats: ChatRecord[],
  ownByChat: Map<string, MembershipRecord>
) {
  const directIds = chats.filter((chat) => chat.type === "direct").map((chat) => chat._id);
  const peerByChat = new Map<
    string,
    ReturnType<typeof toUserSummary> & {
      lastDeliveredSequenceNumber: number;
      lastReadSequenceNumber: number;
    }
  >();
  let online = new Set<string>();

  if (directIds.length > 0) {
    //to find the peer membershipsdocs by chatid shared between our user and the other
    const peerMemberships = await Membership.find({ chatId: { $in: directIds }, userId: { $ne: userId } })
      .select("chatId userId lastDeliveredSequenceNumber lastReadSequenceNumber")
      .lean<MembershipRecord[]>();
    //to get the peer details like profile pic and name
    const peers = await User.find({ _id: { $in: peerMemberships.map((membership) => membership.userId) } })
      .select("username displayName avatarUrl")
      .lean<UserRecord[]>();
    //create a maping of otheruser id to otheruserdoc
    const usersById = new Map(peers.map((peer) => [peer._id.toString(), peer]));
    online = await findOnlineUsers(peerMemberships.map((membership) => membership.userId.toString()));
    //find all the online users direct chat using extracted peers from  common chatid

    for (const membership of peerMemberships) {
      const peer = usersById.get(membership.userId.toString());
      //retrive peer info
      if (!peer) continue;
      peerByChat.set(membership.chatId.toString(), {
        ...toUserSummary(peer),
        lastDeliveredSequenceNumber: membership.lastDeliveredSequenceNumber,
        lastReadSequenceNumber: membership.lastReadSequenceNumber,
      });
    }
  }

  return chats.map((chat) => {
    const lastRead = ownByChat.get(chat._id.toString())?.lastReadSequenceNumber ?? 0;
    const peer = peerByChat.get(chat._id.toString()) ?? null;
    return {
      ...toChatSummary(chat),
      peer,
      isOnline: peer ? online.has(peer._id) : false,
      lastReadSequenceNumber: lastRead,
      unreadCount: Math.max(0, chat.lastSequenceNumber - lastRead),
    };
  });
}

export async function listChats(userId: string) {
  //find all the membership docs in which user is part all the membership docs with differnt chat id

  const memberships = await Membership.find({ userId })
    .select("chatId lastReadSequenceNumber")
    .lean<MembershipRecord[]>();
  if (memberships.length === 0) return [];

  const ownByChat = new Map(memberships.map((membership) => [membership.chatId.toString(), membership]));
  //<chatid,membership>>
  const chats = await Chat.find({ _id: { $in: memberships.map((membership) => membership.chatId) } })
    .sort({ updatedAt: -1 })
    .lean<ChatRecord[]>();
  //all chats in sorted order of recent 
  return buildListItems(userId, chats, ownByChat);
}



export async function getChatListItem(userId: string, chatId: string) {
  const own = await Membership.findOne({ chatId, userId }).lean<MembershipRecord>();
  if (!own) throw new ChatNotFoundError("chat not found");

  const chat = await Chat.findById(chatId).lean<ChatRecord>();
  if (!chat) throw new ChatNotFoundError("chat not found");

  const [item] = await buildListItems(userId, [chat], new Map([[chatId, own]]));
  return item;
}

export async function getChatDetails(chatId: string, userId: string) {
  const chat = await getChatListItem(userId, chatId);

  const memberships = await Membership.find({ chatId }).lean<MembershipRecord[]>();
  const users = await User.find({ _id: { $in: memberships.map((membership) => membership.userId) } })
    .select("username displayName avatarUrl")
    .lean<UserRecord[]>();
  const usersById = new Map(users.map((user) => [user._id.toString(), user]));

  return {
    chat,
    members: memberships.flatMap((membership) => {
      const user = usersById.get(membership.userId.toString());
      return user
        ? [
            {
              ...toUserSummary(user),
              lastDeliveredSequenceNumber: membership.lastDeliveredSequenceNumber,
              lastReadSequenceNumber: membership.lastReadSequenceNumber,
            },
          ]
        : [];
    }),
  };
}
