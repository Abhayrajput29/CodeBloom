#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { execSync } from "node:child_process";
import { MongoClient } from "mongodb";

const ROOT = path.resolve(import.meta.dirname, "../..");
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, "performance/configs/benchmark.config.json"), "utf8"));
const PID_FILE = "/tmp/codebloom-staging-pids.json";

const argv = process.argv.slice(2);
function getArg(name, fallback) {
  const idx = argv.indexOf(name);
  return idx !== -1 && argv[idx + 1] ? argv[idx + 1] : fallback;
}
const outFile = path.resolve(ROOT, getArg("--out", "performance/reports/load-results.json"));
const quickMode = argv.includes("--quick");
const skipSustained = argv.includes("--skip-sustained");
const sustainedOverride = Number(getArg("--sustained-seconds", "0"));

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const agent = new http.Agent({
  keepAlive: true,
  maxSockets: 2400,
  maxFreeSockets: 512,
});

function httpRequest({ method = "GET", reqPath, cookie, body, headers = {}, timeoutMs = 12000 }) {
  return new Promise((resolve) => {
    const start = performance.now();
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const reqHeaders = {
      Origin: `http://${CONFIG.staging.appHost}:${CONFIG.staging.appPort}`,
      Host: `${CONFIG.staging.appHost}:${CONFIG.staging.appPort}`,
      ...(cookie ? { Cookie: cookie } : {}),
      ...(payload !== null
        ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) }
        : {}),
      ...headers,
    };

    const req = http.request(
      {
        hostname: CONFIG.staging.appHost,
        port: CONFIG.staging.appPort,
        path: reqPath,
        method,
        agent,
        headers: reqHeaders,
        timeout: timeoutMs,
      },
      (res) => {
        // Drain response body quickly so socket returns to keepAlive pool
        res.on("data", () => {});
        res.on("end", () => {
          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 400,
            status: res.statusCode || 0,
            latencyMs: performance.now() - start,
            networkError: false,
          });
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error("Request timeout"));
    });

    req.on("error", (err) => {
      resolve({
        ok: false,
        status: 0,
        latencyMs: performance.now() - start,
        networkError: true,
        errorMessage: err.message,
      });
    });

    if (payload !== null) req.write(payload);
    req.end();
  });
}

function readProcessMetrics(pids) {
  const sample = { nextCpuPct: 0, nextRssMb: 0, mongoCpuPct: 0, mongoRssMb: 0 };
  if (!pids?.nextPid || !pids?.mongoPid) return sample;
  try {
    const out = execSync(`ps -p ${pids.nextPid},${pids.mongoPid} -o pid=,%cpu=,rss=`, {
      encoding: "utf8",
      timeout: 1500,
    });
    for (const line of out.trim().split("\n")) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 3) continue;
      const pid = Number(parts[0]);
      const cpu = Number(parts[1]) || 0;
      const rssMb = (Number(parts[2]) || 0) / 1024;
      if (pid === pids.nextPid) {
        sample.nextCpuPct = cpu;
        sample.nextRssMb = Math.round(rssMb * 10) / 10;
      } else if (pid === pids.mongoPid) {
        sample.mongoCpuPct = cpu;
        sample.mongoRssMb = Math.round(rssMb * 10) / 10;
      }
    }
  } catch {
    // ignore transient ps error
  }
  return sample;
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] * 100) / 100;
}

function summarizeLatencies(arr) {
  if (!arr.length) return { count: 0, avgMs: 0, p50Ms: 0, p90Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0 };
  const sorted = [...arr].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  return {
    count: sorted.length,
    avgMs: Math.round((sum / sorted.length) * 100) / 100,
    p50Ms: percentile(sorted, 50),
    p90Ms: percentile(sorted, 90),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    maxMs: Math.round(sorted[sorted.length - 1] * 100) / 100,
  };
}

function pickAction(rng, user, manifest) {
  const mix = CONFIG.workloadMix;
  const r = rng();
  const proj = manifest.projects[Math.floor(rng() * manifest.projects.length)];
  const otherUser = manifest.users[Math.floor(rng() * manifest.users.length)];
  const feedModes = ["For you", "Hot", "New", "Top", "Rising"];
  const mode = feedModes[Math.floor(rng() * feedModes.length)];
  const term = manifest.searchTerms[Math.floor(rng() * manifest.searchTerms.length)];

  let cum = mix.dashboardBrowsing;
  if (r < cum) {
    // 20%: Dashboard & general browsing
    const roll = rng();
    if (roll < 0.2) return { group: "dashboard", label: "GET /", reqPath: "/" };
    if (roll < 0.4) return { group: "dashboard", label: "GET /dashboard", reqPath: "/dashboard" };
    if (roll < 0.75) return { group: "dashboard", label: "GET /api/feed", reqPath: `/api/feed?mode=${encodeURIComponent(mode)}` };
    if (roll < 0.9) return { group: "dashboard", label: "GET /api/communities", reqPath: "/api/communities" };
    return { group: "dashboard", label: "GET /api/auth/session", reqPath: "/api/auth/session" };
  }

  cum += mix.projectExploration;
  if (r < cum) {
    // 20%: Project exploration
    const roll = rng();
    if (roll < 0.25) return { group: "explore", label: "GET /api/projects", reqPath: "/api/projects" };
    if (roll < 0.65) return { group: "explore", label: "GET /api/projects/[slug]", reqPath: `/api/projects/${encodeURIComponent(proj.slug)}` };
    if (roll < 0.85) return { group: "explore", label: "GET /projects/[slug]", reqPath: `/projects/${encodeURIComponent(proj.slug)}` };
    return { group: "explore", label: "GET /u/[handle]", reqPath: `/u/${encodeURIComponent(proj.ownerUsername)}` };
  }

  cum += mix.searchAndFiltering;
  if (r < cum) {
    // 15%: Search & filtering
    const roll = rng();
    if (roll < 0.6) {
      return { group: "search", label: "GET /api/feed?q", reqPath: `/api/feed?mode=${encodeURIComponent(mode)}&q=${encodeURIComponent(term)}` };
    }
    if (roll < 0.8) {
      return { group: "search", label: "GET /explore?q", reqPath: `/explore?q=${encodeURIComponent(term)}` };
    }
    return { group: "search", label: "GET /api/messages?directory=1", reqPath: `/api/messages?directory=1&q=${encodeURIComponent(otherUser.username.slice(0, 5))}` };
  }

  cum += mix.commentsAndVoting;
  if (r < cum) {
    // 15%: Comments & voting (using /api/social)
    const roll = rng();
    if (roll < 0.55) {
      const val = rng() < 0.75 ? 1 : rng() < 0.9 ? -1 : null;
      return {
        group: "social",
        label: "POST /api/social (vote)",
        method: "POST",
        reqPath: "/api/social",
        body: { action: "vote", projectId: proj.id, value: val },
      };
    }
    if (roll < 0.8) {
      return {
        group: "social",
        label: "POST /api/social (comment)",
        method: "POST",
        reqPath: "/api/social",
        body: { action: "comment", projectId: proj.id, body: `Load test feedback ${Math.floor(rng() * 100000)}` },
      };
    }
    if (roll < 0.92) {
      return {
        group: "social",
        label: "POST /api/social (bookmark)",
        method: "POST",
        reqPath: "/api/social",
        body: { action: "bookmark", projectId: proj.id, saved: rng() > 0.3 },
      };
    }
    return {
      group: "social",
      label: "POST /api/social (follow)",
      method: "POST",
      reqPath: "/api/social",
      body: {
        action: "follow",
        creatorUsername: otherUser.username !== user.username ? otherUser.username : proj.ownerUsername,
        following: rng() > 0.3,
      },
    };
  }

  cum += mix.messaging;
  if (r < cum) {
    // 10%: Messaging
    const roll = rng();
    if (roll < 0.4) return { group: "messages", label: "GET /api/messages", reqPath: "/api/messages" };
    if (roll < 0.75 && user.conversationIds?.length) {
      const cid = user.conversationIds[Math.floor(rng() * user.conversationIds.length)];
      return { group: "messages", label: "GET /api/messages?conversationId", reqPath: `/api/messages?conversationId=${encodeURIComponent(cid)}` };
    }
    const target = user.conversationIds?.length && rng() < 0.6
      ? { conversationId: user.conversationIds[Math.floor(rng() * user.conversationIds.length)] }
      : { recipient: otherUser.username !== user.username ? otherUser.username : "vu_0000" };
    return {
      group: "messages",
      label: "POST /api/messages",
      method: "POST",
      reqPath: "/api/messages",
      body: { ...target, text: `Concurrent load msg ${Math.floor(rng() * 100000)}` },
    };
  }

  cum += mix.notificationsAndActivity;
  if (r < cum) {
    // 10%: Notifications & activity
    const roll = rng();
    if (roll < 0.75) return { group: "notifications", label: "GET /api/notifications", reqPath: "/api/notifications" };
    if (roll < 0.9) return { group: "notifications", label: "GET /notifications", reqPath: "/notifications" };
    return {
      group: "notifications",
      label: "PATCH /api/notifications",
      method: "PATCH",
      reqPath: "/api/notifications",
      body: { all: true },
    };
  }

  cum += mix.profileAndSettings;
  if (r < cum) {
    // 5%: Profile & settings
    const roll = rng();
    if (roll < 0.4) return { group: "settings", label: "GET /api/profile", reqPath: "/api/profile" };
    if (roll < 0.7) return { group: "settings", label: "GET /api/settings/preferences", reqPath: "/api/settings/preferences" };
    return {
      group: "settings",
      label: "POST /api/settings/preferences",
      method: "POST",
      reqPath: "/api/settings/preferences",
      body: { emailOnVotes: rng() > 0.5, emailOnComments: true },
    };
  }

  // 5%: Authentication & session checks
  const roll = rng();
  if (roll < 0.7) return { group: "auth", label: "GET /api/auth/session", reqPath: "/api/auth/session" };
  return {
    group: "auth",
    label: "POST /api/auth/login",
    method: "POST",
    reqPath: "/api/auth/login",
    // Spread synthetic client IPs only in auth mix or expect 429 from single host — test both real password compare
    body: { email: user.email, password: "StagingPass2026!" },
  };
}

async function runStage(stage, manifest, pids, mongoClient) {
  const durationSec = quickMode ? Math.min(stage.durationSeconds, 8) : stage.durationSeconds;
  const endAt = performance.now() + durationSec * 1000;
  const latencies = [];
  const byEndpoint = new Map();
  const statusCounts = { ok: 0, http429: 0, http4xxOther: 0, http5xx: 0, netErr: 0 };
  const netErrReasons = {};
  const resourceSamples = [];

  const db = mongoClient.db(CONFIG.staging.mongoDbName);
  const startDbStatus = await db.command({ serverStatus: 1 });
  const stageStartedIso = new Date().toISOString();

  // Telemetry sampler every 2s
  let stopTelemetry = false;
  const telemetryPromise = (async () => {
    while (!stopTelemetry) {
      const proc = readProcessMetrics(pids);
      let dbConns = 0;
      try {
        const st = await db.command({ serverStatus: 1 });
        dbConns = st.connections?.current ?? 0;
      } catch {
        // ignore
      }
      resourceSamples.push({ ts: new Date().toISOString(), ...proc, dbConnections: dbConns });
      await new Promise((r) => setTimeout(r, 2000));
    }
  })();

  // Spawn N virtual users with slight jitter over first 400ms so they don't align identically
  const workers = [];
  for (let v = 0; v < stage.vus; v++) {
    workers.push(
      (async () => {
        const rng = mulberry32(CONFIG.seed.randomSeed + v * 7919 + stage.vus);
        const user = manifest.users[v % manifest.users.length];
        const speedMult = 0.65 + rng() * 1.1; // unique per-user speed
        // Initial stagger across 300ms
        await new Promise((r) => setTimeout(r, rng() * Math.min(400, durationSec * 80)));

        while (performance.now() < endAt) {
          const action = pickAction(rng, user, manifest);
          const res = await httpRequest({
            method: action.method || "GET",
            reqPath: action.reqPath,
            cookie: user.cookie,
            body: action.body,
          });

          latencies.push(res.latencyMs);
          if (!byEndpoint.has(action.label)) {
            byEndpoint.set(action.label, { latencies: [], ok: 0, http429: 0, http4xx: 0, http5xx: 0, netErr: 0 });
          }
          const ep = byEndpoint.get(action.label);
          ep.latencies.push(res.latencyMs);

          if (res.networkError || res.status === 0) {
            statusCounts.netErr++;
            ep.netErr++;
            const reason = res.errorMessage || "unknown";
            netErrReasons[reason] = (netErrReasons[reason] || 0) + 1;
          } else if (res.status >= 200 && res.status < 400) {
            statusCounts.ok++;
            ep.ok++;
          } else if (res.status === 429) {
            statusCounts.http429++;
            ep.http429++;
          } else if (res.status >= 400 && res.status < 500) {
            statusCounts.http4xxOther++;
            ep.http4xx++;
          } else {
            statusCounts.http5xx++;
            ep.http5xx++;
          }

          // Realistic think pause (+ occasional longer idle period)
          const thinkMs = rng() < 0.04 ? (800 + rng() * 800) : (180 + rng() * 420) * speedMult;
          if (performance.now() + thinkMs >= endAt) break;
          await new Promise((r) => setTimeout(r, thinkMs));
        }
      })()
    );
  }

  await Promise.all(workers);
  stopTelemetry = true;
  await telemetryPromise.catch(() => {});

  const endDbStatus = await db.command({ serverStatus: 1 });
  const slowQueries = await db
    .collection("system.profile")
    .find({ ts: { $gte: new Date(stageStartedIso) } })
    .sort({ millis: -1 })
    .limit(20)
    .toArray()
    .catch(() => []);

  const totalRequests = latencies.length;
  const hardFailures = statusCounts.http5xx + statusCounts.netErr;
  const peakNextCpu = resourceSamples.reduce((m, s) => Math.max(m, s.nextCpuPct), 0);
  const peakNextRssMb = resourceSamples.reduce((m, s) => Math.max(m, s.nextRssMb), 0);
  const peakMongoCpu = resourceSamples.reduce((m, s) => Math.max(m, s.mongoCpuPct), 0);
  const peakMongoRssMb = resourceSamples.reduce((m, s) => Math.max(m, s.mongoRssMb), 0);
  const peakDbConns = resourceSamples.reduce((m, s) => Math.max(m, s.dbConnections), 0);

  const endpointBreakdown = {};
  for (const [label, data] of byEndpoint.entries()) {
    endpointBreakdown[label] = {
      ...summarizeLatencies(data.latencies),
      ok: data.ok,
      http429: data.http429,
      http4xx: data.http4xx,
      http5xx: data.http5xx,
      netErr: data.netErr,
    };
  }

  const summary = {
    stage: stage.name,
    vus: stage.vus,
    durationSeconds: durationSec,
    totalRequests,
    rps: Math.round((totalRequests / durationSec) * 100) / 100,
    ...summarizeLatencies(latencies),
    statusCounts,
    netErrReasons,
    successRatePct: totalRequests ? Math.round(((statusCounts.ok / totalRequests) * 10000)) / 100 : 100,
    hardErrorRatePct: totalRequests ? Math.round(((hardFailures / totalRequests) * 10000)) / 100 : 0,
    resources: {
      peakNextCpuPct: peakNextCpu,
      peakNextRssMb: peakNextRssMb,
      peakMongoCpuPct: peakMongoCpu,
      peakMongoRssMb: peakMongoRssMb,
      peakDbConnections: peakDbConns,
      samples: resourceSamples,
    },
    dbOpsDelta: {
      query: (endDbStatus.opcounters?.query ?? 0) - (startDbStatus.opcounters?.query ?? 0),
      insert: (endDbStatus.opcounters?.insert ?? 0) - (startDbStatus.opcounters?.insert ?? 0),
      update: (endDbStatus.opcounters?.update ?? 0) - (startDbStatus.opcounters?.update ?? 0),
      command: (endDbStatus.opcounters?.command ?? 0) - (startDbStatus.opcounters?.command ?? 0),
    },
    slowQueriesCount: slowQueries.length,
    topSlowQueries: slowQueries.slice(0, 5).map((q) => ({
      ns: q.ns,
      op: q.op,
      millis: q.millis,
      planSummary: q.planSummary,
      docsExamined: q.docsExamined,
      nreturned: q.nreturned,
    })),
    endpointBreakdown,
  };

  console.error(
    `[STAGE ${summary.stage}] VUs=${summary.vus} | RPS=${summary.rps} | Avg=${summary.avgMs}ms | P95=${summary.p95Ms}ms | P99=${summary.p99Ms}ms | OK=${summary.successRatePct}% | 5xx/Net=${summary.hardErrorRatePct}% | NextCPU=${peakNextCpu}% RAM=${peakNextRssMb}MB | DBConns=${peakDbConns}`
  );
  return summary;
}

async function main() {
  if (!fs.existsSync(CONFIG.staging.manifestPath)) {
    throw new Error(`Staging manifest missing at ${CONFIG.staging.manifestPath}. Run start-staging.mjs --seed first.`);
  }
  const manifest = JSON.parse(fs.readFileSync(CONFIG.staging.manifestPath, "utf8"));
  const pids = fs.existsSync(PID_FILE) ? JSON.parse(fs.readFileSync(PID_FILE, "utf8")) : null;

  const mongoUri = `mongodb://${CONFIG.staging.mongoHost}:${CONFIG.staging.mongoPort}/${CONFIG.staging.mongoDbName}`;
  const mongoClient = new MongoClient(mongoUri);
  await mongoClient.connect();

  // Clear old slow query logs before benchmark run cleanly
  const db = mongoClient.db(CONFIG.staging.mongoDbName);
  await db.command({ profile: 0 });
  await db.collection("system.profile").drop().catch(() => {});
  await db.command({ profile: 1, slowms: 25 });

  // Warmup 3 requests
  await httpRequest({ reqPath: "/api/health" });
  await httpRequest({ reqPath: "/dashboard", cookie: manifest.users[0].cookie });

  const stageQueue = [
    ...CONFIG.stages.baseline,
    ...CONFIG.stages.gradual,
    ...(skipSustained
      ? []
      : [
          {
            ...CONFIG.stages.sustained,
            durationSeconds: sustainedOverride > 0 ? sustainedOverride : CONFIG.stages.sustained.durationSeconds,
          },
        ]),
    ...CONFIG.stages.spike,
    ...CONFIG.stages.stress,
    ...CONFIG.stages.recovery,
  ];

  const results = [];
  for (const st of stageQueue) {
    const res = await runStage(st, manifest, pids, mongoClient);
    results.push(res);
    // Brief cooldown between distinct stage groups when stress ends before recovery
    if (st.name.startsWith("stress-2000")) {
      await new Promise((r) => setTimeout(r, 3000));
    } else {
      await new Promise((r) => setTimeout(r, 800));
    }
  }

  await mongoClient.close();
  agent.destroy();

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(
    outFile,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        config: { quickMode, seed: CONFIG.seed.randomSeed, workloadMix: CONFIG.workloadMix },
        stages: results,
      },
      null,
      2
    )
  );
  console.log(JSON.stringify({ ok: true, outFile, stagesRun: results.length }));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
