import { Server, Socket } from "socket.io";
import { parse } from "cookie";
import jwt from "jsonwebtoken";
import {
  registerDevicePresence,
  unregisterDevicePresence,
  renewGatewayLease,
  removeGatewayLease,
} from "@pingchat/db";
import { grpc, loadMessagingPackage, loadDeliveryPackage } from "@pingchat/proto";
import { sendMessageSchema, receiptSchema, syncSchema } from "@pingchat/shared";

const MESSAGING_TARGET = process.env.MESSAGING_GRPC_TARGET || "localhost:50051";
const DELIVERY_TARGET = process.env.DELIVERY_GRPC_TARGET || "localhost:50052";
const JWT_SECRET = process.env.JWT_SECRET || "default_jwt_secret";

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
    void renewGatewayLease(gatewayId, "localhost", 3000);
  }, 5000);
  await renewGatewayLease(gatewayId, "localhost", 3000);

  // 2. Subscribe to Delivery Worker via gRPC server stream
  function connectDeliveryStream() {
    console.log(`[gateway] Connecting to delivery-worker at ${DELIVERY_TARGET}...`);
    const stream = deliveryClient.SubscribeGateway({ gatewayId });

    stream.on("data", (event: any) => {
      // Incoming push from delivery-worker for a device on this gateway!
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
      setTimeout(connectDeliveryStream, 3000);
    });

    stream.on("end", () => {
      console.log("[gateway] Delivery stream closed. Reconnecting in 3s...");
      setTimeout(connectDeliveryStream, 3000);
    });
  }

  connectDeliveryStream();

  // 3. Socket.io Authentication Handshake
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

      const deviceId = socket.handshake.auth?.clientId || socket.handshake.auth?.deviceId;
      if (!deviceId || typeof deviceId !== "string" || deviceId.length < 4) {
        return next(new Error("Authentication failed: clientId/deviceId is required"));
      }

      socket.data.userId = decoded._id;
      socket.data.deviceId = deviceId;
      next();
    } catch {
      next(new Error("Authentication failed"));
    }
  });

  // 4. Socket Connection Handling
  io.on("connection", async (socket: Socket) => {
    const userId = socket.data.userId as string;
    const deviceId = socket.data.deviceId as string;

    // Register active device in Redis routing directory
    await registerDevicePresence({
      deviceId,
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
            clientId: deviceId,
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
                message: res.message,
                duplicate: res.duplicate,
              });
            }
          }
        );
      } catch (err: any) {
        ack?.({ success: false, error: err.message || "Validation failed" });
      }
    });

    // Receipt Update (delivered / read watermark)
    socket.on("receipt:update", (payload: unknown, ack?: (res: any) => void) => {
      try {
        const input = receiptSchema.parse(payload);
        messagingClient.UpdateReceipt(
          {
            chatId: input.chatId,
            userId,
            clientId: deviceId,
            kind: input.kind,
            sequenceNumber: input.sequenceNumber,
          },
          (err: any, res: any) => {
            if (err || !res?.success) {
              ack?.({ success: false, error: err?.message || res?.error });
            } else {
              ack?.({ success: true });
            }
          }
        );
      } catch (err: any) {
        ack?.({ success: false, error: err.message });
      }
    });

    // Offline Backlog Sync (client reconnecting)
    socket.on("sync:backlog", (payload: unknown, ack?: (res: any) => void) => {
      try {
        const input = syncSchema.parse(payload);
        deliveryClient.SyncBacklog(
          {
            deviceId: input.deviceId,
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

    // Client ACK after storing message (Deliver -> Ack -> Delete)
    socket.on("ack:delivery", (payload: { offset: number }, ack?: (res: any) => void) => {
      if (typeof payload?.offset === "number") {
        deliveryClient.AckDelivery(
          { deviceId, offset: payload.offset },
          (err: any, res: any) => {
            ack?.({ success: !err && res?.success });
          }
        );
      }
    });

    // Disconnect cleanup
    socket.on("disconnect", () => {
      void unregisterDevicePresence(deviceId, userId);
    });
  });

  return {
    stop: async () => {
      clearInterval(leaseInterval);
      await removeGatewayLease(gatewayId);
    },
  };
}
