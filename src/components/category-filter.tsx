"use client";

import { categoryStyle } from "@/lib/category-style";
import { t } from "@/i18n/translate";

// Categories as chips in the colors their covers use; "" is All. One row that scrolls sideways
// (admins can add many), fading out at the right edge.
export function CategoryFilter({ categories, value, onChange }: { categories: string[]; value: string; onChange: (value: string) => void }) {
  return (
    <div role="group" aria-label={t("projects.category")} className="-mx-4 flex gap-2 overflow-x-auto px-4 no-scrollbar md:mx-0 md:px-0 md:[mask-image:linear-gradient(to_right,black_calc(100%-3rem),transparent)] md:pr-12">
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
    <div role="group" aria-label={label} className="-mx-4 flex gap-2 overflow-x-auto px-4 no-scrollbar md:mx-0 md:flex-wrap md:overflow-visible md:px-0">
      {options.map(o => <Chip key={o.value} label={o.label} active={value === o.value} onClick={() => onChange(o.value)} />)}
    </div>
  );
}

function Chip({ label, color, active, onClick }: { label: string; color?: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`btn-spring inline-flex h-9 shrink-0 items-center gap-2 rounded-full border px-3.5 text-sm font-medium whitespace-nowrap transition-colors ${active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-muted-foreground hover:border-foreground/30 hover:text-foreground"}`}
    >
      {color && <span className="size-2 rounded-full" style={{ background: color }} />}
      {label}
    </button>
  );
}
