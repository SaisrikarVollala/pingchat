import { Server, Socket } from "socket.io";
import { parse } from "cookie";
import { z } from "zod";
import { verifyToken } from "../services/auth.service";
import { sendMessage } from "../services/message.service";
import { updateReceipt } from "../services/receipt.service";
import { ChatNotFoundError, ForbiddenError } from "../services/errors";
import { receiptSchema, sendMessageSchema } from "../validation/messagevalidation";
import { registerPresence, startHeartbeat, unregisterPresence } from "../realtime/presence";
import { publishToNode, subscribeToNode } from "../realtime/pubsub";
import { NodeMessage } from "../model/rediskeys";

type Ack = (response: unknown) => void;

function errorResponse(error: unknown) {
  if (error instanceof z.ZodError) return { success: false, error: "Validation failed" };
  if (error instanceof ForbiddenError) return { success: false, error: "Unauthorized" };
  if (error instanceof ChatNotFoundError) return { success: false, error: "Chat not found" };
  console.error("socket handler error:", error);
  return { success: false, error: "Failed to process request" };
}




export const initSocket = async (io: Server) => {
  const stopHeartbeat = await startHeartbeat();
  //retunrns the lifecycle state 
  //redis obj to subcirbe to the node events that connects nodes
  //relays to individual sockets 
  function relay(message: NodeMessage) {
    //messge for  current node over subscibed channel
    for (const socketId of message.socketIds) {
      //relay to all the connected clinets for every socket id in the message 

      const socket = io.of("/").sockets.get(socketId);
      if (!socket) continue;
      if (message.kind === "deliver") {
        socket.emit(message.type, message.payload);
      } else {
        socket.emit("session:replaced");
        //sends an event to the old browser session, notifying it that another login has replaced its session.
        socket.disconnect(true);
      }
    }
  };
  await subscribeToNode(relay);



  //for the auth middleware and settingup the clientid for multiple devices

  io.use(async (socket: Socket, next) => {
    try {
      const cookieHeader = socket.handshake.headers.cookie;
      if (!cookieHeader) return next(new Error("Missing cookie header"));

      const token = parse(cookieHeader).jwt;
      if (!token) return next(new Error("jwt cookie not found"));

      const payload = verifyToken(token);
      console.log(payload);
      if (!payload?._id) return next(new Error("Invalid token"));
      console.log(socket.handshake.query);
      const clientId = socket.handshake.auth?.clientId;
      //to identify the device and for authenticaion of device

      if (typeof clientId !== "string" || clientId.length < 8 || clientId.length > 100) {
        return next(new Error("clientId is required"));
      }
      //store in the data in  the socket.data obj

      socket.data.userId = payload._id;
      socket.data.clientId = clientId;
      next();
    } catch {
      next(new Error("Authentication failed"));
    }
  });

  io.on("connection", async (socket: Socket) => {
    const userId = socket.data.userId as string;
    const clientId = socket.data.clientId as string;

    socket.on("message:send", async (payload: unknown, ack?: Ack) => {
      try {
        const input = sendMessageSchema.parse(payload);
        const result = await sendMessage({ ...input, senderId: userId, clientId });
        //from the browser to the redis pubsub using sendMessage

        ack?.({ success: true, message: result.message, duplicate: result.duplicate });
        //give ack to the client that msg reached the server and client can conform
      } catch (error) {
        ack?.(errorResponse(error));
      }
    });

    socket.on("receipt:update", async (payload: unknown, ack?: Ack) => {
      try {
        const input = receiptSchema.parse(payload);
        await updateReceipt({ ...input, userId, clientId });
        ack?.({ success: true });
      } catch (error) {
        ack?.(errorResponse(error));
      }
    });

    socket.on("disconnect", () => {
      unregisterPresence(userId, clientId, socket.id).catch((error) =>
        console.error("presence cleanup failed:", error)
      );
    });

    try {
      const replaced = await registerPresence(userId, clientId, socket.id);
      const socketIdsByNode = new Map<string, string[]>();
      for (const entry of replaced) {
        const ids = socketIdsByNode.get(entry.nodeId) ?? [];
        ids.push(entry.socketId);
        socketIdsByNode.set(entry.nodeId, ids);
      }
      await Promise.all(
        [...socketIdsByNode].map(([targetNodeId, socketIds]) =>
          publishToNode(targetNodeId, { kind: "disconnect", socketIds })
        )
      );
    } catch (error) {
      console.error("presence registration failed:", error);
      socket.disconnect(true);
    }
  });

  //for lifecycle to stop the entire socket when shutdown
  return {
    async stop() {
      await stopHeartbeat();
      await Promise.all(
        [...io.sockets.sockets.values()].map((socket) =>
          unregisterPresence(socket.data.userId, socket.data.clientId, socket.id)
        )
      );
    },
  };
};



