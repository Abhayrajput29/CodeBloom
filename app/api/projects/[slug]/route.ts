import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { isMongoConfigured } from "@/lib/mongodb/client";
import {
  getBookmarksCollection,
  getCreatorFollowsCollection,
  getProjectCommentsCollection,
  getProjectMediaCollection,
  getProjectsCollection,
  getProjectUpdatesCollection,
  getProjectVotesCollection,
  getUsersCollection,
} from "@/lib/mongodb/collections";
import { mapLiveProjectRows, type LiveFeedSocialRows, type LiveProjectRow } from "@/lib/live-feed";
import { isOriginAllowed } from "@/lib/security";
import { DEFAULT_TTL_FEED_MS, getCachedValue, setCachedValue } from "@/lib/server-cache";

export async function GET(_request: Request, context: { params: Promise<{ slug: string }> }) {
  if (!isMongoConfigured()) {
    return NextResponse.json({ error: "The live project service is not configured." }, { status: 503 });
  }

  const { slug } = await context.params;

  try {
    const user = await getAuthenticatedUser();
    const projects = await getProjectsCollection();
    const votesCollection = await getProjectVotesCollection();
    const bookmarksCollection = await getBookmarksCollection();
    const followsCollection = await getCreatorFollowsCollection();

    const cacheKey = `project:detail:${slug}`;
    type CachedProjectDetail = {
      projectId: string;
      ownerId: string;
      status: string;
      projectRow: LiveProjectRow;
      voteTotals: { project_id: string; score: number; upvotes: number; downvotes: number };
      commentCount: number;
      comments: LiveFeedSocialRows["comments"];
      media: Array<{ id: string; url: string; altText: string; position: number }>;
      updates: Array<{ id: string; title: string; body: string; createdAt: string; authorName: string; authorUsername: string }>;
    };

    let detail = getCachedValue<CachedProjectDetail>(cacheKey);

    if (!detail) {
      const projectDoc = await projects.findOne({ slug });
      if (!projectDoc) {
        return NextResponse.json({ error: "Project not found." }, { status: 404 });
      }

      const isOwner = user && (user.id === projectDoc.ownerId || user.id === projectDoc._id);
      if (projectDoc.status !== "published" && !isOwner) {
        return NextResponse.json({ error: "Project not found." }, { status: 404 });
      }

      const users = await getUsersCollection();
      const commentsCollection = await getProjectCommentsCollection();
      const mediaCollection = await getProjectMediaCollection();
      const updatesCollection = await getProjectUpdatesCollection();
      const projectId = projectDoc.id || projectDoc._id;

      const voteAggPromise = typeof votesCollection.aggregate === "function"
        ? votesCollection
            .aggregate<{ _id: string; upvotes: number; downvotes: number; score: number }>([
              { $match: { projectId } },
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
        : votesCollection.find({ projectId }).toArray();

      const [ownerDoc, voteAggOrDocs, commentCount, recentCommentsDocs, mediaDocs, updateDocs] = await Promise.all([
        users.findOne(
          { $or: [{ id: projectDoc.ownerId }, { _id: projectDoc.ownerId }] },
          { projection: { id: 1, _id: 1, username: 1, displayName: 1 } }
        ),
        voteAggPromise,
        commentsCollection.countDocuments({ projectId }),
        commentsCollection.find({ projectId }).sort({ createdAt: -1 }).limit(3).toArray(),
        mediaCollection
          .find({ projectId }, { projection: { id: 1, _id: 1, projectId: 1, storagePath: 1, altText: 1, position: 1 } })
          .sort({ position: 1 })
          .toArray(),
        updatesCollection.find({ projectId }).sort({ createdAt: -1 }).toArray(),
      ]);

      let upvotes = 0;
      let downvotes = 0;
      if (typeof votesCollection.aggregate === "function") {
        const first = (voteAggOrDocs as Array<{ upvotes: number; downvotes: number }>)[0];
        if (first) {
          upvotes = first.upvotes;
          downvotes = first.downvotes;
        }
      } else {
        for (const v of voteAggOrDocs as Array<{ value: number }>) {
          if (v.value === 1) upvotes++;
          else if (v.value === -1) downvotes++;
        }
      }
      const score = upvotes - downvotes;

      // Batch all missing authors (comment + update authors) excluding already-fetched ownerDoc
      const authorsById = new Map<string, { id?: string; _id?: string; username: string; displayName: string }>();
      if (ownerDoc) authorsById.set(ownerDoc.id || ownerDoc._id, ownerDoc);

      const neededAuthorIds = [
        ...new Set([
          ...recentCommentsDocs.map((c) => c.authorId),
          ...updateDocs.map((u) => u.authorId),
        ]),
      ].filter((id) => !authorsById.has(id));

      if (neededAuthorIds.length) {
        const extraAuthors = await users
          .find(
            { $or: [{ id: { $in: neededAuthorIds } }, { _id: { $in: neededAuthorIds } }] },
            { projection: { id: 1, _id: 1, username: 1, displayName: 1 } }
          )
          .toArray();
        for (const a of extraAuthors) {
          authorsById.set(a.id || a._id, a);
        }
      }

      const comments = recentCommentsDocs.map((c) => {
        const author = authorsById.get(c.authorId);
        return {
          id: c.id || c._id,
          project_id: projectId,
          body: c.body,
          created_at: c.createdAt,
          author_id: c.authorId,
          profiles: {
            username: author?.username ?? "member",
            display_name: author?.displayName ?? "CodeBloom member",
          },
        };
      });

      const projectRow: LiveProjectRow = {
        id: projectId,
        owner_id: projectDoc.ownerId,
        slug: projectDoc.slug,
        name: projectDoc.name,
        tagline: projectDoc.tagline,
        description: projectDoc.description,
        repository_url: projectDoc.repositoryUrl,
        demo_url: projectDoc.demoUrl ?? null,
        status: projectDoc.status,
        created_at: projectDoc.createdAt,
        profiles: {
          username: ownerDoc?.username ?? "member",
          display_name: ownerDoc?.displayName ?? "CodeBloom member",
        },
        project_tags: (projectDoc.tags || []).map((t) => ({ tag: t })),
        project_media: mediaDocs.map((m) => ({
          id: m.id || m._id,
          storage_path: m.storagePath,
          alt_text: m.altText,
          position: m.position,
        })),
      };

      const media = mediaDocs.map((item) => ({
        id: item.id || item._id,
        url: `/api/media/${encodeURI(item.storagePath)}`,
        altText: item.altText,
        position: item.position,
      }));

      const updates = updateDocs.map((item) => {
        const author = authorsById.get(item.authorId);
        return {
          id: item.id || item._id,
          title: item.title,
          body: item.body,
          createdAt: item.createdAt,
          authorName: author?.displayName ?? "Project owner",
          authorUsername: author?.username ?? "member",
        };
      });

      detail = {
        projectId,
        ownerId: projectDoc.ownerId,
        status: projectDoc.status,
        projectRow,
        voteTotals: { project_id: projectId, score, upvotes, downvotes },
        commentCount,
        comments,
        media,
        updates,
      };
      if (projectDoc.status === "published") {
        setCachedValue(cacheKey, detail, DEFAULT_TTL_FEED_MS);
      }
    }

    const [userVoteDoc, isBookmarked, isFollowing] = user
      ? await Promise.all([
          votesCollection.findOne({ userId: user.id, projectId: detail.projectId }),
          bookmarksCollection.findOne({ userId: user.id, projectId: detail.projectId }),
          followsCollection.findOne({ followerId: user.id, followedId: detail.ownerId }),
        ])
      : [null, null, null];

    const social: LiveFeedSocialRows = {
      voteTotals: [detail.voteTotals],
      userVotes: userVoteDoc ? [{ project_id: detail.projectId, value: userVoteDoc.value }] : [],
      commentTotals: [{ project_id: detail.projectId, comment_count: detail.commentCount }],
      comments: detail.comments,
      bookmarks: isBookmarked ? [{ project_id: detail.projectId }] : [],
      follows: isFollowing ? [{ followed_id: detail.ownerId }] : [],
    };

    const [liveProject] = mapLiveProjectRows([detail.projectRow], social);

    return NextResponse.json(
      { project: { ...liveProject, media: detail.media, updates: detail.updates } },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch {
    return NextResponse.json({ error: "The live project service is unavailable." }, { status: 503 });
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ slug: string }> }) {
  if (!isOriginAllowed(request)) {
    return NextResponse.json({ error: "This request origin is not allowed." }, { status: 403 });
  }

  if (!isMongoConfigured()) {
    return NextResponse.json({ error: "Project cleanup is not configured." }, { status: 503 });
  }

  try {
    const { slug } = await context.params;
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json({ error: "Sign in to remove this draft." }, { status: 401 });
    }

    const projects = await getProjectsCollection();
    const project = await projects.findOne({ slug, ownerId: user.id });

    if (!project) {
      return NextResponse.json({ error: "Draft not found." }, { status: 404 });
    }

    if (project.status !== "draft") {
      return NextResponse.json(
        { error: "Only an unpublished draft can be removed by this cleanup endpoint." },
        { status: 409 }
      );
    }

    let requestedPaths: unknown = [];
    try {
      requestedPaths = ((await request.json()) as { storagePaths?: unknown }).storagePaths ?? [];
    } catch {
      // Cleanup may be called with an empty body
    }

    const projectId = project.id || project._id;
    if (
      Array.isArray(requestedPaths) &&
      requestedPaths.some((path) => typeof path !== "string" || !path.startsWith(`${projectId}/${user.id}/`))
    ) {
      return NextResponse.json({ error: "Cleanup paths must belong to this draft and account." }, { status: 400 });
    }

    // Delete media records
    const mediaCollection = await getProjectMediaCollection();
    await mediaCollection.deleteMany({ projectId });

    // Delete draft project
    await projects.deleteOne({ id: projectId, ownerId: user.id, status: "draft" });

    return new Response(null, { status: 204, headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "The project cleanup service is unavailable." }, { status: 503 });
  }
}
