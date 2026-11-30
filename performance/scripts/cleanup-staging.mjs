#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, "performance/configs/benchmark.config.json"), "utf8"));
const PID_FILE = "/tmp/codebloom-staging-pids.json";

function killPid(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, "SIGTERM");
    return true;
  } catch {
    return false;
  }
}

let stopped = { next: false, mongo: false };
if (fs.existsSync(PID_FILE)) {
  try {
    const info = JSON.parse(fs.readFileSync(PID_FILE, "utf8"));
    stopped.next = killPid(info.nextPid);
    stopped.mongo = killPid(info.mongoPid);
    fs.unlinkSync(PID_FILE);
  } catch {
    // ignore
  }
}

setTimeout(() => {
  for (const target of [
    CONFIG.staging.mongoDbPath,
    CONFIG.staging.manifestPath,
    "/tmp/codebloom-staging-mongod.log",
    "/tmp/codebloom-staging-next.log",
  ]) {
    try {
      fs.rmSync(target, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
  console.log(JSON.stringify({ cleaned: true, stopped }));
}, 600);
