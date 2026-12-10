"use client";

// The organizer's left rail on laptops, as in the design: the event's create (or edit) steps, then
// its pages after publishing (event page, attendees, insights, report). Used by the event form and
// the organizer pages of one event, so they can move between them.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { WIZARD_STEPS } from "@/components/event-form-parts";
import { sideMenuItem } from "@/components/side-menu";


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
        <p className="px-3.5 pb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t(eventId ? "eventRail.edit" : "eventRail.create")}</p>
        {wizard ? (
          <ol className="space-y-1" aria-label={t("wizard.steps")}>
            {WIZARD_STEPS.map((s, i) => {
              const done = i < wizard.step;
              const on = i === wizard.step;
              return (
                <li key={s}>
                  <button type="button" disabled={!wizard.canJump(i)} onClick={() => wizard.onStep(i)} aria-current={on ? "step" : undefined}
                    className={`w-full disabled:cursor-default disabled:hover:bg-transparent disabled:hover:text-muted-foreground ${sideMenuItem(on)}`}>
                    <span className={`flex size-6 shrink-0 items-center justify-center rounded-full border text-xs tabular-nums ${on ? "border-primary-foreground text-primary-foreground" : done ? "border-primary bg-primary text-primary-foreground" : "border-border"}`}>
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
        <p className="px-3.5 pb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t("eventRail.afterPublishing")}</p>
        {after.map((l) => eventId ? (
          <RailLink key={l.label} href={l.href} active={pathname === l.href}>{l.label}</RailLink>
        ) : (
          <span key={l.label} className="flex h-10 items-center px-3.5 text-sm font-semibold text-muted-foreground/60">{l.label}</span>
        ))}
      </div>
    </nav>
  );
}

function RailLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link href={href} aria-current={active ? "page" : undefined}
      className={sideMenuItem(active)}>
      {children}
    </Link>
  );
}
