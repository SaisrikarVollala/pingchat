import { create } from "zustand";
import { toast } from "react-hot-toast";
import axiosInstance from "../lib/axios.config";
import { useAuthStore } from "./useAuthStore";
import type { user } from "../lib/auth.validation";
import { formatMessageTime } from "../lib/formatMessageTime";

export interface lastMessageType {
  content: string;
  body?: string;
  sequenceNumber?: number;
  createdAt: string;
  senderId: string;
  readAt: string | null;
  deliveredAt: string | null;
}

interface GatewayMessage {
  id: string;
  chatId: string;
  senderId: string;
  clientMessageId?: string;
  sequenceNumber: number;
  type: "text" | "image" | "gif";
  body: string;
  createdAt: string;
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
  participants: user[];
  lastMessage: lastMessageType | null;
  updatedAt: string;
  unreadCount: number;
  isOnline?: boolean;
  lastSequenceNumber?: number;
  lastReadSequenceNumber?: number;
}

export interface Message {
  _id: string;
  chatId: string;
  content: string;
  body?: string;
  sequenceNumber?: number;
  clientMessageId?: string;
  senderId: string;
  createdAt: string;
  deliveredAt: string | null;
  readAt: string | null;
}

export interface TChatStore {
  chats: Chat[];
  messages: Record<string, Message[]>;
  currentChat: Chat | null;
  isLoading: boolean;
  socketInitialized: boolean;

  setCurrentChat: (chat: Chat | null) => void;
  fetchChats: () => Promise<void>;
  fetchMessages: (chatId: string) => Promise<void>;
  sendMessage: (chatId: string, content: string) => void;
  markAsRead: (chatId: string, otherUserId?: string) => void;
  initSocket: () => void;
  cleanupSocket: () => void;
  reset: () => void;
}

function normalizeGatewayMessage(msg: GatewayMessage): Message {
  return {
    _id: msg.id,
    chatId: msg.chatId,
    content: msg.body,
    body: msg.body,
    sequenceNumber: msg.sequenceNumber,
    clientMessageId: msg.clientMessageId,
    senderId: msg.senderId,
    createdAt: msg.createdAt,
    deliveredAt: null,
    readAt: null,
  };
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
  currentChat: null,
  isLoading: false,
  socketInitialized: false,

  setCurrentChat: (chat) => set({ currentChat: chat }),

  fetchChats: async () => {
    set({ isLoading: true });
    try {
      const { data } = await axiosInstance.get("/chats");
      if (!data.success) throw new Error(data.error);

      const chats: Chat[] = data.chats.sort(
        (a: Chat, b: Chat) => +new Date(b.updatedAt) - +new Date(a.updatedAt)
      );

      set({ chats });
    } catch {
      toast.error("Failed to load chats");
    } finally {
      set({ isLoading: false });
    }
  },

  fetchMessages: async (chatId: string) => {
    set({ isLoading: true });
    try {
      const { data } = await axiosInstance.get(`/chats/${chatId}/messages`);
      if (!data.success) throw new Error(data.error);

      const sorted: Message[] = [...data.messages]
        .map((m: any) => ({
          ...m,
          content: m.content ?? m.body ?? "",
          deliveredAt: m.deliveredAt ?? null,
          readAt: m.readAt ?? null,
        }))
        .sort(
          (a: Message, b: Message) =>
            (a.sequenceNumber ?? 0) - (b.sequenceNumber ?? 0) ||
            +new Date(a.createdAt) - +new Date(b.createdAt)
        );

      set((s) => ({
        messages: { ...s.messages, [chatId]: sorted },
      }));

      get().markAsRead(chatId);
    } catch {
      toast.error("Failed to load messages");
    } finally {
      set({ isLoading: false });
    }
  },

  sendMessage: (chatId: string, content: string) => {
    const socket = useAuthStore.getState().socket;
    if (!socket?.connected) return toast.error("Not connected");

    const userId = useAuthStore.getState().authUser?._id;
    if (!userId) return toast.error("User not authenticated");

    const { currentChat } = get();
    if (!currentChat) return toast.error("No chat selected");
    if (currentChat._id !== chatId) return;

    const trimmed = content.trim();
    if (!trimmed) return;

    const clientMessageId = generateClientMessageId();
    const tempId = `temp-${clientMessageId}`;

    const optimisticMessage: Message = {
      _id: tempId,
      chatId,
      content: trimmed,
      body: trimmed,
      clientMessageId,
      senderId: userId,
      createdAt: new Date().toISOString(),
      deliveredAt: null,
      readAt: null,
    };

    set((s) => ({
      messages: {
        ...s.messages,
        [chatId]: [...(s.messages[chatId] || []), optimisticMessage],
      },
      chats: s.chats
        .map((c) =>
          c._id === chatId
            ? {
                ...c,
                lastMessage: {
                  content: trimmed,
                  body: trimmed,
                  createdAt: optimisticMessage.createdAt,
                  senderId: userId,
                  deliveredAt: null,
                  readAt: null,
                },
                updatedAt: optimisticMessage.createdAt,
              }
            : c
        )
        .sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt)),
    }));

    socket.emit(
      "message:send",
      {
        chatId,
        clientMessageId,
        type: "text",
        body: trimmed,
      },
      (response: AckResponse) => {
        if (!response.success) {
          toast.error(response.error || "Failed to send message");

          set((s) => ({
            messages: {
              ...s.messages,
              [chatId]: (s.messages[chatId] || []).filter((m) => m._id !== tempId),
            },
          }));
          return;
        }

        set((s) => ({
          messages: {
            ...s.messages,
            [chatId]: (s.messages[chatId] || []).map((m) =>
              m._id === tempId
                ? {
                    ...m,
                    _id: response.messageId,
                    sequenceNumber: response.sequenceNumber,
                    createdAt: response.createdAt,
                  }
                : m
            ),
          },
          chats: s.chats
            .map((c) =>
              c._id === chatId
                ? {
                    ...c,
                    lastSequenceNumber: response.sequenceNumber,
                    lastMessage: c.lastMessage
                      ? {
                          ...c.lastMessage,
                          sequenceNumber: response.sequenceNumber,
                          createdAt: response.createdAt,
                        }
                      : null,
                    updatedAt: response.createdAt,
                  }
                : c
            )
            .sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt)),
        }));
      }
    );
  },

  markAsRead: (chatId: string) => {
    set((s) => ({
      messages: {
        ...s.messages,
        [chatId]: (s.messages[chatId] || []).map((m) => ({
          ...m,
          readAt: m.readAt || formatMessageTime(new Date()),
        })),
      },
      chats: s.chats.map((c) =>
        c._id === chatId ? { ...c, unreadCount: 0 } : c
      ),
    }));
  },

  initSocket: () => {
    const socket = useAuthStore.getState().socket;
    const userId = useAuthStore.getState().authUser?._id;
    if (!socket) return;

    get().cleanupSocket();

    const applyIncomingMessage = (rawMsg: GatewayMessage) => {
      const msg = normalizeGatewayMessage(rawMsg);
      const { currentChat } = get();
      const isCurrentChat = currentChat?._id === msg.chatId;

      set((s) => {
        const existing = s.messages[msg.chatId] || [];
        const alreadyExists = existing.some(
          (m) =>
            m._id === msg._id ||
            (msg.clientMessageId && m.clientMessageId === msg.clientMessageId)
        );
        if (alreadyExists) return s;

        return {
          messages: {
            ...s.messages,
            [msg.chatId]: [...existing, msg],
          },
          chats: s.chats
            .map((c) =>
              c._id === msg.chatId
                ? {
                    ...c,
                    lastSequenceNumber: msg.sequenceNumber,
                    lastMessage: {
                      content: msg.content,
                      body: msg.body,
                      sequenceNumber: msg.sequenceNumber,
                      createdAt: msg.createdAt,
                      senderId: msg.senderId,
                      deliveredAt: null,
                      readAt: null,
                    },
                    updatedAt: msg.createdAt,
                    unreadCount: isCurrentChat ? c.unreadCount : c.unreadCount + 1,
                  }
                : c
            )
            .sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt)),
        };
      });
    };

    socket.on("message.created", (rawMsg: GatewayMessage) => {
      applyIncomingMessage(rawMsg);
    });

    socket.on("user:online", (onlineUserId: string) => {
      set((s) => ({
        chats: s.chats.map((c) =>
          c.participants.some((p) => p._id === onlineUserId)
            ? { ...c, isOnline: true }
            : c
        ),
      }));
    });

    socket.on("user:offline", (offlineUserId: string) => {
      set((s) => ({
        chats: s.chats.map((c) =>
          c.participants.some((p) => p._id === offlineUserId)
            ? { ...c, isOnline: false }
            : c
        ),
      }));
    });

    // Sync offline backlog for this user on connect
    if (userId) {
      const storageKey = `pingchat:lastOffset:${userId}`;
      const lastOffset = Number(localStorage.getItem(storageKey) || "0");

      socket.emit(
        "sync:backlog",
        { lastOffset, limit: 50 },
        (res: { success: boolean; items?: any[]; hasMore?: boolean }) => {
          if (!res?.success || !res.items || res.items.length === 0) return;

          let maxOffset = lastOffset;
          for (const item of res.items) {
            try {
              const payload = JSON.parse(item.payloadJson);
              if (payload?.id && payload?.body) {
                applyIncomingMessage(payload);
              }
              if (typeof item.offset === "number" && item.offset > maxOffset) {
                maxOffset = item.offset;
              }
            } catch {
              // ignore malformed backlog item
            }
          }

          if (maxOffset > lastOffset) {
            localStorage.setItem(storageKey, String(maxOffset));
            socket.emit("ack:delivery", { offset: maxOffset });
          }
        }
      );
    }

    set({ socketInitialized: true });
  },

  cleanupSocket: () => {
    const socket = useAuthStore.getState().socket;
    if (!socket) return;

    socket.off("message.created");
    socket.off("user:online");
    socket.off("user:offline");
  },

  reset: () => {
    get().cleanupSocket();
    set({
      chats: [],
      messages: {},
      currentChat: null,
      isLoading: false,
      socketInitialized: false,
    });
  },
}));
