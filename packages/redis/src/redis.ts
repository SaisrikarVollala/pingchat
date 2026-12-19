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
  // Routing directory: user_id -> JSON({ gatewayId, socketId, userId, connectedAt })
  userPresence: (userId: string) => `presence:user:${userId}`,
  // Gateway lease: renewed periodically by each active gateway
  gatewayLease: (gatewayId: string) => `gateway:${gatewayId}:lease`,
  // Idempotency check for message sending
  idempotency: (chatId: string, senderId: string, clientMessageId: string) =>
    `idem:${chatId}:${senderId}:${clientMessageId}`,
  // Chat active members cache
  chatMembers: (chatId: string) => `chat:${chatId}:members`,
} as const;

export const redisTtl = {
  gatewayLeaseSeconds: 15, // Gateway refreshes every 5s; expires in 15s
  idempotencySeconds: 300,  // 5 minutes
  chatMembersSeconds: 3600, // 1 hour
} as const;

export interface UserPresenceRecord {
  gatewayId: string;
  socketId: string;
  userId: string;
  connectedAt?: string;
}

export async function registerUserPresence(input: {
  userId: string;
  gatewayId: string;
  socketId: string;
}): Promise<void> {
  const presenceKey = redisKeys.userPresence(input.userId);
  const payload = JSON.stringify({
    gatewayId: input.gatewayId,
    socketId: input.socketId,
    userId: input.userId,
    connectedAt: new Date().toISOString(),
  });

  await redis.set(presenceKey, payload);
}

export async function unregisterUserPresence(
  userId: string,
  socketId?: string
): Promise<boolean> {
  const presenceKey = redisKeys.userPresence(userId);

  if (socketId) {
    const raw = await redis.get(presenceKey);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as UserPresenceRecord;
        if (parsed.socketId !== socketId) {
          return false;
        }
      } catch {
        // proceed to delete malformed entry
      }
    }
  }

  await redis.del(presenceKey);
  return true;
}

export async function lookupUserPresence(
  userId: string
): Promise<UserPresenceRecord | null> {
  const raw = await redis.get(redisKeys.userPresence(userId));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed.gatewayId && parsed.socketId && parsed.userId) {
      return parsed as UserPresenceRecord;
    }
  } catch {
    // ignore malformed entry
  }
  return null;
}

export async function lookupUsersPresence(
  userIds: string[]
): Promise<UserPresenceRecord[]> {
  if (userIds.length === 0) return [];

  const keys = userIds.map((id) => redisKeys.userPresence(id));
  const results = await redis.mget(...keys);

  const presences: UserPresenceRecord[] = [];
  for (const raw of results) {
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      if (parsed.gatewayId && parsed.socketId && parsed.userId) {
        presences.push({
          gatewayId: parsed.gatewayId,
          socketId: parsed.socketId,
          userId: parsed.userId,
          connectedAt: parsed.connectedAt,
        });
      }
    } catch {
      // ignore malformed entry
    }
  }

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
