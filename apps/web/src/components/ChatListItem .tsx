import { memo } from "react";
import { Check, CheckCheck, Image as ImageIcon, UsersRound } from "lucide-react";
import type { Chat } from "../store/useChatStore";
import type { user } from "../lib/auth.validation";

interface ChatListItemProps {
  chat: Chat;
  isActive: boolean;
  otherUser: user | undefined;
  currentUserId?: string;
  onClick: () => void;
}

function getLastMessagePreview(chat: Chat): string {
  const msg = chat.lastMessage;
  if (!msg) return chat.type === "group" ? `${chat.memberCount} members` : "No messages yet";
  if (msg.type === "image") return "Image";
  if (msg.type === "gif") return "GIF";
  return msg.content || msg.body || "No messages yet";
}

function formatChatTime(dateStr: string): string {
  const date = new Date(dateStr);
  const now = new Date();
  const isToday =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();

  if (isToday) {
    return date.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
    });
  }

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getDate() === yesterday.getDate() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getFullYear() === yesterday.getFullYear();

  if (isYesterday) return "Yesterday";

  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

const ChatListItem = memo(
  ({ chat, isActive, otherUser, currentUserId, onClick }: ChatListItemProps) => {
    const isGroup = chat.type === "group";
    const title = isGroup
      ? chat.name || "Untitled Group"
      : otherUser?.username || chat.peer?.username || "Unknown User";
    const isMedia = chat.lastMessage?.type === "image" || chat.lastMessage?.type === "gif";
    const isMyLastMsg =
      Boolean(currentUserId && chat.lastMessage?.senderId === currentUserId);
    const lastSeq = chat.lastMessage?.sequenceNumber ?? 0;
    const isRead = isMyLastMsg && lastSeq > 0 && (chat.otherLastReadSequenceNumber ?? 0) >= lastSeq;
    const isDelivered =
      isMyLastMsg && lastSeq > 0 && (chat.otherLastDeliveredSequenceNumber ?? 0) >= lastSeq;

    return (
      <button
        type="button"
        onClick={onClick}
        className={`w-full min-h-[72px] px-3 py-2.5 flex items-center gap-3 rounded-xl transition-colors ${
          isActive
            ? "bg-primary/15 text-base-content"
            : "hover:bg-base-200/80 text-base-content"
        }`}
      >
        <div
          className={`w-[46px] h-[46px] rounded-full flex items-center justify-center font-semibold text-base shrink-0 ${
            isGroup
              ? "bg-primary/15 text-primary"
              : "bg-base-300 text-base-content uppercase"
          }`}
        >
          {isGroup ? <UsersRound className="w-5 h-5" /> : title.charAt(0)}
        </div>

        <div className="flex-1 min-w-0 text-left">
          <div className="flex items-center justify-between gap-2 mb-0.5">
            <h3 className="font-medium text-[15px] leading-snug truncate">
              {title}
            </h3>

            {chat.lastMessage?.createdAt && (
              <span
                className={`text-[11px] shrink-0 tabular-nums ${
                  chat.unreadCount > 0 ? "text-primary font-medium" : "text-base-content/50"
                }`}
              >
                {formatChatTime(chat.lastMessage.createdAt)}
              </span>
            )}
          </div>

          <div className="flex items-center justify-between gap-2">
            <p className="text-[13px] text-base-content/60 truncate flex-1 flex items-center gap-1 min-w-0">
              {isMyLastMsg &&
                (isRead ? (
                  <CheckCheck className="w-3.5 h-3.5 shrink-0 text-primary" />
                ) : isDelivered ? (
                  <CheckCheck className="w-3.5 h-3.5 shrink-0 text-base-content/45" />
                ) : (
                  <Check className="w-3.5 h-3.5 shrink-0 text-base-content/45" />
                ))}
              {isMedia && <ImageIcon className="w-3.5 h-3.5 shrink-0" />}
              <span className="truncate">{getLastMessagePreview(chat)}</span>
            </p>

            {chat.unreadCount > 0 && (
              <span className="shrink-0 px-1.5 min-w-[20px] h-5 inline-flex items-center justify-center bg-primary text-primary-content text-[11px] font-semibold rounded-full tabular-nums">
                {chat.unreadCount > 99 ? "99+" : chat.unreadCount}
              </span>
            )}
          </div>
        </div>
      </button>
    );
  }
);

ChatListItem.displayName = "ChatListItem";

export default ChatListItem;
