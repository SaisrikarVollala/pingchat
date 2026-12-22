import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const TEST_DIR = import.meta.dirname;

const services = [
  { name: "messaging-service", cwd: path.join(ROOT, "apps/messaging-service"), port: 50051 },
  { name: "delivery-worker", cwd: path.join(ROOT, "apps/delivery-worker"), port: 50052 },
  { name: "relay-worker", cwd: path.join(ROOT, "apps/relay-worker"), port: null },
  { name: "api-service", cwd: path.join(ROOT, "apps/api-service"), port: 5000 },
  { name: "gateway", cwd: path.join(ROOT, "apps/gateway"), port: 3001 },
];

function waitForPort(port, timeoutMs = 20000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const s = net.connect(port, "127.0.0.1");
      s.once("connect", () => { s.destroy(); resolve(); });
      s.once("error", () => {
        s.destroy();
        if (Date.now() - start > timeoutMs) reject(new Error(`Timeout waiting for :${port}`));
        else setTimeout(attempt, 300);
      });
    };
    attempt();
  });
}

function runDockerK6({ mode, poolFile, summaryOut, msgsPerVu }) {
  return new Promise((resolve, reject) => {
    const args = [
      "run",
      "--rm",
      "--add-host=host.docker.internal:host-gateway",
      "-v",
      `${TEST_DIR}:/tests`,
      "-e",
      `MODE=${mode}`,
      "-e",
      `POOL_FILE=${poolFile}`,
      "-e",
      `SUMMARY_OUT=${summaryOut}`,
      "-e",
      `MSGS_PER_VU=${msgsPerVu}`,
      "grafana/k6:latest",
      "run",
      "/tests/k6-test.js",
    ];
    console.log(`[k6] Running docker ${mode} test...`);
    const child = spawn("docker", args, { stdio: "inherit" });
    child.on("exit", (code) => {
      // k6 exits 99 when a threshold is crossed (still writes valid summary JSON!)
      if (code === 0 || code === 99) resolve(code);
      else reject(new Error(`k6 (${mode}) exited with code ${code}`));
    });
    child.on("error", reject);
  });
}

const children = [];
function cleanup() {
  for (const child of children) {
    if (!child.killed && child.pid) {
      spawn("taskkill", ["/F", "/T", "/PID", String(child.pid)], { stdio: "ignore" });
    }
  }
}

try {
  for (const svc of services) {
    console.log(`[k6-runner] Starting ${svc.name}...`);
    const tsxBin = path.join(svc.cwd, "node_modules", ".bin", "tsx.cmd");
    const child = spawn(tsxBin, ["src/index.ts"], {
      cwd: svc.cwd,
      stdio: ["ignore", "pipe", "pipe"],
      shell: true,
    });
    child.stderr.on("data", (d) => {
      const line = d.toString().trim();
      if (line && line.includes("FATAL")) console.error(`[${svc.name}:FATAL] ${line}`);
    });
    children.push(child);

    if (svc.port) {
      await waitForPort(svc.port);
      console.log(`[k6-runner] ${svc.name} ready on :${svc.port}`);
    }
  }

  // Test 1: Direct chats & max concurrent users (up to 2,000 VUs across 10,000 direct chats)
  await runDockerK6({
    mode: "direct",
    poolFile: "/tests/results/direct-pool.json",
    summaryOut: "/tests/results/k6-direct-summary.json",
    msgsPerVu: "3",
  });

  // Test 2: 1,000-member group chats (up to 100 concurrent senders across 10 groups x 1,000 members)
  await runDockerK6({
    mode: "group",
    poolFile: "/tests/results/group-pool.json",
    summaryOut: "/tests/results/k6-group-summary.json",
    msgsPerVu: "2",
  });

  console.log("[k6-runner] Both k6 Docker tests complete! JSON summaries saved in load-tests/results/");
} catch (err) {
  console.error("[k6-runner] Error:", err);
  process.exitCode = 1;
} finally {
  cleanup();
}
