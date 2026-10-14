"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { doc, getDoc } from "firebase/firestore";
import { PenSquare } from "lucide-react";
import { db } from "@/lib/firebase";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { ThreadList } from "@/components/sugram/thread-list";
import { TopicNav } from "@/components/sugram/topic-nav";
import { NewThreadDialog, RequestTopicDialog } from "@/components/sugram/dialogs";
import { useTopics } from "@/lib/topics";
import { t } from "@/i18n/translate";

// SUgram: Reddit-like threads in topics, each topic with a live chat (/sugram/{topic}).
export default function SugramPage() {
  const router = useRouter();
  const topics = useTopics();
  const [composing, setComposing] = useState(false);
  const [requesting, setRequesting] = useState(false);

  // Links from before SUgram had threads (/sugram?post=…): photos are Community posts now.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("post");
    if (!id) return;
    getDoc(doc(db, "posts", id))
      .then((snap) => router.replace(snap.data()?.postType === "SUgram" ? `/sugram/thread/${id}` : `/community?post=${id}`))
      .catch(() => {});
  }, [router]);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader title="SUgram" description={t("sugram.description")}
        actions={<Button onClick={() => setComposing(true)}><PenSquare data-icon="inline-start" /> {t("sugram.newThread")}</Button>} />
      <div className="grid gap-6 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-10">
        <TopicNav topics={topics} onRequest={() => setRequesting(true)} />
        <ThreadList topics={topics} onNewThread={() => setComposing(true)} />
      </div>
      <NewThreadDialog open={composing} onOpenChange={setComposing} topics={topics} />
      <RequestTopicDialog open={requesting} onOpenChange={setRequesting} />
    </div>
  );
}
