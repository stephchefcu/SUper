"use client";

// Pick the app's language: each name in its own language, the current one ticked. `list` for menus
// (one row each), `inline` for the sign-in pages (a compact row). Hidden while only English is shown.
import { Check, Languages } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { useLanguage } from "@/i18n/provider";
import { LANGUAGES_SHOWN, LOCALE_NAMES, SHOWN_LOCALES, type Locale } from "@/i18n/locales";

export function LanguageSwitcher({ variant = "list", onPicked }: { variant?: "list" | "inline"; onPicked?: () => void }) {
  const { locale, setLocale } = useLanguage();
  const t = useTranslations("common");
  const pick = async (l: Locale) => {
    if (l === locale) return onPicked?.();
    try {
      await setLocale(l);
      onPicked?.();
    } catch {
      toast.error(t("languageFailed"));
    }
  };

  // Only one language on offer: nothing to pick.
  if (!LANGUAGES_SHOWN) return null;

  if (variant === "inline") {
    return (
      <div className="flex items-center gap-1 text-sm" role="radiogroup" aria-label={t("language")}>
        <Languages className="mr-1 size-4 text-muted-foreground" aria-hidden />
        {SHOWN_LOCALES.map((l) => (
          <button key={l} type="button" role="radio" aria-checked={l === locale} onClick={() => pick(l)} lang={l}
            className={`rounded-lg px-2 py-1 font-medium transition-colors ${l === locale ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
            {LOCALE_NAMES[l]}
          </button>
        ))}
      </div>
    );
  }

  return (
    <div role="radiogroup" aria-label={t("language")}>
      <p className="px-3 pt-1 pb-1 text-xs font-semibold text-muted-foreground">{t("language")}</p>
      {SHOWN_LOCALES.map((l) => (
        <button key={l} type="button" role="radio" aria-checked={l === locale} onClick={() => pick(l)} lang={l}
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted">
          <span className="flex-1 text-left">{LOCALE_NAMES[l]}</span>
          {l === locale && <Check className="size-4 text-primary" />}
        </button>
      ))}
    </div>
  );
}
