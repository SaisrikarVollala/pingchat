import { randomUUID } from "node:crypto";
import { Env } from "./env";

export const nodeId = Env.NODE_ID ?? randomUUID();
//assingn the node the nodId
