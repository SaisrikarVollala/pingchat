import { PrismaClient } from ".prisma/chat-client";

declare global {
  var __chatDb: PrismaClient | undefined;
}

export const chatDb =
  globalThis.__chatDb ||
  new PrismaClient({
    datasources: {
      db: {
        url: process.env.CHAT_DATABASE_URL || process.env.CHAT_SHARD_DATABASE_URL || process.env.DATABASE_URL,
      },
    },
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalThis.__chatDb = chatDb;
}

export * from ".prisma/chat-client";
