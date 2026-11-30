import { NextResponse, type NextRequest } from "next/server";
import {
  getBaseUrl,
  createOAuthState,
  isGoogleConfigured,
  getGoogleAuthUrl,
  isGitHubConfigured,
  getGitHubAuthUrl,
} from "@/lib/oauth";
import { safeAuthDestination } from "@/lib/auth-destination";
import { getSupabaseConfig } from "@/lib/supabase/config";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> }
) {
  const { provider } = await params;
  const next = safeAuthDestination(request.nextUrl.searchParams.get("next"));
  const baseUrl = getBaseUrl(request);
  const state = createOAuthState({ provider, next });

  if (provider === "google") {
    if (isGoogleConfigured()) {
      const authUrl = getGoogleAuthUrl(baseUrl, state);
      return NextResponse.redirect(authUrl);
    }

    const supabaseConfig = getSupabaseConfig();
    if (supabaseConfig) {
      const redirectUrl = `${baseUrl}/auth/callback?next=${encodeURIComponent(next)}`;
      const supabaseAuthUrl = `${supabaseConfig.url}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(redirectUrl)}`;
      return NextResponse.redirect(supabaseAuthUrl);
    }

    return NextResponse.redirect(
      new URL(
        `/login?error=${encodeURIComponent("Google OAuth is not configured yet. Please add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.")}&next=${encodeURIComponent(next)}`,
        request.url
      )
    );
  }

  if (provider === "github") {
    if (isGitHubConfigured()) {
      const authUrl = getGitHubAuthUrl(baseUrl, state);
      return NextResponse.redirect(authUrl);
    }

    const supabaseConfig = getSupabaseConfig();
    if (supabaseConfig) {
      const redirectUrl = `${baseUrl}/auth/callback?next=${encodeURIComponent(next)}`;
      const supabaseAuthUrl = `${supabaseConfig.url}/auth/v1/authorize?provider=github&redirect_to=${encodeURIComponent(redirectUrl)}`;
      return NextResponse.redirect(supabaseAuthUrl);
    }

    return NextResponse.redirect(
      new URL(
        `/login?error=${encodeURIComponent("GitHub OAuth is not configured yet. Please add GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET.")}&next=${encodeURIComponent(next)}`,
        request.url
      )
    );
  }

  return NextResponse.redirect(new URL("/login?error=Unsupported+provider", request.url));
}
