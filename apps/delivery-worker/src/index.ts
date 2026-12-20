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
const RETRY_QUEUE = `${RABBITMQ_QUEUE}.retry`;
const DLQ_QUEUE = `${RABBITMQ_QUEUE}.dlq`;
const MAX_RETRIES = Number(process.env.RABBITMQ_MAX_RETRIES || 3);
const RETRY_DELAY_MS = Number(process.env.RABBITMQ_RETRY_DELAY_MS || 5000);

let reconnectTimer: NodeJS.Timeout | null = null;

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void startRabbitConsumer();
  }, 3000);
}

async function startRabbitConsumer() {
  try {
    const conn = await amqplib.connect(RABBITMQ_URL);
    conn.on("error", (err) => {
      console.error("[delivery-worker] RabbitMQ connection error:", err.message);
    });
    conn.on("close", () => {
      console.warn("[delivery-worker] RabbitMQ connection closed. Reconnecting in 3s...");
      scheduleReconnect();
    });

    const channel = await conn.createChannel();
    await channel.assertQueue(RABBITMQ_QUEUE, { durable: true });
    await channel.assertQueue(RETRY_QUEUE, {
      durable: true,
      arguments: {
        "x-message-ttl": RETRY_DELAY_MS,
        "x-dead-letter-exchange": "",
        "x-dead-letter-routing-key": RABBITMQ_QUEUE,
      },
    });
    await channel.assertQueue(DLQ_QUEUE, { durable: true });
    await channel.prefetch(20);

    console.log(
      `[delivery-worker] Consuming "${RABBITMQ_QUEUE}" (retry="${RETRY_QUEUE}" delay=${RETRY_DELAY_MS}ms max=${MAX_RETRIES}, dlq="${DLQ_QUEUE}")`
    );

    await channel.consume(RABBITMQ_QUEUE, async (msg) => {
      if (!msg) return;

      let event: DeliveryEventPayload;
      try {
        event = JSON.parse(msg.content.toString()) as DeliveryEventPayload;
      } catch (parseErr: any) {
        console.error("[delivery-worker] Invalid JSON payload, moving to DLQ:", parseErr?.message);
        channel.sendToQueue(DLQ_QUEUE, msg.content, {
          persistent: true,
          contentType: msg.properties.contentType || "application/json",
          headers: {
            ...msg.properties.headers,
            "x-last-error": parseErr?.message || "Invalid JSON",
            "x-failed-at": new Date().toISOString(),
          },
        });
        channel.ack(msg);
        return;
      }

      try {
        await handlePushEvent(event);
        channel.ack(msg);
      } catch (err: any) {
        const retryCount = Number(msg.properties.headers?.["x-retry-count"] ?? 0);
        const errorMessage = err?.message || "Unknown delivery error";
        const nextHeaders = {
          ...msg.properties.headers,
          "x-retry-count": retryCount + 1,
          "x-last-error": errorMessage,
        };

        if (retryCount < MAX_RETRIES) {
          console.warn(
            `[delivery-worker] Delivery failed (attempt ${retryCount + 1}/${MAX_RETRIES}). Retrying in ${RETRY_DELAY_MS}ms:`,
            errorMessage
          );
          channel.sendToQueue(RETRY_QUEUE, msg.content, {
            persistent: true,
            contentType: msg.properties.contentType || "application/json",
            headers: nextHeaders,
          });
        } else {
          console.error(
            `[delivery-worker] Max retries (${MAX_RETRIES}) reached. Moving message to DLQ:`,
            errorMessage
          );
          channel.sendToQueue(DLQ_QUEUE, msg.content, {
            persistent: true,
            contentType: msg.properties.contentType || "application/json",
            headers: {
              ...nextHeaders,
              "x-failed-at": new Date().toISOString(),
            },
          });
        }

        channel.ack(msg);
      }
    });
  } catch (err: any) {
    console.error("[delivery-worker] RabbitMQ connect failed. Retrying in 3s...", err.message);
    scheduleReconnect();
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
