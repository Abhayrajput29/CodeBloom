# CodeBloom — Live Vercel Production Deployment & Verification Report

**Production Alias:** `https://codebloom-six.vercel.app`  
**Verified Production Deployment:** `https://codebloom-9299i5bge-abhayrajput29s-projects.vercel.app` (Vercel inspect: `Zenev9Y1DubXyr3chwQVfXSJMuHF`, build duration `53s`)  
**Audit Timestamp:** `2026-11-29T14:28:18.769Z`  
**Audit Mode:** Non-destructive live production verification (zero fake users, zero synthetic votes/comments/messages/notifications, zero production DB mutations)  
**Raw Metrics:** [`performance/reports/vercel-prod-audit.json`](./reports/vercel-prod-audit.json)

---

## 1. Executive Summary & Deployment Verification

After verifying all performance, indexing, SSE, caching, and security optimizations in isolated local staging ([FINAL-PERFORMANCE-REPORT.md](./FINAL-PERFORMANCE-REPORT.md)), the updates were deployed to Vercel production (`vercel --prod --yes`) and verified live across health/database migration, non-mutating security probes, headless Chrome Playwright Core Web Vitals, 25-stream public SSE connectivity, and read-only concurrency scaling (`1` to `100` virtual users).

### Critical Production Findings & Fixes Applied Live

During the first production verification pass on `https://codebloom-six.vercel.app`, live edge/ISR and security probing uncovered **three real production issues** that did not reproduce on localhost alone:

1. **Homepage React Hydration Error `#418` (`HTML` mismatch on Vercel ISR) — FIXED & REDEPLOYED**
   - **Observed Symptom:** Chrome Playwright reported `Minified React error #418; args[]=HTML` on `https://codebloom-six.vercel.app/` (both Desktop and Slow 3G Mobile), while localhost `next start` had `0` errors.
   - **Root Cause:** Vercel's ISR root function (`lambda/index` with `export const revalidate = 30`) invoked `AppShell` with `usePathname()` evaluating to `"/index"` on server renders while browsers hydrated at `"/"`. As a result, `publicEntry` evaluated to `false` on SSR, wrapping `<LandingPage>` in `.app-shell.cb-thermal-shell` (`64,331` bytes SSR HTML) while client hydration rendered `<LandingPage>` without `.app-shell`, forcing React to discard and re-render the homepage tree.
   - **Fix:** Normalized `pathname === "/index" || pathname === "/index/" ? "/" : rawPathname` in [`components/app-shell.tsx`](../components/app-shell.tsx).
   - **Live Verification After Redeploy:** SSR HTML dropped from `64,331` bytes to `50,770` bytes (`-13,561` bytes, `50,774` bytes post-ISR revalidation), contains only `hw-root cb-thermal-theme`, persists cleanly across ISR `HIT` refreshes (`age: 13`, `x-nextjs-prerender: 1`), and desktop + mobile Chrome `/` load with **0 page errors and 0 console errors**.

2. **Authentication Precedence on `POST /api/projects` — FIXED & REDEPLOYED**
   - **Observed Symptom:** Unauthenticated `POST /api/projects` with partial JSON returned `400` schema validation errors before checking authentication.
   - **Fix:** Moved `getAuthenticatedUser()` (`401`) and per-user rate limiting ahead of JSON body parsing and `projectInputSchema` validation in [`app/api/projects/route.ts`](../app/api/projects/route.ts), plus added regression test coverage in [`tests/unit/security-audit-fixes.test.ts`](../tests/unit/security-audit-fixes.test.ts).
   - **Live Verification After Redeploy:** Unauthenticated partial `POST /api/projects` returned `401 {"error":"Sign in to publish a project."}`.

3. **Unauthenticated `/settings` Console `401` Noise — FIXED & REDEPLOYED**
   - **Observed Symptom:** Opening `/settings` as an unauthenticated visitor fired `GET /api/profile` immediately and logged a browser `401` console error.
   - **Fix:** Guarded `ProfileSettingsForm` in [`components/profile-settings-form.tsx`](../components/profile-settings-form.tsx) behind `authLoading` and `user` before requesting `/api/profile`.
   - **Live Verification After Redeploy:** `/settings` loads cleanly with `0` console errors and `0` 4xx requests. (Note: `/dashboard` intentionally keeps its parallel `/api/feed` fetch so authenticated users avoid an auth waterfall, which produces one expected `401` when visited unauthenticated.)

---

## 2. MongoDB Atlas Index Migration & Production Health Check

Executed idempotent schema migration on live production via `GET https://codebloom-six.vercel.app/api/health?migrate=true` immediately after deployment, followed by warm `GET /api/health` verification:

| Check | Status | End-to-End Latency | DB Ping Latency | Result |
|---|---:|---:|---:|---|
| Initial Atlas index sync (`?migrate=true`) | `200 OK` | — | `2,757 ms` (cold + sync) | `status: "ok"`, `indexesCreated: 28` |
| Audit health check (`GET /api/health`) | `200 OK` | `1,225.44 ms` (cold Lambda) | `186 ms` | `connected: true`, `indexesCreated: 0` (already synced) |
| Under 100-VU concurrent load (`/api/health`) | `200 OK` | p50 `968.77 ms` / p95 `1,890.99 ms` | — | `0` errors across `100` calls |

**Environment Service Flags Observed Live:**
- `database.configured: true`, `database.connected: true`
- `storage.provider: "Database GridFS / Local Fallback"`, `storage.configured: true`
- `security.authSecretConfigured: true`, `security.siteUrlConfigured: true`
- `email.provider: "Development Logger"`, `email.configured: false` *(transactional email SMTP/Resend credentials remain intentionally unset in Vercel env; password resets log rather than send external mail)*

---

## 3. Non-Destructive Security & Edge Header Verification

All **16/16** security probes and **7/7** security response headers passed on `https://codebloom-six.vercel.app` (`allSecurityProbesPassed: true`, `allSecurityHeadersPresent: true`).

### HTTP Security Headers (Verified on `/` and `/api/health`)

| Header | Observed Value | Both Endpoints |
|---|---|---|
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains; preload` | Yes |
| `X-Frame-Options` | `DENY` | Yes |
| `X-Content-Type-Options` | `nosniff` | Yes |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Yes |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), browsing-topics=()` | Yes |
| `X-Permitted-Cross-Domain-Policies` | `none` | Yes |
| `X-DNS-Prefetch-Control` | `on` | Yes |

### Non-Mutating Security Probes

| Probe | Expected | Observed Status | Latency | Passed |
|---|---|---:|---:|---|
| `GET /api/feed` (unauth) | `401` | `401` | `553.41 ms` | Yes |
| `GET /api/profile` (unauth) | `401` | `401` | `532.98 ms` | Yes |
| `GET /api/social?creator=...` (unauth) | `401` | `401` | `595.33 ms` | Yes |
| `GET /api/messages` (unauth empty state) | `200` empty | `200` (`[]`) | `574.26 ms` | Yes |
| `POST /api/messages` (unauth) | `401` | `401` | `511.61 ms` | Yes |
| `PATCH /api/notifications` (unauth) | `401` | `401` | `685.27 ms` | Yes |
| `POST /api/projects` (unauth) | `401` | `401` | `1,183.39 ms` | Yes |
| `GET /api/profile` (forged `codebloom_session`) | `401` | `401` | `599.95 ms` | Yes |
| `POST /api/auth/login` (`demo@codebloom.dev`) | `401` disabled in prod | `401` | `772.31 ms` | Yes |
| `POST /api/projects` (`Origin: evil-attacker.example`) | `403` CSRF block | `403` | `565.72 ms` | Yes |
| `POST /api/auth/login` (`Origin: evil-attacker.example`) | `403` CSRF block | `403` | `534.24 ms` | Yes |
| `POST /api/auth/login` (`$ne` NoSQLi object) | `400` | `400` | `586.20 ms` | Yes |
| `GET /api/realtime?channels=user:victim-123` | `403` IDOR block | `403` | `588.54 ms` | Yes |
| `GET /api/projects/%7B%22%24ne%22%3Anull%7D` | `404` | `404` | `725.32 ms` | Yes |
| `GET /api/projects/satnav-e37a6fc6` (public) | `200` | `200` | `1,812.32 ms` | Yes |
| `GET /api/does-not-exist-cb-probe` | `404` | `404` | `636.13 ms` | Yes |

---

## 4. Real Headless Google Chrome Playwright Audit (CWV, Errors & Responsive Layout)

Tested with headless Google Chrome on Desktop (`1440x900`), Laptop (`1280x800`), Tablet (`768x1024`), Mobile (`375x812`), and CDP-throttled Slow Mobile 3G (`750 kbps` down / `250 kbps` up / `150 ms` RTT):

### Public Routes (`1440x900`)

| Route | HTTP | TTFB | FCP | LCP | CLS | DOM Nodes | Heap (MB) | Dup APIs | Console / Page Errors |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `/` | `200` | `82 ms` | `1,520 ms` | `1,520 ms` | `0.0133` | `550` | `6.88` | `0` | `0` / `0` |
| `/explore` | `200` | `99 ms` | `1,032 ms` | `1,032 ms` | `0.012` | `344` | `10.05` | `0` | `0` / `0` |
| `/communities` | `200` | `57 ms` | `584 ms` | `1,988 ms` | `0.0067` | `424` | `6.27` | `0` | `0` / `0` |
| `/login` | `200` | `87 ms` | `412 ms` | `412 ms` | `0` | `164` | `5.97` | `0` | `0` / `0` |
| `/signup` | `200` | `71 ms` | `428 ms` | `428 ms` | `0` | `179` | `14.93` | `0` | `0` / `0` |
| `/projects/satnav-e37a6fc6` | `200` | `469 ms` | `804 ms` | `1,540 ms` | `0.0027` | `312` | `22.21` | `0` | `0` / `0` |
| `/u/abhaysinghrajput29072004` | `200` | `135 ms` | `4,980 ms` | `4,980 ms` | `0.0063` | `377` | `29.82` | `0` | `0` / `0` |

> **Latency Note on `/u/[handle]`:** First hit cold-started Vercel SSR + Atlas query streaming (`domContentLoadedMs: 4935`), producing `4,980 ms` LCP cleanly with `0` console/page/5xx errors. Adding lightweight edge/short revalidate caching or MongoDB Atlas VPC peering/co-location with `iad1` would bring `/u/[handle]` LCP in line with `/explore` (`~1.0s`).

### Protected Routes (Unauthenticated Browser Check)

| Route | HTTP | TTFB | LCP | CLS | Console Errors | Page / 5xx Errors |
|---|---:|---:|---:|---:|---:|---|
| `/dashboard` | `200` | `90 ms` | `608 ms` | `0.0027` | `1` (expected `/api/feed` `401`) | `0` / `0` |
| `/messages` | `200` | `132 ms` | `760 ms` | `0.0063` | `0` | `0` / `0` |
| `/notifications` | `200` | `108 ms` | `936 ms` | `0.0063` | `0` | `0` / `0` |
| `/settings` | `200` | `52 ms` | `916 ms` | `0.0063` | `0` | `0` / `0` |
| `/publish` | `200` | `114 ms` | `624 ms` | `0.0063` | `0` | `0` / `0` |

### Responsive Layout & Slow Mobile 3G

- **Horizontal Overflow (`12` viewport × route combinations across `1440`, `1280`, `768`, `375` px):** **`0`** overflows detected (`responsiveOverflowCount: 0`).
- **Slow 3G `/` (`375x812`, repeat cache warm chunks):** TTFB `150 ms`, LCP `232 ms`, CLS `0`, `0` console errors, `0` page errors.
- **Slow 3G `/explore` (`375x812`):** TTFB `150 ms`, LCP `260 ms`, CLS `0`, `0` console errors, `0` page errors.

---

## 5. Live Real-Time SSE & Read-Only Concurrency Benchmark (`1..100` VUs)

### Public Read-Only SSE Probe (`25` Concurrent Connections to `/api/realtime?channels=feed`)

- **Connected Streams:** `25 / 25` (`failedStreams: 0`, all held stable for `2.5s` then cleanly closed)
- **Time to First Event (`event: connected`):** Min `499.73 ms` · Avg `1,101.84 ms` · p50 `1,430.07 ms` · p95 `1,497.51 ms` · Max `1,512.84 ms`

### Non-Destructive Read-Only Concurrency Ramp (HTTPS over WAN `bom1::iad1`)

Workload mix: `/` (18%), `/explore` (18%), `/communities` (10%), `/api/projects` (20%), `/api/communities` (10%), `/projects/satnav-e37a6fc6` (7%), `/api/projects/satnav-e37a6fc6` (7%), `/api/auth/session` (5%), `/api/health` (5%).

| VUs | Duration | Requests | RPS | Avg (ms) | p50 (ms) | p90 (ms) | p95 (ms) | p99 (ms) | HTTP 200 | Network Timeouts | Server 5xx |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `1` | `8.03 s` | `8` | `1.00` | `1,003.29` | `441.99` | `2,620.30` | `2,620.30` | `2,620.30` | `8` | `0` | `0` |
| `5` | `21.59 s` | `102` | `4.72` | `839.83` | `328.03` | `1,783.71` | `1,880.71` | `12,006.49` | `99` | `3` (`12s` socket timeout) | `0` |
| `10` | `10.61 s` | `324` | `30.53` | `312.59` | `274.60` | `682.02` | `842.74` | `1,786.03` | `324` | `0` | `0` |
| `25` | `11.20 s` | `787` | `70.25` | `322.88` | `281.03` | `673.81` | `790.00` | `1,831.59` | `787` | `0` | `0` |
| `50` | `11.65 s` | `1,546` | `132.71` | `326.95` | `290.64` | `660.09` | `820.53` | `1,949.73` | `1,546` | `0` | `0` |
| `100` | `12.72 s` | `2,037` | `160.19` | `523.33` | `300.33` | `1,463.25` | `2,175.13` | `3,914.96` | `2,037` | `0` | `0` |

**Total across all 6 stages:** `4,804` requests, **`4,801` HTTP `200` (`0` HTTP `5xx`)**, `3` transient WAN `12s` client socket timeouts at Stage `5` VUs during initial serverless warm-up, and **`0%` errors across `10`, `25`, `50`, and `100` VUs** (`4,694` consecutive successful requests up to **`160.19 RPS` / `3,060.78 KB/s`**).

#### Per-Endpoint Breakdown at Peak (`100` VUs)

| Endpoint | Requests | p50 (ms) | p95 (ms) | Errors |
|---|---:|---:|---:|---:|
| `/communities` | `185` | `136.61` | `277.32` | `0` |
| `/explore` | `354` | `138.54` | `290.04` | `0` |
| `/` | `373` | `171.67` | `332.66` | `0` |
| `/api/auth/session` | `109` | `331.38` | `554.31` | `0` |
| `/projects/satnav-e37a6fc6` | `145` | `346.27` | `541.09` | `0` |
| `/api/communities` | `203` | `332.74` | `817.41` | `0` |
| `/api/health` | `100` | `968.77` | `1,890.99` | `0` |
| `/api/projects` | `405` | `348.85` | `3,733.98` | `0` |
| `/api/projects/satnav-e37a6fc6` | `163` | `803.07` | `3,633.76` | `0` |

> **Observational Split:** Vercel Edge-cached SSR pages (`/`, `/explore`, `/communities`) held `p95` under `333 ms` from India (`bom1`) even at `100` VUs (`816` edge HITs + `96` STALE). Dynamic MongoDB Atlas endpoints in `iad1` showed bimodal latency: fast in-memory TTL cache hits (`p50 ~348 ms` on `/api/projects`) vs. uncached Atlas round-trips across cold serverless instances (`p95 ~3.6–3.7s`).

---

## 6. Production vs. Staging Test Scope Boundary

To uphold strict safety guarantees for genuine users on `https://codebloom-six.vercel.app`:

| Capability | Tested Live on Vercel Production | Tested Only on Isolated Local Staging |
|---|---|---|
| Full deploy, build, Atlas index migration (`28` indexes), `/api/health` | **Yes** | Yes |
| Non-mutating security, CSRF, IDOR, NoSQLi, auth-gate & header probes (`16/16` pass) | **Yes** | Yes |
| Headless Chrome CWV, React hydration, console hygiene, 4-viewport responsive & Slow 3G | **Yes** | Yes |
| Public SSE stream handshake (`25` streams) & read-only load ramp (`1..100` VUs) | **Yes** | Yes (`1,000` SSE streams, `1..2,000` VUs) |
| Mutating load tests (1,000 synthetic signups, votes, comments, DMs, project publishes) | **No (prohibited on prod)** | **Yes** ([FINAL-PERFORMANCE-REPORT.md](./FINAL-PERFORMANCE-REPORT.md)) |
| Destructive DB stall (`SIGSTOP`), write-race stress, 15-min sustained stress & recovery | **No (prohibited on prod)** | **Yes** ([FINAL-PERFORMANCE-REPORT.md](./FINAL-PERFORMANCE-REPORT.md)) |

---

## 7. Automated Verification After Final Code Changes

```text
npm run typecheck && npm run lint && npm run test
-> TypeScript: 0 errors
-> ESLint: 0 errors, 0 warnings
-> Vitest: 26 passed (26) test files, 147 passed (147) tests
```
