"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import {
  Activity, ArrowRight, Bell, Bookmark, ChevronDown, ChevronRight,
  CircleHelp, Compass, Hash, Home, Menu, MessageCircle, Moon,
  Plus, Search, Settings, Sun, UserRound, X,
} from "lucide-react";
import { useTheme } from "@/components/theme-provider";
import { useAuth } from "@/components/auth-provider";
import { CodeBloomLogo } from "@/components/code-bloom-logo";
import { fetchJsonDeduplicated, invalidateClientFetchCache } from "@/lib/client-cache";
import { ThermalGridScene } from "@/components/thermal-grid-bg/thermal-grid-scene";
import { ToolbarExpandable, type ToolbarExpandableItem } from "@/components/ui/toolbar-expandable";
import NotificationStack, { type StackNotification } from "@/components/ui/notification-stack";
import type { NotificationItem } from "@/lib/notifications";
import type { ConversationThread } from "@/lib/messages";
import type { LiveProject } from "@/lib/live-feed";
import type { CommunityItem } from "@/lib/communities";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { tactile } from "@/components/tactile-haptics";
import { useRealtime } from "@/components/use-realtime";

const discovery = [
  { href: "/dashboard", label: "Home", icon: Home },
  { href: "/explore", label: "Explore", icon: Compass },
  { href: "/communities", label: "Communities", icon: Hash },
];

function Brand() {
  return <CodeBloomLogo variant="retreats" href="/" className="app-shell-cb-logo" />;
}

function Avatar({ initials = "AC", tone = "plum" }: { initials?: string; tone?: string }) {
  return <span className={`avatar avatar-${tone}`} aria-hidden="true">{initials}</span>;
}

function NavItem({ href, label, icon: Icon, active, dot, onNavigate }: {
  href: string; label: string; icon: typeof Home; active: boolean; dot?: boolean; onNavigate?: () => void;
}) {
  return <Link href={href} className={`nav-item${active ? " nav-item-active" : ""}`} aria-current={active ? "page" : undefined} onClick={onNavigate}>
    <Icon size={18} strokeWidth={active ? 2.2 : 1.8} /><span>{label}</span>{dot && <i className="nav-dot" aria-label="Preview activity" />}
  </Link>;
}

function ContextRail({
  gardenProjects,
  topicItems,
  isLive,
}: {
  gardenProjects: Array<{ slug: string; name: string; tags: string[]; votes: number }>;
  topicItems: Array<{ href: string; label: string; count: string }>;
  isLive: boolean;
}) {
  return (
    <aside className="context-rail" aria-label="Community highlights">
      <section className="rail-card rail-intro">
        <div className="rail-intro-badge">
          <span className="rail-badge-icon" aria-hidden="true">🌱</span>
          <span>A COMMUNITY, NOT A DIRECTORY</span>
        </div>
        <h2>Good work gets better <span className="rail-together">together.</span></h2>
        <p>Share a build, trade thoughtful feedback, and find ideas you want to build upon.</p>
        <Link className="rail-share-button" href="/publish">
          <Plus size={16} strokeWidth={2.5} /> Share your project
        </Link>
      </section>

      <section className="rail-card rail-garden-card">
        <div className="rail-heading">
          <span className="eyebrow"><span className="flame-emoji" aria-hidden="true">🔥</span> IN THE GARDEN</span>
          <Link href="/explore" aria-label="Explore community projects" className="rail-chevron">
            <ChevronRight size={16} />
          </Link>
        </div>
        <div className="rail-garden-list">
          {gardenProjects.length > 0 ? (
            gardenProjects.slice(0, 4).map((project, index) => (
              <Link className="trend-item" href={`/projects/${project.slug}`} key={project.slug}>
                <span className="trend-number">0{index + 1}</span>
                <div className="trend-content">
                  <strong className="trend-title">{project.name}</strong>
                  <div className="trend-meta">
                    <span className="trend-tag">{project.tags[0] || "open source"}</span>
                    <span className="trend-dot">·</span>
                    <span className="trend-votes"><span className="sprout-icon" aria-hidden="true">🌱</span> {project.votes}</span>
                  </div>
                </div>
              </Link>
            ))
          ) : (
            <p className="text-muted" style={{ fontSize: "12px", margin: "8px 0" }}>
              No published projects yet.
            </p>
          )}
        </div>
        <Link href="/explore" className="rail-more">
          Explore all projects <ArrowRight size={14} />
        </Link>
      </section>

      <section className="rail-card">
        <div className="rail-heading">
          <span className="eyebrow"><Activity size={13} /> GROWING TOPICS</span>
        </div>
        {topicItems.map((topic, index) => (
          <Link className="rail-topic" href={topic.href} key={topic.href}>
            <span>
              <i className={`topic-mark topic-mark-${index}`}><Hash size={12} /></i> {topic.label}
            </span>
            <small>{isLive ? topic.count : `${topic.count} preview`}</small>
          </Link>
        ))}
        <Link href="/communities" className="rail-more">
          Browse communities <ArrowRight size={14} />
        </Link>
      </section>

      <blockquote className="rail-quote">
        <span aria-hidden="true">“</span>
        <p>The best software communities make it easier to share what you learned, not just what you shipped.</p>
        <cite>THE CODEBLOOM IDEA</cite>
      </blockquote>
    </aside>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const rawPathname = usePathname() || "/";
  // Vercel ISR for `/` invokes `lambda/index` where `usePathname()` can resolve as `/index` on SSR.
  const pathname = rawPathname === "/index" || rawPathname === "/index/" ? "/" : rawPathname;
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const { user, loading: authLoading, refresh } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [toolbarActive, setToolbarActive] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [conversations, setConversations] = useState<ConversationThread[]>([]);
  const [liveGardenProjects, setLiveGardenProjects] = useState<LiveProject[]>([]);
  const [liveCommunities, setLiveCommunities] = useState<CommunityItem[]>([]);

  const publicEntry = pathname === "/" || ["/login", "/signup", "/forgot-password", "/reset-password"].includes(pathname);
  const onFeed = pathname === "/dashboard" || pathname === "/explore";
  const currentSection = pathname === "/dashboard" ? "/dashboard"
    : pathname.startsWith("/explore") ? "/explore"
    : pathname.startsWith("/communities") ? "/communities"
    : pathname.startsWith("/bookmarks") ? "/bookmarks"
    : pathname.startsWith("/notifications") ? "/notifications"
    : pathname.startsWith("/messages") ? "/messages"
    : pathname.startsWith("/publish") ? "/publish"
    : pathname.startsWith("/settings") ? "/settings"
    : "";

  useEffect(() => {
    if (publicEntry || authLoading) return;
    let active = true;

    void fetchJsonDeduplicated<{ communities?: CommunityItem[] }>("/api/communities")
      .then((data) => {
        if (active && Array.isArray(data?.communities)) {
          setLiveCommunities(data.communities);
        }
      });

    // On /dashboard or /explore, reuse the feed synced by FeedView to eliminate duplicate /api/feed Atlas queries
    if (!onFeed) {
      const gardenEndpoint = user ? "/api/feed?mode=Top" : "/api/projects";
      void fetchJsonDeduplicated<{ projects?: LiveProject[] }>(gardenEndpoint)
        .then((data) => {
          if (active && Array.isArray(data?.projects)) {
            setLiveGardenProjects(data.projects);
          }
        });
    }

    const onFeedSynced = (event: Event) => {
      const list = (event as CustomEvent<LiveProject[]>).detail;
      if (active && Array.isArray(list)) {
        setLiveGardenProjects([...list].sort((a, b) => b.score - a.score));
      }
    };
    window.addEventListener("codebloom:feed-synced", onFeedSynced);

    if (user) {
      void fetchJsonDeduplicated<{ unreadCount?: number; notifications?: NotificationItem[] }>("/api/notifications")
        .then((data) => {
          if (active && data) {
            if (data.unreadCount !== undefined) setUnreadCount(data.unreadCount);
            if (Array.isArray(data.notifications)) setNotifications(data.notifications);
          }
        });

      void fetchJsonDeduplicated<{ conversations?: ConversationThread[] }>("/api/messages")
        .then((data) => {
          if (active && Array.isArray(data?.conversations)) {
            setConversations(data.conversations);
          }
        });
    }

    return () => {
      active = false;
      window.removeEventListener("codebloom:feed-synced", onFeedSynced);
    };
  }, [user, authLoading, publicEntry, onFeed]);

  useRealtime(!publicEntry && user ? `user:${user.id}` : null, (eventType, data) => {
    if (eventType === "notification" && data?.notification && typeof data.notification === "object") {
      const incoming = data.notification as NotificationItem;
      setNotifications((prev) => {
        if (prev.some((n) => n.id === incoming.id)) return prev;
        return [incoming, ...prev].slice(0, 50);
      });
      setUnreadCount((count) => count + 1);
    }
    if (
      (eventType === "conversation_created" || eventType === "conversation_updated") &&
      data?.conversation &&
      typeof data.conversation === "object"
    ) {
      const conv = data.conversation as ConversationThread;
      setConversations((prev) => [conv, ...prev.filter((t) => t.id !== conv.id)]);
    }
    if (eventType === "message" && data?.message && typeof data.message === "object") {
      const msg = data.message as {
        conversationId: string;
        senderId: string;
        senderName: string;
        senderUsername: string;
        body: string;
        createdAt: string;
        isOwn: boolean;
      };
      const convPatch =
        data.conversation && typeof data.conversation === "object"
          ? (data.conversation as ConversationThread)
          : null;
      setConversations((prev) => {
        const existing = prev.find((t) => t.id === msg.conversationId);
        if (convPatch) {
          const merged: ConversationThread = existing
            ? {
                ...existing,
                ...convPatch,
                lastMessage: msg.body,
                lastMessageTime: msg.createdAt,
                unreadCount: msg.isOwn ? existing.unreadCount : existing.unreadCount + 1,
              }
            : convPatch;
          return [merged, ...prev.filter((t) => t.id !== msg.conversationId)];
        }
        if (existing) {
          const updated: ConversationThread = {
            ...existing,
            lastMessage: msg.body,
            lastMessageTime: msg.createdAt,
            unreadCount: msg.isOwn ? existing.unreadCount : existing.unreadCount + 1,
          };
          return [updated, ...prev.filter((t) => t.id !== msg.conversationId)];
        }
        return [
          {
            id: msg.conversationId,
            type: "direct",
            title: msg.senderName,
            memberCount: 2,
            participants: [],
            partnerId: msg.senderId,
            partnerName: msg.senderName,
            partnerUsername: msg.senderUsername,
            partnerInitials: msg.senderName.slice(0, 2).toUpperCase(),
            partnerTone: "violet",
            lastMessage: msg.body,
            lastMessageTime: msg.createdAt,
            unreadCount: msg.isOwn ? 0 : 1,
          },
          ...prev,
        ];
      });
    }
  });

  useRealtime(!publicEntry ? "feed" : null, (eventType, data) => {
    if (eventType === "vote" && typeof data.projectId === "string" && typeof data.score === "number") {
      setLiveGardenProjects((prev) =>
        prev
          .map((p) => (p.id === data.projectId ? { ...p, score: data.score as number, votes: data.score as number } : p))
          .sort((a, b) => b.score - a.score)
      );
      return;
    }
    if (eventType === "project_published" || eventType === "profile_updated") {
      const gardenEndpoint = user ? "/api/feed?mode=Top" : "/api/projects";
      fetch(gardenEndpoint, { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((resData) => {
          if (Array.isArray(resData?.projects)) {
            setLiveGardenProjects(resData.projects);
          }
        })
        .catch(() => {});
    }
  });

  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") { setMobileOpen(false); setToolbarActive(null); }
    }
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, []);

  if (publicEntry) return <>{children}</>;

  const activeUnreadCount = user ? unreadCount : 0;
  const activeNotifications = user ? notifications : [];
  const activeConversations = user ? conversations : [];

  const personalNav = [
    { href: "/bookmarks", label: "Bookmarks", icon: Bookmark },
    { href: "/notifications", label: "Activity", icon: Bell, dot: activeUnreadCount > 0 },
    { href: "/messages", label: "Messages", icon: MessageCircle },
  ];

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const term = query.trim();
    if (term) router.push(`/explore?q=${encodeURIComponent(term)}`);
  }

  async function signOut() {
    try {
      Object.keys(window.sessionStorage).forEach((k) => {
        if (k.startsWith("cb:feed:")) window.sessionStorage.removeItem(k);
      });
      invalidateClientFetchCache();
      await fetch("/api/auth/logout", { method: "POST" });
      const client = createSupabaseBrowserClient();
      await client?.auth?.signOut?.().catch(() => {});
    } catch {
      // ignore
    }
    setToolbarActive(null);
    await refresh();
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = "/";
  }

  async function markAllNotificationsRead() {
    try {
      const res = await fetch("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ all: true }),
      });
      if (res.ok) {
        setUnreadCount(0);
        setNotifications((prev) => prev.map((item) => ({ ...item, read: true })));
      }
    } catch {
      // ignore
    }
  }

  async function markNotificationDismissed(id: string) {
    setNotifications((prev) => prev.filter((item) => item.id !== id));
    setUnreadCount((count) => Math.max(0, count - 1));
    try {
      await fetch("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notificationId: id }),
      });
    } catch {
      // ignore
    }
  }

  const stackNotifications: StackNotification[] = activeNotifications.slice(0, 4).map((notif) => ({
    id: notif.id,
    app: notif.type,
    title: notif.actorName,
    body: notif.message,
    time: new Date(notif.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    icon: (
      <span className="cb-notif-stack-badge">
        <Bell size={14} />
      </span>
    ),
  }));

  const unreadMessagesCount = activeConversations.reduce((sum, item) => sum + (item.unreadCount || 0), 0);
  const userInitials = user?.email?.slice(0, 2).toUpperCase() ?? "CB";

  const toolbarItems: ToolbarExpandableItem[] = [
    {
      id: "messages",
      label: "Messages",
      badge: unreadMessagesCount > 0,
      title: <MessageCircle size={17} />,
      content: (
        <div className="cb-toolbar-panel">
          <div className="cb-toolbar-panel-head">
            <span className="cb-toolbar-panel-title">Messages</span>
            {unreadMessagesCount > 0 && (
              <span className="cb-toolbar-inline-action">{unreadMessagesCount} unread</span>
            )}
          </div>
          {activeConversations.length > 0 ? (
            <div className="cb-toolbar-list">
              {activeConversations.slice(0, 3).map((thread) => (
                <Link
                  key={thread.id}
                  href="/messages"
                  className="cb-toolbar-list-item"
                  onClick={() => setToolbarActive(null)}
                >
                  <strong>{thread.title || thread.partnerName}</strong>
                  <span>{thread.type === "group" ? `${thread.memberCount} members · ${thread.lastMessage}` : thread.lastMessage}</span>
                </Link>
              ))}
            </div>
          ) : (
            <div className="cb-toolbar-empty">No recent conversations yet.</div>
          )}
          <Link
            href="/messages"
            className="cb-toolbar-action-btn"
            onClick={() => setToolbarActive(null)}
          >
            Open Messages
          </Link>
        </div>
      ),
    },
    {
      id: "notifications",
      label: "Notifications",
      badge: activeUnreadCount > 0,
      title: <Bell size={17} />,
      content: (
        <div className="cb-toolbar-panel">
          <div className="cb-toolbar-panel-head">
            <span className="cb-toolbar-panel-title">Notifications</span>
            {activeUnreadCount > 0 && (
              <button
                type="button"
                className="cb-toolbar-inline-action"
                onClick={() => void markAllNotificationsRead()}
              >
                Mark all read
              </button>
            )}
          </div>
          {activeNotifications.length > 0 ? (
            <NotificationStack
              key={stackNotifications.map((n) => n.id).join(",")}
              notifications={stackNotifications}
              title="Recent"
              onDismiss={(id) => void markNotificationDismissed(id)}
            />
          ) : (
            <div className="cb-toolbar-empty">You&apos;re all caught up.</div>
          )}
          <Link
            href="/notifications"
            className="cb-toolbar-action-btn"
            onClick={() => setToolbarActive(null)}
          >
            View all activity
          </Link>
        </div>
      ),
    },
    {
      id: "theme",
      label: `Switch to ${theme === "dark" ? "light" : "dark"} theme`,
      title: theme === "dark" ? <Sun size={17} /> : <Moon size={17} />,
      content: (
        <div className="cb-toolbar-panel">
          <div className="cb-toolbar-panel-head">
            <span className="cb-toolbar-panel-title">Appearance</span>
          </div>
          <div className="cb-toolbar-theme-grid">
            <button
              type="button"
              className={`cb-toolbar-theme-option${theme === "dark" ? " is-selected" : ""}`}
              onClick={() => {
                if (theme !== "dark") toggleTheme();
              }}
            >
              <span>Dark</span>
              <small>Obsidian Thermal</small>
            </button>
            <button
              type="button"
              className={`cb-toolbar-theme-option${theme === "light" ? " is-selected" : ""}`}
              onClick={() => {
                if (theme !== "light") toggleTheme();
              }}
            >
              <span>Light</span>
              <small>Warm Stone</small>
            </button>
          </div>
        </div>
      ),
    },
    {
      id: "profile",
      label: user ? "Open account menu" : "Open sign-in menu",
      buttonClassName: "cb-toolbar-profile-btn",
      title: (
        <>
          <Avatar initials={userInitials} />
          <ChevronDown size={13} />
        </>
      ),
      content: (
        <div className="cb-toolbar-panel">
          <div className="cb-toolbar-profile-meta">
            <Avatar initials={userInitials} />
            <span>
              <strong>{user?.email ?? "Welcome to CodeBloom"}</strong>
              <small>{user ? "CodeBloom account" : "Browsing publicly"}</small>
            </span>
          </div>
          <div className="cb-toolbar-profile-links" role="menu">
            {user ? (
              <>
                <Link role="menuitem" href="/settings/profile" onClick={() => setToolbarActive(null)}>
                  Developer profile
                </Link>
                <Link role="menuitem" href="/settings" onClick={() => setToolbarActive(null)}>
                  Account settings
                </Link>
                <button
                  className="cb-toolbar-signout"
                  type="button"
                  role="menuitem"
                  onClick={() => void signOut()}
                >
                  Sign out
                </button>
              </>
            ) : (
              <>
                <Link role="menuitem" href="/?auth=login" onClick={() => setToolbarActive(null)}>
                  Sign in
                </Link>
                <Link role="menuitem" href="/?auth=signup" onClick={() => setToolbarActive(null)}>
                  Create account
                </Link>
              </>
            )}
          </div>
        </div>
      ),
    },
  ];

  const sidebarTopics = liveCommunities.slice(0, 3).map((comm) => ({
    href: `/communities/${comm.slug}`,
    label: comm.name,
    count: comm.memberCount >= 1000 ? `${(comm.memberCount / 1000).toFixed(1)}k` : String(comm.memberCount),
  }));

  const gardenProjects = liveGardenProjects.slice(0, 4).map((p) => ({
    slug: p.slug,
    name: p.name,
    tags: p.tags,
    votes: p.score,
  }));

  return <div className={`app-shell cb-thermal-shell${mobileOpen ? " mobile-open" : ""}`}>
    <ThermalGridScene />
    <a className="skip-link" href="#main-content">Skip to content</a>
    <header className="topbar">
      <div className="topbar-inner">
        <div className="topbar-brand"><button className="icon-button mobile-menu-button" onClick={() => setMobileOpen((open) => !open)} aria-label={mobileOpen ? "Close navigation" : "Open navigation"} aria-expanded={mobileOpen} aria-controls="primary-sidebar">{mobileOpen ? <X size={20} /> : <Menu size={20} />}</button><Brand /></div>
        <form className="global-search" role="search" onSubmit={submitSearch}><Search size={16} aria-hidden="true" /><input value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search projects, people, and topics" placeholder="Search projects, people, topics…" /><kbd aria-hidden="true">⌘ K</kbd><button type="submit" aria-label="Search"><ArrowRight size={15} /></button></form>
        <div className="topbar-actions">
          <span className="preview-indicator"><i /> {user ? "Signed in" : "Public preview"}</span>
          <ToolbarExpandable
            items={toolbarItems}
            activeId={toolbarActive}
            onActiveChange={setToolbarActive}
          />
        </div>
      </div>
    </header>
    {mobileOpen && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />}
    <div className="app-grid">
      <aside className={`left-sidebar${mobileOpen ? " left-sidebar-open" : ""}`} id="primary-sidebar">
        <span className="sidebar-label">DISCOVER</span><nav aria-label="Primary navigation">{discovery.map((item) => <NavItem key={item.href} {...item} active={currentSection === item.href} onNavigate={() => setMobileOpen(false)} />)}</nav>
        <span className="sidebar-label sidebar-label-gap">YOUR SPACE</span><nav aria-label="Personal navigation">{personalNav.map((item) => <NavItem key={item.href} {...item} active={currentSection === item.href} dot={item.dot} onNavigate={() => setMobileOpen(false)} />)}</nav>
        <Link className="share-project-link" href="/publish" onClick={() => setMobileOpen(false)}><span><Plus size={16} /></span><b>Share a project</b>{!user && <small>Preview</small>}</Link>
        <div className="sidebar-communities"><div className="sidebar-community-heading"><span className="sidebar-label">YOUR COMMUNITIES</span><Link href="/communities" aria-label="Browse communities"><Plus size={14} /></Link></div>{sidebarTopics.map((topic, index) => <Link className="sidebar-topic" href={topic.href} key={topic.href} onClick={() => setMobileOpen(false)}><span className={`topic-mark topic-mark-${index}`}><Hash size={12} /></span><span>{topic.label}</span><small>{topic.count}</small></Link>)}<Link href="/communities" className="sidebar-browse">Browse all <ArrowRight size={13} /></Link></div>
        <div className="sidebar-bottom"><Link href="/settings/profile" onClick={() => setMobileOpen(false)}><UserRound size={16} /> Developer profile</Link><Link href="/settings"><Settings size={16} /> Settings</Link><Link href="/settings#help"><CircleHelp size={16} /> Help & feedback</Link><div className="sidebar-legal"><Link href="/settings#about">About</Link><span>·</span><Link href="/settings#guidelines">Guidelines</Link><span>·</span><Link href="/settings#privacy">Privacy</Link></div><small>© 2026 CodeBloom community</small></div>
      </aside>
      <main className={`main-column${onFeed ? " main-column-feed" : ""}`} id="main-content" tabIndex={-1}><div className="main-inner">{children}{!user && <div className="mobile-preview-note"><i /> Preview interactions are not synced</div>}</div></main>
      {onFeed && <ContextRail gardenProjects={gardenProjects} topicItems={sidebarTopics} isLive={Boolean(user) || liveCommunities.length > 0} />}
    </div>
    <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
      {[
        { href: "/dashboard", label: "Home", icon: Home },
        { href: "/explore", label: "Explore", icon: Compass },
        { href: "/publish", label: "Publish", icon: Plus },
        { href: "/notifications", label: "Activity", icon: Bell, hasDot: activeUnreadCount > 0 },
        { href: "/messages", label: "Messages", icon: MessageCircle },
      ].map((item) => {
        const Icon = item.icon;
        const active = currentSection === item.href;
        return (
          <Link
            href={item.href}
            key={item.href}
            className={`mobile-nav-item ${active ? "mobile-nav-active" : ""}`}
            aria-current={active ? "page" : undefined}
            onClick={() => {
              tactile.tap();
              setMobileOpen(false);
            }}
          >
            <span className="mobile-nav-icon-wrap">
              <Icon size={19} strokeWidth={active ? 2.3 : 1.8} />
              {item.hasDot && <i className="mobile-nav-dot" aria-label="Unread activity" />}
            </span>
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  </div>;
}
