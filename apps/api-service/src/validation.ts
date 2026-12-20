import { z } from "zod";

export const registerSchema = z.object({
  username: z.string().min(3).max(20),
  email: z.string().email(),
  password: z.string().min(8),
});

export const loginSchema = z.object({
  username: z.string(),
  password: z.string(),
});

export const AuthTokenSchema = z.object({
  _id: z.string(),
  username: z.string(),
  email: z.string().email(),
});

export type AuthToken = z.infer<typeof AuthTokenSchema>;

export const chatIdParamSchema = z.object({
  chatId: z.string().min(1),
});

export const historyQuerySchema = z
  .object({
    before: z.coerce.number().int().min(1).optional(),
    after: z.coerce.number().int().min(0).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .refine((value) => value.before === undefined || value.after === undefined, {
    message: "use either before or after, not both",
  });

export const createDirectChatSchema = z.object({
  otherUserName: z.string().trim().min(1),
});

export const createGroupChatSchema = z.object({
  name: z.string().trim().min(1).max(100),
  memberIds: z.array(z.string().min(1)).min(1),
});

export const ALLOWED_MEDIA_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
] as const;

export const presignUploadSchema = z.object({
  contentType: z.enum(ALLOWED_MEDIA_TYPES),
  fileName: z.string().trim().min(1).max(200).optional(),
});

export const signDownloadSchema = z.object({
  objectKey: z.string().trim().min(1).max(500),
});
