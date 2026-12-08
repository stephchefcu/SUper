// Dates and times in the app's language. English and Russian go through the browser's Intl. Uzbek is
// written out by hand (see uz-dates.ts): some browsers, Chromium builds among them, carry no Uzbek date
// names and print "M12 9, Wed".
import { intlLocale } from "@/i18n/translate";
import { formatUzbekDate } from "@/i18n/uz-dates";

/** formatDate(start, { weekday: "short", day: "numeric", month: "short" }) → "Wed, Dec 9" / "ср, 9 дек." / "Chor, 9-dek". */
export function formatDate(d: Date, options: Intl.DateTimeFormatOptions): string {
  const locale = intlLocale();
  return locale === "uz-Latn" ? formatUzbekDate(d, options) : d.toLocaleString(locale, options);
}
