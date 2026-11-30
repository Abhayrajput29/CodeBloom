import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { isOriginAllowed, checkRateLimit } from "@/lib/security";
import {
  addGroupMembers,
  createGroupConversation,
  getConversationMessages,
  getUserConversations,
  searchChatUsers,
  sendChatMessage,
  startDirectConversation,
} from "@/lib/messages";

export async function GET(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ conversations: [], messages: [], users: [] });
  }

  const url = new URL(request.url);
  const conversationId = url.searchParams.get("conversationId");
  const directory = url.searchParams.get("directory") === "1";

  try {
    if (directory) {
      const q = (url.searchParams.get("q") ?? "").slice(0, 60);
      const users = await searchChatUsers(user.id, q);
      return NextResponse.json({ users }, { headers: { "Cache-Control": "private, no-store" } });
    }

    if (conversationId) {
      const messages = await getConversationMessages(user.id, conversationId);
      return NextResponse.json({ messages }, { headers: { "Cache-Control": "private, no-store" } });
    }

    const conversations = await getUserConversations(user.id);
    return NextResponse.json({ conversations }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Unable to load messages." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!isOriginAllowed(request)) {
    return NextResponse.json({ error: "This request origin is not allowed." }, { status: 403 });
  }

  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in to send messages." }, { status: 401 });
  }

  const rateCheck = checkRateLimit(`msg-post:${user.id}`, 120, 60_000);
  if (!rateCheck.allowed) {
    return NextResponse.json(
      { error: "Too many messages sent. Please slow down." },
      { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSeconds) } }
    );
  }

  const actor = { name: user.displayName || user.username, username: user.username };

  try {
    const body = (await request.json().catch(() => ({}))) as {
      action?: "send" | "create_group" | "start_direct" | "add_members";
      recipient?: string;
      conversationId?: string;
      text?: string;
      title?: string;
      members?: string[];
    };

    if (body.action === "create_group") {
      const title = typeof body.title === "string" ? body.title.trim() : "";
      const members = Array.isArray(body.members)
        ? body.members.filter((m): m is string => typeof m === "string" && Boolean(m.trim()))
        : [];
      const conversation = await createGroupConversation(user.id, actor, title, members);
      return NextResponse.json({ conversation }, { status: 201 });
    }

    if (body.action === "start_direct") {
      if (!body.recipient || typeof body.recipient !== "string") {
        return NextResponse.json({ error: "Choose a user to message." }, { status: 400 });
      }
      const conversation = await startDirectConversation(user.id, actor, body.recipient);
      return NextResponse.json({ conversation }, { status: 200 });
    }

    if (body.action === "add_members") {
      if (!body.conversationId || typeof body.conversationId !== "string") {
        return NextResponse.json({ error: "Choose a group conversation." }, { status: 400 });
      }
      const members = Array.isArray(body.members)
        ? body.members.filter((m): m is string => typeof m === "string" && Boolean(m.trim()))
        : [];
      if (!members.length) {
        return NextResponse.json({ error: "Choose at least one member to add." }, { status: 400 });
      }
      const conversation = await addGroupMembers(user.id, actor, body.conversationId, members);
      return NextResponse.json({ conversation }, { status: 200 });
    }

    const target = body.conversationId || body.recipient;
    if (!target || typeof target !== "string") {
      return NextResponse.json({ error: "Choose a recipient or conversation to message." }, { status: 400 });
    }

    const cleanText = (body.text || "").trim();
    if (!cleanText || cleanText.length > 2000) {
      return NextResponse.json({ error: "Message text must be between 1 and 2,000 characters." }, { status: 400 });
    }

    const message = await sendChatMessage(user.id, actor, target, cleanText);
    return NextResponse.json({ message });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Unable to process message request.";
    const status = /not found|unavailable|not a member|at least|between 2 and 60|cannot send/i.test(message)
      ? (/unavailable/i.test(message) ? 500 : /not a member/i.test(message) ? 403 : 400)
      : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
