import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { isMongoConfigured } from "@/lib/mongodb/client";
import {
  getBookmarksCollection,
  getCreatorFollowsCollection,
  getProjectCommentsCollection,
  getProjectsCollection,
  getProjectVotesCollection,
  getUsersCollection,
} from "@/lib/mongodb/collections";
import { socialActionSchema } from "@/lib/validation/social";
import { checkRateLimit, isOriginAllowed } from "@/lib/security";
import { broadcastRealtimeEvent } from "@/lib/realtime/events";
import { addNotification } from "@/lib/notifications";
import { patchCachedProjectComment, patchCachedProjectScore } from "@/lib/server-cache";

export async function GET(request: Request) {
  const creatorUsername = new URL(request.url).searchParams.get("creator");
  if (!creatorUsername || !/^[a-z0-9][a-z0-9_-]{2,29}$/i.test(creatorUsername)) {
    return NextResponse.json({ error: "Choose a valid creator username." }, { status: 400 });
  }

  if (!isMongoConfigured()) {
    return NextResponse.json({ error: "The social service is unavailable." }, { status: 503 });
  }

  try {
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json({ error: "Sign in to view follow status." }, { status: 401 });
    }

    const users = await getUsersCollection();
    const creator = await users.findOne({ usernameNormalized: creatorUsername.toLowerCase() });

    if (!creator) {
      return NextResponse.json({ error: "Creator not found." }, { status: 404 });
    }

    const follows = await getCreatorFollowsCollection();
    const creatorId = creator.id || creator._id;
    const followDoc = await follows.findOne({
      followerId: user.id,
      followedId: creatorId,
    });

    return NextResponse.json(
      { following: Boolean(followDoc) },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch {
    return NextResponse.json({ error: "The social service is unavailable." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  if (!isOriginAllowed(request)) {
    return NextResponse.json({ error: "This request origin is not allowed." }, { status: 403 });
  }

  let input: ReturnType<typeof socialActionSchema.parse>;
  try {
    input = socialActionSchema.parse(await request.json());
  } catch {
    return NextResponse.json({ error: "Check the social action and try again." }, { status: 400 });
  }

  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in to use project social actions." }, { status: 401 });
  }

  const rateCheck = checkRateLimit(`social:${user.id}`, 60, 60_000);
  if (!rateCheck.allowed) {
    return NextResponse.json(
      { error: "Too many social actions. Please slow down." },
      {
        status: 429,
        headers: { "Retry-After": String(rateCheck.retryAfterSeconds) },
      }
    );
  }

  const now = new Date().toISOString();

  // If in demo mode or Mongo is unavailable, simulate the social action response smoothly
  if (!isMongoConfigured() || user.id === "demo-user-id") {
    if (input.action === "vote") {
      broadcastRealtimeEvent(`project:${input.projectId}`, "vote", { projectId: input.projectId, value: input.value });
      return NextResponse.json({ action: "vote", value: input.value });
    }
    if (input.action === "bookmark") {
      return NextResponse.json({ action: "bookmark", saved: input.saved });
    }
    if (input.action === "follow") {
      return NextResponse.json({ action: "follow", following: input.following });
    }
    if (input.action === "comment") {
      const demoComment = {
        id: `demo-comment-${Date.now()}`,
        body: input.body,
        createdAt: now,
        authorName: user.displayName || user.username,
        authorUsername: user.username,
      };
      broadcastRealtimeEvent(`project:${input.projectId}`, "comment", { projectId: input.projectId, comment: demoComment });
      return NextResponse.json({
        comment: demoComment,
        commentsCount: 1,
      });
    }
  }

  try {

    if (input.action === "vote") {
      const votesCollection = await getProjectVotesCollection();
      if (input.value === null) {
        await votesCollection.deleteOne({ userId: user.id, projectId: input.projectId });
      } else {
        const voteFilter = { userId: user.id, projectId: input.projectId };
        const voteUpdate = {
          $set: {
            userId: user.id,
            projectId: input.projectId,
            value: input.value,
            updatedAt: now,
          },
          $setOnInsert: {
            _id: `${user.id}_${input.projectId}`,
            createdAt: now,
          },
        };
        try {
          await votesCollection.updateOne(voteFilter, voteUpdate, { upsert: true });
        } catch (err) {
          if ((err as { code?: number })?.code === 11000) {
            await votesCollection.updateOne(voteFilter, { $set: voteUpdate.$set });
          } else {
            throw err;
          }
        }
      }
      let score: number | undefined;
      let upvotesCount: number | undefined;
      let downvotesCount: number | undefined;
      if (typeof votesCollection.aggregate === "function") {
        try {
          const agg = await votesCollection
            .aggregate<{ score: number; upvotes: number; downvotes: number }>([
              { $match: { projectId: input.projectId } },
              {
                $group: {
                  _id: null,
                  upvotes: { $sum: { $cond: [{ $eq: ["$value", 1] }, 1, 0] } },
                  downvotes: { $sum: { $cond: [{ $eq: ["$value", -1] }, 1, 0] } },
                  score: { $sum: "$value" },
                },
              },
            ])
            .toArray();
          score = agg[0]?.score ?? 0;
          upvotesCount = agg[0]?.upvotes ?? 0;
          downvotesCount = agg[0]?.downvotes ?? 0;
        } catch {
          score = undefined;
        }
      } else if (typeof votesCollection.find === "function") {
        try {
          const allVotes = await votesCollection.find({ projectId: input.projectId }, { projection: { value: 1 } }).toArray();
          score = allVotes.reduce((sum, v) => sum + (v.value === 1 ? 1 : v.value === -1 ? -1 : 0), 0);
        } catch {
          score = undefined;
        }
      }
      if (score !== undefined) {
        patchCachedProjectScore(input.projectId, score, upvotesCount, downvotesCount);
      }
      const eventData = { projectId: input.projectId, value: input.value, ...(score !== undefined ? { score } : {}), actorId: user.id };
      broadcastRealtimeEvent(`project:${input.projectId}`, "vote", eventData);
      broadcastRealtimeEvent("feed", "vote", eventData);

      if (input.value === 1 && typeof getProjectsCollection === "function") {
        void (async () => {
          try {
            const projectsCollection = await getProjectsCollection();
            const proj = await projectsCollection.findOne({ $or: [{ id: input.projectId }, { _id: input.projectId }] });
            if (proj && proj.ownerId !== user.id) {
              await addNotification(
                proj.ownerId,
                {
                  type: "vote",
                  actorName: user.displayName || user.username,
                  actorUsername: user.username,
                  message: `upvoted your project ${proj.name}.`,
                  projectSlug: proj.slug,
                  projectName: proj.name,
                },
                user.id
              );
            }
          } catch {
            // Non-critical notification side effect
          }
        })();
      }
      return NextResponse.json({ action: "vote", value: input.value });
    }

    if (input.action === "bookmark") {
      const bookmarksCollection = await getBookmarksCollection();
      if (input.saved) {
        const bookmarkFilter = { userId: user.id, projectId: input.projectId };
        const bookmarkUpdate = {
          $set: {
            userId: user.id,
            projectId: input.projectId,
            createdAt: now,
          },
          $setOnInsert: {
            _id: `${user.id}_${input.projectId}`,
          },
        };
        try {
          await bookmarksCollection.updateOne(bookmarkFilter, bookmarkUpdate, { upsert: true });
        } catch (err) {
          if ((err as { code?: number })?.code !== 11000) throw err;
        }
      } else {
        await bookmarksCollection.deleteOne({ userId: user.id, projectId: input.projectId });
      }
      return NextResponse.json({ action: "bookmark", saved: input.saved });
    }

    if (input.action === "follow") {
      const usersCollection = await getUsersCollection();
      const creator = await usersCollection.findOne({ usernameNormalized: input.creatorUsername.toLowerCase() });

      if (!creator) {
        return NextResponse.json({ error: "Creator not found." }, { status: 404 });
      }

      const creatorId = creator.id || creator._id;
      if (creatorId === user.id) {
        return NextResponse.json({ error: "You cannot follow your own account." }, { status: 400 });
      }

      const followsCollection = await getCreatorFollowsCollection();
      if (input.following) {
        const followFilter = { followerId: user.id, followedId: creatorId };
        const followUpdate = {
          $set: {
            followerId: user.id,
            followedId: creatorId,
            createdAt: now,
          },
          $setOnInsert: {
            _id: `${user.id}_${creatorId}`,
          },
        };
        try {
          await followsCollection.updateOne(followFilter, followUpdate, { upsert: true });
        } catch (err) {
          if ((err as { code?: number })?.code !== 11000) throw err;
        }
        void addNotification(
          creatorId,
          {
            type: "follow",
            actorName: user.displayName || user.username,
            actorUsername: user.username,
            message: "started following your builds.",
          },
          user.id
        ).catch(() => {});
      } else {
        await followsCollection.deleteOne({ followerId: user.id, followedId: creatorId });
      }
      broadcastRealtimeEvent(`profile:${creator.username}`, "follow", {
        creatorUsername: creator.username,
        following: input.following,
        actorId: user.id,
      });
      return NextResponse.json({ action: "follow", following: input.following });
    }

    // Comment action
    const projectsCollection = await getProjectsCollection();
    const project = await projectsCollection.findOne({
      $or: [{ id: input.projectId }, { _id: input.projectId }],
      visibility: "public",
      status: "published",
    });

    if (!project) {
      return NextResponse.json(
        { error: "Unable to add your comment. Check that the project is public." },
        { status: 400 }
      );
    }

    const commentsCollection = await getProjectCommentsCollection();
    const commentId = crypto.randomUUID();
    const newComment = {
      _id: commentId,
      id: commentId,
      projectId: input.projectId,
      authorId: user.id,
      body: input.body,
      createdAt: now,
    };

    await commentsCollection.insertOne(newComment);

    const emittedComment = {
      id: commentId,
      body: input.body,
      created_at: now,
      profiles: {
        username: user.username,
        display_name: user.displayName,
      },
    };
    patchCachedProjectComment(input.projectId, emittedComment, user.id);

    broadcastRealtimeEvent(`project:${input.projectId}`, "comment", {
      projectId: input.projectId,
      comment: emittedComment,
      authorId: user.id,
    });
    broadcastRealtimeEvent("feed", "comment", {
      projectId: input.projectId,
      comment: emittedComment,
      authorId: user.id,
    });

    if (project.ownerId !== user.id) {
      void addNotification(
        project.ownerId,
        {
          type: "comment",
          actorName: user.displayName || user.username,
          actorUsername: user.username,
          message: `commented on ${project.name}: "${input.body.slice(0, 80)}${input.body.length > 80 ? "…" : ""}"`,
          projectSlug: project.slug,
          projectName: project.name,
        },
        user.id
      ).catch(() => {});
    }

    return NextResponse.json(
      {
        action: "comment",
        comment: emittedComment,
      },
      { status: 201 }
    );
  } catch {
    return NextResponse.json({ error: "The social service is unavailable." }, { status: 503 });
  }
}
