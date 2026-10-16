"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { doc, getDoc } from "firebase/firestore";
import { PenSquare, Search, X } from "lucide-react";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/page-header";
import { ThreadList } from "@/components/sugram/thread-list";
import { TopicNav } from "@/components/sugram/topic-nav";
import { NewThreadDialog, RequestTopicDialog } from "@/components/sugram/dialogs";
import { useFollowedTopics, useTopics } from "@/lib/topics";
import { t } from "@/i18n/translate";

// SUgram: Reddit-like threads in topics, each topic with a live chat (/sugram/{topic}).
export default function SugramPage() {
  const router = useRouter();
  const { user } = useAuth();
  const topics = useTopics();
  const followed = useFollowedTopics(user?.uid);
  const [search, setSearch] = useState("");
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
        <TopicNav topics={topics} followed={followed} onRequest={() => setRequesting(true)} />
        <div className="min-w-0 space-y-4">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("sugram.searchPlaceholder")}
              aria-label={t("sugram.searchLabel")} className="pr-10 pl-10" maxLength={80} />
            {search && (
              <button type="button" onClick={() => setSearch("")} aria-label={t("sugram.clearSearch")}
                className="absolute top-1/2 right-2 flex size-7 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground">
                <X className="size-4" />
              </button>
            )}
          </div>
          <ThreadList topics={topics} followed={followed} search={search} onNewThread={() => setComposing(true)} />
        </div>
      </div>
      <NewThreadDialog open={composing} onOpenChange={setComposing} topics={topics} />
      <RequestTopicDialog open={requesting} onOpenChange={setRequesting} />
    </div>
  );
}
