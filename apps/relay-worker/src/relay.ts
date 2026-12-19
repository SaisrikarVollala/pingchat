import amqplib, { ConfirmChannel, ChannelModel } from "amqplib";
import { getSingleChatShard } from "@pingchat/chat-db";

const RABBITMQ_URL = process.env.RABBITMQ_URL || "amqp://localhost:5672";
const RABBITMQ_QUEUE = process.env.RABBITMQ_QUEUE || "pingchat.events";
const SWEEP_INTERVAL_MS = Number(process.env.SWEEP_INTERVAL_MS || 1500);
const SWEEP_BATCH_SIZE = 100;

export function startRelayWorker() {
  let timer: NodeJS.Timeout | null = null;
  let isRunning = false;
  let stopped = false;
  let connection: ChannelModel | null = null;
  let channel: ConfirmChannel | null = null;
  const chatDb = getSingleChatShard();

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
    await ch.assertQueue(RABBITMQ_QUEUE, { durable: true });

    connection = conn;
    channel = ch;
    console.log(`[relay-worker] Connected to RabbitMQ queue "${RABBITMQ_QUEUE}"`);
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

      return await new Promise<boolean>((resolve) => {
        ch.sendToQueue(
          RABBITMQ_QUEUE,
          Buffer.from(JSON.stringify(message)),
          { persistent: true, contentType: "application/json" },
          (err: any) => {
            if (err) {
              console.error(`[relay-worker] RabbitMQ publish nack for ${event.id}:`, err);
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
        orderBy: { createdAt: "asc" },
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
