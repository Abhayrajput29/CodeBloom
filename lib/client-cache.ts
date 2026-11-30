const inflightRequests = new Map<string, Promise<unknown>>();
const responseCache = new Map<string, { data: unknown; expiresAt: number }>();

/**
 * Deduplicates simultaneous client-side GET fetches for the same URL across
 * AppShell and page views (e.g. /api/communities, /api/notifications, /api/messages)
 * and reuses results within a short TTL window.
 */
export async function fetchJsonDeduplicated<T>(url: string, ttlMs = 3_000): Promise<T | null> {
  const now = Date.now();
  const cached = responseCache.get(url);
  if (cached && cached.expiresAt > now) {
    return cached.data as T;
  }

  const pending = inflightRequests.get(url);
  if (pending) {
    return (await pending) as T | null;
  }

  const req = fetch(url, { cache: "no-store" })
    .then(async (res) => {
      if (!res.ok) return null;
      const data = (await res.json()) as T;
      responseCache.set(url, { data, expiresAt: Date.now() + ttlMs });
      return data;
    })
    .catch(() => null)
    .finally(() => {
      inflightRequests.delete(url);
    });

  inflightRequests.set(url, req);
  return (await req) as T | null;
}

export function invalidateClientFetchCache(urlPrefix?: string): void {
  if (!urlPrefix) {
    responseCache.clear();
    return;
  }
  for (const key of responseCache.keys()) {
    if (key.startsWith(urlPrefix)) {
      responseCache.delete(key);
    }
  }
}
