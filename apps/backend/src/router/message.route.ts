import { Router } from "express";
import {
  getMessages,
  getChats,
  createChat,
  createGroup,
  handleChatDetails,
  findUserId,
} from "../controller/message.controller";
import { authenticateToken } from "../middleware/auth.middleware";

const messageRouter = Router();

messageRouter.get("/chats", authenticateToken, getChats);
messageRouter.post("/chats/group", authenticateToken, createGroup);
messageRouter.post("/chat/User", authenticateToken, createChat);
messageRouter.get("/chats/:chatId/messages", authenticateToken, getMessages);
messageRouter.get("/chats/:chatId", authenticateToken, handleChatDetails);
messageRouter.post("/users/search", authenticateToken, findUserId);

export default messageRouter;
