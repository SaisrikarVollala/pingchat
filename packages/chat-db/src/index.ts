import { PrismaClient } from "./generated/client";

declare global {
  var __chatShards: Map<number, PrismaClient> | undefined;
}

function parseShardUrls(): string[] {
  const multi = process.env.CHAT_SHARD_URLS?.trim();
  if (multi) {
    return multi
      .split(",")
      .map((u) => u.trim())
      .filter(Boolean);
  }

  const single =
    process.env.CHAT_SHARD_DATABASE_URL?.trim() ||
    process.env.DATABASE_URL?.trim();

  if (!single) {
    throw new Error(
      "Missing CHAT_SHARD_URLS or CHAT_SHARD_DATABASE_URL environment variable"
    );
  }

  return [single];
}

function fnv1aHash(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function initShards(): Map<number, PrismaClient> {
  if (globalThis.__chatShards && globalThis.__chatShards.size > 0) {
    return globalThis.__chatShards;
  }

  const urls = parseShardUrls();
  const map = new Map<number, PrismaClient>();
  const log: ("warn" | "error")[] =
    process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"];

  urls.forEach((url, index) => {
    map.set(
      index,
      new PrismaClient({
        datasources: { db: { url } },
        log,
      })
    );
  });

  if (process.env.NODE_ENV !== "production") {
    globalThis.__chatShards = map;
  }

  return map;
}

let shardMap: Map<number, PrismaClient> | null = null;

function ensureShardMap(): Map<number, PrismaClient> {
  if (!shardMap) {
    shardMap = initShards();
  }
  return shardMap;
}

export function getShardCount(): number {
  return ensureShardMap().size;
}

export function getShardIndex(chatId: string): number {
  return fnv1aHash(chatId) % getShardCount();
}

export function getChatShard(chatId: string): PrismaClient {
  const index = getShardIndex(chatId);
  const client = ensureShardMap().get(index);
  if (!client) {
    throw new Error(`Chat shard ${index} is not initialized`);
  }
  return client;
}

export function getAllChatShards(): PrismaClient[] {
  return Array.from(ensureShardMap().values());
}

/**
 * Returns the single PrismaClient for a per-shard worker (e.g. relay-worker).
 * Uses CHAT_SHARD_DATABASE_URL (or the first URL if only DATABASE_URL is set).
 */
export function getSingleChatShard(): PrismaClient {
  const url =
    process.env.CHAT_SHARD_DATABASE_URL?.trim() ||
    process.env.DATABASE_URL?.trim();

  if (!url) {
    throw new Error(
      "Missing CHAT_SHARD_DATABASE_URL environment variable for single-shard client"
    );
  }

  const log: ("warn" | "error")[] =
    process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"];

  return new PrismaClient({
    datasources: { db: { url } },
    log,
  });
}

export async function disconnectAllChatShards(): Promise<void> {
  if (!shardMap) return;
  await Promise.all(
    Array.from(shardMap.values()).map((client) => client.$disconnect())
  );
  shardMap = null;
}

export * from "./generated/client";
