"use client";

import { useEffect, useRef } from "react";

export interface RealtimeMessage<T = unknown> {
  type: string;
  data: T;
}

type Listener = (event: string, data: Record<string, unknown>) => void;

const EVENT_TYPES = [
  "vote",
  "comment",
  "update",
  "message",
  "conversation_created",
  "conversation_updated",
  "notification",
  "project_published",
  "profile_updated",
  "follow",
] as const;

class RealtimeHub {
  private listeners = new Map<string, Set<Listener>>();
  private eventSource: EventSource | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private syncTimer: ReturnType<typeof setTimeout> | null = null;
  private activeKey = "";
  private lastEventTs = "";
  private retryDelayMs = 1000;
  private seenIds = new Set<string>();

  subscribe(channel: string, listener: Listener): () => void {
    let set = this.listeners.get(channel);
    if (!set) {
      set = new Set();
      this.listeners.set(channel, set);
    }
    set.add(listener);
    this.scheduleSync();

    return () => {
      const current = this.listeners.get(channel);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.listeners.delete(channel);
      }
      this.scheduleSync();
    };
  }

  private scheduleSync() {
    if (typeof window === "undefined") return;
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => {
      this.syncTimer = null;
      this.syncConnection();
    }, 40);
  }

  private getChannelsKey(): string {
    return [...this.listeners.keys()].sort().join(",");
  }

  private syncConnection() {
    const nextKey = this.getChannelsKey();
    if (!nextKey) {
      this.close();
      this.activeKey = "";
      return;
    }
    if (nextKey === this.activeKey && this.eventSource) {
      return;
    }
    this.activeKey = nextKey;
    this.open(nextKey);
  }

  private close() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
  }

  private dispatch(eventType: string, rawData: string) {
    try {
      const parsed = JSON.parse(rawData) as Record<string, unknown>;
      const eventId = typeof parsed._eventId === "string" ? parsed._eventId : "";
      if (eventId) {
        if (this.seenIds.has(eventId)) return;
        this.seenIds.add(eventId);
        if (this.seenIds.size > 500) {
          const oldest = this.seenIds.values().next().value;
          if (oldest) this.seenIds.delete(oldest);
        }
      }
      if (typeof parsed._ts === "string" && parsed._ts > this.lastEventTs) {
        this.lastEventTs = parsed._ts;
      }

      const targetChannel = typeof parsed._channel === "string" ? parsed._channel : "";
      if (targetChannel) {
        const channelListeners = this.listeners.get(targetChannel);
        channelListeners?.forEach((fn) => fn(eventType, parsed));
      }
      if (targetChannel === "global") {
        this.listeners.forEach((set) => set.forEach((fn) => fn(eventType, parsed)));
      }
    } catch {
      // Ignore malformed SSE payload
    }
  }

  private open(channelsKey: string) {
    this.close();
    if (typeof window === "undefined" || typeof EventSource === "undefined") return;

    const params = new URLSearchParams({ channels: channelsKey });
    if (this.lastEventTs) {
      params.set("since", this.lastEventTs);
    }

    try {
      const es = new EventSource(`/api/realtime?${params.toString()}`);
      this.eventSource = es;

      es.addEventListener("connected", () => {
        this.retryDelayMs = 1000;
      });

      for (const evt of EVENT_TYPES) {
        es.addEventListener(evt, (e: MessageEvent) => {
          this.dispatch(evt, e.data);
        });
      }

      es.onerror = () => {
        if (this.eventSource === es) {
          es.close();
          this.eventSource = null;
        }
        if (this.reconnectTimer || !this.activeKey) return;
        const delay = this.retryDelayMs;
        this.retryDelayMs = Math.min(this.retryDelayMs * 2, 10_000);
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          if (this.activeKey) {
            this.open(this.activeKey);
          }
        }, delay);
      };
    } catch {
      // EventSource unsupported
    }
  }
}

const sharedHub = new RealtimeHub();

export function useRealtime<T = Record<string, unknown>>(
  channel: string | null | undefined,
  onEvent: (event: string, data: T) => void
) {
  const handlerRef = useRef(onEvent);

  useEffect(() => {
    handlerRef.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    if (!channel || typeof window === "undefined") return;
    return sharedHub.subscribe(channel, (event, data) => {
      handlerRef.current(event, data as T);
    });
  }, [channel]);
}
