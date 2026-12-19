import { z } from "zod";

const MAX_TEXT_LENGTH = 4000;

export const sendMessageSchema = z
  .object({
    chatId: z.string().min(1, "chatId is required"),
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
    if (!value.body.startsWith("https://") && !value.body.startsWith("http://")) {
      ctx.addIssue({ code: "custom", path: ["body"], message: "media body must be a valid URL" });
    }
  });

export const syncSchema = z.object({
  lastOffset: z.coerce.number().int().min(0),
  limit: z.coerce.number().int().min(1).max(100).default(50).optional(),
});
