import { describe, expect, it, vi, beforeEach } from "vitest";
import { resetRateLimits } from "@/lib/security";

vi.mock("next/headers", () => ({
  cookies: vi.fn().mockResolvedValue({
    set: vi.fn(),
    get: vi.fn(),
    delete: vi.fn(),
  }),
}));

vi.mock("@/lib/auth", () => ({
  getAuthenticatedUser: vi.fn().mockResolvedValue(null),
}));

vi.mock("@/lib/mongodb/client", () => ({
  isMongoConfigured: vi.fn().mockReturnValue(false),
}));

describe("security audit regression checks", () => {
  beforeEach(() => {
    resetRateLimits();
    vi.clearAllMocks();
  });

  it("blocks wildcard demo password bypass for non-demo emails", async () => {
    const { POST } = await import("@/app/api/auth/login/route");
    const req = new Request("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", origin: "http://localhost:3000" },
      body: JSON.stringify({ email: "victim@example.com", password: "demo123" }),
    });

    const res = await POST(req);
    expect(res.status).toBe(503);
  });

  it("blocks demo email login with wrong password", async () => {
    const { POST } = await import("@/app/api/auth/login/route");
    const req = new Request("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", origin: "http://localhost:3000" },
      body: JSON.stringify({ email: "demo@codebloom.dev", password: "wrong-password" }),
    });

    const res = await POST(req);
    expect(res.status).toBe(503);
  });

  it("allows explicit demo@codebloom.dev with demo123", async () => {
    const { POST } = await import("@/app/api/auth/login/route");
    const req = new Request("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", origin: "http://localhost:3000" },
      body: JSON.stringify({ email: "demo@codebloom.dev", password: "demo123" }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { user?: { id: string } };
    expect(body.user?.id).toBe("demo-user-id");
  });

  it("blocks static demo credentials in production unless ALLOW_DEMO_LOGIN=true", async () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      const { POST } = await import("@/app/api/auth/login/route");
      const req = new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", origin: "http://localhost:3000" },
        body: JSON.stringify({ email: "demo@codebloom.dev", password: "demo123" }),
      });

      const res = await POST(req);
      expect(res.status).toBe(503);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("requires authentication on PATCH /api/notifications and returns empty when unauthenticated", async () => {
    const { GET, PATCH } = await import("@/app/api/notifications/route");
    const getRes = await GET();
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as { notifications: unknown[]; unreadCount: number };
    expect(getBody.notifications).toEqual([]);
    expect(getBody.unreadCount).toBe(0);

    const patchReq = new Request("http://localhost:3000/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", origin: "http://localhost:3000" },
      body: JSON.stringify({ all: true }),
    });
    const patchRes = await PATCH(patchReq);
    expect(patchRes.status).toBe(401);
  });

  it("requires authentication on POST /api/messages and returns empty when unauthenticated", async () => {
    const { GET, POST } = await import("@/app/api/messages/route");
    const getRes = await GET(new Request("http://localhost:3000/api/messages"));
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as { conversations: unknown[] };
    expect(getBody.conversations).toEqual([]);

    const postReq = new Request("http://localhost:3000/api/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", origin: "http://localhost:3000" },
      body: JSON.stringify({ recipient: "amira", text: "hello" }),
    });
    const postRes = await POST(postReq);
    expect(postRes.status).toBe(401);
  });

  it("checks authentication before schema validation on POST /api/projects", async () => {
    const { POST } = await import("@/app/api/projects/route");
    const req = new Request("http://localhost:3000/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json", origin: "http://localhost:3000" },
      body: JSON.stringify({ title: "IncompleteUnauthPayload" }),
    });

    const res = await POST(req);
    expect(res.status).toBe(401);
  });
});
