"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useRef, type FormEvent } from "react";
import {
  ArrowLeft, ArrowRight, Compass, Eye, EyeOff, GitFork, LockKeyhole,
  Mail, Moon, Sprout, Sun,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { useTheme } from "@/components/theme-provider";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { authSuccessDestination, safeAuthDestination } from "@/lib/auth-destination";
import { ThermalGridScene } from "@/components/thermal-grid-bg/thermal-grid-scene";
import { CodeBloomLogo } from "@/components/code-bloom-logo";

type AuthMode = "login" | "signup" | "forgot" | "reset";
const descriptions: Record<AuthMode, { eyebrow: string; title: string; description: string }> = {
  login: { eyebrow: "WELCOME BACK", title: "Sign in to CodeBloom", description: "Pick up where your curiosity left off." },
  signup: { eyebrow: "COME GROW WITH US", title: "Create your account", description: "Find your people. Share what you are building." },
  forgot: { eyebrow: "ACCOUNT RECOVERY", title: "Reset your password", description: "We will send a secure recovery link to your email." },
  reset: { eyebrow: "SET A NEW PASSWORD", title: "Choose a new password", description: "Use at least 8 characters for your new password." },
};

export function AuthPage({ mode, next = "/dashboard", authError = false }: { mode: AuthMode; next?: string; authError?: boolean }) {
  const router = useRouter();
  const { configured, refresh } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [error, setError] = useState(authError ? "That session could not be verified or has expired. Sign in again to continue." : "");
  const [message, setMessage] = useState("");
  const panelRef = useRef<HTMLElement>(null);
  const copy = descriptions[mode];
  const destination = safeAuthDestination(next);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    if (!configured) {
      setError("Authentication is not configured yet. Add your MongoDB Atlas connection string to .env.local.");
      return;
    }

    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const confirmPassword = String(form.get("confirmPassword") ?? "");
    if (mode === "signup" && password !== confirmPassword) {
      setError("Those passwords do not match. Check both fields and try again.");
      return;
    }

    setBusy(true);
    const client = createSupabaseBrowserClient();
    try {
      if (mode === "login") {
        const { error: authError } = await client.auth.signInWithPassword({ email, password });
        if (authError) throw authError;
        await refresh();
        router.replace(authSuccessDestination(destination, "login"));
        router.refresh();
      } else if (mode === "signup") {
        const { data, error: authError } = await client.auth.signUp({ email, password });
        if (authError) throw authError;
        if (data?.session) {
          await refresh();
          router.replace(authSuccessDestination(destination, "signup"));
          router.refresh();
        } else {
          setMessage("Check your email to confirm your account. Your secure link will bring you back to CodeBloom, where you can take your first steps.");
        }
      } else if (mode === "forgot") {
        const { error: authError } = await client.auth.resetPasswordForEmail(email);
        if (authError) throw authError;
        setMessage("If an account exists for that email, a password recovery link is on its way.");
      } else {
        const { error: authError } = await client.auth.updateUser({ password });
        if (authError) throw authError;
        setMessage("Your password has been updated. You can continue to CodeBloom.");
        await refresh();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "We could not complete that request. Check your details and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleOAuth(provider: "github" | "google") {
    setError("");
    setMessage("");
    setBusy(true);
    const client = createSupabaseBrowserClient();
    try {
      const { error: authError } = await client.auth.signInWithOAuth({
        provider,
        options: {
          redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(destination)}`,
        },
      });
      if (authError) throw authError;
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : `${provider === "github" ? "GitHub" : "Google"} sign in could not be started.`
      );
      setBusy(false);
    }
  }

  const needsEmail = mode !== "reset";
  const needsPassword = mode === "login" || mode === "signup" || mode === "reset";
  return <main className="auth-public-page cb-thermal-auth" data-auth-mode={mode}>
    <ThermalGridScene />
    <header className="auth-public-nav">
      <CodeBloomLogo variant="retreats" className="auth-cb-logo" />
      <div className="auth-public-nav-actions">
        <button className="icon-button theme-button" type="button" onClick={toggleTheme} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}>
          {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
        </button>
        <Link href="/explore">Explore projects</Link>
      </div>
    </header>

    <div className="auth-content">
      <aside className="auth-story" aria-label="Why join CodeBloom">
        <div className="auth-story-badge">
          <span className="auth-story-badge-dot" />
          <span>A Community For Builders</span>
        </div>
        <h2>
          Make room for the work<br />
          <em>behind the work.</em>
        </h2>
        <p className="auth-story-intro">CodeBloom brings projects and the people who make them into one thoughtful place to learn, share, and build on each other&apos;s ideas.</p>
        <ul className="auth-story-list">
          <li>
            <span className="auth-story-icon"><Compass size={19} /></span>
            <div className="auth-story-item-text">
              <strong>Find your next rabbit hole</strong>
              <p>Explore software, experiments, and open-source work.</p>
            </div>
          </li>
          <li>
            <span className="auth-story-icon"><Sprout size={19} /></span>
            <div className="auth-story-item-text">
              <strong>Make your profile yours</strong>
              <p>Introduce yourself and what you are learning.</p>
            </div>
          </li>
          <li>
            <span className="auth-story-icon"><GitFork size={19} /></span>
            <div className="auth-story-item-text">
              <strong>Share what you build</strong>
              <p>Give others a starting point for their next idea.</p>
            </div>
          </li>
        </ul>
        <div className="auth-story-note">
          <LockKeyhole size={15} />
          <span>Your email stays private. Public profiles show your CodeBloom username, chosen display name, and bio—not your login email.</span>
        </div>
      </aside>

      <div className="auth-panel-stage relative w-full flex justify-center">
        <section ref={panelRef} className="auth-panel relative z-10" aria-labelledby="auth-title">
          <Link className="auth-back-link" href="/"><ArrowLeft size={14} /> Back to CodeBloom</Link>
          <span className="auth-panel-mark"><Sprout size={22} /></span>
          <p className="landing-kicker">{copy.eyebrow}</p>
          <h1 id="auth-title">{copy.title}</h1>
          <p className="auth-panel-description">{copy.description}</p>
          {!configured && <div className="auth-config-warning" role="status"><LockKeyhole size={17} /><span>MongoDB Atlas setup is required to use this form. Public project browsing remains available.</span></div>}
          <form className="auth-form" onSubmit={submit} aria-busy={busy}>
            {needsEmail && (
              <label>
                <span className="auth-label-text">Email address</span>
                <span className="auth-input-wrap">
                  <Mail size={19} className="auth-input-icon" />
                  <input required type="email" name="email" autoComplete="email" placeholder="you@example.com" />
                </span>
              </label>
            )}
            {needsPassword && (
              <label>
                <span className="auth-label-text">{mode === "reset" ? "New password" : "Password"}</span>
                <span className="auth-input-wrap">
                  <LockKeyhole size={19} className="auth-input-icon" />
                  <input required type={showPassword ? "text" : "password"} name="password" minLength={8} autoComplete={mode === "login" ? "current-password" : "new-password"} placeholder="At least 8 characters" />
                  <button type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? "Hide password" : "Show password"}>
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </span>
              </label>
            )}
            {mode === "signup" && (
              <label>
                <span className="auth-label-text">Confirm password</span>
                <span className="auth-input-wrap">
                  <LockKeyhole size={19} className="auth-input-icon" />
                  <input required type={showConfirmPassword ? "text" : "password"} name="confirmPassword" minLength={8} autoComplete="new-password" placeholder="Re-enter your password" />
                  <button type="button" onClick={() => setShowConfirmPassword((value) => !value)} aria-label={showConfirmPassword ? "Hide confirmation password" : "Show confirmation password"}>
                    {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </span>
                <span className="auth-field-hint">Use at least 8 characters and enter the same password twice.</span>
              </label>
            )}
            {mode === "login" && (
              <div className="auth-form-meta">
                <span>Use your email and password</span>
                <Link href={`/forgot-password?next=${encodeURIComponent(destination)}`}>Forgot password?</Link>
              </div>
            )}
            {error && <p className="error-banner" role="alert">{error}</p>}
            {message && <p className="success-banner" role="status">{message}</p>}
            <button className="button button-primary button-wide auth-submit" type="submit" disabled={busy}>
              {busy ? "Please wait…" : mode === "login" ? "Sign in" : mode === "signup" ? <>Create account <ArrowRight size={16} /></> : mode === "forgot" ? "Send recovery link" : "Update password"}
            </button>
            {mode === "login" && (
              <button
                type="button"
                className="button button-ghost button-wide"
                style={{ marginTop: "0.5rem" }}
                disabled={busy}
                onClick={async () => {
                  setError("");
                  setMessage("");
                  setBusy(true);
                  const client = createSupabaseBrowserClient();
                  try {
                    const { error: authError } = await client.auth.signInWithPassword({
                      email: "demo@codebloom.dev",
                      password: "demo",
                    });
                    if (authError) throw authError;
                    await refresh();
                    router.replace(authSuccessDestination(destination, "login"));
                    router.refresh();
                  } catch (cause) {
                    setError(cause instanceof Error ? cause.message : "Demo sign in failed.");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Sign in with Demo Account
              </button>
            )}
          </form>

          {(mode === "login" || mode === "signup") && (
            <div className="auth-social-section">
              <span className="auth-social-divider">
                <span>OR CONTINUE WITH</span>
              </span>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.625rem", marginTop: "0.75rem" }}>
                <button
                  type="button"
                  className="button button-ghost"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "0.5rem",
                    fontSize: "0.825rem",
                    padding: "0.55rem 0.75rem",
                    borderRadius: "9999px",
                  }}
                  onClick={() => handleOAuth("github")}
                  disabled={busy}
                  title="Sign in with GitHub"
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor">
                    <path fillRule="evenodd" clipRule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
                  </svg>
                  <span>GitHub</span>
                </button>

                <button
                  type="button"
                  className="button button-ghost"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "0.5rem",
                    fontSize: "0.825rem",
                    padding: "0.55rem 0.75rem",
                    borderRadius: "9999px",
                  }}
                  onClick={() => handleOAuth("google")}
                  disabled={busy}
                  title="Sign in with Google / Gmail"
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12.48 10.92v3.28h7.84c-.24 1.84-.853 3.187-1.787 4.133-1.147 1.147-2.933 2.4-6.053 2.4-4.827 0-8.6-3.893-8.6-8.72s3.773-8.72 8.6-8.72c2.6 0 4.507 1.027 5.907 2.347l2.307-2.307C18.747 1.44 16.133 0 12.48 0 5.867 0 .307 5.387.307 12s5.56 12 12.173 12c3.573 0 6.267-1.173 8.373-3.36 2.16-2.16 2.84-5.213 2.84-7.667 0-.76-.053-1.467-.173-2.053H12.48z" />
                  </svg>
                  <span>Google</span>
                </button>
              </div>
            </div>
          )}

          <div className="auth-switch">{mode === "login" ? <>New to CodeBloom? <Link href={`/signup?next=${encodeURIComponent(destination)}`}>Create an account</Link></> : mode === "signup" ? <>Already growing with us? <Link href={`/login?next=${encodeURIComponent(destination)}`}>Sign in</Link></> : mode === "forgot" ? <>Remembered it? <Link href={`/login?next=${encodeURIComponent(destination)}`}>Back to sign in</Link></> : <>Password updated? <Link href="/login">Sign in</Link></>}</div>
          <p className="auth-privacy-note">By continuing, you agree to keep the garden welcoming. Your account is secured with MongoDB Atlas.</p>
        </section>
      </div>
    </div>
    <footer className="auth-public-footer">CodeBloom · Great projects don&apos;t grow alone.</footer>
  </main>;
}
