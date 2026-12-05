"use client";

import { useEffect, useState, useRef } from "react";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";
import { Search, Loader2, CornerDownLeft } from "lucide-react";
import { useRouter } from "next/navigation";
import { searchAll, type SearchResult } from "@/lib/search";
import { useBlockedIds } from "@/lib/people";
import { PersonAvatar } from "@/components/person-avatar";
import { ProjectLogo } from "@/components/project-tile";
import { CoverArt } from "@/components/event-card";
import { categoryStyle } from "@/lib/category-style";
import { StorageImage } from "@/components/storage-image";
import { intlLocale, t } from "@/i18n/translate";

const GROUPS: { type: SearchResult["type"]; label: string }[] = [
  { type: "user", label: "search.people" },
  { type: "project", label: "search.projects" },
  { type: "event", label: "search.events" },
];

export const hrefFor = (r: SearchResult) => r.type === "project" ? `/clubs/${r.id}` : r.type === "event" ? `/events/${r.id}` : `/profile/${r.id}`;

// Search everything (Ctrl/Cmd+K or the search box in the header): results grouped into People, Projects and Events,
// each with its picture; arrow keys move, Enter opens.
export function GlobalSearchModal() {
  const [open, setOpen] = useState(false);
  const [queryText, setQueryText] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const blocked = useBlockedIds();
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const debounceRef = useRef<NodeJS.Timeout | null>(null);
  // Only the latest search may show its results (an earlier, slower one can come back last).
  const latest = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);
  const router = useRouter();

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((open) => !open);
      }
    };
    const customDown = () => setOpen(true);
    document.addEventListener("keydown", down);
    document.addEventListener("open-search", customDown);
    document.documentElement.dataset.searchReady = "1"; // the header opens this dialog from now on
    return () => {
      document.removeEventListener("keydown", down);
      document.removeEventListener("open-search", customDown);
    };
  }, []);

  // Each time it opens, it starts empty: closing clears what was typed and drops any search in flight.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) {
      setQueryText("");
      setResults([]);
      setLoading(false);
    }
  }
  useEffect(() => {
    if (open) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    latest.current++;
  }, [open]);

  const handleQueryChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setQueryText(val);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const id = ++latest.current;
    if (!val.trim()) {
      setResults([]);
      setLoading(false);
      return;
    }
    // Loading from the first keystroke, so "Nothing found" never shows before the search has run.
    setLoading(true);
    debounceRef.current = setTimeout(async () => {
      // Never throws, so the page can't crash on search failure.
      const found = await searchAll(val);
      if (id !== latest.current) return;
      setResults(found.filter((r) => r.type !== "user" || !blocked.has(r.id)));
      setActive(0);
      setLoading(false);
    }, 250);
  };

  // Results in the order they're shown (grouped), so arrow keys follow the screen.
  const ordered = GROUPS.flatMap((g) => results.filter((r) => r.type === g.type));

  const go = (r: SearchResult) => {
    setOpen(false);
    router.push(hrefFor(r));
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!ordered.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = (active + (e.key === "ArrowDown" ? 1 : -1) + ordered.length) % ordered.length;
      setActive(next);
      listRef.current?.querySelector(`[data-index="${next}"]`)?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(ordered[active] || ordered[0]);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent showCloseButton={false} aria-describedby={undefined} className="top-[12vh] translate-y-0 gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-xl">
        <DialogTitle className="sr-only">{t("search.title")}</DialogTitle>
        <div className="flex items-center gap-3 border-b border-border px-4 py-3.5">
          {loading ? <Loader2 className="size-5 shrink-0 animate-spin text-muted-foreground" /> : <Search className="size-5 shrink-0 text-muted-foreground" />}
          <input
            autoFocus
            value={queryText}
            onChange={handleQueryChange}
            onKeyDown={onKeyDown}
            placeholder={t("nav.search")}
            aria-label={t("search.title")}
            role="combobox"
            aria-expanded={ordered.length > 0}
            aria-controls="search-results"
            aria-activedescendant={ordered.length ? `search-result-${active}` : undefined}
            className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
          />
          <kbd className="hidden rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground sm:inline-flex">Esc</kbd>
        </div>

        {ordered.length > 0 ? (
          <div ref={listRef} id="search-results" role="listbox" className="max-h-[60vh] overflow-y-auto p-2">
            {GROUPS.map((g) => {
              const items = results.filter((r) => r.type === g.type);
              if (!items.length) return null;
              return (
                <div key={g.type} className="pb-1">
                  <p className="px-3 pt-2 pb-1 text-xs font-semibold text-muted-foreground">{t(g.label)}</p>
                  {items.map((r) => {
                    const index = ordered.indexOf(r);
                    const on = index === active;
                    return (
                      <button
                        key={`${r.type}-${r.id}`}
                        id={`search-result-${index}`}
                        data-index={index}
                        role="option"
                        aria-selected={on}
                        onMouseMove={() => setActive(index)}
                        onClick={() => go(r)}
                        className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${on ? "bg-muted" : ""}`}
                      >
                        <ResultPicture r={r} />
                        <span className="min-w-0 flex-1 leading-tight">
                          <span className="block truncate font-semibold">{r.title}</span>
                          <span className="block truncate text-sm text-muted-foreground">{subtitle(r)}</span>
                        </span>
                        {on && <CornerDownLeft className="size-4 shrink-0 text-muted-foreground" />}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        ) : queryText.trim() && !loading ? (
          <div className="px-6 py-10 text-center">
            <p className="font-semibold">{t("search.noMatch", { query: queryText.trim() })}</p>
            <p className="mt-1 text-sm text-muted-foreground">{t("search.noMatchHint")}</p>
          </div>
        ) : !queryText.trim() ? (
          <p className="px-6 py-8 text-center text-sm text-muted-foreground">{t("search.hint")}</p>
        ) : null}
        {queryText.trim() && (
          <button type="button" onClick={() => { setOpen(false); router.push(`/search?q=${encodeURIComponent(queryText.trim())}`); }}
            className="flex w-full items-center justify-center gap-2 border-t border-border px-4 py-3 text-sm font-semibold text-primary hover:bg-muted">
            {t("search.seeAll", { query: queryText.trim() })}
          </button>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function subtitle(r: SearchResult) {
  if (r.type !== "event") return r.subtitle;
  if (r.subtitle === "Online") r = { ...r, subtitle: t("events.online") };
  const when = r.startMs ? new Date(r.startMs).toLocaleDateString(intlLocale(), { weekday: "short", day: "numeric", month: "short" }) : "";
  return [when, r.subtitle].filter(Boolean).join(" · ");
}

// A person's avatar, a project's logo, or an event's cover as a small square.
export function ResultPicture({ r }: { r: SearchResult }) {
  if (r.type === "user") return <PersonAvatar name={r.title} src={r.image} size={40} />;
  if (r.type === "project") return <ProjectLogo project={{ name: r.title, logoUrl: r.image, category: r.category }} size={40} />;
  return (
    <span className="relative size-10 shrink-0 overflow-hidden rounded-xl bg-secondary">
      {r.image ? <StorageImage src={r.image} alt="" sizes="40px" /> : r.startMs ? (
        <span className="flex size-full flex-col items-center justify-center leading-none text-white" style={{ background: categoryStyle(r.category).color }}>
          <span className="text-[9px] font-bold tracking-wider uppercase opacity-80">{new Date(r.startMs).toLocaleDateString(intlLocale(), { month: "short" })}</span>
          <span className="mt-0.5 font-brand text-base font-bold">{new Date(r.startMs).getDate()}</span>
        </span>
      ) : <CoverArt category={r.category} />}
    </span>
  );
}
