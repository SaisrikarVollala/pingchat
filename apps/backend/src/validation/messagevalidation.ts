import { z } from "zod";

const MAX_TEXT_LENGTH = 4000;

export const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i, "invalid id");

export const sendMessageSchema = z
  .object({
    chatId: objectIdSchema,
    clientMessageId: z.string().min(1).max(100),
    type: z.enum(["text", "image", "gif"]),
    body: z.string().min(1),
  })
  .superRefine((value, ctx) => {
    if (value.type === "text") {
      if (value.body.trim() === "") {
        ctx.addIssue({ code: "custom", path: ["body"], message: "text is empty" });
      }
      if (value.body.length > MAX_TEXT_LENGTH) {
        ctx.addIssue({ code: "custom", path: ["body"], message: "text is too long" });
      }
      return;
    }
    if (!value.body.startsWith("https://") || !z.url().safeParse(value.body).success) {
      ctx.addIssue({ code: "custom", path: ["body"], message: "body must be an https URL" });
    }
  });

export const receiptSchema = z.object({
  chatId: objectIdSchema,
  kind: z.enum(["delivered", "read"]),
  sequenceNumber: z.number().int().min(0),
});

export const chatIdParamSchema = z.object({ chatId: objectIdSchema });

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
  memberIds: z.array(objectIdSchema).min(1),
});

export type SendMessageData = z.infer<typeof sendMessageSchema>;
