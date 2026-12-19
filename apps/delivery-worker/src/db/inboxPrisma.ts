import { PrismaClient } from "../generated/inbox-client";

declare global {
  var __inboxPrisma: PrismaClient | undefined;
}

export const inboxPrisma =
  globalThis.__inboxPrisma ||
  new PrismaClient({
    datasources: {
      db: {
        url: process.env.INBOX_DATABASE_URL || process.env.DATABASE_URL,
      },
    },
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalThis.__inboxPrisma = inboxPrisma;
}

export * from "../generated/inbox-client";
