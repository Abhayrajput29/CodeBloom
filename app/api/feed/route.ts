import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { isMongoConfigured } from "@/lib/mongodb/client";
import { logger } from "@/lib/observability";
import {
  getBookmarksCollection,
  getCreatorFollowsCollection,
  getProjectCommentsCollection,
  getProjectMediaCollection,
  getProjectsCollection,
  getProjectVotesCollection,
  getUsersCollection,
} from "@/lib/mongodb/collections";
import {
  mapLiveProjectRows,
  sortLiveFeed,
  type LiveFeedMode,
  type LiveFeedSocialRows,
  type LiveProjectMedia,
  type LiveProjectRow,
} from "@/lib/live-feed";
import { DEFAULT_TTL_FEED_MS, getCachedValue, setCachedValue } from "@/lib/server-cache";

const feedModes: LiveFeedMode[] = ["For you", "Hot", "New", "Top", "Rising", "Following", "Bookmarks"];

export async function GET(request: Request) {
  const url = new URL(request.url);
  const requestedMode = url.searchParams.get("mode") ?? "For you";
  if (!feedModes.includes(requestedMode as LiveFeedMode)) {
    return NextResponse.json({ error: "Choose a supported feed mode." }, { status: 400 });
  }
  const mode = requestedMode as LiveFeedMode;
  const query = (url.searchParams.get("q") ?? "").trim().slice(0, 120);
  const requestedLimit = Math.min(100, Math.max(10, Number(url.searchParams.get("limit")) || 36));

  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in to load your dashboard feed." }, { status: 401 });
  }

  if (!isMongoConfigured()) {
    return NextResponse.json(
      { error: "Live project data is not configured on this server yet." },
      { status: 503, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  try {
    const projectsCollection = await getProjectsCollection();
    const followsCollection = await getCreatorFollowsCollection();
    const bookmarksCollection = await getBookmarksCollection();

    let followedIds: string[] = [];
    if (mode === "Following") {
      const followDocs = await followsCollection.find({ followerId: user.id }).toArray();
      followedIds = followDocs.map((row) => row.followedId);
      if (followedIds.length === 0) {
        return NextResponse.json(
          { projects: [], mode, source: "live" },
          { headers: { "Cache-Control": "private, no-store" } }
        );
      }
    }

    let bookmarkedIds: string[] = [];
    if (mode === "Bookmarks") {
      const bookmarkDocs = await bookmarksCollection.find({ userId: user.id }).toArray();
      bookmarkedIds = bookmarkDocs.map((row) => row.projectId);
      if (bookmarkedIds.length === 0) {
        return NextResponse.json(
          { projects: [], mode, source: "live" },
          { headers: { "Cache-Control": "private, no-store" } }
        );
      }
    }

    const filter: Record<string, unknown> = {
      visibility: "public",
      status: "published",
    };
    if (mode === "Following") {
      filter.ownerId = { $in: followedIds };
    }
    if (mode === "Bookmarks") {
      filter.$or = [{ id: { $in: bookmarkedIds } }, { _id: { $in: bookmarkedIds } }];
    }

    const usersCollection = await getUsersCollection();
    const votesCollection = await getProjectVotesCollection();
    const commentsCollection = await getProjectCommentsCollection();
    const mediaCollection = await getProjectMediaCollection();

    const canUseBaseCache = mode !== "Following" && mode !== "Bookmarks";
    const baseCacheKey = `feed:base:${requestedLimit}`;
    type FeedBaseSnapshot = {
      ids: string[];
      rows: LiveProjectRow[];
      voteTotals: Array<{ project_id: string; score: number; upvotes: number; downvotes: number }>;
      commentTotals: Array<{ project_id: string; comment_count: number }>;
      comments: LiveFeedSocialRows["comments"];
      mediaByProject: Array<[string, LiveProjectMedia[]]>;
    };

    const cachedBase = canUseBaseCache ? getCachedValue<FeedBaseSnapshot>(baseCacheKey) : undefined;
    let base: FeedBaseSnapshot;

    if (cachedBase) {
      base = cachedBase;
    } else {
      const projectDocs = await projectsCollection.find(filter).sort({ createdAt: -1 }).limit(requestedLimit).toArray();

      if (!projectDocs.length) {
        return NextResponse.json(
          { projects: [], mode, source: "live" },
          { headers: { "Cache-Control": "private, no-store" } }
        );
      }

      const ids = projectDocs.map((p) => p.id || p._id);
      const ownerIds = [...new Set(projectDocs.map((p) => p.ownerId))];

      const voteTotalsPromise = typeof votesCollection.aggregate === "function"
        ? votesCollection
            .aggregate<{ _id: string; upvotes: number; downvotes: number; score: number }>([
              { $match: { projectId: { $in: ids } } },
              {
                $group: {
                  _id: "$projectId",
                  upvotes: { $sum: { $cond: [{ $eq: ["$value", 1] }, 1, 0] } },
                  downvotes: { $sum: { $cond: [{ $eq: ["$value", -1] }, 1, 0] } },
                  score: { $sum: "$value" },
                },
              },
            ])
            .toArray()
        : votesCollection.find({ projectId: { $in: ids } }).toArray();

      const [owners, voteData, commentsDocs, mediaDocs] = await Promise.all([
        usersCollection.find({ $or: [{ id: { $in: ownerIds } }, { _id: { $in: ownerIds } }] }).toArray(),
        voteTotalsPromise,
        commentsCollection.find({ projectId: { $in: ids } }).sort({ createdAt: -1 }).limit(180).toArray(),
        mediaCollection.find({ projectId: { $in: ids } }, { projection: { id: 1, _id: 1, projectId: 1, storagePath: 1, altText: 1, position: 1 } }).sort({ position: 1 }).toArray(),
      ]);

      const ownersById = new Map(owners.map((o) => [o.id || o._id, o]));

      const voteTotalsMap = new Map<string, { score: number; upvotes: number; downvotes: number }>();
      if (typeof votesCollection.aggregate === "function") {
        for (const agg of voteData as Array<{ _id: string; upvotes: number; downvotes: number; score: number }>) {
          voteTotalsMap.set(agg._id, {
            score: agg.score,
            upvotes: agg.upvotes,
            downvotes: agg.downvotes,
          });
        }
      } else {
        for (const v of voteData as Array<{ projectId: string; value: number }>) {
          const current = voteTotalsMap.get(v.projectId) ?? { score: 0, upvotes: 0, downvotes: 0 };
          if (v.value === 1) {
            current.upvotes++;
            current.score++;
          } else if (v.value === -1) {
            current.downvotes++;
            current.score--;
          }
          voteTotalsMap.set(v.projectId, current);
        }
      }

      const voteTotals = ids.map((id) => {
        const t = voteTotalsMap.get(id) ?? { score: 0, upvotes: 0, downvotes: 0 };
        return { project_id: id, ...t };
      });

      const commentCountMap = new Map<string, number>();
      for (const c of commentsDocs) {
        commentCountMap.set(c.projectId, (commentCountMap.get(c.projectId) ?? 0) + 1);
      }
      const commentTotals = ids.map((id) => ({
        project_id: id,
        comment_count: commentCountMap.get(id) ?? 0,
      }));

      const commentAuthorIds = [...new Set(commentsDocs.map((c) => c.authorId))];
      const missingAuthorIds = commentAuthorIds.filter((id) => !ownersById.has(id));
      const extraCommentAuthors = missingAuthorIds.length
        ? await usersCollection
            .find(
              { $or: [{ id: { $in: missingAuthorIds } }, { _id: { $in: missingAuthorIds } }] },
              { projection: { id: 1, _id: 1, username: 1, displayName: 1 } }
            )
            .toArray()
        : [];
      const commentAuthorsById = new Map(ownersById);
      for (const a of extraCommentAuthors) {
        commentAuthorsById.set(a.id || a._id, a);
      }

      const comments = commentsDocs.map((c) => {
        const author = commentAuthorsById.get(c.authorId);
        return {
          id: c.id || c._id,
          project_id: c.projectId,
          body: c.body,
          created_at: c.createdAt,
          author_id: c.authorId,
          profiles: {
            username: author?.username ?? "member",
            display_name: author?.displayName ?? "CodeBloom member",
          },
        };
      });

      const mediaMap = new Map<string, LiveProjectMedia[]>();
      for (const m of mediaDocs) {
        const list = mediaMap.get(m.projectId) ?? [];
        list.push({
          id: m.id || m._id,
          url: `/api/media/${encodeURI(m.storagePath)}`,
          altText: m.altText,
          position: m.position,
        });
        mediaMap.set(m.projectId, list);
      }

      const rows: LiveProjectRow[] = projectDocs.map((doc) => {
        const pid = doc.id || doc._id;
        const owner = ownersById.get(doc.ownerId);
        return {
          id: pid,
          owner_id: doc.ownerId,
          slug: doc.slug,
          name: doc.name,
          tagline: doc.tagline,
          description: doc.description,
          repository_url: doc.repositoryUrl,
          demo_url: doc.demoUrl ?? null,
          status: doc.status,
          created_at: doc.createdAt,
          profiles: {
            username: owner?.username ?? "member",
            display_name: owner?.displayName ?? "CodeBloom member",
          },
          project_tags: (doc.tags || []).map((t) => ({ tag: t })),
          project_media: (mediaMap.get(pid) ?? []).map((m) => ({
            id: m.id,
            storage_path: m.url,
            alt_text: m.altText,
            position: m.position,
          })),
        };
      });

      base = {
        ids,
        rows,
        voteTotals,
        commentTotals,
        comments,
        mediaByProject: [...mediaMap.entries()],
      };
      if (canUseBaseCache) {
        setCachedValue(baseCacheKey, base, DEFAULT_TTL_FEED_MS);
      }
    }

    const [userVotes, userBookmarks, userFollows] = await Promise.all([
      votesCollection.find({ userId: user.id, projectId: { $in: base.ids } }).toArray(),
      bookmarksCollection.find({ userId: user.id, projectId: { $in: base.ids } }).toArray(),
      followsCollection.find({ followerId: user.id }).toArray(),
    ]);

    const social: LiveFeedSocialRows = {
      voteTotals: base.voteTotals,
      userVotes: userVotes.map((v) => ({ project_id: v.projectId, value: v.value })),
      commentTotals: base.commentTotals,
      comments: base.comments,
      bookmarks: userBookmarks.map((b) => ({ project_id: b.projectId })),
      follows: userFollows.map((f) => ({ followed_id: f.followedId })),
    };

    const mediaByProject = new Map<string, LiveProjectMedia[]>(base.mediaByProject);
    const mapped = mapLiveProjectRows(base.rows, social).map((project) => ({
      ...project,
      media: mediaByProject.get(project.id) ?? [],
    }));

    const sortedProjects = sortLiveFeed(mapped, mode, query);

    return NextResponse.json(
      { projects: sortedProjects, mode, source: "live" },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    logger.error("Failed to load the live dashboard feed.", error, { mode });
    return NextResponse.json(
      { error: "The live project feed could not be loaded. Please try again." },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
