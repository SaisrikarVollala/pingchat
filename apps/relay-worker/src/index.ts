import dotenv from "dotenv";
dotenv.config();

import { startRelayWorker } from "./relay";

const worker = startRelayWorker();

const shutdown = () => {
  console.log("Shutting down relay-worker...");
  worker.stop();
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
