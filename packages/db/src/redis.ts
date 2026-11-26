import Redis from "ioredis";

const redisUrl = process.env.REDIS_URL || "localhost";
const redisPort = Number(process.env.REDIS_PORT || 6379);
const redisPassword = process.env.REDIS_PASS || process.env.REDIS_PASSWORD || undefined;

export const redis = new Redis({
  host: redisUrl,
  port: redisPort,
  password: redisPassword,
  lazyConnect: true,
  maxRetriesPerRequest: 3,
});

redis.on("error", (err) => {
  console.error("Redis connection error:", err);
});

export const redisKeys = {
  // Routing directory: device_id -> JSON string { gatewayId, socketId, userId, connectedAt }
  devicePresence: (deviceId: string) => `presence:device:${deviceId}`,
  // User to active device list: user_id -> Set of deviceIds
  userDevices: (userId: string) => `presence:user:${userId}:devices`,
  // Gateway lease: renewed periodically by each active gateway
  gatewayLease: (gatewayId: string) => `gateway:${gatewayId}:lease`,
  // Idempotency check for message sending
  idempotency: (chatId: string, clientId: string, clientMessageId: string) =>
    `idem:${chatId}:${clientId}:${clientMessageId}`,
  // Chat active members cache
  chatMembers: (chatId: string) => `chat:${chatId}:members`,
} as const;

export const redisTtl = {
  gatewayLeaseSeconds: 15, // Gateway refreshes every 5s; expires in 15s
  idempotencySeconds: 300,  // 5 minutes
  chatMembersSeconds: 3600, // 1 hour
} as const;

export async function registerDevicePresence(input: {
  deviceId: string;
  userId: string;
  gatewayId: string;
  socketId: string;
}): Promise<void> {
  const presenceKey = redisKeys.devicePresence(input.deviceId);
  const userDevicesKey = redisKeys.userDevices(input.userId);

  const payload = JSON.stringify({
    gatewayId: input.gatewayId,
    socketId: input.socketId,
    userId: input.userId,
    connectedAt: new Date().toISOString(),
  });

  const pipeline = redis.pipeline();
  pipeline.set(presenceKey, payload);
  pipeline.sadd(userDevicesKey, input.deviceId);
  await pipeline.exec();
}

export async function unregisterDevicePresence(
  deviceId: string,
  userId: string
): Promise<void> {
  const presenceKey = redisKeys.devicePresence(deviceId);
  const userDevicesKey = redisKeys.userDevices(userId);

  const pipeline = redis.pipeline();
  pipeline.del(presenceKey);
  pipeline.srem(userDevicesKey, deviceId);
  await pipeline.exec();
}

export async function lookupDevicePresence(
  deviceId: string
): Promise<{ gatewayId: string; socketId: string; userId: string } | null> {
  const raw = await redis.get(redisKeys.devicePresence(deviceId));
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function lookupUserDevicePresences(
  userIds: string[]
): Promise<Array<{ deviceId: string; gatewayId: string; socketId: string; userId: string }>> {
  if (userIds.length === 0) return [];

  const devicePipelines = redis.pipeline();
  for (const userId of userIds) {
    devicePipelines.smembers(redisKeys.userDevices(userId));
  }
  const deviceResults = await devicePipelines.exec();
  if (!deviceResults) return [];

  const allDeviceIds: string[] = [];

  deviceResults.forEach(([err, deviceIds]) => {
    if (!err && Array.isArray(deviceIds)) {
      allDeviceIds.push(...(deviceIds as string[]));
    }
  });

  if (allDeviceIds.length === 0) return [];

  const presencePipeline = redis.pipeline();
  for (const deviceId of allDeviceIds) {
    presencePipeline.get(redisKeys.devicePresence(deviceId));
  }
  const presenceResults = await presencePipeline.exec();
  if (!presenceResults) return [];

  const presences: Array<{ deviceId: string; gatewayId: string; socketId: string; userId: string }> = [];
  presenceResults.forEach(([err, raw], index) => {
    if (!err && typeof raw === "string") {
      try {
        const parsed = JSON.parse(raw);
        presences.push({
          deviceId: allDeviceIds[index],
          gatewayId: parsed.gatewayId,
          socketId: parsed.socketId,
          userId: parsed.userId,
        });
      } catch {}
    }
  });
  //returns the presences directory of all the user id
  
  return presences;
}

export async function renewGatewayLease(
  gatewayId: string,
  address: string,
  grpcPort: number
): Promise<void> {
  const key = redisKeys.gatewayLease(gatewayId);
  const value = JSON.stringify({ gatewayId, address, grpcPort, lastHeartbeat: Date.now() });
  await redis.set(key, value, "EX", redisTtl.gatewayLeaseSeconds);
}

export async function isGatewayAlive(gatewayId: string): Promise<boolean> {
  const exists = await redis.exists(redisKeys.gatewayLease(gatewayId));
  return exists === 1;
}

export async function removeGatewayLease(gatewayId: string): Promise<void> {
  await redis.del(redisKeys.gatewayLease(gatewayId));
}
