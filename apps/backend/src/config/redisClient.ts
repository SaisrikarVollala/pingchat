import Redis from "ioredis";
import { Env } from "./env";

const options = {
  host: Env.REDIS_URL,
  port: Env.REDIS_PORT,
  username: "default",
  password: Env.REDIS_PASS,
};

const redis = new Redis(options);
export const subscriber = new Redis(options);
//just to listen to the events from other nodes

redis.on("error", (error) => console.error("Redis client error", error));
subscriber.on("error", (error) => console.error("Redis subscriber error", error));

export const redisConnect = async () => {
  await redis.ping();
};

export default redis;
