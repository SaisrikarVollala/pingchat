export type MessageType = "text" | "image" | "gif";

export type ReceiptKind = "delivered" | "read";

export interface MessagePayload {
  id: string;
  chatId: string;
  senderId: string;
  clientId: string;
  clientMessageId: string;
  sequenceNumber: number;
  type: MessageType;
  body: string;
  createdAt: string;
}

export interface SendMessageInput {
  chatId: string;
  senderId: string;
  clientId: string;
  clientMessageId: string;
  type: MessageType;
  body: string;
}

export interface ReceiptInput {
  chatId: string;
  userId: string;
  clientId: string;
  kind: ReceiptKind;
  sequenceNumber: number;
}

export interface SyncInput {
  deviceId: string;
  lastOffset: number;
  limit?: number;
}

export interface DevicePresence {
  deviceId: string;
  userId: string;
  gatewayId: string;
  socketId: string;
  connectedAt: string;
}

export interface GatewayLease {
  gatewayId: string;
  address: string;
  grpcPort: number;
  lastHeartbeat: string;
}

export interface OutboxEvent<T = unknown> {
  id: string;
  chatId: string;
  eventType: "message.created" | "receipt.updated" | "chat.updated";
  aggregateId: string;
  payload: T;
  sequenceNumber?: number;
  recipientUserIds: string[];
  excludeClientId?: string;
}
