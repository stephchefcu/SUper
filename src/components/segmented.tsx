"use client";

// A small two-to-four option switch (same look as the segmented tabs).
export function Segmented<T extends string>({ value, onChange, options, className = "" }: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: React.ReactNode }[];
  className?: string;
}) {
  return (
    <div role="radiogroup" className={`flex rounded-xl bg-secondary p-1 ${className}`}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`touch-target relative flex-1 rounded-lg px-3.5 py-1.5 text-sm font-semibold whitespace-nowrap transition-colors ${value === o.value ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
