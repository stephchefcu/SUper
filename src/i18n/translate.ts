// Translation outside React components (errorText, sign-in error helpers, dialog defaults): the
// LanguageProvider keeps this translator pointed at the active language.
import { createTranslator } from "next-intl";
import en from "@/messages/en.json";
import { DEFAULT_LOCALE, type Locale } from "./locales";

type Messages = typeof en;

// A key missing in Uzbek or Russian falls back to the English text (never the key's name).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const english = (path: string) => path.split(".").reduce<any>((node, part) => node?.[part], en);
const make = (locale: Locale, messages: Messages) => createTranslator({
  locale,
  messages,
  getMessageFallback: ({ namespace, key }) => {
    const path = [namespace, key].filter(Boolean).join(".");
    const text = english(path);
    return typeof text === "string" ? text : path;
  },
  onError: () => {},
});

let active = make(DEFAULT_LOCALE, en as Messages);
let activeLocale: Locale = DEFAULT_LOCALE;

export function setActiveMessages(locale: Locale, messages: Messages) {
  active = make(locale, messages);
  activeLocale = locale;
}

// For Intl date and number formatting in the app's language (not the browser's).
const INTL_TAG: Record<Locale, string> = { en: "en", uz: "uz-Latn", ru: "ru" };
export const intlLocale = () => INTL_TAG[activeLocale];

/** t("errors.generic"), t("auth.welcome", { name }). Falls back to English for a missing key. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function t(key: string, values?: Record<string, any>): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (active as any)(key, values);
}

/** t() with tags: tRich("key", { b: (chunks) => <b>{chunks}</b> }). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function tRich(key: string, values?: Record<string, any>): React.ReactNode {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (active as any).rich(key, values);
}

/** Is there an English message at this path (a key the app knows, not one from a newer server)? */
export const hasMessage = (path: string) => typeof english(path) === "string";
