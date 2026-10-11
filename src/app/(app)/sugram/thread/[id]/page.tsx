"use client";

import { use } from "react";
import { ThreadView } from "@/components/sugram/thread-view";

// A SUgram thread and its replies.
export default function ThreadPage(props: { params: Promise<{ id: string }> }) {
  const { id } = use(props.params);
  return <ThreadView threadId={id} />;
}
