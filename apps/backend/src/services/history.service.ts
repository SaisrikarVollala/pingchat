import { Membership, Message } from "../model";
import { ChatNotFoundError } from "./errors";
import { MessageRecord, toPayload } from "./message.service";

export type HistoryQuery = {
  chatId: string;
  userId: string;
  limit: number;
  before?: number;
  after?: number;
};

export async function getMessages(query: HistoryQuery) {
  const membership = await Membership.findOne({ chatId: query.chatId, userId: query.userId })
    .select("joinedAtSequenceNumber")
    .lean<{ joinedAtSequenceNumber: number }>();
  if (!membership) throw new ChatNotFoundError("chat not found");

  const forward = query.after !== undefined;
  const range: { $gt: number; $lt?: number } = {
    $gt: Math.max(membership.joinedAtSequenceNumber, query.after ?? 0),
  };
  if (query.before !== undefined) range.$lt = query.before;

  const rows = await Message.find({ chatId: query.chatId, sequenceNumber: range })
    .sort({ sequenceNumber: forward ? 1 : -1 })
    .limit(query.limit + 1)
    .lean<MessageRecord[]>();

  const hasMore = rows.length > query.limit;
  const page = rows.slice(0, query.limit);
  if (!forward) page.reverse();

  return { messages: page.map(toPayload), hasMore };
}
