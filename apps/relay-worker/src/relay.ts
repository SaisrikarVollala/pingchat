import { prisma } from "@pingchat/db";
import { grpc, loadDeliveryPackage } from "@pingchat/proto";

const DELIVERY_GRPC_TARGET = process.env.DELIVERY_GRPC_TARGET || "localhost:50052";
const SWEEP_INTERVAL_MS = Number(process.env.SWEEP_INTERVAL_MS || 1500);
const SWEEP_BATCH_SIZE = 100;

let deliveryClient: any = null;

function getDeliveryClient() {
  if (!deliveryClient) {
    const deliveryPackage = loadDeliveryPackage();
    deliveryClient = new deliveryPackage.DeliveryService(
      DELIVERY_GRPC_TARGET,
      grpc.credentials.createInsecure()
    );
  }
  return deliveryClient;
}

export function startRelayWorker() {
  let timer: NodeJS.Timeout | null = null;
  let isRunning = false;
  let stopped = false;

  async function pushToDeliveryWorker(event: any): Promise<boolean> {
    return new Promise((resolve) => {
      const client = getDeliveryClient();
      const payload = event.payload as any;

      client.PushEvent(
        {
          eventType: event.eventType,
          chatId: event.chatId,
          aggregateId: event.aggregateId,
          sequenceNumber: payload.sequenceNumber || 0,
          recipientUserIds: payload.recipientUserIds || [],
          excludeClientId: payload.excludeClientId || payload.clientId || "",
          payloadJson: JSON.stringify(payload),
        },
        (err: any, response: any) => {
          if (err || !response?.success) {
            console.error(`[relay-worker] delivery-worker push error for ${event.id}:`, err || response?.error);
            resolve(false);
          } else {
            resolve(true);
          }
        }
      );
    });
  }

  async function sweep() {
    if (isRunning || stopped) return;
    isRunning = true;

    try {
      const pendingEvents = await prisma.outbox.findMany({
        where: { status: "pending" },
        orderBy: { createdAt: "asc" },
        take: SWEEP_BATCH_SIZE,
      });

      for (const event of pendingEvents) {
        if (stopped) break;

        const success = await pushToDeliveryWorker(event);
        if (success) {
          await prisma.outbox.update({
            where: { id: event.id },
            data: {
              status: "published",
              publishedAt: new Date(),
              attempts: { increment: 1 },
            },
          });
        } else {
          await prisma.outbox.update({
            where: { id: event.id },
            data: {
              attempts: { increment: 1 },
            },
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
    stop: () => {
      stopped = true;
      if (timer) clearInterval(timer);
      console.log("[relay-worker] Stopped outbox relay");
    },
  };
}
