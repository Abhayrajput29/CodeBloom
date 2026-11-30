import { NextResponse } from "next/server";
import { getAuthenticatedUser, invalidateAuthUserCache } from "@/lib/auth";
import { getUsersCollection } from "@/lib/mongodb/collections";
import { isMongoConfigured } from "@/lib/mongodb/client";
import { profileUpdateSchema } from "@/lib/validation/profiles";
import { checkRateLimit, isOriginAllowed } from "@/lib/security";
import { broadcastRealtimeEvent } from "@/lib/realtime/events";
import { invalidateFeedCaches } from "@/lib/server-cache";

function profileResponse(row: {
  id: string;
  username: string;
  displayName: string;
  bio?: string | null;
  githubHandle?: string;
  gender?: string;
  role?: string;
  location?: string;
  websiteUrl?: string;
  skills?: string[];
  createdAt: string;
  updatedAt: string;
}) {
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    bio: row.bio ?? "",
    ...(row.githubHandle !== undefined ? { githubHandle: row.githubHandle } : {}),
    ...(row.gender !== undefined ? { gender: row.gender } : {}),
    ...(row.role !== undefined ? { role: row.role } : {}),
    ...(row.location !== undefined ? { location: row.location } : {}),
    ...(row.websiteUrl !== undefined ? { websiteUrl: row.websiteUrl } : {}),
    ...(row.skills !== undefined ? { skills: row.skills } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function GET() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in to view your profile." }, { status: 401 });
  }

  if (!isMongoConfigured() || user.id === "demo-user-id") {
    return NextResponse.json(
      {
        profile: {
          id: user.id,
          username: user.username,
          displayName: user.displayName,
          bio: "Full-stack developer building open source tools and creative web experiences.",
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: new Date().toISOString(),
        },
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  }

  try {
    const users = await getUsersCollection();
    const doc = await users.findOne({
      $or: [{ id: user.id }, { _id: user.id }],
    });

    if (!doc) {
      return NextResponse.json({ error: "Your profile is not available." }, { status: 404 });
    }

    return NextResponse.json(
      { profile: profileResponse(doc) },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch {
    return NextResponse.json(
      { error: "Unable to load your profile right now." },
      { status: 503, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}

export async function PATCH(request: Request) {
  if (!isOriginAllowed(request)) {
    return NextResponse.json({ error: "This request origin is not allowed." }, { status: 403 });
  }

  let input: ReturnType<typeof profileUpdateSchema.parse>;
  try {
    input = profileUpdateSchema.parse(await request.json());
  } catch {
    return NextResponse.json({ error: "Please check the profile fields and try again." }, { status: 400 });
  }

  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in to update your profile." }, { status: 401 });
  }

  const rateCheck = checkRateLimit(`profile:${user.id}`, 20, 60_000);
  if (!rateCheck.allowed) {
    return NextResponse.json(
      { error: "Too many profile updates. Please wait a moment." },
      {
        status: 429,
        headers: { "Retry-After": String(rateCheck.retryAfterSeconds) },
      }
    );
  }

  if (!isMongoConfigured() || user.id === "demo-user-id") {
    const now = new Date().toISOString();
    return NextResponse.json(
      {
        profile: {
          id: user.id,
          username: input.username || user.username,
          displayName: input.displayName || user.displayName,
          bio: input.bio || "",
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: now,
        },
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  }

  try {

    const users = await getUsersCollection();
    const newUsernameNormalized = input.username.toLowerCase();

    // Check if taken by another user
    const conflicting = await users.findOne({
      usernameNormalized: newUsernameNormalized,
      $nor: [{ id: user.id }, { _id: user.id }],
    });

    if (conflicting) {
      return NextResponse.json({ error: "That username is already in use." }, { status: 409 });
    }

    const now = new Date().toISOString();
    const updateFields = {
      username: input.username,
      usernameNormalized: newUsernameNormalized,
      displayName: input.displayName,
      bio: input.bio || "",
      ...(input.githubHandle !== undefined ? { githubHandle: input.githubHandle } : {}),
      ...(input.gender !== undefined ? { gender: input.gender } : {}),
      ...(input.role !== undefined ? { role: input.role } : {}),
      ...(input.location !== undefined ? { location: input.location } : {}),
      ...(input.websiteUrl !== undefined ? { websiteUrl: input.websiteUrl } : {}),
      ...(input.skills !== undefined ? { skills: input.skills } : {}),
      updatedAt: now,
    };

    const result = await users.findOneAndUpdate(
      { $or: [{ id: user.id }, { _id: user.id }] },
      { $set: updateFields },
      { returnDocument: "after" }
    );

    if (!result) {
      return NextResponse.json({ error: "Your profile is not available." }, { status: 404 });
    }

    if (typeof invalidateAuthUserCache === "function") {
      invalidateAuthUserCache(user.id);
    }
    invalidateFeedCaches();

    const profile = profileResponse(result);
    const profileEvent = {
      userId: user.id,
      username: profile.username,
      displayName: profile.displayName,
      bio: profile.bio,
      ...(profile.githubHandle !== undefined ? { githubHandle: profile.githubHandle } : {}),
      ...(profile.gender !== undefined ? { gender: profile.gender } : {}),
      ...(profile.role !== undefined ? { role: profile.role } : {}),
      ...(profile.location !== undefined ? { location: profile.location } : {}),
      ...(profile.websiteUrl !== undefined ? { websiteUrl: profile.websiteUrl } : {}),
      ...(profile.skills !== undefined ? { skills: profile.skills } : {}),
    };
    broadcastRealtimeEvent(`user:${user.id}`, "profile_updated", profileEvent);
    broadcastRealtimeEvent(`profile:${profile.username}`, "profile_updated", profileEvent);
    broadcastRealtimeEvent("feed", "profile_updated", profileEvent);

    return NextResponse.json(
      { profile },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err) {
    if ((err as { code?: number })?.code === 11000) {
      return NextResponse.json({ error: "That username is already in use." }, { status: 409 });
    }
    return NextResponse.json({ error: "Profile service is unavailable." }, { status: 503 });
  }
}
