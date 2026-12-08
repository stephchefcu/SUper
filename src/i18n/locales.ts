// The languages SUper speaks. English is the default (and the source text); Uzbek uses the Latin
// script. Each locale's messages live in src/messages/{locale}.json with the same keys.
export const LOCALES = ["en", "uz", "ru"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

// Each language's name in itself, as a language switcher shows it.
export const LOCALE_NAMES: Record<Locale, string> = {
  en: "English",
  uz: "O‘zbekcha",
  ru: "Русский",
};

// The <style> the root layout adds to hide the page until a saved Uzbek or Russian choice has loaded.
export const LANGUAGE_HOLD_ID = "language-hold";

export const isLocale = (v: unknown): v is Locale => typeof v === "string" && (LOCALES as readonly string[]).includes(v);
