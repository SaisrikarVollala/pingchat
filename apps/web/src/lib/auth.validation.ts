import { z } from "zod";

export const registerForm = z.object({
  username: z
    .string()
    .trim()
    .min(3, "Username must be at least 3 characters")
    .max(20, "Username must be at most 20 characters"),
  email: z.email("Invalid email format").trim(),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
    .regex(/[0-9]/, "Password must contain at least one number"),
});

export const loginForm = z.object({
  username: z.string().trim().min(1, "Username is required"),
  password: z.string().min(1, "Password is required"),
});

export const CheckAuthResponseSchema = z.object({
  _id: z.string(),
  username: z.string(),
  email: z.email(),
});

export type TAuth = z.infer<typeof CheckAuthResponseSchema>;
export interface user {
  _id: string;
  username: string;
  lastDeliveredSequenceNumber?: number;
  lastReadSequenceNumber?: number;
}
export type TRegisterForm = z.infer<typeof registerForm>;
export type TLoginForm = z.infer<typeof loginForm>;