"use client";

import { useMemo } from "react";
import { Input } from "@/components/ui/input";
import { SearchSelect } from "@/components/search-select";
import { countryName, countryOptions } from "@/lib/countries";
import { useTranslations } from "next-intl";

/** Country (searchable list, stored as its ISO code) and city (typed), side by side. */
export function PlaceFields({ idPrefix, country, city, onCountry, onCity, cityOptions = [] }: {
  idPrefix: string;
  country: string;
  city: string;
  onCountry: (code: string) => void;
  onCity: (city: string) => void;
  cityOptions?: string[];
}) {
  const t = useTranslations("place");
  const countries = useMemo(() => countryOptions(), []);
  const label = "block text-sm font-semibold";
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <div className="space-y-2">
        <label htmlFor={`${idPrefix}-country`} className={label}>{t("country")}</label>
        <SearchSelect id={`${idPrefix}-country`} value={country ? countryName(country) : ""} placeholder={t("countryPlaceholder")}
          onChange={(name) => onCountry(countries.find((c) => c.name === name)?.code || "")} options={countries.map((c) => c.name)} />
      </div>
      <div className="space-y-2">
        <label htmlFor={`${idPrefix}-city`} className={label}>{t("city")}</label>
        <Input id={`${idPrefix}-city`} value={city} onChange={(e) => onCity(e.target.value)} maxLength={80}
          placeholder={t("cityPlaceholder")} list={cityOptions.length ? `${idPrefix}-cities` : undefined} />
        {cityOptions.length > 0 && (
          <datalist id={`${idPrefix}-cities`}>{cityOptions.map((c) => <option key={c} value={c} />)}</datalist>
        )}
      </div>
    </div>
  );
}
