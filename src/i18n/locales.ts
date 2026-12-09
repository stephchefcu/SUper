// The languages SUper speaks. English is the default (and the source text); Uzbek uses the Latin
// script. Each locale's messages live in src/messages/{locale}.json with the same keys.
export const LOCALES = ["en", "uz", "ru"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

// The languages the site offers right now. Uzbek and Russian are hidden for now: their messages stay
// in src/messages and keep the same keys, so adding them back here (and OTHER_LANGUAGES_SHOWN in
// functions/src/telegram.ts) brings them back.
export const SHOWN_LOCALES: readonly Locale[] = ["en"];
export const LANGUAGES_SHOWN = SHOWN_LOCALES.length > 1;

// Each language's name in itself, as a language switcher shows it.
export const LOCALE_NAMES: Record<Locale, string> = {
  en: "English",
  uz: "O‘zbekcha",
  ru: "Русский",
};

// The <style> the root layout adds to hide the page until a saved Uzbek or Russian choice has loaded.
export const LANGUAGE_HOLD_ID = "language-hold";

export const isLocale = (v: unknown): v is Locale => typeof v === "string" && (LOCALES as readonly string[]).includes(v);
// A language the site offers now: a saved choice of a hidden one falls back to English.
export const isShownLocale = (v: unknown): v is Locale => isLocale(v) && SHOWN_LOCALES.includes(v);
