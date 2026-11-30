import { isMongoConfigured } from "@/lib/mongodb/client";
import {
  getConversationsCollection,
  getMessagesCollection,
  getUsersCollection,
  type ConversationDoc,
} from "@/lib/mongodb/collections";
import { broadcastRealtimeEvent } from "@/lib/realtime/events";
import { addNotification } from "@/lib/notifications";

export interface ChatParticipant {
  id: string;
  username: string;
  displayName: string;
  role?: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  senderUsername: string;
  recipientId: string;
  body: string;
  isOwn: boolean;
  createdAt: string;
}

export interface ConversationThread {
  id: string;
  type: "direct" | "group";
  title: string;
  memberCount: number;
  participants: Array<{ id: string; username: string; displayName: string }>;
  partnerId: string;
  partnerName: string;
  partnerUsername: string;
  partnerInitials: string;
  partnerTone: string;
  lastMessage: string;
  lastMessageTime: string;
  unreadCount: number;
}

const TONES = ["violet", "plum", "blue", "pink"] as const;

function pickTone(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return TONES[Math.abs(hash) % TONES.length];
}

function mapConversationToThread(doc: ConversationDoc, viewerId: string): ConversationThread {
  const type = doc.type === "group" || doc.participants.length > 2 ? "group" : "direct";
  const details = doc.participantDetails || [];

  if (type === "group") {
    const groupTitle =
      doc.title?.trim() ||
      details
        .filter((p) => p.id !== viewerId)
        .map((p) => p.displayName || p.username)
        .slice(0, 3)
        .join(", ") ||
      "Group chat";
    const initials = groupTitle
      .split(/\s+/)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "GR";

    return {
      id: doc.id,
      type: "group",
      title: groupTitle,
      memberCount: doc.participants.length,
      participants: details,
      partnerId: doc.id,
      partnerName: groupTitle,
      partnerUsername: `${doc.participants.length} members`,
      partnerInitials: initials,
      partnerTone: pickTone(doc.id),
      lastMessage: doc.lastMessageSnippet,
      lastMessageTime: doc.lastMessageAt,
      unreadCount: 0,
    };
  }

  const partner = details.find((p) => p.id !== viewerId) || details[0];
  const displayName = partner?.displayName || partner?.username || "CodeBloom user";
  const initials = displayName
    .split(/\s+/)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase() || "CB";

  return {
    id: doc.id,
    type: "direct",
    title: displayName,
    memberCount: doc.participants.length,
    participants: details,
    partnerId: partner?.id || "",
    partnerName: displayName,
    partnerUsername: partner?.username || "user",
    partnerInitials: initials,
    partnerTone: pickTone(partner?.id || doc.id),
    lastMessage: doc.lastMessageSnippet,
    lastMessageTime: doc.lastMessageAt,
    unreadCount: 0,
  };
}

async function resolveTargetUsers(targets: string[], excludeUserId?: string): Promise<ChatParticipant[]> {
  const usersCollection = await getUsersCollection();
  const normalized = [
    ...new Set(
      targets
        .map((t) => t.replace(/^@/, "").trim())
        .filter(Boolean)
    ),
  ];
  if (!normalized.length) return [];

  const lowerTargets = normalized.map((t) => t.toLowerCase());
  const docs = await usersCollection
    .find(
      {
        $or: [
          { usernameNormalized: { $in: lowerTargets } },
          { id: { $in: normalized } },
          { _id: { $in: normalized } },
        ],
      },
      { projection: { id: 1, _id: 1, username: 1, displayName: 1, role: 1 } }
    )
    .toArray();

  const seen = new Set<string>();
  const resolved: ChatParticipant[] = [];
  for (const doc of docs) {
    const uid = doc.id || doc._id;
    if (excludeUserId && uid === excludeUserId) continue;
    if (seen.has(uid)) continue;
    seen.add(uid);
    resolved.push({
      id: uid,
      username: doc.username,
      displayName: doc.displayName || doc.username,
      role: doc.role,
    });
  }
  return resolved;
}

export async function searchChatUsers(currentUserId: string, query = ""): Promise<ChatParticipant[]> {
  if (!isMongoConfigured()) return [];

  try {
    const usersCollection = await getUsersCollection();
    const clean = query.replace(/^@/, "").trim();
    const filter: Record<string, unknown> = {
      id: { $ne: currentUserId },
    };

    if (clean) {
      const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const prefixRegex = new RegExp(`^${escaped}`, "i");
      const containsRegex = new RegExp(escaped, "i");
      filter.$or = [{ usernameNormalized: prefixRegex }, { displayName: containsRegex }];
    }

    const docs = await usersCollection
      .find(filter, { projection: { id: 1, _id: 1, username: 1, displayName: 1, role: 1 } })
      .limit(20)
      .toArray();

    return docs.map((d) => ({
      id: d.id || d._id,
      username: d.username,
      displayName: d.displayName || d.username,
      ...(d.role ? { role: d.role } : {}),
    }));
  } catch {
    return [];
  }
}

export async function getUserConversations(userId: string): Promise<ConversationThread[]> {
  if (!isMongoConfigured()) return [];

  try {
    const convCollection = await getConversationsCollection();
    const docs = await convCollection.find({ participants: userId }).sort({ lastMessageAt: -1 }).limit(50).toArray();
    return docs.map((doc) => mapConversationToThread(doc, userId));
  } catch {
    return [];
  }
}

export async function getConversationMessages(userId: string, conversationId: string): Promise<ChatMessage[]> {
  if (!isMongoConfigured()) return [];

  try {
    const convCollection = await getConversationsCollection();
    const conversation = await convCollection.findOne({ id: conversationId, participants: userId });
    if (!conversation) {
      return [];
    }

    const msgCollection = await getMessagesCollection();
    const docs = await msgCollection.find({ conversationId }).sort({ createdAt: 1 }).limit(150).toArray();
    return docs.map((doc) => ({
      id: doc.id,
      conversationId: doc.conversationId,
      senderId: doc.senderId,
      senderName: doc.senderName,
      senderUsername: doc.senderUsername,
      recipientId: doc.recipientId,
      body: doc.body,
      isOwn: doc.senderId === userId,
      createdAt: doc.createdAt,
    }));
  } catch {
    return [];
  }
}

export async function startDirectConversation(
  userId: string,
  sender: { name: string; username: string },
  recipientTarget: string
): Promise<ConversationThread> {
  if (!isMongoConfigured()) {
    throw new Error("Messaging service is unavailable.");
  }

  const resolved = await resolveTargetUsers([recipientTarget], userId);
  const partner = resolved[0];
  if (!partner) {
    throw new Error("Recipient user was not found.");
  }

  const convCollection = await getConversationsCollection();
  const participants = [userId, partner.id].sort();
  const canonicalId = `conv-${participants.join("_")}`;
  const existing = await convCollection.findOne({
    $or: [
      { id: canonicalId },
      { type: { $ne: "group" }, participants: { $all: participants, $size: 2 } },
    ],
  });

  if (existing) {
    return mapConversationToThread(existing, userId);
  }

  const now = new Date().toISOString();
  const doc: ConversationDoc = {
    _id: canonicalId,
    id: canonicalId,
    type: "direct",
    createdBy: userId,
    participants,
    participantDetails: [
      { id: userId, username: sender.username, displayName: sender.name },
      { id: partner.id, username: partner.username, displayName: partner.displayName },
    ],
    lastMessageSnippet: "Conversation started",
    lastMessageAt: now,
    createdAt: now,
  };

  try {
    await convCollection.insertOne(doc);
  } catch (err) {
    if ((err as { code?: number })?.code !== 11000) throw err;
    const raced = await convCollection.findOne({ id: canonicalId });
    if (raced) return mapConversationToThread(raced, userId);
  }

  for (const pid of participants) {
    broadcastRealtimeEvent(`user:${pid}`, "conversation_created", {
      conversation: mapConversationToThread(doc, pid),
    });
  }

  return mapConversationToThread(doc, userId);
}

export async function createGroupConversation(
  userId: string,
  creator: { name: string; username: string },
  rawTitle: string,
  memberTargets: string[]
): Promise<ConversationThread> {
  if (!isMongoConfigured()) {
    throw new Error("Messaging service is unavailable.");
  }

  const title = rawTitle.trim();
  if (title.length < 2 || title.length > 60) {
    throw new Error("Group name must be between 2 and 60 characters.");
  }

  const members = await resolveTargetUsers(memberTargets, userId);
  if (members.length < 1) {
    throw new Error("Choose at least one registered member to create a group.");
  }

  const now = new Date().toISOString();
  const groupId = `conv-grp-${crypto.randomUUID()}`;
  const participantDetails = [
    { id: userId, username: creator.username, displayName: creator.name },
    ...members.map((m) => ({ id: m.id, username: m.username, displayName: m.displayName })),
  ];
  const participants = participantDetails.map((p) => p.id);

  const doc: ConversationDoc = {
    _id: groupId,
    id: groupId,
    type: "group",
    title,
    createdBy: userId,
    participants,
    participantDetails,
    lastMessageSnippet: `${creator.name} created group "${title}"`,
    lastMessageAt: now,
    createdAt: now,
  };

  const convCollection = await getConversationsCollection();
  await convCollection.insertOne(doc);

  for (const pid of participants) {
    broadcastRealtimeEvent(`user:${pid}`, "conversation_created", {
      conversation: mapConversationToThread(doc, pid),
    });
    if (pid !== userId) {
      void addNotification(
        pid,
        {
          type: "update",
          actorName: creator.name,
          actorUsername: creator.username,
          message: `added you to the group chat "${title}".`,
        },
        userId
      ).catch(() => {});
    }
  }

  return mapConversationToThread(doc, userId);
}

export async function addGroupMembers(
  userId: string,
  actor: { name: string; username: string },
  conversationId: string,
  memberTargets: string[]
): Promise<ConversationThread> {
  if (!isMongoConfigured()) {
    throw new Error("Messaging service is unavailable.");
  }

  const convCollection = await getConversationsCollection();
  const existing = await convCollection.findOne({ id: conversationId, participants: userId });
  if (!existing) {
    throw new Error("Group conversation not found.");
  }
  if (existing.type !== "group" && existing.participants.length <= 2) {
    throw new Error("Members can only be added to group conversations.");
  }

  const candidates = await resolveTargetUsers(memberTargets, userId);
  const existingIds = new Set(existing.participants);
  const newMembers = candidates.filter((c) => !existingIds.has(c.id));
  if (!newMembers.length) {
    return mapConversationToThread(existing, userId);
  }

  const nextParticipants = [...existing.participants, ...newMembers.map((m) => m.id)];
  const nextDetails = [
    ...existing.participantDetails,
    ...newMembers.map((m) => ({ id: m.id, username: m.username, displayName: m.displayName })),
  ];
  const now = new Date().toISOString();
  const snippet = `${actor.name} added ${newMembers.map((m) => `@${m.username}`).join(", ")}`;

  const updated = await convCollection.findOneAndUpdate(
    { id: conversationId },
    {
      $set: {
        type: "group",
        participants: nextParticipants,
        participantDetails: nextDetails,
        lastMessageSnippet: snippet,
        lastMessageAt: now,
      },
    },
    { returnDocument: "after" }
  );

  const finalDoc = updated ?? { ...existing, participants: nextParticipants, participantDetails: nextDetails, lastMessageSnippet: snippet, lastMessageAt: now };

  for (const pid of finalDoc.participants) {
    broadcastRealtimeEvent(`user:${pid}`, "conversation_updated", {
      conversation: mapConversationToThread(finalDoc, pid),
    });
  }
  for (const member of newMembers) {
    void addNotification(
      member.id,
      {
        type: "update",
        actorName: actor.name,
        actorUsername: actor.username,
        message: `added you to "${finalDoc.title || "a group chat"}".`,
      },
      userId
    ).catch(() => {});
  }

  return mapConversationToThread(finalDoc, userId);
}

export async function sendChatMessage(
  userId: string,
  sender: { name: string; username: string },
  recipientTarget: string,
  text: string
): Promise<ChatMessage> {
  if (!isMongoConfigured()) {
    throw new Error("Messaging service is unavailable.");
  }

  const convCollection = await getConversationsCollection();
  const msgCollection = await getMessagesCollection();

  let conversation = await convCollection.findOne({ id: recipientTarget });
  if (conversation) {
    if (!conversation.participants.includes(userId)) {
      throw new Error("You are not a member of this conversation.");
    }
  } else {
    // Target is a username or user ID -> resolve/create canonical 1-to-1 conversation
    const resolved = await resolveTargetUsers([recipientTarget], userId);
    const partner = resolved[0];
    if (!partner) {
      throw new Error("Recipient user was not found.");
    }
    const participants = [userId, partner.id].sort();
    const canonicalId = `conv-${participants.join("_")}`;
    conversation = await convCollection.findOne({
      $or: [
        { id: canonicalId },
        { type: { $ne: "group" }, participants: { $all: participants, $size: 2 } },
      ],
    });

    if (!conversation) {
      const now = new Date().toISOString();
      const newDoc: ConversationDoc = {
        _id: canonicalId,
        id: canonicalId,
        type: "direct",
        createdBy: userId,
        participants,
        participantDetails: [
          { id: userId, username: sender.username, displayName: sender.name },
          { id: partner.id, username: partner.username, displayName: partner.displayName },
        ],
        lastMessageSnippet: text,
        lastMessageAt: now,
        createdAt: now,
      };
      try {
        await convCollection.insertOne(newDoc);
        conversation = newDoc;
      } catch (err) {
        if ((err as { code?: number })?.code === 11000) {
          conversation = await convCollection.findOne({ id: canonicalId });
        } else {
          throw err;
        }
      }
    }
  }

  if (!conversation) {
    throw new Error("Unable to resolve conversation.");
  }

  const now = new Date().toISOString();
  const otherParticipants = conversation.participants.filter((id) => id !== userId);
  const primaryRecipientId = otherParticipants[0] ?? userId;
  const primaryDetail = conversation.participantDetails.find((p) => p.id === primaryRecipientId);
  const msgId = `msg-${crypto.randomUUID()}`;

  await msgCollection.insertOne({
    _id: msgId,
    id: msgId,
    conversationId: conversation.id,
    senderId: userId,
    senderName: sender.name,
    senderUsername: sender.username,
    recipientId: primaryRecipientId,
    recipientIds: otherParticipants,
    recipientUsername: primaryDetail?.username || (conversation.type === "group" ? "group" : "user"),
    body: text,
    read: false,
    createdAt: now,
  });

  const snippet = conversation.type === "group" ? `${sender.username}: ${text}` : text;
  await convCollection.updateOne(
    { id: conversation.id },
    {
      $set: {
        lastMessageSnippet: snippet,
        lastMessageAt: now,
      },
    }
  );

  const createdMessage: ChatMessage = {
    id: msgId,
    conversationId: conversation.id,
    senderId: userId,
    senderName: sender.name,
    senderUsername: sender.username,
    recipientId: primaryRecipientId,
    body: text,
    isOwn: true,
    createdAt: now,
  };

  // Broadcast live message to EVERY participant in the conversation (1-to-1 or N-person group)
  for (const pid of conversation.participants) {
    broadcastRealtimeEvent(`user:${pid}`, "message", {
      message: { ...createdMessage, isOwn: pid === userId },
      conversation: mapConversationToThread(
        { ...conversation, lastMessageSnippet: snippet, lastMessageAt: now },
        pid
      ),
    });
  }

  for (const recipientId of otherParticipants) {
    const contextLabel = conversation.type === "group" && conversation.title ? ` in ${conversation.title}` : "";
    void addNotification(
      recipientId,
      {
        type: "update",
        actorName: sender.name,
        actorUsername: sender.username,
        message: `messaged you${contextLabel}: "${text.slice(0, 80)}${text.length > 80 ? "…" : ""}"`,
      },
      userId
    ).catch(() => {});
  }

  return createdMessage;
}
