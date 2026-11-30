import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabaseConfig } from "@/lib/supabase/config";

export async function proxy(request: NextRequest) {
  // Allow CodeBloom authenticated sessions through directly
  const codebloomSession = request.cookies.get("codebloom_session")?.value;
  if (codebloomSession) {
    return NextResponse.next({ request });
  }

  // Skip Supabase SSR call when no Supabase cookie is present
  const hasSupabaseCookie = request.cookies.getAll().some((c) => c.name.startsWith("sb-"));
  if (!hasSupabaseCookie) {
    return NextResponse.next({ request });
  }

  const supabaseConfig = getSupabaseConfig();
  if (!supabaseConfig) return NextResponse.next({ request });
  if (request.nextUrl.pathname.startsWith("/api/")) return NextResponse.next({ request });

  let response = NextResponse.next({ request });
  try {
    const supabase = createServerClient(supabaseConfig.url, supabaseConfig.publishableKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    });

    // Refresh expired Supabase access tokens if present
    await supabase.auth.getUser();
  } catch {
    // Non-blocking for unauthenticated or self-hosted preview visitors
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml)$).*)"],
};
