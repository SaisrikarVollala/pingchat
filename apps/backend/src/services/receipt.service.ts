import { Chat, Membership } from "../model";
import { nodeId } from "../config/node";
import { routeEvent } from "../realtime/router";
import { getActiveMemberIds } from "./membership.service";
import { ChatNotFoundError } from "./errors";

export type ReceiptKind = "delivered" | "read";

export type ReceiptInput = {
  chatId: string;
  userId: string;
  clientId: string;
  kind: ReceiptKind;
  sequenceNumber: number;
};
//for updating  the read at and delivered at seq numbers

export async function updateReceipt(input: ReceiptInput) {
  const { chatId, userId, kind } = input;

  const chat = await Chat.findById(chatId).select("lastSequenceNumber").lean();
  if (!chat) throw new ChatNotFoundError("chat not found");

  const sequenceNumber = Math.min(input.sequenceNumber, chat.lastSequenceNumber);
  const watermarks =
    kind === "read"
      ? { lastReadSequenceNumber: sequenceNumber, lastDeliveredSequenceNumber: sequenceNumber }
      : { lastDeliveredSequenceNumber: sequenceNumber };

  const result = await Membership.updateOne({ chatId, userId }, { $max: watermarks });
  if (result.modifiedCount === 0) return;

  const members = await getActiveMemberIds(chatId);

  await routeEvent({
    type: "receipt.updated",
    chatId,
    originNodeId: nodeId,
    sequenceNumber,
    recipientUserIds: members,
    excludeClientId: input.clientId,
    payload: { chatId, userId, kind, sequenceNumber },
  });
}
