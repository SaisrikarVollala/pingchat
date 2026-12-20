import { formatMessageTime } from "../lib/formatMessageTime";
import { memo, useState } from "react";
import type { MessageType } from "../store/useChatStore";

interface MessageBubbleProps {
  type: MessageType;
  content: string;
  createdAt: string;
  isMe: boolean;
  senderName?: string;
  statusLabel?: string;
}

const MessageBubble = memo(
  ({
    type,
    content,
    createdAt,
    isMe,
    senderName,
    statusLabel,
  }: MessageBubbleProps) => {
    const [imgError, setImgError] = useState(false);
    const isMedia = type === "image" || type === "gif";

    return (
      <div className={`flex ${isMe ? "justify-end" : "justify-start"}`}>
        <div
          className={`max-w-[75%] px-3 py-2 break-words ${
            isMe
              ? "bg-primary text-primary-content rounded-[16px] rounded-br-md"
              : "bg-base-100 rounded-[16px] rounded-bl-md"
          }`}
        >
          {!isMe && senderName && (
            <p className="text-[11px] font-semibold text-primary mb-0.5">
              {senderName}
            </p>
          )}

          {isMedia ? (
            imgError ? (
              <a
                href={content}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs underline break-all"
              >
                {content}
              </a>
            ) : (
              <a
                href={content}
                target="_blank"
                rel="noopener noreferrer"
                className="block"
              >
                <img
                  src={content}
                  alt={type === "gif" ? "GIF" : "Image"}
                  className="max-w-[260px] max-h-[260px] rounded-lg object-cover"
                  loading="lazy"
                  onError={() => setImgError(true)}
                />
                {type === "gif" && (
                  <span className="inline-block mt-1 text-[10px] font-semibold uppercase opacity-70">
                    GIF
                  </span>
                )}
              </a>
            )
          ) : (
            <p className="text-sm leading-[1.4] whitespace-pre-wrap break-words">
              {content}
            </p>
          )}

          <div className="flex items-center justify-end gap-1.5 mt-0.5">
            <span className="text-[11px] opacity-60">
              {formatMessageTime(createdAt)}
            </span>
            {isMe && statusLabel && (
              <span className="text-[11px] opacity-60">{statusLabel}</span>
            )}
          </div>
        </div>
      </div>
    );
  }
);

MessageBubble.displayName = "MessageBubble";

export default MessageBubble;
