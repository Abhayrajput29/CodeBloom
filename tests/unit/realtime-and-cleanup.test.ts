import { beforeEach, describe, expect, it, vi } from "vitest";

const { getAuthenticatedUser, isMongoConfigured } = vi.hoisted(() => ({
  getAuthenticatedUser: vi.fn(),
  isMongoConfigured: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getAuthenticatedUser }));
vi.mock("@/lib/mongodb/client", () => ({ isMongoConfigured }));

import { GET as getRealtimeRoute } from "@/app/api/realtime/route";
import { subscribeToRealtimeChannel, broadcastRealtimeEvent } from "@/lib/realtime/events";

describe("Realtime security & multi-channel sync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isMongoConfigured.mockReturnValue(false);
    getAuthenticatedUser.mockResolvedValue(null);
  });

  it("blocks unauthorized subscriptions to private user channels with 403", async () => {
    const unauthReq = new Request("http://localhost:3000/api/realtime?channels=feed,user:victim-123");
    const unauthRes = await getRealtimeRoute(unauthReq);
    expect(unauthRes.status).toBe(403);

    getAuthenticatedUser.mockResolvedValue({
      id: "attacker-456",
      email: "a@example.test",
      username: "attacker",
      displayName: "Attacker",
      user_metadata: { user_name: "attacker", full_name: "Attacker" },
    });
    const crossUserReq = new Request("http://localhost:3000/api/realtime?channels=user:victim-123");
    const crossUserRes = await getRealtimeRoute(crossUserReq);
    expect(crossUserRes.status).toBe(403);
  });

  it("allows authenticated users to subscribe to their own private user channel alongside feed", async () => {
    getAuthenticatedUser.mockResolvedValue({
      id: "user-abc",
      email: "u@example.test",
      username: "userabc",
      displayName: "User Abc",
      user_metadata: { user_name: "userabc", full_name: "User Abc" },
    });

    const req = new Request("http://localhost:3000/api/realtime?channels=feed,user:user-abc");
    const res = await getRealtimeRoute(req);
    expect(res.status).toBe(200);

    const reader = res.body?.getReader();
    const { value } = await reader!.read();
    const text = new TextDecoder().decode(value);
    expect(text).toContain("event: connected");
    expect(text).toContain("user:user-abc");
    await reader!.cancel();
  });

  it("supports multi-channel subscription and emits unique event ids", () => {
    const received: Array<{ id: string; channel: string; event: string }> = [];
    const unsub = subscribeToRealtimeChannel(["feed", "project:p1"], (payload) => {
      received.push({ id: payload.id, channel: payload.channel, event: payload.event });
    });

    broadcastRealtimeEvent("project:p1", "vote", { projectId: "p1", score: 5 });
    broadcastRealtimeEvent("feed", "project_published", { projectId: "p2" });
    broadcastRealtimeEvent("project:other", "vote", { projectId: "other", score: 1 });

    expect(received).toHaveLength(2);
    expect(received[0].id).not.toBe(received[1].id);
    expect(received.map((r) => r.channel)).toEqual(["project:p1", "feed"]);
    unsub();
  });
});
