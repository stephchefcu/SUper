"use client";

import { useEffect, useState, useRef } from "react";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "./ui/dialog";
import { Button } from "./ui/button";
import { Search, Loader2, CornerDownLeft, CalendarDays, Folder, Ticket, UserSearch, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { searchAll, type SearchResult } from "@/lib/search";
import { useBlockedIds } from "@/lib/people";
import { PersonAvatar } from "@/components/person-avatar";
import { ProjectLogo } from "@/components/project-tile";
import { CoverArt } from "@/components/event-card";
import { categoryStyle } from "@/lib/category-style";
import { StorageImage } from "@/components/storage-image";
import { t } from "@/i18n/translate";
import { formatDate } from "@/i18n/dates";

const GROUPS: { type: SearchResult["type"]; label: string }[] = [
  { type: "user", label: "search.people" },
  { type: "project", label: "search.projects" },
  { type: "event", label: "search.events" },
];

// What was opened from search lately, kept on this device (no extra reads): shown when the box is empty.
const RECENT_KEY = "super.recentSearch";
function loadRecent(): SearchResult[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    return Array.isArray(list) ? list.filter((r) => r && r.id && r.title && ["user", "project", "event"].includes(r.type)).slice(0, 6) : [];
  } catch { return []; }
}
function saveRecent(r: SearchResult) {
  try {
    const list = [r, ...loadRecent().filter((x) => !(x.type === r.type && x.id === r.id))].slice(0, 6);
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch { /* storage unavailable: nothing remembered */ }
}

// One tap to the main places, for when you open search without knowing what to type.
const JUMP_TO: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/events", label: "nav.events", icon: CalendarDays },
  { href: "/clubs", label: "nav.projects", icon: Folder },
  { href: "/people", label: "nav.people", icon: UserSearch },
  { href: "/events?tab=tickets", label: "search.myTickets", icon: Ticket },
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
  const [recent, setRecent] = useState<SearchResult[]>([]);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setRecent(loadRecent());
      setActive(0);
    } else {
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

  // Results in the order they're shown (grouped), so arrow keys follow the screen. With nothing
  // typed, the recent ones (in the order they were opened).
  const typed = !!queryText.trim();
  const shownRecent = recent.filter((r) => r.type !== "user" || !blocked.has(r.id));
  const ordered = typed ? GROUPS.flatMap((g) => results.filter((r) => r.type === g.type)) : shownRecent;

  const go = (r: SearchResult) => {
    saveRecent(r);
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

  // One result row (search results and recent ones look the same).
  const option = (r: SearchResult) => {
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
          {/* Phones have no Esc key: a visible way out besides tapping outside */}
          <DialogClose render={<Button variant="ghost" size="sm" className="-my-1 -mr-2 sm:hidden" />}>{t("common.cancel")}</DialogClose>
        </div>

        {typed && ordered.length > 0 ? (
          <div ref={listRef} id="search-results" role="listbox" className="max-h-[60vh] overflow-y-auto p-2">
            {GROUPS.map((g) => {
              const items = results.filter((r) => r.type === g.type);
              if (!items.length) return null;
              return (
                <div key={g.type} className="pb-1">
                  <p className="px-3 pt-2 pb-1 text-xs font-semibold text-muted-foreground">{t(g.label)}</p>
                  {items.map((r) => option(r))}
                </div>
              );
            })}
          </div>
        ) : typed && !loading ? (
          <div className="px-6 py-10 text-center">
            <p className="font-semibold">{t("search.noMatch", { query: queryText.trim() })}</p>
            <p className="mt-1 text-sm text-muted-foreground">{t("search.noMatchHint")}</p>
          </div>
        ) : !typed ? (
          <div className="max-h-[60vh] overflow-y-auto p-2">
            {shownRecent.length > 0 && (
              <div ref={listRef} id="search-results" role="listbox" aria-label={t("search.recent")} className="pb-2">
                <div className="flex items-center justify-between px-3 pt-2 pb-1">
                  <p className="text-xs font-semibold text-muted-foreground">{t("search.recent")}</p>
                  <button type="button" onClick={() => { try { localStorage.removeItem(RECENT_KEY); } catch { /* ignore */ } setRecent([]); }}
                    className="text-xs font-semibold text-muted-foreground hover:text-foreground">{t("search.clearRecent")}</button>
                </div>
                {shownRecent.map((r) => option(r))}
              </div>
            )}
            <p className="px-3 pt-2 pb-1 text-xs font-semibold text-muted-foreground">{t("search.jumpTo")}</p>
            <div className="grid grid-cols-2 gap-1.5 p-1 sm:grid-cols-4">
              {JUMP_TO.map(({ href, label, icon: Icon }) => (
                <button key={href} type="button" onClick={() => { setOpen(false); router.push(href); }}
                  className="flex flex-col items-center gap-1.5 rounded-xl border border-border px-2 py-3 text-xs font-semibold transition-colors hover:border-primary/30 hover:bg-primary/5 hover:text-primary">
                  <Icon className="size-5" />
                  {t(label)}
                </button>
              ))}
            </div>
            {!shownRecent.length && <p className="px-3 pt-3 pb-1 text-center text-sm text-muted-foreground">{t("search.hint")}</p>}
          </div>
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
  const when = r.startMs ? formatDate(new Date(r.startMs), { weekday: "short", day: "numeric", month: "short" }) : "";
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
          <span className="text-[10px] font-bold tracking-wider uppercase opacity-80">{formatDate(new Date(r.startMs), { month: "short" })}</span>
          <span className="mt-0.5 font-brand text-base font-bold">{new Date(r.startMs).getDate()}</span>
        </span>
      ) : <CoverArt category={r.category} />}
    </span>
  );
}
