"use client";

import { useState, type FormEvent } from "react";
import { Check, ImagePlus, Send } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { MarkdownRenderer } from "@/components/markdown-renderer";
import { useRealtime } from "@/components/use-realtime";
import type { LiveProject, LiveProjectUpdate } from "@/lib/live-feed";

/* eslint-disable @next/next/no-img-element -- Signed private Storage URLs are rendered directly rather than sent through an image proxy. */

export function ProjectLiveSections({ project }: { project: LiveProject }) {
  const { user } = useAuth();
  const [updates, setUpdates] = useState(project.updates ?? []);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const isOwner = user?.id === project.ownerId;

  useRealtime(`project:${project.id}`, (eventType, data) => {
    if (eventType === "update" && data?.update && typeof data.update === "object") {
      const incoming = data.update as LiveProjectUpdate;
      setUpdates((current) => {
        if (current.some((u) => u.id === incoming.id)) return current;
        const optIdx = current.findIndex((u) => u.id.startsWith("opt-") && u.title === incoming.title);
        if (optIdx !== -1) {
          const next = [...current];
          next[optIdx] = incoming;
          return next;
        }
        return [incoming, ...current];
      });
    }
  });

  async function submitUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const cleanTitle = title.trim();
    const cleanBody = body.trim();
    if (cleanTitle.length < 3 || !cleanBody) return;

    const tempId = `opt-${Date.now()}`;
    const optimistic: LiveProjectUpdate = {
      id: tempId,
      title: cleanTitle,
      body: cleanBody,
      createdAt: new Date().toISOString(),
      authorName: user?.displayName || user?.username || "You",
      authorUsername: user?.username || "you",
    };

    setBusy(true);
    setError("");
    setNotice("");
    setUpdates((current) => [optimistic, ...current]);
    setTitle("");
    setBody("");

    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/updates`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: cleanTitle, body: cleanBody }),
      });
      const result = await response.json() as { update?: LiveProjectUpdate; error?: string };
      if (!response.ok || !result.update) throw new Error(result.error ?? "Unable to save this update.");
      setUpdates((current) => {
        if (current.some((u) => u.id === result.update!.id)) {
          return current.filter((u) => u.id !== tempId);
        }
        return current.map((u) => (u.id === tempId ? result.update! : u));
      });
      setNotice("Project update published.");
    } catch (cause) {
      setUpdates((current) => current.filter((u) => u.id !== tempId));
      setTitle(cleanTitle);
      setBody(cleanBody);
      setError(cause instanceof Error ? cause.message : "Unable to save this update.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    {project.media?.length ? <section className="project-media-section" aria-label="Project screenshots">
      <div className="section-title-row"><h2><ImagePlus size={18} /> Screenshots</h2><span className="text-muted">{project.media.length}</span></div>
      <div className="project-media-gallery">{project.media.map((item) => <figure key={item.id}><img src={item.url} alt={item.altText} loading="lazy" /><figcaption>{item.altText}</figcaption></figure>)}</div>
    </section> : null}
    <section className="project-updates-section" aria-labelledby="project-updates-heading">
      <div className="section-title-row"><h2 id="project-updates-heading">Project updates</h2><span className="text-muted">{updates.length}</span></div>
      {isOwner && <form className="project-update-form" onSubmit={(event) => void submitUpdate(event)}>
        <label>Update title<input required minLength={3} maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="What changed?" /></label>
        <label>Update details<textarea required maxLength={4000} value={body} onChange={(event) => setBody(event.target.value)} rows={4} placeholder="Share progress, decisions, or what you learned." /></label>
        {error && <p className="error-banner" role="alert">{error}</p>}
        {notice && <p className="success-banner" role="status"><Check size={15} />{notice}</p>}
        <button className="button button-primary button-small" type="submit" disabled={busy || title.trim().length < 3 || !body.trim()}>{busy ? <span className="spinner" aria-hidden="true" /> : <Send size={14} />}{busy ? "Posting…" : "Post update"}</button>
      </form>}
      {updates.length ? <ol className="project-updates-list">{updates.map((update) => <li key={update.id}><article><header><h3>{update.title}</h3><time dateTime={update.createdAt}>{new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(update.createdAt))}</time></header><MarkdownRenderer content={update.body} className="update-body-markdown" /><small>By <span>{update.authorName}</span></small></article></li>)}</ol> : <p className="project-updates-empty">{isOwner ? "Share the first milestone or development note for this project." : "The project owner has not posted updates yet."}</p>}
    </section>
  </>;
}
