import { Server, Socket } from "socket.io";
import { parse } from "cookie";
import jwt from "jsonwebtoken";
import {
  registerUserPresence,
  unregisterUserPresence,
  renewGatewayLease,
  removeGatewayLease,
} from "@pingchat/redis";
import { grpc, loadMessagingPackage, loadDeliveryPackage } from "@pingchat/proto";
import { sendMessageSchema, syncSchema } from "./validation";

const MESSAGING_TARGET = process.env.MESSAGING_GRPC_TARGET || "localhost:50051";
const DELIVERY_TARGET = process.env.DELIVERY_GRPC_TARGET || "localhost:50052";
const GATEWAY_HOST = process.env.GATEWAY_HOST || "localhost";
const GATEWAY_PORT = Number(process.env.GATEWAY_PORT || 3001);
const rawJwtSecret = process.env.JWT_SECRET;
if (!rawJwtSecret) {
  throw new Error("JWT_SECRET environment variable is required");
}
const JWT_SECRET: string = rawJwtSecret;

// Load gRPC clients
const messagingPackage = loadMessagingPackage();
const deliveryPackage = loadDeliveryPackage();

const messagingClient = new messagingPackage.MessagingService(
  MESSAGING_TARGET,
  grpc.credentials.createInsecure()
);

const deliveryClient = new deliveryPackage.DeliveryService(
  DELIVERY_TARGET,
  grpc.credentials.createInsecure()
);

export async function setupGatewaySocket(io: Server, gatewayId: string) {
  // 1. Gateway Lease: Periodically renew short-TTL lease in Redis
  const leaseInterval = setInterval(() => {
    void renewGatewayLease(gatewayId, GATEWAY_HOST, GATEWAY_PORT);
  }, 5000);
  await renewGatewayLease(gatewayId, GATEWAY_HOST, GATEWAY_PORT);

  // 2. Subscribe to Delivery Worker via gRPC server stream
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  function scheduleReconnect() {
    if (stopped || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connectDeliveryStream();
    }, 3000);
  }

  function connectDeliveryStream() {
    if (stopped) return;
    console.log(`[gateway] Connecting to delivery-worker at ${DELIVERY_TARGET}...`);
    const stream = deliveryClient.SubscribeGateway({ gatewayId });

    stream.on("data", (event: any) => {
      // Incoming push from delivery-worker for a user on this gateway
      const targetSocket = io.sockets.sockets.get(event.targetSocketId);
      if (targetSocket) {
        try {
          const payload = JSON.parse(event.payloadJson);
          targetSocket.emit(event.type, payload);
        } catch {
          targetSocket.emit(event.type, event.payloadJson);
        }
      }
    });

    stream.on("error", (err: any) => {
      console.error("[gateway] Delivery stream error. Reconnecting in 3s...", err?.message);
      scheduleReconnect();
    });

    stream.on("end", () => {
      console.log("[gateway] Delivery stream closed. Reconnecting in 3s...");
      scheduleReconnect();
    });
  }

  connectDeliveryStream();

  // 3. Socket.io Authentication Handshake (JWT -> userId)
  io.use(async (socket: Socket, next) => {
    try {
      const cookieHeader = socket.handshake.headers.cookie;
      let token = socket.handshake.auth?.token;

      if (!token && cookieHeader) {
        token = parse(cookieHeader).jwt;
      }

      if (!token) {
        return next(new Error("Authentication failed: No token provided"));
      }

      const decoded = jwt.verify(token, JWT_SECRET) as any;
      if (!decoded?._id) {
        return next(new Error("Authentication failed: Invalid token"));
      }

      socket.data.userId = decoded._id;
      next();
    } catch {
      next(new Error("Authentication failed"));
    }
  });

  // 4. Socket Connection Handling
  io.on("connection", async (socket: Socket) => {
    const userId = socket.data.userId as string;

    // Register active user in Redis routing directory
    await registerUserPresence({
      userId,
      gatewayId,
      socketId: socket.id,
    });

    // Inbound Message: Forward to messaging-service via gRPC
    socket.on("message:send", (payload: unknown, ack?: (res: any) => void) => {
      try {
        const input = sendMessageSchema.parse(payload);

        messagingClient.SendMessage(
          {
            chatId: input.chatId,
            senderId: userId,
            clientMessageId: input.clientMessageId,
            type: input.type,
            body: input.body,
          },
          (err: any, res: any) => {
            if (err || !res?.success) {
              ack?.({ success: false, error: err?.message || res?.error });
            } else {
              // Single Gray Tick returned to client
              ack?.({
                success: true,
                duplicate: res.duplicate,
                messageId: res.messageId,
                sequenceNumber: res.sequenceNumber,
                createdAt: res.createdAt,
              });
            }
          }
        );
      } catch (err: any) {
        ack?.({ success: false, error: err.message || "Validation failed" });
      }
    });

    // Offline Backlog Sync (client reconnecting)
    socket.on("sync:backlog", (payload: unknown, ack?: (res: any) => void) => {
      try {
        const input = syncSchema.parse(payload);
        deliveryClient.SyncBacklog(
          {
            userId,
            lastOffset: input.lastOffset,
            limit: input.limit || 50,
          },
          (err: any, res: any) => {
            if (err || !res?.success) {
              ack?.({ success: false, error: err?.message || res?.error });
            } else {
              ack?.({ success: true, items: res.items, hasMore: res.hasMore });
            }
          }
        );
      } catch (err: any) {
        ack?.({ success: false, error: err.message });
      }
    });

    // Client ACK after storing message (Deliver -> Ack -> Delete -> Update Membership)
    socket.on(
      "ack:delivery",
      (
        payload: {
          offset: number;
          chatId?: string;
          sequenceNumber?: number;
          lastReadSequenceNumber?: number;
        },
        ack?: (res: any) => void
      ) => {
        if (typeof payload?.offset !== "number") return;

        deliveryClient.AckDelivery(
          { userId, offset: payload.offset },
          (err: any, res: any) => {
            if (err || !res?.success) {
              ack?.({ success: false, error: err?.message || res?.error });
              return;
            }

            if (payload.chatId && typeof payload.sequenceNumber === "number") {
              messagingClient.UpdateMembershipWatermark(
                {
                  chatId: payload.chatId,
                  userId,
                  lastDeliveredSequenceNumber: payload.sequenceNumber,
                  lastReadSequenceNumber: payload.lastReadSequenceNumber ?? 0,
                },
                (wmErr: any, wmRes: any) => {
                  const ok = !wmErr && Boolean(wmRes?.success);
                  if (ok && Array.isArray(wmRes.recipientUserIds) && wmRes.recipientUserIds.length > 0) {
                    const lastDelivered = payload.sequenceNumber ?? 0;
                    const lastRead = payload.lastReadSequenceNumber ?? 0;
                    deliveryClient.PublishEvent(
                      {
                        eventType: "watermark.updated",
                        chatId: payload.chatId,
                        sequenceNumber: Math.max(lastDelivered, lastRead),
                        recipientUserIds: wmRes.recipientUserIds,
                        excludeUserId: userId,
                        payloadJson: JSON.stringify({
                          chatId: payload.chatId,
                          userId,
                          lastDeliveredSequenceNumber: lastDelivered,
                          lastReadSequenceNumber: lastRead,
                        }),
                      },
                      (pubErr: any) => {
                        if (pubErr) {
                          console.error("[gateway] PublishEvent watermark error:", pubErr?.message);
                        }
                      }
                    );
                  }
                  ack?.({
                    success: ok,
                    error: wmErr?.message || wmRes?.error,
                  });
                }
              );
            } else {
              ack?.({ success: true });
            }
          }
        );
      }
    );

    // Disconnect cleanup
    socket.on("disconnect", async () => {
      try {
        await unregisterUserPresence(userId, socket.id);
      } catch (err) {
        console.error("[gateway] Disconnect presence cleanup failed:", err);
      }
    });
  });

  return {
    stop: async () => {
      stopped = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      clearInterval(leaseInterval);
      await removeGatewayLease(gatewayId);
    },
  };
}
