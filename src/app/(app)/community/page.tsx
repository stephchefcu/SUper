import { Suspense } from "react";
import { CommunityFeed } from "@/components/community/feed";

// Discussions and Looking for; /community?section=foryou | all | discussions | looking-for
export default function CommunityPage() {
  return (
    <Suspense>
      <CommunityFeed space="community" />
    </Suspense>
  );
}
