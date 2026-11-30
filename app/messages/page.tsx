import { Suspense } from "react";
import { MessagesView } from "@/components/messages-view";
import { InlineProgressBar } from "@/components/ui/fancy-progress-bar";

export const metadata = { title: "Messages" };

export default function MessagesPage() {
  return (
    <Suspense fallback={<InlineProgressBar label="Loading messages…" />}>
      <MessagesView />
    </Suspense>
  );
}
