"use client";

// Home's side columns, as in the design: your profile card on the left (wide screens), and on the
// right the newest community posts and people you may know from your branch.
import { useEffect, useState } from "react";
import Link from "next/link";
import { collection, getDocs, limit, orderBy, query, where } from "firebase/firestore";
import { CalendarCheck, Settings, User, UsersRound } from "lucide-react";
import { db } from "@/lib/firebase";
import { PersonAvatar } from "@/components/person-avatar";
import { SectionTitle } from "@/components/section-title";
import { branchGradeLine } from "@/components/branch-grade";
import { peopleApi, useBlockedIds, type PersonCard, type Relation } from "@/lib/people";
import { postHref, COMMUNITY_TYPES } from "@/lib/post-types";
import { timeAgo } from "@/lib/time";
import { t } from "@/i18n/translate";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Doc = { id: string; [key: string]: any };

export function HomeProfileCard({ userData, name, photo, clubs, tickets }: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userData: Record<string, any>; name: string; photo?: string | null; clubs: number | null; tickets: number | null;
}) {
  const line = branchGradeLine({ grade: userData.grade, branch: userData.branch });
  const links = [
    { href: "/profile", icon: User, label: t("home.myProfile") },
    { href: "/events?tab=tickets", icon: CalendarCheck, label: t("home.myTickets") },
    { href: "/clubs", icon: UsersRound, label: t("home.clubs") },
    { href: "/settings", icon: Settings, label: t("nav.settings") },
  ];
  return (
    <div className="overflow-hidden rounded-3xl border border-border bg-card">
      <div className="h-16 bg-navy" aria-hidden />
      <div className="-mt-8 px-5 pb-5">
        <PersonAvatar name={name} src={photo} size={64} className="ring-4 ring-card" />
        <p className="mt-2 font-brand text-xl leading-tight font-semibold text-heading">{name}</p>
        {userData.username && <p className="text-sm text-muted-foreground">@{userData.username}</p>}
        {line && <p className="mt-1 text-sm font-medium">{line}</p>}
        <dl className="mt-4 grid grid-cols-2 gap-2 text-center">
          <div className="rounded-xl bg-secondary p-2">
            <dt className="text-xs text-muted-foreground">{t("home.clubsCount")}</dt>
            <dd className="font-brand text-xl font-semibold text-heading tabular-nums">{clubs ?? "–"}</dd>
          </div>
          <div className="rounded-xl bg-secondary p-2">
            <dt className="text-xs text-muted-foreground">{t("home.ticketsCount")}</dt>
            <dd className="font-brand text-xl font-semibold text-heading tabular-nums">{tickets ?? "–"}</dd>
          </div>
        </dl>
      </div>
      <nav className="border-t border-border p-2" aria-label={t("home.shortcuts")}>
        {links.map(({ href, icon: Icon, label }) => (
          <Link key={href} href={href} className="flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium hover:bg-muted">
            <Icon className="size-4 text-muted-foreground" /> {label}
          </Link>
        ))}
      </nav>
    </div>
  );
}

/** The three newest community posts, with a link to the full feed. */
export function CommunityPeek() {
  const [all, setAll] = useState<Doc[] | null>(null);
  const blocked = useBlockedIds(); // like the feed: posts by people you blocked are hidden
  const posts = all && all.filter((p) => !blocked.has(p.authorId)).slice(0, 3);
  useEffect(() => {
    getDocs(query(collection(db, "posts"), where("isDeleted", "==", false), where("isQuarantined", "==", false),
      where("postType", "in", COMMUNITY_TYPES), orderBy("createdAt", "desc"), limit(6)))
      .then((snap) => setAll(snap.docs.map((d) => ({ id: d.id, ...d.data() }))))
      .catch(() => setAll([]));
  }, []);
  if (posts !== null && posts.length === 0) return null;
  return (
    <section>
      <SectionTitle title={t("home.fromCommunity")} href="/community" link={t("home.openCommunity")} />
      {posts === null ? <div className="h-28 animate-pulse rounded-2xl bg-secondary" /> : (
        <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
          {posts.map((p) => (
            <li key={p.id}>
              <Link href={postHref(p)} className="flex gap-3 px-4 py-3 hover:bg-muted">
                <PersonAvatar name={p.authorName} src={p.authorAvatar} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm"><span className="font-semibold">{p.authorName}</span>
                    <span className="text-muted-foreground"> · {p.createdAt?.toDate ? timeAgo(p.createdAt.toDate()) : ""}</span></span>
                  <span className="line-clamp-2 block text-sm text-foreground/80">{p.title || p.content || t("home.photoPost")}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Up to three students from your branch (and grade first) you're not connected with yet. */
export function PeopleYouMayKnow({ branch, grade }: { branch: string; grade: string }) {
  const [people, setPeople] = useState<(PersonCard & { relation: Relation })[] | null>(null);
  useEffect(() => {
    if (!branch) { setPeople([]); return; }
    // One small lookup a day (40 profiles at most), kept on this device: Home opens often.
    const key = `pymk:${branch}:${grade}:${new Date().toDateString()}`;
    try {
      const cached = sessionStorage.getItem(key);
      if (cached) { setPeople(JSON.parse(cached)); return; }
    } catch { /* storage unavailable: just ask */ }
    peopleApi.find({ branch, suggest: true }).then((res) => {
      // Same grade first, then the rest of the branch; only people you're not connected with.
      const list = res.people.filter((p) => p.relation === "none")
        .sort((a, b) => Number(b.grade === grade) - Number(a.grade === grade))
        .slice(0, 3);
      setPeople(list);
      try { sessionStorage.setItem(key, JSON.stringify(list)); } catch { /* not saved */ }
    }).catch(() => setPeople([]));
  }, [branch, grade]);
  if (!people?.length) return null;
  return (
    <section>
      <SectionTitle title={t("home.peopleYouMayKnow")} href="/people" link={t("home.findPeople")} />
      <div className="space-y-1">
        {people.map((p) => (
          <Link key={p.uid} href={`/profile/${p.uid}`} className="-mx-2 flex items-center gap-3 rounded-xl p-2 hover:bg-muted">
            <PersonAvatar name={p.name} src={p.avatarUrl} size={40} />
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block truncate font-semibold">{p.name}</span>
              <span className="block truncate text-sm text-muted-foreground">{branchGradeLine(p) || `@${p.username}`}</span>
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}
