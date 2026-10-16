"use client";

import Link from "next/link";
import { BellRing } from "lucide-react";
import { topicColor, type Topic } from "@/lib/topics";
import { t } from "@/i18n/translate";

/** The topics beside the threads (desktop) or as a row of chips (phones); a bell marks the ones you follow. */
export function TopicNav({ topics, activeId, onRequest, followed }: { topics: Topic[] | null; activeId?: string; onRequest: () => void; followed?: Set<string> | null }) {
  return (
    <>
      {/* Phones: one row of chips that scrolls sideways */}
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 no-scrollbar lg:hidden">
        <TopicChip href="/sugram" label={t("sugram.allTopics")} active={!activeId} />
        {(topics || []).map((t) => <TopicChip key={t.id} href={`/sugram/${t.id}`} label={t.name} color={topicColor(t)} active={activeId === t.id} />)}
        <button type="button" onClick={onRequest} className="inline-flex h-9 shrink-0 items-center rounded-full px-3 text-sm font-semibold whitespace-nowrap text-primary">
          {t("sugram.requestTopic")}
        </button>
      </div>

      {/* Larger screens: a list with each topic's thread count */}
      <aside className="hidden lg:block">
        <h2 className="mb-2 px-3 text-sm font-semibold text-muted-foreground">{t("sugram.topics")}</h2>
        <nav aria-label={t("sugram.topics")} className="space-y-0.5">
          <TopicLink href="/sugram" label={t("sugram.allTopics")} active={!activeId} />
          {topics === null
            ? [1, 2, 3].map((i) => <div key={i} className="mx-3 my-2 h-5 animate-pulse rounded bg-secondary" />)
            : topics.map((tp) => <TopicLink key={tp.id} href={`/sugram/${tp.id}`} label={tp.name} color={topicColor(tp)} count={tp.threadCount} active={activeId === tp.id} followed={!!followed?.has(tp.id)} />)}
        </nav>
        <button type="button" onClick={onRequest} className="mt-3 px-3 text-sm font-semibold text-primary hover:underline">{t("sugram.requestTopic")}</button>
      </aside>
    </>
  );
}

function TopicLink({ href, label, color, count, active, followed }: { href: string; label: string; color?: string; count?: number; active: boolean; followed?: boolean }) {
  return (
    <Link href={href} aria-current={active ? "page" : undefined}
      className={`flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm transition-colors ${active ? "bg-primary font-semibold text-primary-foreground" : "text-foreground/80 hover:bg-muted"}`}>
      {color && <span className="size-2.5 shrink-0 rounded-full ring-2 ring-white/60" style={{ background: color }} />}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {followed && <BellRing className={`size-3.5 shrink-0 ${active ? "text-primary-foreground/80" : "text-primary"}`} aria-label={t("sugram.followedTopic")} />}
      {!!count && <span className={`text-xs tabular-nums ${active ? "text-primary-foreground/75" : "text-muted-foreground"}`}>{count}</span>}
    </Link>
  );
}

function TopicChip({ href, label, color, active }: { href: string; label: string; color?: string; active: boolean }) {
  return (
    <Link href={href} aria-current={active ? "page" : undefined}
      className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-full border px-3.5 text-sm font-medium whitespace-nowrap transition-colors ${active ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:text-foreground"}`}>
      {color && <span className="size-2 rounded-full" style={{ background: color }} />}
      {label}
    </Link>
  );
}
