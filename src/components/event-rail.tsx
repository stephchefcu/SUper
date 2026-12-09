"use client";

// The organizer's left rail on laptops, as in the design: the event's create (or edit) steps, then
// its pages after publishing (event page, attendees, insights, report). Used by the event form and
// the organizer pages of one event, so they can move between them.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { WIZARD_STEPS } from "@/components/event-form-parts";

type Wizard = { step: number; onStep: (i: number) => void; canJump: (i: number) => boolean };

export function EventRail({ eventId, title, wizard, ended = false, approved = true }: {
  eventId?: string; title?: string; wizard?: Wizard; ended?: boolean; approved?: boolean;
}) {
  const t = useTranslations();
  const pathname = usePathname();
  const after = [
    { href: eventId ? `/events/${eventId}` : "", label: t("eventRail.eventPage"), show: true },
    { href: eventId ? `/events/${eventId}/attendees` : "", label: t("eventPage.attendees"), show: true },
    { href: eventId ? `/events/${eventId}/insights` : "", label: t("eventPage.insights"), show: approved },
    { href: eventId ? `/events/${eventId}/report` : "", label: t("eventRail.report"), show: approved && ended },
  ].filter((l) => l.show || !eventId);
  return (
    <nav aria-label={t("eventRail.label")} className="sticky top-8 space-y-6">
      {title && <p className="line-clamp-3 font-semibold leading-snug [overflow-wrap:anywhere]">{title}</p>}
      <div className="space-y-1">
        <p className="px-3 pb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t(eventId ? "eventRail.edit" : "eventRail.create")}</p>
        {wizard ? (
          <ol className="space-y-1" aria-label={t("wizard.steps")}>
            {WIZARD_STEPS.map((s, i) => {
              const done = i < wizard.step;
              const on = i === wizard.step;
              return (
                <li key={s}>
                  <button type="button" disabled={!wizard.canJump(i)} onClick={() => wizard.onStep(i)} aria-current={on ? "step" : undefined}
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-semibold transition-colors disabled:cursor-default ${on ? "bg-muted text-foreground" : "text-muted-foreground enabled:hover:bg-muted enabled:hover:text-foreground"}`}>
                    <span className={`flex size-6 shrink-0 items-center justify-center rounded-full border text-xs tabular-nums ${done ? "border-primary bg-primary text-primary-foreground" : on ? "border-foreground text-foreground" : "border-border"}`}>
                      {done ? <Check className="size-3.5" strokeWidth={3} /> : i + 1}
                    </span>
                    {t(`wizard.step.${s}`)}
                  </button>
                </li>
              );
            })}
          </ol>
        ) : eventId && !ended ? (
          <RailLink href={`/events/${eventId}/edit`} active={pathname === `/events/${eventId}/edit`}>{t("eventPage.edit")}</RailLink>
        ) : null}
      </div>
      <div className="space-y-1">
        <p className="px-3 pb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t("eventRail.afterPublishing")}</p>
        {after.map((l) => eventId ? (
          <RailLink key={l.label} href={l.href} active={pathname === l.href}>{l.label}</RailLink>
        ) : (
          <span key={l.label} className="block px-3 py-2 text-sm font-semibold text-muted-foreground/60">{l.label}</span>
        ))}
      </div>
    </nav>
  );
}

function RailLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link href={href} aria-current={active ? "page" : undefined}
      className={`block rounded-xl px-3 py-2 text-sm font-semibold transition-colors ${active ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
      {children}
    </Link>
  );
}
