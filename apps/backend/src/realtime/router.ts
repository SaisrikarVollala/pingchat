import { ChatEvent } from "../model/rediskeys";
import { PresenceEntry, findAliveNodes, lookupPresence, removeStaleEntries } from "./presence";
import { publishToNode } from "./pubsub";

export async function routeEvent(event: ChatEvent) {
  const entries = (await lookupPresence(event.recipientUserIds)).filter(
    (entry) => entry.clientId !== event.excludeClientId
  );
  if (entries.length === 0) return;

  const alive = await findAliveNodes([...new Set(entries.map((entry) => entry.nodeId))]);

  const socketsByNode = new Map<string, string[]>();
  const stale: PresenceEntry[] = [];
  for (const entry of entries) {
    if (!alive.has(entry.nodeId)) {
      stale.push(entry);
      continue;
    }
    const sockets = socketsByNode.get(entry.nodeId) ?? [];
    sockets.push(entry.socketId);
    socketsByNode.set(entry.nodeId, sockets);
  }

  await Promise.all(
    [...socketsByNode].map(([targetNodeId, socketIds]) =>
      publishToNode(targetNodeId, {
        kind: "deliver",
        type: event.type,
        chatId: event.chatId,
        sequenceNumber: event.sequenceNumber,
        payload: event.payload,
        socketIds,
      })
    )
  );

  if (stale.length > 0) await removeStaleEntries(stale);
}
