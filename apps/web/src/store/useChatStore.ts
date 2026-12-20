import { create } from "zustand";
import { toast } from "react-hot-toast";
import axiosInstance from "../lib/axios.config";
import { useAuthStore } from "./useAuthStore";
import type { user } from "../lib/auth.validation";

export type MessageType = "text" | "image" | "gif";

export interface lastMessageType {
  messageId?: string;
  type?: MessageType;
  content: string;
  body?: string;
  sequenceNumber?: number;
  createdAt: string;
  senderId: string;
  readAt?: string | null;
  deliveredAt?: string | null;
}

interface GatewayMessage {
  id: string;
  chatId: string;
  senderId: string;
  clientMessageId?: string;
  sequenceNumber: number;
  type: MessageType;
  body: string;
  createdAt: string;
  offset?: number;
}

type AckResponse =
  | { success: false; error: string }
  | {
      success: true;
      duplicate?: boolean;
      messageId: string;
      sequenceNumber: number;
      createdAt: string;
    };

export interface Chat {
  _id: string;
  type: "direct" | "group";
  name?: string | null;
  avatarUrl?: string | null;
  memberCount: number;
  participants: user[];
  peer?: user | null;
  lastMessage: lastMessageType | null;
  updatedAt: string;
  unreadCount: number;
  lastSequenceNumber?: number;
  lastReadSequenceNumber?: number;
  otherLastDeliveredSequenceNumber?: number;
  otherLastReadSequenceNumber?: number;
}

export interface Message {
  _id: string;
  chatId: string;
  type: MessageType;
  content: string;
  body: string;
  sequenceNumber?: number;
  clientMessageId?: string;
  senderId: string;
  createdAt: string;
  status?: "sending" | "sent" | "failed";
}

export interface TChatStore {
  chats: Chat[];
  messages: Record<string, Message[]>;
  hasMoreMessages: Record<string, boolean>;
  currentChat: Chat | null;
  isChatsLoading: boolean;
  isMessagesLoading: boolean;
  isLoadingOlder: boolean;
  socketInitialized: boolean;

  setCurrentChat: (chat: Chat | null) => void;
  upsertChat: (chat: Chat) => Chat;
  fetchChats: () => Promise<void>;
  fetchMessages: (chatId: string) => Promise<void>;
  fetchOlderMessages: (chatId: string) => Promise<void>;
  sendMessage: (chatId: string, body: string, type?: MessageType) => void;
  markAsRead: (chatId: string, sequenceNumber?: number) => void;
  initSocket: () => void;
  cleanupSocket: () => void;
  reset: () => void;
}

export function normalizeChat(raw: Partial<Chat> & { _id?: string; id?: string }): Chat {
  const id = raw._id || raw.id || "";
  const peer = raw.peer ?? null;
  const participants: user[] = Array.isArray(raw.participants)
    ? raw.participants
    : peer
      ? [peer]
      : [];
  const type = raw.type === "group" ? "group" : "direct";

  return {
    _id: id,
    type,
    name: raw.name ?? null,
    avatarUrl: raw.avatarUrl ?? null,
    memberCount: raw.memberCount ?? (type === "group" ? participants.length + 1 : 2),
    participants,
    peer,
    lastMessage: raw.lastMessage
      ? {
          ...raw.lastMessage,
          type: raw.lastMessage.type || "text",
          content: raw.lastMessage.content ?? raw.lastMessage.body ?? "",
          body: raw.lastMessage.body ?? raw.lastMessage.content ?? "",
        }
      : null,
    updatedAt: raw.updatedAt || new Date().toISOString(),
    unreadCount: raw.unreadCount ?? 0,
    lastSequenceNumber: raw.lastSequenceNumber ?? 0,
    lastReadSequenceNumber: raw.lastReadSequenceNumber ?? 0,
    otherLastDeliveredSequenceNumber: raw.otherLastDeliveredSequenceNumber ?? 0,
    otherLastReadSequenceNumber: raw.otherLastReadSequenceNumber ?? 0,
  };
}

interface ApiMessagePayload {
  _id?: string;
  id?: string;
  chatId: string;
  type?: MessageType;
  body?: string;
  content?: string;
  sequenceNumber?: number;
  clientMessageId?: string;
  senderId: string;
  createdAt: string;
}

function normalizeApiMessage(raw: ApiMessagePayload): Message {
  const body = raw.body ?? raw.content ?? "";
  return {
    _id: raw._id ?? raw.id ?? "",
    chatId: raw.chatId,
    type: raw.type === "image" || raw.type === "gif" ? raw.type : "text",
    content: body,
    body,
    sequenceNumber: raw.sequenceNumber,
    clientMessageId: raw.clientMessageId,
    senderId: raw.senderId,
    createdAt: raw.createdAt,
    status: "sent",
  };
}

function normalizeGatewayMessage(msg: GatewayMessage): Message {
  return {
    _id: msg.id,
    chatId: msg.chatId,
    type: msg.type === "image" || msg.type === "gif" ? msg.type : "text",
    content: msg.body,
    body: msg.body,
    sequenceNumber: msg.sequenceNumber,
    clientMessageId: msg.clientMessageId,
    senderId: msg.senderId,
    createdAt: msg.createdAt,
    status: "sent",
  };
}

function sortMessages(msgs: Message[]): Message[] {
  return [...msgs].sort(
    (a, b) =>
      (a.sequenceNumber ?? Number.MAX_SAFE_INTEGER) -
        (b.sequenceNumber ?? Number.MAX_SAFE_INTEGER) ||
      +new Date(a.createdAt) - +new Date(b.createdAt)
  );
}

function sortChats(chats: Chat[]): Chat[] {
  return [...chats].sort(
    (a, b) => +new Date(b.updatedAt || 0) - +new Date(a.updatedAt || 0)
  );
}

function generateClientMessageId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export const useChatStore = create<TChatStore>((set, get) => ({
  chats: [],
  messages: {},
  hasMoreMessages: {},
  currentChat: null,
  isChatsLoading: false,
  isMessagesLoading: false,
  isLoadingOlder: false,
  socketInitialized: false,

  setCurrentChat: (chat) => {
    set({ currentChat: chat ? normalizeChat(chat) : null });
  },

  upsertChat: (rawChat) => {
    const normalized = normalizeChat(rawChat);
    set((s) => {
      const idx = s.chats.findIndex((c) => c._id === normalized._id);
      const nextChats =
        idx === -1
          ? [normalized, ...s.chats]
          : s.chats.map((c) => (c._id === normalized._id ? { ...c, ...normalized } : c));
      return {
        chats: sortChats(nextChats),
        currentChat:
          s.currentChat?._id === normalized._id
            ? { ...s.currentChat, ...normalized }
            : s.currentChat,
      };
    });
    return normalized;
  },

  fetchChats: async () => {
    set({ isChatsLoading: true });
    try {
      const { data } = await axiosInstance.get("/chats");
      if (!data.success) throw new Error(data.error || "Failed to load chats");

      const chats = sortChats((data.chats || []).map(normalizeChat));

      set((s) => {
        const refreshedCurrent = s.currentChat
          ? chats.find((c) => c._id === s.currentChat?._id) ?? s.currentChat
          : null;
        return { chats, currentChat: refreshedCurrent };
      });
    } catch {
      toast.error("Failed to load chats");
    } finally {
      set({ isChatsLoading: false });
    }
  },

  fetchMessages: async (chatId: string) => {
    set({ isMessagesLoading: true });
    try {
      const { data } = await axiosInstance.get(`/chats/${chatId}/messages`, {
        params: { limit: 50 },
      });
      if (!data.success) throw new Error(data.error || "Failed to load messages");

      const sorted = sortMessages((data.messages || []).map(normalizeApiMessage));
      const latestSeq = sorted.reduce(
        (max, m) => Math.max(max, m.sequenceNumber ?? 0),
        0
      );

      set((s) => ({
        messages: { ...s.messages, [chatId]: sorted },
        hasMoreMessages: { ...s.hasMoreMessages, [chatId]: Boolean(data.hasMore) },
      }));

      get().markAsRead(chatId, latestSeq || undefined);
    } catch {
      toast.error("Failed to load messages");
    } finally {
      set({ isMessagesLoading: false });
    }
  },

  fetchOlderMessages: async (chatId: string) => {
    const { isLoadingOlder, messages, hasMoreMessages } = get();
    if (isLoadingOlder || !hasMoreMessages[chatId]) return;

    const existing = messages[chatId] || [];
    const oldestSeq = existing.find((m) => typeof m.sequenceNumber === "number")?.sequenceNumber;
    if (!oldestSeq || oldestSeq <= 1) {
      set((s) => ({
        hasMoreMessages: { ...s.hasMoreMessages, [chatId]: false },
      }));
      return;
    }

    set({ isLoadingOlder: true });
    try {
      const { data } = await axiosInstance.get(`/chats/${chatId}/messages`, {
        params: { before: oldestSeq, limit: 50 },
      });
      if (!data.success) throw new Error(data.error || "Failed to load older messages");

      const older = (data.messages || []).map(normalizeApiMessage);

      set((s) => {
        const current = s.messages[chatId] || [];
        const existingIds = new Set(current.map((m) => m._id));
        const merged = [
          ...older.filter((m: Message) => !existingIds.has(m._id)),
          ...current,
        ];
        return {
          messages: { ...s.messages, [chatId]: sortMessages(merged) },
          hasMoreMessages: { ...s.hasMoreMessages, [chatId]: Boolean(data.hasMore) },
        };
      });
    } catch {
      toast.error("Failed to load older messages");
    } finally {
      set({ isLoadingOlder: false });
    }
  },

  sendMessage: (chatId: string, body: string, type: MessageType = "text") => {
    const socket = useAuthStore.getState().socket;
    if (!socket?.connected) {
      toast.error("Not connected to server");
      return;
    }

    const userId = useAuthStore.getState().authUser?._id;
    if (!userId) {
      toast.error("User not authenticated");
      return;
    }

    const { currentChat } = get();
    if (!currentChat || currentChat._id !== chatId) return;

    const trimmed = body.trim();
    if (!trimmed) return;

    if (
      (type === "image" || type === "gif") &&
      !trimmed.startsWith("https://") &&
      !trimmed.startsWith("http://")
    ) {
      toast.error("Media URL must start with http:// or https://");
      return;
    }

    const clientMessageId = generateClientMessageId();
    const tempId = `temp-${clientMessageId}`;
    const nowIso = new Date().toISOString();

    const optimisticMessage: Message = {
      _id: tempId,
      chatId,
      type,
      content: trimmed,
      body: trimmed,
      clientMessageId,
      senderId: userId,
      createdAt: nowIso,
      status: "sending",
    };

    set((s) => ({
      messages: {
        ...s.messages,
        [chatId]: [...(s.messages[chatId] || []), optimisticMessage],
      },
      chats: sortChats(
        s.chats.map((c) =>
          c._id === chatId
            ? {
                ...c,
                lastMessage: {
                  type,
                  content: trimmed,
                  body: trimmed,
                  createdAt: nowIso,
                  senderId: userId,
                },
                updatedAt: nowIso,
              }
            : c
        )
      ),
    }));

    socket.emit(
      "message:send",
      {
        chatId,
        clientMessageId,
        type,
        body: trimmed,
      },
      (response: AckResponse) => {
        if (!response?.success) {
          toast.error(response?.error || "Failed to send message");

          set((s) => ({
            messages: {
              ...s.messages,
              [chatId]: (s.messages[chatId] || []).filter((m) => m._id !== tempId),
            },
          }));
          return;
        }

        set((s) => {
          const updatedMsgs = sortMessages(
            (s.messages[chatId] || []).map((m) =>
              m._id === tempId
                ? {
                    ...m,
                    _id: response.messageId,
                    sequenceNumber: response.sequenceNumber,
                    createdAt: response.createdAt,
                    status: "sent" as const,
                  }
                : m
            )
          );

          const updatedChats = sortChats(
            s.chats.map((c) =>
              c._id === chatId
                ? {
                    ...c,
                    lastSequenceNumber: Math.max(
                      c.lastSequenceNumber ?? 0,
                      response.sequenceNumber
                    ),
                    lastReadSequenceNumber: Math.max(
                      c.lastReadSequenceNumber ?? 0,
                      response.sequenceNumber
                    ),
                    lastMessage: c.lastMessage
                      ? {
                          ...c.lastMessage,
                          messageId: response.messageId,
                          sequenceNumber: response.sequenceNumber,
                          createdAt: response.createdAt,
                        }
                      : null,
                    updatedAt: response.createdAt,
                  }
                : c
            )
          );

          return {
            messages: { ...s.messages, [chatId]: updatedMsgs },
            chats: updatedChats,
          };
        });
      }
    );
  },

  markAsRead: (chatId: string, sequenceNumber?: number) => {
    const chat = get().chats.find((c) => c._id === chatId);
    const seq = sequenceNumber ?? chat?.lastSequenceNumber ?? 0;

    set((s) => ({
      chats: s.chats.map((c) =>
        c._id === chatId
          ? {
              ...c,
              unreadCount: 0,
              lastReadSequenceNumber: Math.max(c.lastReadSequenceNumber ?? 0, seq),
            }
          : c
      ),
      currentChat:
        s.currentChat?._id === chatId
          ? {
              ...s.currentChat,
              unreadCount: 0,
              lastReadSequenceNumber: Math.max(
                s.currentChat.lastReadSequenceNumber ?? 0,
                seq
              ),
            }
          : s.currentChat,
    }));

    const socket = useAuthStore.getState().socket;
    if (socket?.connected && seq > 0) {
      socket.emit("ack:delivery", {
        offset: 0,
        chatId,
        sequenceNumber: seq,
        lastReadSequenceNumber: seq,
      });
    }
  },

  initSocket: () => {
    const socket = useAuthStore.getState().socket;
    const userId = useAuthStore.getState().authUser?._id;
    if (!socket) return;

    get().cleanupSocket();

    const applyIncomingMessage = (rawMsg: GatewayMessage, fromBacklog = false) => {
      const msg = normalizeGatewayMessage(rawMsg);
      const { currentChat, chats } = get();
      const isCurrentChat = currentChat?._id === msg.chatId;
      const isFromMe = msg.senderId === userId;
      const chatExists = chats.some((c) => c._id === msg.chatId);

      set((s) => {
        const existing = s.messages[msg.chatId] || [];
        const alreadyExists = existing.some(
          (m) =>
            m._id === msg._id ||
            (msg.clientMessageId && m.clientMessageId === msg.clientMessageId)
        );
        if (alreadyExists) return s;

        const nextMessages = sortMessages([...existing, msg]);
        const nextChats = sortChats(
          s.chats.map((c) => {
            if (c._id !== msg.chatId) return c;
            const latestSeq = Math.max(c.lastSequenceNumber ?? 0, msg.sequenceNumber ?? 0);
            const shouldIncrementUnread = !isCurrentChat && !isFromMe;
            return {
              ...c,
              lastSequenceNumber: latestSeq,
              lastReadSequenceNumber: isCurrentChat
                ? Math.max(c.lastReadSequenceNumber ?? 0, msg.sequenceNumber ?? 0)
                : c.lastReadSequenceNumber,
              lastMessage:
                !c.lastMessage ||
                (msg.sequenceNumber ?? 0) >= (c.lastMessage.sequenceNumber ?? 0)
                  ? {
                      messageId: msg._id,
                      type: msg.type,
                      content: msg.content,
                      body: msg.body,
                      sequenceNumber: msg.sequenceNumber,
                      createdAt: msg.createdAt,
                      senderId: msg.senderId,
                    }
                  : c.lastMessage,
              updatedAt:
                +new Date(msg.createdAt) >= +new Date(c.updatedAt)
                  ? msg.createdAt
                  : c.updatedAt,
              unreadCount: shouldIncrementUnread
                ? c.unreadCount + 1
                : isCurrentChat
                  ? 0
                  : c.unreadCount,
            };
          })
        );

        return {
          messages: {
            ...s.messages,
            [msg.chatId]: nextMessages,
          },
          chats: nextChats,
        };
      });

      if (!chatExists) {
        void get().fetchChats();
      }

      if (!fromBacklog) {
        const liveOffset = typeof rawMsg.offset === "number" ? rawMsg.offset : 0;
        if (userId && liveOffset > 0) {
          const storageKey = `pingchat:lastOffset:${userId}`;
          const prevOffset = Number(localStorage.getItem(storageKey) || "0");
          if (liveOffset > prevOffset) {
            localStorage.setItem(storageKey, String(liveOffset));
          }
        }

        if (!isFromMe && msg.sequenceNumber) {
          socket.emit("ack:delivery", {
            offset: liveOffset,
            chatId: msg.chatId,
            sequenceNumber: msg.sequenceNumber,
            lastReadSequenceNumber: isCurrentChat ? msg.sequenceNumber : 0,
          });
        } else if (isFromMe && liveOffset > 0) {
          socket.emit("ack:delivery", { offset: liveOffset });
        }
      }
    };

    socket.on("message.created", (rawMsg: GatewayMessage) => {
      applyIncomingMessage(rawMsg, false);
    });

    socket.on(
      "watermark.updated",
      (payload: {
        chatId: string;
        userId: string;
        lastDeliveredSequenceNumber?: number;
        lastReadSequenceNumber?: number;
      }) => {
        if (!payload?.chatId || !payload?.userId) return;

        set((s) => {
          const updateChatWatermark = (c: Chat): Chat => {
            if (c._id !== payload.chatId) return c;
            const participants = (c.participants || []).map((p) => {
              if (p._id !== payload.userId) return p;
              return {
                ...p,
                lastDeliveredSequenceNumber: Math.max(
                  p.lastDeliveredSequenceNumber ?? 0,
                  payload.lastDeliveredSequenceNumber ?? 0
                ),
                lastReadSequenceNumber: Math.max(
                  p.lastReadSequenceNumber ?? 0,
                  payload.lastReadSequenceNumber ?? 0
                ),
              };
            });

            const otherLastDeliveredSequenceNumber =
              participants.length > 0
                ? Math.min(...participants.map((p) => p.lastDeliveredSequenceNumber ?? 0))
                : c.otherLastDeliveredSequenceNumber ?? 0;
            const otherLastReadSequenceNumber =
              participants.length > 0
                ? Math.min(...participants.map((p) => p.lastReadSequenceNumber ?? 0))
                : c.otherLastReadSequenceNumber ?? 0;

            return {
              ...c,
              participants,
              otherLastDeliveredSequenceNumber,
              otherLastReadSequenceNumber,
            };
          };

          const chats = s.chats.map(updateChatWatermark);
          const currentChat = s.currentChat ? updateChatWatermark(s.currentChat) : null;
          return { chats, currentChat };
        });
      }
    );

    // Paginated offline backlog sync on connect/reconnect
    if (userId) {
      const storageKey = `pingchat:lastOffset:${userId}`;
      const syncPage = (cursor: number) => {
        socket.emit(
          "sync:backlog",
          { lastOffset: cursor, limit: 50 },
          (res: {
            success: boolean;
            items?: Array<{ offset?: number; payloadJson: string }>;
            hasMore?: boolean;
          }) => {
            if (!res?.success || !res.items || res.items.length === 0) return;

            let maxOffset = cursor;
            const chatMaxSeq = new Map<string, number>();

            for (const item of res.items) {
              try {
                const payload = JSON.parse(item.payloadJson);
                if (payload?.id && payload?.body) {
                  applyIncomingMessage(payload, true);
                  if (payload.chatId && typeof payload.sequenceNumber === "number") {
                    chatMaxSeq.set(
                      payload.chatId,
                      Math.max(chatMaxSeq.get(payload.chatId) ?? 0, payload.sequenceNumber)
                    );
                  }
                }
                if (typeof item.offset === "number" && item.offset > maxOffset) {
                  maxOffset = item.offset;
                }
              } catch {
                // ignore malformed backlog item
              }
            }

            if (maxOffset > cursor) {
              localStorage.setItem(storageKey, String(maxOffset));
              const entries = Array.from(chatMaxSeq.entries());
              if (entries.length === 0) {
                socket.emit("ack:delivery", { offset: maxOffset });
              } else {
                entries.forEach(([cid, seq], idx) => {
                  const isActive = get().currentChat?._id === cid;
                  socket.emit("ack:delivery", {
                    offset: idx === 0 ? maxOffset : 0,
                    chatId: cid,
                    sequenceNumber: seq,
                    lastReadSequenceNumber: isActive ? seq : 0,
                  });
                });
              }

              if (res.hasMore) {
                syncPage(maxOffset);
              }
            }
          }
        );
      };

      const lastOffset = Number(localStorage.getItem(storageKey) || "0");
      syncPage(lastOffset);
    }

    set({ socketInitialized: true });
  },

  cleanupSocket: () => {
    const socket = useAuthStore.getState().socket;
    if (!socket) return;

    socket.off("message.created");
    socket.off("watermark.updated");
  },

  reset: () => {
    get().cleanupSocket();
    set({
      chats: [],
      messages: {},
      hasMoreMessages: {},
      currentChat: null,
      isChatsLoading: false,
      isMessagesLoading: false,
      isLoadingOlder: false,
      socketInitialized: false,
    });
  },
}));
