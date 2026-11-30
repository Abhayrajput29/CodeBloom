#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { execSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "../..");
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, "performance/configs/benchmark.config.json"), "utf8"));
const PID_FILE = "/tmp/codebloom-staging-pids.json";
const NEXT_LOG = "/tmp/codebloom-staging-next.log";

const argv = process.argv.slice(2);
const outIdx = argv.indexOf("--out");
const outFile = path.resolve(ROOT, outIdx !== -1 && argv[outIdx + 1] ? argv[outIdx + 1] : "performance/reports/sse-bench.json");

function openSseStream(channels, cookie, since) {
  return new Promise((resolve) => {
    const start = performance.now();
    const qs = new URLSearchParams({ channels: channels.join(",") });
    if (since) qs.set("since", since);

    const events = [];
    let connectedLatencyMs = -1;
    let closed = false;
    let buffer = "";

    const req = http.request(
      {
        hostname: CONFIG.staging.appHost,
        port: CONFIG.staging.appPort,
        path: `/api/realtime?${qs.toString()}`,
        method: "GET",
        headers: {
          Accept: "text/event-stream",
          ...(cookie ? { Cookie: cookie } : {}),
        },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          resolve({ ok: false, status: res.statusCode, events, close: () => {}, getEvents: () => events });
          return;
        }
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          buffer += chunk;
          let idx;
          while ((idx = buffer.indexOf("\n\n")) !== -1) {
            const raw = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            if (raw.startsWith(":")) continue;
            let eventName = "message";
            let dataStr = "";
            let id = "";
            for (const line of raw.split("\n")) {
              if (line.startsWith("event:")) eventName = line.slice(6).trim();
              else if (line.startsWith("data:")) dataStr += line.slice(5).trim();
              else if (line.startsWith("id:")) id = line.slice(3).trim();
            }
            if (eventName === "connected" && connectedLatencyMs === -1) {
              connectedLatencyMs = performance.now() - start;
              resolve({
                ok: true,
                status: 200,
                connectedLatencyMs,
                getEvents: () => events,
                close: () => {
                  if (!closed) {
                    closed = true;
                    req.destroy();
                  }
                },
              });
            } else if (eventName !== "connected" && dataStr) {
              try {
                events.push({ id, event: eventName, receivedAt: performance.now(), data: JSON.parse(dataStr) });
              } catch {
                // ignore
              }
            }
          }
        });
      }
    );

    req.on("error", () => {
      if (connectedLatencyMs === -1) {
        resolve({ ok: false, status: 0, events, close: () => {}, getEvents: () => events });
      }
    });
    req.end();

    setTimeout(() => {
      if (connectedLatencyMs === -1) {
        req.destroy();
        resolve({ ok: false, status: 0, events, close: () => {}, getEvents: () => events });
      }
    }, 8000);
  });
}

async function postJson(reqPath, cookie, body) {
  const start = performance.now();
  const res = await fetch(`http://${CONFIG.staging.appHost}:${CONFIG.staging.appPort}${reqPath}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookie,
      Origin: `http://${CONFIG.staging.appHost}:${CONFIG.staging.appPort}`,
    },
    body: JSON.stringify(body),
  });
  return { ok: res.ok, status: res.status, latencyMs: performance.now() - start, json: await res.json().catch(() => ({})) };
}

function readNextMemAndCpu(pids) {
  if (!pids?.nextPid) return { cpuPct: 0, rssMb: 0 };
  try {
    const out = execSync(`ps -p ${pids.nextPid} -o %cpu=,rss=`, { encoding: "utf8" });
    const [cpu, rss] = out.trim().split(/\s+/).map(Number);
    return { cpuPct: cpu || 0, rssMb: Math.round(((rss || 0) / 1024) * 10) / 10 };
  } catch {
    return { cpuPct: 0, rssMb: 0 };
  }
}

async function main() {
  const manifest = JSON.parse(fs.readFileSync(CONFIG.staging.manifestPath, "utf8"));
  const pids = fs.existsSync(PID_FILE) ? JSON.parse(fs.readFileSync(PID_FILE, "utf8")) : null;
  const logBeforeSize = fs.existsSync(NEXT_LOG) ? fs.statSync(NEXT_LOG).size : 0;

  const tiers = [50, 250, 500, 1000];
  const streams = [];
  const tierResults = [];

  for (const targetCount of tiers) {
    const connectLatencies = [];
    let failed = 0;
    const toOpen = targetCount - streams.length;
    const batch = [];
    for (let i = 0; i < toOpen; i++) {
      const idx = streams.length + i;
      const u = manifest.users[idx % manifest.users.length];
      batch.push(
        openSseStream([`user:${u.id}`, "feed"], u.cookie).then((s) => {
          if (s.ok) {
            streams.push({ user: u, stream: s });
            connectLatencies.push(s.connectedLatencyMs);
          } else {
            failed++;
          }
        })
      );
      if (batch.length >= 100) {
        await Promise.all(batch.splice(0, batch.length));
      }
    }
    if (batch.length) await Promise.all(batch);

    // Measure message delivery & isolation while `targetCount` streams are open
    const sender = manifest.users[0];
    const receiverIdx = Math.min(1, streams.length - 1);
    const receiver = streams[receiverIdx]?.user ?? manifest.users[1];
    const probeText = `sse-probe-${targetCount}-${Date.now()}`;
    const sendStart = performance.now();
    await postJson("/api/messages", sender.cookie, { recipient: receiver.username, text: probeText });

    // Wait up to 3500ms for receiver stream to observe the message
    let deliveredMs = -1;
    let duplicateCount = 0;
    let leakedToWrongUser = 0;
    const deadline = performance.now() + 3500;
    while (performance.now() < deadline) {
      const evts = streams[receiverIdx]?.stream.getEvents() ?? [];
      const matches = evts.filter((e) => e.event === "message" && e.data?.message?.body === probeText);
      if (matches.length > 0 && deliveredMs === -1) {
        deliveredMs = matches[0].receivedAt - sendStart;
      }
      if (matches.length > 1) duplicateCount = matches.length - 1;
      if (deliveredMs !== -1 && performance.now() > sendStart + deliveredMs + 250) break;
      await new Promise((r) => setTimeout(r, 30));
    }

    // Check cross-user isolation on stream 2 (if exists)
    if (streams.length > 2) {
      for (let i = 2; i < Math.min(streams.length, 50); i++) {
        if (streams[i].user.id === sender.id || streams[i].user.id === receiver.id) continue;
        const evts = streams[i].stream.getEvents();
        if (evts.some((e) => e.event === "message" && e.data?.message?.body === probeText)) {
          leakedToWrongUser++;
        }
      }
    }

    const sortedConn = [...connectLatencies].sort((a, b) => a - b);
    const p95Conn = sortedConn.length ? sortedConn[Math.min(sortedConn.length - 1, Math.floor(sortedConn.length * 0.95))] : 0;
    const sys = readNextMemAndCpu(pids);

    const tierStat = {
      concurrentStreams: streams.length,
      failedConnections: failed,
      connectP95Ms: Math.round(p95Conn * 100) / 100,
      messageDeliveryLatencyMs: deliveredMs === -1 ? null : Math.round(deliveredMs * 100) / 100,
      duplicateEvents: duplicateCount,
      leakedToWrongUser,
      ...sys,
    };
    console.error(`[SSE ${targetCount}] open=${streams.length} failed=${failed} connP95=${tierStat.connectP95Ms}ms msgLatency=${tierStat.messageDeliveryLatencyMs}ms cpu=${sys.cpuPct}% rss=${sys.rssMb}MB`);
    tierResults.push(tierStat);
  }

  // Test reconnect catch-up using ?since=...
  const reconnectStart = new Date(Date.now() - 2000).toISOString();
  const u0 = manifest.users[0];
  const u1 = manifest.users[1];
  const catchupText = `sse-catchup-${Date.now()}`;
  await postJson("/api/messages", u0.cookie, { recipient: u1.username, text: catchupText });
  const catchupStream = await openSseStream([`user:${u1.id}`], u1.cookie, reconnectStart);
  await new Promise((r) => setTimeout(r, 600));
  const caughtUp = catchupStream.ok && catchupStream.getEvents().some((e) => e.event === "message" && e.data?.message?.body === catchupText);
  catchupStream.close();

  // Close all open streams and measure memory/warning log
  for (const s of streams) {
    s.stream.close();
  }
  await new Promise((r) => setTimeout(r, 800));
  const afterCloseSys = readNextMemAndCpu(pids);

  let maxListenerWarnings = 0;
  if (fs.existsSync(NEXT_LOG)) {
    const newLog = fs.readFileSync(NEXT_LOG, "utf8").slice(logBeforeSize);
    maxListenerWarnings = (newLog.match(/MaxListenersExceededWarning/g) || []).length;
  }

  // Test unauthorized access to another user's private channel
  const forbiddenRes = await fetch(
    `http://${CONFIG.staging.appHost}:${CONFIG.staging.appPort}/api/realtime?channels=user:${manifest.users[5].id}`,
    { headers: { Cookie: manifest.users[6].cookie } }
  );

  const report = {
    generatedAt: new Date().toISOString(),
    tiers: tierResults,
    reconnectCatchupDelivered: caughtUp,
    unauthorizedPrivateChannelStatus: forbiddenRes.status,
    maxListenerWarningsInServerLog: maxListenerWarnings,
    afterCleanupSys: afterCloseSys,
  };

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
