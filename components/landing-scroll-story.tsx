"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Compass, GitBranch, Layers, MessageSquare, Rocket, RotateCcw, Sparkles, Users } from "lucide-react";
import { Mark, MarkerText } from "@/components/marker-text";
import TearButton from "@/components/ui/tear-button";

const AUDIENCES = [
  "Indie Makers",
  "Open-Source Contributors",
  "Student Builders",
  "Developer Teams",
] as const;

const chapters = [
  {
    number: "01",
    eyebrow: "DISCOVER / FIND YOUR NEXT SPARK",
    title: "Find the",
    titleAccent: "spark.",
    copy: "Browse real developer builds, filter by tech stack, and spot early-stage ideas looking for collaborators.",
    action: "Explore the project preview",
    href: "/explore",
    whoLabel: "FOR CURIOUS BUILDERS & CONTRIBUTORS",
    highlights: [
      { icon: Compass, text: "Filter by TypeScript, Rust, AI, CLI & design systems" },
      { icon: Sparkles, text: "Preview interactive demos & live appreciations" },
      { icon: Users, text: "Spot repos welcoming first-time contributors" },
    ],
    sceneLabel: "CHAPTER 01 / DISCOVER",
    sceneTitle: "Start with a question.",
    sceneCopy: "See what makers are shipping today — complete with stack tags, repo links, and open roles.",
    cardTitle: "The first bright idea",
    cardNote: "Signal Garden · TypeScript & Next.js",
    tags: ["TypeScript", "Next.js", "Open source"],
  },
  {
    number: "02",
    eyebrow: "EXPLORE / FOLLOW THE THINKING",
    title: "See the work in",
    titleAccent: "progress.",
    copy: "Read each project’s story, inspect the tools behind it, and follow live discussions and build notes.",
    action: "See the project stories",
    href: "/explore?q=Developer%20tools",
    whoLabel: "FOR MAKERS SHARING THE PROCESS",
    highlights: [
      { icon: Layers, text: "Share architecture notes & stack trade-offs" },
      { icon: MessageSquare, text: "Collect thoughtful feedback in project threads" },
      { icon: GitBranch, text: "Connect GitHub repos for instant collaboration" },
    ],
    sceneLabel: "CHAPTER 02 / EXPLORE",
    sceneTitle: "Look a little closer.",
    sceneCopy: "Every project card opens into a full story with stack context, votes, and active discussions.",
    cardTitle: "A closer look",
    cardNote: "Patchwork CLI · Go & Developer tools",
    tags: ["CLI", "Go", "Developer tools"],
  },
  {
    number: "03",
    eyebrow: "PARTICIPATE / GROW IT TOGETHER",
    title: "Help it",
    titleAccent: "grow.",
    copy: "Publish your own project in minutes, upvote builds you love, and message fellow makers directly.",
    action: "Create your account",
    href: "/signup",
    whoLabel: "FOR TEAMS & SOLO DEVS READY TO SHIP",
    highlights: [
      { icon: Rocket, text: "Publish builds with screenshots, tags & live links" },
      { icon: MessageSquare, text: "DM collaborators & join topic communities" },
      { icon: Sparkles, text: "Track notifications, bookmarks & votes in one hub" },
    ],
    sceneLabel: "CHAPTER 03 / GROW",
    sceneTitle: "Make room for the next step.",
    sceneCopy: "Go from a weekend prototype to a living open-source community with real contributors.",
    cardTitle: "Your next contribution",
    cardNote: "Publish, discuss, and ship together",
    tags: ["Publish", "Collaborate", "Community"],
  },
] as const;

export function LandingScrollStory({ onChapterChange }: { onChapterChange?: (chapterIndex: number) => void } = {}) {
  const storyRef = useRef<HTMLElement>(null);
  const [activeChapter, setActiveChapter] = useState(0);
  const [markerRound, setMarkerRound] = useState(0);
  const [markerDone, setMarkerDone] = useState(false);
  const activeChapterRef = useRef(0);

  const selectChapter = (index: number) => {
    if (index === activeChapterRef.current) return;
    activeChapterRef.current = index;
    setActiveChapter(index);
    onChapterChange?.(index);
  };

  useEffect(() => {
    const story = storyRef.current;
    const steps = story?.querySelectorAll<HTMLElement>("[data-story-step]");
    if (!story || !steps?.length || !("IntersectionObserver" in window)) return;
    let hasInitializedChapter = false;
    const visibleSteps = new Map<Element, number>();

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) visibleSteps.set(entry.target, entry.intersectionRatio);
          else visibleSteps.delete(entry.target);
        });

        const sorted = [...visibleSteps.entries()].sort(
          ([, firstRatio], [, secondRatio]) => secondRatio - firstRatio,
        );
        const current = sorted[0]?.[0] as HTMLElement | undefined;
        if (!current) return;

        const topRatio = sorted[0]?.[1] ?? 0;
        const runnerUpRatio = sorted[1]?.[1] ?? 0;
        if (sorted.length > 1 && topRatio - runnerUpRatio < 0.15) return;

        const stepIndex = Number(current.dataset.storyStep);
        if (Number.isInteger(stepIndex) && stepIndex >= 0 && stepIndex < chapters.length) {
          if (!hasInitializedChapter) {
            hasInitializedChapter = true;
            activeChapterRef.current = stepIndex;
            setActiveChapter(stepIndex);
            return;
          }
          if (activeChapterRef.current === stepIndex) return;

          activeChapterRef.current = stepIndex;
          setActiveChapter(stepIndex);
          onChapterChange?.(stepIndex);
        }
      },
      { rootMargin: "-30% 0px -30% 0px", threshold: [0.05, 0.2, 0.5, 0.8] },
    );

    steps.forEach((step) => observer.observe(step));
    return () => observer.disconnect();
  }, [onChapterChange]);

  return (
    <section
      className="scroll-story cb-story-redesign"
      id="about"
      aria-labelledby="scroll-story-title"
      ref={storyRef}
    >
      <div className="cb-story-shell">
        {/* Centered Editorial Header with MarkerText */}
        <header className="cb-story-hero-head">
          <span className="cb-story-eyebrow-pill">01 / WHAT CODEBLOOM DOES</span>
          <MarkerText
            key={markerRound}
            show={true}
            onDrawn={() => setMarkerDone(true)}
            className="cb-story-marker-wrap"
          >
            <h2 id="scroll-story-title" className="cb-story-main-title">
              From <Mark type="highlight" color="#f59e0b">first spark</Mark> to shared{" "}
              <Mark type="underline" color="#dc4405">momentum</Mark>.
            </h2>
            <p className="cb-story-main-lead">
              CodeBloom is an{" "}
              <Mark type="box" color="#f59e0b">open-source hub</Mark>{" "}
              for builders — publish early builds, get{" "}
              <Mark type="circle" color="#dc4405">real feedback</Mark>
              , and ship together without{" "}
              <Mark type="strike" color="#ef4444">gatekeeping</Mark>.
            </p>
          </MarkerText>
          <div className="cb-story-audience-row" aria-label="Built for">
            <span className="cb-story-audience-label">BUILT FOR</span>
            {AUDIENCES.map((role) => (
              <span key={role} className="cb-story-audience-pill">
                {role}
              </span>
            ))}
            <button
              type="button"
              className={`cb-story-replay-btn${markerDone ? " is-ready" : ""}`}
              disabled={!markerDone}
              onClick={() => {
                setMarkerDone(false);
                setMarkerRound((r) => r + 1);
              }}
            >
              <RotateCcw size={12} />
              <span>Replay marks</span>
            </button>
          </div>
        </header>

        {/* 3 Separate Detailed Tear Buttons */}
        <div className="cb-story-tear-stack" data-active-chapter={activeChapter} role="tablist" aria-label="Story chapters">
          <div data-story-step={0} className={activeChapter === 0 ? "is-active" : ""}>
            <div className="sr-only">
              <h3>{chapters[0].title} <em>{chapters[0].titleAccent}</em></h3>
              <Link href={chapters[0].href}>{chapters[0].action}</Link>
              <span className="scroll-story-mobile-preview">{chapters[0].sceneTitle}</span>
            </div>
            <TearButton
              tone="default"
              bodyWidth={480}
              stubWidth={96}
              height={132}
              icon={<Compass size={20} />}
              badge="01 / DISCOVER · FOR CONTRIBUTORS"
              label="Find the spark."
              description="Browse real developer builds, filter by tech stack, and spot early-stage ideas looking for collaborators."
              details={["TypeScript & Rust", "Live Previews", "Open Repos"]}
              stubLabel="Tear"
              confirmedLabel="Discover."
              confirmedDescription="Explore open-source builds and find your next spark."
              resetAfter={6000}
              onConfirm={() => selectChapter(0)}
            />
          </div>

          <div data-story-step={1} className={activeChapter === 1 ? "is-active" : ""}>
            <div className="sr-only">
              <h3>{chapters[1].title} <em>{chapters[1].titleAccent}</em></h3>
              <Link href={chapters[1].href}>{chapters[1].action}</Link>
              <span className="scroll-story-mobile-preview">{chapters[1].sceneTitle}</span>
            </div>
            <TearButton
              tone="muted"
              bodyWidth={480}
              stubWidth={96}
              height={132}
              icon={<Layers size={20} />}
              badge="02 / EXPLORE · FOR MAKERS"
              label="See the work in progress."
              description="Read each project’s story, inspect the tools behind it, and follow live discussions and architecture notes."
              details={["Build Notes", "Tech Stack", "Live Threads"]}
              stubLabel="Tear"
              confirmedLabel="Learn."
              confirmedDescription="Understand how real builders design and ship."
              resetAfter={6000}
              onConfirm={() => selectChapter(1)}
            />
          </div>

          <div data-story-step={2} className={activeChapter === 2 ? "is-active" : ""}>
            <div className="sr-only">
              <h3>{chapters[2].title} <em>{chapters[2].titleAccent}</em></h3>
              <Link href={chapters[2].href}>{chapters[2].action}</Link>
              <span className="scroll-story-mobile-preview">{chapters[2].sceneTitle}</span>
            </div>
            <TearButton
              tone="accent"
              bodyWidth={480}
              stubWidth={96}
              height={132}
              icon={<Rocket size={20} />}
              badge="03 / PARTICIPATE · FOR TEAMS"
              label="Help it grow."
              description="Publish your own project in minutes, upvote builds you love, and message fellow makers directly."
              details={["Publish Fast", "Upvote & Save", "Direct DMs"]}
              stubLabel="Tear"
              confirmedLabel="Collaborate."
              confirmedDescription="Turn early prototypes into shared open-source momentum."
              resetAfter={6000}
              onConfirm={() => selectChapter(2)}
            />
          </div>
        </div>

        {/* Accessible & test compatibility layer */}
        <div className="sr-only">
          <div className={`scroll-story-scene scene-${activeChapter + 1}`}>
            <div className="scroll-story-window-content" key={activeChapter}>
              <span>ILLUSTRATIVE PREVIEW</span>
              <strong>{chapters[activeChapter].cardTitle}</strong>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
