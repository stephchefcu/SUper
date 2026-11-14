"use client";

// Home's "Getting started" checklist for new students: six first steps that tick themselves off from
// what SUper already knows (profile, photo, Telegram, follows, tickets, goals). It hides once every
// step is done, or when the student closes it (remembered on this device).
import Link from "next/link";
import { useEffect, useState } from "react";
import { BookOpen, Check, ChevronRight, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { t } from "@/i18n/translate";

const HIDDEN_KEY = "gettingStartedHidden";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function GettingStarted({ userData, hasTickets }: { userData: Record<string, any>; hasTickets: boolean | null }) {
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    try { setHidden(localStorage.getItem(HIDDEN_KEY) === "1"); } catch { setHidden(false); }
  }, []);

  const steps = [
    { key: "about", href: "/welcome", done: !!userData.intendedMajor || (Array.isArray(userData.skills) && userData.skills.length > 0) },
    { key: "photo", href: "/profile", done: !!(userData.avatarUrl || userData.photoURL) },
    { key: "telegram", href: "/profile", done: !!userData.telegram?.chatId },
    { key: "follow", href: "/projects", done: (userData.followingCount || 0) > 0 },
    { key: "event", href: "/events", done: hasTickets === true },
    { key: "people", href: "/people", done: Array.isArray(userData.goals) && userData.goals.length > 0 },
  ];
  const done = steps.filter((s) => s.done).length;
  if (hidden || hasTickets === null || done === steps.length) return null;

  const close = () => {
    setHidden(true);
    try { localStorage.setItem(HIDDEN_KEY, "1"); } catch { /* not saved: shows again next visit */ }
  };

  return (
    <section aria-labelledby="getting-started" className="relative rounded-3xl border border-border bg-card p-5 sm:p-6">
      <Button variant="ghost" size="icon-sm" onClick={close} aria-label={t("gettingStarted.hide")} className="absolute top-3 right-3 text-muted-foreground">
        <X />
      </Button>
      <div className="pr-8">
        <h2 id="getting-started" className="font-brand text-[22px] leading-tight font-semibold text-heading">{t("gettingStarted.title")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("gettingStarted.intro")}</p>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <Progress value={(done / steps.length) * 100} className="flex-1" aria-label={t("gettingStarted.progress", { done, total: steps.length })} />
        <span className="shrink-0 text-sm font-semibold text-heading">{t("gettingStarted.progress", { done, total: steps.length })}</span>
      </div>
      <ol className="mt-4 grid gap-1 sm:grid-cols-2">
        {steps.map((s) => (
          <li key={s.key}>
            <Link href={s.href} aria-disabled={s.done}
              className={`group flex items-center gap-3 rounded-xl p-2.5 transition-colors ${s.done ? "pointer-events-none" : "hover:bg-muted"}`}>
              <span className={`flex size-7 shrink-0 items-center justify-center rounded-full border-2 ${s.done ? "border-success bg-success text-white" : "border-border"}`}>
                {s.done && <Check className="size-4" strokeWidth={3} />}
              </span>
              <span className="min-w-0 flex-1 leading-tight">
                <span className={`block text-sm font-semibold ${s.done ? "text-muted-foreground line-through" : ""}`}>{t(`gettingStarted.steps.${s.key}.title`)}</span>
                {!s.done && <span className="block text-xs text-muted-foreground">{t(`gettingStarted.steps.${s.key}.hint`)}</span>}
              </span>
              {!s.done && <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />}
            </Link>
          </li>
        ))}
      </ol>
      <Link href="/guide" className="mt-3 inline-flex items-center gap-2 text-sm font-semibold text-primary hover:underline">
        <BookOpen className="size-4" /> {t("gettingStarted.readGuide")}
      </Link>
    </section>
  );
}
