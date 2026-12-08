"use client";

// Pickers you can type into (majors, universities, skills, categories): long lists are filtered as
// the student types instead of scrolled. Built on the Base UI Combobox (keyboard and screen-reader
// support included).
import { useMemo, useState } from "react";
import {
  Combobox, ComboboxChip, ComboboxChips, ComboboxChipsInput, ComboboxContent, ComboboxEmpty,
  ComboboxInput, ComboboxItem, ComboboxList, ComboboxValue, useComboboxAnchor,
} from "@/components/ui/combobox";
import { t } from "@/i18n/translate";
import { matchesSearch } from "@/lib/search-text";

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// Case, accents and apostrophes don't count when matching what's typed ("ozbek" finds "O‘zbekiston").
const byText = (item: unknown, query: string) => matchesSearch(String(item), query);

/** One value from a list. `value` "" means nothing chosen; the clear button sets it back to "".
 *  `searchText` adds words an option can also be found by (a country's names in other languages). */
export function SearchSelect({ id, value, onChange, options, placeholder, invalid, searchText }: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly string[];
  placeholder?: string;
  invalid?: boolean;
  searchText?: (option: string) => string;
}) {
  // A saved value no longer in the list (retired by an admin) still shows as selected.
  const items = useMemo(() => (value && !options.includes(value) ? [value, ...options] : [...options]), [options, value]);
  return (
    <Combobox autoHighlight items={items} value={value || null}
      filter={searchText ? (item, query) => matchesSearch(`${item} ${searchText(String(item))}`, query) : byText}
      onValueChange={(v) => onChange((v as string | null) ?? "")}>
      <ComboboxInput id={id} placeholder={placeholder} showClear={!!value} aria-invalid={invalid || undefined}
        className="h-11 w-full rounded-xl bg-card [&_input]:text-base md:[&_input]:text-sm" />
      <ComboboxContent>
        <ComboboxEmpty>{t("picker.noMatches")}</ComboboxEmpty>
        <ComboboxList>
          {(item: string) => <ComboboxItem key={item} value={item}>{item}</ComboboxItem>}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

/** Several values as chips. With `allowCustom`, a typed value that isn't in the list can be added. */
export function SearchMultiSelect({ id, values, onChange, options, placeholder, max, allowCustom = false }: {
  id?: string;
  values: string[];
  onChange: (values: string[]) => void;
  options: readonly string[];
  placeholder?: string;
  max?: number;
  allowCustom?: boolean;
}) {
  const anchor = useComboboxAnchor();
  const [query, setQuery] = useState("");
  const typed = query.trim();
  const full = max !== undefined && values.length >= max;
  const canAdd = allowCustom && !full && typed.length > 0 && typed.length <= 50
    && ![...options, ...values].some((o) => sameText(o, typed));

  const items = useMemo(() => {
    const base = [...values.filter((v) => !options.includes(v)), ...options];
    // "Add" goes last, so Enter picks a real match first.
    return canAdd ? [...base, typed] : base;
  }, [options, values, canAdd, typed]);

  return (
    <Combobox
      multiple
      autoHighlight
      items={items}
      filter={byText}
      value={values}
      inputValue={query}
      onInputValueChange={setQuery}
      onValueChange={(next) => {
        const list = (next as string[]).map((v) => v.trim()).filter(Boolean);
        onChange(max !== undefined ? list.slice(0, max) : list);
        setQuery("");
      }}
    >
      <ComboboxChips ref={anchor} className="min-h-11 w-full rounded-xl bg-card px-2 py-1.5 [&_input]:px-1.5 [&_input]:text-base md:[&_input]:text-sm">
        <ComboboxValue>
          {(selected: string[]) => (
            <>
              {selected.map((v) => <ComboboxChip key={v}>{v}</ComboboxChip>)}
              <ComboboxChipsInput id={id} placeholder={full ? "" : placeholder} disabled={full} />
            </>
          )}
        </ComboboxValue>
      </ComboboxChips>
      <ComboboxContent anchor={anchor}>
        <ComboboxEmpty>{full ? t("picker.full", { max: max ?? 0 }) : t("picker.noMatches")}</ComboboxEmpty>
        <ComboboxList>
          {(item: string) => (
            <ComboboxItem key={item} value={item}>
              {canAdd && item === typed ? t("picker.add", { item }) : item}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
