"use client";

// What a club says, on its own page: its open "Looking for" posts (how clubs recruit now: apply there,
// and an accepted applicant joins the club in that role) and a Posts tab with everything it posted.
import { useEffect, useState } from "react";
import Link from "next/link";
import { collection, getDocs, limit, orderBy, query, where } from "firebase/firestore";
import { ChevronRight, UserPlus } from "lucide-react";
import { db } from "@/lib/firebase";
import { buttonVariants } from "@/components/ui/button";
import { StorageImage } from "@/components/storage-image";
import { PostEventCard } from "@/components/post-event-card";
import { LOOKING_FOR_HREF, postHref, postTypeName } from "@/lib/post-types";
import { timeAgo } from "@/lib/time";
import { t } from "@/i18n/translate";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ClubPost = { id: string; [key: string]: any };

/** The club's newest visible posts (as the club), for both the overview and the Posts tab. */
export function useClubPosts(projectId: string) {
  const [posts, setPosts] = useState<ClubPost[] | null>(null);
  useEffect(() => {
    getDocs(query(collection(db, "posts"), where("isDeleted", "==", false), where("isQuarantined", "==", false),
      where("linkedProjectId", "==", projectId), orderBy("createdAt", "desc"), limit(20)))
      .then((snap) => setPosts(snap.docs.map((d) => ({ id: d.id, ...d.data() }))))
      .catch(() => setPosts([]));
  }, [projectId]);
  return posts;
}

const isOpen = (p: ClubPost) => p.postType === "Collab" && p.collabStatus === "Open"
  && (!p.expiresAt?.toDate || p.expiresAt.toDate().getTime() > Date.now());

/** Whether the club is looking for anyone right now (an open "Looking for" post). */
export const hasOpenRoles = (posts: ClubPost[] | null) => (posts || []).some(isOpen);

/** Overview: the roles the club is looking for, each applied for on its post. */
export function ClubLookingFor({ posts, canPost, projectId }: { posts: ClubPost[] | null; canPost: boolean; projectId: string }) {
  const open = (posts || []).filter(isOpen);
  if (!open.length && !canPost) return null;
  return (
    <section>
      <h2 className="mb-1 text-lg font-bold tracking-tight">
        {t("clubPosts.lookingFor")} {open.length > 0 && <span className="ml-1.5 font-sans text-base font-medium text-muted-foreground">{open.length}</span>}
      </h2>
      <p className="mb-4 text-sm text-muted-foreground">{open.length ? t("clubPosts.lookingForHint") : t("clubPosts.noneOpen")}</p>
      <div className="divide-y divide-border">
        {open.map((p) => (
          <Link key={p.id} href={postHref(p)} className="group flex items-center gap-4 py-3 first:pt-0">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <UserPlus className="size-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold group-hover:underline">{p.title}</span>
              {p.applicantCount > 0 && <span className="block text-xs text-muted-foreground">{t("clubPosts.applied", { n: p.applicantCount })}</span>}
            </span>
            <span className="flex items-center gap-0.5 text-sm font-semibold text-primary">{t("clubPosts.apply")} <ChevronRight className="size-4" /></span>
          </Link>
        ))}
      </div>
      {canPost && (
        <Link href={`${LOOKING_FOR_HREF}&compose=1&as=${projectId}`} className={`${buttonVariants({ variant: "outline", size: "sm" })} mt-3`}>
          <UserPlus data-icon="inline-start" /> {t("clubPosts.postRole")}
        </Link>
      )}
    </section>
  );
}

/** Posts tab: everything the club posted, newest first. */
export function ClubPostsList({ posts, canPost, projectId }: { posts: ClubPost[] | null; canPost: boolean; projectId: string }) {
  if (posts === null) return <div className="h-32 animate-pulse rounded-2xl bg-secondary" />;
  return (
    <div className="space-y-4">
      {canPost && (
        <Link href={`/dashboard?compose=1&as=${projectId}`} className={buttonVariants({ size: "sm" })}>{t("clubPosts.newPost")}</Link>
      )}
      {posts.length === 0 ? <p className="text-sm text-muted-foreground">{t("clubPosts.none")}</p> : (
        <ul className="divide-y divide-border">
          {posts.map((p) => (
            <li key={p.id} className="space-y-2 py-4 first:pt-0">
              <Link href={postHref(p)} className="group flex gap-3">
                {p.media?.[0]?.url && (
                  <span className="relative size-16 shrink-0 overflow-hidden rounded-xl bg-secondary">
                    <StorageImage src={p.media[0].url} alt="" sizes="64px" />
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-semibold text-muted-foreground">
                    {postTypeName(p.postType)} · {p.createdAt?.toDate ? timeAgo(p.createdAt.toDate()) : ""}
                    {p.postType === "Collab" && !isOpen(p) ? ` · ${t("clubPosts.closed")}` : ""}
                  </span>
                  {p.title && <span className="block font-semibold group-hover:underline">{p.title}</span>}
                  {p.content && <span className="line-clamp-2 block text-sm text-foreground/80">{p.content}</span>}
                </span>
              </Link>
              {p.eventId && <PostEventCard eventId={p.eventId} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
