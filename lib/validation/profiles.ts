import { z } from "zod";

export const GENDER_OPTIONS = [
  { value: "", label: "Not specified" },
  { value: "prefer_not_to_say", label: "Prefer not to say" },
  { value: "male", label: "Male" },
  { value: "female", label: "Female" },
  { value: "non_binary", label: "Non-binary" },
  { value: "other", label: "Other" },
] as const;

export type GenderOption = (typeof GENDER_OPTIONS)[number]["value"];

const githubHandleSchema = z
  .string()
  .trim()
  .transform((val) => val.replace(/^https?:\/\/(www\.)?github\.com\//i, "").replace(/^@+/, "").replace(/\/+$/, ""))
  .refine(
    (val) => val === "" || /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(val),
    "Use a valid GitHub username (letters, numbers, and single hyphens, up to 39 characters)."
  );

const websiteUrlSchema = z
  .string()
  .trim()
  .max(200)
  .refine((val) => {
    if (!val) return true;
    try {
      const parsed = new URL(val);
      return parsed.protocol === "https:" && !parsed.username && !parsed.password;
    } catch {
      return false;
    }
  }, "Use a valid HTTPS website URL.");

const skillSchema = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .regex(/^[a-z0-9][a-z0-9 +#.-]*$/i, "Use letters, numbers, spaces, +, #, dots, or hyphens for skills.");

export const profileUpdateSchema = z
  .object({
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(
        /^[a-z0-9][a-z0-9_-]{2,29}$/,
        "Use 3–30 lowercase letters, numbers, underscores, or hyphens; start with a letter or number."
      ),
    displayName: z.string().trim().min(1).max(80),
    bio: z.string().trim().max(500).optional().default(""),
    githubHandle: githubHandleSchema.optional(),
    gender: z.enum(["", "prefer_not_to_say", "male", "female", "non_binary", "other"]).optional(),
    role: z.string().trim().max(60).optional(),
    location: z.string().trim().max(80).optional(),
    websiteUrl: websiteUrlSchema.optional(),
    skills: z.array(skillSchema).max(8).optional(),
  })
  .strict();

export type ProfileUpdate = z.infer<typeof profileUpdateSchema>;

export type ProfileRecord = ProfileUpdate & {
  id: string;
  createdAt: string;
  updatedAt: string;
};

export type PublicProfile = Pick<
  ProfileRecord,
  "username" | "displayName" | "bio" | "githubHandle" | "gender" | "role" | "location" | "websiteUrl" | "skills" | "createdAt"
>;
