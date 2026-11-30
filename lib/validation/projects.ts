import { z } from "zod";

const repositoryPattern = /^https:\/\/(?:www\.)?github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\.git)?\/?(?:\?[^#]*)?(?:#.*)?$/;
const secureDemoUrl = z.string().trim().refine((value) => {
  if (!value) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}, "Use a secure HTTPS demo URL without embedded credentials.");

function normalizeGitHubRepoUrl(value: string): string {
  const parsed = new URL(value);
  const cleanPath = parsed.pathname.replace(/\.git$/i, "").replace(/\/+$/, "");
  return `https://github.com${cleanPath}`;
}

const projectInputBaseSchema = z.object({
  name: z.string().trim().min(2, "Project name must be at least 2 characters.").max(80),
  tagline: z.string().trim().min(8, "One-line description must be at least 8 characters.").max(140),
  description: z.string().trim().min(20, "Project description must be at least 20 characters.").max(2_000),
  repositoryUrl: z.string().trim().regex(repositoryPattern, "Use an HTTPS github.com owner/repository URL."),
  demoUrl: secureDemoUrl.optional().or(z.literal("")),
  tags: z.array(z.string().trim().min(1).max(32).regex(/^[a-z0-9][a-z0-9 +#.-]*$/i, "Use letters, numbers, spaces, +, #, dots, or hyphens for topics." )).min(1, "Add at least one topic.").max(5, "Use at most 5 topics."),
});

export const projectInputSchema = projectInputBaseSchema.transform((input) => ({
  ...input,
  repositoryUrl: normalizeGitHubRepoUrl(input.repositoryUrl),
  tags: [...new Set(input.tags.map((tag) => tag.toLowerCase()))],
}));

export type ProjectInput = z.infer<typeof projectInputSchema>;
