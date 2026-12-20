import { randomUUID } from "crypto";
import { Request, Response } from "express";
import { chatDb } from "@pingchat/chat-db";
import {
  createDirectChatSchema,
  createGroupChatSchema,
  chatIdParamSchema,
  historyQuerySchema,
  presignUploadSchema,
  signDownloadSchema,
} from "../validation";
import { createSignedUpload, createSignedDownload } from "../lib/supabaseStorage";
import { usersPrisma } from "../db/usersPrisma";

function buildDirectKey(a: string, b: string) {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

export async function getChats(req: Request, res: Response) {
  try {
    const userId = req.auth._id;
    const memberships = await chatDb.membership.findMany({
      where: { userId },
      include: {
        chat: {
          include: {
            memberships: {
              where: { userId: { not: userId } },
              select: {
                userId: true,
                lastDeliveredSequenceNumber: true,
                lastReadSequenceNumber: true,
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
        .map((cm) => {
          const u = userMap.get(cm.userId);
          if (!u) return null;
          return {
            _id: u.id,
            username: u.username,
            lastDeliveredSequenceNumber: cm.lastDeliveredSequenceNumber,
            lastReadSequenceNumber: cm.lastReadSequenceNumber,
          };
        })
        .filter((u): u is NonNullable<typeof u> => Boolean(u));

      const minOtherDelivered =
        chat.memberships.length > 0
          ? Math.min(...chat.memberships.map((cm) => cm.lastDeliveredSequenceNumber))
          : 0;
      const minOtherRead =
        chat.memberships.length > 0
          ? Math.min(...chat.memberships.map((cm) => cm.lastReadSequenceNumber))
          : 0;

      return {
        _id: chat.id,
        type: chat.type,
        name: chat.name,
        avatarUrl: chat.avatarUrl,
        memberCount: chat.memberCount,
        lastSequenceNumber: chat.lastSequenceNumber,
        lastReadSequenceNumber: lastRead,
        otherLastDeliveredSequenceNumber: minOtherDelivered,
        otherLastReadSequenceNumber: minOtherRead,
        unreadCount: Math.max(0, chat.lastSequenceNumber - lastRead),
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

    let chat = await chatDb.chat.findUnique({
      where: { directKey },
      include: {
        memberships: {
          select: {
            userId: true,
            lastDeliveredSequenceNumber: true,
            lastReadSequenceNumber: true,
          },
        },
        messages: {
          orderBy: { sequenceNumber: "desc" },
          take: 1,
        },
      },
    });
    let created = false;

    if (!chat) {
      const chatId = randomUUID();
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
          include: {
            memberships: {
              select: {
                userId: true,
                lastDeliveredSequenceNumber: true,
                lastReadSequenceNumber: true,
              },
            },
            messages: {
              orderBy: { sequenceNumber: "desc" },
              take: 1,
            },
          },
        });
      });
      created = true;
    }

    const myMembership = chat.memberships.find((m) => m.userId === req.auth._id);
    const peerMembership = chat.memberships.find((m) => m.userId === peer.id);
    const lastMsg = chat.messages[0] || null;
    const lastRead = myMembership?.lastReadSequenceNumber ?? 0;

    return res.status(created ? 201 : 200).json({
      success: true,
      chat: {
        _id: chat.id,
        type: chat.type,
        name: chat.name,
        avatarUrl: chat.avatarUrl,
        memberCount: chat.memberCount,
        lastSequenceNumber: chat.lastSequenceNumber,
        lastReadSequenceNumber: lastRead,
        otherLastDeliveredSequenceNumber: peerMembership?.lastDeliveredSequenceNumber ?? 0,
        otherLastReadSequenceNumber: peerMembership?.lastReadSequenceNumber ?? 0,
        unreadCount: Math.max(0, chat.lastSequenceNumber - lastRead),
        participants: [
          {
            _id: peer.id,
            username: peer.username,
            lastDeliveredSequenceNumber: peerMembership?.lastDeliveredSequenceNumber ?? 0,
            lastReadSequenceNumber: peerMembership?.lastReadSequenceNumber ?? 0,
          },
        ],
        peer: {
          _id: peer.id,
          username: peer.username,
        },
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
      },
    });
  } catch (error: any) {
    return res.status(400).json({ success: false, error: error.message });
  }
}

export async function createGroup(req: Request, res: Response) {
  try {
    const { name, memberIds } = createGroupChatSchema.parse(req.body);
    const otherMemberIds = [...new Set(memberIds.filter((id) => id !== req.auth._id))];

    if (otherMemberIds.length === 0) {
      return res.status(400).json({
        success: false,
        error: "Select at least one other user to create a group",
      });
    }

    const validUsers = await usersPrisma.user.findMany({
      where: { id: { in: otherMemberIds } },
      select: { id: true, username: true },
    });

    if (validUsers.length !== otherMemberIds.length) {
      return res.status(400).json({
        success: false,
        error: "One or more selected users do not exist",
      });
    }

    const uniqueMembers = [req.auth._id, ...otherMemberIds];
    const chatId = randomUUID();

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

    const participants = validUsers.map((u) => ({
      _id: u.id,
      username: u.username,
      lastDeliveredSequenceNumber: 0,
      lastReadSequenceNumber: 0,
    }));

    return res.status(201).json({
      success: true,
      chat: {
        _id: chat.id,
        type: chat.type,
        name: chat.name,
        avatarUrl: chat.avatarUrl,
        memberCount: chat.memberCount,
        lastSequenceNumber: chat.lastSequenceNumber,
        lastReadSequenceNumber: 0,
        otherLastDeliveredSequenceNumber: 0,
        otherLastReadSequenceNumber: 0,
        unreadCount: 0,
        participants,
        peer: null,
        lastMessage: null,
        updatedAt: chat.updatedAt.toISOString(),
      },
    });
  } catch (error: any) {
    return res.status(400).json({ success: false, error: error.message });
  }
}

export async function getMessages(req: Request, res: Response) {
  try {
    const { chatId } = chatIdParamSchema.parse(req.params);
    const { before, after, limit } = historyQuerySchema.parse(req.query);

    const membership = await chatDb.membership.findUnique({
      where: {
        chatId_userId: {
          chatId,
          userId: req.auth._id,
        },
      },
      select: { id: true },
    });

    if (!membership) {
      return res.status(403).json({ success: false, error: "Not a member of this chat" });
    }

    const whereClause: any = { chatId };
    if (before) whereClause.sequenceNumber = { lt: before };
    if (after !== undefined) whereClause.sequenceNumber = { gt: after };

    const messages = await chatDb.message.findMany({
      where: whereClause,
      orderBy: { sequenceNumber: after !== undefined ? "asc" : "desc" },
      take: limit + 1,
    });

    const hasMore = messages.length > limit;
    const page = messages.slice(0, limit);
    if (after === undefined) page.reverse();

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

export async function listUsers(req: Request, res: Response) {
  try {
    const query = typeof req.query.q === "string" ? req.query.q.trim() : "";

    const users = await usersPrisma.user.findMany({
      where: {
        id: { not: req.auth._id },
        ...(query
          ? {
              username: { contains: query, mode: "insensitive" as const },
            }
          : {}),
      },
      select: { id: true, username: true },
      orderBy: { username: "asc" },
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

export async function findUsers(req: Request, res: Response) {
  try {
    const rawUsername = req.body?.username;
    const username = typeof rawUsername === "string" ? rawUsername.trim() : "";

    const users = await usersPrisma.user.findMany({
      where: {
        id: { not: req.auth._id },
        ...(username
          ? {
              username: { startsWith: username, mode: "insensitive" as const },
            }
          : {}),
      },
      select: { id: true, username: true },
      orderBy: { username: "asc" },
      take: username ? 20 : 100,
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

export async function createUploadUrl(req: Request, res: Response) {
  try {
    const { chatId } = chatIdParamSchema.parse(req.params);
    const { contentType } = presignUploadSchema.parse(req.body);

    const membership = await chatDb.membership.findUnique({
      where: {
        chatId_userId: {
          chatId,
          userId: req.auth._id,
        },
      },
      select: { id: true },
    });

    if (!membership) {
      return res.status(403).json({ success: false, error: "Not a member of this chat" });
    }

    const result = await createSignedUpload({ chatId, contentType });

    return res.json({
      success: true,
      ...result,
    });
  } catch (error: any) {
    console.error("[api-service] createUploadUrl error:", error);
    return res.status(400).json({ success: false, error: error.message });
  }
}

export async function createDownloadUrl(req: Request, res: Response) {
  try {
    const { chatId } = chatIdParamSchema.parse(req.params);
    const { objectKey } = signDownloadSchema.parse(req.body);

    if (!objectKey.startsWith(`chats/${chatId}/`)) {
      return res.status(403).json({ success: false, error: "Invalid object key for this chat" });
    }

    const membership = await chatDb.membership.findUnique({
      where: {
        chatId_userId: {
          chatId,
          userId: req.auth._id,
        },
      },
      select: { id: true },
    });

    if (!membership) {
      return res.status(403).json({ success: false, error: "Not a member of this chat" });
    }

    const result = await createSignedDownload(objectKey);

    return res.json({
      success: true,
      ...result,
    });
  } catch (error: any) {
    console.error("[api-service] createDownloadUrl error:", error);
    return res.status(400).json({ success: false, error: error.message });
  }
}
