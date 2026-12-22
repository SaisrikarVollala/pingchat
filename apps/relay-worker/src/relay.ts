import amqplib, { ConfirmChannel, ChannelModel } from "amqplib";
import { chatDb } from "@pingchat/chat-db";

const RABBITMQ_URL = process.env.RABBITMQ_URL || "amqp://localhost:5672";
const RABBITMQ_EXCHANGE = process.env.RABBITMQ_EXCHANGE || "pingchat.exchange";
const RABBITMQ_QUEUE_PREFIX = process.env.RABBITMQ_QUEUE || "pingchat.events";
const RABBITMQ_QUEUE_COUNT = Math.max(1, Number(process.env.RABBITMQ_QUEUE_COUNT || 1));
const SWEEP_INTERVAL_MS = Number(process.env.SWEEP_INTERVAL_MS || 1500);
const SWEEP_BATCH_SIZE = 100;

function getShardIndex(chatId: string, queueCount: number): number {
  // FNV-1a 32-bit unsigned hash for deterministic chatId-based routing
  let hash = 0x811c9dc5;
  for (let i = 0; i < chatId.length; i++) {
    hash ^= chatId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % queueCount;
}

export function startRelayWorker() {
  let timer: NodeJS.Timeout | null = null;
  let isRunning = false;
  let stopped = false;
  let connection: ChannelModel | null = null;
  let channel: ConfirmChannel | null = null;

  async function ensureChannel(): Promise<ConfirmChannel> {
    if (channel) return channel;

    const conn = await amqplib.connect(RABBITMQ_URL);
    conn.on("error", (err) => {
      console.error("[relay-worker] RabbitMQ connection error:", err.message);
      channel = null;
      connection = null;
    });
    conn.on("close", () => {
      console.warn("[relay-worker] RabbitMQ connection closed");
      channel = null;
      connection = null;
    });

    const ch = await conn.createConfirmChannel();
    await ch.assertExchange(RABBITMQ_EXCHANGE, "direct", { durable: true });

    for (let i = 0; i < RABBITMQ_QUEUE_COUNT; i++) {
      const queueName = `${RABBITMQ_QUEUE_PREFIX}.${i}`;
      const routingKey = `shard.${i}`;
      await ch.assertQueue(queueName, {
        durable: true,
        arguments: {
          "x-single-active-consumer": true,
        },
      });
      await ch.bindQueue(queueName, RABBITMQ_EXCHANGE, routingKey);
    }

    connection = conn;
    channel = ch;
    console.log(
      `[relay-worker] Connected to RabbitMQ exchange "${RABBITMQ_EXCHANGE}" with ${RABBITMQ_QUEUE_COUNT} sharded queues`
    );
    return ch;
  }

  async function publishToRabbitMQ(event: any): Promise<boolean> {
    try {
      const ch = await ensureChannel();
      const msg = event.message;
      const payload = {
        id: msg.id,
        chatId: msg.chatId,
        senderId: msg.senderId,
        clientMessageId: msg.clientMessageId,
        sequenceNumber: msg.sequenceNumber,
        type: msg.type,
        body: msg.body,
        createdAt: msg.createdAt.toISOString(),
        recipientUserIds: event.recipientUserIds || [],
      };

      const message = {
        eventType: "message.created",
        chatId: msg.chatId,
        aggregateId: msg.id,
        sequenceNumber: msg.sequenceNumber || 0,
        recipientUserIds: event.recipientUserIds || [],
        excludeUserId: "",
        payloadJson: JSON.stringify(payload),
      };

      const shardIndex = getShardIndex(msg.chatId, RABBITMQ_QUEUE_COUNT);
      const routingKey = `shard.${shardIndex}`;

      return await new Promise<boolean>((resolve) => {
        ch.publish(
          RABBITMQ_EXCHANGE,
          routingKey,
          Buffer.from(JSON.stringify(message)),
          { persistent: true, contentType: "application/json" },
          (err: any) => {
            if (err) {
              console.error(
                `[relay-worker] RabbitMQ publish nack for ${event.id} (${routingKey}):`,
                err
              );
              resolve(false);
            } else {
              resolve(true);
            }
          }
        );
      });
    } catch (err: any) {
      console.error(`[relay-worker] RabbitMQ publish error for ${event.id}:`, err.message);
      channel = null;
      return false;
    }
  }

  async function sweep() {
    if (isRunning || stopped) return;
    isRunning = true;

    try {
      const pendingEvents = await chatDb.outbox.findMany({
        where: { status: "pending" },
        include: { message: true },
        orderBy: { message: { sequenceNumber: "asc" } },
        take: SWEEP_BATCH_SIZE,
      });

      for (const event of pendingEvents) {
        if (stopped) break;

        const success = await publishToRabbitMQ(event);
        if (success) {
          await chatDb.outbox.delete({
            where: { id: event.id },
          });
        }
      }
    } catch (error) {
      console.error("[relay-worker] sweep error:", error);
    } finally {
      isRunning = false;
    }
  }

  console.log(`[relay-worker] Started outbox relay polling every ${SWEEP_INTERVAL_MS}ms`);
  timer = setInterval(sweep, SWEEP_INTERVAL_MS);
  void sweep();

  return {
    stop: async () => {
      stopped = true;
      if (timer) clearInterval(timer);
      try {
        await channel?.close();
        await connection?.close();
      } catch {
        // ignore close errors on shutdown
      }
      console.log("[relay-worker] Stopped outbox relay");
    },
  };
}
