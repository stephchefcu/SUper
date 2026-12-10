"use client";

// "Clubs you might like" (Clubs → Discover, and Home's right column): live clubs you're not in and
// don't follow, the ones where people you know are members first ("Aziz and 2 others you know are
// members"), then ones like the clubs you're in. Worked out on the server (suggestClubs) and kept on
// this device for the day, so it's one small call a day.
import Link from "next/link";
import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { ProjectLogo } from "@/components/project-tile";
import { SectionTitle } from "@/components/section-title";
import { useLoad } from "@/lib/use-load";
import { t } from "@/i18n/translate";

export interface SuggestedClub {
  id: string; name: string; category: string; logoUrl: string | null; memberCount: number; clubType: string | null;
  knownCount: number; knownNames: string[];
}

async function suggestedClubs(key: string): Promise<SuggestedClub[]> {
  try {
    const kept = localStorage.getItem(key);
    if (kept) return JSON.parse(kept);
  } catch { /* storage unavailable: just ask */ }
  const res = await httpsCallable<object, { clubs: SuggestedClub[] }>(functions, "suggestClubs")({});
  try {
    // Only today's answer is kept.
    Object.keys(localStorage).filter((k) => k.startsWith("clubs-like:") && k !== key).forEach((k) => localStorage.removeItem(k));
    localStorage.setItem(key, JSON.stringify(res.data.clubs));
  } catch { /* not kept */ }
  return res.data.clubs;
}

/** Why this club: the people you know there, or else its size. */
function why(c: SuggestedClub) {
  const [first, second] = c.knownNames;
  if (!first) return t("projects.members", { count: c.memberCount || 1 });
  if (c.knownCount === 1) return t("clubs.mightLike.one", { name: first });
  if (c.knownCount === 2 && second) return t("clubs.mightLike.two", { name: first, other: second });
  return t("clubs.mightLike.many", { name: first, count: c.knownCount - 1 });
}

/** side: a short list for a side column (3 clubs); otherwise a row of cards (4). exclude: clubs you're
 *  in (the day's answer may be from before you joined). */
export function ClubsYouMightLike({ side = false, exclude = [], className = "" }: { side?: boolean; exclude?: string[]; className?: string }) {
  const { user } = useAuth();
  const key = user ? `clubs-like:${user.uid}:${new Date().toDateString()}` : null;
  const clubs = useLoad(key, () => suggestedClubs(key!))?.filter((c) => !exclude.includes(c.id));
  if (!clubs?.length) return null;

  if (side) {
    return (
      <section className={className}>
        <SectionTitle title={t("clubs.mightLike.title")} href="/clubs" link={t("clubs.mightLike.all")} />
        <div className="space-y-1">
          {clubs.slice(0, 3).map((c) => (
            <Link key={c.id} href={`/clubs/${c.id}`} className="-mx-2 flex items-center gap-3 rounded-xl p-2 hover:bg-muted">
              <ProjectLogo project={c} size={40} />
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block truncate font-semibold">{c.name}</span>
                <span className="block truncate text-sm text-muted-foreground">{why(c)}</span>
              </span>
            </Link>
          ))}
        </div>
      </section>
    );
  }
  return (
    <section aria-labelledby="clubs-might-like" className={className}>
      <h2 id="clubs-might-like" className="mb-3 text-lg font-bold tracking-tight">{t("clubs.mightLike.title")}</h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {clubs.map((c) => (
          <Link key={c.id} href={`/clubs/${c.id}`} className="flex min-w-0 items-center gap-3 rounded-2xl border border-border bg-card p-3 transition-colors hover:bg-muted">
            <ProjectLogo project={c} size={44} />
            <span className="min-w-0 leading-tight">
              <span className="block truncate font-semibold">{c.name}</span>
              <span className="block truncate text-xs text-muted-foreground">{why(c)}</span>
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}
