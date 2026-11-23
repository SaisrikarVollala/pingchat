import { Response } from "express";
import { z } from "zod";
import { ChatNotFoundError, ForbiddenError, ValidationError } from "../services/errors";

//global error handler

export function respondError(res: Response, error: unknown) {
  if (error instanceof z.ZodError) {
    return res.status(400).json({ success: false, error: "Validation failed", details: z.flattenError(error) });
  }
  if (error instanceof ValidationError) {
    return res.status(400).json({ success: false, error: error.message });
  }
  if (error instanceof ForbiddenError) {
    return res.status(403).json({ success: false, error: "Forbidden" });
  }
  if (error instanceof ChatNotFoundError) {
    return res.status(404).json({ success: false, error: "Chat not found" });
  }
  console.error("Request failed:", error);
  return res.status(500).json({ success: false, error: "Internal server error" });
}
