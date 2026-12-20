import "dotenv/config";

import { grpc, loadMessagingPackage } from "@pingchat/proto";
import { processSendMessage, updateMembershipWatermark } from "./service";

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
          messageId: result.message.id,
          sequenceNumber: result.message.sequenceNumber,
          createdAt: result.message.createdAt,
          error: "",
        });
      } catch (error: any) {
        console.error("SendMessage error:", error);
        callback(null, {
          success: false,
          duplicate: false,
          messageId: "",
          sequenceNumber: 0,
          createdAt: "",
          error: error.message || "Failed to process message",
        });
      }
    },

    UpdateMembershipWatermark: async (call: any, callback: any) => {
      try {
        const input = call.request;
        const recipientUserIds = await updateMembershipWatermark({
          chatId: input.chatId,
          userId: input.userId,
          lastDeliveredSequenceNumber: input.lastDeliveredSequenceNumber,
          lastReadSequenceNumber: input.lastReadSequenceNumber,
        });

        callback(null, {
          success: true,
          error: "",
          recipientUserIds,
        });
      } catch (error: any) {
        console.error("UpdateMembershipWatermark error:", error);
        callback(null, {
          success: false,
          error: error.message || "Failed to update membership watermark",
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
