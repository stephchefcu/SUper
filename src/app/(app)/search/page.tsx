"use client";

// Search results: everything that matches, in tabs (all, clubs, events, people), with a few filters.
// Latin and Cyrillic spellings both match ("shaxmat" finds "Шахматы"). Opened from the search box's
// "See all results", or with /search?q=… directly.
import { Suspense, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Search } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Input } from "@/components/ui/input";
import { RowsSkeleton } from "@/components/skeletons";
import { ResultPicture, hrefFor, subtitle } from "@/components/global-search-modal";
import { searchAll, type SearchResult } from "@/lib/search";
import { useBlockedIds } from "@/lib/people";
import { t } from "@/i18n/translate";
import { useLoad } from "@/lib/use-load";
import { useNow } from "@/lib/use-now";

const TABS = ["all", "project", "event", "user"] as const;
type Tab = (typeof TABS)[number];
const NO_RESULTS: SearchResult[] = [];

export default function SearchPage() {
  return <Suspense fallback={null}><SearchResults /></Suspense>;
}

function SearchResults() {
  const params = useSearchParams();
  const router = useRouter();
  const q = params.get("q") || "";
  const [text, setText] = useState(q);
  // A new search from elsewhere (the header box, back/forward) replaces what's typed here.
  const [shownQ, setShownQ] = useState(q);
  if (q !== shownQ) { setShownQ(q); setText(q); }
  const [tab, setTab] = useState<Tab>("all");
  const [upcomingOnly, setUpcomingOnly] = useState(true);
  const blocked = useBlockedIds();
  const found = useLoad(q.trim() ? q : null, () => searchAll(q, 30));
  const results: SearchResult[] | null = q.trim() ? found ?? null : NO_RESULTS;
  const now = useNow();

  const shown = useMemo(() => (results || [])
    .filter((r) => r.type !== "user" || !blocked.has(r.id))
    .filter((r) => r.type !== "event" || !upcomingOnly || (r.startMs ?? 0) >= now - 6 * 3600_000), [results, blocked, upcomingOnly, now]);
  const count = (x: Tab) => (x === "all" ? shown.length : shown.filter((r) => r.type === x).length);
  const list = tab === "all" ? shown : shown.filter((r) => r.type === tab);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    router.replace(`/search?q=${encodeURIComponent(text.trim())}`);
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader title={t("searchPage.title")} description={t("searchPage.intro")} />
      <form onSubmit={submit} role="search" className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted-foreground" />
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={t("nav.search")} aria-label={t("search.title")} className="h-12 pl-11 text-base" />
      </form>

      {q.trim() && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-1 overflow-x-auto rounded-xl bg-secondary p-1 no-scrollbar" role="tablist">
            {TABS.map((x) => (
              <button key={x} type="button" role="tab" aria-selected={tab === x} onClick={() => setTab(x)}
                className={`rounded-lg px-3.5 py-1.5 text-sm font-semibold whitespace-nowrap transition-colors ${tab === x ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
                {t(`searchPage.tabs.${x}`)} <span className="text-muted-foreground tabular-nums">{results ? count(x) : ""}</span>
              </button>
            ))}
          </div>
          {(tab === "all" || tab === "event") && (
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={upcomingOnly} onChange={(e) => setUpcomingOnly(e.target.checked)} className="size-4 accent-primary" />
              {t("searchPage.upcomingOnly")}
            </label>
          )}
        </div>
      )}

      {!q.trim() ? (
        <p className="py-10 text-center text-sm text-muted-foreground">{t("search.hint")}</p>
      ) : results === null ? (
        <RowsSkeleton count={6} />
      ) : list.length === 0 ? (
        <div className="py-10 text-center">
          <p className="font-semibold">{t("search.noMatch", { query: q })}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t("search.noMatchHint")}</p>
        </div>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {list.map((r) => (
            <li key={`${r.type}-${r.id}`}>
              <Link href={hrefFor(r)} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted">
                <ResultPicture r={r} />
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate font-semibold">{r.title}</span>
                  <span className="block truncate text-sm text-muted-foreground">{subtitle(r)}</span>
                </span>
                {tab === "all" && <span className="shrink-0 rounded-full bg-secondary px-2.5 py-0.5 text-xs font-semibold text-muted-foreground">{t(`searchPage.kind.${r.type}`)}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
