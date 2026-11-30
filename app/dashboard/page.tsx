"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { FeedView } from "@/components/feed-view";

function DashboardContent() {
  const searchParams = useSearchParams();
  const welcome = searchParams.get("welcome") === "1";
  const authConfirmed = searchParams.get("auth_notice") === "confirmed";
  return <FeedView mode="home" welcome={welcome} authConfirmed={authConfirmed} />;
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<FeedView mode="home" />}>
      <DashboardContent />
    </Suspense>
  );
}
