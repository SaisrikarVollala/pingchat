import path from "node:path";
import * as grpc from "@grpc/grpc-js";
import * as protoLoader from "@grpc/proto-loader";

const options: protoLoader.Options = {
  keepCase: true,
  longs: String,
  enums: String,
  defaults: true,
  oneofs: true,
};

// Resolve proto paths
const MESSAGING_PROTO_PATH = path.resolve(__dirname, "../proto/messaging.proto");
const DELIVERY_PROTO_PATH = path.resolve(__dirname, "../proto/delivery.proto");

export function loadMessagingPackage(): any {
  const packageDefinition = protoLoader.loadSync(MESSAGING_PROTO_PATH, options);
  return grpc.loadPackageDefinition(packageDefinition).messaging;
}

export function loadDeliveryPackage(): any {
  const packageDefinition = protoLoader.loadSync(DELIVERY_PROTO_PATH, options);
  return grpc.loadPackageDefinition(packageDefinition).delivery;
}

export { grpc };
