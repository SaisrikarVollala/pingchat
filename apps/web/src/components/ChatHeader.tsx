import { useState } from "react";
import { X, ArrowLeft, Users, ChevronDown } from "lucide-react";
import { useAuthStore } from "../store/useAuthStore";
import { useChatStore } from "../store/useChatStore";

const ChatHeader = () => {
  const { currentChat, setCurrentChat } = useChatStore();
  const { authUser } = useAuthStore();
  const [showMembers, setShowMembers] = useState(false);

  if (!currentChat) return null;

  const isGroup = currentChat.type === "group";
  const participants = Array.isArray(currentChat.participants)
    ? currentChat.participants
    : [];
  const otherUser =
    currentChat.peer ??
    participants.find((p) => p._id !== authUser?._id);

  const title = isGroup
    ? currentChat.name || "Untitled Group"
    : otherUser?.username || "Unknown User";

  return (
    <div className="relative flex-shrink-0">
      <div className="h-14 bg-base-100 border-b border-base-300 flex items-center justify-between px-4">
        <div className="flex items-center gap-3 min-w-0">
          {/* Back button - Only visible on mobile */}
          <button
            onClick={() => setCurrentChat(null)}
            className="md:hidden p-2 hover:bg-base-200 rounded-full transition"
            aria-label="Back to chats"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          <div className="relative flex-shrink-0">
            <div
              className={`w-10 h-10 rounded-full flex items-center justify-center font-semibold text-sm ${
                isGroup
                  ? "bg-primary/15 text-primary"
                  : "bg-base-300 text-base-content uppercase"
              }`}
            >
              {isGroup ? <Users className="w-5 h-5" /> : title.charAt(0)}
            </div>
          </div>

          {isGroup ? (
            <button
              type="button"
              onClick={() => setShowMembers((v) => !v)}
              className="text-left min-w-0 hover:opacity-80 transition"
            >
              <div className="flex items-center gap-1">
                <h2 className="font-semibold text-sm truncate">{title}</h2>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-base-content/50 transition-transform ${
                    showMembers ? "rotate-180" : ""
                  }`}
                />
              </div>
              <p className="text-xs text-base-content/60 truncate">
                {currentChat.memberCount} members
              </p>
            </button>
          ) : (
            <div className="min-w-0">
              <h2 className="font-semibold text-sm truncate">{title}</h2>
            </div>
          )}
        </div>

        {/* Close button - Only visible on desktop */}
        <button
          onClick={() => setCurrentChat(null)}
          className="hidden md:block p-2 hover:bg-base-200 rounded-full transition"
          aria-label="Close chat"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Group members dropdown */}
      {isGroup && showMembers && (
        <div className="absolute left-4 top-14 mt-1 w-64 bg-base-100 border border-base-300 rounded-xl shadow-lg z-20 p-2 max-h-64 overflow-y-auto">
          <div className="px-2 py-1 text-xs font-semibold text-base-content/50">
            Group Members ({currentChat.memberCount})
          </div>
          {authUser && (
            <div className="px-2 py-1.5 flex items-center gap-2 rounded-lg text-sm">
              <div className="w-7 h-7 rounded-full bg-primary/15 text-primary font-semibold text-xs flex items-center justify-center uppercase">
                {authUser.username.charAt(0)}
              </div>
              <span className="truncate flex-1">{authUser.username} (you)</span>
            </div>
          )}
          {participants.map((p) => (
            <div
              key={p._id}
              className="px-2 py-1.5 flex items-center gap-2 rounded-lg text-sm"
            >
              <div className="w-7 h-7 rounded-full bg-base-300 text-base-content font-semibold text-xs flex items-center justify-center uppercase">
                {p.username.charAt(0)}
              </div>
              <span className="truncate flex-1">{p.username}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default ChatHeader;
