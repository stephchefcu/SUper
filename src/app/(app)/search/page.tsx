"use client";

// Search results: everything that matches, grouped by kind (or one kind at a time), with a few filters.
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
import { sideMenuItem } from "@/components/side-menu";
import { ScrollRow } from "@/components/ui/scroll-row";

const TABS = ["all", "project", "event", "user"] as const;
type Tab = (typeof TABS)[number];
const NO_RESULTS: SearchResult[] = [];
const GROUP_MAX = 5;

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

  const row = (r: SearchResult) => (
    <li key={`${r.type}-${r.id}`}>
      <Link href={hrefFor(r)} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted">
        <ResultPicture r={r} />
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate font-semibold">{r.title}</span>
          <span className="block truncate text-sm text-muted-foreground">{subtitle(r)}</span>
        </span>
      </Link>
    </li>
  );
  const LIST = "divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card";
  const upcomingBox = (
    <label className="flex items-center gap-2 text-sm font-medium">
      <input type="checkbox" checked={upcomingOnly} onChange={(e) => setUpcomingOnly(e.target.checked)} className="size-4 accent-primary" />
      {t("searchPage.upcomingOnly")}
    </label>
  );

  return (
    // Laptops: filters in a column on the left, results grouped by kind (as in the design)
    <div className="grid gap-8 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-10">
      {/* Shown before the first search too, so the page lines up with the other pages that have a menu */}
      <aside className="hidden lg:block">
        <div className="sticky top-8 space-y-5">
          <div className="space-y-1" role="tablist" aria-orientation="vertical">
            {TABS.map((x) => (
              <button key={x} type="button" role="tab" aria-selected={tab === x} onClick={() => setTab(x)}
                className={`w-full justify-between ${sideMenuItem(tab === x)}`}>
                {t(`searchPage.tabs.${x}`)} <span className="tabular-nums">{results && q.trim() ? count(x) : ""}</span>
              </button>
            ))}
          </div>
          {(tab === "all" || tab === "event") && <div className="px-3.5">{upcomingBox}</div>}
        </div>
      </aside>
      <div className="min-w-0 space-y-6">
      <PageHeader title={t("searchPage.title")} description={t("searchPage.intro")} />
      <form onSubmit={submit} role="search" className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted-foreground" />
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={t("nav.search")} aria-label={t("search.title")} className="h-12 pl-11 text-base" />
      </form>

      {q.trim() && (
        <div className="flex flex-wrap items-center justify-between gap-3 lg:hidden">
          <ScrollRow fade="1.5rem" className="flex gap-1 overflow-x-auto rounded-xl bg-secondary p-1 no-scrollbar" role="tablist">
            {TABS.map((x) => (
              <button key={x} type="button" role="tab" aria-selected={tab === x} onClick={() => setTab(x)}
                className={`rounded-lg px-3.5 py-1.5 text-sm font-semibold whitespace-nowrap transition-colors ${tab === x ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
                {t(`searchPage.tabs.${x}`)} <span className="text-muted-foreground tabular-nums">{results ? count(x) : ""}</span>
              </button>
            ))}
          </ScrollRow>
          {(tab === "all" || tab === "event") && upcomingBox}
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
      ) : tab === "all" ? (
        // All: one group per kind, up to five each, with a link to the rest
        <div className="space-y-8">
          {(["event", "project", "user"] as const).filter((k) => count(k) > 0).map((k) => (
            <section key={k} aria-labelledby={`results-${k}`}>
              <div className="mb-3 flex items-baseline justify-between gap-3">
                <h2 id={`results-${k}`} className="text-lg font-bold tracking-tight">{t(`searchPage.tabs.${k}`)}</h2>
                {count(k) > GROUP_MAX && (
                  <button type="button" onClick={() => setTab(k)} className="text-sm font-semibold text-primary hover:underline">
                    {t("searchPage.tabs.all")} {count(k)}
                  </button>
                )}
              </div>
              <ul className={LIST}>{shown.filter((r) => r.type === k).slice(0, GROUP_MAX).map(row)}</ul>
            </section>
          ))}
        </div>
      ) : (
        <ul className={LIST}>{list.map(row)}</ul>
      )}
      </div>
    </div>
  );
}
