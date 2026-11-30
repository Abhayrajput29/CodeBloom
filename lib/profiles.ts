import "server-only";
import {
  getProjectCommentsCollection,
  getProjectMediaCollection,
  getProjectsCollection,
  getProjectVotesCollection,
  getUsersCollection,
} from "@/lib/mongodb/collections";
import { isMongoConfigured } from "@/lib/mongodb/client";
import { mapLiveProjectRows, type LiveProject, type LiveProjectRow } from "@/lib/live-feed";
import type { PublicProfile } from "@/lib/validation/profiles";

export async function getPublicProfileByUsername(username: string): Promise<PublicProfile | null> {
  if (!/^[a-z0-9][a-z0-9_-]{2,29}$/i.test(username) || !isMongoConfigured()) return null;

  try {
    const users = await getUsersCollection();
    const user = await users.findOne({ usernameNormalized: username.toLowerCase() });

    if (!user) return null;
    return {
      username: user.username,
      displayName: user.displayName,
      bio: user.bio ?? "",
      ...(user.githubHandle !== undefined ? { githubHandle: user.githubHandle } : {}),
      ...(user.gender !== undefined ? { gender: user.gender } : {}),
      ...(user.role !== undefined ? { role: user.role } : {}),
      ...(user.location !== undefined ? { location: user.location } : {}),
      ...(user.websiteUrl !== undefined ? { websiteUrl: user.websiteUrl } : {}),
      ...(user.skills !== undefined ? { skills: user.skills } : {}),
      createdAt: user.createdAt,
    };
  } catch {
    return null;
  }
}

export async function getPublicProjectsByUsername(username: string): Promise<LiveProject[]> {
  if (!/^[a-z0-9][a-z0-9_-]{2,29}$/i.test(username) || !isMongoConfigured()) return [];

  try {
    const users = await getUsersCollection();
    const owner = await users.findOne({ usernameNormalized: username.toLowerCase() });
    if (!owner) return [];

    const ownerId = owner.id || owner._id;
    const projectsCollection = await getProjectsCollection();
    const projectDocs = await projectsCollection
      .find({ ownerId, visibility: "public", status: "published" })
      .sort({ createdAt: -1 })
      .limit(30)
      .toArray();

    if (!projectDocs.length) return [];

    const ids = projectDocs.map((p) => p.id || p._id);
    const [votesCollection, commentsCollection, mediaCollection] = await Promise.all([
      getProjectVotesCollection(),
      getProjectCommentsCollection(),
      getProjectMediaCollection(),
    ]);

    const [allVotes, commentsDocs, mediaDocs] = await Promise.all([
      votesCollection.find({ projectId: { $in: ids } }).toArray(),
      commentsCollection.find({ projectId: { $in: ids } }).sort({ createdAt: -1 }).limit(100).toArray(),
      mediaCollection
        .find({ projectId: { $in: ids } }, { projection: { id: 1, _id: 1, projectId: 1, storagePath: 1, altText: 1, position: 1 } })
        .sort({ position: 1 })
        .toArray(),
    ]);

    const voteTotalsMap = new Map<string, { score: number; upvotes: number; downvotes: number }>();
    for (const v of allVotes) {
      const cur = voteTotalsMap.get(v.projectId) ?? { score: 0, upvotes: 0, downvotes: 0 };
      if (v.value === 1) cur.upvotes++;
      else if (v.value === -1) cur.downvotes++;
      cur.score = cur.upvotes - cur.downvotes;
      voteTotalsMap.set(v.projectId, cur);
    }

    const commentCountMap = new Map<string, number>();
    for (const c of commentsDocs) {
      commentCountMap.set(c.projectId, (commentCountMap.get(c.projectId) ?? 0) + 1);
    }

    const mediaMap = new Map<string, Array<{ id: string; storage_path: string; alt_text: string; position: number }>>();
    for (const m of mediaDocs) {
      const list = mediaMap.get(m.projectId) ?? [];
      list.push({ id: m.id || m._id, storage_path: m.storagePath, alt_text: m.altText, position: m.position });
      mediaMap.set(m.projectId, list);
    }

    const rows: LiveProjectRow[] = projectDocs.map((p) => {
      const projectId = p.id || p._id;
      return {
        id: projectId,
        owner_id: ownerId,
        slug: p.slug,
        name: p.name,
        tagline: p.tagline,
        description: p.description,
        repository_url: p.repositoryUrl,
        demo_url: p.demoUrl ?? null,
        status: p.status,
        created_at: p.createdAt,
        profiles: { username: owner.username, display_name: owner.displayName },
        project_tags: (p.tags || []).map((t) => ({ tag: t })),
        project_media: mediaMap.get(projectId) ?? [],
      };
    });

    return mapLiveProjectRows(rows, {
      voteTotals: Array.from(voteTotalsMap.entries()).map(([project_id, t]) => ({ project_id, ...t })),
      userVotes: [],
      commentTotals: Array.from(commentCountMap.entries()).map(([project_id, comment_count]) => ({ project_id, comment_count })),
      comments: [],
      bookmarks: [],
      follows: [],
    });
  } catch {
    return [];
  }
}
