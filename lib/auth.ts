import "server-only";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { getSessionFromCookies } from "@/lib/auth-session";
import { getUsersCollection } from "@/lib/mongodb/collections";
import { isMongoConfigured } from "@/lib/mongodb/client";
import { getSupabaseConfig } from "@/lib/supabase/config";

export interface AuthenticatedUser {
  id: string;
  email: string;
  username: string;
  displayName: string;
  user_metadata: {
    user_name: string;
    full_name: string;
  };
}

export const DEMO_USER: AuthenticatedUser = {
  id: "demo-user-id",
  email: "demo@codebloom.dev",
  username: "demobuilder",
  displayName: "Demo Builder",
  user_metadata: {
    user_name: "demobuilder",
    full_name: "Demo Builder",
  },
};

interface CachedAuthEntry {
  user: AuthenticatedUser;
  sessionVersion: number;
  expiresAt: number;
}

const AUTH_CACHE_MAX_SIZE = 5_000;
const authUserCache = new Map<string, CachedAuthEntry>();

function setBoundedAuthCache(userId: string, entry: CachedAuthEntry): void {
  if (authUserCache.size >= AUTH_CACHE_MAX_SIZE) {
    const oldestKey = authUserCache.keys().next().value;
    if (oldestKey) authUserCache.delete(oldestKey);
  }
  authUserCache.set(userId, entry);
}

export function invalidateAuthUserCache(userId: string): void {
  authUserCache.delete(userId);
}

export async function getAuthenticatedUser(): Promise<AuthenticatedUser | null> {
  try {
    const session = await getSessionFromCookies();
    const tokenVersion = session?.v ?? 0;
    let userId = session?.sub;
    let userEmail = session?.email;
    let userUsername = session?.username;

    // Fallback: Check Supabase SSR session if CodeBloom session cookie is not present
    if (!userId) {
      const supabaseConfig = getSupabaseConfig();
      if (supabaseConfig) {
        try {
          const cookieStore = await cookies();
          const supabase = createServerClient(supabaseConfig.url, supabaseConfig.publishableKey, {
            cookies: {
              getAll() {
                return cookieStore.getAll();
              },
              setAll() {},
            },
          });
          const { data: { user } } = await supabase.auth.getUser();
          if (user && user.email) {
            userId = user.id;
            userEmail = user.email;
            const metadata = (user.user_metadata || {}) as Record<string, unknown>;
            const rawUsername =
              (typeof metadata.user_name === "string" && metadata.user_name) ||
              (typeof metadata.preferred_username === "string" && metadata.preferred_username) ||
              user.email.split("@")[0].replace(/[^a-zA-Z0-9_-]/g, "") ||
              `user_${user.id.slice(0, 8)}`;
            userUsername = rawUsername.toLowerCase().slice(0, 32);
          }
        } catch {
          // Fall through
        }
      }
    }

    if (!userId || !userEmail || !userUsername) return null;

    if (userId === DEMO_USER.id || userEmail === DEMO_USER.email || userUsername === DEMO_USER.username) {
      return DEMO_USER;
    }

    const cached = authUserCache.get(userId);
    if (cached && cached.expiresAt > Date.now()) {
      if (session && cached.sessionVersion !== tokenVersion) {
        return null;
      }
      return cached.user;
    }

    if (!isMongoConfigured()) {
      return {
        id: userId,
        email: userEmail,
        username: userUsername,
        displayName: userUsername,
        user_metadata: {
          user_name: userUsername,
          full_name: userUsername,
        },
      };
    }

    try {
      const users = await getUsersCollection();
      const user = await users.findOne({
        $or: [{ id: userId }, { _id: userId }],
      });

      if (user) {
        const currentVersion = user.sessionVersion ?? 0;
        if (session && currentVersion !== tokenVersion) {
          return null;
        }
        const resolved: AuthenticatedUser = {
          id: user.id || user._id,
          email: user.email,
          username: user.username,
          displayName: user.displayName || user.username,
          user_metadata: {
            user_name: user.username,
            full_name: user.displayName || user.username,
          },
        };
        setBoundedAuthCache(userId, { user: resolved, sessionVersion: currentVersion, expiresAt: Date.now() + 60_000 });
        return resolved;
      }

      // Auto-sync missing authenticated user (e.g. OAuth/Supabase session created before DB was reachable)
      const now = new Date().toISOString();
      const safeUsername = userUsername.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 30) || `user_${userId.slice(0, 8)}`;
      const emailNormalized = userEmail.toLowerCase();
      await users.updateOne(
        { $or: [{ id: userId }, { emailNormalized }] },
        {
          $setOnInsert: {
            _id: userId,
            id: userId,
            email: userEmail,
            emailNormalized,
            passwordHash: "",
            username: safeUsername,
            usernameNormalized: safeUsername.toLowerCase(),
            displayName: safeUsername,
            bio: "",
            avatarUrl: null,
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true }
      );
    } catch {
      // If MongoDB query times out or fails, respect the signed session token
    }

    return {
      id: userId,
      email: userEmail,
      username: userUsername,
      displayName: userUsername,
      user_metadata: {
        user_name: userUsername,
        full_name: userUsername,
      },
    };
  } catch {
    return null;
  }
}
