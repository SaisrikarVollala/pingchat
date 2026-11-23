import { Types } from "mongoose";
import { Outbox } from "../model";
import { nodeId } from "../config/node";
import { ChatEvent } from "../model/rediskeys";
import { getActiveMemberIds } from "../services/membership.service";
import { routeEvent } from "./router";

type OutboxEvent = {
  _id: Types.ObjectId;
  chatId: Types.ObjectId;
  eventType: "message.created" | "chat.updated";
  payload: { sequenceNumber?: number; clientId?: string };
};

const SWEEP_INTERVAL_MS = 5000;
const SWEEP_GRACE_MS = 2000;
const SWEEP_BATCH_SIZE = 100;
const RESTART_DELAY_MS = 2000;

export function startOutboxRelay() {
  const inFlight = new Set<string>();
  let stream: ReturnType<typeof Outbox.watch> | undefined;
  let sweepTimer: NodeJS.Timeout | undefined;
  let sweeping = false;
  let restarting = false;
  let stopped = false;

  async function dispatch(event: OutboxEvent) {
    const id = event._id.toString();
    if (inFlight.has(id)) return;
    inFlight.add(id);
    try {
      const chatId = event.chatId.toString();
      const message: ChatEvent = {
        type: event.eventType,
        chatId,
        originNodeId: nodeId,
        sequenceNumber: event.payload.sequenceNumber,
        recipientUserIds: await getActiveMemberIds(chatId),
        excludeClientId: event.eventType === "message.created" ? event.payload.clientId : undefined,
        payload: event.payload,
      };
      await routeEvent(message);
      await Outbox.updateOne(
        { _id: event._id, status: "pending" },
        { $set: { status: "published", publishedAt: new Date() }, $inc: { attempts: 1 } }
      );
    } catch (error) {
      console.error("outbox dispatch failed", id, error);
      await Outbox.updateOne({ _id: event._id }, { $inc: { attempts: 1 } }).catch(() => undefined);
    } finally {
      inFlight.delete(id);
    }
  }

  async function sweep(graceMs: number) {
    if (sweeping) return;
    sweeping = true;
    try {
      const cutoff = new Date(Date.now() - graceMs);
      const pending = await Outbox.find({ status: "pending", createdAt: { $lt: cutoff } })
        .sort({ createdAt: 1 })
        .limit(SWEEP_BATCH_SIZE)
        .lean<OutboxEvent[]>();
      for (const event of pending) await dispatch(event);
    } finally {
      sweeping = false;
    }
  }

  function openStream() {
    const opened = Outbox.watch([{ $match: { operationType: "insert" } }]);
    opened.on("change", (change) => {
      if (change.operationType === "insert") void dispatch(change.fullDocument as unknown as OutboxEvent);
    });
    opened.on("error", (error) => {
      console.error("outbox change stream error", error);
      void restart();
    });
    stream = opened;
  }

  async function restart() {
    if (stopped || restarting) return;
    restarting = true;
    await stream?.close().catch(() => undefined);
    stream = undefined;
    setTimeout(() => {
      restarting = false;
      if (stopped) return;
      openStream();
      void sweep(0).catch((error) => console.error("outbox sweep failed", error));
    }, RESTART_DELAY_MS);
  }

  openStream();
  void sweep(0).catch((error) => console.error("outbox sweep failed", error));
  sweepTimer = setInterval(() => {
    void sweep(SWEEP_GRACE_MS).catch((error) => console.error("outbox sweep failed", error));
  }, SWEEP_INTERVAL_MS);

  return {
    async stop() {
      stopped = true;
      if (sweepTimer) clearInterval(sweepTimer);
      await stream?.close().catch(() => undefined);
    },
  };
}
