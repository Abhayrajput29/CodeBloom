#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { MongoClient } from "mongodb";

const ROOT = path.resolve(import.meta.dirname, "../..");
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, "performance/configs/benchmark.config.json"), "utf8"));
const PID_FILE = "/tmp/codebloom-staging-pids.json";
const MONGO_LOG = "/tmp/codebloom-staging-mongod.log";
const NEXT_LOG = "/tmp/codebloom-staging-next.log";

const args = new Set(process.argv.slice(2));
const STAGING_SECRET = process.env.STAGING_AUTH_SECRET || "codebloom-isolated-staging-secret-key-2026-32bytes";

function getStagingEnv() {
  return {
    ...process.env,
    NODE_ENV: "production",
    MONGODB_URI: `mongodb://${CONFIG.staging.mongoHost}:${CONFIG.staging.mongoPort}/${CONFIG.staging.mongoDbName}`,
    AUTH_SECRET: STAGING_SECRET,
    NEXT_PUBLIC_SITE_URL: `http://${CONFIG.staging.appHost}:${CONFIG.staging.appPort}`,
    PLAYWRIGHT_BASE_URL: `http://${CONFIG.staging.appHost}:${CONFIG.staging.appPort}`,
    NEXT_PUBLIC_SUPABASE_URL: "disabled",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "disabled",
    GITHUB_TOKEN: "",
    GOOGLE_CLIENT_ID: "",
    GOOGLE_CLIENT_SECRET: "",
    GITHUB_CLIENT_ID: "",
    GITHUB_CLIENT_SECRET: "",
    RESEND_API_KEY: "",
    SENDGRID_API_KEY: "",
    PORT: String(CONFIG.staging.appPort),
    HOSTNAME: CONFIG.staging.appHost,
  };
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function stopExisting() {
  if (!fs.existsSync(PID_FILE)) return;
  try {
    const info = JSON.parse(fs.readFileSync(PID_FILE, "utf8"));
    const pids = [info.nextPid, info.mongoPid].filter((p) => typeof p === "number" && p > 0);
    for (const pid of pids) {
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        // already exited
      }
    }
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline && pids.some((p) => isAlive(p))) {
      await new Promise((r) => setTimeout(r, 200));
    }
    fs.unlinkSync(PID_FILE);
  } catch {
    // ignore
  }
}

async function waitForMongo(uri, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const client = new MongoClient(uri, { serverSelectionTimeoutMS: 1000, connectTimeoutMS: 1000 });
      await client.connect();
      const db = client.db(CONFIG.staging.mongoDbName);
      await db.command({ ping: 1 });
      await db.command({ profile: 1, slowms: 25 });
      await client.close();
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  throw new Error("Timed out waiting for staging mongod to start.");
}

async function waitForHttp(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return await res.json();
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  throw new Error(`Timed out waiting for staging Next.js server at ${url}`);
}

async function main() {
  if (args.has("--stop")) {
    await stopExisting();
    console.log(JSON.stringify({ stopped: true }));
    return;
  }

  await stopExisting();
  fs.mkdirSync(CONFIG.staging.mongoDbPath, { recursive: true });
  // Ensure clean lock file only if mongod is dead
  const lockFile = path.join(CONFIG.staging.mongoDbPath, "mongod.lock");
  if (fs.existsSync(lockFile)) {
    try {
      fs.rmSync(lockFile, { force: true });
    } catch {
      // ignore
    }
  }

  const mongoLogFd = fs.openSync(MONGO_LOG, "w");
  const mongod = spawn(
    "mongod",
    [
      "--dbpath", CONFIG.staging.mongoDbPath,
      "--port", String(CONFIG.staging.mongoPort),
      "--bind_ip", CONFIG.staging.mongoHost,
      "--quiet",
    ],
    {
      detached: true,
      stdio: ["ignore", mongoLogFd, mongoLogFd],
    }
  );
  mongod.unref();

  const mongoUri = `mongodb://${CONFIG.staging.mongoHost}:${CONFIG.staging.mongoPort}/${CONFIG.staging.mongoDbName}`;
  await waitForMongo(mongoUri);

  const stagingEnv = getStagingEnv();

  if (args.has("--build") || !fs.existsSync(path.join(ROOT, ".next/BUILD_ID"))) {
    const build = spawnSync("npm", ["run", "build"], {
      cwd: ROOT,
      env: stagingEnv,
      stdio: "inherit",
    });
    if (build.status !== 0) {
      stopExisting();
      throw new Error(`next build failed with exit code ${build.status}`);
    }
  }

  if (args.has("--seed")) {
    const seed = spawnSync("node", ["performance/scripts/seed-staging.mjs"], {
      cwd: ROOT,
      env: stagingEnv,
      stdio: "inherit",
    });
    if (seed.status !== 0) {
      stopExisting();
      throw new Error(`seed-staging failed with exit code ${seed.status}`);
    }
  }

  const nextLogFd = fs.openSync(NEXT_LOG, "w");
  const nextServer = spawn(
    path.join(ROOT, "node_modules/.bin/next"),
    ["start", "-H", CONFIG.staging.appHost, "-p", String(CONFIG.staging.appPort)],
    {
      cwd: ROOT,
      env: stagingEnv,
      detached: true,
      stdio: ["ignore", nextLogFd, nextLogFd],
    }
  );
  nextServer.unref();

  fs.writeFileSync(
    PID_FILE,
    JSON.stringify({
      mongoPid: mongod.pid,
      nextPid: nextServer.pid,
      mongoPort: CONFIG.staging.mongoPort,
      appPort: CONFIG.staging.appPort,
      startedAt: new Date().toISOString(),
    })
  );

  const health = await waitForHttp(`http://${CONFIG.staging.appHost}:${CONFIG.staging.appPort}/api/health`);
  console.log(
    JSON.stringify({
      ready: true,
      mongoPid: mongod.pid,
      nextPid: nextServer.pid,
      url: `http://${CONFIG.staging.appHost}:${CONFIG.staging.appPort}`,
      health,
    })
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
