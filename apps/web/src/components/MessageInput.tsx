import { useState, useRef, useEffect } from "react";
import { useChatStore, type MessageType } from "../store/useChatStore";
import { Image as ImageIcon, Send, X } from "lucide-react";

const MessageInput = () => {
  const { currentChat, sendMessage } = useChatStore();
  const [content, setContent] = useState("");
  const [mediaOpen, setMediaOpen] = useState(false);
  const [mediaType, setMediaType] = useState<"image" | "gif">("image");
  const [mediaUrl, setMediaUrl] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${Math.min(
        textareaRef.current.scrollHeight,
        120
      )}px`;
    }
  }, [content]);

  if (!currentChat) return null;

  const isValidUrl = (url: string) => {
    const t = url.trim();
    return t.startsWith("https://") || t.startsWith("http://");
  };

  const handleSend = () => {
    if (mediaOpen && mediaUrl.trim()) {
      if (!isValidUrl(mediaUrl)) return;
      sendMessage(currentChat._id, mediaUrl.trim(), mediaType as MessageType);
      setMediaUrl("");
      setMediaOpen(false);
      return;
    }

    if (!content.trim()) return;

    sendMessage(currentChat._id, content, "text");
    setContent("");

    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const canSend = mediaOpen ? isValidUrl(mediaUrl) : Boolean(content.trim());

  return (
    <div className="bg-base-100 border-t border-base-300 px-4 py-3 flex-shrink-0 space-y-2">
      {mediaOpen && (
        <div className="flex items-center gap-2 bg-base-200 rounded-xl px-3 py-2">
          <div className="join flex-shrink-0">
            <button
              type="button"
              onClick={() => setMediaType("image")}
              className={`btn btn-xs join-item ${
                mediaType === "image" ? "btn-primary" : "btn-ghost"
              }`}
            >
              Image
            </button>
            <button
              type="button"
              onClick={() => setMediaType("gif")}
              className={`btn btn-xs join-item ${
                mediaType === "gif" ? "btn-primary" : "btn-ghost"
              }`}
            >
              GIF
            </button>
          </div>
          <input
            type="url"
            value={mediaUrl}
            onChange={(e) => setMediaUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder={`Paste ${mediaType.toUpperCase()} URL (https://...)`}
            className="flex-1 bg-transparent text-sm focus:outline-none min-w-0"
            autoFocus
          />
          <button
            type="button"
            onClick={() => {
              setMediaOpen(false);
              setMediaUrl("");
            }}
            className="p-1 rounded-full hover:bg-base-300"
            aria-label="Cancel media"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="flex items-end gap-2">
        <button
          type="button"
          onClick={() => setMediaOpen((v) => !v)}
          className={`p-2.5 rounded-full transition flex-shrink-0 ${
            mediaOpen
              ? "bg-primary/15 text-primary"
              : "hover:bg-base-200 text-base-content/60"
          }`}
          title="Send Image or GIF URL"
          aria-label="Attach image or GIF URL"
        >
          <ImageIcon className="w-5 h-5" />
        </button>

        <textarea
          ref={textareaRef}
          value={content}
          placeholder="Type a message..."
          className="flex-1 px-4 py-2 bg-base-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/30 text-sm resize-none max-h-[120px] overflow-y-auto"
          onChange={(e) => {
            if (mediaOpen) setMediaOpen(false);
            setContent(e.target.value);
          }}
          onKeyDown={handleKeyDown}
          rows={1}
        />

        <button
          onClick={handleSend}
          className={`p-2.5 rounded-full transition-all flex-shrink-0 ${
            canSend
              ? "bg-primary hover:bg-primary/90 text-primary-content"
              : "bg-base-300 text-base-content/40 cursor-not-allowed"
          }`}
          disabled={!canSend}
          aria-label="Send message"
        >
          <Send className="w-5 h-5" />
        </button>
      </div>
    </div>
  );
};

export default MessageInput;
