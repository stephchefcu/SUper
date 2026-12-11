"use client";

import { useEdgeFade } from "@/lib/use-edge-fade";
import { categoryStyle } from "@/lib/category-style";
import { t } from "@/i18n/translate";

// Categories as chips in the colors their covers use; "" is All. One row that scrolls sideways
// (admins can add many).
// `leading`: other filter chips shown first in the same row (one filter row, as in the design).
export function CategoryFilter({ categories, value, onChange, leading }: { categories: string[]; value: string; onChange: (value: string) => void; leading?: React.ReactNode }) {
  const fade = useEdgeFade();
  return (
    <div role="group" aria-label={t("projects.category")} {...fade} className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 no-scrollbar md:mx-0 md:px-0">
      {leading && <>{leading}<span aria-hidden className="mx-1 h-6 w-px shrink-0 bg-border" /></>}
      <Chip label={t("projects.all")} active={!value} onClick={() => onChange("")} />
      {categories.map(c => (
        <Chip key={c} label={c} color={categoryStyle(c).color} active={value.toLowerCase() === c.toLowerCase()} onClick={() => onChange(c)} />
      ))}
    </div>
  );
}

// Any one-of-a-few filter as the same chips (feed types, games…).
export function FilterChips({ options, value, onChange, label }: { options: { value: string; label: string }[]; value: string; onChange: (value: string) => void; label: string }) {
  return (
    <ChipRow label={label}>
      {options.map(o => <Chip key={o.value} label={o.label} active={value === o.value} onClick={() => onChange(o.value)} />)}
    </ChipRow>
  );
}

// A row of chips: one sideways-scrolling line on phones (fading where more are hidden), wrapping
// from md up. For chips that toggle on their own (Network's goals, branch, SAT month).
export function ChipRow({ label, children }: { label: string; children: React.ReactNode }) {
  const fade = useEdgeFade();
  return (
    <div role="group" aria-label={label} {...fade} className="-mx-4 flex gap-2 overflow-x-auto px-4 no-scrollbar md:mx-0 md:flex-wrap md:overflow-visible md:px-0">
      {children}
    </div>
  );
}

export function Chip({ label, color, active, onClick }: { label: string; color?: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`btn-spring inline-flex h-9 shrink-0 items-center gap-2 rounded-full border px-3.5 text-sm font-medium whitespace-nowrap transition-colors ${active ? "border-foreground bg-foreground text-background" : "border-border bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground"}`}
    >
      {color && <span className="size-2 rounded-full" style={{ background: color }} />}
      {label}
    </button>
  );
}
