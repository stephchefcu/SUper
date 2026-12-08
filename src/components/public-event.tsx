"use client";

// An event's page for someone who isn't signed in (a link shared in Telegram, a poster QR): the
// poster, time, place and description. Registering, who's going and comments need an account, so the
// buttons lead to sign-in and come back here afterwards.
import { useEffect, useState } from "react";
import Link from "next/link";
import { Calendar as CalendarIcon, MapPin, Video, Wallet } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { RichText } from "@/components/rich-text";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Wordmark } from "@/components/auth-shell";
import { CategoryTag, formatTime } from "@/components/event-card";
import { EventFaq, MapLinks, PerksAndAudience } from "@/components/event-more";
import { formatUzs } from "@/lib/money";
import { t } from "@/i18n/translate";
import { formatDate } from "@/i18n/dates";

interface PublicEvent {
  id: string; title: string; category: string; startMs: number | null; endMs: number | null; virtual: boolean;
  location: string; city: string; branch: string; host: string; description: string;
  price: { amount: number; note: string } | null; perks: string[]; faq: { q: string; a: string }[];
  languages: string[]; audience: string[]; registrationType: string; cancelled: boolean;
}

export function PublicEventView({ id }: { id: string }) {
  const [event, setEvent] = useState<PublicEvent | null>(null);
  const [missing, setMissing] = useState(false);
  // The poster is the image a shared link shows; its URL carries a build hash, so take it from the page's own tags.
  const [poster, setPoster] = useState("");
  const next = encodeURIComponent(`/events/${id}`);

  useEffect(() => {
    fetch(`/api/events/${id}/public`).then(async (r) => {
      if (!r.ok) throw new Error(String(r.status));
      setEvent(await r.json());
      setPoster(document.querySelector<HTMLMetaElement>('meta[property="og:image"]')?.content || "");
    }).catch(() => setMissing(true));
  }, [id]);

  const start = event?.startMs ? new Date(event.startMs) : null;
  const end = event?.endMs ? new Date(event.endMs) : null;

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-3 px-4">
          <Link href="/" aria-label="SUper home"><Wordmark className="text-2xl" /></Link>
          <div className="flex items-center gap-2">
            <span className="hidden sm:block"><LanguageSwitcher variant="inline" /></span>
            <Link href={`/?next=${next}`} className={buttonVariants({ variant: "ghost", size: "sm" })}>{t("publicEvent.signIn")}</Link>
            <Link href="/register" className={buttonVariants({ size: "sm" })}>{t("publicEvent.join")}</Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-8 px-4 py-6">
        {missing && (
          <div className="py-20 text-center">
            <p className="font-semibold">{t("publicEvent.missing")}</p>
            <Link href={`/?next=${next}`} className={`${buttonVariants()} mt-4`}>{t("publicEvent.signInToSee")}</Link>
          </div>
        )}
        {!event && !missing && <div className="h-72 animate-pulse rounded-3xl bg-secondary" />}
        {event && (
          <>
            {/* The poster: the same image a shared link shows (cover photos need an account). */}
            {poster && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={poster} alt="" onError={() => setPoster("")} className="aspect-[1200/630] w-full rounded-3xl bg-secondary object-cover" />
            )}

            <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_320px]">
              <div className="min-w-0 space-y-8">
                <div className="space-y-3">
                  {event.category && <CategoryTag category={event.category} />}
                  <h1 className="font-brand text-3xl leading-tight font-bold tracking-tight md:text-4xl">{event.title}</h1>
                  <p className="text-muted-foreground">{t("eventPage.hostedBy")} <span className="font-semibold text-foreground">{event.host}</span></p>
                  {event.cancelled && <p className="inline-flex rounded-full bg-destructive px-3 py-1 text-sm font-semibold text-white">{t("eventPage.cancelled")}</p>}
                </div>

                <ul className="space-y-4">
                  <Row icon={<CalendarIcon />} title={start ? formatDate(start, { weekday: "long", month: "long", day: "numeric" }) : "—"}
                    detail={start ? `${formatTime(start)}${end ? ` – ${formatTime(end)}` : ""}` : ""} />
                  <Row icon={event.virtual ? <Video /> : <MapPin />}
                    title={event.virtual ? t("events.online") : event.location || event.city || t("events.locationTba")}
                    detail={event.virtual ? t("publicEvent.linkAfterSignUp") : [event.branch ? t("eventPage.branchName", { branch: event.branch }) : "", event.city].filter(Boolean).join(" · ")}>
                    {!event.virtual && event.location && <MapLinks address={event.location} city={event.city} />}
                  </Row>
                  {event.price && <Row icon={<Wallet />} title={formatUzs(event.price.amount)} detail={[event.price.note, t("eventPage.feeInPerson")].filter(Boolean).join(" · ")} />}
                </ul>

                <PerksAndAudience event={event} />

                <section>
                  <h2 className="mb-3 text-lg font-bold tracking-tight">{t("eventPage.about")}</h2>
                  <RichText html={event.description} className="max-w-prose text-foreground/80" />
                </section>

                <EventFaq faq={event.faq} />
              </div>

              <aside>
                <div className="sticky top-24 space-y-3 rounded-3xl border border-border bg-card p-6 shadow-xl shadow-black/5">
                  <p className="font-brand text-2xl font-bold text-primary">{event.price ? formatUzs(event.price.amount) : t("eventPage.free")}</p>
                  <p className="text-sm text-muted-foreground">
                    {event.registrationType === "dropin" ? t("eventPage.dropIn") : t("publicEvent.signInToRegister")}
                  </p>
                  {!event.cancelled && (
                    <Link href={`/?next=${next}`} className={buttonVariants({ size: "lg", className: "w-full" })}>
                      {event.registrationType === "dropin" ? t("publicEvent.signIn") : t("publicEvent.signInAndRegister")}
                    </Link>
                  )}
                  <Link href="/register" className={buttonVariants({ variant: "ghost", className: "w-full" })}>{t("publicEvent.newHere")}</Link>
                  <p className="text-center text-xs text-muted-foreground">{t("publicEvent.whoNeedsAccount")}</p>
                </div>
              </aside>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

function Row({ icon, title, detail, children }: { icon: React.ReactNode; title: string; detail: string; children?: React.ReactNode }) {
  return (
    <li className="flex gap-4">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-muted-foreground [&_svg]:size-5">{icon}</span>
      <span className="min-w-0 space-y-0.5">
        <span className="block font-semibold">{title}</span>
        {detail && <span className="block text-sm text-muted-foreground">{detail}</span>}
        {children}
      </span>
    </li>
  );
}
