// How a notification looks wherever it's listed (the bell menu and the notifications page): which
// tab it belongs to, its icon, and which day group it falls in. All from the notification's type and
// time, so showing them costs no extra reads.
import { Bell, CalendarDays, CheckCircle2, Clock, FileText, MessageCircle, MessageSquare, Pencil, Star, UserPlus, Users, UsersRound, XCircle, type LucideIcon } from "lucide-react";

/** Which tab a notification type belongs to. */
export function noteGroup(type: string): "events" | "clubs" | "people" | "other" {
  if (/^(Event|Waitlist|RateEvent|CoHost|NewClubEvent|Team)/.test(type)) return "events";
  if (/^(Application|Join|Role|Project|Official|Budget)/.test(type)) return "clubs";
  if (/^(Contact|Mention|Comment|Collab|Follow)/.test(type)) return "people";
  return "other";
}
const GROUP_ICON = { events: CalendarDays, clubs: UsersRound, people: Users, other: Bell };

/** An icon for what happened, so rows can be told apart at a glance (falls back to the group's). */
export function noteIcon(type: string): LucideIcon {
  if (/Cancel|Rejected|Declined/.test(type)) return XCircle;
  if (/Approved|Accepted|Promoted|Live/.test(type)) return CheckCircle2;
  if (/Reminder/.test(type)) return Clock;
  if (/Mention|Comment/.test(type)) return MessageCircle;
  if (/Feedback/.test(type)) return MessageSquare;
  if (/^(Contact|Follow)/.test(type)) return UserPlus;
  if (/Rate/.test(type)) return Star;
  if (/Report/.test(type)) return FileText;
  if (/edit$/i.test(type)) return Pencil;
  return GROUP_ICON[noteGroup(type)];
}

const DAY = 24 * 60 * 60 * 1000;
/** Today, this week (the last 7 days) or earlier. */
export function dayGroup(date: Date | null): "today" | "thisWeek" | "earlier" {
  if (!date) return "today";
  const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
  if (date >= startOfToday) return "today";
  return date.getTime() >= startOfToday.getTime() - 6 * DAY ? "thisWeek" : "earlier";
}
