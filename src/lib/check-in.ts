import { formatDate } from "@/i18n/dates";
import { t } from "@/i18n/translate";

// Check-in opens 2 hours before the start and closes when the event ends. The server enforces the
// same window (functions/src/event-registration.ts); this only lets the organizer screens say so
// up front instead of after a failed tap.
export const CHECK_IN_LEAD_MS = 2 * 60 * 60 * 1000;

export type CheckInPhase = "early" | "open" | "closed";

export function checkInPhase(startMs: number, endMs: number | null | undefined, now: number): CheckInPhase {
  if (now < startMs - CHECK_IN_LEAD_MS) return "early";
  if (now > (endMs ?? startMs)) return "closed";
  return "open";
}

// "Check-in opens Thu, 10 Dec, 13:00." or "Check-in closed when the event ended."; "" while open.
export function checkInNote(startMs: number, endMs: number | null | undefined, now: number) {
  const phase = checkInPhase(startMs, endMs, now);
  if (phase === "open") return "";
  if (phase === "closed") return t("checkIn.closed");
  const when = formatDate(new Date(startMs - CHECK_IN_LEAD_MS), { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  return t("checkIn.opens", { when });
}
