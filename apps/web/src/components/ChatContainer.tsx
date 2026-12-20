import { useChatStore } from "../store/useChatStore";
import { useAuthStore } from "../store/useAuthStore";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Loader2 } from "lucide-react";
import ChatHeader from "./ChatHeader";
import MessageInput from "./MessageInput";
import MessageSkeleton from "./skeletons/MessageSkeleton";
import MessageBubble from "./MessageBubble";

const ChatContainer = () => {
  const {
    currentChat,
    messages,
    hasMoreMessages,
    fetchMessages,
    fetchOlderMessages,
    isMessagesLoading,
    isLoadingOlder,
  } = useChatStore();
  const { authUser } = useAuthStore();
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const lastBottomIdRef = useRef<string | null>(null);
  const pendingScrollRestoreRef = useRef<{
    scrollHeight: number;
    scrollTop: number;
  } | null>(null);

  const chatId = currentChat?._id ?? "";
  const chatMessages = useMemo(() => messages[chatId] || [], [messages, chatId]);
  const hasMore = Boolean(hasMoreMessages[chatId]);

  const senderMap = useMemo(() => {
    const map = new Map<string, string>();
    if (!currentChat) return map;
    for (const p of currentChat.participants || []) {
      map.set(p._id, p.username);
    }
    return map;
  }, [currentChat]);

  useEffect(() => {
    if (!chatId) return;
    lastBottomIdRef.current = null;
    pendingScrollRestoreRef.current = null;
    void fetchMessages(chatId);
  }, [chatId, fetchMessages]);

  useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    const pending = pendingScrollRestoreRef.current;

    if (container && pending && !isLoadingOlder) {
      const heightDiff = container.scrollHeight - pending.scrollHeight;
      container.scrollTop = pending.scrollTop + heightDiff;
      pendingScrollRestoreRef.current = null;
      return;
    }

    const lastId = chatMessages[chatMessages.length - 1]?._id ?? null;
    if (lastId && lastId !== lastBottomIdRef.current && messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: "instant" });
      lastBottomIdRef.current = lastId;
    }
  }, [chatMessages, chatId, isLoadingOlder]);

  const handleScroll = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container || !chatId || !hasMore || isLoadingOlder || isMessagesLoading) {
      return;
    }

    if (container.scrollTop <= 80 && !pendingScrollRestoreRef.current) {
      pendingScrollRestoreRef.current = {
        scrollHeight: container.scrollHeight,
        scrollTop: container.scrollTop,
      };
      void fetchOlderMessages(chatId);
    }
  }, [chatId, hasMore, isLoadingOlder, isMessagesLoading, fetchOlderMessages]);

  if (!currentChat) {
    return (
      <div className="flex-1 flex items-center justify-center text-base-content/60">
        Select a chat to start messaging
      </div>
    );
  }

  const isGroup = currentChat.type === "group";
  const otherDelivered = currentChat.otherLastDeliveredSequenceNumber ?? 0;
  const otherRead = currentChat.otherLastReadSequenceNumber ?? 0;

  return (
    <div className="flex-1 flex flex-col bg-base-200 h-dvh overflow-hidden min-w-0">
      <ChatHeader />

      {/* Show skeleton while loading initial messages */}
      {isMessagesLoading && chatMessages.length === 0 ? (
        <MessageSkeleton />
      ) : (
        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
          className="flex-1 overflow-y-auto px-4 py-3 space-y-2 min-h-0"
        >
          {isLoadingOlder && (
            <div className="flex justify-center py-2">
              <Loader2 className="w-4 h-4 animate-spin text-base-content/50" />
            </div>
          )}

          {chatMessages.length === 0 ? (
            <div className="h-full flex items-center justify-center text-sm text-base-content/50">
              No messages yet. Say hi!
            </div>
          ) : (
            chatMessages.map((msg) => {
              const isMe = msg.senderId === authUser?._id;
              const seq = msg.sequenceNumber ?? 0;
              let statusLabel: string | undefined;
              if (isMe) {
                if (msg.status === "sending") statusLabel = "Sending...";
                else if (seq > 0 && otherRead >= seq) statusLabel = "Seen";
                else if (seq > 0 && otherDelivered >= seq) statusLabel = "Delivered";
                else statusLabel = "Sent";
              }

              return (
                <MessageBubble
                  key={msg._id}
                  type={msg.type}
                  content={msg.body || msg.content}
                  createdAt={msg.createdAt}
                  isMe={isMe}
                  senderName={isGroup ? senderMap.get(msg.senderId) : undefined}
                  statusLabel={statusLabel}
                />
              );
            })
          )}
          <div ref={messagesEndRef} />
        </div>
      )}

      <MessageInput />
    </div>
  );
};

export default ChatContainer;
