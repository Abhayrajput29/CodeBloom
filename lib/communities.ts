import { isMongoConfigured } from "@/lib/mongodb/client";
import { getCommunityMembersCollection, getProjectsCollection } from "@/lib/mongodb/collections";
import {
  DEFAULT_TTL_COMMUNITIES_MS,
  getCachedValue,
  invalidateCommunityCaches,
  setCachedValue,
} from "@/lib/server-cache";

export interface CommunityDefinition {
  slug: string;
  name: string;
  tagline: string;
  description: string;
  iconName: "Flame" | "Code" | "Cpu" | "Palette" | "Bot" | "Terminal" | "Globe" | "Sparkles";
  tags: string[];
}

export interface CommunityItem extends CommunityDefinition {
  memberCount: number;
  projectCount: number;
  joined: boolean;
}

export const COMMUNITIES: CommunityDefinition[] = [
  {
    slug: "open-source",
    name: "Open Source Guild",
    tagline: "Collaborative software built in the open.",
    description: "Projects shared in the open, with room for developers to learn, contribute, and build upon what came before.",
    iconName: "Globe",
    tags: ["open source", "typescript", "react", "next.js"],
  },
  {
    slug: "indie-makers",
    name: "Indie Shippers",
    tagline: "Solo builders crafting focused products.",
    description: "Small teams and solo developers turning thoughtful ideas into sustainable, elegant software.",
    iconName: "Sparkles",
    tags: ["developer tools", "community", "productivity", "javascript"],
  },
  {
    slug: "design-systems",
    name: "Design Systems & UI Craft",
    tagline: "Tokens, micro-interactions, and aesthetics.",
    description: "The components, tokens, and tactile details that make modern interfaces feel considered and delightful.",
    iconName: "Palette",
    tags: ["design systems", "css", "html", "animation", "ui"],
  },
  {
    slug: "rust-systems",
    name: "Rust & Systems Craft",
    tagline: "High-performance systems, compilers, and WASM.",
    description: "Memory safety, blazing-fast CLIs, concurrency, and low-level engineering for the modern web.",
    iconName: "Cpu",
    tags: ["rust", "cli", "systems", "webassembly"],
  },
  {
    slug: "ai-agents",
    name: "AI & Intelligent Agents",
    tagline: "Autonomous workflows and generative pipelines.",
    description: "Builders developing local LLM integrations, autonomous developer agents, and multimodal tools.",
    iconName: "Bot",
    tags: ["ai", "agents", "machine learning", "python"],
  },
  {
    slug: "devtools",
    name: "Developer Ergonomics",
    tagline: "Terminals, editors, and developer joy.",
    description: "Everything that makes shipping software faster, calmer, and more intuitive for engineering teams.",
    iconName: "Terminal",
    tags: ["developer tools", "cli", "devtools", "typescript"],
  },
];

export async function getUserJoinedCommunities(userId?: string): Promise<Set<string>> {
  if (!userId || !isMongoConfigured()) return new Set();

  try {
    const collection = await getCommunityMembersCollection();
    const docs = await collection.find({ userId }, { projection: { communitySlug: 1 } }).toArray();
    return new Set(docs.map((d) => d.communitySlug));
  } catch {
    return new Set();
  }
}

async function getCommunityAggregateCounts(): Promise<{
  memberCounts: Map<string, number>;
  projectTagsList: string[][];
}> {
  if (!isMongoConfigured()) {
    return { memberCounts: new Map(), projectTagsList: [] };
  }

  const cached = getCachedValue<{
    memberCounts: Array<[string, number]>;
    projectTagsList: string[][];
  }>("communities:counts");
  if (cached) {
    return {
      memberCounts: new Map(cached.memberCounts),
      projectTagsList: cached.projectTagsList,
    };
  }

  try {
    const [membersCollection, projectsCollection] = await Promise.all([
      getCommunityMembersCollection(),
      getProjectsCollection(),
    ]);

    const [memberGroups, publishedProjects] = await Promise.all([
      membersCollection
        .aggregate<{ _id: string; count: number }>([
          { $group: { _id: "$communitySlug", count: { $sum: 1 } } },
        ])
        .toArray(),
      projectsCollection
        .find({ visibility: "public", status: "published" }, { projection: { tags: 1 } })
        .limit(500)
        .toArray(),
    ]);

    const memberCounts = new Map(memberGroups.map((g) => [g._id, g.count]));
    const projectTagsList = publishedProjects.map((p) => (p.tags || []).map((t) => t.toLowerCase()));
    setCachedValue(
      "communities:counts",
      { memberCounts: [...memberCounts.entries()], projectTagsList },
      DEFAULT_TTL_COMMUNITIES_MS
    );
    return { memberCounts, projectTagsList };
  } catch {
    return { memberCounts: new Map(), projectTagsList: [] };
  }
}

export async function listCommunities(userId?: string): Promise<CommunityItem[]> {
  const [joinedSlugs, counts] = await Promise.all([
    getUserJoinedCommunities(userId),
    getCommunityAggregateCounts(),
  ]);

  return COMMUNITIES.map((c) => {
    const isJoined = joinedSlugs.has(c.slug);
    const projectCount = counts.projectTagsList.filter((tags) =>
      tags.some((tag) => c.tags.includes(tag))
    ).length;

    return {
      ...c,
      memberCount: counts.memberCounts.get(c.slug) ?? 0,
      projectCount,
      joined: isJoined,
    };
  });
}

export async function getCommunityBySlug(slug: string, userId?: string): Promise<CommunityItem | null> {
  const normalizedSlug = slug.toLowerCase();
  const definition = COMMUNITIES.find((c) => c.slug === normalizedSlug) ||
    COMMUNITIES.find((c) => c.slug.replace("-", "") === normalizedSlug.replace("-", ""));

  if (!definition) return null;

  const [joinedSlugs, counts] = await Promise.all([
    getUserJoinedCommunities(userId),
    getCommunityAggregateCounts(),
  ]);

  const isJoined = joinedSlugs.has(definition.slug);
  const projectCount = counts.projectTagsList.filter((tags) =>
    tags.some((tag) => definition.tags.includes(tag))
  ).length;

  return {
    ...definition,
    memberCount: counts.memberCounts.get(definition.slug) ?? 0,
    projectCount,
    joined: isJoined,
  };
}

export async function toggleCommunityMembership(
  userId: string,
  slug: string,
  join: boolean
): Promise<{ success: boolean; joined: boolean; memberCount: number }> {
  const community = await getCommunityBySlug(slug, userId);
  if (!community) {
    throw new Error("Community not found");
  }

  if (!isMongoConfigured()) {
    throw new Error("Community database is unavailable.");
  }

  const collection = await getCommunityMembersCollection();
  if (join) {
    await collection.updateOne(
      { userId, communitySlug: community.slug },
      {
        $set: {
          userId,
          communitySlug: community.slug,
          joinedAt: new Date().toISOString(),
        },
        $setOnInsert: { _id: `${userId}_${community.slug}` },
      },
      { upsert: true }
    );
  } else {
    await collection.deleteOne({ userId, communitySlug: community.slug });
  }

  invalidateCommunityCaches();
  const memberCount = await collection.countDocuments({ communitySlug: community.slug });
  return {
    success: true,
    joined: join,
    memberCount,
  };
}
