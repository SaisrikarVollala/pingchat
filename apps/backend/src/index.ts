import express, { Request, Response } from "express";
import authRoutes from "./router/auth.route";
import cookieParser from "cookie-parser";
import connectDB from "./config/db.config";
import http from "http";
import { Env } from "./config/env";
import cors from "cors";
import { redisConnect } from "./config/redisClient";
import messageRouter from "./router/message.route";
import userRouter from "./router/user.route";
import { initSocket } from "./controller/socket.controller";
import { startOutboxRelay } from "./realtime/outbox.relay";
import { Server } from "socket.io";
import mongoose from "mongoose";

const app = express();
export const httpserver = http.createServer(app);

app.use(
  cors({
    origin: Env.CLIENT_URL,
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE"],
  })
);
app.use(cookieParser());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use("/api/auth", authRoutes);
app.use("/api", messageRouter);
app.use("/api/user", userRouter);
app.get("/", (req: Request, res: Response) => {
  res.send("API is running...");
});

const io = new Server(httpserver, {
  cors: {
    origin: Env.CLIENT_URL,
    methods: ["GET", "POST"],
    credentials: true,
  },
  pingTimeout: 30000,
  pingInterval: 25000,
});

async function main() {
  await connectDB();
  await redisConnect();
  console.log("Redis connected successfully");

  const gateway = await initSocket(io);
  //for stoping the sockets and maintaing  the life cycle
  const relay = Env.RUN_OUTBOX_RELAY === "true" ? startOutboxRelay() : undefined;

  httpserver.listen(Env.PORT, () => {
    console.log(`Server running at ${Env.PORT}`);
  });

  const shutdown = async () => {
    await relay?.stop();
    await gateway.stop();
    io.close();
    await mongoose.disconnect();
    process.exit(0);
  };
  //closing all the processes 


  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  //gracefuls shutdown
  
}

main().catch((error) => {
  console.error("Failed to start server:", error);
  process.exit(1);
});
