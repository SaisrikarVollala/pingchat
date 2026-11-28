# PingChat

A scalable, microservices-based real-time chat application built with TypeScript, PostgreSQL (Prisma), Redis, gRPC, Socket.IO, Express, and React 19 in a `pnpm` monorepo.

https://github.com/user-attachments/assets/d165da33-555e-43f9-9e6d-9501e19d588a



## Architecture

PingChat uses an event-driven microservices architecture with the transactional outbox pattern and gRPC for internal service-to-service communication:
![alt text](image.png)

### Services & Packages

| Workspace | Name | Role | Default Port |
| --- | --- | --- | --- |
| `apps/web` | `@pingchat/web` | React 19 + Vite frontend | `5173` |
| `apps/api-service` | `@pingchat/api-service` | Express REST API (auth, chats, history, user search, profile) | `5000` |
| `apps/gateway` | `@pingchat/gateway` | Socket.IO edge gateway with JWT + `deviceId` auth | `3001` |
| `apps/messaging-service` | `@pingchat/messaging-service` | gRPC service for transactional message writes, receipts & outbox | `50051` |
| `apps/relay-worker` | `@pingchat/relay-worker` | Polls `outbox` table and pushes events to `delivery-worker` | — |
| `apps/delivery-worker` | `@pingchat/delivery-worker` | gRPC service for live gateway streaming & `device_pending_inbox` sync | `50052` |
| `packages/db` | `@pingchat/db` | Prisma schema/client & Redis presence/lease/idempotency helpers | — |
| `packages/proto` | `@pingchat/proto` | gRPC `.proto` definitions (`messaging.proto`, `delivery.proto`) & loaders | — |
| `packages/shared` | `@pingchat/shared` | Shared Zod schemas, TypeScript types & error helpers | — |
| `packages/tsconfig` | `@pingchat/tsconfig` | Shared TypeScript base configs | — |

## Features

- **Real-time Messaging**: Socket.IO edge gateway backed by gRPC streaming from `delivery-worker`
- **Transactional Outbox & Idempotency**: Atomic PostgreSQL transactions for message sequencing (`lastSequenceNumber`), outbox events, and Redis idempotency keys (`clientMessageId`)
- **Multi-Device Presence & Backlog Sync**: Per-device presence tracking in Redis, gateway TTL leases, and `device_pending_inbox` catch-up (`sync:backlog` / `ack:delivery`)
- **Direct & Group Chats**: Supports both 1:1 direct chats (`directKey`) and group conversations
- **Delivery & Read Receipts**: Watermark-based `delivered` and `read` sequence tracking per chat membership
- **User Authentication**: JWT authentication stored in HTTP-only cookies with bcrypt password hashing
- **Profile & Media**: Display name and avatar updates via Cloudinary
- **End-to-End Type Safety**: Shared Prisma types, Zod validation schemas, and gRPC contracts across the monorepo

## Tech Stack

### Frontend (`apps/web`)
- **React 19** & **TypeScript**
- **Vite 7**
- **TailwindCSS 4** & **DaisyUI 5**
- **Zustand** (state management)
- **Socket.IO Client**, **Axios**, **React Router 7**, **React Hot Toast**, **Zod**

### Backend & Infrastructure
- **Node.js** & **TypeScript** (`tsx`)
- **PostgreSQL** with **Prisma** (`@prisma/client`)
- **Redis** (`ioredis`) for device presence, gateway leases, and idempotency
- **gRPC** (`@grpc/grpc-js`, `@grpc/proto-loader`)
- **Express 4** (`api-service`) & **Socket.IO 4** (`gateway`)
- **JWT**, **bcryptjs**, **Cloudinary**, **Zod**

## Prerequisites

- **Node.js** (v20.19.0 or higher)
- **pnpm**
- **PostgreSQL**
- **Redis**
- **Cloudinary** account (for profile avatar uploads)

## Installation & Setup

### 1. Clone and install dependencies

```bash
git clone https://github.com/yourusername/pingchat.git
cd pingchat
pnpm install
```

### 2. Configure environment variables

Each service loads its own `.env` via `dotenv`. Configure the variables needed by the services you run:

**Database & Redis** (`packages/db`, `api-service`, `gateway`, `messaging-service`, `relay-worker`, `delivery-worker`):
```env
DATABASE_URL=postgresql://user:password@localhost:5432/pingchat
REDIS_URL=localhost
REDIS_PORT=6379
REDIS_PASS=
NODE_ENV=development
```

**`apps/api-service/.env`:**
```env
API_PORT=5000
CLIENT_URL=http://localhost:5173
JWT_SECRET=your_super_secret_jwt_key_here
CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_api_key
CLOUDINARY_API_SECRET=your_api_secret
```

**`apps/gateway/.env`:**
```env
GATEWAY_PORT=3001
GATEWAY_ID=gw-1
CLIENT_URL=http://localhost:5173
JWT_SECRET=your_super_secret_jwt_key_here
MESSAGING_GRPC_TARGET=localhost:50051
DELIVERY_GRPC_TARGET=localhost:50052
```

**`apps/messaging-service/.env`:**
```env
MESSAGING_GRPC_PORT=50051
```

**`apps/delivery-worker/.env`:**
```env
DELIVERY_GRPC_PORT=50052
```

**`apps/relay-worker/.env`:**
```env
DELIVERY_GRPC_TARGET=localhost:50052
SWEEP_INTERVAL_MS=1500
```

**`apps/web/.env.local`:**
```env
VITE_API_URL=http://localhost:5000
```

### 3. Initialize the database

```bash
pnpm --filter @pingchat/db db:generate
pnpm --filter @pingchat/db db:push
```

## Running the Application

### Development (all workspaces)
```bash
pnpm dev
```

Or run individual workspaces:
```bash
pnpm --filter @pingchat/api-service dev
pnpm --filter @pingchat/gateway dev
pnpm --filter @pingchat/messaging-service dev
pnpm --filter @pingchat/relay-worker dev
pnpm --filter @pingchat/delivery-worker dev
pnpm --filter @pingchat/web dev
```

### Build & Lint
```bash
pnpm build
pnpm lint
```

## Project Structure

```
pingchat/
├── apps/
│   ├── api-service/         # Express REST API (auth, chats, messages, users, profile)
│   ├── gateway/             # Socket.IO edge gateway
│   ├── messaging-service/   # gRPC service for message persistence & outbox writes
│   ├── relay-worker/        # Outbox poller forwarding events to delivery-worker
│   ├── delivery-worker/     # gRPC streaming push & per-device pending inbox
│   └── web/                 # React 19 + Vite frontend
├── packages/
│   ├── db/                  # Prisma schema/client & Redis utilities
│   ├── proto/               # gRPC .proto definitions and loaders
│   ├── shared/              # Shared Zod validation schemas, types & errors
│   └── tsconfig/            # Shared TypeScript configurations
├── package.json
├── pnpm-workspace.yaml
└── README.md
```

## Security Features

- HTTP-only cookies for JWT storage
- CORS restricted to `CLIENT_URL` with credentials enabled
- Password hashing with `bcryptjs`
- Request and socket payload validation with `zod`
- Membership verification inside PostgreSQL transactions before message creation

## Current Status & Notes

- The backend microservices pipeline (`api-service`, `gateway`, `messaging-service`, `relay-worker`, `delivery-worker`) is implemented.
- `apps/web` is still being updated from the legacy monolithic Socket.IO events/ports to match `apps/gateway` (`message:send` schema, `receipt:update`, `sync:backlog`, `ack:delivery`, `message.created`, `receipt.updated`, and `deviceId` handshake auth).

Made with ❤️ and TypeScript
