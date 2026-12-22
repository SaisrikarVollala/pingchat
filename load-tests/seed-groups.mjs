import { createRequire } from "node:module";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "..");

function loadEnvFile(filePath) {
  const out = {};
  if (!fs.existsSync(filePath)) return out;
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "").trim();
  }
  return out;
}

const apiEnv = loadEnvFile(path.join(ROOT, "apps/api-service/.env"));
const chatEnv = loadEnvFile(path.join(ROOT, "packages/chat-db/.env"));
const gwEnv = loadEnvFile(path.join(ROOT, "apps/gateway/.env"));

const CHAT_DB_URL = chatEnv.CHAT_SHARD_DATABASE_URL || apiEnv.CHAT_SHARD_DATABASE_URL;
const JWT_SECRET = gwEnv.JWT_SECRET || apiEnv.JWT_SECRET;

if (!CHAT_DB_URL.includes("localhost") && !CHAT_DB_URL.includes("127.0.0.1")) {
  throw new Error("Refusing to seed groups into non-local DB");
}

const { PrismaClient: ChatClient } = require(
  path.join(ROOT, "packages/chat-db/node_modules/.prisma/chat-client")
);
const jwt = require(path.join(ROOT, "apps/gateway/node_modules/jsonwebtoken"));

const chatPrisma = new ChatClient({ datasources: { db: { url: CHAT_DB_URL } } });

const GROUP_COUNT = 10;
const MEMBERS_PER_GROUP = 1000;

async function main() {
  const start = Date.now();
  const groupPool = [];

  for (let g = 0; g < GROUP_COUNT; g++) {
    const groupId = `st-group-${String(g).padStart(3, "0")}`;
    const startUserIdx = g * MEMBERS_PER_GROUP;
    const creatorId = `st-user-${String(startUserIdx).padStart(5, "0")}`;

    const existing = await chatPrisma.chat.findUnique({ where: { id: groupId } });
    if (!existing) {
      await chatPrisma.chat.create({
        data: {
          id: groupId,
          type: "group",
          name: `LoadTest Group ${g} (1000 members)`,
          createdById: creatorId,
          memberCount: MEMBERS_PER_GROUP,
          lastSequenceNumber: 0,
        },
      });

      const memberships = [];
      for (let m = 0; m < MEMBERS_PER_GROUP; m++) {
        memberships.push({
          id: crypto.randomUUID(),
          chatId: groupId,
          userId: `st-user-${String(startUserIdx + m).padStart(5, "0")}`,
        });
      }
      await chatPrisma.membership.createMany({ data: memberships, skipDuplicates: true });
      console.log(`[seed-groups] Created ${groupId} with ${MEMBERS_PER_GROUP} members`);
    } else {
      console.log(`[seed-groups] Reusing ${groupId}`);
    }

    // Create 10 sender tokens per group (100 total group senders across 10 groups)
    for (let s = 0; s < 10; s++) {
      const idx = startUserIdx + s;
      const userId = `st-user-${String(idx).padStart(5, "0")}`;
      const username = `st_u_${idx}`;
      const token = jwt.sign(
        { _id: userId, username, email: `${username}@loadtest.local` },
        JWT_SECRET,
        { expiresIn: "2h", issuer: "PingChat" }
      );
      groupPool.push({ userId, chatId: groupId, token });
    }
  }

  const outPath = path.join(import.meta.dirname, "results", "group-pool.json");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(groupPool));

  // Also sign 10,000 direct chat sender tokens (reuses already-seeded st-user-* & st-chat-*)
  const directPool = [];
  for (let k = 0; k < 10000; k++) {
    const userId = `st-user-${String(k * 2).padStart(5, "0")}`;
    const username = `st_u_${k * 2}`;
    const chatId = `st-chat-${String(k).padStart(5, "0")}`;
    const token = jwt.sign(
      { _id: userId, username, email: `${username}@loadtest.local` },
      JWT_SECRET,
      { expiresIn: "2h", issuer: "PingChat" }
    );
    directPool.push({ userId, chatId, token });
  }
  const directOutPath = path.join(import.meta.dirname, "results", "direct-pool.json");
  fs.writeFileSync(directOutPath, JSON.stringify(directPool));

  console.log(
    `[seed-groups] Done in ${((Date.now() - start) / 1000).toFixed(1)}s (${GROUP_COUNT} groups x ${MEMBERS_PER_GROUP} members, ${groupPool.length} group tokens, ${directPool.length} direct tokens)`
  );
}

main()
  .catch((err) => {
    console.error("[seed-groups] Failed:", err);
    process.exitCode = 1;
  })
  .finally(() => chatPrisma.$disconnect());
