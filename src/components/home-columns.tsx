"use client";

// Home's side columns, as in the design: your profile card on the left (wide screens), and on the
// right people you may know from your branch (or country).
import Link from "next/link";
import { CalendarCheck, Settings, User, UsersRound } from "lucide-react";
import { PersonAvatar } from "@/components/person-avatar";
import { SectionTitle } from "@/components/section-title";
import { branchGradeLine } from "@/components/branch-grade";
import { peopleApi, type PersonCard, type Relation } from "@/lib/people";
import { t } from "@/i18n/translate";
import { useLoad } from "@/lib/use-load";
import { sameCity } from "@/lib/cities";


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
    <div className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="h-16 bg-primary" aria-hidden />
      <div className="-mt-8 px-5 pb-5">
        <PersonAvatar name={name} src={photo} size={64} className="ring-4 ring-card" />
        <p className="mt-2 font-brand text-xl leading-tight font-bold tracking-tight">{name}</p>
        {userData.username && <p className="text-sm text-muted-foreground">@{userData.username}</p>}
        {line && <p className="mt-1 text-sm font-medium">{line}</p>}
        <dl className="mt-4 grid grid-cols-2 gap-2 text-center">
          <div className="rounded-xl bg-secondary p-2">
            <dt className="text-xs text-muted-foreground">{t("home.clubsCount")}</dt>
            <dd className="font-brand text-xl font-bold tracking-tight tabular-nums">{clubs ?? "–"}</dd>
          </div>
          <div className="rounded-xl bg-secondary p-2">
            <dt className="text-xs text-muted-foreground">{t("home.ticketsCount")}</dt>
            <dd className="font-brand text-xl font-bold tracking-tight tabular-nums">{tickets ?? "–"}</dd>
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

/** Up to three students from your branch (or, without one, your country; your city and grade first)
 *  you're not connected with yet. */
export function PeopleYouMayKnow({ branch, grade, country, city }: { branch: string; grade: string; country: string; city: string }) {
  // One small lookup a day (40 profiles at most), kept on this device: Home opens often.
  const key = branch || country ? `pymk:${branch || country}:${city}:${grade}:${new Date().toDateString()}` : null;
  const people = useLoad(key, async (): Promise<(PersonCard & { relation: Relation })[]> => {
    try {
      const cached = sessionStorage.getItem(key!);
      if (cached) return JSON.parse(cached);
    } catch { /* storage unavailable: just ask */ }
    const res = await peopleApi.find(branch ? { branch, suggest: true } : { country, suggest: true }).catch(() => null);
    if (!res) return [];
    // Same city, then same grade, first; only people you're not connected with.
    const near = (p: PersonCard) => (city && sameCity(p.place?.city, city) ? 2 : 0) + (grade && p.grade === grade ? 1 : 0);
    const list = res.people.filter((p) => p.relation === "none")
      .sort((a, b) => near(b) - near(a))
      .slice(0, 3);
    try { sessionStorage.setItem(key!, JSON.stringify(list)); } catch { /* not saved */ }
    return list;
  });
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
