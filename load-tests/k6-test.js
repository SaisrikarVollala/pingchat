import ws from "k6/ws";
import { check, sleep } from "k6";
import { SharedArray } from "k6/data";
import { Counter, Trend } from "k6/metrics";

// Load pre-seeded JWT + chat pairs from mounted JSON file
const poolFile = __ENV.POOL_FILE || "/tests/results/pool-20k.json";
const users = new SharedArray("users", () => JSON.parse(open(poolFile)));
const WS_URL = __ENV.WS_URL || "ws://host.docker.internal:3001/socket.io/?EIO=4&transport=websocket";

const ackOk = new Counter("socketio_ack_ok");
const ackFail = new Counter("socketio_ack_fail");
const ackLatency = new Trend("socketio_ack_latency_ms", true);

export const options = {
  scenarios: {
    ramping_users: {
      executor: "ramping-vus",
      startVUs: 50,
      stages:
        __ENV.MODE === "group"
          ? [
              { duration: "10s", target: 10 },
              { duration: "15s", target: 25 },
              { duration: "15s", target: 50 },
              { duration: "15s", target: 100 },
              { duration: "5s", target: 0 },
            ]
          : [
              { duration: "10s", target: 200 },
              { duration: "15s", target: 500 },
              { duration: "15s", target: 1000 },
              { duration: "15s", target: 1500 },
              { duration: "15s", target: 2000 },
              { duration: "10s", target: 0 },
            ],
      gracefulRampDown: "5s",
    },
  },
  thresholds: {
    socketio_ack_latency_ms: ["p(95)<5000"],
  },
};

export default function () {
  const user = users[(__VU - 1) % users.length];
  const msgsPerSession = Number(__ENV.MSGS_PER_VU || 3);

  const res = ws.connect(WS_URL, {}, function (socket) {
    let ackId = 1;
    let sent = 0;
    let acked = 0;
    const inflight = new Map();

    const sendNext = () => {
      if (sent >= msgsPerSession) {
        return;
      }
      const id = ackId++;
      sent++;
      const payload = {
        chatId: user.chatId,
        clientMessageId: `k6-${__VU}-${__ITER}-${id}-${Date.now()}`,
        type: "text",
        body: `k6-${__ENV.MODE || "direct"}-${Date.now()}`,
      };
      inflight.set(id, Date.now());
      // Socket.IO EVENT packet with ACK id: 42<id>["message:send", <payload>]
      socket.send(`42${id}${JSON.stringify(["message:send", payload])}`);
    };

    socket.on("message", function (msg) {
      // Engine.IO OPEN packet -> send Socket.IO CONNECT with JWT auth
      if (msg.startsWith("0")) {
        socket.send(`40${JSON.stringify({ token: user.token })}`);
        return;
      }
      // Engine.IO PING -> reply PONG
      if (msg === "2") {
        socket.send("3");
        return;
      }
      // Socket.IO CONNECT ack -> start sending messages
      if (msg.startsWith("40")) {
        sendNext();
        return;
      }
      // Socket.IO ACK packet: 43<id>[{success: ...}]
      if (msg.startsWith("43")) {
        const match = msg.match(/^43(\d+)(\[.*\])$/);
        if (!match) return;
        const id = Number(match[1]);
        const startedAt = inflight.get(id);
        inflight.delete(id);
        if (startedAt) {
          ackLatency.add(Date.now() - startedAt);
        }

        let ok = false;
        try {
          const parsed = JSON.parse(match[2]);
          ok = Boolean(parsed[0] && parsed[0].success);
        } catch {
          ok = false;
        }

        if (ok) ackOk.add(1);
        else ackFail.add(1);

        acked++;
        if (acked >= msgsPerSession) {
          socket.close();
        } else {
          sendNext();
        }
      }
    });

    socket.setTimeout(function () {
      if (acked < msgsPerSession) {
        ackFail.add(msgsPerSession - acked);
      }
      socket.close();
    }, 15000);
  });

  check(res, { "ws connected (101)": (r) => r && r.status === 101 });
  sleep(0.2);
}

export function handleSummary(data) {
  const outPath = __ENV.SUMMARY_OUT || "/tests/results/k6-summary.json";
  return {
    [outPath]: JSON.stringify(data, null, 2),
  };
}
