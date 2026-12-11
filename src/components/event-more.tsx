"use client";

// More on an event page: what you get (perks), language and who it's for, questions people ask, the
// host club with a Follow button, the rest of a weekly series (with one-tap sign-up for the next
// one), similar events, share buttons and a map link.
import { useEffect, useState } from "react";
import Link from "next/link";
import { collection, doc, getDoc, getDocs, limit, query, Timestamp, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { toast } from "sonner";
import { Check, ChevronDown, Copy, Gift, Map as MapIcon, Send } from "lucide-react";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { ClubBadge } from "@/components/club-settings";
import { ProjectLogo } from "@/components/project-tile";
import { EventCard, formatTime } from "@/components/event-card";
import { gradeLabel } from "@/components/branch-grade";
import { joinEvent } from "@/lib/events";
import { errorText } from "@/lib/errors";
import { t } from "@/i18n/translate";
import { formatDate } from "@/i18n/dates";
import { useNow } from "@/lib/use-now";
import { useLoad } from "@/lib/use-load";
import { ScrollRow } from "@/components/ui/scroll-row";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyEvent = { id: string; [key: string]: any };

const H2 = "mb-3 text-lg font-bold tracking-tight";

export function PerksAndAudience({ event }: { event: AnyEvent }) {
  const perks: string[] = event.perks || [];
  const languages: string[] = event.languages || [];
  const audience: string[] = event.audience || [];
  if (!perks.length && !languages.length && !audience.length) return null;
  return (
    <section className="space-y-4">
      {perks.length > 0 && (
        <div>
          <h2 className={H2}>{t("eventMore.youGet")}</h2>
          <ul className="grid gap-2 sm:grid-cols-2">
            {perks.map((p) => (
              <li key={p} className="flex items-center gap-3 rounded-2xl bg-primary/10 px-4 py-3 text-sm font-semibold">
                <Gift className="size-4 shrink-0 text-primary" /> {p}
              </li>
            ))}
          </ul>
        </div>
      )}
      {(languages.length > 0 || audience.length > 0) && (
        <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
          {languages.length > 0 && (
            <div className="flex gap-2"><dt className="text-muted-foreground">{t("eventMore.language")}</dt>
              <dd className="font-semibold">{languages.map((l) => t(`wizard.lang.${l}`)).join(", ")}</dd></div>
          )}
          {audience.length > 0 && (
            <div className="flex gap-2"><dt className="text-muted-foreground">{t("eventMore.for")}</dt>
              <dd className="font-semibold">{audience.map((g) => gradeLabel(g)).join(", ")}</dd></div>
          )}
        </dl>
      )}
    </section>
  );
}

export function EventFaq({ faq }: { faq?: { q: string; a: string }[] }) {
  if (!faq?.length) return null;
  return (
    <section>
      <h2 className={H2}>{t("eventMore.faq")}</h2>
      <div className="divide-y divide-border rounded-2xl border border-border">
        {faq.map((x, i) => (
          <details key={i} className="group px-4 py-3">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-semibold [&::-webkit-details-marker]:hidden">
              {x.q} <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
            </summary>
            <p className="mt-2 text-sm whitespace-pre-wrap text-muted-foreground">{x.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

/** For officers of a club the host invited to co-host: accept or decline. Only accepted clubs get
 *  organizer access (registrations, check-in). The event updates live, so the banner goes away. */
export function CoHostInviteBanner({ eventId, hostName, invites }: { eventId: string; hostName: string; invites: string[] }) {
  const { user } = useAuth();
  const [busy, setBusy] = useState<"accept" | "decline" | null>(null);
  const key = invites.join(",");
  // The first invited club this student is an officer of.
  const club = useLoad(user && key ? `${user.uid}/${key}` : null, async () => {
    for (const id of key.split(",")) {
      const m = await getDoc(doc(db, `projects/${id}/members`, user!.uid));
      if (m.exists() && m.data().role === "Leader") {
        const p = await getDoc(doc(db, "projects", id));
        return { id, name: String(p.data()?.name || "") };
      }
    }
    return null;
  });

  if (!club) return null;
  const answer = async (accept: boolean) => {
    setBusy(accept ? "accept" : "decline");
    try {
      await httpsCallable(functions, "respondCoHostInvite")({ eventId, projectId: club.id, accept });
      toast.success(accept ? t("eventPage.coHostInvite.accepted", { coHost: club.name }) : t("eventPage.coHostInvite.declined"));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-primary/20 bg-primary/5 p-4 text-sm">
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-foreground">{t("eventPage.coHostInvite.title", { club: hostName, coHost: club.name })}</p>
        <p className="mt-0.5 text-muted-foreground">{t("eventPage.coHostInvite.body", { coHost: club.name })}</p>
      </div>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" loading={busy === "decline"} disabled={!!busy} onClick={() => answer(false)}>{t("eventPage.coHostInvite.decline")}</Button>
        <Button size="sm" loading={busy === "accept"} disabled={!!busy} onClick={() => answer(true)}>{t("eventPage.coHostInvite.accept")}</Button>
      </div>
    </div>
  );
}

/** The host club (and co-hosts) with Follow (not for the club's own members). */
export function HostCard({ projectId, coHostIds = [] }: { projectId: string; coHostIds?: string[] }) {
  const { user } = useAuth();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [clubs, setClubs] = useState<{ id: string; data: any }[]>([]);
  const [following, setFollowing] = useState(false);
  // Members (officers included) already get the club's posts and events: no Follow for them.
  const [member, setMember] = useState(false);
  const coKey = coHostIds.join(",");

  useEffect(() => {
    const ids = [projectId, ...coKey.split(",").filter(Boolean)];
    Promise.all(ids.map((id) => getDoc(doc(db, "projects", id))))
      .then((snaps) => setClubs(snaps.filter((s) => s.exists()).map((s) => ({ id: s.id, data: s.data() }))))
      .catch(() => {});
  }, [projectId, coKey]);
  useEffect(() => {
    if (!user) return;
    getDoc(doc(db, "users", user.uid, "following", `project_${projectId}`)).then((s) => setFollowing(s.exists())).catch(() => {});
    getDoc(doc(db, `projects/${projectId}/members`, user.uid)).then((s) => setMember(s.exists())).catch(() => {});
  }, [user, projectId]);

  const toggle = async () => {
    try {
      const res = await httpsCallable<object, { following: boolean }>(functions, "toggleFollow")({ targetId: projectId, targetType: "project" });
      setFollowing(res.data.following);
      toast.success(res.data.following ? t("eventMore.followingNow") : t("eventMore.unfollowed"));
    } catch (e) {
      toast.error(errorText(e, t("project.followFailed")));
    }
  };

  if (!clubs.length) return null;
  const [host, ...co] = clubs;
  return (
    <section className="rounded-2xl border border-border p-5">
      <p className="mb-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t("eventMore.hostedBy")}</p>
      {/* On phones Follow goes on its own line, so the club's name isn't squeezed to a few letters */}
      <div className="flex flex-wrap items-center gap-4 sm:flex-nowrap">
        <Link href={`/clubs/${host.id}`} className="shrink-0">
          <ProjectLogo project={host.data} size={56} />
        </Link>
        <div className="min-w-0 flex-1">
          <Link href={`/clubs/${host.id}`} className="line-clamp-2 font-semibold [overflow-wrap:anywhere] hover:underline">{host.data.name}</Link>
          <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <ClubBadge clubType={host.data.clubType} />
            {t("eventMore.members", { n: host.data.memberCount || 1 })}
          </p>
        </div>
        {user && !member && (
          <Button variant={following ? "secondary" : "outline"} size="sm" className="w-full sm:w-auto" onClick={toggle}>
            {following ? <><Check data-icon="inline-start" /> {t("eventMore.following")}</> : t("eventMore.follow")}
          </Button>
        )}
      </div>
      {co.length > 0 && (
        <p className="mt-3 text-sm text-muted-foreground">
          {t("eventMore.withCoHosts")} {co.map((c, i) => (
            <span key={c.id}>{i > 0 && ", "}<Link href={`/clubs/${c.id}`} className="font-semibold text-foreground hover:underline">{c.data.name}</Link></span>
          ))}
        </p>
      )}
    </section>
  );
}

/** A weekly series: the other weeks, and "Sign up for next week" in one tap. */
export function SeriesStrip({ event }: { event: AnyEvent }) {
  const now = useNow();
  const { user } = useAuth();
  const [items, setItems] = useState<AnyEvent[]>([]);
  const [mine, setMine] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");

  useEffect(() => {
    if (!event.seriesId) return;
    getDocs(query(collection(db, "events"), where("approvalStatus", "==", "Approved"), where("seriesId", "==", event.seriesId), limit(20)))
      .then((snap) => setItems(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as AnyEvent)
        .sort((a, b) => (a.startDateTime?.toMillis?.() ?? 0) - (b.startDateTime?.toMillis?.() ?? 0))))
      .catch(() => {});
  }, [event.seriesId]);
  useEffect(() => {
    if (!user || !items.length) return;
    Promise.all(items.map((e) => getDoc(doc(db, `events/${e.id}/attendees`, user.uid)).catch(() => null)))
      .then((snaps) => setMine(Object.fromEntries(snaps.map((s, i) => [items[i].id, s?.data()?.status || ""]))));
  }, [user, items]);

  if (!event.seriesId || items.length < 2) return null;
  const next = items.find((e) => e.id !== event.id && (e.startDateTime?.toMillis?.() ?? 0) > now && e.status !== "Cancelled");
  const simple = (e: AnyEvent) => !e.team && (e.registrationType || "rsvp") === "rsvp" && !(e.questions || []).length && !e.membersOnly;

  const signUp = async (e: AnyEvent) => {
    setBusy(e.id);
    try {
      const res = await joinEvent(user!.uid, e.id);
      setMine((m) => ({ ...m, [e.id]: res.status === "waitlisted" ? "Waitlisted" : "Registered" }));
      toast.success(res.status === "waitlisted" ? t("eventPage.waitlistedToast") : t("eventMore.signedUpNext"));
    } catch (err) {
      toast.error(errorText(err, t("eventPage.registerFailed")));
    } finally {
      setBusy("");
    }
  };

  return (
    <section>
      <h2 className={H2}>{t("eventMore.series", { n: items.length })}</h2>
      {next && user && !mine[next.id] && (next.registrationType || "rsvp") !== "dropin" && (
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-2xl border border-primary/25 bg-primary/5 p-4">
          <p className="min-w-0 flex-1 text-sm">
            <span className="font-semibold">{t("eventMore.nextOne")}</span> {when(next)}
          </p>
          {simple(next)
            ? <Button size="sm" loading={busy === next.id} onClick={() => signUp(next)}>{t("eventMore.signUpNext")}</Button>
            : <Link href={`/events/${next.id}`} className={buttonVariants({ size: "sm" })}>{t("eventMore.openNext")}</Link>}
        </div>
      )}
      <ScrollRow as="ol" className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
        {items.map((e) => {
          const past = (e.endDateTime?.toMillis?.() ?? 0) < now;
          const on = e.id === event.id;
          return (
            <li key={e.id} className="shrink-0">
              <Link href={`/events/${e.id}`} aria-current={on ? "page" : undefined}
                className={`flex w-36 flex-col rounded-2xl border p-3 text-sm transition-colors ${on ? "border-primary bg-primary/5" : "border-border hover:bg-muted"} ${past ? "opacity-60" : ""}`}>
                <span className="text-xs font-semibold text-muted-foreground">{t("eventMore.weekN", { n: e.seriesIndex || 0 })}</span>
                <span className="font-semibold">{when(e)}</span>
                {mine[e.id] && <span className="mt-1 text-xs font-semibold text-success">{mine[e.id] === "CheckedIn" ? t("eventMore.wentThere") : mine[e.id] === "Waitlisted" ? t("eventPage.onWaitlist") : t("eventMore.signedUp")}</span>}
              </Link>
            </li>
          );
        })}
      </ScrollRow>
    </section>
  );
}

const when = (e: AnyEvent) => {
  const d: Date | null = e.startDateTime?.toDate?.() ?? null;
  return d ? `${formatDate(d, { weekday: "short", day: "numeric", month: "short" })} · ${formatTime(d)}` : "";
};

/** Up to three upcoming events in the same category. */
export function SimilarEvents({ event }: { event: AnyEvent }) {
  const [items, setItems] = useState<AnyEvent[]>([]);
  useEffect(() => {
    if (!event.category) return;
    getDocs(query(collection(db, "events"), where("approvalStatus", "==", "Approved"), where("category", "==", event.category),
      where("startDateTime", ">=", Timestamp.now()), limit(8)))
      .then((snap) => setItems(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as AnyEvent)
        .filter((e) => e.id !== event.id && e.status !== "Cancelled" && (!event.seriesId || e.seriesId !== event.seriesId))
        .slice(0, 3)))
      .catch(() => setItems([]));
  }, [event.id, event.category, event.seriesId]);
  if (!items.length) return null;
  return (
    <section>
      <h2 className={H2}>{t("eventMore.similar")}</h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {items.map((e) => <EventCard key={e.id} event={e} compact />)}
      </div>
    </section>
  );
}

/** block: full-width buttons; compact: icons only (phones), with the words as their labels. */
export function ShareButtons({ eventId, title, block = false, compact = false }: { eventId: string; title: string; block?: boolean; compact?: boolean }) {
  const [copied, setCopied] = useState(false);
  const link = typeof window === "undefined" ? "" : `${window.location.origin}/events/${eventId}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* blocked */ }
  };
  if (compact) {
    const icon = "size-9 rounded-lg";
    return (
      <>
        <a className={buttonVariants({ variant: "outline", size: "icon", className: icon })} target="_blank" rel="noreferrer"
          href={`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(title)}`}
          aria-label={t("wizard.shareTelegram")} title={t("wizard.shareTelegram")}>
          <Send />
        </a>
        <Button variant="outline" size="icon" className={icon} onClick={copy}
          aria-label={copied ? t("wizard.copied") : t("eventMore.copyLink")} title={t("eventMore.copyLink")}>
          {copied ? <Check /> : <Copy />}
        </Button>
      </>
    );
  }
  return (
    <div className={block ? "grid gap-2 [&>*]:w-full" : "flex flex-wrap gap-2"}>
      <a className={buttonVariants({ variant: "outline", size: block ? "default" : "sm" })} target="_blank" rel="noreferrer"
        href={`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(title)}`}>
        <Send data-icon="inline-start" /> {t("wizard.shareTelegram")}
      </a>
      <Button variant="outline" size={block ? "default" : "sm"} onClick={copy}>
        {copied ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />} {copied ? t("wizard.copied") : t("eventMore.copyLink")}
      </Button>
    </div>
  );
}

/** "Open in maps" for an in-person event (Yandex is what most students here use; Google too). */
export function MapLinks({ address, city }: { address: string; city?: string }) {
  if (!address) return null;
  const q = encodeURIComponent([address, city].filter(Boolean).join(", "));
  return (
    <span className="flex flex-wrap gap-3 text-xs font-semibold">
      <a href={`https://yandex.uz/maps/?text=${q}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
        <MapIcon className="size-3.5" /> {t("eventMore.yandexMaps")}
      </a>
      <a href={`https://www.google.com/maps/search/?api=1&query=${q}`} target="_blank" rel="noreferrer" className="text-primary hover:underline">
        {t("eventMore.googleMaps")}
      </a>
    </span>
  );
}
