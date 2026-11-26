import { Request, Response } from "express";
import { prisma } from "@pingchat/db";
import {
  createDirectChatSchema,
  createGroupChatSchema,
  chatIdParamSchema,
  historyQuerySchema,
} from "@pingchat/shared";

function buildDirectKey(a: string, b: string) {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

export async function getChats(req: Request, res: Response) {
  try {
    const userId = req.auth._id;

    const memberships = await prisma.membership.findMany({
      where: { userId },
      include: {
        chat: {
          include: {
            memberships: {
              where: { userId: { not: userId } },
              include: {
                user: {
                  select: { id: true, username: true, displayName: true, avatarUrl: true },
                },
              },
            },
            messages: {
              orderBy: { sequenceNumber: "desc" },
              take: 1,
            },
          },
        },
      },
      orderBy: { chat: { updatedAt: "desc" } },
    });

    const chats = memberships.map((m) => {
      const chat = m.chat;
      const lastMsg = chat.messages[0] || null;
      const peer = chat.type === "direct" && chat.memberships[0] ? chat.memberships[0].user : null;
      const lastRead = m.lastReadSequenceNumber;

      return {
        _id: chat.id,
        type: chat.type,
        name: chat.name,
        avatarUrl: chat.avatarUrl,
        memberCount: chat.memberCount,
        lastSequenceNumber: chat.lastSequenceNumber,
        lastReadSequenceNumber: lastRead,
        unreadCount: Math.max(0, chat.lastSequenceNumber - lastRead),
        peer: peer
          ? {
              _id: peer.id,
              username: peer.username,
              displayName: peer.displayName,
              avatarUrl: peer.avatarUrl,
            }
          : null,
        lastMessage: lastMsg
          ? {
              messageId: lastMsg.id,
              senderId: lastMsg.senderId,
              type: lastMsg.type,
              body: lastMsg.body,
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
    const peer = await prisma.user.findUnique({
      where: { username: otherUserName },
      select: { id: true, username: true, displayName: true, avatarUrl: true },
    });

    if (!peer) {
      return res.status(404).json({ success: false, error: "User not found" });
    }

    if (peer.id === req.auth._id) {
      return res.status(400).json({ success: false, error: "Cannot create chat with yourself" });
    }

    const directKey = buildDirectKey(req.auth._id, peer.id);

    let chat = await prisma.chat.findUnique({ where: { directKey } });
    let created = false;

    if (!chat) {
      chat = await prisma.$transaction(async (tx) => {
        const newChat = await tx.chat.create({
          data: {
            type: "direct",
            directKey,
            createdById: req.auth._id,
            memberCount: 2,
            memberships: {
              create: [{ userId: req.auth._id }, { userId: peer.id }],
            },
          },
        });
        return newChat;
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
          displayName: peer.displayName,
          avatarUrl: peer.avatarUrl,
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

    const chat = await prisma.chat.create({
      data: {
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

    const whereClause: any = { chatId };
    if (before) whereClause.sequenceNumber = { lt: before };
    if (after) whereClause.sequenceNumber = { gt: after };

    const messages = await prisma.message.findMany({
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
        clientId: m.clientId,
        clientMessageId: m.clientMessageId,
        sequenceNumber: m.sequenceNumber,
        type: m.type,
        body: m.body,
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

    const users = await prisma.user.findMany({
      where: {
        username: { startsWith: username.trim(), mode: "insensitive" },
        id: { not: req.auth._id },
      },
      select: { id: true, username: true, displayName: true, avatarUrl: true },
      take: 10,
    });

    return res.json({
      success: true,
      users: users.map((u) => ({
        _id: u.id,
        username: u.username,
        displayName: u.displayName,
        avatarUrl: u.avatarUrl,
      })),
      count: users.length,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, error: error.message });
  }
}
