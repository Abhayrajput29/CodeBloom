import { isMongoConfigured } from "@/lib/mongodb/client";
import {
  getProjectCommentsCollection,
  getProjectMediaCollection,
  getProjectsCollection,
  getProjectVotesCollection,
  getUsersCollection,
} from "@/lib/mongodb/collections";
import { mapLiveProjectRows, type LiveFeedSocialRows, type LiveProject, type LiveProjectMedia, type LiveProjectRow } from "@/lib/live-feed";
import { DEFAULT_TTL_FEED_MS, getCachedValue, setCachedValue } from "@/lib/server-cache";

/**
 * Queries genuine public published projects from MongoDB with vote totals,
 * comment counts, recent comments, media URLs, and creator profiles using
 * parallel indexed queries and short-TTL cache.
 */
export async function getPublicPublishedProjects(limit = 36): Promise<LiveProject[]> {
  if (!isMongoConfigured()) return [];

  const cacheKey = `public-projects:${limit}`;
  const cached = getCachedValue<LiveProject[]>(cacheKey);
  if (cached) return cached;

  try {
    const projectsCollection = await getProjectsCollection();
    const projectDocs = await projectsCollection
      .find({ visibility: "public", status: "published" })
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();

    if (!projectDocs.length) return [];

    const ids = projectDocs.map((p) => p.id || p._id);
    const ownerIds = [...new Set(projectDocs.map((p) => p.ownerId))];

    const [usersCollection, votesCollection, commentsCollection, mediaCollection] = await Promise.all([
      getUsersCollection(),
      getProjectVotesCollection(),
      getProjectCommentsCollection(),
      getProjectMediaCollection(),
    ]);

    const [owners, voteAggs, commentDocs, mediaDocs] = await Promise.all([
      usersCollection
        .find({ $or: [{ id: { $in: ownerIds } }, { _id: { $in: ownerIds } }] }, { projection: { id: 1, _id: 1, username: 1, displayName: 1 } })
        .toArray(),
      votesCollection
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
        .toArray(),
      commentsCollection
        .find({ projectId: { $in: ids } }, { projection: { id: 1, _id: 1, projectId: 1, authorId: 1, body: 1, createdAt: 1 } })
        .sort({ createdAt: -1 })
        .limit(150)
        .toArray(),
      mediaCollection
        .find({ projectId: { $in: ids } }, { projection: { id: 1, _id: 1, projectId: 1, storagePath: 1, altText: 1, position: 1 } })
        .sort({ position: 1 })
        .toArray(),
    ]);

    const ownersById = new Map(owners.map((o) => [o.id || o._id, o]));
    const commentCountMap = new Map<string, number>();
    for (const c of commentDocs) {
      commentCountMap.set(c.projectId, (commentCountMap.get(c.projectId) ?? 0) + 1);
    }

    const commentAuthorIds = [...new Set(commentDocs.map((c) => c.authorId))];
    const missingAuthorIds = commentAuthorIds.filter((id) => !ownersById.has(id));
    const extraCommentAuthors = missingAuthorIds.length
      ? await usersCollection
          .find({ $or: [{ id: { $in: missingAuthorIds } }, { _id: { $in: missingAuthorIds } }] }, { projection: { id: 1, _id: 1, username: 1, displayName: 1 } })
          .toArray()
      : [];
    const commentAuthorsById = new Map(ownersById);
    for (const a of extraCommentAuthors) {
      commentAuthorsById.set(a.id || a._id, a);
    }

    const social: LiveFeedSocialRows = {
      voteTotals: voteAggs.map((v) => ({
        project_id: v._id,
        upvotes: v.upvotes,
        downvotes: v.downvotes,
        score: v.score,
      })),
      userVotes: [],
      commentTotals: ids.map((id) => ({ project_id: id, comment_count: commentCountMap.get(id) ?? 0 })),
      comments: commentDocs.map((c) => {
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
      }),
      bookmarks: [],
      follows: [],
    };

    const mediaByProject = new Map<string, LiveProjectMedia[]>();
    for (const m of mediaDocs) {
      const list = mediaByProject.get(m.projectId) ?? [];
      list.push({
        id: m.id || m._id,
        url: `/api/media/${encodeURI(m.storagePath)}`,
        altText: m.altText,
        position: m.position,
      });
      mediaByProject.set(m.projectId, list);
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
        project_media: (mediaByProject.get(pid) ?? []).map((m) => ({
          id: m.id,
          storage_path: m.url,
          alt_text: m.altText,
          position: m.position,
        })),
      };
    });

    const result = mapLiveProjectRows(rows, social).map((project) => ({
      ...project,
      media: mediaByProject.get(project.id) ?? [],
    }));
    setCachedValue(cacheKey, result, DEFAULT_TTL_FEED_MS);
    return result;
  } catch {
    return [];
  }
}
