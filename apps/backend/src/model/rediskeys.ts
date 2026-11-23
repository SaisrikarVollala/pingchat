export const redisKeys = {
  idempotency: (chatId: string, clientId: string, clientMessageId: string) =>
    `idem:${chatId}:${clientId}:${clientMessageId}`,
  chatMembers: (chatId: string) => `chat:${chatId}:members`,
  presence: (userId: string) => `presence:user:${userId}`,
  nodeAlive: (nodeId: string) => `node:${nodeId}:alive`,
  nodeChannel: (nodeId: string) => `ps:node:${nodeId}`,
} as const;
//ps is publish subscribe

export const redisTtl = {
  idempotencySeconds: 300,
  chatMembersSeconds: 3600,
  nodeAliveSeconds: 30,
} as const;

export type ChatEvent<T = unknown> = {
  type: "message.created" | "chat.updated" | "receipt.updated";
  chatId: string;
  originNodeId: string;
  sequenceNumber?: number;
  recipientUserIds: string[];
  excludeClientId?: string;
  payload: T;
};



export type NodeMessage =
  {
    kind: "deliver";
    type: ChatEvent["type"];
    chatId: string;
    sequenceNumber?: number;
    payload: unknown;
    socketIds: string[];
  }
  | { kind: "disconnect"; socketIds: string[] };
//intercommunication between nodes
