"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";

// Server-computed profile completion (Progressive Onboarding). 60% is the Collab gate.
// A quiet grey panel with a thin ruby bar; hidden at 100%.
export function ProfileCompletionCard({ score, href, onAction }: { score: number; href?: string; onAction?: () => void }) {
  const t = useTranslations("profileCompletion");
  if (score >= 100) return null;
  const action = "mt-3 inline-block text-sm font-semibold text-primary hover:underline";
  return (
    <section className="rounded-2xl bg-secondary p-5">
      <p className="font-semibold">{t("done", { score })}</p>
      <div className="my-3 h-1.5 overflow-hidden rounded-full bg-background" role="progressbar" aria-valuenow={score} aria-valuemin={0} aria-valuemax={100} aria-label={t("aria")}>
        <div className="h-full rounded-full bg-primary transition-all duration-700" style={{ width: `${score}%` }} />
      </div>
      <p className="text-sm text-muted-foreground">{score >= 60 ? t("almost") : t("reach60")}</p>
      {href ? (
        <Link href={href} className={action}>{t("finish")}</Link>
      ) : (
        <button type="button" onClick={onAction} className={action}>{t("finish")}</button>
      )}
    </section>
  );
}
