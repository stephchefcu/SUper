"use client";

import { ArrowRight, Zap } from "lucide-react";
import Link from "next/link";
import { useAuth } from "@/components/auth-provider";
import { PageHeader } from "@/components/page-header";
import { COUNSELORS } from "@/lib/counselors";
import { CoverArt } from "@/components/event-card";
import { t } from "@/i18n/translate";

// Mirrors the server's lazy daily reset (functions: spendSparks, Asia/Tashkent day).
const SPARKS_PER_DAY = 20;
const tashkentDay = (ms: number) => new Date(ms + 5 * 60 * 60 * 1000).toISOString().slice(0, 10);

export default function MindSparkHubPage() {
  const { user } = useAuth();
  const account = user?.userData || {};
  const resetToday = tashkentDay(account.lastTokenReset?.toMillis?.() ?? 0) === tashkentDay(Date.now());
  const sparks: number = resetToday ? (account.dailyAiTokens ?? SPARKS_PER_DAY) : SPARKS_PER_DAY;
  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <PageHeader
        title="MindSpark"
        description={t("mindspark.description")}
        actions={
          <div className="flex items-center gap-2 rounded-full bg-gold px-3.5 py-1.5 text-sm font-semibold text-gold-foreground" title={t("mindspark.sparksHint")}>
            <Zap className="size-4" />
            <span className="font-brand font-bold">{sparks}</span>
            <span className="text-white/85">{t("mindspark.sparksLeft")}</span>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-x-5 gap-y-8 md:grid-cols-3">
        {Object.entries(COUNSELORS).map(([id, c]) => (
          <Link key={id} href={`/mindspark/chat?agent=${id}`} className="group flex min-w-0 flex-col gap-3">
            <div className="relative aspect-[16/9] overflow-hidden rounded-2xl md:aspect-[2/1]">
              <CoverArt color={c.color} word={c.word} />
            </div>
            <div className="px-0.5">
              <h2 className="text-lg font-bold transition-colors group-hover:text-primary">{c.name}</h2>
              <p className="mt-0.5 text-sm text-muted-foreground">{t(`mindspark.counselors.${id}`)}</p>
              <span className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-primary">
                {t("mindspark.start")} <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
              </span>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
