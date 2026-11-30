import { getAuthenticatedUser } from "@/lib/auth";
import { isMongoConfigured } from "@/lib/mongodb/client";
import { getRealtimeEventsCollection } from "@/lib/mongodb/collections";
import { subscribeToRealtimeChannel, type RealtimeEventPayload } from "@/lib/realtime/events";

export const dynamic = "force-dynamic";

function parseRequestedChannels(url: URL): string[] {
  const multi = url.searchParams.get("channels");
  const single = url.searchParams.get("channel");
  const raw = (multi || single || "global")
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean)
    .slice(0, 40);
  return raw.length ? [...new Set(raw)] : ["global"];
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const requested = parseRequestedChannels(url);

  // Enforce strict authorization on private user channels
  const needsUserAuth = requested.some((c) => c.startsWith("user:"));
  const authUser = needsUserAuth ? await getAuthenticatedUser() : null;

  for (const ch of requested) {
    if (ch.startsWith("user:")) {
      if (!authUser || ch !== `user:${authUser.id}`) {
        return new Response(JSON.stringify({ error: "Forbidden realtime channel." }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
  }

  const channels = requested;
  const encoder = new TextEncoder();
  const initialSince = url.searchParams.get("since") || new Date().toISOString();

  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      let cursor = initialSince;
      const seenIds = new Set<string>();

      const pushPayload = (payload: RealtimeEventPayload) => {
        if (closed) return;
        if (seenIds.has(payload.id)) return;
        seenIds.add(payload.id);
        if (seenIds.size > 500) {
          const oldest = seenIds.values().next().value;
          if (oldest) seenIds.delete(oldest);
        }
        if (payload.timestamp > cursor) {
          cursor = payload.timestamp;
        }
        try {
          const body = JSON.stringify({
            ...payload.data,
            _channel: payload.channel,
            _eventId: payload.id,
            _ts: payload.timestamp,
          });
          const sseMessage = `id: ${payload.id}\nevent: ${payload.event}\ndata: ${body}\n\n`;
          controller.enqueue(encoder.encode(sseMessage));
        } catch {
          // Client disconnected
        }
      };

      // 1. Send initial connected confirmation
      controller.enqueue(
        encoder.encode(`event: connected\ndata: ${JSON.stringify({ channels, status: "active", ts: cursor })}\n\n`)
      );

      // 2. Subscribe to same-instance EventEmitter fast path
      const unsubscribe = subscribeToRealtimeChannel(channels, pushPayload);

      // 3. One-shot catchup for events missed before ?since=... (ongoing polling uses shared instance tailer)
      let catchupInFlight = false;
      const runCatchup = async () => {
        if (closed || catchupInFlight || !isMongoConfigured()) return;
        catchupInFlight = true;
        try {
          const col = await getRealtimeEventsCollection();
          const queryChannels = channels.includes("global") ? channels : [...channels, "global"];
          const docs = await col
            .find({ channel: { $in: queryChannels }, createdAt: { $gt: cursor } })
            .sort({ createdAt: 1 })
            .limit(50)
            .toArray();
          for (const doc of docs) {
            pushPayload({
              id: doc.id,
              channel: doc.channel,
              event: doc.event,
              data: doc.data,
              timestamp: doc.createdAt,
            });
          }
        } catch {
          // Transient catchup failure; live local/shared tailer continues
        } finally {
          catchupInFlight = false;
        }
      };

      if (url.searchParams.has("since")) {
        void runCatchup();
      }

      // 4. Heartbeat ping to keep connection alive through cloud proxies
      const keepaliveInterval = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(": keepalive\n\n"));
        } catch {
          cleanup();
        }
      }, 20_000);

      const cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(keepaliveInterval);
        unsubscribe();
        try {
          controller.close();
        } catch {
          // ignore
        }
      };

      request.signal.addEventListener("abort", cleanup);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
