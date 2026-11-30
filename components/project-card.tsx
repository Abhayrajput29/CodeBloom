"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { usePathname } from "next/navigation";
import { ArrowDown, ArrowUp, Bookmark, ExternalLink, MessageCircle, MoreHorizontal, Send, Sparkles, UserPlus, UserRoundCheck } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { AuthGateDialog } from "@/components/auth-gate-dialog";
import { ProjectArtwork } from "@/components/project-artwork";
import { MarkdownRenderer } from "@/components/markdown-renderer";
import { useRealtime } from "@/components/use-realtime";
import type { Project } from "@/lib/demo-data";
import type { LiveProject, LiveComment } from "@/lib/live-feed";
import { safeGitHubRepositoryUrl, safeHttpsUrl } from "@/lib/urls";

/** Minimal inline GitHub SVG — lucide-react v1.66 does not export Github */
function GithubIcon({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2C6.477 2 2 6.484 2 12.021c0 4.428 2.865 8.185 6.839 9.504.5.092.682-.217.682-.482 0-.237-.009-.868-.013-1.703-2.782.605-3.369-1.342-3.369-1.342-.454-1.154-1.11-1.462-1.11-1.462-.908-.62.069-.608.069-.608 1.003.07 1.531 1.03 1.531 1.03.892 1.529 2.341 1.087 2.912.831.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.111-4.555-4.943 0-1.091.39-1.984 1.03-2.682-.103-.254-.447-1.27.097-2.646 0 0 .84-.269 2.75 1.026A9.564 9.564 0 0112 6.845c.85.004 1.705.115 2.504.337 1.909-1.295 2.747-1.026 2.747-1.026.546 1.376.202 2.392.1 2.646.64.698 1.028 1.591 1.028 2.682 0 3.841-2.337 4.687-4.565 4.935.359.309.678.919.678 1.852 0 1.336-.012 2.415-.012 2.743 0 .267.18.578.688.48C19.138 20.203 22 16.447 22 12.021 22 6.484 17.523 2 12 2z" />
    </svg>
  );
}

export function ProjectCard({ project, featured = false, liveProject }: { project: Project; featured?: boolean; liveProject?: LiveProject }) {
  const snapshotKey = liveProject
    ? `${liveProject.id}:${liveProject.score}:${liveProject.vote}:${liveProject.bookmarked}:${liveProject.followingCreator}:${liveProject.commentsCount}:${liveProject.recentComments.map((c) => c.id).join(",")}`
    : project.slug;
  const [voteOverride, setVoteOverride] = useState<{ key: string; vote: -1 | 0 | 1; score: number } | null>(null);
  const [bookmarkOverride, setBookmarkOverride] = useState<{ key: string; saved: boolean } | null>(null);
  const [followOverride, setFollowOverride] = useState<{ key: string; following: boolean } | null>(null);
  const [commentOverlay, setCommentOverlay] = useState<{ key: string; comments: LiveComment[]; delta: number }>({
    key: snapshotKey,
    comments: [],
    delta: 0,
  });
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [commentSubmitting, setCommentSubmitting] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [gateAction, setGateAction] = useState("");
  const pendingVoteCountRef = useRef(0);
  const { user } = useAuth();
  const pathname = usePathname() || "/explore";

  const vote = voteOverride?.key === snapshotKey ? voteOverride.vote : (liveProject?.vote ?? 0);
  const score = voteOverride?.key === snapshotKey ? voteOverride.score : (liveProject?.score ?? project.votes);
  const bookmarkedLive = bookmarkOverride?.key === snapshotKey ? bookmarkOverride.saved : (liveProject?.bookmarked ?? false);
  const followingLive = followOverride?.key === snapshotKey ? followOverride.following : (liveProject?.followingCreator ?? false);

  const baseComments = liveProject?.recentComments ?? [];
  const activeOverlayComments = commentOverlay.key === snapshotKey ? commentOverlay.comments : [];
  const comments = [...activeOverlayComments.filter((c) => !baseComments.some((b) => b.id === c.id)), ...baseComments].slice(0, 10);
  const commentCount = (liveProject?.commentsCount ?? project.comments) + (commentOverlay.key === snapshotKey ? commentOverlay.delta : 0);

  const saved = bookmarkedLive;
  const demoUrl = project.demo ? safeHttpsUrl(project.demo) : null;
  const githubUrl = project.repo ? safeGitHubRepositoryUrl(
    project.repo.startsWith("http") ? project.repo : `https://${project.repo}`
  ) : null;

  // Listen for local cross-card follow sync (e.g. following an author updates all their cards on the page)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onFollowSync = (event: Event) => {
      const detail = (event as CustomEvent<{ creatorUsername: string; following: boolean }>).detail;
      if (detail && detail.creatorUsername.toLowerCase() === project.handle.toLowerCase()) {
        setFollowOverride({ key: snapshotKey, following: detail.following });
      }
    };
    window.addEventListener("codebloom:follow-sync", onFollowSync);
    return () => window.removeEventListener("codebloom:follow-sync", onFollowSync);
  }, [project.handle, snapshotKey]);

  // Real-time multi-device sync via shared SSE hub
  useRealtime(liveProject ? `project:${liveProject.id}` : null, (eventType, data: Record<string, unknown>) => {
    if (eventType === "vote") {
      const remoteScore = typeof data.score === "number" ? data.score : undefined;
      const actorId = typeof data.actorId === "string" ? data.actorId : "";
      if (actorId && actorId === user?.id) {
        if (pendingVoteCountRef.current === 0 && remoteScore !== undefined) {
          const nextVote = data.value === 1 || data.value === -1 ? data.value : 0;
          setVoteOverride({ key: snapshotKey, vote: nextVote, score: remoteScore });
        }
        return;
      }
      if (remoteScore !== undefined) {
        setVoteOverride((prev) => ({
          key: snapshotKey,
          vote: prev?.key === snapshotKey ? prev.vote : (liveProject?.vote ?? 0),
          score: remoteScore,
        }));
      }
      return;
    }

    if (eventType === "comment" && data?.comment && typeof data.comment === "object") {
      const c = data.comment as Record<string, unknown>;
      const profiles = (c.profiles && typeof c.profiles === "object") ? (c.profiles as Record<string, unknown>) : null;
      const incomingId = String(c.id || "");
      const incomingBody = String(c.body || "");
      const incomingUsername = String(c.authorUsername || profiles?.username || "member");
      const incoming: LiveComment = {
        id: incomingId,
        body: incomingBody,
        createdAt: String(c.createdAt || c.created_at || new Date().toISOString()),
        authorName: String(c.authorName || profiles?.display_name || "CodeBloom member"),
        authorUsername: incomingUsername,
      };
      setCommentOverlay((prev) => {
        const list = prev.key === snapshotKey ? prev.comments : [];
        const delta = prev.key === snapshotKey ? prev.delta : 0;
        if (list.some((item) => item.id === incoming.id) || baseComments.some((item) => item.id === incoming.id)) {
          return prev;
        }
        const optIdx = list.findIndex(
          (item) => item.id.startsWith("opt-") && item.body === incomingBody && item.authorUsername === incomingUsername
        );
        if (optIdx !== -1) {
          const nextList = [...list];
          nextList[optIdx] = incoming;
          return { key: snapshotKey, comments: nextList, delta };
        }
        return { key: snapshotKey, comments: [incoming, ...list], delta: delta + 1 };
      });
    }
  });

  async function sendAction(payload: Record<string, unknown>) {
    try {
      const response = await fetch("/api/social", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = (await response.json()) as {
        error?: string;
        comment?: { id: string; body: string; created_at: string; profiles?: { username?: string; display_name?: string } | null };
      };
      if (!response.ok) throw new Error(result.error ?? "That action could not be saved.");
      return result;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That action could not be saved. Try again.");
      return null;
    }
  }

  async function changeVote(next: 1 | -1) {
    if (!user) {
      setGateAction(next === 1 ? "upvote this project" : "downvote this project");
      return;
    }
    if (!liveProject) return;

    const prevVote = vote;
    const prevScore = score;
    const nextVote: -1 | 0 | 1 = prevVote === next ? 0 : next;
    const delta = nextVote - prevVote;

    // Immediate optimistic update (0 ms UI latency)
    setError("");
    setVoteOverride({ key: snapshotKey, vote: nextVote, score: prevScore + delta });
    pendingVoteCountRef.current += 1;

    const result = await sendAction({
      action: "vote",
      projectId: liveProject.id,
      value: nextVote || null,
    });
    pendingVoteCountRef.current = Math.max(0, pendingVoteCountRef.current - 1);

    if (!result) {
      setVoteOverride({ key: snapshotKey, vote: prevVote, score: prevScore });
    }
  }

  async function toggleSaved() {
    if (!user) {
      setGateAction("bookmark this project");
      return;
    }
    if (!liveProject) return;

    const prevSaved = bookmarkedLive;
    const nextSaved = !prevSaved;

    // Immediate optimistic update
    setError("");
    setBookmarkOverride({ key: snapshotKey, saved: nextSaved });
    setNotice(nextSaved ? "Saved to your CodeBloom account." : "Removed from your saved projects.");

    const result = await sendAction({ action: "bookmark", projectId: liveProject.id, saved: nextSaved });
    if (!result) {
      setBookmarkOverride({ key: snapshotKey, saved: prevSaved });
      setNotice("");
    }
  }

  async function toggleFollow() {
    if (!liveProject || !user) {
      setGateAction("follow this creator");
      return;
    }

    const prevFollowing = followingLive;
    const nextFollowing = !prevFollowing;

    // Immediate optimistic update across all visible cards by this author
    setError("");
    setFollowOverride({ key: snapshotKey, following: nextFollowing });
    setNotice(nextFollowing ? `Following ${project.author}.` : `Unfollowed ${project.author}.`);
    window.dispatchEvent(
      new CustomEvent("codebloom:follow-sync", {
        detail: { creatorUsername: project.handle, following: nextFollowing },
      })
    );

    const result = await sendAction({ action: "follow", creatorUsername: project.handle, following: nextFollowing });
    if (!result) {
      setFollowOverride({ key: snapshotKey, following: prevFollowing });
      setNotice("");
      window.dispatchEvent(
        new CustomEvent("codebloom:follow-sync", {
          detail: { creatorUsername: project.handle, following: prevFollowing },
        })
      );
    }
  }

  async function addComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!liveProject || commentSubmitting) return;
    if (!user) {
      setGateAction("comment on this project");
      return;
    }
    const clean = commentText.trim();
    if (!clean) return;

    const tempId = `opt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const optimisticComment: LiveComment = {
      id: tempId,
      body: clean,
      createdAt: new Date().toISOString(),
      authorName: user.displayName || user.username || user.email || "You",
      authorUsername: user.username || "you",
    };

    // Immediate optimistic insert + clear input
    setError("");
    setCommentSubmitting(true);
    setCommentOverlay((prev) => {
      const list = prev.key === snapshotKey ? prev.comments : [];
      const delta = prev.key === snapshotKey ? prev.delta : 0;
      return { key: snapshotKey, comments: [optimisticComment, ...list], delta: delta + 1 };
    });
    setCommentText("");

    const result = await sendAction({ action: "comment", projectId: liveProject.id, body: clean });
    setCommentSubmitting(false);

    if (!result?.comment) {
      setCommentOverlay((prev) => {
        const list = prev.key === snapshotKey ? prev.comments : [];
        const delta = prev.key === snapshotKey ? prev.delta : 0;
        return {
          key: snapshotKey,
          comments: list.filter((item) => item.id !== tempId),
          delta: Math.max(0, delta - 1),
        };
      });
      setCommentText(clean);
      return;
    }

    const confirmed: LiveComment = {
      id: result.comment.id,
      body: result.comment.body,
      createdAt: result.comment.created_at,
      authorName: result.comment.profiles?.display_name ?? user.displayName ?? user.username ?? user.email ?? "You",
      authorUsername: result.comment.profiles?.username ?? user.username ?? "you",
    };

    setCommentOverlay((prev) => {
      const list = prev.key === snapshotKey ? prev.comments : [];
      const delta = prev.key === snapshotKey ? prev.delta : 0;
      if (list.some((item) => item.id === confirmed.id)) {
        return { key: snapshotKey, comments: list.filter((item) => item.id !== tempId), delta };
      }
      return {
        key: snapshotKey,
        comments: list.map((item) => (item.id === tempId ? confirmed : item)),
        delta,
      };
    });
    setNotice("Your comment was posted.");
  }

  return <article className={`project-card cb-feed-card-v2${featured ? " project-card-featured" : ""}`}>
    <aside className="cb-feed-vote-rail" aria-label={`Voting controls for ${project.name}`}>
      <div className="vote-control cb-vote-vertical">
        <button type="button" aria-label={`Upvote ${project.name}`} aria-pressed={vote === 1} className={vote === 1 ? "vote-active" : ""} onClick={() => void changeVote(1)}><ArrowUp size={16} /></button>
        <span aria-live="polite">{score}</span>
        <button type="button" aria-label={`Downvote ${project.name}`} aria-pressed={vote === -1} className={vote === -1 ? "vote-active vote-down-active" : ""} onClick={() => void changeVote(-1)}><ArrowDown size={16} /></button>
      </div>
    </aside>

    <div className="project-card-body cb-feed-card-main">
      <div className="project-title-row">
        <div className={`avatar avatar-${project.avatarTone}`}>{project.initials}</div>
        <div className="project-title-copy">
          <Link className="project-title" href={`/projects/${project.slug}`}>{project.name}</Link>
          <span className="project-author">by <Link href={`/u/${project.handle}`}>{project.author}</Link> <span className="dot-separator">·</span> {project.time}</span>
        </div>
        <span className={`status-pill status-${project.statusTone}`}><i />{project.status}</span>
        {liveProject && user?.id !== liveProject.ownerId && <button className="button button-quiet button-small follow-button" type="button" aria-pressed={followingLive} onClick={() => void toggleFollow()}>{followingLive ? <UserRoundCheck size={14} /> : <UserPlus size={14} />}{followingLive ? "Following" : "Follow"}</button>}
        <Link className="icon-button subtle" href={`/projects/${project.slug}`} aria-label={`View ${project.name} details`} title="Open project details"><MoreHorizontal size={19} /></Link>
      </div>

      <div className="cb-feed-content-split">
        <div className="cb-feed-text-col">
          <p className="project-tagline">{project.tagline}</p>
          <p className="project-description">{project.description}</p>
        </div>
        {liveProject?.media?.[0]?.url && (
          <div className="cb-feed-media-thumb">
            <ProjectArtwork project={project} imageUrl={liveProject.media[0].url} imageAlt={liveProject.media[0].altText} />
          </div>
        )}
      </div>

      <div className="project-meta-line">
        <div className="project-links-row">
          {githubUrl ? (
            <a
              className="project-github-link"
              href={githubUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`View ${project.name} source on GitHub (opens in new tab)`}
              title={githubUrl}
            >
            <GithubIcon size={12} />
              <span>{githubUrl.replace("https://github.com/", "")}</span>
            </a>
          ) : project.repo ? (
            <span className="repo-label"><span className="repo-dot">◉</span>{project.repo}</span>
          ) : null}
        </div>
        <div className="project-tags" aria-label="Technologies">{project.tags.map((tag) => <span className="tag-chip" key={tag}>{tag}</span>)}</div>
      </div>

      <div className="project-card-footer">
        <div className="engagement-actions">
          {liveProject ? <button className="engagement-link comment-toggle" type="button" aria-expanded={commentsOpen} onClick={() => setCommentsOpen((open) => !open)}><MessageCircle size={15} /><span>{commentCount} comments</span></button> : <Link className="engagement-link" href={`/projects/${project.slug}#discussion`} aria-label={`${project.comments} comments on ${project.name}`}><MessageCircle size={15} /><span>{project.comments} comments</span></Link>}
        </div>
        <div className="card-links">
          {demoUrl && (
            <a
              className="project-demo-link"
              href={demoUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Visit ${project.name} live demo (opens in new tab)`}
            >
              <ExternalLink size={12} />
              <span>Live demo</span>
            </a>
          )}
          <button type="button" className={`icon-button bookmark-button${saved ? " is-saved" : ""}`} aria-label={saved ? `Remove ${project.name} from bookmarks` : `Bookmark ${project.name}`} aria-pressed={saved} onClick={() => void toggleSaved()}><Bookmark size={17} fill={saved ? "currentColor" : "none"} /></button>
        </div>
      </div>

      {commentsOpen && liveProject && <section className="live-comments" aria-label={`Comments on ${project.name}`}><h3>Project discussion <span>{commentCount}</span></h3>{comments.length ? <ul>{comments.map((comment) => <li key={comment.id}><MarkdownRenderer content={comment.body} className="comment-body-markdown" /><small><Link href={`/u/${comment.authorUsername}`}>{comment.authorName}</Link> · {new Date(comment.createdAt).toLocaleDateString()}</small></li>)}</ul> : <p className="live-comments-empty">No comments yet. Start the conversation.</p>}<form onSubmit={(event) => void addComment(event)}><label className="sr-only" htmlFor={`comment-${liveProject.id}`}>Add a comment to {project.name}</label><textarea id={`comment-${liveProject.id}`} value={commentText} maxLength={2000} rows={2} placeholder="Share a thoughtful question or observation…" onChange={(event) => setCommentText(event.target.value)} /><button className="button button-primary button-small" type="submit" disabled={!commentText.trim() || commentSubmitting}>{commentSubmitting ? "Posting…" : <><Send size={13} /> Comment</>}</button></form></section>}
      <span className="sr-only" aria-live="polite">{notice}</span>
      {error && <p className="social-action-error" role="alert">{error}</p>}
    </div>
    <AuthGateDialog open={Boolean(gateAction)} onClose={() => setGateAction("")} action={gateAction} returnTo={pathname} />
  </article>;
}

export function FeaturedProject({ project }: { project: Project }) {
  return <div className="featured-project"><div className="featured-copy"><span className="eyebrow"><Sparkles size={13} /> FEATURED PROJECT</span><Link className="featured-title" href={`/projects/${project.slug}`}>{project.name}<span> ↗</span></Link><p>{project.tagline}</p><div className="featured-byline"><div className={`avatar avatar-${project.avatarTone}`}>{project.initials}</div><span>Built by <Link href={`/u/${project.handle}`}>{project.author}</Link></span></div><div className="featured-stats"><span><ArrowUp size={14} /> {project.votes} votes</span><span><MessageCircle size={14} /> {project.comments} comments</span></div><Link className="button button-light" href={`/projects/${project.slug}`}>Explore project <ExternalLink size={14} /></Link></div><ProjectArtwork project={project} /></div>;
}
