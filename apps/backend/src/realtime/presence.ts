import redis from "../config/redisClient";
import { nodeId } from "../config/node";
import { redisKeys, redisTtl } from "../model/rediskeys";

const HEARTBEAT_INTERVAL_MS = 10_000;

const REGISTER_SCRIPT = `
local replaced = {}
local all = redis.call('HGETALL', KEYS[1])
for i = 1, #all, 2 do
  if all[i] ~= ARGV[1] or all[i + 1] ~= ARGV[2] then
    table.insert(replaced, all[i + 1])
    if all[i] ~= ARGV[1] then
      redis.call('HDEL', KEYS[1], all[i])
    end
  end
end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
return replaced
`;

const UNREGISTER_SCRIPT = `
if redis.call('HGET', KEYS[1], ARGV[1]) == ARGV[2] then
  return redis.call('HDEL', KEYS[1], ARGV[1])
end
return 0
`;

export type PresenceEntry = {
  userId: string;
  clientId: string;
  nodeId: string;
  socketId: string;
};

const encode = (entryNodeId: string, socketId: string) =>
  JSON.stringify({ nodeId: entryNodeId, socketId });

export async function registerPresence(userId: string, clientId: string, socketId: string) {
  const replaced = (await redis.eval(
    REGISTER_SCRIPT,
    1,
    redisKeys.presence(userId),
    clientId,
    encode(nodeId, socketId)
  )) as string[];
  return replaced.map((raw) => JSON.parse(raw) as { nodeId: string; socketId: string });
}

export async function unregisterPresence(userId: string, clientId: string, socketId: string) {
  await redis.eval(
    UNREGISTER_SCRIPT,
    1,
    redisKeys.presence(userId),
    clientId,
    encode(nodeId, socketId)
  );
}

export async function lookupPresence(userIds: string[]) {
  if (userIds.length === 0) return [];

  const pipeline = redis.pipeline();
  for (const userId of userIds) pipeline.hgetall(redisKeys.presence(userId));
  const results = (await pipeline.exec()) ?? [];

  const entries: PresenceEntry[] = [];
  results.forEach(([error, fields], index) => {
    if (error || !fields) return;
    for (const [clientId, raw] of Object.entries(fields as Record<string, string>)) {
      const parsed = JSON.parse(raw) as { nodeId: string; socketId: string };
      entries.push({ userId: userIds[index], clientId, nodeId: parsed.nodeId, socketId: parsed.socketId });
    }
  });
  return entries;
}

export async function findOnlineUsers(userIds: string[]) {
  if (userIds.length === 0) return new Set<string>();

  const pipeline = redis.pipeline();
  for (const userId of userIds) pipeline.hlen(redisKeys.presence(userId));
  const results = (await pipeline.exec()) ?? [];

  return new Set(userIds.filter((_, index) => Number(results[index]?.[1]) > 0));
}

export async function findAliveNodes(nodeIds: string[]) {
  const pipeline = redis.pipeline();
  for (const id of nodeIds) pipeline.exists(redisKeys.nodeAlive(id));
  const results = (await pipeline.exec()) ?? [];
  return new Set(nodeIds.filter((_, index) => results[index]?.[1] === 1));
}

export async function removeStaleEntries(entries: PresenceEntry[]) {
  const pipeline = redis.pipeline();
  for (const entry of entries) {
    pipeline.eval(
      UNREGISTER_SCRIPT,
      1,
      redisKeys.presence(entry.userId),
      entry.clientId,
      encode(entry.nodeId, entry.socketId)
    );
  }
  await pipeline.exec();
}

export async function startHeartbeat() {
  const beat = () => redis.set(redisKeys.nodeAlive(nodeId), "1", "EX", redisTtl.nodeAliveSeconds);
  await beat();
  const timer = setInterval(() => {
    void beat().catch((error) => console.error("heartbeat failed", error));
  }, HEARTBEAT_INTERVAL_MS);
  //runs every time to check is the node active  runs continuously
  

  return async () => {
    clearInterval(timer);
    await redis.del(redisKeys.nodeAlive(nodeId));
  };
  //deletes that the nodes is alive

}
