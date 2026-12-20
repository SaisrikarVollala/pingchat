import { useEffect, useState, useCallback, useRef } from "react";
import {
  Search,
  X,
  MoreVertical,
  UsersRound,
  LogOut,
} from "lucide-react";

import { useChatStore } from "../store/useChatStore";
import { useAuthStore } from "../store/useAuthStore";
import { useSearchStore } from "../store/useSearchStore";

import SearchContainer from "./SearchContainer";
import CreateGroupPanel from "./CreateGroupPanel";
import ChatListItem from "./ChatListItem ";
import SidebarSkeleton from "./skeletons/SidebarSkeleton";

import type { Chat } from "../store/useChatStore";
import type { user } from "../lib/auth.validation";

const Sidebar = () => {
  const { chats, fetchChats, currentChat, setCurrentChat, isChatsLoading } =
    useChatStore();

  const { authUser, isConnected, logout } = useAuthStore();
  const { searchMode, enterSearchMode, exitSearchMode, searchUser } =
    useSearchStore();

  const [searchInput, setSearchInput] = useState("");
  const [groupMode, setGroupMode] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const hasFetchedRef = useRef(false);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const menuContainerRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const menuItemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!hasFetchedRef.current) {
      void fetchChats();
      hasFetchedRef.current = true;
    }
  }, [fetchChats]);

  const getOtherUser = useCallback(
    (chat: Chat): user | undefined => {
      const participants = Array.isArray(chat.participants) ? chat.participants : [];
      return (
        chat.peer ??
        participants.find((p) => p._id !== authUser?._id)
      );
    },
    [authUser?._id]
  );

  useEffect(() => {
    if (!searchMode) return;

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    const trimmed = searchInput.trim();
    if (!trimmed) {
      void searchUser("");
      return;
    }

    debounceTimerRef.current = setTimeout(() => {
      void searchUser(trimmed);
    }, 250);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [searchInput, searchMode, searchUser]);

  // Close dropdown on outside click or Escape
  useEffect(() => {
    if (!menuOpen) return;

    const handlePointerDown = (e: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(e.target as Node)
      ) {
        setMenuOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (menuOpen) {
      requestAnimationFrame(() => {
        menuItemRefs.current[0]?.focus();
      });
    }
  }, [menuOpen]);

  const handleExitSearch = useCallback(() => {
    exitSearchMode();
    setSearchInput("");
  }, [exitSearchMode]);

  const handleOpenNewGroup = useCallback(() => {
    setMenuOpen(false);
    handleExitSearch();
    setGroupMode(true);
  }, [handleExitSearch]);

  const handleLogout = useCallback(() => {
    setMenuOpen(false);
    void logout();
  }, [logout]);

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = menuItemRefs.current.filter(Boolean) as HTMLButtonElement[];
    if (items.length === 0) return;

    const currentIdx = items.indexOf(document.activeElement as HTMLButtonElement);

    if (e.key === "ArrowDown") {
      e.preventDefault();
      const next = (currentIdx + 1) % items.length;
      items[next]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prev = (currentIdx - 1 + items.length) % items.length;
      items[prev]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      items[items.length - 1]?.focus();
    }
  };

  if (isChatsLoading && chats.length === 0) return <SidebarSkeleton />;

  const displayName = authUser?.username || "User";
  const initial = displayName.charAt(0).toUpperCase();

  return (
    <aside className="w-full md:w-[28.5vw] md:min-w-[300px] md:max-w-[400px] bg-base-100 border-r border-base-300 flex flex-col h-dvh shrink-0">
      {/* Header */}
      <div className="h-16 px-4 flex items-center shrink-0">
        <span className="text-lg font-bold tracking-tight truncate">
          PingChat
        </span>
      </div>

      {/* Main Content Area */}
      {groupMode ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <CreateGroupPanel onClose={() => setGroupMode(false)} />
        </div>
      ) : (
        <>
          {/* Search Bar */}
          <div className="px-3.5 pb-2.5 shrink-0">
            <div className="relative">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-base-content/45 pointer-events-none" />

              <input
                ref={searchInputRef}
                type="text"
                placeholder="Search username..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                onFocus={enterSearchMode}
                className="w-full h-[42px] pl-10 pr-9 bg-base-200 rounded-[11px] text-sm placeholder:text-base-content/45 focus:outline-none focus:ring-2 focus:ring-primary/35 transition"
              />

              {searchMode && (
                <button
                  type="button"
                  onClick={handleExitSearch}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-base-content/60 hover:text-base-content hover:bg-base-300/70 transition"
                  aria-label="Close search"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* Scrollable Search Results or Conversation List */}
          <div className="flex-1 min-h-0 overflow-y-auto px-2 py-1 flex flex-col">
            {searchMode ? (
              <SearchContainer query={searchInput} />
            ) : chats.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-8">
                <p className="text-sm text-base-content/60">No chats yet</p>
                <p className="text-xs text-base-content/45 mt-1">
                  Search a username above to start a chat
                </p>
              </div>
            ) : (
              <div className="space-y-0.5">
                {chats.map((chat) => {
                  const other = getOtherUser(chat);
                  const isActive = currentChat?._id === chat._id;

                  return (
                    <ChatListItem
                      key={chat._id}
                      chat={chat}
                      isActive={isActive}
                      otherUser={other}
                      currentUserId={authUser?._id}
                      onClick={() => setCurrentChat(chat)}
                    />
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* Fixed Bottom User Profile Panel */}
      <div className="shrink-0 p-2">
        <div
          ref={menuContainerRef}
          className="relative h-[66px] px-3 rounded-xl bg-base-200 border border-base-300/70 flex items-center justify-between gap-2"
        >
          {/* Floating Upwards Dropdown Menu */}
          {menuOpen && (
            <div
              role="menu"
              aria-label="Account and group actions"
              onKeyDown={handleMenuKeyDown}
              className="animate-pingchat-menu absolute bottom-full right-0 mb-2 w-[212px] bg-base-200 border border-base-300 rounded-xl shadow-lg p-1.5 z-50"
            >
              <button
                ref={(el) => {
                  menuItemRefs.current[0] = el;
                }}
                type="button"
                role="menuitem"
                onClick={handleOpenNewGroup}
                className="w-full px-3 py-2.5 rounded-lg flex items-center gap-3 text-sm font-medium text-base-content hover:bg-base-300/70 focus:bg-base-300/70 focus:outline-none transition-colors"
              >
                <UsersRound className="w-4 h-4 text-base-content/75 shrink-0" />
                <span>New Group</span>
              </button>

              <div className="my-1 border-t border-base-300" role="separator" />

              <button
                ref={(el) => {
                  menuItemRefs.current[1] = el;
                }}
                type="button"
                role="menuitem"
                onClick={handleLogout}
                className="w-full px-3 py-2.5 rounded-lg flex items-center gap-3 text-sm font-medium text-error hover:bg-error/10 focus:bg-error/10 focus:outline-none transition-colors"
              >
                <LogOut className="w-4 h-4 shrink-0" />
                <span>Log Out</span>
              </button>
            </div>
          )}

          {/* Logged-in User Info */}
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="relative shrink-0">
              <div className="w-[42px] h-[42px] rounded-full bg-base-300 text-base-content font-semibold text-sm flex items-center justify-center uppercase">
                {initial}
              </div>
              <span
                className={`absolute bottom-0 right-0 w-3 h-3 rounded-full ring-2 ring-base-200 ${
                  isConnected ? "bg-success" : "bg-warning"
                }`}
                title={isConnected ? "Connected" : "Reconnecting..."}
              />
            </div>

            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold leading-tight truncate">
                {displayName}
              </p>
              <p className="text-xs text-base-content/55 leading-tight truncate mt-0.5">
                @{displayName}
              </p>
            </div>
          </div>

          {/* Three-Dot Menu Button */}
          <button
            ref={menuButtonRef}
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
              menuOpen
                ? "bg-base-300 text-base-content"
                : "text-base-content/70 hover:text-base-content hover:bg-base-300/70"
            }`}
            aria-label="Open menu"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
          >
            <MoreVertical className="w-5 h-5" />
          </button>
        </div>
      </div>
    </aside>
  );
};

export default Sidebar;
