import { NextResponse, type NextRequest } from "next/server";
import {
  getBaseUrl,
  verifyOAuthState,
  exchangeGoogleCode,
  exchangeGitHubCode,
} from "@/lib/oauth";
import { safeAuthDestination, authSuccessDestination } from "@/lib/auth-destination";
import { createSessionToken } from "@/lib/auth-session";
import { getUsersCollection } from "@/lib/mongodb/collections";
import { isMongoConfigured } from "@/lib/mongodb/client";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> }
) {
  const { provider } = await params;
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get("code");
  const rawState = requestUrl.searchParams.get("state");
  const errorParam = requestUrl.searchParams.get("error");
  const errorDescription = requestUrl.searchParams.get("error_description");

  const stateData = rawState ? verifyOAuthState(rawState) : null;
  const destination = safeAuthDestination(stateData?.next);

  if (errorParam) {
    const errorTarget = new URL("/login", request.url);
    errorTarget.searchParams.set("error", errorDescription || errorParam);
    errorTarget.searchParams.set("next", destination);
    return NextResponse.redirect(errorTarget);
  }

  if (!code) {
    const errorTarget = new URL("/login", request.url);
    errorTarget.searchParams.set("error", "No authorization code was provided.");
    errorTarget.searchParams.set("next", destination);
    return NextResponse.redirect(errorTarget);
  }

  const baseUrl = getBaseUrl(request);

  try {
    let userId = "";
    let email = "";
    let username = "";
    let displayName = "";
    let avatarUrl: string | null = null;

    if (provider === "google") {
      const profile = await exchangeGoogleCode(code, baseUrl);
      email = profile.email;
      userId = `google_${profile.id}`;
      const rawUser = profile.email.split("@")[0].replace(/[^a-zA-Z0-9_-]/g, "");
      username = (rawUser || `user_${profile.id.slice(0, 8)}`).toLowerCase().slice(0, 32);
      displayName = profile.name || username;
      avatarUrl = profile.picture || null;
    } else if (provider === "github") {
      const profile = await exchangeGitHubCode(code, baseUrl);
      email = profile.email;
      userId = `github_${profile.id}`;
      username = profile.username.replace(/[^a-zA-Z0-9_-]/g, "").toLowerCase().slice(0, 32);
      displayName = profile.name || profile.username;
      avatarUrl = profile.avatarUrl || null;
    } else {
      return NextResponse.redirect(new URL("/login?error=Unsupported+provider", request.url));
    }

    // Sync or upsert into MongoDB if Atlas is connected
    if (isMongoConfigured()) {
      try {
        const users = await getUsersCollection();
        const now = new Date().toISOString();
        await users.updateOne(
          { $or: [{ id: userId }, { emailNormalized: email.toLowerCase() }] },
          {
            $set: {
              id: userId,
              email,
              emailNormalized: email.toLowerCase(),
              username,
              usernameNormalized: username.toLowerCase(),
              displayName,
              avatarUrl,
              updatedAt: now,
            },
            $setOnInsert: {
              _id: userId,
              passwordHash: "",
              createdAt: now,
            },
          },
          { upsert: true }
        );
      } catch (dbErr) {
        console.error("Failed to sync OAuth user to MongoDB:", dbErr);
      }
    }

    // Issue signed CodeBloom session cookie
    const token = await createSessionToken({
      id: userId,
      email,
      username,
    });

    const targetUrl = new URL(authSuccessDestination(destination, "login"), request.url);
    const response = NextResponse.redirect(targetUrl);

    response.cookies.set("codebloom_session", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 30 * 24 * 60 * 60,
    });

    return response;
  } catch (err) {
    console.error(`OAuth error for provider ${provider}:`, err);
    const errorTarget = new URL("/login", request.url);
    errorTarget.searchParams.set(
      "error",
      err instanceof Error ? err.message : `${provider} authentication failed.`
    );
    errorTarget.searchParams.set("next", destination);
    return NextResponse.redirect(errorTarget);
  }
}
