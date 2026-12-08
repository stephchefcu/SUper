import { httpsCallable } from "firebase/functions";
import { functions } from "./firebase";
import { t } from "@/i18n/translate";
import { formatDate } from "@/i18n/dates";

// Attendance insights (project Leaders for their own events and projects; SuperAdmins for all).
export interface EventInsights {
  event: { id: string; title: string; projectId: string; organizerName: string; status: string; startMs: number; endMs: number; publishedMs: number | null; capacity: number | null };
  registered: number;
  checkedIn: number;
  waitlisted: number;
  cancelled: number;
  promoted: number;
  joins: number[];
  checkIns: number[];
  filledAtMs: number | null;
  audienceBasis: "checkedIn" | "registered";
  audienceSize: number;
  returning: number;
  majors: { label: string; count: number }[];
  skills: { label: string; count: number }[];
  moments: number;
  newFollowers: number;
  ratings: EventRatings;
  checkedInList: { name: string; username: string; checkedInAt: number | null }[];
}

// Hidden (count and minimum only) until `minimum` people have rated; comments carry no names.
export interface EventRatings {
  count: number;
  minimum: number;
  average?: number;
  distribution?: number[]; // index 0 = 1 star
  comments?: { id: string; comment: string; score: number; day: number }[];
}

export async function reportEventRating(eventId: string, ratingId: string) {
  await httpsCallable(functions, "reportEventRating")({ eventId, ratingId });
}

export interface InsightsEventRow {
  id: string; title: string; status: string; startMs: number; capacity: number | null; registered: number; checkedIn: number;
  projectId?: string; projectName?: string;
}

export interface ProjectInsights {
  project: { id: string; name: string; followers: number; members: number };
  eventsHeld: number;
  upcoming: number;
  totalCheckIns: number;
  uniqueAttendees: number;
  repeatAttendees: number;
  averageTurnout: number | null;
  events: InsightsEventRow[];
}

export interface AdminInsights {
  days: number;
  eventsHeld: number;
  cancelled: number;
  upcoming: number;
  registrations: number;
  checkIns: number;
  turnout: number | null;
  eventsWithoutCheckIn: number;
  topProjects: { projectId: string; name: string; events: number; checkIns: number; registered: number }[];
  events: InsightsEventRow[];
}

export async function getEventInsights(eventId: string) {
  return (await httpsCallable<{ eventId: string }, EventInsights>(functions, "getEventInsights")({ eventId })).data;
}

export async function getProjectInsights(projectId: string) {
  return (await httpsCallable<{ projectId: string }, ProjectInsights>(functions, "getProjectInsights")({ projectId })).data;
}

export async function getAdminInsights(days: number) {
  return (await httpsCallable<{ days: number }, AdminInsights>(functions, "adminInsightsOverview")({ days })).data;
}

export const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

// Turnout counts only where check-in was used: an event nobody scanned says nothing about turnout.
export function turnoutLabel(row: { registered: number; checkedIn: number; startMs: number; status?: string }) {
  if (row.status === "Cancelled") return t("insights.cancelled");
  if (row.startMs > Date.now()) return t("insights.upcoming");
  if (row.checkedIn === 0) return t("insights.noCheckIns");
  return `${percent(row.checkedIn, row.registered)}%`;
}

// Attendee list for the organizer's records: people who were checked in only.
export function downloadCheckInCsv(title: string, rows: EventInsights["checkedInList"]) {
  const cell = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const lines = [
    [t("insights.csvName"), t("insights.csvUsername"), t("insights.csvCheckedIn")].map(cell).join(","),
    ...rows.map((r) => [r.name, r.username ? `@${r.username}` : "", r.checkedInAt ? formatDate(new Date(r.checkedInAt), { dateStyle: "medium", timeStyle: "short" }) : ""].map(cell).join(",")),
  ];
  const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${title.replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "event"}-attendees.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
