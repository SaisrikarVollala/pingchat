# PingChat Load Test Results (Docker k6)

- **Environment:** Single local machine (PostgreSQL + Redis + RabbitMQ + 5 Node.js services + Docker `grafana/k6`)
- **Dataset:** 20,000 seeded users, 10,000 unique direct chats, and 10 groups × 1,000 members (10,000 group memberships)
- **Protocol:** Raw WebSocket (`k6/ws`) using Engine.IO v4 / Socket.IO v4 framing with per-user JWT authentication and real server **ACK** verification
- **Raw Data:**
  - `load-tests/results/k6-direct-summary.json`
  - `load-tests/results/k6-group-summary.json`

## 1. Summary Comparison

| Metric | Direct Chats (10,000 chats) | 1,000-Member Groups (10 × 1,000) |
| --- | ---: | ---: |
| **Max Concurrent VUs** | **2,000** | **100** |
| **Total WS Sessions** | 11,309 | 4,035 |
| **WS Connect Success (`101`)** | **100%** | **100%** |
| **WS Connect Latency (p50 / p95 / max)** | 6.3 ms / 15.9 ms / 156.2 ms | 6.7 ms / 14.1 ms / 85.7 ms |
| **Messages ACK'd (OK)** | **32,248** | **7,830** |
| **Messages Failed (Error / Timeout)** | 726 (`2.20%`) | 150 (`1.88%`) |
| **Throughput (ACK'd msg/s)** | **379.8 msg/s** | **120.5 msg/s** |
| **ACK Latency (min)** | 31 ms | 14 ms |
| **ACK Latency (avg)** | 2,237.1 ms | 44.3 ms |
| **ACK Latency (p50 / median)** | 2,232 ms | 38 ms |
| **ACK Latency (p90)** | 3,711 ms | 68 ms |
| **ACK Latency (p95)** | 3,779 ms | 86 ms |
| **ACK Latency (max)** | 3,893 ms | 413 ms |
| **WS Frames (Sent / Received)** | 44,442 / 59,747 | 11,985 / 15,916 |
| **Bandwidth (Sent / Received)** | 10.18 MB / 10.34 MB | 3.07 MB / 2.61 MB |

## 2. Key Findings

- **Gateway WebSocket layer:** Handled **2,000 concurrent connections** with **100% connect success** and **~6.3 ms p50 / ~15.9 ms p95** handshake latency.
- **Direct chat write path (`messaging-service` + PostgreSQL):** Sustained **379.8 ACK'd msg/s** across 10,000 unique direct chats (`2.20%` error rate at peak 2,000 VUs). At 1,500–2,000 concurrent senders on a single Postgres instance and single `messaging-service`, p50 ACK latency climbed to ~2.2 s due to Prisma interactive transaction pool queuing (`P2028` on extreme bursts).
- **1,000-member group write path:** Send ACKs stayed fast (**38 ms p50, 86 ms p95**) at **120.5 msg/s** because fan-out is decoupled asynchronously through `Outbox` → `relay-worker` → RabbitMQ → `delivery-worker`.
  - Downstream fan-out volume: `7,830 × 1,000 ≈ 7.83M` `PendingInbox` rows to drain in `delivery-worker`.

## 3. Earlier Node `socket.io-client` Multi-Chat Ramp Reference

| Concurrent Users | Connected | ACK OK | ACK Fail | Error % | Throughput | p50 | p95 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 100 | 292 | 8 | 2.67% | 28.3 msg/s | 390.6 ms | 958.8 ms |
| 300 | 300 | 884 | 16 | 1.78% | 82.8 msg/s | 1,060.6 ms | 1,412.9 ms |
| 600 | 600 | 1,768 | 32 | 1.78% | 166.7 msg/s | 966.4 ms | 1,140.4 ms |
| 1,000 | 1,000 | 2,972 | 28 | 0.93% | 269.5 msg/s | 1,762.2 ms | 1,928.8 ms |
| 1,500 | 1,500 | 2,643 | 357 | 11.90% | 219.2 msg/s | 1,990.4 ms | 2,174.0 ms |
| 2,500 | 2,500 | 3,110 | 1,890 | 37.80% | 229.7 msg/s | 1,985.8 ms | 2,976.9 ms |

## 4. Bugs Fixed & Main Scaling Bottlenecks

- **Fixed during testing:** `gateway/src/socket.ts` had duplicate gRPC stream `error` and `end` reconnect timers causing exponential retries and an OOM crash when `delivery-worker` was unavailable — fixed with a single `scheduleReconnect()` guard.
- **Bottleneck #1 (Write Path):** Single `messaging-service` + default Prisma connection pool causes `P2028` transaction wait timeouts under 1,500+ concurrent senders.
  - **Fix:** Add PgBouncer / tune `connection_limit` + scale `messaging-service` horizontally.
- **Bottleneck #2 (Large Group Fan-out):** `delivery-worker` inserts `PendingInbox` rows sequentially (one transaction per recipient) on a single RabbitMQ shard queue (`RABBITMQ_QUEUE_COUNT=1`).
  - **Fix:** Batch `PendingInbox` inserts with `createMany` / bulk SQL and set `RABBITMQ_QUEUE_COUNT=16` with multiple workers.
