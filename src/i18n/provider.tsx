"use client";

// The student's language. English is the default and is bundled; Uzbek and Russian load on demand,
// so pages stay static (cached) and nobody downloads a language they don't use. The choice is
// remembered in this browser and on the account (private/account.language), so it follows the
// student to other devices and lets the server write their notifications and Telegram messages in it.
import { Fragment, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { NextIntlClientProvider } from "next-intl";
import { doc, updateDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import en from "@/messages/en.json";
import { DEFAULT_LOCALE, LANGUAGE_HOLD_ID, isShownLocale, type Locale } from "./locales";
import { setActiveMessages } from "./translate";
import { setUzbekCountryNames } from "@/lib/countries";

type Messages = typeof en;
const STORAGE_KEY = "super.locale";
const loaders: Record<Locale, () => Promise<Messages>> = {
  en: async () => en,
  // Uzbek also brings its own country names: some browsers have none (see lib/countries).
  uz: () => Promise.all([import("@/messages/uz.json"), import("./uz-countries")]).then(([m, c]) => {
    setUzbekCountryNames(c.UZBEK_COUNTRY_NAMES);
    return m.default as Messages;
  }),
  ru: () => import("@/messages/ru.json").then((m) => m.default as Messages),
};

const LanguageContext = createContext<{ locale: Locale; setLocale: (l: Locale) => Promise<void> }>({
  locale: DEFAULT_LOCALE,
  setLocale: async () => {},
});
export const useLanguage = () => useContext(LanguageContext);

function stored(): Locale | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return isShownLocale(v) ? v : null;
  } catch {
    return null;
  }
}

// Start downloading this device's saved language as soon as this code runs, not after the page has
// started up: the page is hidden until it arrives (see the root layout). import() is cached, so the
// load below picks up the same download.
if (typeof window !== "undefined") {
  const saved = stored();
  if (saved && saved !== DEFAULT_LOCALE) loaders[saved]().catch(() => {});
}

// Show the page the root layout hid while the saved language loaded.
const showPage = () => document.getElementById(LANGUAGE_HOLD_ID)?.remove();

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [state, setState] = useState<{ locale: Locale; messages: Messages }>({ locale: DEFAULT_LOCALE, messages: en });

  const apply = useCallback((locale: Locale) => loaders[locale]().then((messages) => {
    setActiveMessages(locale, messages);
    setState({ locale, messages });
    document.documentElement.lang = locale;
    try { localStorage.setItem(STORAGE_KEY, locale); } catch { /* storage unavailable */ }
  }), []);

  // This browser's last choice, on first load. The page shows once it's drawn in that language, or
  // straight away in English (also if the language fails to load).
  useEffect(() => {
    const saved = stored();
    if (saved && saved !== DEFAULT_LOCALE) apply(saved).catch((e) => { console.error(e); showPage(); });
    else showPage();
  }, [apply]);
  useEffect(() => {
    if (state.locale !== DEFAULT_LOCALE) showPage();
  }, [state.locale]);

  // Signed in on another device with a language chosen there: use it here too.
  const accountLocale = user?.userData?.language;
  const synced = useRef<string | null>(null);
  useEffect(() => {
    if (!isShownLocale(accountLocale) || synced.current === accountLocale) return;
    synced.current = accountLocale;
    if (accountLocale !== state.locale) apply(accountLocale).catch(console.error);
  }, [accountLocale, state.locale, apply]);

  const uid = user?.uid;
  const setLocale = useCallback(async (locale: Locale) => {
    await apply(locale);
    synced.current = locale;
    if (uid) {
      await updateDoc(doc(db, `users/${uid}/private/account`), { language: locale }).catch(console.error);
    }
  }, [apply, uid]);

  const value = useMemo(() => ({ locale: state.locale, setLocale }), [state.locale, setLocale]);
  return (
    <LanguageContext.Provider value={value}>
      <NextIntlClientProvider locale={state.locale} messages={state.messages} timeZone="Asia/Tashkent"
        // A key missing in Uzbek or Russian shows the English text instead of the key's name.
        getMessageFallback={({ namespace, key }) => {
          const path = [namespace, key].filter(Boolean).join(".");
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const english = path.split(".").reduce<any>((node, part) => node?.[part], en);
          return typeof english === "string" ? english : path;
        }}
        onError={(e) => { if (e.code !== "MISSING_MESSAGE") console.error(e); }}>
        {/* Keyed by language: helpers outside React (dates, errorText) only re-run when the page is
            redrawn, so switching language redraws it. The account and sign-in state live above. */}
        <Fragment key={state.locale}>{children}</Fragment>
      </NextIntlClientProvider>
    </LanguageContext.Provider>
  );
}
