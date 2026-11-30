# CodeBloom Performance, Concurrency & Security Testing Suite

All scripts run against an **isolated local staging environment** (`mongod` on `127.0.0.1:27019` + Next.js production server on `127.0.0.1:3100`) and never touch production MongoDB Atlas or genuine user accounts.

## Prerequisites
- Node.js `>= 20.9.0`
- Local `mongod` binary installed (`brew install mongodb-community@7.0`)
- Dependencies installed (`npm ci`)
- Google Chrome installed (for Playwright real-browser audit in `browser-audit.mjs`)

## Quick Start (Full Suite)

1. **Boot & seed isolated staging environment (build + 1,000 test accounts + 250 projects):**
   ```bash
   node performance/scripts/start-staging.mjs --build --seed
   ```

2. **Run 1,000-VU Load, Gradual, Spike, Stress & Recovery Benchmark:**
   ```bash
   node performance/scripts/load-runner.mjs --out performance/reports/baseline-before.json
   ```
   Options:
   - `--sustained-seconds 90` (set to `900` for 15-minute sustained test)
   - `--quick` (abbreviated stage durations for fast iteration)

3. **Run Real-Time SSE Scalability Benchmark (up to 1,000 concurrent streams):**
   ```bash
   node performance/scripts/realtime-sse-bench.mjs --out performance/reports/sse-bench.json
   ```

4. **Run Concurrency, Data Integrity, Security & Failure Recovery Audit:**
   ```bash
   node performance/scripts/concurrency-security-audit.mjs --out performance/reports/concurrency-security.json
   ```

5. **Run Real-Browser Playwright Core Web Vitals & Responsive Audit:**
   ```bash
   node performance/scripts/browser-audit.mjs --out performance/reports/browser-audit.json
   ```

6. **Tear down & clean up staging data cleanly:**
   ```bash
   node performance/scripts/cleanup-staging.mjs
   ```

## Live Vercel Production Verification (Non-Destructive)

Run the read-only/non-mutating production audit against a live deployment (without creating test users or mutating production data):

```bash
node performance/scripts/vercel-prod-audit.mjs \
  --baseUrl https://codebloom-six.vercel.app \
  --out performance/reports/vercel-prod-audit.json
```

See [VERCEL-PRODUCTION-REPORT.md](./VERCEL-PRODUCTION-REPORT.md) for the live deployment results.
