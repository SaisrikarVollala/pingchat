import { create } from "zustand";
import axios from "axios";
import axiosInstance from "../lib/axios.config";
import type { user } from "../lib/auth.validation";
import { useChatStore } from "./useChatStore";
import { toast } from "react-hot-toast";

function getError(err: unknown, fallback: string): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as { error?: string; message?: string } | undefined;
    return data?.error || data?.message || fallback;
  }
  return fallback;
}

interface SearchResult {
  users: user[];
  notFound: boolean;
}

interface SearchState {
  searchMode: boolean;
  searchLoading: boolean;
  usersLoading: boolean;
  allUsers: user[];
  searchResult: SearchResult | null;
  isCreatingGroup: boolean;

  enterSearchMode: () => void;
  exitSearchMode: () => void;
  fetchAllUsers: () => Promise<void>;
  searchUser: (username: string) => Promise<void>;
  createChatWithUser: (username: string) => Promise<boolean>;
  createGroupChat: (name: string, memberIds: string[]) => Promise<boolean>;
  reset: () => void;
}

export const useSearchStore = create<SearchState>((set) => ({
  searchMode: false,
  searchLoading: false,
  usersLoading: false,
  allUsers: [],
  searchResult: null,
  isCreatingGroup: false,

  enterSearchMode: () => {
    set({ searchMode: true });
  },

  exitSearchMode: () => {
    set({
      searchMode: false,
      searchResult: null,
      searchLoading: false,
    });
  },

  fetchAllUsers: async () => {
    set({ usersLoading: true });
    try {
      const { data } = await axiosInstance.get("/users");
      if (data.success && Array.isArray(data.users)) {
        set({ allUsers: data.users });
      }
    } catch (error) {
      console.error("Failed to fetch users:", error);
    } finally {
      set({ usersLoading: false });
    }
  },

  searchUser: async (username) => {
    const trimmed = username.trim();
    if (!trimmed) {
      set({ searchResult: null, searchLoading: false });
      return;
    }

    set({ searchLoading: true });
    try {
      const { data } = await axiosInstance.post("/users/search", {
        username: trimmed,
      });

      if (!data.success || !Array.isArray(data.users) || data.users.length === 0) {
        set({
          searchResult: { users: [], notFound: true },
          searchLoading: false,
        });
        return;
      }

      set({
        searchResult: { users: data.users, notFound: false },
        searchLoading: false,
      });
    } catch (error) {
      console.error("Search error:", error);
      set({
        searchResult: { users: [], notFound: true },
        searchLoading: false,
      });
    }
  },

  createChatWithUser: async (username) => {
    try {
      const { data } = await axiosInstance.post("/chat/User", {
        otherUserName: username,
      });

      if (!data.success || !data.chat) {
        toast.error(data.error || "Failed to create chat");
        return false;
      }

      const chatStore = useChatStore.getState();
      const normalized = chatStore.upsertChat(data.chat);
      chatStore.setCurrentChat(normalized);
      await chatStore.fetchMessages(normalized._id);

      set({
        searchMode: false,
        searchResult: null,
      });
      return true;
    } catch (err) {
      console.error("Create chat error:", err);
      toast.error(getError(err, "Failed to open chat"));
      return false;
    }
  },

  createGroupChat: async (name, memberIds) => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      toast.error("Group name is required");
      return false;
    }
    if (memberIds.length === 0) {
      toast.error("Select at least one user");
      return false;
    }

    set({ isCreatingGroup: true });
    try {
      const { data } = await axiosInstance.post("/chats/group", {
        name: trimmedName,
        memberIds,
      });

      if (!data.success || !data.chat) {
        toast.error(data.error || "Failed to create group");
        return false;
      }

      const chatStore = useChatStore.getState();
      const normalized = chatStore.upsertChat(data.chat);
      chatStore.setCurrentChat(normalized);
      await chatStore.fetchMessages(normalized._id);

      set({
        searchMode: false,
        searchResult: null,
      });

      toast.success(`Group "${trimmedName}" created`);
      return true;
    } catch (err) {
      console.error("Create group error:", err);
      toast.error(getError(err, "Failed to create group"));
      return false;
    } finally {
      set({ isCreatingGroup: false });
    }
  },

  reset: () => {
    set({
      searchMode: false,
      searchLoading: false,
      usersLoading: false,
      allUsers: [],
      searchResult: null,
      isCreatingGroup: false,
    });
  },
}));
