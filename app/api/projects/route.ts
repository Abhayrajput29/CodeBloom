import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth";
import { getProjectsCollection } from "@/lib/mongodb/collections";
import { isMongoConfigured } from "@/lib/mongodb/client";
import { projectInputSchema } from "@/lib/validation/projects";
import { checkRateLimit, isOriginAllowed } from "@/lib/security";
import { getPublicPublishedProjects } from "@/lib/public-projects";

export async function GET() {
  if (!isMongoConfigured()) {
    return NextResponse.json({ error: "Project service is unavailable." }, { status: 503 });
  }

  try {
    const rows = await getPublicPublishedProjects(50);

    return NextResponse.json(
      { projects: rows },
      { headers: { "Cache-Control": "no-store, must-revalidate" } }
    );
  } catch {
    return NextResponse.json({ error: "Project service is unavailable." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  if (!isOriginAllowed(request)) {
    return NextResponse.json({ error: "This request origin is not allowed." }, { status: 403 });
  }

  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in to publish a project." }, { status: 401 });
  }

  const rateCheck = checkRateLimit(`create-project:${user.id}`, 10, 60_000);
  if (!rateCheck.allowed) {
    return NextResponse.json(
      { error: "Too many project submissions. Please wait a minute and try again." },
      {
        status: 429,
        headers: { "Retry-After": String(rateCheck.retryAfterSeconds) },
      }
    );
  }

  let rawInput: unknown;
  try {
    rawInput = await request.json();
  } catch {
    return NextResponse.json({ error: "Send a valid JSON project payload." }, { status: 400 });
  }

  const parsed = projectInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message;
    return NextResponse.json(
      { error: firstIssue || "Please correct the project fields and use safe HTTPS links." },
      { status: 400 }
    );
  }

  if (!isMongoConfigured()) {
    return NextResponse.json({ error: "Project service is unavailable." }, { status: 503 });
  }

  try {

    const input = parsed.data;
    const normalizedRepo = input.repositoryUrl.replace(/\/+$/, "");
    const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const repoRegex = new RegExp(`^${escapeRegex(normalizedRepo)}/?$`, "i");
    const nameRegex = new RegExp(`^${escapeRegex(input.name)}$`, "i");

    const projects = await getProjectsCollection();
    const existingPublished = await projects.findOne({
      ownerId: user.id,
      status: "published",
      $or: [{ repositoryUrl: repoRegex }, { name: nameRegex }],
    });

    if (existingPublished) {
      return NextResponse.json(
        {
          error: "You have already published a project with this name or GitHub repository.",
          existingSlug: existingPublished.slug,
        },
        { status: 409 }
      );
    }

    const slugBase = input.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "project";
    const slug = `${slugBase}-${crypto.randomUUID().replaceAll("-", "").slice(0, 8)}`;
    const projectId = crypto.randomUUID();
    const now = new Date().toISOString();

    const newProject = {
      _id: projectId,
      id: projectId,
      ownerId: user.id,
      slug,
      name: input.name,
      tagline: input.tagline,
      description: input.description,
      repositoryUrl: normalizedRepo,
      demoUrl: input.demoUrl || null,
      tags: input.tags,
      visibility: "public" as const,
      status: "draft" as const,
      createdAt: now,
      updatedAt: now,
    };

    await projects.insertOne(newProject);

    return NextResponse.json({ project: { id: projectId, slug } }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "Project service is unavailable." }, { status: 503 });
  }
}
