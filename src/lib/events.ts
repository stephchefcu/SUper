import { functions } from './firebase';
import { httpsCallable } from 'firebase/functions';

export async function joinEvent(userId: string, eventId: string) {
  const joinEventFn = httpsCallable<{ eventId: string }, { status: 'registered' | 'waitlisted'; ticketId?: string }>(functions, 'joinEvent');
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

// ---- Event extras (server: "Event extras" in functions/src/index.ts) ----
export interface Guest { name: string; from: string }

export async function joinEventWithGuest(eventId: string, guest: Guest | null) {
  const fn = httpsCallable<{ eventId: string; guest: Guest | null }, { status: 'registered' | 'waitlisted'; ticketId?: string }>(functions, 'joinEvent');
  return (await fn({ eventId, guest })).data;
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
