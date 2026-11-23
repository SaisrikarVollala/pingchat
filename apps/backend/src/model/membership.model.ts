import { Schema, model, Types, InferSchemaType } from "mongoose";

const membershipSchema = new Schema(
  {
    chatId: { type: Types.ObjectId, ref: "Chat", required: true },
    userId: { type: Types.ObjectId, ref: "User", required: true },
    lastDeliveredSequenceNumber: { type: Number, default: 0 },
    lastReadSequenceNumber: { type: Number, default: 0 },
    joinedAtSequenceNumber: { type: Number, default: 0 },
  },
  { timestamps: true },
);

membershipSchema.index({ chatId: 1, userId: 1 }, { unique: true });
membershipSchema.index({ userId: 1 });

export type MembershipDoc = InferSchemaType<typeof membershipSchema>;
export const Membership = model("Membership", membershipSchema);
