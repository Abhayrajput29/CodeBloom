#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { MongoClient } from "mongodb";

const ROOT = path.resolve(import.meta.dirname, "../..");
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, "performance/configs/benchmark.config.json"), "utf8"));
const PID_FILE = "/tmp/codebloom-staging-pids.json";
const BASE_URL = `http://${CONFIG.staging.appHost}:${CONFIG.staging.appPort}`;
const MONGO_URI = `mongodb://${CONFIG.staging.mongoHost}:${CONFIG.staging.mongoPort}/${CONFIG.staging.mongoDbName}`;

const argv = process.argv.slice(2);
const outIdx = argv.indexOf("--out");
const outFile = path.resolve(ROOT, outIdx !== -1 && argv[outIdx + 1] ? argv[outIdx + 1] : "performance/reports/concurrency-security.json");

async function apiCall(reqPath, { method = "GET", cookie, body, origin = BASE_URL, extraHeaders = {}, timeoutMs = 8000 } = {}) {
  const start = performance.now();
  try {
    const res = await fetch(`${BASE_URL}${reqPath}`, {
      method,
      headers: {
        ...(origin ? { Origin: origin } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...extraHeaders,
      },
      ...(body !== undefined ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // non-json
    }
    return { status: res.status, ok: res.ok, json, text, latencyMs: Math.round(performance.now() - start), timedOut: false };
  } catch (err) {
    return {
      status: 0,
      ok: false,
      json: null,
      text: "",
      latencyMs: Math.round(performance.now() - start),
      timedOut: true,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function runConcurrencyTests(manifest, db) {
  const u0 = manifest.users[0];
  const proj = manifest.projects[0];
  const results = {};

  // 1. 50 identical simultaneous upvotes from same user -> exact 1 DB vote
  await db.collection("project_votes").deleteMany({ projectId: proj.id });
  const dupVotes = await Promise.all(
    Array.from({ length: 50 }, () =>
      apiCall("/api/social", {
        method: "POST",
        cookie: u0.cookie,
        body: { action: "vote", projectId: proj.id, value: 1 },
      })
    )
  );
  const dbDupCount = await db.collection("project_votes").countDocuments({ userId: u0.id, projectId: proj.id });
  results.duplicateVotePrevention = {
    sent: 50,
    accepted2xx: dupVotes.filter((r) => r.ok).length,
    rateLimited429: dupVotes.filter((r) => r.status === 429).length,
    dbVoteDocsForUser: dbDupCount,
    passed: dbDupCount === 1,
  };

  // 2. 100 distinct users voting simultaneously (+1 and -1) -> verify exact DB score match
  await db.collection("project_votes").deleteMany({ projectId: proj.id });
  let expectedScore = 0;
  const votePromises = [];
  for (let i = 0; i < 80; i++) {
    const val = i % 4 === 0 ? -1 : 1;
    expectedScore += val;
    votePromises.push(
      apiCall("/api/social", {
        method: "POST",
        cookie: manifest.users[i].cookie,
        body: { action: "vote", projectId: proj.id, value: val },
      })
    );
  }
  const distinctVotes = await Promise.all(votePromises);
  const allDbVotes = await db.collection("project_votes").find({ projectId: proj.id }).toArray();
  const dbScore = allDbVotes.reduce((s, v) => s + v.value, 0);
  const apiProj = await apiCall(`/api/projects/${encodeURIComponent(proj.slug)}`, { cookie: u0.cookie });
  results.concurrentDistinctVotesIntegrity = {
    requests: 80,
    okCount: distinctVotes.filter((r) => r.ok).length,
    expectedScore,
    dbScore,
    apiReportedScore: apiProj.json?.project?.score ?? null,
    passed: distinctVotes.every((r) => r.ok) && dbScore === expectedScore && apiProj.json?.project?.score === expectedScore,
  };

  // 3. Concurrent DM start race condition (A->B and B->A simultaneously) -> single canonical conversation
  const ua = manifest.users[120];
  const ub = manifest.users[121];
  const canonId = `conv-${[ua.id, ub.id].sort().join("_")}`;
  await db.collection("conversations").deleteMany({ id: canonId });
  const dmRace = await Promise.all([
    apiCall("/api/messages", { method: "POST", cookie: ua.cookie, body: { action: "start_direct", recipient: ub.username } }),
    apiCall("/api/messages", { method: "POST", cookie: ub.cookie, body: { action: "start_direct", recipient: ua.username } }),
    apiCall("/api/messages", { method: "POST", cookie: ua.cookie, body: { action: "start_direct", recipient: ub.username } }),
  ]);
  const convDocs = await db.collection("conversations").countDocuments({ participants: { $all: [ua.id, ub.id], $size: 2 } });
  results.concurrentDmRacePrevention = {
    allSucceeded: dmRace.every((r) => r.ok),
    dbConversationCount: convDocs,
    passed: convDocs === 1,
  };

  // 4. Simultaneous username collision in profile update
  const desiredName = `race_handle_${Date.now().toString().slice(-6)}`;
  const uc = manifest.users[130];
  const ud = manifest.users[131];
  const profRace = await Promise.all([
    apiCall("/api/profile", { method: "PATCH", cookie: uc.cookie, body: { username: desiredName, displayName: "Race C", bio: "bio" } }),
    apiCall("/api/profile", { method: "PATCH", cookie: ud.cookie, body: { username: desiredName, displayName: "Race D", bio: "bio" } }),
  ]);
  const winners = profRace.filter((r) => r.ok).length;
  const dbHolders = await db.collection("users").countDocuments({ usernameNormalized: desiredName.toLowerCase() });
  results.concurrentUsernameCollision = {
    statuses: profRace.map((r) => r.status),
    dbHolders,
    passed: dbHolders === 1 && winners === 1,
  };

  return results;
}

async function runSecurityTests(manifest, db) {
  const uA = manifest.users[200];
  const uB = manifest.users[201];
  const checks = {};

  // 1. Authentication bypass checks
  const unauthFeed = await apiCall("/api/feed");
  const unauthProfile = await apiCall("/api/profile");
  const unauthSocial = await apiCall("/api/social", { method: "POST", body: { action: "vote", projectId: manifest.projects[0].id, value: 1 } });
  const unauthMsg = await apiCall("/api/messages", { method: "POST", body: { recipient: uB.username, text: "hi" } });
  const forgedCookie = `codebloom_session=eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub: uA.id, email: uA.email, username: uA.username, exp: 9999999999 })).toString("base64url")}.invalidsig`;
  const forgedRes = await apiCall("/api/profile", { cookie: forgedCookie });

  checks.authBypass = {
    unauthFeedStatus: unauthFeed.status,
    unauthProfileStatus: unauthProfile.status,
    unauthSocialStatus: unauthSocial.status,
    unauthMsgStatus: unauthMsg.status,
    forgedJwtStatus: forgedRes.status,
    passed: unauthFeed.status === 401 && unauthProfile.status === 401 && unauthSocial.status === 401 && unauthMsg.status === 401 && forgedRes.status === 401,
  };

  // 2. Demo account credential probe (note: running in NODE_ENV=production staging!)
  const demoProbe = await apiCall("/api/auth/login", {
    method: "POST",
    body: { email: "demo@codebloom.dev", password: "demo" },
    extraHeaders: { "X-Forwarded-For": `10.99.${Math.floor(Math.random() * 200)}.1` },
  });
  checks.demoBackdoorInProduction = {
    status: demoProbe.status,
    note: demoProbe.ok ? "VULNERABILITY: Static demo/demo account grants active session in NODE_ENV=production" : "Disabled in production",
    vulnerable: demoProbe.ok,
  };

  // 3. IDOR checks (User A accessing User B's private DM, private draft, private SSE channel)
  const privateConvId = `conv-${[manifest.users[210].id, manifest.users[211].id].sort().join("_")}`;
  await db.collection("conversations").updateOne(
    { id: privateConvId },
    {
      $setOnInsert: {
        _id: privateConvId,
        id: privateConvId,
        type: "direct",
        participants: [manifest.users[210].id, manifest.users[211].id],
        participantDetails: [
          { id: manifest.users[210].id, username: manifest.users[210].username, displayName: manifest.users[210].displayName },
          { id: manifest.users[211].id, username: manifest.users[211].username, displayName: manifest.users[211].displayName },
        ],
        lastMessageSnippet: "secret",
        lastMessageAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      },
    },
    { upsert: true }
  );
  await db.collection("messages").insertOne({
    _id: `idor-secret-${Date.now()}`,
    id: `idor-secret-${Date.now()}`,
    conversationId: privateConvId,
    senderId: manifest.users[210].id,
    senderUsername: manifest.users[210].username,
    senderName: manifest.users[210].displayName,
    recipientId: manifest.users[211].id,
    recipientUsername: manifest.users[211].username,
    body: "CONFIDENTIAL_IDOR_TEST",
    read: false,
    createdAt: new Date().toISOString(),
  });

  const idorReadMsg = await apiCall(`/api/messages?conversationId=${encodeURIComponent(privateConvId)}`, { cookie: uA.cookie });
  const idorWriteMsg = await apiCall("/api/messages", { method: "POST", cookie: uA.cookie, body: { conversationId: privateConvId, text: "hijack" } });
  const idorSse = await apiCall(`/api/realtime?channels=user:${uB.id}`, { cookie: uA.cookie });

  // Draft IDOR
  const draftRes = await apiCall("/api/projects", {
    method: "POST",
    cookie: uB.cookie,
    body: {
      name: "Secret Draft",
      tagline: "Confidential draft tagline",
      description: "Confidential draft description longer than twenty characters.",
      repositoryUrl: `https://github.com/stage/secret-${crypto.randomUUID().slice(0, 6)}`,
      tags: ["security"],
    },
  });
  const draftSlug = draftRes.json?.project?.slug;
  const idorReadDraft = draftSlug ? await apiCall(`/api/projects/${encodeURIComponent(draftSlug)}`, { cookie: uA.cookie }) : { status: 0 };
  const idorDeleteDraft = draftSlug ? await apiCall(`/api/projects/${encodeURIComponent(draftSlug)}`, { method: "DELETE", cookie: uA.cookie }) : { status: 0 };

  checks.idorIsolation = {
    readOtherMessagesEmpty: Array.isArray(idorReadMsg.json?.messages) && idorReadMsg.json.messages.length === 0,
    writeOtherConvStatus: idorWriteMsg.status,
    sseOtherUserStatus: idorSse.status,
    readOtherDraftStatus: idorReadDraft.status,
    deleteOtherDraftStatus: idorDeleteDraft.status,
    passed:
      idorReadMsg.json?.messages?.length === 0 &&
      idorWriteMsg.status === 403 &&
      idorSse.status === 403 &&
      idorReadDraft.status === 404 &&
      idorDeleteDraft.status === 404,
  };

  // 4. CSRF / Cross-Origin rejection
  const csrfRes = await apiCall("/api/social", {
    method: "POST",
    cookie: uA.cookie,
    origin: "https://evil-attacker.example",
    body: { action: "vote", projectId: manifest.projects[0].id, value: 1 },
  });
  checks.csrfOriginCheck = { status: csrfRes.status, passed: csrfRes.status === 403 };

  // 5. NoSQL Injection & Input validation
  const nosqlLogin = await apiCall("/api/auth/login", {
    method: "POST",
    body: { email: { $ne: "" }, password: { $ne: "" } },
    extraHeaders: { "X-Forwarded-For": "10.88.0.1" },
  });
  const nosqlCreator = await apiCall("/api/social?creator[$ne]=x", { cookie: uA.cookie });
  const xssMedia = draftSlug
    ? await apiCall(`/api/projects/${encodeURIComponent(draftSlug)}/media`, {
        method: "POST",
        cookie: uB.cookie,
        body: {
          media: [{
            storagePath: `${draftRes.json.project.id}/${uB.id}/${crypto.randomUUID()}.png`,
            altText: "malicious",
            position: 0,
            contentType: "image/png",
            data: `data:image/png;base64,${Buffer.from("<script>alert(1)</script>").toString("base64")}`,
          }],
        },
      })
    : { status: 0 };

  checks.injectionAndPayloadValidation = {
    nosqlLoginStatus: nosqlLogin.status,
    nosqlSocialStatus: nosqlCreator.status,
    magicByteSpoofMediaStatus: xssMedia.status,
    passed: nosqlLogin.status === 400 && nosqlCreator.status === 400 && xssMedia.status === 400,
  };

  // 6. Rate-limit spoofing check via X-Forwarded-For
  let spoofAllowedCount = 0;
  for (let i = 0; i < 25; i++) {
    const r = await apiCall("/api/auth/login", {
      method: "POST",
      body: { email: uA.email, password: "wrong-password" },
      extraHeaders: { "X-Forwarded-For": `203.0.113.${i + 10}` },
    });
    if (r.status !== 429) spoofAllowedCount++;
  }
  checks.rateLimitXForwardedForBypass = {
    attemptsWithSpoofedXff: 25,
    bypassedCount: spoofAllowedCount,
    vulnerable: spoofAllowedCount > 20,
    note: spoofAllowedCount > 20 ? "VULNERABILITY: Attackers can spoof X-Forwarded-For to bypass IP rate limits" : "Protected",
  };

  // 7. Server-side session revocation test on POST /api/settings/sessions
  const secondTokenRes = await apiCall("/api/auth/login", {
    method: "POST",
    body: { email: uA.email, password: "StagingPass2026!" },
    extraHeaders: { "X-Forwarded-For": "203.0.113.250" },
  });
  await apiCall("/api/settings/sessions", { method: "POST", cookie: uA.cookie });
  const stillWorksWithOldCookie = await apiCall("/api/profile", { cookie: uA.cookie });
  const sessListRes = await apiCall("/api/settings/sessions", { cookie: uA.cookie });
  const hasFakeIphoneSession = (sessListRes.json?.sessions || []).some((s) => s.id === "sess-mobile" || s.ip === "104.28.19.45");
  checks.sessionRevocationAndAuthenticity = {
    secondLoginOk: secondTokenRes.ok,
    containsFakeHardcodedSession: hasFakeIphoneSession,
    oldJwtStillAcceptedAfterRevoke: stillWorksWithOldCookie.ok,
    note: hasFakeIphoneSession ? "VULNERABILITY/BUG: Hardcoded fake iPhone session returned & stateless JWTs cannot be revoked" : "Verified",
  };

  return checks;
}

async function runFailureRecoveryTest(manifest) {
  const pids = fs.existsSync(PID_FILE) ? JSON.parse(fs.readFileSync(PID_FILE, "utf8")) : null;
  if (!pids?.mongoPid) {
    return { skipped: true, reason: "mongoPid unavailable" };
  }

  // Pause mongod briefly (SIGSTOP) for 3.5s to simulate DB outage/freeze, then resume (SIGCONT)
  const u = manifest.users[0];
  let duringOutageFeed;
  let duringOutageHealth;
  process.kill(pids.mongoPid, "SIGSTOP");
  try {
    [duringOutageFeed, duringOutageHealth] = await Promise.all([
      apiCall("/api/feed", { cookie: u.cookie, timeoutMs: 3500 }),
      apiCall("/api/health", { timeoutMs: 3500 }),
    ]);
  } finally {
    process.kill(pids.mongoPid, "SIGCONT");
  }

  await new Promise((r) => setTimeout(r, 800));
  const recoveredHealth = await apiCall("/api/health");
  const recoveredFeed = await apiCall("/api/feed", { cookie: u.cookie });

  return {
    duringOutageHealthStatus: duringOutageHealth.status,
    duringOutageHealthTimedOut: duringOutageHealth.timedOut,
    duringOutageHealthLatencyMs: duringOutageHealth.latencyMs,
    duringOutageFeedStatus: duringOutageFeed.status,
    duringOutageFeedTimedOut: duringOutageFeed.timedOut,
    duringOutageFeedLatencyMs: duringOutageFeed.latencyMs,
    recoveredHealthStatus: recoveredHealth.status,
    recoveredDbConnected: recoveredHealth.json?.services?.database?.connected,
    recoveredFeedStatus: recoveredFeed.status,
    passed: recoveredHealth.status === 200 && recoveredFeed.status === 200,
    note:
      duringOutageHealth.timedOut || duringOutageFeed.timedOut
        ? "FINDING: Hung waiting on socketTimeoutMS=20s instead of failing fast on DB stall"
        : "Failed fast and recovered cleanly",
  };
}

async function main() {
  const manifest = JSON.parse(fs.readFileSync(CONFIG.staging.manifestPath, "utf8"));
  const mongoClient = new MongoClient(MONGO_URI);
  await mongoClient.connect();
  const db = mongoClient.db(CONFIG.staging.mongoDbName);

  const concurrency = await runConcurrencyTests(manifest, db);
  const security = await runSecurityTests(manifest, db);
  const failureRecovery = await runFailureRecoveryTest(manifest);

  await mongoClient.close();

  const report = {
    generatedAt: new Date().toISOString(),
    concurrency,
    security,
    failureRecovery,
  };

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
