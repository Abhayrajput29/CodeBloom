"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import type { Project } from "@/lib/demo-data";

type CommunityContextValue = {
  projects: Project[];
  bookmarked: string[];
  publish: (input: Pick<Project, "name" | "tagline" | "description" | "tags" | "repo">) => void;
  toggleBookmark: (slug: string) => void;
};

const CommunityContext = createContext<CommunityContextValue | null>(null);

export function CommunityProvider({ children }: { children: ReactNode }) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [bookmarked, setBookmarked] = useState<string[]>([]);

  const value = useMemo<CommunityContextValue>(() => ({
    projects,
    bookmarked,
    publish(input) {
      const slug = `${input.name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-${Date.now().toString(36)}`;
      setProjects((current) => [{
        ...input, slug, author: "You", handle: "you", initials: "YO", avatarTone: "plum",
        status: "Published", statusTone: "green", votes: 0, comments: 0, time: "just now", art: "garden",
      }, ...current]);
    },
    toggleBookmark(slug) { setBookmarked((current) => current.includes(slug) ? current.filter((id) => id !== slug) : [...current, slug]); },
  }), [bookmarked, projects]);

  return <CommunityContext.Provider value={value}>{children}</CommunityContext.Provider>;
}

export function useCommunity() {
  const context = useContext(CommunityContext);
  if (!context) throw new Error("useCommunity must be used inside CommunityProvider");
  return context;
}
