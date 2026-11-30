import { Suspense } from "react";
import { ExploreClient } from "@/components/explore-client";
import { FeedView } from "@/components/feed-view";
import { createPublicPageMetadata } from "@/lib/seo";

export const metadata = createPublicPageMetadata(
  "Explore open-source projects",
  "Browse published projects, developer tools, and open-source ideas on CodeBloom. Filter by topic and explore the stories behind each build.",
  "/explore",
);

export default function ExplorePage() {
  return (
    <Suspense fallback={<FeedView mode="explore" />}>
      <ExploreClient />
    </Suspense>
  );
}
