import { randomUUID } from "crypto";
import { Request, Response } from "express";
import { lookupUsersPresence } from "@pingchat/redis";
import { getChatShard, getAllChatShards } from "@pingchat/chat-db";
import {
  createDirectChatSchema,
  createGroupChatSchema,
  chatIdParamSchema,
  historyQuerySchema,
} from "../validation";
import { usersPrisma } from "../db/usersPrisma";

function buildDirectKey(a: string, b: string) {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

export async function getChats(req: Request, res: Response) {
  try {
    const userId = req.auth._id;
    const shards = getAllChatShards();

    const shardResults = await Promise.all(
      shards.map((chatDb) =>
        chatDb.membership.findMany({
          where: { userId },
          include: {
            chat: {
              include: {
                memberships: {
                  where: { userId: { not: userId } },
                  select: { userId: true },
                },
                messages: {
                  orderBy: { sequenceNumber: "desc" },
                  take: 1,
                },
              },
            },
          },
          orderBy: { chat: { updatedAt: "desc" } },
        })
      )
    );

    const memberships = shardResults
      .flat()
      .sort((a, b) => b.chat.updatedAt.getTime() - a.chat.updatedAt.getTime());

    // Hydrate user profiles from the separated Users DB
    const otherUserIds = [
      ...new Set(
        memberships.flatMap((m) => m.chat.memberships.map((cm) => cm.userId))
      ),
    ];

    const users =
      otherUserIds.length > 0
        ? await usersPrisma.user.findMany({
            where: { id: { in: otherUserIds } },
            select: { id: true, username: true },
          })
        : [];
    const userMap = new Map(users.map((u) => [u.id, u]));

    const peerIds = memberships
      .filter((m) => m.chat.type === "direct" && m.chat.memberships[0])
      .map((m) => m.chat.memberships[0].userId);
    const onlinePresences = await lookupUsersPresence(peerIds);
    const onlineSet = new Set(onlinePresences.map((p) => p.userId));

    const chats = memberships.map((m) => {
      const chat = m.chat;
      const lastMsg = chat.messages[0] || null;
      const peerMember =
        chat.type === "direct" && chat.memberships[0]
          ? chat.memberships[0]
          : null;
      const peer = peerMember ? userMap.get(peerMember.userId) ?? null : null;
      const lastRead = m.lastReadSequenceNumber;
      const participants = chat.memberships
        .map((cm) => userMap.get(cm.userId))
        .filter((u): u is { id: string; username: string } => Boolean(u))
        .map((u) => ({
          _id: u.id,
          username: u.username,
        }));

      return {
        _id: chat.id,
        type: chat.type,
        name: chat.name,
        avatarUrl: chat.avatarUrl,
        memberCount: chat.memberCount,
        lastSequenceNumber: chat.lastSequenceNumber,
        lastReadSequenceNumber: lastRead,
        unreadCount: Math.max(0, chat.lastSequenceNumber - lastRead),
        isOnline: peer ? onlineSet.has(peer.id) : false,
        participants,
        peer: peer
          ? {
              _id: peer.id,
              username: peer.username,
            }
          : null,
        lastMessage: lastMsg
          ? {
              messageId: lastMsg.id,
              senderId: lastMsg.senderId,
              type: lastMsg.type,
              body: lastMsg.body,
              content: lastMsg.body,
              sequenceNumber: lastMsg.sequenceNumber,
              createdAt: lastMsg.createdAt.toISOString(),
            }
          : null,
        updatedAt: chat.updatedAt.toISOString(),
      };
    });

    return res.json({ success: true, chats });
  } catch (error: any) {
    return res.status(500).json({ success: false, error: error.message });
  }
}

export async function createChat(req: Request, res: Response) {
  try {
    const { otherUserName } = createDirectChatSchema.parse(req.body);
    const peer = await usersPrisma.user.findUnique({
      where: { username: otherUserName },
      select: { id: true, username: true },
    });

    if (!peer) {
      return res.status(404).json({ success: false, error: "User not found" });
    }

    if (peer.id === req.auth._id) {
      return res.status(400).json({ success: false, error: "Cannot create chat with yourself" });
    }

    const directKey = buildDirectKey(req.auth._id, peer.id);

    const existingMatches = await Promise.all(
      getAllChatShards().map((chatDb) =>
        chatDb.chat.findUnique({ where: { directKey } })
      )
    );
    let chat = existingMatches.find((c) => c !== null) ?? null;
    let created = false;

    if (!chat) {
      const chatId = randomUUID();
      const chatDb = getChatShard(chatId);
      chat = await chatDb.$transaction(async (tx) => {
        return tx.chat.create({
          data: {
            id: chatId,
            type: "direct",
            directKey,
            createdById: req.auth._id,
            memberCount: 2,
            memberships: {
              create: [{ userId: req.auth._id }, { userId: peer.id }],
            },
          },
        });
      });
      created = true;
    }

    return res.status(created ? 201 : 200).json({
      success: true,
      chat: {
        _id: chat.id,
        type: chat.type,
        peer: {
          _id: peer.id,
          username: peer.username,
        },
      },
    });
  } catch (error: any) {
    return res.status(400).json({ success: false, error: error.message });
  }
}

export async function createGroup(req: Request, res: Response) {
  try {
    const { name, memberIds } = createGroupChatSchema.parse(req.body);
    const uniqueMembers = [...new Set([req.auth._id, ...memberIds])];
    const chatId = randomUUID();
    const chatDb = getChatShard(chatId);

    const chat = await chatDb.chat.create({
      data: {
        id: chatId,
        type: "group",
        name,
        createdById: req.auth._id,
        memberCount: uniqueMembers.length,
        memberships: {
          create: uniqueMembers.map((userId) => ({ userId })),
        },
      },
    });

    return res.status(201).json({ success: true, chat });
  } catch (error: any) {
    return res.status(400).json({ success: false, error: error.message });
  }
}

export async function getMessages(req: Request, res: Response) {
  try {
    const { chatId } = chatIdParamSchema.parse(req.params);
    const { before, after, limit } = historyQuerySchema.parse(req.query);
    const chatDb = getChatShard(chatId);

    const whereClause: any = { chatId };
    if (before) whereClause.sequenceNumber = { lt: before };
    if (after) whereClause.sequenceNumber = { gt: after };

    const messages = await chatDb.message.findMany({
      where: whereClause,
      orderBy: { sequenceNumber: after ? "asc" : "desc" },
      take: limit + 1,
    });

    const hasMore = messages.length > limit;
    const page = messages.slice(0, limit);
    if (!after) page.reverse();

    return res.json({
      success: true,
      messages: page.map((m) => ({
        _id: m.id,
        chatId: m.chatId,
        senderId: m.senderId,
        clientMessageId: m.clientMessageId,
        sequenceNumber: m.sequenceNumber,
        type: m.type,
        body: m.body,
        content: m.body,
        createdAt: m.createdAt.toISOString(),
      })),
      hasMore,
    });
  } catch (error: any) {
    return res.status(400).json({ success: false, error: error.message });
  }
}

export async function findUsers(req: Request, res: Response) {
  try {
    const { username } = req.body;
    if (!username || typeof username !== "string") {
      return res.status(400).json({ success: false, message: "Search query required" });
    }

    const users = await usersPrisma.user.findMany({
      where: {
        username: { startsWith: username.trim(), mode: "insensitive" },
        id: { not: req.auth._id },
      },
      select: { id: true, username: true },
      take: 10,
    });

    return res.json({
      success: true,
      users: users.map((u) => ({
        _id: u.id,
        username: u.username,
      })),
      count: users.length,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, error: error.message });
  }
}
