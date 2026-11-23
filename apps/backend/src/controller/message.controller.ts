import { Request, Response } from "express";
import { User } from "../model";
import {
  createDirectChat,
  createGroupChat,
  getChatDetails,
  getChatListItem,
  listChats,
} from "../services/chat.service";
import { getMessages as loadMessages } from "../services/history.service";
import {
  chatIdParamSchema,
  createDirectChatSchema,
  createGroupChatSchema,
  historyQuerySchema,
} from "../validation/messagevalidation";
import { respondError } from "./helpers";

export const getChats = async (req: Request, res: Response) => {
  try {
    const chats = await listChats(req.auth._id);
    res.json({ success: true, chats });
  } catch (error) {
    respondError(res, error);
  }
};

export const createChat = async (req: Request, res: Response) => {
  try {
    const { otherUserName } = createDirectChatSchema.parse(req.body);
    const peer = await User.findOne({ username: otherUserName }).select("_id").lean();
    if (!peer) {
      return res.status(404).json({ success: false, error: "User not found" });
    }

    const { chatId, created } = await createDirectChat(req.auth._id, peer._id.toString());
    const chat = await getChatListItem(req.auth._id, chatId);
    res.status(created ? 201 : 200).json({ success: true, chat });
  } catch (error) {
    respondError(res, error);
  }
};

export const createGroup = async (req: Request, res: Response) => {
  try {
    const { name, memberIds } = createGroupChatSchema.parse(req.body);
    const chatId = await createGroupChat({ creatorId: req.auth._id, name, memberIds });
    const chat = await getChatListItem(req.auth._id, chatId);
    res.status(201).json({ success: true, chat });
  } catch (error) {
    respondError(res, error);
  }
};

export const getMessages = async (req: Request, res: Response) => {
  try {
    const { chatId } = chatIdParamSchema.parse(req.params);
    const { before, after, limit } = historyQuerySchema.parse(req.query);
    const result = await loadMessages({ chatId, userId: req.auth._id, before, after, limit });
    res.json({ success: true, ...result });
  } catch (error) {
    respondError(res, error);
  }
};

export const handleChatDetails = async (req: Request, res: Response) => {
  try {
    const { chatId } = chatIdParamSchema.parse(req.params);
    const details = await getChatDetails(chatId, req.auth._id);
    res.json({ success: true, ...details });
  } catch (error) {
    respondError(res, error);
  }
};

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const findUserId = async (req: Request, res: Response) => {
  try {
    const { username } = req.body;

    if (typeof username !== "string" || username.trim().length === 0) {
      return res.json({ success: false, message: "Search query is required" });
    }

    const users = await User.find({
      username: { $regex: `^${escapeRegex(username.trim())}`, $options: "i" },
      _id: { $ne: req.auth._id },
    })
      .select("_id username avatarUrl displayName")
      .limit(10)
      .lean();

    if (!users.length) {
      return res.json({ success: false, message: "No users found" });
    }

    return res.status(200).json({
      success: true,
      users: users.map((user) => ({
        _id: user._id.toString(),
        username: user.username,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl || undefined,
      })),
      count: users.length,
    });
  } catch (error) {
    console.error("Search user error:", error);
    return res.status(500).json({ success: false, error: "Failed to search user" });
  }
};
