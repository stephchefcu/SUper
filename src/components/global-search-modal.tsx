"use client";

import { useEffect, useState, useRef } from "react";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
import { Search, Loader2, Folder, Calendar, User } from "lucide-react";
import { useRouter } from "next/navigation";
import { searchAll, type SearchResult } from "@/lib/search";

const TYPE_ICON = { project: Folder, event: Calendar, user: User };

export function GlobalSearchModal() {
  const [open, setOpen] = useState(false);
  const [queryText, setQueryText] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const debounceRef = useRef<NodeJS.Timeout | null>(null);
  // Only the latest search may show its results (an earlier, slower one can come back last).
  const latest = useRef(0);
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
    return () => {
      document.removeEventListener("keydown", down);
      document.removeEventListener("open-search", customDown);
    };
  }, []);

  // Each time it opens, it starts empty.
  useEffect(() => {
    if (open) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    latest.current++;
    setQueryText("");
    setResults([]);
    setLoading(false);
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
    // Loading from the first keystroke, so "No results" never shows before the search has run.
    setLoading(true);
    debounceRef.current = setTimeout(async () => {
      // Never throws, so the page can't crash on search failure.
      const found = await searchAll(val);
      if (id !== latest.current) return;
      setResults(found);
      setActive(0);
      setLoading(false);
    }, 250);
  };

  const handleSelect = (r: SearchResult) => {
    setOpen(false);
    if (r.type === "project") router.push(`/projects/${r.id}`);
    else if (r.type === "event") router.push(`/events/${r.id}`);
    else router.push(`/profile/${r.id}`);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!results.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i + (e.key === "ArrowDown" ? 1 : results.length - 1)) % results.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      handleSelect(results[active] || results[0]);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent showCloseButton={false} aria-describedby={undefined} className="top-[12vh] translate-y-0 gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-xl">
        <DialogTitle className="sr-only">Search</DialogTitle>
        <div className="flex items-center px-4 py-4 border-b border-border">
          <Search className="mr-3 size-5 shrink-0 text-muted-foreground" />
          <Input
            autoFocus
            value={queryText}
            onChange={handleQueryChange}
            onKeyDown={onKeyDown}
            placeholder="Search projects, events, or people…"
            className="flex-1 border-0 bg-transparent text-lg focus-visible:ring-0 shadow-none px-0"
          />
          {loading && <Loader2 className="w-5 h-5 animate-spin text-muted-foreground mr-2" />}
          <kbd className="hidden sm:inline-flex items-center gap-1 ml-3 rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
            ESC
          </kbd>
        </div>

        {results.length > 0 && (
          <div className="max-h-[360px] overflow-y-auto p-2">
            {results.map((r, i) => {
              const Icon = TYPE_ICON[r.type];
              return (
                <button
                  key={`${r.type}-${r.id}`}
                  onClick={() => handleSelect(r)}
                  onMouseMove={() => setActive(i)}
                  className={`flex w-full cursor-pointer items-center gap-3 rounded-xl p-3 text-left transition-colors ${i === active ? "bg-muted" : ""}`}
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{r.title}</span>
                    <span className="block truncate text-xs text-muted-foreground"><span className="capitalize">{r.type === "user" ? "person" : r.type}</span>{r.subtitle ? ` · ${r.subtitle}` : ""}</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
        {queryText.trim() && !loading && results.length === 0 && (
          <div className="p-8 text-center text-muted-foreground">
            No projects, events or people match &quot;{queryText.trim()}&quot;.
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
