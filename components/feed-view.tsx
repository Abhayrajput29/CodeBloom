"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight, Bell, Bookmark, Compass, MessageCircle, Plus, Search,
  Settings2, Users,
} from "lucide-react";
import { ProjectCard } from "@/components/project-card";
import { DashboardWelcome } from "@/components/dashboard-welcome";
import { useTheme } from "@/components/theme-provider";
import { PageHeading, EmptyState } from "@/components/ui/page-state";
import { InlineProgressBar } from "@/components/ui/fancy-progress-bar";
import { previewFeedModes, type PreviewFeedMode } from "@/lib/community-feed";
import { sortLiveFeed, type LiveFeedMode, type LiveProject } from "@/lib/live-feed";
import { safeGitHubRepositoryUrl, safeHttpsUrl } from "@/lib/urls";
import { useAuth, useOptionalAuth } from "@/components/auth-provider";
import { AuthGateDialog } from "@/components/auth-gate-dialog";
import { ProjectPublishForm } from "@/components/project-publish-form";
import { ProjectLiveSections } from "@/components/project-live-sections";
import { MarkdownRenderer } from "@/components/markdown-renderer";
import { useRealtime } from "@/components/use-realtime";
import { GENDER_OPTIONS, type PublicProfile } from "@/lib/validation/profiles";

const emptyLiveProjects: LiveProject[] = [];
// Client-side SWR cache + sessionStorage instant hydration for fast dashboard reloads & tab switches
const feedSwrCache = new Map<string, LiveProject[]>();

function readStoredFeed(key: string): LiveProject[] | undefined {
  const mem = feedSwrCache.get(key);
  if (mem) return mem;
  if (typeof window === "undefined") return undefined;
  try {
    const raw = window.sessionStorage.getItem(`cb:feed:${key}`);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as LiveProject[];
    if (Array.isArray(parsed)) {
      feedSwrCache.set(key, parsed);
      return parsed;
    }
  } catch {
    // Ignore storage issues
  }
  return undefined;
}

function writeStoredFeed(key: string, projects: LiveProject[]) {
  feedSwrCache.set(key, projects);
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(`cb:feed:${key}`, JSON.stringify(projects));
    window.dispatchEvent(new CustomEvent("codebloom:feed-synced", { detail: projects }));
  } catch {
    // Ignore quota issues
  }
}

export function FeedView({ mode = "home", initialQuery = "", authConfirmed = false, welcome = false }: { mode?: "home" | "explore"; initialQuery?: string; authConfirmed?: boolean; welcome?: boolean }) {
  const auth = useOptionalAuth();
  const [filter, setFilter] = useState<PreviewFeedMode>("For you");
  const [query, setQuery] = useState(initialQuery);
  const [retryCount, setRetryCount] = useState(0);
  const [visibleLimit, setVisibleLimit] = useState(20);
  const isDashboard = mode === "home";
  const signedIn = Boolean(auth?.user);
  const cacheScope = isDashboard ? "dashboard" : (signedIn ? `auth:${auth?.user?.id}` : "public");
  const requestKey = `${cacheScope}\u0000${filter}\u0000${query}\u0000${retryCount}`;
  const cached = readStoredFeed(requestKey);

  const [liveResult, setLiveResult] = useState<{ key: string; projects: LiveProject[]; error: string }>(() => ({
    key: cached ? requestKey : "",
    projects: cached ?? [],
    error: "",
  }));

  const liveLoading = liveResult.key !== requestKey && !cached;
  const liveError = liveResult.key === requestKey ? liveResult.error : "";
  const liveProjects = liveResult.key === requestKey ? liveResult.projects : (cached ?? emptyLiveProjects);
  const visible = useMemo(
    () => sortLiveFeed(liveProjects, filter as LiveFeedMode, query),
    [filter, liveProjects, query]
  );
  const title = mode === "explore" ? "Explore projects" : "The community garden";
  const activeControllerRef = useRef<AbortController | null>(null);

  const fetchFeed = useCallback((silent = false) => {
    activeControllerRef.current?.abort();
    const controller = new AbortController();
    activeControllerRef.current = controller;

    const endpoint = isDashboard || signedIn
      ? (() => {
          const params = new URLSearchParams({ mode: filter });
          if (query.trim()) params.set("q", query.trim());
          return `/api/feed?${params.toString()}`;
        })()
      : "/api/projects";

    void fetch(endpoint, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const body = (await response.json()) as { projects?: LiveProject[]; error?: string };
        if (!response.ok) throw new Error(body.error ?? "The live project feed could not be loaded.");
        if (!Array.isArray(body.projects)) throw new Error("The live project feed returned an invalid response.");
        writeStoredFeed(requestKey, body.projects);
        setLiveResult({ key: requestKey, projects: body.projects, error: "" });
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        if (silent && feedSwrCache.has(requestKey)) return;
        setLiveResult({
          key: requestKey,
          projects: [],
          error: cause instanceof Error ? cause.message : "The live project feed could not be loaded.",
        });
      });
  }, [filter, isDashboard, query, requestKey, signedIn]);

  useEffect(() => {
    fetchFeed(Boolean(feedSwrCache.get(requestKey)));
    return () => activeControllerRef.current?.abort();
  }, [fetchFeed, requestKey]);

  useRealtime("feed", (eventType, data) => {
    if (eventType === "project_published") {
      feedSwrCache.clear();
      fetchFeed(true);
      return;
    }
    if (eventType === "profile_updated" && typeof data.userId === "string") {
      const uid = data.userId;
      const nextAuthor = typeof data.displayName === "string" ? data.displayName : undefined;
      const nextHandle = typeof data.username === "string" ? data.username : undefined;
      if (!nextAuthor && !nextHandle) return;
      setLiveResult((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.ownerId === uid
            ? {
                ...p,
                ...(nextAuthor ? { author: nextAuthor } : {}),
                ...(nextHandle ? { handle: nextHandle } : {}),
              }
            : p
        ),
      }));
    }
  });

  return <section className="feed-view">
    {mode === "home" && (welcome || authConfirmed) && <DashboardWelcome emailConfirmed={authConfirmed} />}
    <PageHeading eyebrow={mode === "explore" ? "DISCOVER WHAT'S GROWING" : "GOOD WORK, SHARED OPENLY"} title={title} description={mode === "explore" ? "Browse genuinely published open-source tools, experiments, and builds." : "Published projects from the CodeBloom community, with live votes, saves, and conversation."} action={<Link href="/publish" className="button button-primary"><Plus size={16} /> Share a project</Link>} />
    <div className="feed-toolbar"><div className="tabs" role="group" aria-label="Sort the live project feed">{previewFeedModes.map((item) => <button type="button" key={item} className={filter === item ? "tab-active" : ""} aria-pressed={filter === item} onClick={() => { setFilter(item); setVisibleLimit(20); }}>{item}</button>)}</div>{mode === "explore" && <label className="inline-search"><Search size={15} aria-hidden="true" /><span className="sr-only">Search projects</span><input value={query} onChange={(event) => { setQuery(event.target.value); setVisibleLimit(20); }} placeholder="Search projects" /></label>}</div>
    {liveLoading ? <InlineProgressBar label="Syncing live projects…" /> : null}
    {!liveLoading && liveError ? <div className="error-banner" role="alert"><div><strong>Unable to load live projects.</strong><p>{liveError}</p></div><button className="button button-outline button-small" type="button" onClick={() => setRetryCount((count) => count + 1)}>Try again</button></div> : null}
    {!liveLoading && !liveError && visible.length ? <div className="feed-list" aria-live="polite">{visible.slice(0, visibleLimit).map((project) => <ProjectCard key={project.slug} project={project} liveProject={project} />)}</div> : null}
    {!liveLoading && !liveError && visible.length > visibleLimit ? <div style={{ display: "flex", justifyContent: "center", marginTop: "16px" }}><button className="button button-outline" type="button" onClick={() => setVisibleLimit((n) => n + 20)}>Show more projects ({visible.length - visibleLimit} remaining)</button></div> : null}
    {!liveLoading && !liveError && visible.length === 0 ? <EmptyState icon={<Compass size={24} />} title={filter === "Following" ? "Your following feed is ready to grow" : query ? "No matching projects found" : "No published projects yet"} description={filter === "Following" ? "Follow a creator from a project card and their published work will appear here." : query ? "Try another project name, developer, or technology." : "When members publish projects, they will appear here. You can be the first to share one."} action={query ? <button className="button button-outline" type="button" onClick={() => setQuery("")}>Clear search</button> : <Link className="button button-outline" href="/publish"><Plus size={15} /> Share a project</Link>} /> : null}
    {!liveLoading && !liveError && <p className="live-feed-note">Live feed · genuine published projects synced with MongoDB Atlas</p>}
  </section>;
}

export function PublishView() {
  return <ProjectPublishForm />;
}

export function ProjectDetail({ slug }: { slug: string }) {
  const [liveProject, setLiveProject] = useState<LiveProject | null>(null);
  const [liveLookupDone, setLiveLookupDone] = useState(false);

  const loadProject = useCallback(() => {
    const controller = new AbortController();
    void fetch(`/api/projects/${encodeURIComponent(slug)}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return null;
        const body = (await response.json()) as { project?: LiveProject };
        return body.project ?? null;
      })
      .then((value) => {
        if (value) setLiveProject(value);
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setLiveLookupDone(true);
      });
    return controller;
  }, [slug]);

  useEffect(() => {
    const controller = loadProject();
    return () => controller.abort();
  }, [loadProject]);

  useRealtime(liveProject ? `project:${liveProject.id}` : null, (eventType, data) => {
    if (eventType === "vote" && typeof data.score === "number") {
      setLiveProject((prev) => (prev ? { ...prev, score: data.score as number, votes: data.score as number } : prev));
    } else if (eventType === "comment") {
      setLiveProject((prev) => (prev ? { ...prev, commentsCount: prev.commentsCount + 1, comments: prev.comments + 1 } : prev));
    }
  });

  if (!liveProject && !liveLookupDone) {
    return <section className="detail-page"><InlineProgressBar label="Opening project…" /></section>;
  }

  if (!liveProject) {
    return <EmptyState icon={<Compass size={24} />} title="Project not found" description="This project has not been published or no longer exists." action={<Link className="button button-primary" href="/explore">Explore projects</Link>} />;
  }

  const repositoryUrl = safeGitHubRepositoryUrl(liveProject.repo);
  const demoUrl = liveProject.demo ? safeHttpsUrl(liveProject.demo) : null;

  return <section className="detail-page">
    <Link className="back-link" href="/dashboard"><ArrowUpRight size={14} /> Back to dashboard</Link>
    <PageHeading eyebrow={liveProject.status === "Published" ? "LIVE COMMUNITY PROJECT" : "YOUR PROJECT DRAFT"} title={liveProject.name} description={liveProject.tagline} />
    <ProjectCard project={liveProject} liveProject={liveProject} />
    <article className="detail-card">
      <MarkdownRenderer content={liveProject.description} className="detail-description" />
      <dl>
        <div><dt>Live score</dt><dd>{liveProject.score}</dd></div>
        <div><dt>Comments</dt><dd>{liveProject.commentsCount}</dd></div>
        <div><dt>Topics</dt><dd>{liveProject.tags.length}</dd></div>
      </dl>
      <div className="project-tags" aria-label="Project topics">
        {liveProject.tags.map((tag) => <Link className="tag-chip" href={`/explore?q=${encodeURIComponent(tag)}`} key={tag}>#{tag}</Link>)}
      </div>
      <div className="detail-links">
        {repositoryUrl && <a className="button button-outline" href={repositoryUrl} target="_blank" rel="noopener noreferrer">View source <ArrowUpRight size={15} /></a>}
        {demoUrl && <a className="text-link" href={demoUrl} target="_blank" rel="noopener noreferrer">Live demo <ArrowUpRight size={14} /></a>}
      </div>
    </article>
    <ProjectLiveSections project={liveProject} />
  </section>;
}

export function ProfileView({ handle, profile: initialProfile, liveProjects: initialProjects = [] }: { handle: string; profile: PublicProfile | null; liveProjects?: LiveProject[] }) {
  const { user } = useAuth();
  const pathname = usePathname() || `/u/${handle}`;
  const [profileOverride, setProfileOverride] = useState<{ key: string; patch: Partial<PublicProfile> } | null>(null);
  const [following, setFollowing] = useState(false);
  const [followNotice, setFollowNotice] = useState("");
  const [gateOpen, setGateOpen] = useState(false);

  const profileKey = initialProfile?.username ?? "";
  const profile = initialProfile
    ? {
        ...initialProfile,
        ...(profileOverride?.key === profileKey ? profileOverride.patch : {}),
      }
    : null;
  const liveProjects = initialProjects;

  useEffect(() => {
    if (!profileKey || !user) return;
    const controller = new AbortController();
    void fetch(`/api/social?creator=${encodeURIComponent(profileKey)}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => response.ok ? response.json() as Promise<{ following: boolean }> : null)
      .then((result) => { if (result) setFollowing(result.following); })
      .catch(() => {});
    return () => controller.abort();
  }, [profileKey, user]);

  useRealtime(profileKey ? `profile:${profileKey}` : null, (eventType, data) => {
    if (eventType === "profile_updated") {
      setProfileOverride({
        key: profileKey,
        patch: {
          ...(typeof data.displayName === "string" ? { displayName: data.displayName } : {}),
          ...(typeof data.username === "string" ? { username: data.username } : {}),
          ...(typeof data.bio === "string" ? { bio: data.bio } : {}),
          ...(typeof data.githubHandle === "string" ? { githubHandle: data.githubHandle } : {}),
          ...(typeof data.gender === "string" ? { gender: data.gender as PublicProfile["gender"] } : {}),
          ...(typeof data.role === "string" ? { role: data.role } : {}),
          ...(typeof data.location === "string" ? { location: data.location } : {}),
          ...(typeof data.websiteUrl === "string" ? { websiteUrl: data.websiteUrl } : {}),
          ...(Array.isArray(data.skills) ? { skills: data.skills.map(String) } : {}),
        },
      });
    }
  });

  if (!profile) {
    return <EmptyState icon={<Users size={24} />} title="Developer not found" description="No registered CodeBloom profile was found for this username." action={<Link className="button button-primary" href="/explore">Explore projects</Link>} />;
  }

  const displayName = profile.displayName || profile.username;
  const initials = displayName.trim().split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase() || "CB";
  const joined = new Intl.DateTimeFormat("en", { year: "numeric", month: "long", timeZone: "UTC" }).format(new Date(profile.createdAt));

  async function toggleFollow() {
    if (!user) { setGateOpen(true); return; }
    if (!profile) return;
    const prev = following;
    const next = !prev;
    setFollowing(next);
    setFollowNotice(next ? `You are now following ${displayName}.` : `You unfollowed ${displayName}.`);
    try {
      const response = await fetch("/api/social", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "follow", creatorUsername: profile.username, following: next }),
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Unable to update follow status.");
    } catch (cause) {
      setFollowing(prev);
      setFollowNotice(cause instanceof Error ? cause.message : "Unable to update follow status.");
    }
  }

  const genderLabel = profile.gender && profile.gender !== "prefer_not_to_say"
    ? GENDER_OPTIONS.find((opt) => opt.value === profile.gender)?.label
    : null;
  const safeWebsite = profile.websiteUrl ? safeHttpsUrl(profile.websiteUrl) : null;

  return <section className="profile-page">
    <PageHeading
      eyebrow="PUBLIC DEVELOPER PROFILE"
      title={displayName}
      description={`@${profile.username}${profile.role ? ` · ${profile.role}` : ""}${profile.location ? ` · ${profile.location}` : ""}`}
      action={<button className="button button-outline" type="button" aria-pressed={following} onClick={() => void toggleFollow()}>{following ? "Following" : "Follow developer"}</button>}
    />
    {followNotice && <p className={followNotice.startsWith("Unable") ? "error-banner" : "preview-feedback"} role={followNotice.startsWith("Unable") ? "alert" : "status"}>{followNotice}</p>}
    <article className="detail-card profile-summary">
      <div className="avatar avatar-large avatar-violet">{initials}</div>
      <div>
        <h2>{displayName}</h2>
        <p>{profile.bio || "This developer hasn't added a bio yet."}</p>
        <div className="profile-meta-stats">
          <span className="profile-stat">Member since <strong>{joined}</strong></span>
          <span className="profile-stat"><strong>{liveProjects.length}</strong> published {liveProjects.length === 1 ? "project" : "projects"}</span>
          {genderLabel && <span className="profile-stat">Gender: <strong>{genderLabel}</strong></span>}
          {profile.githubHandle && <a className="profile-stat text-link" href={`https://github.com/${encodeURIComponent(profile.githubHandle)}`} target="_blank" rel="noopener noreferrer">GitHub: @{profile.githubHandle} <ArrowUpRight size={13} /></a>}
          {safeWebsite && <a className="profile-stat text-link" href={safeWebsite} target="_blank" rel="noopener noreferrer">Website <ArrowUpRight size={13} /></a>}
        </div>
        {profile.skills && profile.skills.length > 0 && (
          <div className="project-tags" aria-label="Developer skills" style={{ marginTop: "10px" }}>
            {profile.skills.map((skill) => <span className="tag-chip" key={skill}>#{skill}</span>)}
          </div>
        )}
      </div>
    </article>
    <h2 className="subheading">Projects by {displayName}</h2>
    {liveProjects.length ? (
      <div className="feed-list">{liveProjects.map((item) => <ProjectCard key={item.slug} project={item} liveProject={item} />)}</div>
    ) : (
      <EmptyState icon={<Compass size={24} />} title="No published projects yet" description="Projects published by this developer will appear here." action={<Link className="button button-outline" href="/explore"><Compass size={15} /> Explore projects</Link>} />
    )}
    <p className="live-feed-note">Live profile · follow status and published projects synced with MongoDB Atlas</p>
    <AuthGateDialog open={gateOpen} onClose={() => setGateOpen(false)} action="follow this creator" returnTo={pathname} />
  </section>;
}

export function SimplePage({ kind }: { kind: "bookmarks" | "notifications" | "messages" | "settings" | "communities" }) {
  const { theme, toggleTheme } = useTheme();
  const [bookmarkResult, setBookmarkResult] = useState<{ projects: LiveProject[]; error: string } | null>(null);
  useEffect(() => {
    if (kind !== "bookmarks") return;
    const controller = new AbortController();
    void fetch("/api/feed?mode=Bookmarks", { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const body = (await response.json()) as { projects?: LiveProject[]; error?: string };
        if (!response.ok) throw new Error(body.error ?? "Unable to load saved projects.");
        setBookmarkResult({ projects: body.projects ?? [], error: "" });
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setBookmarkResult({ projects: [], error: cause instanceof Error ? cause.message : "Unable to load saved projects." });
      });
    return () => controller.abort();
  }, [kind]);

  const content = {
    bookmarks: { title: "Your bookmarks", text: "Projects you save will be easy to find here.", icon: <Bookmark size={24} /> },
    notifications: { title: "Notifications", text: "Meaningful project activity will appear here.", icon: <Bell size={24} /> },
    messages: { title: "Messages", text: "Direct conversations with fellow builders.", icon: <MessageCircle size={24} /> },
    settings: { title: "Settings", text: "Manage your account and profile preferences.", icon: <Settings2 size={24} /> },
    communities: { title: "Communities", text: "Find and join topic spaces around the work you care about.", icon: <Users size={24} /> },
  }[kind];

  return <section>
    <PageHeading eyebrow="YOUR WORKSPACE" title={content.title} description={content.text} />
    {kind === "settings" && (
      <div className="settings-card">
        <div className="settings-copy">
          <span className="settings-icon"><Settings2 size={16} /></span>
          <div><strong>Appearance</strong><p>Choose a comfortable reading theme. Current: {theme}.</p></div>
        </div>
        <button type="button" className="button button-outline" onClick={toggleTheme}>Switch to {theme === "dark" ? "light" : "dark"}</button>
      </div>
    )}
    {kind === "bookmarks" ? (
      bookmarkResult === null ? (
        <InlineProgressBar label="Loading saved projects…" />
      ) : bookmarkResult.error ? (
        <p className="error-banner" role="alert">{bookmarkResult.error}</p>
      ) : bookmarkResult.projects.length ? (
        <div className="feed-list">{bookmarkResult.projects.map((project) => <ProjectCard key={project.slug} project={project} liveProject={project} />)}</div>
      ) : (
        <EmptyState icon={content.icon} title="No saved projects yet" description="Use the bookmark control on a live project to keep it close. Saved projects will appear here across sessions." action={<Link className="button button-outline" href="/dashboard"><Compass size={15} /> Back to dashboard</Link>} />
      )
    ) : (
      <EmptyState icon={content.icon} title="Nothing here yet" description="Activity will appear here as you interact with published projects." />
    )}
  </section>;
}
