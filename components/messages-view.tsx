"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowUpRight,
  MessageCircle,
  Search,
  Send,
  Sparkles,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { PageHeading, EmptyState } from "@/components/ui/page-state";
import { InlineProgressBar } from "@/components/ui/fancy-progress-bar";
import { useAuth } from "@/components/auth-provider";
import { useRealtime } from "@/components/use-realtime";
import { fetchJsonDeduplicated } from "@/lib/client-cache";
import type {
  ChatMessage,
  ChatParticipant,
  ConversationThread,
} from "@/lib/messages";

function getRelativeTime(isoString: string): string {
  try {
    const diffMs = Date.now() - new Date(isoString).getTime();
    const diffMin = Math.floor(diffMs / 60000);
    if (diffMin < 1) return "Just now";
    if (diffMin < 60) return `${diffMin}m`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `${diffHours}h`;
    return new Date(isoString).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    });
  } catch {
    return "";
  }
}

export function MessagesView() {
  const searchParams = useSearchParams();
  const directToUser = searchParams.get("to");
  const { user } = useAuth();

  const [threads, setThreads] = useState<ConversationThread[]>([]);
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [composerText, setComposerText] = useState("");
  const [loadingThreads, setLoadingThreads] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");

  // User directory & DM / Group creation states
  const [creatorMode, setCreatorMode] = useState<"dm" | "group" | null>(null);
  const [directoryUsers, setDirectoryUsers] = useState<ChatParticipant[]>([]);
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const [userQuery, setUserQuery] = useState("");
  const [groupTitle, setGroupTitle] = useState("");
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [creatingThread, setCreatingThread] = useState(false);
  const [creatorError, setCreatorError] = useState("");

  // Add members to active group state
  const [addingMembersOpen, setAddingMembersOpen] = useState(false);
  const [addMemberSelectedIds, setAddMemberSelectedIds] = useState<string[]>([]);
  const [addingMembersBusy, setAddingMembersBusy] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useRealtime(user ? `user:${user.id}` : null, (eventType, data) => {
    if (
      (eventType === "conversation_created" || eventType === "conversation_updated") &&
      data?.conversation &&
      typeof data.conversation === "object"
    ) {
      const conv = data.conversation as ConversationThread;
      setThreads((prev) => [conv, ...prev.filter((t) => t.id !== conv.id)]);
      return;
    }

    if (eventType !== "message" || !data?.message || typeof data.message !== "object") {
      return;
    }
    const incoming = data.message as ChatMessage;
    const convPatch =
      data.conversation && typeof data.conversation === "object"
        ? (data.conversation as ConversationThread)
        : null;

    setThreads((prev) => {
      const existing = prev.find((t) => t.id === incoming.conversationId);
      if (convPatch) {
        const merged: ConversationThread = existing
          ? {
              ...existing,
              ...convPatch,
              lastMessage: incoming.body,
              lastMessageTime: incoming.createdAt,
            }
          : convPatch;
        return [merged, ...prev.filter((t) => t.id !== incoming.conversationId)];
      }
      if (existing) {
        const updated: ConversationThread = {
          ...existing,
          lastMessage: incoming.body,
          lastMessageTime: incoming.createdAt,
        };
        return [updated, ...prev.filter((t) => t.id !== incoming.conversationId)];
      }
      return [
        {
          id: incoming.conversationId,
          type: "direct",
          title: incoming.senderName,
          memberCount: 2,
          participants: [],
          partnerId: incoming.senderId === user?.id ? incoming.recipientId : incoming.senderId,
          partnerName: incoming.senderName,
          partnerUsername: incoming.senderUsername,
          partnerInitials: incoming.senderName.slice(0, 2).toUpperCase(),
          partnerTone: "violet",
          lastMessage: incoming.body,
          lastMessageTime: incoming.createdAt,
          unreadCount: incoming.isOwn ? 0 : 1,
        },
        ...prev,
      ];
    });

    if (incoming.conversationId === selectedThreadId || selectedThreadId?.startsWith("new-")) {
      setMessages((prev) => {
        if (prev.some((m) => m.id === incoming.id)) return prev;
        return [...prev, { ...incoming, isOwn: incoming.senderId === user?.id }];
      });
    }
  });

  // 1. Load threads (deduplicated with AppShell initial /api/messages fetch)
  useEffect(() => {
    let active = true;
    void fetchJsonDeduplicated<{ conversations: ConversationThread[] }>("/api/messages")
      .then((data) => {
        if (!active || !data) {
          if (active) setLoadingThreads(false);
          return;
        }
        const list = data.conversations || [];
        setThreads(list);
        setLoadingThreads(false);

        if (directToUser) {
          const found = list.find(
            (t) =>
              t.type === "direct" &&
              t.partnerUsername.toLowerCase() === directToUser.toLowerCase()
          );
          if (found) {
            setSelectedThreadId(found.id);
          } else {
            const newThread: ConversationThread = {
              id: `new-${directToUser}`,
              type: "direct",
              title: directToUser,
              memberCount: 2,
              participants: [],
              partnerId: `user-${directToUser}`,
              partnerName: directToUser,
              partnerUsername: directToUser,
              partnerInitials: directToUser.slice(0, 2).toUpperCase(),
              partnerTone: "plum",
              lastMessage: "Start a conversation…",
              lastMessageTime: new Date().toISOString(),
              unreadCount: 0,
            };
            setThreads((prev) => [newThread, ...prev]);
            setSelectedThreadId(newThread.id);
          }
        } else if (list.length > 0) {
          setSelectedThreadId((prev) => prev || list[0].id);
        }
      });

    return () => {
      active = false;
    };
  }, [directToUser]);

  // 2. Load messages for selected thread
  useEffect(() => {
    if (!selectedThreadId || selectedThreadId.startsWith("new-")) {
      return;
    }

    let active = true;
    const animId = requestAnimationFrame(() => {
      if (active) setLoadingMessages(true);
    });
    void fetch(`/api/messages?conversationId=${encodeURIComponent(selectedThreadId)}`, {
      cache: "no-store",
    })
      .then(async (res) => {
        if (!res.ok) return { messages: [] };
        return (await res.json()) as { messages: ChatMessage[] };
      })
      .then((data) => {
        if (active) {
          setMessages(data.messages || []);
          setLoadingMessages(false);
        }
      })
      .catch(() => {
        if (active) setLoadingMessages(false);
      });

    return () => {
      active = false;
      cancelAnimationFrame(animId);
    };
  }, [selectedThreadId]);

  // 3. Load user directory when DM/group/add-member panel opens
  useEffect(() => {
    if (!creatorMode && !addingMembersOpen) return;
    let active = true;
    const animId = requestAnimationFrame(() => {
      if (active) setDirectoryLoading(true);
    });
    void fetch(`/api/messages?directory=1&q=${encodeURIComponent(userQuery.trim())}`, {
      cache: "no-store",
    })
      .then(async (res) => {
        if (!res.ok) return { users: [] };
        return (await res.json()) as { users: ChatParticipant[] };
      })
      .then((data) => {
        if (active) {
          setDirectoryUsers(data.users || []);
          setDirectoryLoading(false);
        }
      })
      .catch(() => {
        if (active) setDirectoryLoading(false);
      });

    return () => {
      active = false;
      cancelAnimationFrame(animId);
    };
  }, [creatorMode, addingMembersOpen, userQuery]);

  // Scroll to bottom of message list on updates
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  function openCreator(mode: "dm" | "group") {
    setCreatorMode((prev) => (prev === mode ? null : mode));
    setCreatorError("");
    setUserQuery("");
    setGroupTitle("");
    setSelectedMemberIds([]);
    setAddingMembersOpen(false);
  }

  async function handleStartDirectChat(target: ChatParticipant) {
    setCreatingThread(true);
    setCreatorError("");
    try {
      const res = await fetch("/api/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "start_direct",
          recipient: target.username,
        }),
      });
      const body = (await res.json()) as {
        conversation?: ConversationThread;
        error?: string;
      };
      if (!res.ok || !body.conversation) {
        throw new Error(body.error ?? "Unable to open conversation.");
      }
      const conv = body.conversation;
      setThreads((prev) => [conv, ...prev.filter((t) => t.id !== conv.id)]);
      setSelectedThreadId(conv.id);
      setMessages([]);
      setCreatorMode(null);
      setUserQuery("");
    } catch (cause) {
      setCreatorError(cause instanceof Error ? cause.message : "Unable to start chat.");
    } finally {
      setCreatingThread(false);
    }
  }

  async function handleCreateGroup(e: FormEvent) {
    e.preventDefault();
    if (selectedMemberIds.length === 0 || creatingThread) return;
    setCreatingThread(true);
    setCreatorError("");
    try {
      const res = await fetch("/api/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_group",
          title: groupTitle.trim(),
          members: selectedMemberIds,
        }),
      });
      const body = (await res.json()) as {
        conversation?: ConversationThread;
        error?: string;
      };
      if (!res.ok || !body.conversation) {
        throw new Error(body.error ?? "Unable to create group chat.");
      }
      const conv = body.conversation;
      setThreads((prev) => [conv, ...prev.filter((t) => t.id !== conv.id)]);
      setSelectedThreadId(conv.id);
      setMessages([]);
      setCreatorMode(null);
      setGroupTitle("");
      setSelectedMemberIds([]);
      setUserQuery("");
    } catch (cause) {
      setCreatorError(cause instanceof Error ? cause.message : "Unable to create group.");
    } finally {
      setCreatingThread(false);
    }
  }

  async function handleAddMembersSubmit() {
    if (!activeThread || addMemberSelectedIds.length === 0 || addingMembersBusy) return;
    setAddingMembersBusy(true);
    try {
      const res = await fetch("/api/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add_members",
          conversationId: activeThread.id,
          members: addMemberSelectedIds,
        }),
      });
      const body = (await res.json()) as {
        conversation?: ConversationThread;
        error?: string;
      };
      if (!res.ok || !body.conversation) {
        throw new Error(body.error ?? "Unable to add members.");
      }
      const updated = body.conversation;
      setThreads((prev) => [updated, ...prev.filter((t) => t.id !== updated.id)]);
      setAddingMembersOpen(false);
      setAddMemberSelectedIds([]);
      setUserQuery("");
    } catch (cause) {
      setSendError(cause instanceof Error ? cause.message : "Unable to add members.");
    } finally {
      setAddingMembersBusy(false);
    }
  }

  async function handleSendMessage(e?: FormEvent) {
    if (e) e.preventDefault();
    const clean = composerText.trim();
    if (!clean || sending || !selectedThreadId) return;

    const currentThread = threads.find((t) => t.id === selectedThreadId);
    if (!currentThread) return;

    setSending(true);
    setSendError("");
    const optimisticMsg: ChatMessage = {
      id: `opt-${Date.now()}`,
      conversationId: selectedThreadId,
      senderId: user?.id || "current-user",
      senderName: user?.displayName || user?.username || "You",
      senderUsername: user?.username || "you",
      recipientId: currentThread.partnerId,
      body: clean,
      isOwn: true,
      createdAt: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, optimisticMsg]);
    setComposerText("");

    setThreads((prev) =>
      prev.map((t) =>
        t.id === selectedThreadId
          ? { ...t, lastMessage: clean, lastMessageTime: optimisticMsg.createdAt }
          : t
      )
    );

    try {
      const isVirtualNew = selectedThreadId.startsWith("new-");
      const res = await fetch("/api/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          isVirtualNew
            ? { recipient: currentThread.partnerUsername, text: clean }
            : {
                conversationId: currentThread.id,
                recipient:
                  currentThread.type === "direct" ? currentThread.partnerUsername : undefined,
                text: clean,
              }
        ),
      });

      const body = (await res.json()) as { message?: ChatMessage; error?: string };
      if (!res.ok || !body.message) {
        throw new Error(body.error ?? "Unable to send message.");
      }

      setMessages((prev) => {
        if (prev.some((m) => m.id === body.message!.id)) {
          return prev.filter((m) => m.id !== optimisticMsg.id);
        }
        return prev.map((m) => (m.id === optimisticMsg.id ? body.message! : m));
      });
      if (isVirtualNew) {
        setThreads((prev) =>
          prev.map((t) =>
            t.id === selectedThreadId ? { ...t, id: body.message!.conversationId } : t
          )
        );
        setSelectedThreadId(body.message.conversationId);
      }
    } catch (cause) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticMsg.id));
      setComposerText(clean);
      setSendError(cause instanceof Error ? cause.message : "Unable to send message.");
    } finally {
      setSending(false);
    }
  }

  const activeThread = threads.find((t) => t.id === selectedThreadId);

  const availableToAdd = useMemo(() => {
    if (!activeThread) return directoryUsers;
    const existingIds = new Set(activeThread.participants.map((p) => p.id));
    return directoryUsers.filter((u) => !existingIds.has(u.id));
  }, [activeThread, directoryUsers]);

  return (
    <section className="messages-page">
      <PageHeading
        eyebrow="YOUR WORKSPACE"
        title="Direct & Group Conversations"
        description="Real-time 1-to-1 chats and multi-member group rooms with CodeBloom builders."
      />

      <div className="messages-layout">
        {/* Left Column: Conversation List & Creator */}
        <aside className="messages-sidebar">
          <div className="messages-sidebar-header">
            <div>
              <h3>Discussions</h3>
              <span className="messages-thread-count">{threads.length} active</span>
            </div>
            <div className="messages-sidebar-actions">
              <button
                type="button"
                className={`chat-action-btn ${creatorMode === "dm" ? "chat-action-btn-active" : ""}`}
                onClick={() => openCreator("dm")}
                title="Start direct message"
              >
                <UserPlus size={13} />
                <span>DM</span>
              </button>
              <button
                type="button"
                className={`chat-action-btn ${creatorMode === "group" ? "chat-action-btn-active" : ""}`}
                onClick={() => openCreator("group")}
                title="Create group chat"
              >
                <Users size={13} />
                <span>Group</span>
              </button>
            </div>
          </div>

          {creatorMode && (
            <div className="chat-creator-panel">
              <div className="chat-creator-head">
                <strong>{creatorMode === "group" ? "New group room" : "New direct message"}</strong>
                <button
                  type="button"
                  className="chat-close-mini"
                  onClick={() => setCreatorMode(null)}
                  aria-label="Close panel"
                >
                  <X size={13} />
                </button>
              </div>

              {creatorMode === "group" && (
                <input
                  type="text"
                  className="chat-search-input"
                  placeholder="Group title (optional)"
                  value={groupTitle}
                  onChange={(e) => setGroupTitle(e.target.value)}
                  maxLength={80}
                />
              )}

              <div className="chat-search-wrap">
                <Search size={12} />
                <input
                  type="text"
                  className="chat-search-input"
                  placeholder="Search builders by @username…"
                  value={userQuery}
                  onChange={(e) => setUserQuery(e.target.value)}
                />
              </div>

              {creatorError && <p className="chat-creator-error">{creatorError}</p>}

              <div className="chat-user-picker">
                {directoryLoading ? (
                  <p className="chat-picker-empty">Searching builders…</p>
                ) : directoryUsers.length === 0 ? (
                  <p className="chat-picker-empty">No matching builders found.</p>
                ) : (
                  directoryUsers.map((person) => {
                    const isSelected = selectedMemberIds.includes(person.id);
                    return (
                      <button
                        key={person.id}
                        type="button"
                        disabled={creatingThread}
                        className={`chat-picker-row ${isSelected ? "chat-picker-row-selected" : ""}`}
                        onClick={() => {
                          if (creatorMode === "dm") {
                            void handleStartDirectChat(person);
                          } else {
                            setSelectedMemberIds((prev) =>
                              prev.includes(person.id)
                                ? prev.filter((id) => id !== person.id)
                                : [...prev, person.id]
                            );
                          }
                        }}
                      >
                        <div className="chat-picker-meta">
                          <strong>{person.displayName}</strong>
                          <span>@{person.username}</span>
                        </div>
                        {creatorMode === "group" && (
                          <span className="chat-picker-check">{isSelected ? "Added" : "+ Add"}</span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>

              {creatorMode === "group" && (
                <form onSubmit={handleCreateGroup} className="chat-creator-footer">
                  <button
                    type="submit"
                    className="button button-primary chat-create-group-btn"
                    disabled={selectedMemberIds.length === 0 || creatingThread}
                  >
                    {creatingThread
                      ? "Creating…"
                      : `Create group (${selectedMemberIds.length + 1} members)`}
                  </button>
                </form>
              )}
            </div>
          )}

          {loadingThreads ? (
            <InlineProgressBar label="Loading conversations…" />
          ) : threads.length === 0 ? (
            <div className="messages-empty-threads">
              <p>No conversations started yet.</p>
              <button
                type="button"
                className="rail-more"
                onClick={() => openCreator("dm")}
              >
                Start a DM or group chat →
              </button>
            </div>
          ) : (
            <div className="messages-thread-list">
              {threads.map((thread) => {
                const displayName = thread.title || thread.partnerName;
                return (
                  <button
                    key={thread.id}
                    type="button"
                    className={`message-thread-item ${thread.id === selectedThreadId ? "thread-item-active" : ""}`}
                    onClick={() => {
                      setSelectedThreadId(thread.id);
                      setMessages([]);
                      setAddingMembersOpen(false);
                    }}
                  >
                    <span className={`avatar avatar-${thread.partnerTone || "violet"}`}>
                      {thread.type === "group" ? <Users size={13} /> : thread.partnerInitials}
                    </span>
                    <div className="thread-item-info">
                      <div className="thread-item-top">
                        <strong>{displayName}</strong>
                        <time>{getRelativeTime(thread.lastMessageTime)}</time>
                      </div>
                      <p className="thread-snippet">
                        {thread.type === "group" ? `${thread.memberCount} members · ` : ""}
                        {thread.lastMessage}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </aside>

        {/* Right Column: Chat Box */}
        <main className="messages-main-pane">
          {activeThread ? (
            <>
              <header className="chat-header">
                <div className="chat-partner-info">
                  <span className={`avatar avatar-${activeThread.partnerTone || "violet"}`}>
                    {activeThread.type === "group" ? (
                      <Users size={15} />
                    ) : (
                      activeThread.partnerInitials
                    )}
                  </span>
                  <div>
                    <h4>{activeThread.title || activeThread.partnerName}</h4>
                    {activeThread.type === "group" ? (
                      <span className="chat-group-members-line">
                        {activeThread.memberCount} members:{" "}
                        {activeThread.participants.map((p) => `@${p.username}`).join(", ")}
                      </span>
                    ) : (
                      <Link
                        href={`/u/${activeThread.partnerUsername}`}
                        className="chat-profile-link"
                      >
                        @{activeThread.partnerUsername} <ArrowUpRight size={12} />
                      </Link>
                    )}
                  </div>
                </div>
                <div className="chat-header-actions">
                  {activeThread.type === "group" ? (
                    <button
                      type="button"
                      className="chat-action-btn"
                      onClick={() => {
                        setAddingMembersOpen((prev) => !prev);
                        setUserQuery("");
                        setAddMemberSelectedIds([]);
                      }}
                    >
                      <UserPlus size={12} />
                      <span>Add member</span>
                    </button>
                  ) : (
                    <span className="chat-secure-badge">
                      <Sparkles size={12} /> Live direct chat
                    </span>
                  )}
                </div>
              </header>

              {activeThread.type === "group" && addingMembersOpen && (
                <div className="chat-add-member-bar">
                  <div className="chat-add-member-top">
                    <input
                      type="text"
                      className="chat-search-input"
                      placeholder="Search users to add to group…"
                      value={userQuery}
                      onChange={(e) => setUserQuery(e.target.value)}
                    />
                    <button
                      type="button"
                      className="button button-primary chat-add-confirm-btn"
                      disabled={addMemberSelectedIds.length === 0 || addingMembersBusy}
                      onClick={() => void handleAddMembersSubmit()}
                    >
                      {addingMembersBusy
                        ? "Adding…"
                        : `Add (${addMemberSelectedIds.length})`}
                    </button>
                  </div>
                  <div className="chat-add-chips">
                    {availableToAdd.length === 0 ? (
                      <span className="chat-picker-empty">
                        {directoryLoading ? "Loading users…" : "No additional builders available."}
                      </span>
                    ) : (
                      availableToAdd.map((person) => {
                        const selected = addMemberSelectedIds.includes(person.id);
                        return (
                          <button
                            key={person.id}
                            type="button"
                            className={`chat-chip ${selected ? "chat-chip-active" : ""}`}
                            onClick={() =>
                              setAddMemberSelectedIds((prev) =>
                                prev.includes(person.id)
                                  ? prev.filter((id) => id !== person.id)
                                  : [...prev, person.id]
                              )
                            }
                          >
                            @{person.username}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              <div className="chat-messages-container">
                {loadingMessages ? (
                  <InlineProgressBar label="Loading message history…" />
                ) : messages.length === 0 ? (
                  <div className="chat-empty-convo">
                    <div className="chat-empty-bubble">
                      <Sparkles size={20} />
                      <p>
                        This is the start of{" "}
                        <strong>{activeThread.title || activeThread.partnerName}</strong>.
                      </p>
                      <small>
                        Messages sync instantaneously across every participant in this conversation.
                      </small>
                    </div>
                  </div>
                ) : (
                  <div className="chat-bubbles-list">
                    {messages.map((msg) => (
                      <div
                        key={msg.id}
                        className={`chat-bubble-wrap ${msg.isOwn ? "chat-bubble-own" : "chat-bubble-other"}`}
                      >
                        <div className="chat-bubble">
                          {activeThread.type === "group" && !msg.isOwn && (
                            <span className="chat-sender-label">
                              {msg.senderName} (@{msg.senderUsername})
                            </span>
                          )}
                          <p>{msg.body}</p>
                          <time className="chat-bubble-time">
                            {getRelativeTime(msg.createdAt)}
                          </time>
                        </div>
                      </div>
                    ))}
                    <div ref={messagesEndRef} />
                  </div>
                )}
              </div>

              {sendError && (
                <p className="error-banner" role="alert">
                  {sendError}
                </p>
              )}
              <form className="chat-composer" onSubmit={handleSendMessage}>
                <input
                  type="text"
                  placeholder={
                    activeThread.type === "group"
                      ? `Message ${activeThread.title}… (Press Enter to send)`
                      : `Message @${activeThread.partnerUsername}… (Press Enter to send)`
                  }
                  value={composerText}
                  onChange={(e) => setComposerText(e.target.value)}
                  className="chat-input"
                  autoFocus
                />
                <button
                  type="submit"
                  className="button button-primary chat-send-btn"
                  disabled={!composerText.trim() || sending}
                  aria-label="Send message"
                >
                  <Send size={15} />
                </button>
              </form>
            </>
          ) : (
            <div className="chat-select-prompt">
              <EmptyState
                icon={<MessageCircle size={32} />}
                title="Select or start a conversation"
                description="Choose a discussion on the left, start a 1-to-1 DM, or create a group chat with builders."
              />
            </div>
          )}
        </main>
      </div>
    </section>
  );
}
