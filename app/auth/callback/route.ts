import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { authCallbackRedirectUrl, safeAuthDestination } from "@/lib/auth-destination";
import { createSessionToken } from "@/lib/auth-session";
import { getSupabaseConfig } from "@/lib/supabase/config";
import { getUsersCollection } from "@/lib/mongodb/collections";
import { isMongoConfigured } from "@/lib/mongodb/client";

export async function GET(request: NextRequest) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get("code");
  const next = requestUrl.searchParams.get("next");
  const destination = safeAuthDestination(next);
  const signupConfirmation = requestUrl.searchParams.get("flow") === "signup";

  const errorParam = requestUrl.searchParams.get("error");
  const errorDescription = requestUrl.searchParams.get("error_description");

  if (errorParam) {
    const errorTarget = new URL("/login", request.url);
    errorTarget.searchParams.set("error", errorDescription || errorParam);
    if (next) errorTarget.searchParams.set("next", destination);
    return NextResponse.redirect(errorTarget);
  }

  const redirectUrl = authCallbackRedirectUrl(request.url, destination, signupConfirmation);
  const response = NextResponse.redirect(redirectUrl);

  if (code) {
    const supabaseConfig = getSupabaseConfig();
    if (supabaseConfig) {
      try {
        const supabase = createServerClient(supabaseConfig.url, supabaseConfig.publishableKey, {
          cookies: {
            getAll() {
              return request.cookies.getAll();
            },
            setAll(cookiesToSet) {
              cookiesToSet.forEach(({ name, value, options }) => {
                response.cookies.set(name, value, options);
              });
            },
          },
        });

        const { data, error } = await supabase.auth.exchangeCodeForSession(code);

        if (!error && data?.user) {
          const user = data.user;
          const email = user.email || "";
          const metadata = (user.user_metadata || {}) as Record<string, unknown>;

          const rawUsername =
            (typeof metadata.user_name === "string" && metadata.user_name) ||
            (typeof metadata.preferred_username === "string" && metadata.preferred_username) ||
            (email ? email.split("@")[0].replace(/[^a-zA-Z0-9_-]/g, "") : "") ||
            `user_${user.id.slice(0, 8)}`;
          const username = rawUsername.toLowerCase().slice(0, 32);

          const displayName =
            (typeof metadata.full_name === "string" && metadata.full_name) ||
            (typeof metadata.name === "string" && metadata.name) ||
            (typeof metadata.user_name === "string" && metadata.user_name) ||
            username;

          const avatarUrl = typeof metadata.avatar_url === "string" ? metadata.avatar_url : null;

          // Sync into MongoDB if Atlas is connected
          if (isMongoConfigured()) {
            try {
              const users = await getUsersCollection();
              const now = new Date().toISOString();
              await users.updateOne(
                { $or: [{ id: user.id }, { emailNormalized: email.toLowerCase() }] },
                {
                  $set: {
                    id: user.id,
                    email,
                    emailNormalized: email.toLowerCase(),
                    username,
                    usernameNormalized: username.toLowerCase(),
                    displayName,
                    avatarUrl,
                    updatedAt: now,
                  },
                  $setOnInsert: {
                    _id: user.id,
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

          // Mint CodeBloom HTTP-only session cookie
          const sessionToken = await createSessionToken({
            id: user.id,
            email,
            username,
          });

          response.cookies.set("codebloom_session", sessionToken, {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "lax",
            path: "/",
            maxAge: 30 * 24 * 60 * 60,
          });
        }
      } catch (exchangeErr) {
        console.error("Error exchanging OAuth code for session:", exchangeErr);
      }
    }
  }

  return response;
}
