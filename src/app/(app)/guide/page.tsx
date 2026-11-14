"use client";

// "How SUper works": a short guide for new students, one card per part of the app, each with
// the few things worth knowing and a link to try it. Then a handful of common questions.
import Link from "next/link";
import { Award, CalendarDays, Folder, MessagesSquare, Send, ShieldCheck, UserSearch, type LucideIcon } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { t } from "@/i18n/translate";

const SECTIONS: { key: string; icon: LucideIcon; href: string; points: number }[] = [
  { key: "events", icon: CalendarDays, href: "/events", points: 4 },
  { key: "checkin", icon: Award, href: "/profile/record", points: 3 },
  { key: "people", icon: UserSearch, href: "/people", points: 3 },
  { key: "projects", icon: Folder, href: "/projects", points: 3 },
  { key: "community", icon: MessagesSquare, href: "/community", points: 3 },
  { key: "telegram", icon: Send, href: "/profile", points: 3 },
  { key: "safety", icon: ShieldCheck, href: "/profile", points: 3 },
];
const FAQ = ["free", "cancel", "who", "minor", "lost"];

export default function GuidePage() {
  return (
    <div className="mx-auto max-w-4xl space-y-10">
      <PageHeader title={t("guide.title")} description={t("guide.intro")} />

      <ol className="grid gap-4 md:grid-cols-2">
        {SECTIONS.map(({ key, icon: Icon, href, points }, i) => (
          <li key={key} className="flex flex-col gap-4 rounded-3xl border border-border bg-card p-6">
            <div className="flex items-center gap-3">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Icon className="size-5" /></span>
              <div className="min-w-0">
                <p className="text-xs font-bold tracking-wider text-muted-foreground uppercase">{t("guide.step", { n: i + 1 })}</p>
                <h2 className="font-brand text-xl leading-tight font-semibold text-heading">{t(`guide.sections.${key}.title`)}</h2>
              </div>
            </div>
            <ul className="flex-1 space-y-2 text-sm">
              {Array.from({ length: points }, (_, p) => (
                <li key={p} className="flex gap-2">
                  <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-gold" />
                  <span>{t(`guide.sections.${key}.p${p + 1}`)}</span>
                </li>
              ))}
            </ul>
            <Link href={href} className={buttonVariants({ variant: "secondary", className: "self-start" })}>{t(`guide.sections.${key}.cta`)}</Link>
          </li>
        ))}
      </ol>

      <section className="space-y-3">
        <h2 className="font-brand text-[22px] leading-tight font-semibold text-heading">{t("guide.faqTitle")}</h2>
        <div className="divide-y divide-border rounded-3xl border border-border bg-card">
          {FAQ.map((q) => (
            <details key={q} className="group p-5">
              <summary className="cursor-pointer list-none font-semibold marker:hidden">
                <span className="flex items-center justify-between gap-4">
                  {t(`guide.faq.${q}.q`)}
                  <span aria-hidden className="text-xl leading-none text-muted-foreground transition-transform group-open:rotate-45">+</span>
                </span>
              </summary>
              <p className="mt-2 text-sm text-muted-foreground">{t(`guide.faq.${q}.a`)}</p>
            </details>
          ))}
        </div>
      </section>

      <p className="text-center text-sm text-muted-foreground">
        {t("guide.more")} <Link href="/welcome" className="font-semibold text-primary hover:underline">{t("guide.setup")}</Link>
      </p>
    </div>
  );
}
