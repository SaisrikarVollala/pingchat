import dotenv from "dotenv";
dotenv.config();

import { startRelayWorker } from "./relay";

const worker = startRelayWorker();

const shutdown = async () => {
  console.log("Shutting down relay-worker...");
  await worker.stop();
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
