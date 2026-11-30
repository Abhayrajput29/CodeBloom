"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useEffect, useCallback } from "react";
import { useTheme } from "@/components/theme-provider";
import { useAuth } from "@/components/auth-provider";
import { AuthGateDialog } from "@/components/auth-gate-dialog";
import { AuthGlassDialog, type AuthDialogMode } from "@/components/auth-glass-dialog";
import dynamic from "next/dynamic";
import { LandingDiscovery } from "@/components/landing-discovery";
import { LandingScrollStory } from "@/components/landing-scroll-story";
import { LandingHeroInteractive } from "@/components/landing-hero-interactive";
import { CodeBloomLogo } from "@/components/code-bloom-logo";
import { PixelWordmark } from "@/components/pixel-wordmark";
import GlitchText from "@/components/ui/glitch-text";
import { ContinuousTabs } from "@/components/ui/continuous-tabs";
import { ExpandableProjectCard } from "@/components/expandable-project-card";
import { useRealtime } from "@/components/use-realtime";
import type { LiveProject } from "@/lib/live-feed";
import { sound } from "@/components/landing-sound";
import { tactile } from "@/components/tactile-haptics";

const ThermalGridScene = dynamic(
  () => import("@/components/thermal-grid-bg/thermal-grid-scene").then((mod) => mod.ThermalGridScene),
  {
    ssr: false,
    loading: () => <div className="cb-thermal-placeholder" aria-hidden="true" />,
  }
);

const storyHapticPatterns: VibratePattern[] = [[12], [9, 34, 9], [7, 22, 12, 22, 18]];

export function LandingPage({ liveProjects = [] }: { liveProjects?: LiveProject[] }) {
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const { user } = useAuth();
  const [liveOverrides, setLiveOverrides] = useState<LiveProject[] | null>(null);
  const projectsList = liveOverrides ?? liveProjects;

  useRealtime("feed", (eventType, data) => {
    if (eventType === "vote" && typeof data.projectId === "string" && typeof data.score === "number") {
      setLiveOverrides((prev) =>
        (prev ?? liveProjects).map((p) =>
          p.id === data.projectId ? { ...p, votes: data.score as number, score: data.score as number } : p
        )
      );
      return;
    }
    if (eventType === "project_published" || eventType === "profile_updated") {
      void fetch("/api/projects", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((body) => {
          if (Array.isArray(body?.projects)) {
            setLiveOverrides(body.projects);
          }
        })
        .catch(() => {});
    }
  });

  const activeTopics = [...new Set(projectsList.flatMap((project) => project.tags))];

  // Sound is enabled by default with interactive audio controls
  const [soundEnabled, setSoundEnabled] = useState(true);

  // Unlock Web Audio context on user's first gesture
  useEffect(() => {
    const unlockAudio = () => {
      sound.initAudio();
    };
    window.addEventListener("pointerdown", unlockAudio, { once: true });
    window.addEventListener("keydown", unlockAudio, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlockAudio);
      window.removeEventListener("keydown", unlockAudio);
    };
  }, []);

  // Auth modal dialog state (direct landing page glassmorphism modal)
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<AuthDialogMode>("login");

  // Read URL search query for ?auth=login or ?auth=signup
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const authParam = params.get("auth");
    if (authParam === "login" || authParam === "signup" || authParam === "forgot") {
      const mode = authParam as AuthDialogMode;
      const animId = requestAnimationFrame(() => {
        setAuthModalMode(mode);
        setAuthModalOpen(true);
      });
      return () => cancelAnimationFrame(animId);
    }
  }, []);

  // Auth gate dialog state
  const [gateOpen, setGateOpen] = useState(false);
  const [gateAction, setGateAction] = useState("participate in this project");
  const [gateReturnTo, setGateReturnTo] = useState("/dashboard");

  // Contact form state
  const [formName, setFormName] = useState("");
  const [formContact, setFormContact] = useState("");
  const [formTask, setFormTask] = useState("");
  const [formSubmitted, setFormSubmitted] = useState(false);

  // Dynamic header blur when scrolled + mobile nav state
  const [isScrolled, setIsScrolled] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileNavOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileNavOpen]);
  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 30);
    };
    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  // Fluid cursor-tracking coral spotlight across all interactive glassmorphic cards
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const target = (e.target as HTMLElement)?.closest?.(
        ".scroll-story-step-copy, .screen-card, .scroll-story-header, .scroll-story-stage, .scroll-story-window, .scroll-story-project-card, .works-card, .nums-stage, .num, .trail-card, .sw-formcard, .discovery-note, .hero-metric, .top, .cb-hero-btn-secondary, .btn, .scroll-story-step"
      );
      if (target) {
        const rect = target.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        (target as HTMLElement).style.setProperty("--mouse-x", `${x}px`);
        (target as HTMLElement).style.setProperty("--mouse-y", `${y}px`);
      }
    };
    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    return () => window.removeEventListener("pointermove", handlePointerMove);
  }, []);

  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".hw-root");
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    if (!root || reduceMotion || !("IntersectionObserver" in window)) return;

    const revealTargets = root.querySelectorAll<HTMLElement>(
      ".scroll-story, .sw-numbers, .works, .discovery, .sw-foot, .works-card, .num",
    );
    if (revealTargets.length === 0) return;

    root.classList.add("has-reveals");
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -5% 0px" });

    revealTargets.forEach((target) => observer.observe(target));
    return () => {
      observer.disconnect();
      root.classList.remove("has-reveals");
      revealTargets.forEach((target) => target.classList.remove("is-visible"));
    };
  }, []);

  function toggleAudio() {
    const next = sound.toggle();
    setSoundEnabled(next);
  }

  const handleStoryChapterChange = useCallback((chapterIndex: number) => {
    sound.playStoryTransition(chapterIndex);
    const pattern = storyHapticPatterns[chapterIndex];
    if (!pattern || typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;

    try {
      navigator.vibrate(pattern);
    } catch {
      // Vibration can be blocked by browser policy; the chapter transition remains visual.
    }
    tactile.playMechanicalImpulse("story");
  }, []);

  function handleProtectedAction(actionName: string, destination: string) {
    if (user) {
      router.push(destination);
    } else {
      setGateAction(actionName);
      setGateReturnTo(destination);
      setAuthModalMode("login");
      setAuthModalOpen(true);
    }
  }

  function handleTactileClick(event: React.MouseEvent<HTMLDivElement>) {
    if (!(event.target instanceof Element)) return;
    const control = event.target.closest<HTMLElement>(
      'a[href], button, input[type="button"], input[type="submit"], summary, [role="button"]',
    );
    if (!control || control.matches(":disabled, [aria-disabled='true']")) return;

    sound.playClick();
    if (event.detail > 0 && typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      try {
        navigator.vibrate(8);
      } catch {
        // Haptic APIs can be blocked by browser policy
      }
    }
    tactile.trigger("light");
  }

  function handleSubmitBrief(e: React.FormEvent) {
    e.preventDefault();
    sound.playSuccess();
    setFormSubmitted(true);
  }

  return (
    <div className="hw-root cb-thermal-theme" onClickCapture={handleTactileClick}>
      <ThermalGridScene />
      <a className="skip-link" href="#content">Skip to content</a>
      {/* SVG Icon Symbols matching helloworlddsgn.com */}
      <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
        <symbol id="i-ne" viewBox="0 0 24 24">
          <path d="M7 17 17 7M8 7h9v9" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </symbol>
        <symbol id="i-right" viewBox="0 0 24 24">
          <path d="M4 12h15M13 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </symbol>
        <symbol id="i-down" viewBox="0 0 24 24">
          <path d="M12 4v15M6 13l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </symbol>
      </svg>

      {/* ============================================================ */}
      {/* 2. TOP CHROME NAVIGATION                                     */}
      {/* ============================================================ */}
      <header className={`top ${isScrolled ? "is-scrolled" : ""}`}>
        <CodeBloomLogo variant="retreats" />

        <div className="cb-thermal-nav">
          <ContinuousTabs
            defaultActiveId="features"
            tabs={[
              { id: "features", label: "Features", href: "#about" },
              { id: "projects", label: "Projects", href: "#work" },
              { id: "topics", label: "Topics", href: "#trails" },
              { id: "faqs", label: "FAQs", href: "#discovery-faq-title" },
              {
                id: "sound",
                label: soundEnabled ? "Sound On" : "Sound Off",
                ariaPressed: soundEnabled,
                ariaLabel: soundEnabled
                  ? "Turn landing and story sounds off"
                  : "Turn landing and story sounds on",
                onClick: toggleAudio,
                render: () => (
                  <>
                    <span className="snd-bars" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                      <i />
                    </span>
                    <span>{soundEnabled ? "Sound On" : "Sound Off"}</span>
                  </>
                ),
              },
              {
                id: "theme",
                label: theme === "dark" ? "Light" : "Dark",
                ariaLabel: `Switch to ${theme === "dark" ? "light" : "dark"} theme`,
                onClick: () => {
                  sound.playThemeSwitch(theme !== "dark");
                  toggleTheme();
                },
              },
            ]}
          />
        </div>

        <div className="cb-thermal-nav-right">
          {user ? (
            <Link href="/dashboard" className="cb-thermal-login-btn">
              Dashboard
            </Link>
          ) : (
            <Link
              href="/login"
              aria-label="Sign in"
              className="cb-thermal-login-btn"
              onClick={(e) => {
                e.preventDefault();
                setAuthModalMode("login");
                setAuthModalOpen(true);
              }}
            >
              Login
            </Link>
          )}
          <button
            type="button"
            className="cb-thermal-mobile-toggle"
            aria-expanded={mobileNavOpen}
            aria-controls="cb-thermal-mobile-menu"
            aria-label={mobileNavOpen ? "Close navigation menu" : "Open navigation menu"}
            onClick={() => setMobileNavOpen((prev) => !prev)}
          >
            <span aria-hidden="true">{mobileNavOpen ? "✕" : "☰"}</span>
          </button>
        </div>
      </header>

      {mobileNavOpen && (
        <nav
          id="cb-thermal-mobile-menu"
          className="cb-thermal-mobile-drawer"
          aria-label="Mobile navigation"
        >
          <a href="#about" onClick={() => setMobileNavOpen(false)}>Features</a>
          <a href="#work" onClick={() => setMobileNavOpen(false)}>Projects</a>
          <a href="#trails" onClick={() => setMobileNavOpen(false)}>Topics</a>
          <a href="#discovery-faq-title" onClick={() => setMobileNavOpen(false)}>FAQs</a>
          <button
            type="button"
            className="cb-thermal-nav-sound"
            aria-pressed={soundEnabled}
            onClick={() => {
              toggleAudio();
            }}
          >
            <span className="snd-bars" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </span>
            <span>{soundEnabled ? "Sound On" : "Sound Off"}</span>
          </button>
          <button
            type="button"
            className="cb-thermal-nav-theme"
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
            onClick={() => {
              sound.playThemeSwitch(theme !== "dark");
              toggleTheme();
              setMobileNavOpen(false);
            }}
          >
            <span>{theme === "dark" ? "Light theme" : "Dark theme"}</span>
          </button>
        </nav>
      )}

      <LandingHeroInteractive
        onStartJourney={() => {
          if (user) {
            router.push("/dashboard");
          } else {
            setAuthModalMode("signup");
            setAuthModalOpen(true);
          }
        }}
      />
      {/* ============================================================ */}
      {/* 3. RETRO INTRO / STORY MONITOR STAGE                         */}
      {/* ============================================================ */}
      <div className="story-hero-stage">
        <div className="screen-card">
          <p className="screen-prompt">{"// INITIALIZE CODEBLOOM PROTOCOL"}</p>
          <h1 className="screen-title">
            <GlitchText
              text="Every great project starts with an idea."
              suffix={<span className="caret">_</span>}
              trigger="idle"
              intensity="medium"
              accent="#dc4405"
            />
          </h1>
          <p className="screen-sub">
            Welcome to <strong>CodeBloom</strong> — where developers turn ideas into something bigger, together.
          </p>

          <div className="screen-actions">
            <Link
              href="/signup"
              className="btn"
              onClick={(e) => {
                e.preventDefault();
                setAuthModalMode("signup");
                setAuthModalOpen(true);
              }}
            >
              <span>Create your account</span>
              <svg className="ico" aria-hidden="true">
                <use href="#i-right" />
              </svg>
            </Link>

            <Link href="/explore" className="btn btn-outline">
              <span>Explore as a guest</span>
            </Link>
          </div>
        </div>
      </div>

      {/* ============================================================ */}
      {/* 4. SWISS EDITORIAL SHEET (.content)                          */}
      {/*    ONE 12-column grid (.sw-grid) with consistent alignment  */}
      {/* ============================================================ */}
      <div className="content" id="content">
        {/* ========================================================== */}
        {/* SECTION (01) ABOUT CODEBLOOM                               */}
        {/* ========================================================== */}
        <LandingScrollStory onChapterChange={handleStoryChapterChange} />

        {/* ========================================================== */}
        {/* SECTION (02) LIVE PLATFORM INVENTORY                       */}
        {/* ========================================================== */}
        <section className="sw-numbers" id="numbers" aria-labelledby="nums-title">
          <div className="nums-stage">
            <div className="nums-track">
              <div className="nums-intro">
                <p className="sw-label">
                  <span>(02)</span> Live in the garden
                </p>
                <h2 className="nums-title" id="nums-title">
                  Start<br />exploring.
                </h2>
                <p className="nums-disclosure">Genuine published project and topic totals synced from MongoDB.</p>
              </div>

              <div className="num">
                <span className="num-i">01</span>
                <b>{projectsList.length}</b>
                <span className="num-l">published {projectsList.length === 1 ? "project" : "projects"}</span>
              </div>
              <div className="num">
                <span className="num-i">02</span>
                <b>{activeTopics.length}</b>
                <span className="num-l">active {activeTopics.length === 1 ? "topic" : "topics"}</span>
              </div>
            </div>
          </div>
        </section>

        {/* ========================================================== */}
        {/* SECTION (03) WORKS TUNNEL / EXPLORE PROJECTS               */}
        {/* ========================================================== */}
        <section className="works" id="work" aria-labelledby="work-title">
          <div className="works-stage">
            <header className="works-header">
              <p className="works-note">
                <span>(03)</span> Explore Projects
              </p>
              <h2 className="works-title" id="work-title">
                Ideas worth building.
              </h2>
              <p className="works-sub">Genuine open-source builds published by developers on CodeBloom</p>
              <Link className="btn works-btn" href="/explore">
                <span>Explore all projects</span>
                <svg className="ico" aria-hidden="true">
                  <use href="#i-right" />
                </svg>
              </Link>
            </header>

            {/* Architectural Split-Rail Bento Grid with Expandable Project Cards */}
            <div className="cb-bento-works">
              {projectsList.length > 0 ? (
                projectsList.slice(0, 7).map((project: LiveProject, index: number) => (
                  <ExpandableProjectCard
                    key={project.slug}
                    project={project}
                    index={index}
                    imageSrc={project.media?.[0]?.url}
                    onContribute={(p) =>
                      handleProtectedAction(`contribute to ${p.name}`, `/projects/${p.slug}`)
                    }
                  />
                ))
              ) : (
                <div className="cb-work-card" style={{ padding: "32px", textAlign: "center" }}>
                  <p style={{ margin: 0, opacity: 0.85 }}>No published projects yet. Sign in to publish the first project in the garden.</p>
                </div>
              )}
            </div>
          </div>
        </section>

        <LandingDiscovery liveProjects={projectsList} />

        {/* ========================================================== */}
        {/* SECTION (05) JOIN THE COMMUNITY / CONTACT                  */}
        {/* ========================================================== */}
        <footer className="sw sw-foot" id="contact" aria-labelledby="cta-title">
          <header className="sw-head sw-grid">
            <p className="sw-label">
              <span>(05)</span> Join the Community
            </p>
            <p className="sw-label sw-r">open to developers and collaborators</p>
          </header>

          <h2 className="sw-big sw-grid" id="cta-title">
            <span className="ln c1">Let’s build</span>
            <span className="ln c4">something together?</span>
          </h2>

          {/* Swiss Links List */}
          <ul className="sw-links">
            <li>
              <a className="sw-grid" href="mailto:contact@codebloom.dev">
                <span className="sw-label">01</span>
                <b>Email</b>
                <span className="sw-note">contact@codebloom.dev</span>
                <svg className="ico" aria-hidden="true">
                  <use href="#i-ne" />
                </svg>
              </a>
            </li>
            <li>
              <a
                className="sw-grid"
                href="https://github.com/Abhayrajput29/CodeBloom"
                target="_blank"
                rel="noopener noreferrer"
              >
                <span className="sw-label">02</span>
                <b>GitHub</b>
                <span className="sw-note">CodeBloom on GitHub</span>
                <svg className="ico" aria-hidden="true">
                  <use href="#i-ne" />
                </svg>
              </a>
            </li>
            <li>
              <Link className="sw-grid" href="/explore">
                <span className="sw-label">03</span>
                <b>Explore</b>
                <span className="sw-note">browse published builds</span>
                <svg className="ico" aria-hidden="true">
                  <use href="#i-ne" />
                </svg>
              </Link>
            </li>
            <li>
              <Link
                className="sw-grid"
                href="/signup"
                onClick={(e) => {
                  e.preventDefault();
                  setAuthModalMode("signup");
                  setAuthModalOpen(true);
                }}
              >
                <span className="sw-label">04</span>
                <b>Create account</b>
                <span className="sw-note">join the community</span>
                <svg className="ico" aria-hidden="true">
                  <use href="#i-ne" />
                </svg>
              </Link>
            </li>
          </ul>

          {/* Contact / Project Brief Form Card */}
          <div className="sw-formwrap">
            <form className="sw-formcard" id="brief" onSubmit={handleSubmitBrief} aria-labelledby="form-title">
              <p className="f-sub">Open to developers, maintainers &amp; tinkerers</p>
              <h3 id="form-title">
                <span className="ln">
                  Tell us about <span className="w2">your project</span>
                </span>
              </h3>

              {formSubmitted ? (
                <div style={{ textAlign: "center", padding: "30px 0" }}>
                  <h4 style={{ fontSize: "28px", margin: "0 0 10px" }}>Preview complete</h4>
                  <p style={{ opacity: 0.9 }}>
                    Thanks for trying the form, <strong>{formName || "builder"}</strong>. This demo did not send or save your details.
                  </p>
                </div>
              ) : (
                <div className="sw-fields">
                  <p className="form-preview-note" role="note">Local preview only — nothing you enter here is sent or saved.</p>
                  <label>
                    <span>Name *</span>
                    <input
                      type="text"
                      name="name"
                      autoComplete="name"
                      suppressHydrationWarning
                      required
                      placeholder="Your Name *"
                      value={formName}
                      onChange={(e) => setFormName(e.target.value)}
                    />
                  </label>
                  <label>
                    <span>Telegram / GitHub / Email *</span>
                    <input
                      type="text"
                      name="contact"
                      required
                      suppressHydrationWarning
                      placeholder="Telegram / GitHub / Email *"
                      value={formContact}
                      onChange={(e) => setFormContact(e.target.value)}
                    />
                  </label>
                  <label className="f-wide">
                    <span>Task or Project Idea</span>
                    <textarea
                      name="task"
                      rows={3}
                      placeholder="What are you building? Looking for collaborators or open-source contributors?"
                      value={formTask}
                      onChange={(e) => setFormTask(e.target.value)}
                    />
                  </label>
                  <button className="btn btn-ink" type="submit">
                    <span>Preview the form</span>
                    <svg className="ico" aria-hidden="true">
                      <use href="#i-right" />
                    </svg>
                  </button>
                </div>
              )}
            </form>
          </div>

          <div className="sw-end sw-grid">
            <p className="sw-label">© 2026 CodeBloom</p>
            <button className="sw-replay" id="back-to-top" type="button" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>
              <span>Back to top ↑</span>
            </button>
          </div>

          <PixelWordmark />
        </footer>
      </div>

      {/* Auth Gate Dialog for Protected Actions */}
      <AuthGateDialog
        open={gateOpen}
        onClose={() => setGateOpen(false)}
        action={gateAction}
        returnTo={gateReturnTo}
      />

      {/* Glassmorphic Auth Dialog (Direct on Landing Page) */}
      <AuthGlassDialog
        open={authModalOpen}
        onClose={() => {
          setAuthModalOpen(false);
          if (typeof window !== "undefined" && window.location.search.includes("auth=")) {
            window.history.replaceState(null, "", window.location.pathname);
          }
        }}
        initialMode={authModalMode}
        next={gateReturnTo}
        actionMessage={gateAction !== "participate in this project" ? gateAction : undefined}
      />
    </div>
  );
}
