"use client";

import { useEffect, useState, useRef } from "react";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
import { Search, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { searchAll, type SearchResult } from "@/lib/search";

export function GlobalSearchModal() {
  const [open, setOpen] = useState(false);
  const [queryText, setQueryText] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const debounceRef = useRef<NodeJS.Timeout | null>(null);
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

  const performSearch = async (q: string) => {
    if (!q.trim()) {
      setResults([]);
      return;
    }
    setLoading(true);
    // Typesense with a Firestore fallback; never throws, so the page can't crash on search failure.
    setResults(await searchAll(q));
    setLoading(false);
  };

  const handleQueryChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setQueryText(val);
    
    // 300ms Debounce
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      performSearch(val);
    }, 300);
  };

  const handleSelect = (id: string, type: string) => {
    setOpen(false);
    if (type === "project") router.push(`/projects/${id}`);
    else if (type === "event") router.push(`/events/${id}`);
    else if (type === "user") router.push(`/profile/${id}`);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent showCloseButton={false} aria-describedby={undefined} className="sm:max-w-xl p-0 rounded-3xl border-border bg-white overflow-hidden">
        <DialogTitle className="sr-only">Search</DialogTitle>
        <div className="flex items-center px-4 py-4 border-b border-border">
          <Search className="w-6 h-6 text-muted-foreground mr-4 shrink-0" />
          <Input 
            autoFocus
            value={queryText}
            onChange={handleQueryChange}
            placeholder="Search projects, events, or people..." 
            className="flex-1 border-0 bg-transparent h-12 text-lg focus-visible:ring-0 shadow-none px-0" 
          />
          {loading && <Loader2 className="w-5 h-5 animate-spin text-muted-foreground mr-2" />}
          <kbd className="hidden sm:inline-flex items-center gap-1 bg-secondary px-3 py-1 rounded-full text-xs font-bold text-muted-foreground ml-4">
            ESC
          </kbd>
        </div>
        
        {results.length > 0 && (
          <div className="max-h-[300px] overflow-y-auto p-2">
            {results.map(r => (
              <button
                key={`${r.type}-${r.id}`}
                onClick={() => handleSelect(r.id, r.type)}
                className="w-full text-left p-3 hover:bg-secondary rounded-2xl cursor-pointer transition-colors"
              >
                <p className="font-bold">{r.title}</p>
                <p className="text-xs text-muted-foreground"><span className="capitalize">{r.type}</span>{r.subtitle ? ` · ${r.subtitle}` : ""}</p>
              </button>
            ))}
          </div>
        )}
        {queryText && !loading && results.length === 0 && (
          <div className="p-8 text-center text-muted-foreground font-bold">
            No results found for &quot;{queryText}&quot;
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
