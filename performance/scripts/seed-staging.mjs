#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { MongoClient } from "mongodb";

const ROOT = path.resolve(import.meta.dirname, "../..");
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, "performance/configs/benchmark.config.json"), "utf8"));

const STAGING_SECRET = process.env.STAGING_AUTH_SECRET || "codebloom-isolated-staging-secret-key-2026-32bytes";
const MONGO_URI = `mongodb://${CONFIG.staging.mongoHost}:${CONFIG.staging.mongoPort}/${CONFIG.staging.mongoDbName}`;

if (MONGO_URI.includes("mongodb+srv://") || !MONGO_URI.includes("127.0.0.1")) {
  throw new Error(`SAFETY ABORT: seed-staging refuses to connect to non-local Mongo URI: ${MONGO_URI}`);
}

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

function createStagingJwt(user) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      username: user.username,
      iat: now,
      exp: now + 30 * 24 * 60 * 60,
    })
  ).toString("base64url");
  const data = `${header}.${payload}`;
  const sig = crypto.createHmac("sha256", STAGING_SECRET).update(data).digest("base64url");
  return `${data}.${sig}`;
}

const TOPICS = [
  "typescript", "next.js", "react", "rust", "cli", "devtools",
  "ai", "python", "open source", "css", "design systems", "productivity",
];
const COMMUNITIES = ["open-source", "indie-makers", "design-systems", "rust-systems", "ai-agents", "devtools"];
const ROLES = ["Full-Stack Engineer", "Systems Developer", "Frontend Architect", "Open Source Maintainer", "ML Engineer"];

async function ensureStagingIndexes(db) {
  const defs = [
    ["users", { id: 1 }, { name: "idx_users_id" }],
    ["users", { emailNormalized: 1 }, { unique: true, name: "idx_users_email_unique" }],
    ["users", { usernameNormalized: 1 }, { unique: true, name: "idx_users_username_unique" }],
    ["projects", { id: 1 }, { name: "idx_projects_id" }],
    ["projects", { slug: 1 }, { unique: true, name: "idx_projects_slug_unique" }],
    ["projects", { ownerId: 1, createdAt: -1 }, { name: "idx_projects_owner_created" }],
    ["projects", { status: 1, visibility: 1, createdAt: -1 }, { name: "idx_projects_feed_sort" }],
    ["projects", { ownerId: 1, repositoryUrl: 1 }, { unique: true, partialFilterExpression: { status: "published" }, name: "idx_projects_owner_repo_published_unique" }],
    ["project_media", { projectId: 1, position: 1 }, { unique: true, name: "idx_media_project_position_unique" }],
    ["project_media", { storagePath: 1 }, { unique: true, name: "idx_media_storage_path_unique" }],
    ["project_updates", { projectId: 1, createdAt: -1 }, { name: "idx_updates_project_created" }],
    ["project_votes", { userId: 1, projectId: 1 }, { unique: true, name: "idx_votes_user_project_unique" }],
    ["project_votes", { projectId: 1, value: 1 }, { name: "idx_votes_project_value" }],
    ["project_comments", { projectId: 1, createdAt: -1 }, { name: "idx_comments_project_created" }],
    ["bookmarks", { userId: 1, projectId: 1 }, { unique: true, name: "idx_bookmarks_user_project_unique" }],
    ["bookmarks", { userId: 1 }, { name: "idx_bookmarks_user" }],
    ["creator_follows", { followerId: 1, followedId: 1 }, { unique: true, name: "idx_follows_pair_unique" }],
    ["creator_follows", { followerId: 1 }, { name: "idx_follows_follower" }],
    ["notifications", { userId: 1, createdAt: -1 }, { name: "idx_notifications_user_created" }],
    ["notifications", { userId: 1, read: 1 }, { name: "idx_notifications_user_read" }],
    ["community_members", { userId: 1, communitySlug: 1 }, { unique: true, name: "idx_community_members_pair_unique" }],
    ["conversations", { id: 1 }, { unique: true, name: "idx_conversations_id_unique" }],
    ["conversations", { participants: 1, lastMessageAt: -1 }, { name: "idx_conversations_participants_date" }],
    ["messages", { id: 1 }, { unique: true, name: "idx_messages_id_unique" }],
    ["messages", { conversationId: 1, createdAt: 1 }, { name: "idx_messages_conversation_date" }],
    ["user_preferences", { userId: 1 }, { unique: true, name: "idx_user_preferences_user_unique" }],
    ["realtime_events", { channel: 1, createdAt: 1 }, { name: "idx_realtime_channel_created" }],
    ["realtime_events", { expiresAt: 1 }, { expireAfterSeconds: 0, name: "idx_realtime_expires_ttl" }],
  ];
  for (const [col, spec, opts] of defs) {
    await db.collection(col).createIndex(spec, opts);
  }
}

async function main() {
  const t0 = Date.now();
  const rng = mulberry32(CONFIG.seed.randomSeed);
  const client = new MongoClient(MONGO_URI);
  await client.connect();
  const db = client.db(CONFIG.staging.mongoDbName);

  await db.dropDatabase();
  await ensureStagingIndexes(db);

  const sharedHash = await bcrypt.hash("StagingPass2026!", 10);
  const baseMs = Date.UTC(2026, 10, 1, 0, 0, 0);

  // 1. Seed 1,000 isolated virtual users with valid RFC-4122 UUIDs
  const users = [];
  const manifestUsers = [];
  for (let i = 0; i < CONFIG.seed.usersCount; i++) {
    const num = String(i).padStart(4, "0");
    const id = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
    const username = `vu_${num}`;
    const email = `${username}@staging.codebloom.local`;
    const displayName = `Builder ${num}`;
    const createdAt = new Date(baseMs - Math.floor(rng() * 60 * 86400_000)).toISOString();
    const skill1 = TOPICS[Math.floor(rng() * TOPICS.length)];
    const skill2 = TOPICS[Math.floor(rng() * TOPICS.length)];
    users.push({
      _id: id,
      id,
      email,
      emailNormalized: email.toLowerCase(),
      passwordHash: sharedHash,
      username,
      usernameNormalized: username.toLowerCase(),
      displayName,
      bio: `Automated staging builder #${num} working with ${skill1}.`,
      role: ROLES[i % ROLES.length],
      location: i % 2 === 0 ? "Remote" : "San Francisco",
      skills: [...new Set([skill1, skill2])],
      avatarUrl: null,
      createdAt,
      updatedAt: createdAt,
    });
    manifestUsers.push({
      id,
      email,
      username,
      displayName,
      cookie: `codebloom_session=${createStagingJwt({ id, email, username })}`,
    });
  }
  await db.collection("users").insertMany(users);

  // 2. Seed 250 published projects with valid RFC-4122 UUIDs
  const projects = [];
  const manifestProjects = [];
  for (let i = 0; i < CONFIG.seed.projectsCount; i++) {
    const owner = users[Math.floor(rng() * users.length)];
    const id = `11111111-1111-4000-8000-${String(i).padStart(12, "0")}`;
    const slug = `stage-project-${i}-${owner.username}`;
    const name = `StageProject ${i}`;
    const t1 = TOPICS[Math.floor(rng() * TOPICS.length)];
    const t2 = TOPICS[Math.floor(rng() * TOPICS.length)];
    const t3 = TOPICS[Math.floor(rng() * TOPICS.length)];
    const createdAt = new Date(baseMs - Math.floor(rng() * 30 * 86400_000)).toISOString();
    projects.push({
      _id: id,
      id,
      ownerId: owner.id,
      slug,
      name,
      tagline: `Staging open-source utility #${i} built for high-concurrency testing`,
      description: `Detailed engineering overview for ${name}. Built with ${t1} and ${t2} to benchmark feed, search, comment, and vote workflows under load.`,
      repositoryUrl: `https://github.com/codebloom-staging/project-${i}`,
      demoUrl: i % 3 === 0 ? `https://stage-demo-${i}.example.com` : null,
      tags: [...new Set([t1, t2, t3])],
      visibility: "public",
      status: "published",
      createdAt,
      updatedAt: createdAt,
    });
    manifestProjects.push({ id, slug, ownerId: owner.id, ownerUsername: owner.username, name, tags: [t1, t2] });
  }
  await db.collection("projects").insertMany(projects);

  // 3. Seed unique votes (up to votesCount)
  const voteKeys = new Set();
  const votes = [];
  while (votes.length < CONFIG.seed.votesCount) {
    const u = users[Math.floor(rng() * users.length)];
    const p = projects[Math.floor(rng() * projects.length)];
    const key = `${u.id}_${p.id}`;
    if (voteKeys.has(key)) continue;
    voteKeys.add(key);
    const ts = new Date(baseMs - Math.floor(rng() * 14 * 86400_000)).toISOString();
    votes.push({
      _id: key,
      userId: u.id,
      projectId: p.id,
      value: rng() < 0.85 ? 1 : -1,
      createdAt: ts,
      updatedAt: ts,
    });
  }
  await db.collection("project_votes").insertMany(votes);

  // 4. Seed comments
  const comments = [];
  for (let i = 0; i < CONFIG.seed.commentsCount; i++) {
    const u = users[Math.floor(rng() * users.length)];
    const p = projects[Math.floor(rng() * projects.length)];
    const cid = `stage-comment-${i}`;
    comments.push({
      _id: cid,
      id: cid,
      projectId: p.id,
      authorId: u.id,
      body: `Benchmark review note #${i}: clean implementation and thoughtful architecture.`,
      createdAt: new Date(baseMs - Math.floor(rng() * 10 * 86400_000)).toISOString(),
    });
  }
  await db.collection("project_comments").insertMany(comments);

  // 5. Seed bookmarks & follows
  const bmKeys = new Set();
  const bookmarks = [];
  while (bookmarks.length < CONFIG.seed.bookmarksCount) {
    const u = users[Math.floor(rng() * users.length)];
    const p = projects[Math.floor(rng() * projects.length)];
    const key = `${u.id}_${p.id}`;
    if (bmKeys.has(key)) continue;
    bmKeys.add(key);
    bookmarks.push({ _id: key, userId: u.id, projectId: p.id, createdAt: new Date().toISOString() });
  }
  await db.collection("bookmarks").insertMany(bookmarks);

  const followKeys = new Set();
  const follows = [];
  while (follows.length < CONFIG.seed.followsCount) {
    const f1 = users[Math.floor(rng() * users.length)];
    const f2 = users[Math.floor(rng() * users.length)];
    if (f1.id === f2.id) continue;
    const key = `${f1.id}_${f2.id}`;
    if (followKeys.has(key)) continue;
    followKeys.add(key);
    follows.push({ _id: key, followerId: f1.id, followedId: f2.id, createdAt: new Date().toISOString() });
  }
  await db.collection("creator_follows").insertMany(follows);

  // 6. Seed community memberships
  const commMembers = [];
  const commKeys = new Set();
  for (let i = 0; i < 1500; i++) {
    const u = users[Math.floor(rng() * users.length)];
    const slug = COMMUNITIES[Math.floor(rng() * COMMUNITIES.length)];
    const key = `${u.id}_${slug}`;
    if (commKeys.has(key)) continue;
    commKeys.add(key);
    commMembers.push({ _id: key, userId: u.id, communitySlug: slug, joinedAt: new Date().toISOString() });
  }
  await db.collection("community_members").insertMany(commMembers);

  // 7. Seed conversations & messages
  const convMap = new Map();
  const conversations = [];
  const messages = [];
  while (conversations.length < CONFIG.seed.conversationsCount) {
    const a = users[Math.floor(rng() * users.length)];
    const b = users[Math.floor(rng() * users.length)];
    if (a.id === b.id) continue;
    const participants = [a.id, b.id].sort();
    const cid = `conv-${participants.join("_")}`;
    if (convMap.has(cid)) continue;
    const now = new Date(baseMs - Math.floor(rng() * 5 * 86400_000)).toISOString();
    const doc = {
      _id: cid,
      id: cid,
      type: "direct",
      createdBy: a.id,
      participants,
      participantDetails: [
        { id: a.id, username: a.username, displayName: a.displayName },
        { id: b.id, username: b.username, displayName: b.displayName },
      ],
      lastMessageSnippet: `Hello from ${a.username}!`,
      lastMessageAt: now,
      createdAt: now,
    };
    convMap.set(cid, doc);
    conversations.push(doc);
  }
  await db.collection("conversations").insertMany(conversations);

  const convIdsByUser = new Map();
  for (const c of conversations) {
    for (const pid of c.participants) {
      const list = convIdsByUser.get(pid) ?? [];
      list.push(c.id);
      convIdsByUser.set(pid, list);
    }
  }

  for (let i = 0; i < CONFIG.seed.messagesCount; i++) {
    const conv = conversations[i % conversations.length];
    const senderIdx = i % 2;
    const senderId = conv.participants[senderIdx];
    const recipId = conv.participants[1 - senderIdx];
    const senderDetail = conv.participantDetails.find((p) => p.id === senderId);
    const recipDetail = conv.participantDetails.find((p) => p.id === recipId);
    const mid = `stage-msg-${i}`;
    messages.push({
      _id: mid,
      id: mid,
      conversationId: conv.id,
      senderId,
      senderUsername: senderDetail.username,
      senderName: senderDetail.displayName,
      recipientId: recipId,
      recipientUsername: recipDetail.username,
      body: `Staging message #${i} in ${conv.id}`,
      read: i % 3 === 0,
      createdAt: new Date(baseMs - (CONFIG.seed.messagesCount - i) * 1000).toISOString(),
    });
  }
  await db.collection("messages").insertMany(messages);

  // 8. Seed notifications
  const notifications = [];
  for (let i = 0; i < CONFIG.seed.notificationsCount; i++) {
    const recip = users[Math.floor(rng() * users.length)];
    const actor = users[Math.floor(rng() * users.length)];
    const proj = manifestProjects[Math.floor(rng() * manifestProjects.length)];
    const nid = `stage-notif-${i}`;
    notifications.push({
      _id: nid,
      id: nid,
      userId: recip.id,
      actorId: actor.id,
      actorName: actor.displayName,
      actorUsername: actor.username,
      type: i % 3 === 0 ? "vote" : i % 3 === 1 ? "comment" : "follow",
      projectId: proj.id,
      projectSlug: proj.slug,
      projectName: proj.name,
      message: i % 3 === 0 ? `upvoted your project ${proj.name}.` : "interacted with your build.",
      read: rng() < 0.35,
      createdAt: new Date(baseMs - i * 2000).toISOString(),
    });
  }
  await db.collection("notifications").insertMany(notifications);

  // Write manifest for load runner
  for (const mu of manifestUsers) {
    mu.conversationIds = convIdsByUser.get(mu.id) ?? [];
  }
  fs.writeFileSync(
    CONFIG.staging.manifestPath,
    JSON.stringify({
      generatedAt: new Date().toISOString(),
      users: manifestUsers,
      projects: manifestProjects,
      searchTerms: [...TOPICS, "StageProject", "Builder", "utility", "vu_0"],
    })
  );

  await client.close();
  console.log(
    JSON.stringify({
      ok: true,
      elapsedMs: Date.now() - t0,
      seeded: {
        users: users.length,
        projects: projects.length,
        votes: votes.length,
        comments: comments.length,
        bookmarks: bookmarks.length,
        follows: follows.length,
        communityMembers: commMembers.length,
        conversations: conversations.length,
        messages: messages.length,
        notifications: notifications.length,
      },
      manifestPath: CONFIG.staging.manifestPath,
    })
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
