import dotenv from "dotenv";
dotenv.config();

import { grpc, loadDeliveryPackage } from "@pingchat/proto";
import {
  registerGatewayStream,
  unregisterGatewayStream,
  handlePushEvent,
  handleSyncBacklog,
  handleAckDelivery,
} from "./service";

const PORT = process.env.DELIVERY_GRPC_PORT || "50052";

function startGrpcServer() {
  const deliveryPackage = loadDeliveryPackage();
  const server = new grpc.Server();

  server.addService(deliveryPackage.DeliveryService.service, {
    SubscribeGateway: (call: any) => {
      const gatewayId = call.request.gatewayId;
      console.log(`[delivery-worker] Gateway connected for push streaming: ${gatewayId}`);
      registerGatewayStream(gatewayId, call);

      call.on("cancelled", () => {
        unregisterGatewayStream(gatewayId);
      });
      call.on("error", (err: any) => {
        console.error(`[delivery-worker] Stream error for gateway ${gatewayId}:`, err);
        unregisterGatewayStream(gatewayId);
      });
      call.on("end", () => {
        unregisterGatewayStream(gatewayId);
        call.end();
      });
    },

    PushEvent: async (call: any, callback: any) => {
      try {
        const result = await handlePushEvent(call.request);
        callback(null, {
          success: true,
          deliveredCount: result.deliveredCount,
          error: "",
        });
      } catch (error: any) {
        console.error("[delivery-worker] PushEvent error:", error);
        callback(null, {
          success: false,
          deliveredCount: 0,
          error: error.message || "Failed to push event",
        });
      }
    },

    SyncBacklog: async (call: any, callback: any) => {
      try {
        const { deviceId, lastOffset, limit } = call.request;
        const result = await handleSyncBacklog(deviceId, lastOffset, limit || 50);
        callback(null, {
          success: true,
          items: result.items,
          hasMore: result.hasMore,
          error: "",
        });
      } catch (error: any) {
        console.error("[delivery-worker] SyncBacklog error:", error);
        callback(null, {
          success: false,
          items: [],
          hasMore: false,
          error: error.message || "Failed to sync backlog",
        });
      }
    },

    AckDelivery: async (call: any, callback: any) => {
      try {
        const { deviceId, offset } = call.request;
        await handleAckDelivery(deviceId, offset);
        callback(null, { success: true, error: "" });
      } catch (error: any) {
        console.error("[delivery-worker] AckDelivery error:", error);
        callback(null, { success: false, error: error.message || "Failed to ack delivery" });
      }
    },
  });

  server.bindAsync(
    `0.0.0.0:${PORT}`,
    grpc.ServerCredentials.createInsecure(),
    (err, port) => {
      if (err) {
        console.error("Failed to bind Delivery gRPC server:", err);
        process.exit(1);
      }
      console.log(`[delivery-worker] gRPC server running at 0.0.0.0:${port}`);
    }
  );
}

startGrpcServer();
