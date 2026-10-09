import { Suspense } from "react";
import { CommunityFeed } from "@/components/community/feed";

// SUgram: the photo space (posts stored as postType "Moment", see lib/post-types.ts).
export default function SugramPage() {
  return (
    <Suspense>
      <CommunityFeed space="sugram" />
    </Suspense>
  );
}
