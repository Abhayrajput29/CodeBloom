# Safe Isolated Staging Environment (Phase 2)

## Isolation Guarantees
1. **Dedicated Database Instance:** Spawns a separate `mongod` (`v7.0.39`) daemon bound to `127.0.0.1:27019` with storage directory `/tmp/codebloom-staging-mongo` (`codebloom_staging` database). Production MongoDB Atlas (`MONGODB_URI` in `.env.local`) is never touched or queried.
2. **Dedicated Staging Server:** Runs Next.js production build (`next start -p 3100 -H 127.0.0.1`) with explicit staging environment overrides:
   - `MONGODB_URI=mongodb://127.0.0.1:27019/codebloom_staging`
   - `AUTH_SECRET=codebloom-isolated-staging-secret-key-2026-32bytes`
   - `NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3100`
   - `NEXT_PUBLIC_SUPABASE_URL=disabled`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=disabled`
   - `GITHUB_TOKEN=""`, `RESEND_API_KEY=""`, `SENDGRID_API_KEY=""`
3. **Zero Real User Data Impact:**
   - All 1,000 test accounts (`vu_0000` .. `vu_0999`), 250 test projects, 5,000 test votes, 2,000 test comments, 400 test conversations, 2,000 messages, and 1,500 notifications are freshly generated in `codebloom_staging`.
   - External links (`github.com`, live demos, OAuth providers) are NOT requested over the public internet during tests (valid URLs are stored/inspected locally or mocked).

## Local Host Capacity & Testing Limits
- **Host OS:** macOS (`arm64` / Apple Silicon)
- **CPU Cores:** 8 logical cores
- **System RAM:** 8 GB (`8,589,934,592` bytes)
- **Colocation Constraint:** The load generator, Next.js production server, `mongod` staging instance, and (during browser audit) headless Chrome all share the same 8-core 8 GB host. Load generator telemetry tracks Next.js and `mongod` CPU/RAM separately so load-generator overhead is accounted for.
- **Sustained Load Window:** Configured at 90s default (`--sustained-seconds 90`, overrideable up to `1800s` for 30 minutes) so single-host thermal throttling does not skew results while capturing time-series memory/connection/latency trends.
