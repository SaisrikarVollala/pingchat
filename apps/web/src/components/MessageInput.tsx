import { useState, useRef, useEffect } from "react";
import axios from "axios";
import { toast } from "react-hot-toast";
import { useChatStore, type MessageType } from "../store/useChatStore";
import axiosInstance from "../lib/axios.config";
import { Image as ImageIcon, Loader2, Send } from "lucide-react";

const ALLOWED_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

const MessageInput = () => {
  const { currentChat, sendMessage } = useChatStore();
  const [content, setContent] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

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

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    if (!ALLOWED_TYPES.has(file.type)) {
      toast.error("Only JPG, PNG, WEBP, and GIF images are supported");
      return;
    }

    if (file.size > MAX_FILE_BYTES) {
      toast.error("Image must be 10 MB or smaller");
      return;
    }

    setIsUploading(true);
    try {
      // 1. Get presigned upload URL from api-service
      const { data: uploadData } = await axiosInstance.post(
        `/chats/${currentChat._id}/upload-url`,
        {
          contentType: file.type,
          fileName: file.name,
        }
      );

      if (!uploadData?.success || !uploadData.uploadUrl || !uploadData.objectKey) {
        throw new Error(uploadData?.error || "Failed to get upload URL");
      }

      // 2. Upload file directly to Supabase Storage
      const uploadRes = await fetch(uploadData.uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": file.type,
        },
        body: file,
      });

      if (!uploadRes.ok) {
        throw new Error(`Upload to storage failed (${uploadRes.status})`);
      }

      // 3. Get signed download URL AFTER the object exists in storage
      const { data: downloadData } = await axiosInstance.post(
        `/chats/${currentChat._id}/download-url`,
        {
          objectKey: uploadData.objectKey,
        }
      );

      if (!downloadData?.success || !downloadData.downloadUrl) {
        throw new Error(downloadData?.error || "Failed to get download URL");
      }

      // 4. Send message containing the signed download URL
      const msgType: MessageType = file.type === "image/gif" ? "gif" : "image";
      sendMessage(currentChat._id, downloadData.downloadUrl, msgType);
    } catch (err) {
      const message = axios.isAxiosError(err)
        ? (err.response?.data as { error?: string } | undefined)?.error ||
          "Failed to upload image"
        : err instanceof Error
          ? err.message
          : "Failed to upload image";
      toast.error(message);
    } finally {
      setIsUploading(false);
    }
  };

  const handleSend = () => {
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

  const canSend = Boolean(content.trim()) && !isUploading;

  return (
    <div className="bg-base-100 border-t border-base-300 px-4 py-3 shrink-0">
      <div className="flex items-end gap-2">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          className="hidden"
          onChange={(e) => void handleFileChange(e)}
        />

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={isUploading}
          className="p-2.5 rounded-full transition shrink-0 hover:bg-base-200 text-base-content/60 disabled:opacity-50"
          title="Upload image or GIF"
          aria-label="Upload image or GIF"
        >
          {isUploading ? (
            <Loader2 className="w-5 h-5 animate-spin text-primary" />
          ) : (
            <ImageIcon className="w-5 h-5" />
          )}
        </button>

        <textarea
          ref={textareaRef}
          value={content}
          placeholder={isUploading ? "Uploading image..." : "Type a message..."}
          className="flex-1 px-4 py-2 bg-base-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary/30 text-sm resize-none max-h-[120px] overflow-y-auto"
          onChange={(e) => setContent(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={1}
          disabled={isUploading}
        />

        <button
          onClick={handleSend}
          className={`p-2.5 rounded-full transition-all shrink-0 ${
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
