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
