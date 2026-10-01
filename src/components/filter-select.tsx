"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

// A compact dropdown for list filters ("Any time", "Any category", ...). "" is a valid option value.
export function FilterSelect({ value, onChange, options, label, className = "" }: {
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  label: string;
  className?: string;
}) {
  // base-ui treats "" as "nothing selected", so empty values travel under a sentinel.
  const EMPTY = "__any__";
  const items = Object.fromEntries(options.map((o) => [o.value || EMPTY, o.label]));
  return (
    <Select value={value || EMPTY} onValueChange={(v) => onChange(v === EMPTY || v == null ? "" : String(v))} items={items}>
      <SelectTrigger aria-label={label} className={`w-full sm:w-44 ${className}`}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value || EMPTY} value={o.value || EMPTY}>{o.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
