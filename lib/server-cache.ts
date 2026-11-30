const DEFAULT_TTL_FEED_MS = 2_000;
const DEFAULT_TTL_COMMUNITIES_MS = 15_000;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

declare global {
  var _cbServerCache: Map<string, CacheEntry<unknown>> | undefined;
}

function getStore(): Map<string, CacheEntry<unknown>> {
  if (!global._cbServerCache) {
    global._cbServerCache = new Map();
  }
  return global._cbServerCache;
}

function isTestRuntime(): boolean {
  return Boolean(process.env.VITEST);
}

export function getCachedValue<T>(key: string): T | undefined {
  if (isTestRuntime()) return undefined;
  const store = getStore();
  const entry = store.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    store.delete(key);
    return undefined;
  }
  return entry.value as T;
}

export function setCachedValue<T>(key: string, value: T, ttlMs: number): void {
  if (isTestRuntime()) return;
  const store = getStore();
  if (store.size > 500) {
    const oldest = store.keys().next().value;
    if (oldest) store.delete(oldest);
  }
  store.set(key, { value, expiresAt: Date.now() + ttlMs });
}

export function invalidateCachePrefix(prefix: string): void {
  const store = getStore();
  for (const key of store.keys()) {
    if (key.startsWith(prefix)) {
      store.delete(key);
    }
  }
}

export function invalidateFeedCaches(): void {
  invalidateCachePrefix("feed:");
  invalidateCachePrefix("project:");
  invalidateCachePrefix("public-projects:");
}

/**
 * Patches cached vote scores in-place for a single projectId without invalidating
 * other projects' snapshots under high-concurrency voting.
 */
export function patchCachedProjectScore(projectId: string, newScore: number, upvotes?: number, downvotes?: number): void {
  if (isTestRuntime()) return;
  const now = Date.now();
  const store = getStore();

  for (const [key, entry] of store.entries()) {
    if (entry.expiresAt <= now) continue;

    if (key.startsWith("feed:base:")) {
      const base = entry.value as {
        voteTotals?: Array<{ project_id: string; score: number; upvotes: number; downvotes: number }>;
      };
      const row = base.voteTotals?.find((v) => v.project_id === projectId);
      if (row) {
        row.score = newScore;
        if (upvotes !== undefined) row.upvotes = upvotes;
        if (downvotes !== undefined) row.downvotes = downvotes;
      }
    } else if (key.startsWith("public-projects:")) {
      const list = entry.value as Array<{ id: string; score: number; votes: number }>;
      const proj = list.find((p) => p.id === projectId);
      if (proj) {
        proj.score = newScore;
        proj.votes = newScore;
      }
    } else if (key.startsWith("project:detail:")) {
      const detail = entry.value as {
        projectId: string;
        voteTotals?: { project_id: string; score: number; upvotes: number; downvotes: number };
      };
      if (detail.projectId === projectId && detail.voteTotals) {
        detail.voteTotals.score = newScore;
        if (upvotes !== undefined) detail.voteTotals.upvotes = upvotes;
        if (downvotes !== undefined) detail.voteTotals.downvotes = downvotes;
      }
    }
  }
}

/**
 * Appends a newly submitted comment to cached snapshots for that projectId in-place.
 */
export function patchCachedProjectComment(
  projectId: string,
  comment: { id: string; body: string; created_at: string; profiles: { username: string; display_name: string } },
  authorId: string
): void {
  if (isTestRuntime()) return;
  const now = Date.now();
  const store = getStore();

  for (const [key, entry] of store.entries()) {
    if (entry.expiresAt <= now) continue;

    if (key.startsWith("feed:base:")) {
      const base = entry.value as {
        ids?: string[];
        commentTotals?: Array<{ project_id: string; comment_count: number }>;
        comments?: Array<{ id: string; project_id: string; body: string; created_at: string; author_id: string; profiles: { username: string; display_name: string } }>;
      };
      if (!base.ids?.includes(projectId)) continue;
      const tot = base.commentTotals?.find((c) => c.project_id === projectId);
      if (tot) tot.comment_count += 1;
      base.comments?.unshift({ ...comment, project_id: projectId, author_id: authorId });
    } else if (key.startsWith("public-projects:")) {
      const list = entry.value as Array<{ id: string; comments: number; commentsCount: number; recentComments: Array<unknown> }>;
      const proj = list.find((p) => p.id === projectId);
      if (proj) {
        proj.comments += 1;
        proj.commentsCount += 1;
        proj.recentComments = [
          {
            id: comment.id,
            body: comment.body,
            createdAt: comment.created_at,
            authorName: comment.profiles.display_name,
            authorUsername: comment.profiles.username,
          },
          ...proj.recentComments,
        ].slice(0, 3);
      }
    } else if (key.startsWith("project:detail:")) {
      const detail = entry.value as {
        projectId: string;
        commentCount?: number;
        comments?: Array<{ id: string; project_id: string; body: string; created_at: string; author_id: string; profiles: { username: string; display_name: string } }>;
      };
      if (detail.projectId === projectId) {
        if (typeof detail.commentCount === "number") detail.commentCount += 1;
        detail.comments = [{ ...comment, project_id: projectId, author_id: authorId }, ...(detail.comments ?? [])].slice(0, 3);
      }
    }
  }
}

export function invalidateCommunityCaches(): void {
  invalidateCachePrefix("communities:");
}

export { DEFAULT_TTL_FEED_MS, DEFAULT_TTL_COMMUNITIES_MS };
