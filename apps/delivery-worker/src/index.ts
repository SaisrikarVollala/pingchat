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
const RABBITMQ_EXCHANGE = process.env.RABBITMQ_EXCHANGE || "pingchat.exchange";
const RABBITMQ_QUEUE_PREFIX = process.env.RABBITMQ_QUEUE || "pingchat.events";
const RABBITMQ_QUEUE_COUNT = Math.max(1, Number(process.env.RABBITMQ_QUEUE_COUNT || 1));
const RABBITMQ_DLQ = process.env.RABBITMQ_DLQ || `${RABBITMQ_QUEUE_PREFIX}.dlq`;
const MAX_RETRY_ATTEMPTS = Math.max(1, Number(process.env.RABBITMQ_MAX_RETRIES || 5));
const BASE_RETRY_DELAY_MS = Math.max(100, Number(process.env.RABBITMQ_RETRY_DELAY_MS || 1000));

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function processWithRetry(
  event: DeliveryEventPayload,
  queueName: string
): Promise<void> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= MAX_RETRY_ATTEMPTS; attempt++) {
    try {
      await handlePushEvent(event);
      return;
    } catch (err) {
      lastError = err;
      console.error(
        `[delivery-worker] ${queueName} attempt ${attempt}/${MAX_RETRY_ATTEMPTS} failed:`,
        err
      );
      if (attempt < MAX_RETRY_ATTEMPTS) {
        const delayMs = BASE_RETRY_DELAY_MS * Math.pow(2, attempt - 1);
        await sleep(delayMs);
      }
    }
  }

  throw lastError;
}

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
    await channel.assertExchange(RABBITMQ_EXCHANGE, "direct", { durable: true });
    await channel.assertQueue(RABBITMQ_DLQ, { durable: true });
    await channel.prefetch(1);

    for (let i = 0; i < RABBITMQ_QUEUE_COUNT; i++) {
      const queueName = `${RABBITMQ_QUEUE_PREFIX}.${i}`;
      const routingKey = `shard.${i}`;

      await channel.assertQueue(queueName, {
        durable: true,
        arguments: {
          "x-single-active-consumer": true,
        },
      });
      await channel.bindQueue(queueName, RABBITMQ_EXCHANGE, routingKey);

      await channel.consume(queueName, async (msg) => {
        if (!msg) return;

        let event: DeliveryEventPayload;
        try {
          event = JSON.parse(msg.content.toString()) as DeliveryEventPayload;
        } catch (parseErr) {
          console.error(`[delivery-worker] Invalid JSON on ${queueName}, sending to DLQ:`, parseErr);
          channel.sendToQueue(RABBITMQ_DLQ, msg.content, {
            persistent: true,
            contentType: "application/json",
          });
          channel.ack(msg);
          return;
        }

        try {
          await processWithRetry(event, queueName);
          channel.ack(msg);
        } catch (err) {
          console.error(
            `[delivery-worker] Exhausted ${MAX_RETRY_ATTEMPTS} retries on ${queueName}, sending to DLQ:`,
            err
          );
          channel.sendToQueue(RABBITMQ_DLQ, msg.content, {
            persistent: true,
            contentType: "application/json",
            headers: {
              "x-failed-queue": queueName,
              "x-error": err instanceof Error ? err.message : String(err),
            },
          });
          channel.ack(msg);
        }
      });
    }

    console.log(
      `[delivery-worker] Consuming ${RABBITMQ_QUEUE_COUNT} sharded queues on "${RABBITMQ_EXCHANGE}" (prefetch=1, single-active-consumer=true, retries=${MAX_RETRY_ATTEMPTS}, dlq="${RABBITMQ_DLQ}")`
    );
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
