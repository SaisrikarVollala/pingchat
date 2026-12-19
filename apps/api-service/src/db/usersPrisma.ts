import { PrismaClient } from "../generated/users-client";

declare global {
  var __usersPrisma: PrismaClient | undefined;
}

export const usersPrisma =
  globalThis.__usersPrisma ||
  new PrismaClient({
    datasources: {
      db: {
        url: process.env.USERS_DATABASE_URL || process.env.DATABASE_URL,
      },
    },
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalThis.__usersPrisma = usersPrisma;
}

export * from "../generated/users-client";
