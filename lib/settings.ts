import bcrypt from "bcryptjs";
import { isMongoConfigured } from "@/lib/mongodb/client";
import { getUserPreferencesCollection, getUsersCollection } from "@/lib/mongodb/collections";
import { getClientIp } from "@/lib/security";
import { invalidateAuthUserCache } from "@/lib/auth";

export interface UserPreferences {
  emailOnVotes: boolean;
  emailOnComments: boolean;
  emailOnAnnouncements: boolean;
  theme: "dark" | "light" | "system";
}

export interface ActiveSession {
  id: string;
  device: string;
  browser: string;
  ip: string;
  current: boolean;
  lastActive: string;
}

const memoryPreferences = new Map<string, UserPreferences>();

const defaultPreferences: UserPreferences = {
  emailOnVotes: true,
  emailOnComments: true,
  emailOnAnnouncements: false,
  theme: "system",
};

export async function getUserPreferences(userId: string): Promise<UserPreferences> {
  if (isMongoConfigured()) {
    try {
      const collection = await getUserPreferencesCollection();
      const doc = await collection.findOne({ userId });
      if (doc) {
        return {
          emailOnVotes: doc.emailOnVotes ?? true,
          emailOnComments: doc.emailOnComments ?? true,
          emailOnAnnouncements: doc.emailOnAnnouncements ?? false,
          theme: doc.theme ?? "system",
        };
      }
    } catch {
      // Fall through to memory
    }
  }

  return memoryPreferences.get(userId) || { ...defaultPreferences };
}

export async function updateUserPreferences(
  userId: string,
  update: Partial<UserPreferences>
): Promise<UserPreferences> {
  const current = await getUserPreferences(userId);
  const updated: UserPreferences = {
    ...current,
    ...update,
  };

  if (isMongoConfigured()) {
    try {
      const collection = await getUserPreferencesCollection();
      await collection.updateOne(
        { userId },
        {
          $set: {
            ...updated,
            userId,
            updatedAt: new Date().toISOString(),
          },
          $setOnInsert: { _id: userId },
        },
        { upsert: true }
      );
      return updated;
    } catch {
      // Fall through to memory
    }
  }

  memoryPreferences.set(userId, updated);
  return updated;
}

export async function changeUserPassword(
  userId: string,
  currentPassword: string,
  newPassword: string
): Promise<{ success: boolean; error?: string }> {
  if (newPassword.length < 8) {
    return { success: false, error: "New password must be at least 8 characters long." };
  }
  if (newPassword.length > 128) {
    return { success: false, error: "New password exceeds maximum length limit." };
  }

  if (userId === "demo-user-id") {
    // For demo account, allow simulated password change smoothly
    return { success: true };
  }

  if (isMongoConfigured()) {
    try {
      const users = await getUsersCollection();
      const user = await users.findOne({ id: userId });
      if (!user) {
        return { success: false, error: "Account not found." };
      }

      const matches = await bcrypt.compare(currentPassword, user.passwordHash);
      if (!matches) {
        return { success: false, error: "Current password does not match our records." };
      }

      const newHash = await bcrypt.hash(newPassword, 10);
      await users.updateOne(
        { $or: [{ id: userId }, { _id: userId }] },
        {
          $set: {
            passwordHash: newHash,
            updatedAt: new Date().toISOString(),
          },
          $inc: { sessionVersion: 1 },
        }
      );
      if (typeof invalidateAuthUserCache === "function") {
        invalidateAuthUserCache(userId);
      }

      return { success: true };
    } catch {
      return { success: false, error: "Unable to update password at this time." };
    }
  }

  return { success: true };
}

export async function revokeOtherUserSessions(userId: string): Promise<number> {
  if (!isMongoConfigured() || userId === "demo-user-id") return 0;
  try {
    const users = await getUsersCollection();
    const updated = await users.findOneAndUpdate(
      { $or: [{ id: userId }, { _id: userId }] },
      { $inc: { sessionVersion: 1 }, $set: { updatedAt: new Date().toISOString() } },
      { returnDocument: "after" }
    );
    if (typeof invalidateAuthUserCache === "function") {
      invalidateAuthUserCache(userId);
    }
    return updated?.sessionVersion ?? 1;
  } catch {
    return 0;
  }
}

export function getUserSessions(request?: Request): ActiveSession[] {
  let userAgent = "Browser session";
  let ip = "127.0.0.1";

  if (request) {
    userAgent = request.headers.get("user-agent") || userAgent;
    ip = getClientIp(request);
  }

  const osName = /Mac/i.test(userAgent)
    ? "macOS"
    : /Windows/i.test(userAgent)
    ? "Windows"
    : /iPhone|iPad|iOS/i.test(userAgent)
    ? "iOS"
    : /Android/i.test(userAgent)
    ? "Android"
    : /Linux/i.test(userAgent)
    ? "Linux"
    : "Web Client";

  const browserName = userAgent.includes("Chrome")
    ? "Chrome"
    : userAgent.includes("Firefox")
    ? "Firefox"
    : userAgent.includes("Safari")
    ? "Safari"
    : "HTTP Client";

  return [
    {
      id: "sess-current",
      device: `${osName} · Current Device`,
      browser: `${browserName} (Current session)`,
      ip,
      current: true,
      lastActive: "Active right now",
    },
  ];
}

