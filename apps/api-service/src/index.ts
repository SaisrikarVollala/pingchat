import "dotenv/config";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";

import { handleRegister, handleLogin, handleLogout, checkAuth } from "./controllers/auth.controller";
import {
  getChats,
  createChat,
  createGroup,
  getMessages,
  findUsers,
  listUsers,
  createUploadUrl,
  createDownloadUrl,
} from "./controllers/chat.controller";
import { authenticateToken } from "./middlewares/auth.middleware";

const app = express();
const PORT = process.env.API_PORT || 5000;
const CLIENT_URL = process.env.CLIENT_URL;
if (!CLIENT_URL) {
  throw new Error("CLIENT_URL environment variable is required");
}

app.use(
  cors({
    origin: CLIENT_URL,
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE"],
  })
);
app.use(cookieParser());
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));

// Auth Routes
app.post("/api/auth/register", handleRegister);
app.post("/api/auth/login", handleLogin);
app.post("/api/auth/logout", handleLogout);
app.get("/api/auth/check", authenticateToken, checkAuth);


app.get("/api/chats", authenticateToken, getChats);
app.post("/api/chat/User", authenticateToken, createChat);
app.post("/api/chats/group", authenticateToken, createGroup);
app.get("/api/chats/:chatId/messages", authenticateToken, getMessages);
app.post("/api/chats/:chatId/upload-url", authenticateToken, createUploadUrl);
app.post("/api/chats/:chatId/download-url", authenticateToken, createDownloadUrl);
app.get("/api/users", authenticateToken, listUsers);
app.post("/api/users/search", authenticateToken, findUsers);

app.get("/", (req, res) => {
  res.send("PingChat API Service (PostgreSQL) is running");
});

app.listen(PORT, () => {
  console.log(`[api-service] REST API listening on port ${PORT}`);
});
