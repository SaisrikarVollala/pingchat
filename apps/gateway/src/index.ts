import dotenv from "dotenv";
dotenv.config();

import http from "node:http";
import { Server } from "socket.io";
import { setupGatewaySocket } from "./socket";

const PORT = Number(process.env.GATEWAY_PORT || 3001);
const CLIENT_URL = process.env.CLIENT_URL || "http://localhost:5173";
const GATEWAY_ID = process.env.GATEWAY_ID || `gw-${Math.random().toString(36).slice(2, 8)}`;

const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end(`PingChat Gateway ${GATEWAY_ID} is active`);
});

const io = new Server(server, {
  cors: {
    origin: CLIENT_URL,
    credentials: true,
    methods: ["GET", "POST"],
  },
  pingTimeout: 30000,
  pingInterval: 25000,
});

async function main() {
  const gateway = await setupGatewaySocket(io, GATEWAY_ID);

  server.listen(PORT, () => {
    console.log(`[gateway] Gateway ${GATEWAY_ID} listening on port ${PORT}`);
  });

  const shutdown = async () => {
    console.log(`[gateway] Shutting down gateway ${GATEWAY_ID}...`);
    await gateway.stop();
    io.close();
    server.close(() => process.exit(0));
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("Gateway startup error:", err);
  process.exit(1);
});
