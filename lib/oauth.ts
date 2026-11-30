import "server-only";
import crypto from "node:crypto";

function getSecretKey(): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret === "your-random-32-byte-base64-secret") {
    return "codebloom-fallback-secret-2026-key-32chars";
  }
  return secret;
}

export function getBaseUrl(request: Request): string {
  if (process.env.NEXT_PUBLIC_SITE_URL) {
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL.trim();
    if (siteUrl) return siteUrl.replace(/\/$/, "");
  }
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
  const proto = request.headers.get("x-forwarded-proto") || (host?.includes("localhost") ? "http" : "https");
  if (host) {
    return `${proto}://${host}`;
  }
  return "http://localhost:3000";
}

export function createOAuthState(payload: { provider: string; next: string }): string {
  const data = JSON.stringify({
    ...payload,
    nonce: crypto.randomBytes(16).toString("hex"),
    exp: Date.now() + 15 * 60 * 1000, // 15 minutes
  });
  const b64 = Buffer.from(data, "utf8").toString("base64url");
  const signature = crypto
    .createHmac("sha256", getSecretKey())
    .update(b64)
    .digest("base64url");
  return `${b64}.${signature}`;
}

export function verifyOAuthState(token: string): { provider: string; next: string } | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [b64, signature] = parts;
  if (!b64 || !signature) return null;

  try {
    const expected = crypto
      .createHmac("sha256", getSecretKey())
      .update(b64)
      .digest("base64url");
    const expBuf = Buffer.from(expected, "utf8");
    const actBuf = Buffer.from(signature, "utf8");
    if (expBuf.length !== actBuf.length || !crypto.timingSafeEqual(expBuf, actBuf)) {
      return null;
    }

    const parsed = JSON.parse(Buffer.from(b64, "base64url").toString("utf8")) as {
      provider: string;
      next: string;
      exp: number;
    };
    if (parsed.exp && parsed.exp < Date.now()) return null;
    return { provider: parsed.provider, next: parsed.next };
  } catch {
    return null;
  }
}

// ---------------- Google OAuth ----------------

export function isGoogleConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

export function getGoogleAuthUrl(baseUrl: string, state: string): string {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) throw new Error("GOOGLE_CLIENT_ID is not configured.");

  const redirectUri = `${baseUrl}/api/auth/callback/google`;
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    access_type: "online",
    prompt: "select_account",
  });

  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function exchangeGoogleCode(
  code: string,
  baseUrl: string
): Promise<{
  id: string;
  email: string;
  name: string;
  picture?: string;
}> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("Google OAuth credentials are not configured.");
  }

  const redirectUri = `${baseUrl}/api/auth/callback/google`;
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });

  if (!tokenRes.ok) {
    const errorText = await tokenRes.text();
    throw new Error(`Google token exchange failed: ${errorText}`);
  }

  const tokenData = (await tokenRes.json()) as { access_token?: string; id_token?: string };
  if (!tokenData.access_token) {
    throw new Error("No access token returned from Google.");
  }

  const userRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });

  if (!userRes.ok) {
    throw new Error("Failed to fetch Google user profile.");
  }

  const userData = (await userRes.json()) as {
    sub: string;
    email: string;
    name?: string;
    picture?: string;
  };

  return {
    id: userData.sub,
    email: userData.email,
    name: userData.name || userData.email.split("@")[0],
    picture: userData.picture,
  };
}

// ---------------- GitHub OAuth ----------------

export function isGitHubConfigured(): boolean {
  return Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET);
}

export function getGitHubAuthUrl(baseUrl: string, state: string): string {
  const clientId = process.env.GITHUB_CLIENT_ID;
  if (!clientId) throw new Error("GITHUB_CLIENT_ID is not configured.");

  const redirectUri = `${baseUrl}/api/auth/callback/github`;
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "read:user user:email",
    state,
  });

  return `https://github.com/login/oauth/authorize?${params.toString()}`;
}

export async function exchangeGitHubCode(
  code: string,
  baseUrl: string
): Promise<{
  id: string;
  email: string;
  username: string;
  name: string;
  avatarUrl?: string;
}> {
  const clientId = process.env.GITHUB_CLIENT_ID;
  const clientSecret = process.env.GITHUB_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("GitHub OAuth credentials are not configured.");
  }

  const redirectUri = `${baseUrl}/api/auth/callback/github`;
  const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
    }),
  });

  if (!tokenRes.ok) {
    const errorText = await tokenRes.text();
    throw new Error(`GitHub token exchange failed: ${errorText}`);
  }

  const tokenData = (await tokenRes.json()) as { access_token?: string; error?: string; error_description?: string };
  if (!tokenData.access_token) {
    throw new Error(tokenData.error_description || tokenData.error || "No access token returned from GitHub.");
  }

  const userRes = await fetch("https://api.github.com/user", {
    headers: {
      Authorization: `Bearer ${tokenData.access_token}`,
      "User-Agent": "CodeBloom-App",
    },
  });

  if (!userRes.ok) {
    throw new Error("Failed to fetch GitHub user profile.");
  }

  const userData = (await userRes.json()) as {
    id: number;
    login: string;
    name?: string;
    email?: string | null;
    avatar_url?: string;
  };

  let email = userData.email;

  // If email is private on GitHub, fetch user email list
  if (!email) {
    try {
      const emailsRes = await fetch("https://api.github.com/user/emails", {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          "User-Agent": "CodeBloom-App",
        },
      });
      if (emailsRes.ok) {
        const emails = (await emailsRes.json()) as Array<{
          email: string;
          primary: boolean;
          verified: boolean;
        }>;
        const primary = emails.find((e) => e.primary && e.verified) || emails.find((e) => e.verified) || emails[0];
        if (primary) email = primary.email;
      }
    } catch {
      // Ignore error and fall back
    }
  }

  if (!email) {
    email = `${userData.login.toLowerCase()}@users.noreply.github.com`;
  }

  return {
    id: String(userData.id),
    email,
    username: userData.login,
    name: userData.name || userData.login,
    avatarUrl: userData.avatar_url,
  };
}
