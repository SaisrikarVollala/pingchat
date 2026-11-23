import redis, { subscriber } from "../config/redisClient";
import { nodeId } from "../config/node";
import { NodeMessage, redisKeys } from "../model/rediskeys";

export function publishToNode(targetNodeId: string, message: NodeMessage) {
  return redis.publish(redisKeys.nodeChannel(targetNodeId), JSON.stringify(message));
}
//publishes to the channels for other nodes


//taking callback as argumet
// used to register event listeners that monitor the life cycle, connectivity, and background events of your Redis connection

export async function subscribeToNode(listener: (message: NodeMessage) => void) {
  subscriber.on("message", (_channel, raw) => {
    //subscribing to the redis on any messge exevute the callback  it recives the message in raw and teh channel it subscibed in _channel
    try {
      listener(JSON.parse(raw) as NodeMessage);
    } catch (error) {
      console.error("invalid node message", error);
    }
  });
  await subscriber.subscribe(redisKeys.nodeChannel(nodeId));
}
