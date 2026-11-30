# CodeBloom Initial Performance, Scalability, Concurrency & Security Report (BEFORE Optimizations)

**Assessment Date:** 2026-11-29  
**Test Environment:** Isolated local staging (`127.0.0.1:3100` Next.js production server + `127.0.0.1:27019` MongoDB `v7.0.39`), seeded with **1,000 test accounts**, **250 published projects**, **5,000 votes**, **2,000 comments**, **400 conversations**, **2,000 messages**, **1,500 notifications** (`seed: 20261129`).

---

## 1. Executive Summary (Pre-Optimization)

- **Overall Health:** CodeBloom delivers crisp latency up to **100 concurrent virtual users (~198 RPS)** (`avg 21.32ms`, `P95 81.44ms`, `0%` errors), and demonstrates **strong transactional data integrity** on concurrent voting, DM race conditions, and IDOR isolation.
- **1,000 Concurrent User Verdict:** **NOT READY pre-optimization.** Above **250 concurrent VUs**, latency degrades sharply (`2.5s` P95 at 250 VUs → `8.94s` P95 at 1,000 VUs, far exceeding the `<500ms` P95 target), and **12s timeouts begin at 500 VUs** (`2.87%`), escalating to **`4.42%` under gradual 1,000 VUs** and **`16.86%` under sudden 1,000-VU spikes**.
- **First Component to Saturate:** MongoDB connection pool (`maxPoolSize: 5`) compounded by O(votes) full-collection reads (`3,351+` raw vote docs read in JS per feed call), unindexed `$or: [{ id }, { _id }]` lookups, and `999 docsExamined` user directory scans pushed MongoDB CPU to `88–92%` and serialized the Node.js server (`206%` CPU, RSS climbing from `179 MB` → `1,091 MB`).

---

## 2. Measured Virtual-User Load Testing Results (API + SSR)

| Stage | VUs | RPS | Avg (ms) | P50 (ms) | P95 (ms) | P99 (ms) | 5xx / Timeout Err % | Next CPU % | Next RAM (MB) | Mongo CPU % | Peak DB Conns |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Baseline 1 | 1 | 1.90 | 15.91 | 9.18 | 71.01 | 71.01 | 0.00% | 8.6% | 179.1 | 0.8% | 9 |
| Baseline 5 | 5 | 11.90 | 16.11 | 8.84 | 49.56 | 110.96 | 0.00% | 19.1% | 240.0 | 10.0% | 10 |
| Baseline 10 | 10 | 20.25 | 11.60 | 6.39 | 34.36 | 96.98 | 0.00% | 21.8% | 199.5 | 10.3% | 10 |
| Gradual 50 | 50 | 101.33 | 12.93 | 5.33 | 58.88 | 107.66 | 0.00% | 57.2% | 381.5 | 26.0% | 10 |
| Gradual 100 | 100 | 197.93 | 21.32 | 9.86 | 81.44 | 147.45 | 0.00% | 110.8% | 404.4 | 56.1% | 10 |
| Gradual 250 | 250 | 235.78 | 602.43 | 297.95 | 2497.50 | 4690.61 | 0.00% | 149.8% | 518.3 | 70.1% | 10 |
| Gradual 500 | 500 | 273.90 | 1393.56 | 1050.74 | 3792.48 | 4357.90 | 2.87% | 151.5% | 660.5 | 79.8% | 10 |
| Gradual 750 | 750 | 295.15 | 2328.81 | 1693.22 | 6016.27 | 6760.11 | 2.39% | 188.6% | 754.4 | 78.5% | 10 |
| Gradual 1,000 | 1000 | 277.92 | 3422.84 | 2640.39 | 8938.69 | 9958.67 | 4.42% | 206.1% | 795.0 | 87.6% | 10 |
| Sustained 1,000 (90s) | 1000 | 280.37 | 3131.79 | 2485.61 | 7966.68 | 8714.90 | 2.30% | 206.0% | 827.7 | 88.3% | 10 |
| Spike 100 | 100 | 199.60 | 21.07 | 9.33 | 86.67 | 142.47 | 0.00% | 135.0% | 649.1 | 71.6% | 10 |
| Spike 500 | 500 | 288.25 | 1363.95 | 1070.64 | 3631.12 | 3955.78 | 4.02% | 169.6% | 704.3 | 79.4% | 10 |
| Spike 1,000 | 1000 | 323.87 | 2914.77 | 1881.11 | 9123.73 | 10534.11 | 16.86% | 199.6% | 834.6 | 92.9% | 10 |
| Stress 1,250 | 1250 | 371.93 | 3512.24 | 1740.79 | 12000.65 | 12001.98 | 37.32% | 170.0% | 883.4 | 88.2% | 10 |
| Stress 1,500 | 1500 | 526.87 | 3043.37 | 32.81 | 12000.81 | 12001.81 | 53.82% | 237.4% | 945.4 | 86.0% | 10 |
| Stress 2,000 | 2000 | 1097.80 | 1867.58 | 0.50 | 12000.58 | 12001.79 | 75.56% | 230.5% | 1091.8 | 91.5% | 10 |
| Recovery 50 | 50 | 101.87 | 10.47 | 4.58 | 38.14 | 74.23 | 0.00% | 93.1% | 893.7 | 42.5% | 10 |

*(Note: Expected single-host IP HTTP 429 responses on `/api/auth/login` are tracked separately from 5xx/timeout errors.)*

### Slowest Endpoints at 1,000 Concurrent VUs (`gradual-1000`)
- `GET /api/projects/[slug]` — **avg 8,199.54 ms**, P95 **10,140.30 ms**
- `POST /api/messages` — **avg 7,280.79 ms**, P95 **10,038.67 ms**
- `GET /api/feed?q` — **avg 6,923.69 ms**, P95 **8,886.94 ms**
- `GET /api/feed` — **avg 7,145.22 ms**, P95 **8,566.36 ms**
- `GET /api/projects` — **avg 6,578.56 ms**, P95 **8,436.91 ms**
- `GET /u/[handle]` — **avg 4,150.28 ms**, P95 **5,164.50 ms**

---

## 3. Real-Time SSE Scalability (Phase 8 — Before Optimization)
- Tested 50 → 250 → 500 → 1,000 open concurrent `/api/realtime` SSE streams:
  - 0 dropped connections (`failedConnections: 0`), `5.12 ms` message delivery latency, `0` duplicates, `0` leaked events, `403` enforced on private cross-user channels, reconnect catch-up (`?since=...`) delivered.
  - **Issues found:**
    1. `MaxListenersExceededWarning` triggered past 500 SSE connections (`_realtimeBus.setMaxListeners(500)`).
    2. **39.9% idle server CPU** at 1,000 idle streams due to 1,000 independent `setInterval(..., 3000)` MongoDB poll timers issuing ~333 DB queries/sec.

---

## 4. Browser Core Web Vitals & Responsive Audit (Phase 6 & 9 — Before)
- Measured in real headless Google Chrome (`1440×900`, `1280×800`, `768×1024`, `375×812` + Slow 3G):
  - **0 console errors**, **0 uncaught page errors**, **0 failed requests**, **0.000 CLS**, **0px horizontal overflow** across all 4 viewports, `31.3 ms` tab click paint time, `28.26 MB` JS heap.
  - **Issues found:**
    1. **6,339 DOM nodes** on `/dashboard` & `/explore` (rendering all 100 feed projects at once with no pagination).
    2. **Duplicate API requests** on navigation (`/api/communities` called **2x** on every authenticated page and **4x** on `/communities`; `/api/messages` and `/api/notifications` fetched **2x** when visiting `/messages` and `/notifications`).

---

## 5. Concurrency, Security & Failure Recovery Audit (Phases 10–12 — Before)
- **Concurrency & Data Integrity:** Duplicate votes (`50 -> 1`), multi-user vote accuracy (`expected 40 == DB 40 == API 40`), and DM race prevention (`3 simultaneous -> 1 canonical conv`) all **PASSED**. Username race condition caused `HTTP 503` instead of `409 Conflict` for losing concurrent request.
- **Security & Isolation:** Unauthenticated auth bypass, forged JWTs, cross-user IDOR (DM, SSE, drafts), CSRF origin check, NoSQL injection, and PNG magic-byte spoofing all **BLOCKED cleanly**.
- **Vulnerabilities & Critical Defects Identified:**
  - **P0:** Hardcoded static `demo` / `demo` credentials active in `NODE_ENV=production` (`app/api/auth/login/route.ts`).
  - **P1:** `X-Forwarded-For` header spoofing bypasses IP rate limits (`25/25` bypassed).
  - **P1:** `GET /api/settings/sessions` returns a hardcoded fake iPhone session (`104.28.19.45`), and `POST /api/settings/sessions` fails to revoke active JWTs server-side.
  - **P1:** MongoDB stalls (`SIGSTOP` simulation) caused `/api/health` and `/api/feed` to hang waiting up to `socketTimeoutMS=20s` instead of failing fast with `maxTimeMS`.
  - **P1:** `lib/mongodb/client.ts` hardcoded `DEFAULT_DB_NAME = "codebloom"`, ignoring database names specified in `MONGODB_URI`.
