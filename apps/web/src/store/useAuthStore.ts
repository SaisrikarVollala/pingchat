import { create } from "zustand";
import axios from "axios";
import axiosInstance from "../lib/axios.config";
import { toast } from "react-hot-toast";
import { io, Socket } from "socket.io-client";
import { useChatStore } from "./useChatStore";
import { useSearchStore } from "./useSearchStore";
import type { TLoginForm, TRegisterForm, TAuth } from "../lib/auth.validation";

function extractErrorMessage(err: unknown, fallback: string): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as
      | { message?: string; error?: string }
      | undefined;
    if (data?.message) return data.message;
    if (data?.error) return data.error;
  }
  return fallback;
}

interface AuthStore {
  authUser: TAuth | null;
  isAuthenticated: boolean;
  isCheckingAuth: boolean;
  isLoggingIn: boolean;
  isSigningUp: boolean;
  socket: Socket | null;
  isConnected: boolean;

  checkAuth: () => Promise<void>;
  login: (data: TLoginForm) => Promise<void>;
  signUp: (data: TRegisterForm) => Promise<boolean>;
  logout: () => Promise<void>;
  connectSocket: () => void;
  disconnectSocket: () => void;
}

export const useAuthStore = create<AuthStore>((set, get) => ({
  authUser: null,
  isAuthenticated: false,
  isCheckingAuth: true,
  isLoggingIn: false,
  isSigningUp: false,
  socket: null,
  isConnected: false,

  checkAuth: async () => {
    set({ isCheckingAuth: true });
    try {
      const { data } = await axiosInstance.get("/auth/check");
      if (data.success && data.authPayload) {
        set({ authUser: data.authPayload, isAuthenticated: true });
      } else {
        set({ authUser: null, isAuthenticated: false });
      }
    } catch {
      set({ authUser: null, isAuthenticated: false });
    } finally {
      set({ isCheckingAuth: false });
    }
  },

  signUp: async (data) => {
    set({ isSigningUp: true });
    try {
      const { data: res } = await axiosInstance.post("/auth/register", data);
      if (res.success) {
        toast.success(res.message || "Registration successful!");
        await get().checkAuth();
        return true;
      }
      toast.error(res.message || "Sign up failed");
      return false;
    } catch (err) {
      toast.error(extractErrorMessage(err, "Sign up failed"));
      return false;
    } finally {
      set({ isSigningUp: false });
    }
  },

  login: async (data) => {
    set({ isLoggingIn: true });
    try {
      const { data: res } = await axiosInstance.post("/auth/login", data);
      if (res.success) {
        toast.success("Logged in!");
        await get().checkAuth();
      } else {
        toast.error(res.message || "Login failed");
      }
    } catch (err) {
      toast.error(extractErrorMessage(err, "Login failed"));
    } finally {
      set({ isLoggingIn: false });
    }
  },

  logout: async () => {
    try {
      await axiosInstance.post("/auth/logout");
      set({ authUser: null, isAuthenticated: false });
      get().disconnectSocket();
      useChatStore.getState().reset();
      useSearchStore.getState().reset();
      toast.success("Logged out");
    } catch (err) {
      toast.error(extractErrorMessage(err, "Logout failed"));
    }
  },

  connectSocket: () => {
    const { authUser, socket } = get();
    if (!authUser || socket) return;

    const newSocket = io(
      import.meta.env.VITE_GATEWAY_URL || "http://localhost:3001",
      {
        withCredentials: true,
        transports: ["websocket", "polling"],
      }
    );

    newSocket.on("connect", () => {
      set({ socket: newSocket, isConnected: true });
      useChatStore.getState().initSocket();
    });

    newSocket.on("disconnect", () => {
      set({ isConnected: false });
    });

    newSocket.on("connect_error", () => {
      set({ isConnected: false });
    });

    set({ socket: newSocket });
  },

  disconnectSocket: () => {
    const { socket } = get();
    if (socket) {
      socket.removeAllListeners();
      socket.disconnect();
    }
    set({ socket: null, isConnected: false });
  },
}));
