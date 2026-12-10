// Taking part in an event: registering and the waitlist, +1 guests, teams, who's going,
// applications, the organizers' attendee list, check-in by QR and the door QR.
import * as functions from 'firebase-functions/v1';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import * as crypto from 'crypto';
import {
  accountRef, DAY, db, enforceRateLimit, fn, HOUR, isDocId, millis, noteText, notificationDoc, NotificationKey, prefAllows,
  reported, requireActiveCaller, requireBoolean, requireDocId, requireString, requireStringArray,
  serverMessage, TextValues, userError,
} from './core';
import { screenText } from './moderation';
import { blockedEitherWay, isActiveProfile, knownPeople, privacyOf } from './people';
import { requireEventOrganizer } from './events';

// Answers to an event's registration questions: one per question, each required, up to 300 characters.
function parseAnswers(value: unknown, questions: string[]): string[] {
  if (!questions.length) return [];
  const answers = requireStringArray(value ?? [], 'answers', questions.length, 300);
  if (answers.length !== questions.length) throw userError('invalid-argument', 'answersRequired');
  return answers;
}

export const joinEvent = fn.https.onCall(reported('joinEvent', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'eventRegistration');
  const eventId = requireDocId(data?.eventId, 'eventId');
  const guest = parseGuest(data?.guest);

  const eventRef = db.collection('events').doc(eventId);
  const attendeeRef = db.collection(`events/${eventId}/attendees`).doc(uid);

  return await db.runTransaction(async (t) => {
    const eventDoc = await t.get(eventRef);
    if (!eventDoc.exists) {
      throw userError('not-found', 'eventMissing');
    }
    // The stored status can lag the 15-minute scheduler, so the phase comes from the timestamps.
    const event = eventDoc.data() || {};
    if (event.approvalStatus !== 'Approved' || event.status === 'Cancelled' || event.status === 'Completed') {
      throw userError('failed-precondition', 'registrationClosed');
    }
    if ((event.startDateTime?.toMillis?.() ?? 0) <= Date.now()) {
      throw userError('failed-precondition', 'eventStarted');
    }
    requireRegistrationOpen(event);
    if (event.team) throw userError('failed-precondition', 'teamEventUseTeams');
    if (event.registrationType === 'dropin') throw userError('failed-precondition', 'dropInNoRegistration');
    if (guest && !event.allowGuests) throw userError('failed-precondition', 'guestsNotAllowed');
    const answers = parseAnswers(data?.answers, event.questions || []);
    if (event.membersOnly) {
      const clubs = [event.projectId, ...(event.coHostIds || [])].filter(Boolean) as string[];
      const memberships = await Promise.all(clubs.map((c) => t.get(db.doc(`projects/${c}/members/${uid}`))));
      if (!memberships.some((m) => m.exists)) throw userError('permission-denied', 'membersOnlyEvent');
    }

    const attendeeDoc = await t.get(attendeeRef);
    if (attendeeDoc.exists) {
      const status = attendeeDoc.data()?.status;
      if (status === 'Waitlisted') throw userError('already-exists', 'alreadyWaitlisted');
      if (status === 'Applied') throw userError('already-exists', 'alreadyAppliedEvent');
      throw userError('already-exists', 'alreadyRegistered');
    }

    // Apply-to-join: the request waits for the organizers (decideEventApplication); no seat yet.
    if (event.registrationType === 'apply') {
      t.update(eventRef, { appliedCount: FieldValue.increment(1) });
      t.set(attendeeRef, { userId: uid, status: 'Applied', guest, spots: guest ? 2 : 1, answers, joinedAt: FieldValue.serverTimestamp() });
      return { status: 'applied' };
    }

    const eventData = eventDoc.data() || {};
    const capacity = eventData.capacity;
    const registeredCount = eventData.registeredCount || 0;
    const waitlistCount = eventData.waitlistCount || 0;
    
    // A +1 needs a second free spot now: the waitlist holds single spots only.
    const spots = guest ? 2 : 1;
    if (guest && capacity > 0 && registeredCount + spots > capacity) {
      throw userError('failed-precondition', 'guestNoRoom');
    }

    // Check waitlist condition
    if (capacity !== undefined && capacity > 0 && registeredCount >= capacity) {
      t.update(eventRef, { waitlistCount: waitlistCount + 1 });
      t.set(attendeeRef, {
        userId: uid,
        status: 'Waitlisted',
        answers,
        joinedAt: FieldValue.serverTimestamp()
      });
      return { status: 'waitlisted' };
    }
    
    // Register as attendee
    const ticketId = crypto.randomUUID();
    t.update(eventRef, {
      registeredCount: registeredCount + spots
    });
    t.set(attendeeRef, {
      userId: uid,
      status: 'Registered',
      ticketId,
      spots,
      guest,
      answers,
      joinedAt: FieldValue.serverTimestamp(),
      ticketIssuedAt: FieldValue.serverTimestamp()
    });
    return { status: 'registered', ticketId };
  });
}));

export const leaveEvent = fn.https.onCall(reported('leaveEvent', async (data, context) => {
  // App Check + auth + suspension (claim AND public doc), like every write callable
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'eventCancellation');
  const eventId = requireDocId(data?.eventId, 'eventId');

  // Only before the event: once it has started (or was cancelled) a spot freed now would go to
  // someone on the waitlist too late to use it, and the attendance record must stay.
  const event = (await db.collection('events').doc(eventId).get()).data();
  if (!event) throw userError('not-found', 'eventMissing');
  if (event.status === 'Cancelled' || (event.startDateTime?.toMillis?.() ?? 0) <= Date.now()) {
    throw userError('failed-precondition', 'leaveAfterStart');
  }
  const mine = (await db.doc(`events/${eventId}/attendees/${uid}`).get()).data();
  if (mine?.teamId) throw userError('failed-precondition', 'leaveViaTeam');
  // Check-in opens 2 hours before the start; once scanned in, the attendance record stays.
  if (mine?.status === 'CheckedIn') throw userError('failed-precondition', 'leaveAfterCheckIn');
  if (mine?.status === 'Applied') {
    await db.doc(`events/${eventId}/attendees/${uid}`).delete();
    await db.collection('events').doc(eventId).update({ appliedCount: FieldValue.increment(-1) });
    return { success: true };
  }

  await removeAttendee(eventId, uid);
  return { success: true };
}));

// "You're #N on the waitlist": students can't read other attendee docs, so the server counts.
export const getWaitlistPositions = fn.https.onCall(reported('getWaitlistPositions', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'waitlistLookup');
  const eventIds = requireStringArray(data?.eventIds, 'eventIds', 20, 128);
  if (!eventIds.every(isDocId)) throw new functions.https.HttpsError('invalid-argument', 'Invalid eventIds.');
  const positions: Record<string, number> = {};
  await Promise.all(eventIds.map(async (eventId) => {
    const attendees = db.collection(`events/${eventId}/attendees`);
    const mine = (await attendees.doc(uid).get()).data();
    if (mine?.status !== 'Waitlisted' || !mine.joinedAt) return;
    const ahead = await attendees.where('status', '==', 'Waitlisted').where('joinedAt', '<', mine.joinedAt).count().get();
    positions[eventId] = ahead.data().count + 1;
  }));
  return { positions };
}));

// Cancel a registration or waitlist spot in one transaction; a freed seat promotes the earliest
// Waitlisted attendee. Shared by leaveEvent and suspendUser.
export async function removeAttendee(eventId: string, uid: string) {
  const eventRef = db.collection('events').doc(eventId);
  const attendeeRef = db.collection(`events/${eventId}/attendees`).doc(uid);

  await db.runTransaction(async (t) => {
    const eventDoc = await t.get(eventRef);
    if (!eventDoc.exists) {
      throw userError('not-found', 'eventMissing');
    }

    const attendeeDoc = await t.get(attendeeRef);
    if (!attendeeDoc.exists) {
      throw userError('not-found', 'notRegistered');
    }

    const eventData = eventDoc.data() || {};
    const status = attendeeDoc.data()?.status;

    if (status === 'Registered') {
      // A ticket with a +1 frees two spots; each goes to the next person on the waitlist.
      const freed = attendeeDoc.data()?.spots === 2 ? 2 : 1;
      const teamId: string | undefined = attendeeDoc.data()?.teamId;
      const teamRef = teamId ? eventRef.collection('teams').doc(teamId) : null;
      const team = teamRef ? (await t.get(teamRef)).data() : undefined;
      const promoted = (await t.get(db.collection(`events/${eventId}/attendees`).where('status', '==', 'Waitlisted')
        .orderBy('joinedAt', 'asc').limit(freed))).docs;

      t.delete(attendeeRef);
      // A team member's place on the team goes with their ticket (suspension, deletion).
      if (teamRef && team) t.update(teamRef, { memberIds: FieldValue.arrayRemove(uid), [`people.${uid}`]: FieldValue.delete() });
      t.update(eventRef, {
        registeredCount: Math.max(0, (eventData.registeredCount || 0) - freed + promoted.length),
        waitlistCount: Math.max(0, (eventData.waitlistCount || 0) - promoted.length),
        cancelledCount: FieldValue.increment(1),
      });
      for (const next of promoted) {
        t.update(next.ref, {
          status: 'Registered',
          ticketId: crypto.randomUUID(),
          ticketIssuedAt: FieldValue.serverTimestamp(),
          promotedFromWaitlist: true
        });
        t.set(db.collection('notifications').doc(), notificationDoc({
          receiverId: next.id,
          senderId: eventData.projectId || 'system',
          type: 'WaitlistPromoted',
          ...noteText('waitlistPromoted', { title: eventData.title }),
          linkUrl: `/events/${eventId}`,
        }));
      }
    } else if (status === 'Waitlisted') {
      const waitlistCount = eventData.waitlistCount || 0;
      t.update(eventRef, {
        waitlistCount: Math.max(0, waitlistCount - 1)
      });
      t.delete(attendeeRef);
    } else if (status === 'Applied') {
      // A request to join (apply-to-join events), with its answers: gone with the account too.
      t.update(eventRef, { appliedCount: Math.max(0, (eventData.appliedCount || 0) - 1) });
      t.delete(attendeeRef);
    }
  });
}

// ---- Event extras: +1 guests, registration deadline, who's going, team sign-up ----
// - +1 guest (events whose host allows it): one guest per ticket, named for the front desk. A guest
//   takes a spot but has no ticket and earns nothing; adding one needs a second free spot right now,
//   since the waitlist holds single spots only. Removing one frees the spot for the waitlist.
// - registrationClosesAt (optional, at or before the start): no new tickets, guests or teams after it.
// - Who's going: getEventGoing lists the people you know (contacts and people you follow) who are
//   going, as each one's "Show the events I'm going to" setting allows (privacy.showGoing:
//   everyone / connections / nobody, default connections). The public avatar stack
//   (attendeePreview) shows only people who show their events to everyone.
// - Teams (events with team settings { min, max, maxTeams }): a captain starts a team and invites
//   players by username; players accept; the captain registers the team once it has the minimum.
//   Every player then gets their own ticket (attendee doc with teamId), checked in like any other.
//   teamCount counts registered teams against maxTeams. A student is on at most one team per event.
const GUEST_NAME_MAX = 80;
const TEAM_NAME_MAX = 40;
const GOING_SHOWN = 12;
const GOING_SCAN = 600; // people you know whose attendance is looked up
export interface TeamSettings { min: number; max: number; maxTeams: number }

function parseGuest(value: unknown): { name: string; from: string } | null {
  if (value === null || value === undefined) return null;
  const v = value as Record<string, unknown>;
  const name = requireString(v?.name, 'guest.name', GUEST_NAME_MAX, false).trim().replace(/\s+/g, ' ');
  if (!name) throw userError('invalid-argument', 'guestNameMissing');
  return { name, from: requireString(v?.from, 'guest.from', GUEST_NAME_MAX, false).trim().replace(/\s+/g, ' ') };
}

export function parseTeamSettings(value: unknown): TeamSettings | null {
  if (value === null || value === undefined || value === '') return null;
  const v = value as Record<string, unknown>;
  const min = Number(v?.min);
  const max = Number(v?.max);
  const maxTeams = Number(v?.maxTeams);
  const within = (n: number, lo: number, hi: number) => Number.isInteger(n) && n >= lo && n <= hi;
  if (!within(min, 2, 30) || !within(max, min, 30) || !within(maxTeams, 2, 500)) {
    throw userError('invalid-argument', 'teamSettingsInvalid');
  }
  return { min, max, maxTeams };
}

function requireRegistrationOpen(event: FirebaseFirestore.DocumentData) {
  const closes = event.registrationClosesAt?.toMillis?.();
  if (closes && closes <= Date.now()) throw userError('failed-precondition', 'registrationDeadlinePassed');
}

// Waitlisted students moved up into freed spots: their tickets and a notification each.
function promoteWrites(t: FirebaseFirestore.Transaction, eventId: string, event: FirebaseFirestore.DocumentData, promoted: FirebaseFirestore.QueryDocumentSnapshot[]) {
  for (const next of promoted) {
    t.update(next.ref, {
      status: 'Registered', ticketId: crypto.randomUUID(), ticketIssuedAt: FieldValue.serverTimestamp(), promotedFromWaitlist: true,
    });
    t.set(db.collection('notifications').doc(), notificationDoc({
      receiverId: next.id,
      senderId: event.projectId || 'system',
      type: 'WaitlistPromoted',
      ...noteText('waitlistPromoted', { title: event.title }),
      linkUrl: `/events/${eventId}`,
    }));
  }
}

// Add, rename or remove your +1 (guest: null removes it).
export const setEventGuest = fn.https.onCall(reported('setEventGuest', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'eventGuest');
  const eventId = requireDocId(data?.eventId, 'eventId');
  const guest = parseGuest(data?.guest);
  const eventRef = db.collection('events').doc(eventId);
  const attendeeRef = eventRef.collection('attendees').doc(uid);

  await db.runTransaction(async (t) => {
    const [eventSnap, attendeeSnap] = await Promise.all([t.get(eventRef), t.get(attendeeRef)]);
    const event = eventSnap.data();
    if (!event) throw userError('not-found', 'eventMissing');
    if (event.status === 'Cancelled' || (event.startDateTime?.toMillis?.() ?? 0) <= Date.now()) {
      throw userError('failed-precondition', 'leaveAfterStart');
    }
    const mine = attendeeSnap.data();
    if (mine?.status !== 'Registered') throw userError('failed-precondition', 'guestNeedsTicket');
    const hadGuest = mine.spots === 2;
    const registered = event.registeredCount || 0;

    if (guest) {
      if (!event.allowGuests) throw userError('failed-precondition', 'guestsNotAllowed');
      if (!hadGuest) {
        requireRegistrationOpen(event);
        if (event.capacity > 0 && registered + 1 > event.capacity) throw userError('failed-precondition', 'guestNoRoom');
        t.update(eventRef, { registeredCount: registered + 1 });
      }
      t.update(attendeeRef, { guest, spots: 2 });
      return;
    }
    if (!hadGuest) return;
    const promoted = (await t.get(eventRef.collection('attendees').where('status', '==', 'Waitlisted')
      .orderBy('joinedAt', 'asc').limit(1))).docs;
    t.update(attendeeRef, { guest: null, spots: 1 });
    t.update(eventRef, {
      registeredCount: Math.max(0, registered - 1 + promoted.length),
      waitlistCount: Math.max(0, (event.waitlistCount || 0) - promoted.length),
    });
    promoteWrites(t, eventId, event, promoted);
  });
  return { guest };
}));

// "Madina and 5 people you know are going": your contacts and the people you follow who are
// going, each only if their showGoing setting lets you see it. Read one by one (never the list).
export const getEventGoing = fn.https.onCall(reported('getEventGoing', async (data, context) => {
  const me = await requireActiveCaller(context);
  await enforceRateLimit(me, 'eventGoing');
  const eventId = requireDocId(data?.eventId, 'eventId');
  const event = (await db.collection('events').doc(eventId).get()).data();
  if (!event || event.approvalStatus !== 'Approved') throw userError('not-found', 'eventMissing');

  const { contacts, known } = await knownPeople(me, GOING_SCAN);

  const going: string[] = [];
  for (let i = 0; i < known.length; i += 100) {
    const chunk = known.slice(i, i + 100);
    const snaps = await db.getAll(...chunk.map((u) => db.doc(`events/${eventId}/attendees/${u}`)));
    snaps.forEach((a) => { if (['Registered', 'CheckedIn'].includes(a.data()?.status)) going.push(a.id); });
  }
  if (going.length === 0) return { friendsCount: 0, friends: [] };

  const [profiles, accounts] = await Promise.all([
    db.getAll(...going.map((u) => db.collection('users').doc(u))),
    db.getAll(...going.map((u) => accountRef(u))),
  ]);
  const shown = going.map((u, i) => ({ u, p: profiles[i].data(), show: privacyOf(accounts[i].data()).showGoing }))
    .filter(({ u, p, show }) => isActiveProfile(p) && (show === 'everyone' || (show === 'connections' && contacts.has(u))))
    // Contacts first, then the people you follow.
    .sort((a, b) => Number(contacts.has(b.u)) - Number(contacts.has(a.u)));
  return {
    friendsCount: shown.length,
    friends: shown.slice(0, GOING_SHOWN).map(({ u, p }) => ({
      uid: u, name: String(p?.fullName || p?.username || ''), username: String(p?.username || ''),
      avatarUrl: p?.avatarUrl || null, contact: contacts.has(u),
    })),
  };
}));

// Who's going, for a page of event cards (Events, Home's Coming up): per event, how many people you
// know are going and the first few faces, as each one's going-privacy allows. One lookup for the
// whole page: the recent registrations of the people you know (last CARDS_LOOKBACK), read from
// their side, instead of every event × every person.
const CARDS_EVENTS_MAX = 30;
const CARDS_KNOWN_MAX = 300;
const CARDS_FACES = 3;
const CARDS_LOOKBACK = 120 * DAY;
const CARDS_SCAN_PER_CHUNK = 150;
export const getEventsGoing = fn.https.onCall(reported('getEventsGoing', async (data, context) => {
  const me = await requireActiveCaller(context);
  await enforceRateLimit(me, 'eventGoing');
  const eventIds = [...new Set(requireStringArray(data?.eventIds, 'eventIds', CARDS_EVENTS_MAX, 128))];
  if (!eventIds.every(isDocId)) throw new functions.https.HttpsError('invalid-argument', 'Invalid eventIds.');
  const wanted = new Set(eventIds);
  const { contacts, known } = await knownPeople(me, CARDS_KNOWN_MAX);
  if (!known.length || !wanted.size) return { events: {} };

  const since = Timestamp.fromMillis(Date.now() - CARDS_LOOKBACK);
  const chunks: string[][] = [];
  for (let i = 0; i < known.length; i += 30) chunks.push(known.slice(i, i + 30));
  const snaps = await Promise.all(chunks.map((chunk) => db.collectionGroup('attendees')
    .where('userId', 'in', chunk).where('joinedAt', '>=', since).orderBy('joinedAt', 'desc')
    .select('userId', 'status').limit(CARDS_SCAN_PER_CHUNK).get()));
  const going = new Map<string, string[]>(); // eventId -> uids
  for (const snap of snaps) {
    for (const a of snap.docs) {
      const eventId = a.ref.parent.parent?.id;
      if (!eventId || !wanted.has(eventId) || !['Registered', 'CheckedIn'].includes(a.data().status)) continue;
      going.set(eventId, [...(going.get(eventId) || []), String(a.data().userId)]);
    }
  }
  const people = [...new Set([...going.values()].flat())];
  if (!people.length) return { events: {} };
  const [profiles, accounts] = await Promise.all([
    db.getAll(...people.map((u) => db.collection('users').doc(u))),
    db.getAll(...people.map((u) => accountRef(u))),
  ]);
  const shown = new Map<string, FirebaseFirestore.DocumentData>();
  people.forEach((u, i) => {
    const p = profiles[i].data();
    const show = privacyOf(accounts[i].data()).showGoing;
    if (isActiveProfile(p) && (show === 'everyone' || (show === 'connections' && contacts.has(u)))) shown.set(u, p!);
  });
  const events: Record<string, { count: number; faces: { uid: string; name: string; avatarUrl: string | null }[] }> = {};
  for (const [eventId, uids] of going) {
    // Contacts first, then the people you follow.
    const visible = uids.filter((u) => shown.has(u)).sort((a, b) => Number(contacts.has(b)) - Number(contacts.has(a)));
    if (!visible.length) continue;
    events[eventId] = {
      count: visible.length,
      faces: visible.slice(0, CARDS_FACES).map((u) => {
        const p = shown.get(u)!;
        return { uid: u, name: String(p.fullName || p.username || ''), avatarUrl: p.avatarUrl || null };
      }),
    };
  }
  return { events };
}));

// Inviting contacts to an event (eventInvites, action):
// - list { eventId }: your contacts with, for each, whether they're already going (or waitlisted,
//   or have applied) and whether you've invited them already.
// - send { eventId, uids }: invite up to INVITE_BATCH_MAX contacts. Each gets an EventInvite
//   notification (Settings → Notifications → Invites) linking to the event. Skipped without error:
//   anyone not your contact, blocked either way, already going, or already invited by you. A student
//   sends at most INVITES_MAX invites per event. Only to a live event that hasn't ended.
// Invites are kept in events/{eventId}/invites/{uid} { inviterIds, lastInvitedAt } (server only).
const INVITE_BATCH_MAX = 20;
const INVITES_MAX = 30;
const INVITE_CONTACTS_MAX = 300;
const TAKING_PART = ['Registered', 'CheckedIn', 'Waitlisted', 'Applied'];
export const eventInvites = fn.https.onCall(reported('eventInvites', async (data, context) => {
  const me = await requireActiveCaller(context);
  await enforceRateLimit(me, 'eventInvite');
  const action = requireString(data?.action, 'action', 10);
  const eventId = requireDocId(data?.eventId, 'eventId');
  const eventRef = db.collection('events').doc(eventId);
  const event = (await eventRef.get()).data();
  if (!event || event.approvalStatus !== 'Approved') throw userError('not-found', 'eventMissing');
  const open = event.status !== 'Cancelled' && (millis(event.endDateTime) ?? 0) > Date.now();

  if (action === 'list') {
    const { contacts } = await knownPeople(me, INVITE_CONTACTS_MAX);
    const uids = [...contacts];
    if (!uids.length) return { open, going: [], invited: [] };
    const [attendees, invites] = await Promise.all([
      db.getAll(...uids.map((u) => eventRef.collection('attendees').doc(u))),
      db.getAll(...uids.map((u) => eventRef.collection('invites').doc(u))),
    ]);
    return {
      open,
      going: uids.filter((_, i) => TAKING_PART.includes(attendees[i].data()?.status)),
      invited: uids.filter((_, i) => (invites[i].data()?.inviterIds || []).includes(me)),
    };
  }
  if (action !== 'send') throw new functions.https.HttpsError('invalid-argument', 'Invalid action.');
  if (!open) throw userError('failed-precondition', 'inviteClosed');
  const uids = [...new Set(requireStringArray(data?.uids, 'uids', INVITE_BATCH_MAX, 128))].filter((u) => u !== me);
  if (!uids.length || !uids.every(isDocId)) throw new functions.https.HttpsError('invalid-argument', 'Invalid uids.');
  const sent = (await eventRef.collection('invites').where('inviterIds', 'array-contains', me).count().get()).data().count;
  if (sent >= INVITES_MAX) throw userError('resource-exhausted', 'invitesUsed', { n: INVITES_MAX });
  if (sent + uids.length > INVITES_MAX) throw userError('resource-exhausted', 'invitesLimit', { n: INVITES_MAX - sent });

  const [{ contacts }, attendees, invites, profiles, accounts, mine] = await Promise.all([
    knownPeople(me, INVITE_CONTACTS_MAX),
    db.getAll(...uids.map((u) => eventRef.collection('attendees').doc(u))),
    db.getAll(...uids.map((u) => eventRef.collection('invites').doc(u))),
    db.getAll(...uids.map((u) => db.collection('users').doc(u))),
    db.getAll(...uids.map((u) => accountRef(u))),
    db.collection('users').doc(me).get(),
  ]);
  const p = mine.data() || {};
  const name = String(p.fullName || (p.username ? `@${p.username}` : 'A student'));
  const batch = db.batch();
  let invited = 0;
  uids.forEach((u, i) => {
    if (!contacts.has(u) || !isActiveProfile(profiles[i].data()) || TAKING_PART.includes(attendees[i].data()?.status)
      || (invites[i].data()?.inviterIds || []).includes(me)) return;
    invited += 1;
    batch.set(invites[i].ref, { inviterIds: FieldValue.arrayUnion(me), lastInvitedAt: FieldValue.serverTimestamp() }, { merge: true });
    if (prefAllows(accounts[i], 'invites')) {
      batch.set(db.collection('notifications').doc(), notificationDoc({
        receiverId: u, senderId: me, type: 'EventInvite',
        ...noteText('eventInvite', { name, title: String(event.title || '') }),
        linkUrl: `/events/${eventId}`,
      }));
    }
  });
  if (invited) await batch.commit();
  return { invited, skipped: uids.length - invited };
}));

const teamPerson = (p: FirebaseFirestore.DocumentData | undefined) => ({
  name: String(p?.fullName || p?.username || ''), username: String(p?.username || ''), avatarUrl: p?.avatarUrl || null,
});

// Team sign-up, one callable for the whole flow (action):
// create { name } · invite { teamId, username } (captain) · answer { teamId, accept } (invited player)
// · remove { teamId, uid? } (captain removes a player or an invite; without uid, you leave)
// · register { teamId } (captain, once the team has the minimum) · disband { teamId } (captain).
export const eventTeam = fn.https.onCall(reported('eventTeam', async (data, context) => {
  const me = await requireActiveCaller(context);
  await enforceRateLimit(me, 'teamAction');
  const action = requireString(data?.action, 'action', 20);
  const eventId = requireDocId(data?.eventId, 'eventId');
  const eventRef = db.collection('events').doc(eventId);
  const teams = eventRef.collection('teams');
  const attendeeRef = (u: string) => eventRef.collection('attendees').doc(u);
  const teamOf = (u: string) => teams.where('memberIds', 'array-contains', u).limit(1);

  // Every change: an approved team event that hasn't started.
  const openEvent = (event: FirebaseFirestore.DocumentData | undefined): TeamSettings => {
    if (!event) throw userError('not-found', 'eventMissing');
    if (!event.team) throw userError('failed-precondition', 'notTeamEvent');
    if (event.approvalStatus !== 'Approved' || event.status === 'Cancelled' || event.status === 'Completed') {
      throw userError('failed-precondition', 'registrationClosed');
    }
    if ((event.startDateTime?.toMillis?.() ?? 0) <= Date.now()) throw userError('failed-precondition', 'eventStarted');
    return event.team as TeamSettings;
  };
  const note = (receiverId: string, key: NotificationKey, values: TextValues, type: string) => notificationDoc({
    receiverId, senderId: me, type, ...noteText(key, values), linkUrl: `/events/${eventId}`,
  });

  if (action === 'create') {
    const name = requireString(data?.name, 'name', TEAM_NAME_MAX).trim().replace(/\s+/g, ' ');
    if (name.length < 2) throw userError('invalid-argument', 'teamNameShort');
    await screenText([name]);
    const profile = (await db.collection('users').doc(me).get()).data();
    const ref = teams.doc();
    await db.runTransaction(async (t) => {
      const [eventSnap, mine] = await Promise.all([t.get(eventRef), t.get(teamOf(me))]);
      const event = eventSnap.data();
      openEvent(event);
      requireRegistrationOpen(event!);
      if (!mine.empty) throw userError('already-exists', 'alreadyOnTeam');
      t.set(ref, {
        name, captainId: me, memberIds: [me], invitedIds: [], people: { [me]: teamPerson(profile) },
        status: 'Forming', createdAt: FieldValue.serverTimestamp(),
      });
    });
    return { teamId: ref.id };
  }

  const teamId = requireDocId(data?.teamId, 'teamId');
  const teamRef = teams.doc(teamId);

  if (action === 'invite') {
    const username = requireString(data?.username, 'username', 40).trim().replace(/^@/, '').toLowerCase();
    const other = username ? (await db.collection('usernames').doc(username).get()).data()?.uid as string | undefined : undefined;
    if (!other || other === me) throw userError('not-found', 'playerNotFound');
    const [profileSnap, blocked] = await Promise.all([db.collection('users').doc(other).get(), blockedEitherWay(me, other)]);
    if (!isActiveProfile(profileSnap.data()) || blocked) throw userError('not-found', 'playerNotFound');
    await db.runTransaction(async (t) => {
      const [eventSnap, teamSnap, theirs] = await Promise.all([t.get(eventRef), t.get(teamRef), t.get(teamOf(other))]);
      const event = eventSnap.data();
      const settings = openEvent(event);
      const team = teamSnap.data();
      if (!team) throw userError('not-found', 'teamMissing');
      if (team.captainId !== me) throw userError('permission-denied', 'teamCaptainOnly');
      if (!theirs.empty) throw userError('already-exists', 'playerOnAnotherTeam');
      const invited: string[] = team.invitedIds || [];
      if (invited.includes(other)) throw userError('already-exists', 'playerAlreadyInvited');
      if (team.memberIds.length + invited.length >= settings.max) throw userError('failed-precondition', 'teamFull', { n: settings.max });
      t.update(teamRef, { invitedIds: FieldValue.arrayUnion(other), [`people.${other}`]: teamPerson(profileSnap.data()) });
      t.set(db.collection('notifications').doc(), note(other, 'teamInvite', { team: team.name, title: event!.title }, 'TeamInvite'));
    });
    return { invited: true };
  }

  if (action === 'answer') {
    const accept = requireBoolean(data?.accept, 'accept');
    await db.runTransaction(async (t) => {
      const [eventSnap, teamSnap, mine] = await Promise.all([t.get(eventRef), t.get(teamRef), t.get(teamOf(me))]);
      const team = teamSnap.data();
      if (!team || !(team.invitedIds || []).includes(me)) throw userError('not-found', 'teamInviteMissing');
      if (!accept) {
        t.update(teamRef, { invitedIds: FieldValue.arrayRemove(me), [`people.${me}`]: FieldValue.delete() });
        return;
      }
      const event = eventSnap.data();
      const settings = openEvent(event);
      if (!mine.empty) throw userError('already-exists', 'alreadyOnTeam');
      if (team.memberIds.length >= settings.max) throw userError('failed-precondition', 'teamFull', { n: settings.max });
      t.update(teamRef, { invitedIds: FieldValue.arrayRemove(me), memberIds: FieldValue.arrayUnion(me) });
      // Joining a registered team comes with a ticket.
      if (team.status === 'Registered') {
        t.set(attendeeRef(me), {
          userId: me, status: 'Registered', ticketId: crypto.randomUUID(), teamId, spots: 1, guest: null,
          joinedAt: FieldValue.serverTimestamp(), ticketIssuedAt: FieldValue.serverTimestamp(),
        });
        t.update(eventRef, { registeredCount: (event!.registeredCount || 0) + 1 });
      }
      t.set(db.collection('notifications').doc(), note(team.captainId, 'teamJoined', { name: team.people?.[me]?.name || '', team: team.name }, 'TeamJoined'));
    });
    return { accepted: accept };
  }

  if (action === 'remove') {
    const target = data?.uid ? requireDocId(data.uid, 'uid') : me;
    await db.runTransaction(async (t) => {
      const [eventSnap, teamSnap, attendeeSnap] = await Promise.all([t.get(eventRef), t.get(teamRef), t.get(attendeeRef(target))]);
      const event = eventSnap.data();
      openEvent(event);
      const team = teamSnap.data();
      if (!team) throw userError('not-found', 'teamMissing');
      if (target !== me && team.captainId !== me) throw userError('permission-denied', 'teamCaptainOnly');
      if (target === team.captainId) throw userError('failed-precondition', 'captainCantLeave');
      const isMember = (team.memberIds || []).includes(target);
      if (!isMember && !(team.invitedIds || []).includes(target)) throw userError('not-found', 'notOnTeam');
      t.update(teamRef, {
        memberIds: FieldValue.arrayRemove(target), invitedIds: FieldValue.arrayRemove(target), [`people.${target}`]: FieldValue.delete(),
      });
      if (isMember && attendeeSnap.data()?.teamId === teamId) {
        t.delete(attendeeRef(target));
        t.update(eventRef, { registeredCount: Math.max(0, (event!.registeredCount || 0) - 1), cancelledCount: FieldValue.increment(1) });
      }
    });
    return { removed: true };
  }

  if (action === 'register') {
    await db.runTransaction(async (t) => {
      const [eventSnap, teamSnap] = await Promise.all([t.get(eventRef), t.get(teamRef)]);
      const event = eventSnap.data();
      const settings = openEvent(event);
      requireRegistrationOpen(event!);
      const team = teamSnap.data();
      if (!team) throw userError('not-found', 'teamMissing');
      if (team.captainId !== me) throw userError('permission-denied', 'teamCaptainOnly');
      if (team.status === 'Registered') throw userError('already-exists', 'teamAlreadyRegistered');
      const members: string[] = team.memberIds || [];
      if (members.length < settings.min) throw userError('failed-precondition', 'teamTooSmall', { n: settings.min });
      if ((event!.teamCount || 0) >= settings.maxTeams) throw userError('failed-precondition', 'teamsFull');
      const existing = await Promise.all(members.map((u) => t.get(attendeeRef(u))));
      if (existing.some((a) => a.exists)) throw userError('already-exists', 'playerAlreadyRegistered');

      t.update(teamRef, { status: 'Registered', registeredAt: FieldValue.serverTimestamp() });
      t.update(eventRef, { teamCount: (event!.teamCount || 0) + 1, registeredCount: (event!.registeredCount || 0) + members.length });
      for (const u of members) {
        t.set(attendeeRef(u), {
          userId: u, status: 'Registered', ticketId: crypto.randomUUID(), teamId, spots: 1, guest: null,
          joinedAt: FieldValue.serverTimestamp(), ticketIssuedAt: FieldValue.serverTimestamp(),
        });
        if (u !== me) t.set(db.collection('notifications').doc(), note(u, 'teamRegistered', { team: team.name, title: event!.title }, 'TeamRegistered'));
      }
    });
    return { registered: true };
  }

  if (action === 'disband') {
    await db.runTransaction(async (t) => {
      const [eventSnap, teamSnap] = await Promise.all([t.get(eventRef), t.get(teamRef)]);
      const event = eventSnap.data();
      openEvent(event);
      const team = teamSnap.data();
      if (!team) throw userError('not-found', 'teamMissing');
      if (team.captainId !== me) throw userError('permission-denied', 'teamCaptainOnly');
      const members: string[] = team.memberIds || [];
      const tickets = (await Promise.all(members.map((u) => t.get(attendeeRef(u))))).filter((a) => a.data()?.teamId === teamId);
      t.delete(teamRef);
      tickets.forEach((a) => t.delete(a.ref));
      if (team.status === 'Registered') {
        t.update(eventRef, {
          teamCount: Math.max(0, (event!.teamCount || 0) - 1),
          registeredCount: Math.max(0, (event!.registeredCount || 0) - tickets.length),
          cancelledCount: FieldValue.increment(tickets.length),
        });
      }
      for (const u of members) {
        if (u !== me) t.set(db.collection('notifications').doc(), note(u, 'teamDisbanded', { team: team.name, title: event!.title }, 'TeamDisbanded'));
      }
    });
    return { disbanded: true };
  }

  throw new functions.https.HttpsError('invalid-argument', 'Invalid action.');
}));

// ---- Ticket Security & Check-in Function ----
export const checkInTicket = fn.https.onCall(reported('checkInTicket', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'checkIn');

  const eventId = requireDocId(data?.eventId, 'eventId', 128);
  const ticketId = requireString(data?.ticketId, 'ticketId', 128);

  const eventRef = db.collection('events').doc(eventId);
  const eventSnap = await eventRef.get();
  if (!eventSnap.exists) {
    throw userError('not-found', 'eventMissing');
  }
  const event = eventSnap.data() || {};

  // 1. Caller must be an officer of the host club or a co-host club
  await requireEventOrganizer(eventId, uid);

  // Phase is derived from timestamps, never from the stored status
  if (event.approvalStatus !== 'Approved' || event.status === 'Cancelled') {
    return { result: 'invalid', ...serverMessage('checkInNotOpen') };
  }
  const now = Date.now();
  const startMs = event.startDateTime?.toMillis?.() ?? 0;
  const endMs = event.endDateTime?.toMillis?.() ?? startMs;
  if (now < startMs - 2 * 60 * 60 * 1000 || now > endMs) {
    return { result: 'invalid', ...serverMessage('checkInWindow') };
  }

  // 2. Find the attendee by ticketId inside this event
  const attendeeQuery = await eventRef.collection('attendees').where('ticketId', '==', ticketId).limit(1).get();
  if (attendeeQuery.empty) {
    return { result: 'invalid', ...serverMessage('ticketNotFound') };
  }
  const attendeeRef = attendeeQuery.docs[0].ref;

  // 3. Transaction: first scan wins
  const outcome = await db.runTransaction(async (t) => {
    const attendeeSnap = await t.get(attendeeRef);
    const attendee = attendeeSnap.data() || {};
    if (attendee.ticketId !== ticketId) {
      return { result: 'invalid' };
    }
    if (attendee.status === 'CheckedIn') {
      return { result: 'duplicate', checkedInAt: attendee.checkedInAt?.toMillis?.() ?? null };
    }
    if (attendee.status !== 'Registered') {
      return { result: 'invalid' };
    }
    t.update(attendeeRef, {
      status: 'CheckedIn',
      checkedInAt: FieldValue.serverTimestamp(),
      checkedInBy: uid,
    });
    t.update(eventRef, { checkedInCount: FieldValue.increment(1) });
    return { result: 'checkedIn' };
  });

  // 4. Return who it is so the organizer can verify identity
  const profile = (await db.collection('users').doc(attendeeRef.id).get()).data() || {};
  return {
    ...outcome,
    name: profile.fullName || profile.username || 'Attendee',
    avatarUrl: profile.avatarUrl || null,
  };
}));

// ---- Event organizers: attendee list, applications, fees, door QR ----
// Organizers are the host club's officers and the co-host clubs' officers (requireEventOrganizer).

export const getEventAttendees = fn.https.onCall(reported('getEventAttendees', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'attendeeList');
  const eventId = requireDocId(data?.eventId, 'eventId', 128);
  const event = await requireEventOrganizer(eventId, uid, context);
  const snap = await db.collection(`events/${eventId}/attendees`).orderBy('joinedAt', 'asc').limit(2000).get()
    .catch(() => db.collection(`events/${eventId}/attendees`).limit(2000).get());
  const docs = snap.docs;
  const profiles = docs.length ? await db.getAll(...docs.map((d) => db.collection('users').doc(d.id))) : [];
  return {
    questions: event.questions || [],
    price: event.price || null,
    // So the list can say when check-in opens instead of failing on tap.
    startMs: millis(event.startDateTime), endMs: millis(event.endDateTime),
    attendees: docs.map((d, i) => {
      const a = d.data();
      const p = profiles[i]?.data() || {};
      return {
        uid: d.id, name: String(p.fullName || p.username || ''), username: p.username || null, avatarUrl: p.avatarUrl || null,
        grade: p.grade || null, branch: p.branch || null,
        status: a.status, spots: a.spots || 1, guest: a.guest?.name || null, answers: a.answers || [],
        paid: a.paid === true, fan: a.fan === true, teamId: a.teamId || null,
        joinedAtMs: millis(a.joinedAt), checkedInAtMs: millis(a.checkedInAt),
      };
    }),
  };
}));

// Apply-to-join events: accepting issues a ticket (or a waitlist place when full); declining removes the request.
export const decideEventApplication = fn.https.onCall(reported('decideEventApplication', async (data, context) => {
  const uid = await requireActiveCaller(context);
  const eventId = requireDocId(data?.eventId, 'eventId', 128);
  const userId = requireDocId(data?.userId, 'userId', 128);
  const accept = requireBoolean(data?.accept, 'accept');
  await requireEventOrganizer(eventId, uid, context);
  const eventRef = db.collection('events').doc(eventId);
  const attendeeRef = eventRef.collection('attendees').doc(userId);
  const result = await db.runTransaction(async (t) => {
    const [eventSnap, attendeeSnap] = await Promise.all([t.get(eventRef), t.get(attendeeRef)]);
    const event = eventSnap.data() || {};
    if (attendeeSnap.data()?.status !== 'Applied') throw userError('failed-precondition', 'applicationGone');
    t.update(eventRef, { appliedCount: FieldValue.increment(-1) });
    if (!accept) {
      t.delete(attendeeRef);
      return 'declined';
    }
    const spots = attendeeSnap.data()?.spots === 2 ? 2 : 1;
    const capacity = event.capacity || 0;
    if (capacity > 0 && (event.registeredCount || 0) + spots > capacity) {
      t.update(eventRef, { waitlistCount: FieldValue.increment(1) });
      t.update(attendeeRef, { status: 'Waitlisted', spots: 1, guest: null, acceptedAt: FieldValue.serverTimestamp() });
      return 'waitlisted';
    }
    t.update(eventRef, { registeredCount: FieldValue.increment(spots) });
    t.update(attendeeRef, {
      status: 'Registered', ticketId: crypto.randomUUID(), ticketIssuedAt: FieldValue.serverTimestamp(), acceptedAt: FieldValue.serverTimestamp(),
    });
    return 'registered';
  });
  const event = (await eventRef.get()).data() || {};
  await db.collection('notifications').add(notificationDoc({
    receiverId: userId, senderId: event.projectId || 'system',
    type: accept ? 'EventApplicationAccepted' : 'EventApplicationDeclined',
    ...noteText(accept ? 'eventApplicationAccepted' : 'eventApplicationDeclined', { title: String(event.title || '') }),
    linkUrl: `/events/${eventId}`,
  }));
  return { result };
}));

// Fees are paid to the organizers in person (no online payments); they tick who has paid. Organizers
// can also check someone in by hand when their phone is dead.
export const markAttendee = fn.https.onCall(reported('markAttendee', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'checkIn');
  const eventId = requireDocId(data?.eventId, 'eventId', 128);
  const userId = requireDocId(data?.userId, 'userId', 128);
  const action = requireString(data?.action, 'action', 20);
  if (!['paid', 'unpaid', 'checkIn'].includes(action)) throw new functions.https.HttpsError('invalid-argument', 'Invalid action.');
  await requireEventOrganizer(eventId, uid, context);
  const eventRef = db.collection('events').doc(eventId);
  const attendeeRef = eventRef.collection('attendees').doc(userId);
  return await db.runTransaction(async (t) => {
    const a = (await t.get(attendeeRef)).data();
    if (!a) throw userError('not-found', 'notRegistered');
    if (action !== 'checkIn') {
      t.update(attendeeRef, { paid: action === 'paid', paidMarkedBy: uid, paidMarkedAt: FieldValue.serverTimestamp() });
      return { result: action };
    }
    if (a.status === 'CheckedIn') return { result: 'duplicate' };
    if (a.status !== 'Registered') throw userError('failed-precondition', 'doorNotRegistered');
    // Same window as scanning (2 hours before the start until the end): check-ins decide club
    // standing, so they can't be added afterwards.
    const ev = (await t.get(eventRef)).data() || {};
    const startMs = millis(ev.startDateTime) ?? 0;
    const endMs = millis(ev.endDateTime) ?? startMs;
    if (ev.status === 'Cancelled' || Date.now() < startMs - 2 * HOUR || Date.now() > endMs) throw userError('failed-precondition', 'checkInWindow');
    t.update(attendeeRef, { status: 'CheckedIn', checkedInAt: FieldValue.serverTimestamp(), checkedInBy: uid, checkedInManually: true });
    // Counted apart so Admin → Clubs can spot clubs that check people in by hand a lot.
    t.update(eventRef, { checkedInCount: FieldValue.increment(1), manualCheckInCount: FieldValue.increment(1) });
    return { result: 'checkedIn' };
  });
}));

// Door QR: the organizer's screen shows a code that changes every 15 seconds (HMAC of the window
// number with the event's door secret); students scan it with their phone to check themselves in.
const DOOR_WINDOW_MS = 15_000;
const doorCode = (secret: string, eventId: string, w: number) =>
  crypto.createHmac('sha256', secret).update(`${eventId}:${w}`).digest('base64url').slice(0, 12);

export const getDoorSecret = fn.https.onCall(reported('getDoorSecret', async (data, context) => {
  const uid = await requireActiveCaller(context);
  const eventId = requireDocId(data?.eventId, 'eventId', 128);
  const event = await requireEventOrganizer(eventId, uid, context);
  if (!event.doorCheckIn?.enabled) throw userError('failed-precondition', 'doorOff');
  const ref = db.doc(`events/${eventId}/private/door`);
  const secret = await db.runTransaction(async (t) => {
    const existing = (await t.get(ref)).data()?.secret;
    if (existing) return existing as string;
    const fresh = crypto.randomBytes(24).toString('base64url');
    t.set(ref, { secret: fresh, createdAt: FieldValue.serverTimestamp() });
    return fresh;
  });
  return { secret, windowMs: DOOR_WINDOW_MS };
}));

export const doorCheckIn = fn.https.onCall(reported('doorCheckIn', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'doorCheckIn');
  const eventId = requireDocId(data?.eventId, 'eventId', 128);
  const code = requireString(data?.code, 'code', 20);
  const w = Number(data?.w);
  const eventRef = db.collection('events').doc(eventId);
  const event = (await eventRef.get()).data();
  if (!event) throw userError('not-found', 'eventMissing');
  if (event.approvalStatus !== 'Approved' || event.status === 'Cancelled') throw userError('failed-precondition', 'checkInNotOpen');
  if (!event.doorCheckIn?.enabled) throw userError('failed-precondition', 'doorOff');
  const now = Date.now();
  const startMs = millis(event.startDateTime) ?? 0;
  const endMs = millis(event.endDateTime) ?? startMs;
  if (now < startMs - 2 * HOUR || now > endMs) throw userError('failed-precondition', 'checkInWindow');
  // The code shown up to ~45 seconds ago still works (slow scans, clocks a little off).
  const current = Math.floor(now / DOOR_WINDOW_MS);
  const secret = (await db.doc(`events/${eventId}/private/door`).get()).data()?.secret;
  if (!secret || !Number.isInteger(w) || w < current - 3 || w > current + 1 || doorCode(secret, eventId, w) !== code) {
    throw userError('failed-precondition', 'doorCodeExpired');
  }
  const attendeeRef = eventRef.collection('attendees').doc(uid);
  const result = await db.runTransaction(async (t) => {
    const a = (await t.get(attendeeRef)).data();
    if (a?.status === 'CheckedIn') return 'duplicate';
    if (a?.status === 'Registered') {
      t.update(attendeeRef, { status: 'CheckedIn', checkedInAt: FieldValue.serverTimestamp(), checkedInBy: 'door' });
      t.update(eventRef, { checkedInCount: FieldValue.increment(1) });
      return 'checkedIn';
    }
    // Not registered: only when the organizers let fans (anyone who comes) check in.
    if (!event.doorCheckIn?.fans) throw userError('failed-precondition', 'doorNotRegistered');
    t.set(attendeeRef, {
      userId: uid, status: 'CheckedIn', fan: true, spots: 1, guest: null,
      joinedAt: a?.joinedAt || FieldValue.serverTimestamp(), checkedInAt: FieldValue.serverTimestamp(), checkedInBy: 'door',
    });
    t.update(eventRef, {
      checkedInCount: FieldValue.increment(1),
      ...(a?.status === 'Waitlisted' ? { waitlistCount: FieldValue.increment(-1) } : {}),
      ...(a?.status === 'Applied' ? { appliedCount: FieldValue.increment(-1) } : {}),
    });
    return 'checkedIn';
  });
  return { result, title: String(event.title || '') };
}));

// ---- attendeePreview: public "Who's Coming" stack, so the private attendee list is never read by others ----
export const onAttendeeWrite = fn.firestore
  .document('events/{eventId}/attendees/{userId}')
  .onWrite(reported('onAttendeeWrite', async (change, context) => {
    // Most writes can't change the faces, so they stop here without reading anything else: a
    // check-in (Registered to CheckedIn, both shown), a waitlist or application change, answers.
    const going = (d: FirebaseFirestore.DocumentSnapshot) => d.exists && ['Registered', 'CheckedIn'].includes(d.data()?.status);
    const was = going(change.before);
    const is = going(change.after);
    if (was === is) return null;

    const eventRef = db.collection('events').doc(context.params.eventId);
    const event = (await eventRef.get()).data();
    if (!event) return null;
    const current: Array<{ userId: string; avatarUrl: string }> = Array.isArray(event.attendeePreview) ? event.attendeePreview : [];
    // Five faces already shown: one more person going changes nothing. Someone who stops going
    // matters only if they're one of the faces.
    if (is && current.length >= 5) return null;
    if (!is && !current.some((p) => p.userId === context.params.userId)) return null;

    // Up to 5 faces, only of people who show the events they go to to everyone (privacy.showGoing).
    const attendeesSnap = await eventRef.collection('attendees')
      .where('status', 'in', ['Registered', 'CheckedIn'])
      .limit(40)
      .get();

    const userIds = attendeesSnap.docs.map((d) => d.id);
    const [profiles, accounts] = userIds.length
      ? await Promise.all([
        db.getAll(...userIds.map((id) => db.collection('users').doc(id))),
        db.getAll(...userIds.map((id) => accountRef(id))),
      ])
      : [[], []];
    const attendeePreview = profiles
      .filter((p, i) => p.exists && !p.data()?.isSuspended && !p.data()?.isDeleted && privacyOf(accounts[i].data()).showGoing === 'everyone')
      .slice(0, 5)
      .map((p) => ({ userId: p.id, avatarUrl: p.data()?.avatarUrl || '' }));

    // Unchanged (the newcomer keeps their events private): no write, so open event pages aren't
    // sent an update for nothing.
    if (JSON.stringify(attendeePreview) === JSON.stringify(current)) return null;
    await eventRef.update({ attendeePreview });
    return null;
  }));
