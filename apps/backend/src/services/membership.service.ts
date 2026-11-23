import { Membership } from "../model";
import redis from "../config/redisClient";
import { redisKeys, redisTtl } from "../model/rediskeys";

async function warmMembers(chatId: string) {
  const rows = await Membership.find({ chatId }).select("userId").lean();
  if (rows.length === 0) return;
  const key = redisKeys.chatMembers(chatId);
  await redis
    .multi()
    .sadd(key, ...rows.map((row) => row.userId.toString()))
    .expire(key, redisTtl.chatMembersSeconds)
    .exec();
}

export async function isActiveMember(chatId: string, userId: string) {
  const key = redisKeys.chatMembers(chatId);
  if (!(await redis.exists(key))) await warmMembers(chatId);
  return (await redis.sismember(key, userId)) === 1;
}

export async function getActiveMemberIds(chatId: string) {
  const key = redisKeys.chatMembers(chatId);
  let userIds = await redis.smembers(key);
  if (userIds.length === 0) {
    await warmMembers(chatId);
    userIds = await redis.smembers(key);
  }
  return userIds;
}
