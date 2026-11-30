"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Check, ExternalLink, Save, UserRound } from "lucide-react";
import { PageHeading } from "@/components/ui/page-state";
import { InlineProgressBar } from "@/components/ui/fancy-progress-bar";
import { useAuth } from "@/components/auth-provider";
import { GENDER_OPTIONS, type GenderOption, type ProfileRecord, type ProfileUpdate } from "@/lib/validation/profiles";

type RequestState = "loading" | "ready" | "saving" | "saved" | "error";

export function ProfileSettingsForm({ hideHeading = false }: { hideHeading?: boolean } = {}) {
  const { user, loading: authLoading, refresh } = useAuth();
  const [profile, setProfile] = useState<ProfileRecord | null>(null);
  const [state, setState] = useState<RequestState>("loading");
  const [error, setError] = useState("");

  useEffect(() => {
    if (authLoading || !user) return;

    let active = true;
    fetch("/api/profile", { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json() as { profile?: ProfileRecord; error?: string };
        if (!response.ok || !body.profile) throw new Error(body.error ?? "Unable to load your profile.");
        if (active) { setProfile(body.profile); setState("ready"); }
      })
      .catch((cause: unknown) => {
        if (active) { setError(cause instanceof Error ? cause.message : "Unable to load your profile."); setState("error"); }
      });
    return () => { active = false; };
  }, [authLoading, user]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state === "saving") return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const rawSkills = String(data.get("skills") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 8);

    const input: ProfileUpdate = {
      username: String(data.get("username") ?? ""),
      displayName: String(data.get("displayName") ?? ""),
      bio: String(data.get("bio") ?? ""),
      githubHandle: String(data.get("githubHandle") ?? ""),
      gender: String(data.get("gender") ?? "") as GenderOption,
      role: String(data.get("role") ?? ""),
      location: String(data.get("location") ?? ""),
      websiteUrl: String(data.get("websiteUrl") ?? ""),
      skills: rawSkills,
    };
    setState("saving");
    setError("");
    try {
      const response = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      });
      const body = await response.json() as { profile?: ProfileRecord; error?: string };
      if (!response.ok || !body.profile) throw new Error(body.error ?? "Unable to save your profile.");
      setProfile(body.profile);
      setState("saved");
      void refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save your profile.");
      setState("ready");
    }
  }

  return <section className="form-page profile-settings-page">
    {!hideHeading && <PageHeading eyebrow="YOUR ACCOUNT" title="Developer profile" description="Choose the name, handle, and developer details people will see on your public profile." action={profile ? <Link className="button button-outline" href={`/u/${encodeURIComponent(profile.username)}`}><ExternalLink size={15} /> View profile</Link> : undefined} />}
    <div className="profile-account-note"><UserRound size={17} /><span>Signed in as <strong>{user?.email ?? "your CodeBloom account"}</strong></span></div>
    {(authLoading || (user && state === "loading")) && <InlineProgressBar label="Loading your developer profile…" />}
    {!authLoading && !user && <div className="error-banner" role="alert">Sign in to view your profile.</div>}
    {user && state === "error" && <div className="error-banner" role="alert">{error}</div>}
    {profile && <form key={`${profile.username}-${profile.updatedAt}`} className="publish-form" onSubmit={submit} aria-busy={state === "saving"}>
      <div className="two-up">
        <label>Display name<input name="displayName" required minLength={1} maxLength={80} defaultValue={profile.displayName} placeholder="Your full name" /></label>
        <label>Username<input name="username" required minLength={3} maxLength={30} pattern="[a-z0-9][a-z0-9_-]{2,29}" autoCapitalize="none" autoCorrect="off" defaultValue={profile.username} /><span className="form-hint">Public URL: <Link href={`/u/${encodeURIComponent(profile.username)}`}>/u/{profile.username}</Link></span></label>
      </div>

      <div className="two-up">
        <label>GitHub ID / username <span className="text-muted">(optional)</span><input name="githubHandle" maxLength={80} autoCapitalize="none" autoCorrect="off" defaultValue={profile.githubHandle ?? ""} placeholder="Abhayrajput29" /><span className="form-hint">Enter your GitHub handle or profile URL.</span></label>
        <label>Gender <span className="text-muted">(optional)</span>
          <select name="gender" defaultValue={profile.gender ?? ""}>
            {GENDER_OPTIONS.map((option) => (
              <option key={option.value || "unset"} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="two-up">
        <label>Role / specialty <span className="text-muted">(optional)</span><input name="role" maxLength={60} defaultValue={profile.role ?? ""} placeholder="Full-Stack Developer, Student Builder…" /></label>
        <label>Location <span className="text-muted">(optional)</span><input name="location" maxLength={80} defaultValue={profile.location ?? ""} placeholder="Bengaluru, India" /></label>
      </div>

      <div className="two-up">
        <label>Portfolio / Website URL <span className="text-muted">(optional)</span><input name="websiteUrl" type="url" maxLength={200} defaultValue={profile.websiteUrl ?? ""} placeholder="https://your-portfolio.dev" /></label>
        <label>Tech stack / Skills <span className="text-muted">(optional)</span><input name="skills" maxLength={200} defaultValue={(profile.skills ?? []).join(", ")} placeholder="TypeScript, React, Next.js, MongoDB" /><span className="form-hint">Comma-separated, up to 8 skills.</span></label>
      </div>

      <label>Short bio<textarea name="bio" maxLength={500} rows={4} defaultValue={profile.bio} placeholder="What are you exploring or building?" /><span className="form-hint">Up to 500 characters.</span></label>

      {error && state !== "error" && <p className="error-banner" role="alert">{error}</p>}
      {state === "saved" && <p className="success-banner" role="status"><Check size={16} /> Profile saved.</p>}
      <div className="form-actions"><Link className="button button-outline" href="/dashboard">Cancel</Link><button className="button button-primary" type="submit" disabled={state === "saving"}>{state === "saving" ? <span className="spinner" aria-hidden="true" /> : <Save size={15} />}{state === "saving" ? "Saving…" : "Save profile"}</button></div>
    </form>}
    <p className="profile-privacy-hint">Your display name, username, role, GitHub ID, skills, and bio appear on your public developer profile. Email and authentication details remain private.</p>
  </section>;
}
