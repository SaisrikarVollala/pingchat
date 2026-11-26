import { prisma, lookupUserDevicePresences, isGatewayAlive } from "@pingchat/db";

// Map of active gateway streams: gatewayId -> gRPC ServerWritableStream
const gatewayStreams = new Map<string, any>();

export function registerGatewayStream(gatewayId: string, stream: any) {
  gatewayStreams.set(gatewayId, stream);
  console.log(`[delivery-worker] Registered stream for gateway ${gatewayId}. Total: ${gatewayStreams.size}`);
}

export function unregisterGatewayStream(gatewayId: string) {
  gatewayStreams.delete(gatewayId);
  console.log(`[delivery-worker] Unregistered stream for gateway ${gatewayId}. Total: ${gatewayStreams.size}`);
}

export async function handlePushEvent(req: {
  eventType: string;
  chatId: string;
  aggregateId: string;
  sequenceNumber: number;
  recipientUserIds: string[];
  excludeClientId?: string;
  payloadJson: string;
}) {
  const payload = JSON.parse(req.payloadJson);
  let deliveredCount = 0;

  // 1. Look up all active devices for recipient users from Redis routing directory
  const activeDevices = await lookupUserDevicePresences(req.recipientUserIds);

  for (const device of activeDevices) {
    // Skip sender's device if requested
    if (req.excludeClientId && device.deviceId === req.excludeClientId) {
      continue;
    }

    // 2. Check if the gateway holding this device's socket is alive (via Gateway TTL Lease)
    const alive = await isGatewayAlive(device.gatewayId);
    const stream = gatewayStreams.get(device.gatewayId);

    if (alive && stream) {
      // 3. Push real-time event directly down the gRPC server stream to that Gateway
      try {
        stream.write({
          type: req.eventType,
          chatId: req.chatId,
          sequenceNumber: req.sequenceNumber,
          targetSocketId: device.socketId,
          targetDeviceId: device.deviceId,
          payloadJson: req.payloadJson,
        });
        deliveredCount++;
      } catch (err) {
        console.error(`[delivery-worker] Push to gateway ${device.gatewayId} failed:`, err);
      }
    }
  }

  // 4. Per-Device Pending Inbox write for offline or catch-up delivery
  // For each recipient user, append to device_pending_inbox
  try {
    for (const userId of req.recipientUserIds) {
      // Find devices that should receive this (from memberships or presence)
      for (const device of activeDevices.filter((d) => d.userId === userId)) {
        if (req.excludeClientId && device.deviceId === req.excludeClientId) continue;

        // Atomically get the next deviceOffset
        const latestPending = await prisma.devicePendingInbox.findFirst({
          where: { deviceId: device.deviceId },
          orderBy: { deviceOffset: "desc" },
          select: { deviceOffset: true },
        });

        const nextOffset = (latestPending?.deviceOffset ?? 0) + 1;

        await prisma.devicePendingInbox.create({
          data: {
            deviceId: device.deviceId,
            deviceOffset: nextOffset,
            chatId: req.chatId,
            messageId: req.aggregateId,
            sequenceNumber: req.sequenceNumber,
            payload: payload,
          },
        });
      }
    }
  } catch (error) {
    console.error("[delivery-worker] Error writing to device pending inbox:", error);
  }

  return { deliveredCount };
}

export async function handleSyncBacklog(deviceId: string, lastOffset: number, limit = 50) {
  const pendingRows = await prisma.devicePendingInbox.findMany({
    where: {
      deviceId,
      deviceOffset: { gt: lastOffset },
    },
    orderBy: { deviceOffset: "asc" },
    take: limit + 1,
  });

  const hasMore = pendingRows.length > limit;
  const items = pendingRows.slice(0, limit).map((row) => ({
    offset: row.deviceOffset,
    messageId: row.messageId,
    chatId: row.chatId,
    sequenceNumber: row.sequenceNumber,
    payloadJson: JSON.stringify(row.payload),
    createdAt: row.createdAt.toISOString(),
  }));

  return { items, hasMore };
}

export async function handleAckDelivery(deviceId: string, offset: number) {
  // Deliver -> Ack -> Delete
  await prisma.devicePendingInbox.deleteMany({
    where: {
      deviceId,
      deviceOffset: { lte: offset },
    },
  });
}
