import { isMongoConfigured } from "@/lib/mongodb/client";

export interface RealtimeEventPayload {
  id: string;
  channel: string;
  event: string;
  data: Record<string, unknown>;
  timestamp: string;
}

type ChannelListener = (payload: RealtimeEventPayload) => void;

interface RealtimeGlobalState {
  channelListeners: Map<string, Set<ChannelListener>>;
  seenRemoteIds: Set<string>;
  sharedCursor: string;
  pollTimer: ReturnType<typeof setInterval> | null;
  pollInFlight: boolean;
  totalSubscriptions: number;
}

declare global {
  var _cbRealtimeState: RealtimeGlobalState | undefined;
}

function getState(): RealtimeGlobalState {
  if (!global._cbRealtimeState) {
    global._cbRealtimeState = {
      channelListeners: new Map(),
      seenRemoteIds: new Set(),
      sharedCursor: new Date().toISOString(),
      pollTimer: null,
      pollInFlight: false,
      totalSubscriptions: 0,
    };
  }
  return global._cbRealtimeState;
}

function dispatchToLocalSubscribers(payload: RealtimeEventPayload): void {
  const state = getState();
  const targets = new Set<ChannelListener>();

  const direct = state.channelListeners.get(payload.channel);
  if (direct) {
    for (const fn of direct) targets.add(fn);
  }
  if (payload.channel === "global") {
    for (const set of state.channelListeners.values()) {
      for (const fn of set) targets.add(fn);
    }
  } else {
    const globalSet = state.channelListeners.get("global");
    if (globalSet) {
      for (const fn of globalSet) targets.add(fn);
    }
  }

  for (const fn of targets) {
    try {
      fn(payload);
    } catch {
      // Isolate listener errors
    }
  }
}

async function pollSharedMongoEvents(): Promise<void> {
  const state = getState();
  if (state.pollInFlight || state.totalSubscriptions === 0 || !isMongoConfigured()) return;
  state.pollInFlight = true;
  try {
    const cols = await import("@/lib/mongodb/collections");
    if (typeof cols.getRealtimeEventsCollection !== "function") return;
    const col = await cols.getRealtimeEventsCollection();
    const docs = await col
      .find({ createdAt: { $gt: state.sharedCursor } })
      .sort({ createdAt: 1 })
      .limit(100)
      .toArray();
    for (const doc of docs) {
      if (doc.createdAt > state.sharedCursor) {
        state.sharedCursor = doc.createdAt;
      }
      if (state.seenRemoteIds.has(doc.id)) continue;
      state.seenRemoteIds.add(doc.id);
      if (state.seenRemoteIds.size > 1000) {
        const oldest = state.seenRemoteIds.values().next().value;
        if (oldest) state.seenRemoteIds.delete(oldest);
      }
      dispatchToLocalSubscribers({
        id: doc.id,
        channel: doc.channel,
        event: doc.event,
        data: doc.data,
        timestamp: doc.createdAt,
      });
    }
  } catch {
    // Transient poll failure; retried on next tick
  } finally {
    state.pollInFlight = false;
  }
}

function ensureSharedPoller(): void {
  const state = getState();
  if (process.env.VITEST || state.pollTimer || !isMongoConfigured()) return;
  state.pollTimer = setInterval(() => {
    void pollSharedMongoEvents();
  }, 2500);
  if (typeof state.pollTimer.unref === "function") {
    state.pollTimer.unref();
  }
}

function stopSharedPollerIfIdle(): void {
  const state = getState();
  if (state.totalSubscriptions <= 0 && state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

/**
 * Subscribe a client SSE connection to one or more channels (e.g. ["feed", "project:123", "user:456"])
 * using O(1) channel-indexed fanout and a single shared cross-instance MongoDB tailer.
 */
export function subscribeToRealtimeChannel(
  channel: string | string[],
  onEvent: (payload: RealtimeEventPayload) => void
): () => void {
  const channels = [...new Set(Array.isArray(channel) ? channel : [channel])];
  const state = getState();

  for (const ch of channels) {
    let set = state.channelListeners.get(ch);
    if (!set) {
      set = new Set();
      state.channelListeners.set(ch, set);
    }
    set.add(onEvent);
  }
  state.totalSubscriptions += 1;
  ensureSharedPoller();

  let unsubscribed = false;
  return () => {
    if (unsubscribed) return;
    unsubscribed = true;
    for (const ch of channels) {
      const set = state.channelListeners.get(ch);
      if (!set) continue;
      set.delete(onEvent);
      if (set.size === 0) {
        state.channelListeners.delete(ch);
      }
    }
    state.totalSubscriptions = Math.max(0, state.totalSubscriptions - 1);
    stopSharedPollerIfIdle();
  };
}

/**
 * Broadcast an event to local O(k) SSE listeners and persist to MongoDB TTL event log
 * so other serverless instances and devices synchronize automatically.
 */
export function broadcastRealtimeEvent(
  channel: string,
  event: string,
  data: Record<string, unknown>
): void {
  const id = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  const timestamp = new Date().toISOString();
  const payload: RealtimeEventPayload = {
    id,
    channel,
    event,
    data,
    timestamp,
  };

  const state = getState();
  state.seenRemoteIds.add(id);
  if (state.seenRemoteIds.size > 1000) {
    const oldest = state.seenRemoteIds.values().next().value;
    if (oldest) state.seenRemoteIds.delete(oldest);
  }

  dispatchToLocalSubscribers(payload);

  if (isMongoConfigured()) {
    const expiresAt = new Date(Date.now() + 5 * 60_000);
    void import("@/lib/mongodb/collections")
      .then((cols) => (typeof cols.getRealtimeEventsCollection === "function" ? cols.getRealtimeEventsCollection() : null))
      .then((col) =>
        col?.insertOne({
          _id: id,
          id,
          channel,
          event,
          data,
          createdAt: timestamp,
          expiresAt,
        })
      )
      .catch(() => {});
  }
}
