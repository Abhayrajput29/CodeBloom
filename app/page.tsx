import { LandingPage } from "@/components/landing-page";
import { createPublicPageMetadata } from "@/lib/seo";
import { getPublicPublishedProjects } from "@/lib/public-projects";
import "./landing.css";

export const revalidate = 30;

export const metadata = createPublicPageMetadata(
  "Discover and build open-source projects",
  "Explore open-source projects, developer tools, and experiments on CodeBloom. Read project stories, browse topics, and find your next idea to build.",
  "/",
);

export default async function HomePage() {
  const liveProjects = await getPublicPublishedProjects(12);
  return <LandingPage liveProjects={liveProjects} />;
}
