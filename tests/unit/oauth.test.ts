import { describe, expect, it } from "vitest";
import {
  createOAuthState,
  verifyOAuthState,
  getBaseUrl,
  getGoogleAuthUrl,
  getGitHubAuthUrl,
} from "@/lib/oauth";

describe("OAuth state security", () => {
  it("creates and verifies a signed state roundtrip", () => {
    const state = createOAuthState({ provider: "google", next: "/dashboard" });
    const verified = verifyOAuthState(state);
    expect(verified).not.toBeNull();
    expect(verified?.provider).toBe("google");
    expect(verified?.next).toBe("/dashboard");
  });

  it("rejects a tampered signature", () => {
    const state = createOAuthState({ provider: "github", next: "/explore" });
    const [b64] = state.split(".");
    const tampered = `${b64}.invalidsignature`;
    expect(verifyOAuthState(tampered)).toBeNull();
  });

  it("rejects an invalid format or empty string", () => {
    expect(verifyOAuthState("")).toBeNull();
    expect(verifyOAuthState("invalid-token-no-dots")).toBeNull();
  });
});

describe("getBaseUrl", () => {
  it("resolves base URL from request headers", () => {
    const req = new Request("http://localhost:3000/api/auth/oauth/google", {
      headers: { host: "localhost:3000" },
    });
    expect(getBaseUrl(req)).toBe("http://localhost:3000");
  });

  it("resolves forwarded host and proto in production", () => {
    const req = new Request("https://codebloom.dev/api/auth/oauth/google", {
      headers: {
        "x-forwarded-host": "codebloom-six.vercel.app",
        "x-forwarded-proto": "https",
      },
    });
    expect(getBaseUrl(req)).toBe("https://codebloom-six.vercel.app");
  });
});

describe("OAuth URL generation", () => {
  it("generates valid Google and GitHub authorization URLs with configured credentials", () => {
    process.env.GOOGLE_CLIENT_ID = "mock-google-client-id";
    process.env.GITHUB_CLIENT_ID = "mock-github-client-id";

    const state = createOAuthState({ provider: "google", next: "/dashboard" });
    const googleUrl = getGoogleAuthUrl("https://codebloom.dev", state);
    expect(googleUrl).toContain("accounts.google.com");
    expect(googleUrl).toContain("client_id=mock-google-client-id");
    expect(googleUrl).toContain("redirect_uri=https%3A%2F%2Fcodebloom.dev%2Fapi%2Fauth%2Fcallback%2Fgoogle");

    const githubUrl = getGitHubAuthUrl("https://codebloom.dev", state);
    expect(githubUrl).toContain("github.com/login/oauth/authorize");
    expect(githubUrl).toContain("client_id=mock-github-client-id");
    expect(githubUrl).toContain("redirect_uri=https%3A%2F%2Fcodebloom.dev%2Fapi%2Fauth%2Fcallback%2Fgithub");
  });
});
