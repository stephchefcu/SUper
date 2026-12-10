import { db, functions } from './firebase';
import { httpsCallable } from 'firebase/functions';
import { collectionGroup, getDocs, limit, orderBy, query, where } from 'firebase/firestore';

// A student's most recent tickets (attendee docs), newest registration first. Past tickets are
// never deleted, so reading them all grows with every event; an upcoming ticket is always among
// the latest registrations. Needs the attendees (userId, joinedAt desc) collection-group index.
export function recentTickets(uid: string, max: number) {
  return getDocs(query(collectionGroup(db, 'attendees'), where('userId', '==', uid), orderBy('joinedAt', 'desc'), limit(max)));
}

export async function joinEvent(userId: string, eventId: string) {
  const joinEventFn = httpsCallable<{ eventId: string }, { status: 'registered' | 'waitlisted' | 'applied'; ticketId?: string }>(functions, 'joinEvent');
  const result = await joinEventFn({ eventId });
  return result.data;
}

export async function leaveEvent(userId: string, eventId: string) {
  const leaveEventFn = httpsCallable(functions, 'leaveEvent');
  const result = await leaveEventFn({ eventId });
  return result.data;
}

export interface CheckInResponse {
  result: 'checkedIn' | 'duplicate' | 'invalid';
  message?: string;
  messageKey?: string;
  messageParams?: Record<string, string | number>;
  checkedInAt?: number | null;
  name?: string;
  avatarUrl?: string | null;
}

export async function checkInTicket(eventId: string, ticketId: string): Promise<CheckInResponse> {
  const checkInTicketFn = httpsCallable<{ eventId: string; ticketId: string }, CheckInResponse>(functions, 'checkInTicket');
  const result = await checkInTicketFn({ eventId, ticketId });
  return result.data;
}

// "Waitlist #N" per event (only events where the caller is waitlisted come back).
export async function getWaitlistPositions(eventIds: string[]): Promise<Record<string, number>> {
  if (eventIds.length === 0) return {};
  const fn = httpsCallable<{ eventIds: string[] }, { positions: Record<string, number> }>(functions, 'getWaitlistPositions');
  const result = await fn({ eventIds: eventIds.slice(0, 20) });
  return result.data.positions;
}

// ---- Event extras (server: functions/src/event-registration.ts) ----
export interface Guest { name: string; from: string }

export async function joinEventWithGuest(eventId: string, guest: Guest | null, answers: string[] = []) {
  const fn = httpsCallable<{ eventId: string; guest: Guest | null; answers: string[] }, { status: 'registered' | 'waitlisted' | 'applied'; ticketId?: string }>(functions, 'joinEvent');
  return (await fn({ eventId, guest, answers })).data;
}

/** Add, rename or (null) remove your +1. */
export async function setEventGuest(eventId: string, guest: Guest | null) {
  const fn = httpsCallable<{ eventId: string; guest: Guest | null }, { guest: Guest | null }>(functions, 'setEventGuest');
  return (await fn({ eventId, guest })).data;
}

export interface GoingFriend { uid: string; name: string; username: string; avatarUrl: string | null; contact: boolean }

/** The people you know who are going (as their privacy settings allow). */
export async function getEventGoing(eventId: string) {
  const fn = httpsCallable<{ eventId: string }, { friendsCount: number; friends: GoingFriend[] }>(functions, 'getEventGoing');
  return (await fn({ eventId })).data;
}

export interface TeamSettings { min: number; max: number; maxTeams: number }
export interface TeamPerson { name: string; username: string; avatarUrl: string | null }
export interface TeamDoc {
  id: string; name: string; captainId: string; memberIds: string[]; invitedIds: string[];
  people: Record<string, TeamPerson>; status: 'Forming' | 'Registered';
}

type TeamAction =
  | { action: 'create'; name: string }
  | { action: 'invite'; teamId: string; username: string }
  | { action: 'answer'; teamId: string; accept: boolean }
  | { action: 'remove'; teamId: string; uid?: string }
  | { action: 'register'; teamId: string }
  | { action: 'disband'; teamId: string };

export async function teamAction(eventId: string, input: TeamAction) {
  const fn = httpsCallable<TeamAction & { eventId: string }, { teamId?: string }>(functions, 'eventTeam');
  return (await fn({ ...input, eventId })).data;
}

// ---- Activity record and event albums (server: "Activity record and event albums") ----
export interface ActivityRecord {
  name: string; username: string; generatedAt: number;
  totals: { eventsAttended: number; hours: number; eventsOrganized: number; peopleReached: number; projects: number };
  attended: { eventId: string; title: string; host: string; startMs: number; hours: number; teamId: string | null }[];
  organized: { eventId: string; title: string; project: string; startMs: number; checkedIn: number }[];
  projects: { projectId: string; name: string; role: "Leader" | "Member"; roleTitle: string; sinceMs: number | null }[];
}

export async function getActivityRecord() {
  return (await httpsCallable<Record<string, never>, ActivityRecord>(functions, 'getActivityRecord')({})).data;
}

export async function addEventPhoto(eventId: string, url: string) {
  return (await httpsCallable<{ eventId: string; url: string }, { photoId: string }>(functions, 'addEventPhoto')({ eventId, url })).data;
}

export async function deleteEventPhoto(eventId: string, photoId: string) {
  return (await httpsCallable<{ eventId: string; photoId: string }, { deleted: boolean }>(functions, 'deleteEventPhoto')({ eventId, photoId })).data;
}

// "Add to calendar": a Google Calendar link and an .ics file (Apple Calendar, Outlook).
const icsTime = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");

export function googleCalendarUrl(e: { title: string; startMs: number; endMs: number; place: string; url: string }) {
  const q = new URLSearchParams({ action: "TEMPLATE", text: e.title, dates: `${icsTime(e.startMs)}/${icsTime(e.endMs)}`, location: e.place, details: e.url });
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

export function downloadIcs(e: { id: string; title: string; startMs: number; endMs: number; place: string; url: string }) {
  const body = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//SUper//Events//EN", "BEGIN:VEVENT",
    `UID:${e.id}@super`, `DTSTAMP:${icsTime(Date.now())}`, `DTSTART:${icsTime(e.startMs)}`, `DTEND:${icsTime(e.endMs)}`,
    `SUMMARY:${icsText(e.title)}`, `LOCATION:${icsText(e.place)}`, `DESCRIPTION:${icsText(e.url)}`, `URL:${e.url}`,
    "BEGIN:VALARM", "TRIGGER:-PT1H", "ACTION:DISPLAY", `DESCRIPTION:${icsText(e.title)}`, "END:VALARM",
    "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([body], { type: "text/calendar;charset=utf-8" }));
  link.download = `${e.title.replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 60) || "event"}.ics`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export interface CardGoing { count: number; faces: { uid: string; name: string; avatarUrl: string | null }[] }

/** For a page of event cards: per event, the people you know who are going (as their privacy allows). */
export async function getEventsGoing(eventIds: string[]) {
  const fn = httpsCallable<{ eventIds: string[] }, { events: Record<string, CardGoing> }>(functions, 'getEventsGoing');
  return (await fn({ eventIds })).data.events;
}

/** Inviting contacts: who's already going or invited (list), or send invites (send). */
export async function listEventInvites(eventId: string) {
  const fn = httpsCallable<{ action: 'list'; eventId: string }, { open: boolean; going: string[]; invited: string[] }>(functions, 'eventInvites');
  return (await fn({ action: 'list', eventId })).data;
}
export async function sendEventInvites(eventId: string, uids: string[]) {
  const fn = httpsCallable<{ action: 'send'; eventId: string; uids: string[] }, { invited: number; skipped: number }>(functions, 'eventInvites');
  return (await fn({ action: 'send', eventId, uids })).data;
}
