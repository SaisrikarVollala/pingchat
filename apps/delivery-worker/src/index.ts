import "dotenv/config";

import amqplib from "amqplib";
import { grpc, loadDeliveryPackage } from "@pingchat/proto";
import {
  registerGatewayStream,
  unregisterGatewayStream,
  handlePushEvent,
  handleSyncBacklog,
  handleAckDelivery,
  DeliveryEventPayload,
} from "./service";

const PORT = process.env.DELIVERY_GRPC_PORT || "50052";
const RABBITMQ_URL = process.env.RABBITMQ_URL || "amqp://localhost:5672";
const RABBITMQ_QUEUE = process.env.RABBITMQ_QUEUE || "pingchat.events";

async function startRabbitConsumer() {
  try {
    const conn = await amqplib.connect(RABBITMQ_URL);
    conn.on("error", (err) => {
      console.error("[delivery-worker] RabbitMQ connection error:", err.message);
    });
    conn.on("close", () => {
      console.warn("[delivery-worker] RabbitMQ connection closed. Reconnecting in 3s...");
      setTimeout(startRabbitConsumer, 3000);
    });

    const channel = await conn.createChannel();
    await channel.assertQueue(RABBITMQ_QUEUE, { durable: true });
    await channel.prefetch(20);

    console.log(`[delivery-worker] Consuming RabbitMQ queue "${RABBITMQ_QUEUE}"`);

    await channel.consume(RABBITMQ_QUEUE, async (msg) => {
      if (!msg) return;
      try {
        const event = JSON.parse(msg.content.toString()) as DeliveryEventPayload;
        await handlePushEvent(event);
        channel.ack(msg);
      } catch (err) {
        console.error("[delivery-worker] Failed to process RabbitMQ message:", err);
        channel.nack(msg, false, false);
      }
    });
  } catch (err: any) {
    console.error("[delivery-worker] RabbitMQ connect failed. Retrying in 3s...", err.message);
    setTimeout(startRabbitConsumer, 3000);
  }
}

function startGrpcServer() {
  const deliveryPackage = loadDeliveryPackage();
  const server = new grpc.Server();

  server.addService(deliveryPackage.DeliveryService.service, {
    SubscribeGateway: (call: any) => {
      const gatewayId = call.request.gatewayId;
      console.log(`[delivery-worker] Gateway connected for push streaming: ${gatewayId}`);
      registerGatewayStream(gatewayId, call);

      call.on("cancelled", () => {
        unregisterGatewayStream(gatewayId);
      });
      call.on("error", (err: any) => {
        console.error(`[delivery-worker] Stream error for gateway ${gatewayId}:`, err);
        unregisterGatewayStream(gatewayId);
      });
      call.on("end", () => {
        unregisterGatewayStream(gatewayId);
        call.end();
      });
    },

    SyncBacklog: async (call: any, callback: any) => {
      try {
        const { userId, lastOffset, limit } = call.request;
        const result = await handleSyncBacklog(userId, lastOffset, limit || 50);
        callback(null, {
          success: true,
          items: result.items,
          hasMore: result.hasMore,
          error: "",
        });
      } catch (error: any) {
        console.error("[delivery-worker] SyncBacklog error:", error);
        callback(null, {
          success: false,
          items: [],
          hasMore: false,
          error: error.message || "Failed to sync backlog",
        });
      }
    },

    AckDelivery: async (call: any, callback: any) => {
      try {
        const { userId, offset } = call.request;
        await handleAckDelivery(userId, offset);
        callback(null, { success: true, error: "" });
      } catch (error: any) {
        console.error("[delivery-worker] AckDelivery error:", error);
        callback(null, { success: false, error: error.message || "Failed to ack delivery" });
      }
    },

    PublishEvent: async (call: any, callback: any) => {
      try {
        const req = call.request;
        await handlePushEvent({
          eventType: req.eventType,
          chatId: req.chatId,
          aggregateId: "",
          sequenceNumber: req.sequenceNumber || 0,
          recipientUserIds: req.recipientUserIds || [],
          excludeUserId: req.excludeUserId || "",
          payloadJson: req.payloadJson || "{}",
        });
        callback(null, { success: true, error: "" });
      } catch (error: any) {
        console.error("[delivery-worker] PublishEvent error:", error);
        callback(null, { success: false, error: error.message || "Failed to publish event" });
      }
    },
  });

  server.bindAsync(
    `0.0.0.0:${PORT}`,
    grpc.ServerCredentials.createInsecure(),
    (err, port) => {
      if (err) {
        console.error("Failed to bind Delivery gRPC server:", err);
        process.exit(1);
      }
      console.log(`[delivery-worker] gRPC server running at 0.0.0.0:${port}`);
    }
  );
}

startGrpcServer();
void startRabbitConsumer();
