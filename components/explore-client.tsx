"use client";

import { useSearchParams } from "next/navigation";
import { FeedView } from "@/components/feed-view";

export function ExploreClient() {
  const searchParams = useSearchParams();
  const initialQuery = searchParams.get("q") ?? "";
  return <FeedView key={`explore-${initialQuery}`} mode="explore" initialQuery={initialQuery} />;
}
