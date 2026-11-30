# CodeBloom Architecture Analysis (Phase 1)

## 1. System Topology & Communication Flow

```text
[Browser Client (React 19 + Next.js App Router + Tailwind CSS v4)]
   ├── Public Landing (/, /explore, /projects/[slug], /u/[handle], /communities)
   │     ├── Static/ISR HTML + Client Hydration
   │     ├── Canvas 2D Effects (ThermalGridScene, PixelWordmark)
   │     └── Three.js WebGL Botanical Scene (FlowerScene)
   ├── Authenticated Workspace (/dashboard, /bookmarks, /messages, /notifications, /publish, /settings)
   │     ├── Client SWR Cache (in-memory Map + sessionStorage `cb:feed:*`)
   │     ├── Custom Window Events (`codebloom:feed-synced`, `codebloom:follow-sync`)
   │     └── Multiplexed SSE Singleton (`RealtimeHub` -> GET /api/realtime?channels=...)
   │
   ▼ HTTPS / JSON / SSE
[Next.js 16.4.6 Node.js Server (Route Handlers + Server Components)]
   ├── Authentication: HMAC-SHA256 JWT Cookie (`codebloom_session`, 30d TTL) + Optional Supabase SSR fallback
   ├── Validation: Zod schemas (`lib/validation/*`) + Origin CSRF check + In-memory sliding-window Rate Limiter
   ├── Realtime Broker: Global `EventEmitter` (same instance) + MongoDB `realtime_events` 3s poller (cross-instance)
   └── Media Delivery: `/api/media/[...path]` -> R2 / S3 or MongoDB base64 fallback (immutable 1y cache)
   │
   ▼ MongoDB Driver v7.8.0 (`maxPoolSize: 5` default)
[MongoDB Database (`codebloom`)]
   ├── users, projects, project_media, project_updates
   ├── project_votes, project_comments, bookmarks, creator_follows
   ├── notifications, community_members, conversations, messages
   └── user_preferences, realtime_events (5m TTL index)
```

---

## 2. Inventory of Routes, APIs & Components

### Frontend Pages (`app/`)
- `/` (`app/page.tsx`) — Public landing page (ISR `revalidate = 30`, queries `getPublicPublishedProjects(12)`).
- `/login`, `/signup`, `/forgot-password`, `/reset-password` (handled via `[...slug]` + `AuthPage`).
- `/dashboard` (`app/dashboard/page.tsx`) — Auth-backed workspace feed (`FeedView`).
- `/explore` (`app/explore/page.tsx`) — Public/authenticated project search & discovery (`ExploreClient` -> `FeedView`).
- `/communities` & `/communities/[slug]` — Community hubs & tag-based project counts.
- `/bookmarks` — Saved project view (filtered via `/api/feed?mode=Bookmarks`).
- `/notifications` — Activity stream & notification read-state manager (`NotificationsView`).
- `/messages` — Direct messages & Group Chat with user directory (`MessagesView`).
- `/publish` — Draft creation, screenshot compression/upload, and publishing (`ProjectPublishForm`).
- `/projects/[slug]` — Project detail page, markdown description, updates, live comments, voting (`ProjectDetail` + `ProjectLiveSections`).
- `/u/[handle]` — Public developer profile, skills, GitHub link, follow button (`ProfileView`).
- `/settings` — Profile editor, security/password/sessions, notification/theme preferences, data export (`SettingsView`).

### API Endpoints (`app/api/`)
- Auth: `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/session`, `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`, `GET /api/auth/oauth/[provider]`, `GET /api/auth/callback/[provider]`
- Projects & Media: `GET/POST /api/projects`, `GET/DELETE /api/projects/[slug]`, `POST /api/projects/[slug]/media`, `POST /api/projects/[slug]/publish`, `POST /api/projects/[slug]/updates`, `GET /api/media/[...path]`
- Feed & Social: `GET /api/feed`, `GET/POST /api/social`, `GET/POST /api/communities`
- Communications: `GET/POST /api/messages`, `GET/PATCH /api/notifications`, `GET /api/realtime` (SSE)
- User & Health: `GET/PATCH /api/profile`, `GET/POST /api/settings/preferences`, `GET/POST /api/settings/password`, `GET/POST /api/settings/sessions`, `GET /api/health`

---

## 3. Pre-Test Bottleneck Hypotheses (To Verify Under Load)

| ID | Area | Location | Suspected Bottleneck |
| :--- | :--- | :--- | :--- |
| **H1** | DB Pool | `lib/mongodb/client.ts:29` | `maxPoolSize: 5` limits concurrent DB ops to 5 sockets per server instance, creating heavy queueing at 250–1,000 VUs. |
| **H2** | SSE Polling | `app/api/realtime/route.ts:110` | Every connected SSE client polls MongoDB `realtime_events` every `3000ms` (1,000 VUs = 333 extra MongoDB queries/sec even when completely idle). |
| **H3** | EventBus Scaling | `lib/realtime/events.ts:12,35` | Single global `"message"` event with `setMaxListeners(500)` triggers Node warnings >500 clients and O(N) listener iteration per event instead of channel-indexed routing. |
| **H4** | Missing Indexes & Sorts | `lib/mongodb/schema-init.ts`, `app/api/feed/route.ts` | Queries filter/join on `{ $or: [{ id }, { _id }] }` where `id` is unindexed (`COLLSCAN` on `users` & `projects`), and `feed` sorts `{ createdAt: -1 }` on `{ status, visibility }` without a compound index. |
| **H5** | Vote Read Amplification | `app/api/feed/route.ts:103`, `app/api/projects/[slug]/route.ts:54` | Fetches **all** raw `project_votes` documents over the wire and sums in JavaScript instead of `$group` MongoDB aggregation, plus loads up to 100 projects with 300 comments unpaginated. |
| **H6** | Rate-Limit & Cache Memory | `lib/security.ts`, `lib/auth.ts` | `authUserCache` is an unbounded `Map` (no max entries / periodic eviction). `rateLimitStore` is single-instance in-memory only. |
| **H7** | IP Spoofing / Security | `lib/security.ts:6-17` | `getClientIp` trusts leftmost `X-Forwarded-For` header directly, allowing trivial IP rate-limit bypass. |
| **H8** | Demo Auth Backdoor | `app/api/auth/login/route.ts:46-79` | Static `demo` / `demo` credentials remain active even in production `NODE_ENV === "production"`. |
| **H9** | Fake Session Data & Unrevoked JWTs | `lib/settings.ts:154-171`, `app/api/settings/sessions/route.ts` | `getUserSessions` returns a hardcoded placeholder iPhone session; `POST /api/settings/sessions` and password changes do not revoke active JWTs server-side. |
| **H10** | Password Hashing Latency | `app/api/auth/login/route.ts`, `app/api/auth/signup/route.ts` | `bcryptjs` runs pure-JS `bcrypt` (cost 10) on Node's main event loop rather than native async threadpool (`crypto.scrypt` or async worker), blocking the event loop during burst logins/signups. |
| **H11** | Text Regex COLLSCAN | `lib/messages.ts:174`, `app/api/feed/route.ts` | `searchChatUsers` runs unanchored case-insensitive regexes + unindexed `sort({ updatedAt: -1 })`. |
| **H12** | Auth `user` Unindexed Lookup | `lib/auth.ts:102` | Cache miss on `users.findOne({ $or: [{ id }, { _id }] })` triggers unindexed scan on `id`. |
