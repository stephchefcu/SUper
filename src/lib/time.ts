import { t } from "@/i18n/translate";
import { formatDate } from "@/i18n/dates";

// "Just now", "5m", "3h", "2d", then the date: how long ago something happened, short (in the app's language).
export function timeAgo(d?: Date | null) {
  if (!d) return "";
  const s = Math.floor((Date.now() - d.getTime()) / 1000);
  if (s < 60) return t("time.justNow");
  if (s < 3600) return t("time.minutes", { n: Math.floor(s / 60) });
  if (s < 86400) return t("time.hours", { n: Math.floor(s / 3600) });
  if (s < 7 * 86400) return t("time.days", { n: Math.floor(s / 86400) });
  return formatDate(d, { day: "numeric", month: "short" });
}
