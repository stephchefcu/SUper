import { Suspense } from "react";
import { CommunityFeed } from "@/components/community/feed";

// Posts and Looking for; /community?section=foryou | all | posts | looking-for
export default function CommunityPage() {
  return (
    <Suspense>
      <CommunityFeed />
    </Suspense>
  );
}
