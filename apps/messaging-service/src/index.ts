import dotenv from "dotenv";
dotenv.config();

import { grpc, loadMessagingPackage } from "@pingchat/proto";
import { processSendMessage } from "./service";

const PORT = process.env.MESSAGING_GRPC_PORT || "50051";

function startGrpcServer() {
  const messagingPackage = loadMessagingPackage();
  const server = new grpc.Server();

  server.addService(messagingPackage.MessagingService.service, {
    SendMessage: async (call: any, callback: any) => {
      try {
        const input = call.request;
        const result = await processSendMessage({
          chatId: input.chatId,
          senderId: input.senderId,
          clientMessageId: input.clientMessageId,
          type: input.type,
          body: input.body,
        });

        callback(null, {
          success: true,
          duplicate: result.duplicate,
          message: result.message,
          error: "",
        });
      } catch (error: any) {
        console.error("SendMessage error:", error);
        callback(null, {
          success: false,
          duplicate: false,
          message: null,
          error: error.message || "Failed to process message",
        });
      }
    },
  });

  server.bindAsync(
    `0.0.0.0:${PORT}`,
    grpc.ServerCredentials.createInsecure(),
    (err, port) => {
      if (err) {
        console.error("Failed to bind Messaging gRPC server:", err);
        process.exit(1);
      }
      console.log(`[messaging-service] gRPC server running at 0.0.0.0:${port}`);
    }
  );
}

startGrpcServer();
