// Events: submission, edits and cancellation, status updates, reminders, the warm-up around
// events, albums and the activity record, and the organizers' report after an event.
import * as functions from 'firebase-functions/v1';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import * as crypto from 'crypto';
import {
  accountRef, commitInChunks, DAY, db, enforceRateLimit, fn, fnWith, FUNCTIONS_REGION, HOUR, isDocId, isLiveSuperAdmin, millis, noteText,
  NoteText, notificationDoc, notifyClubAudience, notifyMany, prefAllows, projectLeaderIds, reported,
  requireActiveCaller, requireDocId, requireLeader, requireString, requireStringArray, requireVerifiedEmail,
  userError, writeAudit,
} from './core';
import { INTERACTIVE_AI, requireMedia, requireUploadUrl, screenMedia, screenText } from './moderation';
import { BotLanguage, botText } from './telegram';
import { parseBranch, STUDENT_GRADES } from './people';
import { parseTeamSettings, TeamSettings } from './event-registration';

// Event Lifecycle: status is stored for queries, but callables and the UI always derive the phase
// from the timestamps, because this job can lag. Cancelled is permanent and never touched here.
// ---- Keeping the door fast: warm the event functions only around events ----
// A function that hasn't run for a while takes ~10 s to start, which is the first student's wait at
// the door. Every 5 minutes, from 2 hours before an event starts until it ends, this pings the
// functions used there so a copy stays awake. Outside those windows it does nothing, so it costs
// next to nothing (the pings are refused requests; no always-on instances, see project notes).
//
// The SU bot and its Mini App are pinged all the time: people write to the bot at any hour, and a
// sleeping bot looks broken. That's about 17,000 short calls a month, well inside the free allowance.
const WARM_ALWAYS = ['telegramWebhook', 'suApi'];
const WARM_FUNCTIONS = ['joinEvent', 'checkInTicket', 'doorCheckIn', 'getEventAttendees', 'markAttendee'];

export const warmEventFunctions = fn.pubsub.schedule('every 5 minutes').onRun(reported('warmEventFunctions', async () => {
  const project = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT;
  if (!project || process.env.FUNCTIONS_EMULATOR === 'true') return null;
  const ping = (names: string[]) => Promise.all(names.map((name) => fetch(`https://${FUNCTIONS_REGION}-${project}.cloudfunctions.net/${name}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(20_000),
  }).catch(() => null)));
  await ping(WARM_ALWAYS);

  const now = Date.now();
  const soon = await db.collection('events').where('approvalStatus', '==', 'Approved')
    .where('startDateTime', '>=', Timestamp.fromMillis(now - DAY))
    .where('startDateTime', '<=', Timestamp.fromMillis(now + 2 * HOUR)).limit(50).get();
  const live = soon.docs.some((d) => d.data().status !== 'Cancelled' && (millis(d.data().endDateTime) ?? 0) >= now);
  if (live) await ping(WARM_FUNCTIONS);
  return null;
}));

export const updateEventStatuses = fn.pubsub.schedule('every 15 minutes').onRun(reported('updateEventStatuses', async () => {
  const now = Timestamp.now();
  const [started, ended] = await Promise.all([
    db.collection('events').where('status', '==', 'Upcoming').where('startDateTime', '<=', now).get(),
    db.collection('events').where('status', 'in', ['Upcoming', 'Active']).where('endDateTime', '<', now).get(),
  ]);
  const endedIds = new Set(ended.docs.map((d) => d.id));
  const ops: Array<(b: FirebaseFirestore.WriteBatch) => void> = [
    // A held event's report becomes due (Event Reports): the Leaders see a reminder until they write it.
    ...ended.docs.map((d) => (b: FirebaseFirestore.WriteBatch) => b.update(d.ref, {
      status: 'Completed',
      ...(d.data().approvalStatus === 'Approved' && !d.data().reportStatus ? { reportStatus: 'Due' } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    })),
    ...started.docs.filter((d) => !endedIds.has(d.id))
      .map((d) => (b: FirebaseFirestore.WriteBatch) => b.update(d.ref, { status: 'Active', updatedAt: FieldValue.serverTimestamp() })),
  ];
  await commitInChunks(ops);
  console.log(`Event statuses: ${ops.length - endedIds.size} active, ${endedIds.size} completed.`);

  // Ask the people who were checked in how it went (off together with event reminders), and the
  // Leaders for a report.
  for (const d of ended.docs) {
    const event = d.data();
    if (event.approvalStatus !== 'Approved') continue;
    if (event.projectId && !event.reportStatus) {
      await notifyMany(await projectLeaderIds(event.projectId), {
        senderId: event.projectId,
        type: 'EventReportDue',
        ...noteText('reportDue', { title: event.title }),
        linkUrl: `/events/${d.id}/report`,
      });
    }
    const came = await d.ref.collection('attendees').where('status', '==', 'CheckedIn').select().get();
    if (came.empty) continue;
    const uids = came.docs.map((a) => a.id);
    const accounts = await db.getAll(...uids.map((u) => accountRef(u)));
    await notifyMany(uids.filter((_, i) => prefAllows(accounts[i], 'eventReminders')), {
      senderId: event.projectId || 'system',
      type: 'RateEvent',
      ...noteText('rateEvent', { title: event.title }),
      linkUrl: `/events/${d.id}#rate`,
    });
  }
  return null;
}));

// ---- Activity record and event albums ----
// - getActivityRecord: a student's own record for university applications, built only from what
//   SUper verified: events they were checked in at (with hours), events of projects they lead that
//   were held, and the projects they belong to. Only the student can ask for their own.
// - Event albums (events/{id}/photos): after an event starts, people who were checked in and the
//   host's Leaders add photos (up to EVENT_PHOTOS_MAX each), screened like report photos (blocked
//   and borderline images refused; refused when the classifier is down). The uploader, the host's
//   Leaders and admins can remove one. No tagging: photos of students are never linked to names.
const EVENT_PHOTOS_MAX = 10;
const RECORD_HOURS_CAP = 12; // a multi-day event counts at most this many hours

const roundHalf = (n: number) => Math.round(n * 2) / 2;

export const getActivityRecord = fn.https.onCall(reported('getActivityRecord', async (_data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'activityRecord');
  const now = Date.now();
  const [profileSnap, attendance, memberships] = await Promise.all([
    db.collection('users').doc(uid).get(),
    db.collectionGroup('attendees').where('userId', '==', uid).get(),
    db.collectionGroup('members').where('userId', '==', uid).get(),
  ]);
  const profile = profileSnap.data() || {};

  // Events attended: checked in at the door, held (not cancelled).
  const checkedIn = attendance.docs.filter((a) => a.data().status === 'CheckedIn' && a.ref.parent.parent);
  const eventSnaps = checkedIn.length ? await db.getAll(...checkedIn.map((a) => a.ref.parent.parent!)) : [];
  const attended = eventSnaps.map((e, i) => ({ e: e.data(), id: e.id, a: checkedIn[i].data() }))
    .filter(({ e }) => e && e.approvalStatus === 'Approved' && e.status !== 'Cancelled')
    .map(({ e, id, a }) => {
      const startMs = millis(e!.startDateTime) ?? 0;
      const endMs = millis(e!.endDateTime) ?? startMs;
      return {
        eventId: id, title: String(e!.title || ''), host: String(e!.organizerName || ''), startMs,
        hours: roundHalf(Math.min(RECORD_HOURS_CAP, Math.max(0, (endMs - startMs) / HOUR))),
        teamId: a.teamId || null,
      };
    })
    .sort((x, y) => y.startMs - x.startMs);

  // Projects: approved ones they belong to, with their role.
  const projectSnaps = memberships.docs.length
    ? await db.getAll(...memberships.docs.map((m) => db.collection('projects').doc(String(m.data().projectId))))
    : [];
  const projects = projectSnaps.map((p, i) => ({ p: p.data(), id: p.id, m: memberships.docs[i].data() }))
    .filter(({ p }) => p && (p.approvalStatus === 'Approved' || p.isArchived === true))
    .map(({ p, id, m }) => ({
      projectId: id, name: String(p!.name || ''), role: m.role === 'Leader' ? 'Leader' : 'Member',
      roleTitle: String(m.roleTitle || ''), sinceMs: millis(m.joinedAt),
    }));

  // Events organized: held events of the projects they lead now.
  const led = projects.filter((p) => p.role === 'Leader');
  const ledEvents = await Promise.all(led.map((p) => db.collection('events')
    .where('projectId', '==', p.projectId).where('approvalStatus', '==', 'Approved')
    .orderBy('startDateTime', 'desc').limit(50).get()));
  const organized = ledEvents.flatMap((snap, i) => snap.docs
    .filter((d) => d.data().status !== 'Cancelled' && (millis(d.data().endDateTime) ?? Infinity) < now)
    .map((d) => ({
      eventId: d.id, title: String(d.data().title || ''), project: led[i].name,
      startMs: millis(d.data().startDateTime) ?? 0, checkedIn: Number(d.data().checkedInCount || 0),
    })))
    .sort((x, y) => y.startMs - x.startMs);

  return {
    name: String(profile.fullName || profile.username || ''),
    username: String(profile.username || ''),
    generatedAt: now,
    totals: {
      eventsAttended: attended.length,
      hours: roundHalf(attended.reduce((sum, e) => sum + e.hours, 0)),
      eventsOrganized: organized.length,
      peopleReached: organized.reduce((sum, e) => sum + e.checkedIn, 0),
      projects: projects.length,
    },
    attended, organized, projects,
  };
}));

async function isHostLeader(projectId: string, uid: string) {
  if (!projectId) return false;
  const m = (await db.doc(`projects/${projectId}/members/${uid}`).get()).data();
  return m?.role === 'Leader';
}

export const addEventPhoto = fnWith({ memory: '512MB' }).https.onCall(reported('addEventPhoto', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await requireVerifiedEmail(context);
  await enforceRateLimit(uid, 'eventPhotos');
  const eventId = requireDocId(data?.eventId, 'eventId');
  const url = requireUploadUrl(data?.url, 'url');
  if (!url) throw new functions.https.HttpsError('invalid-argument', 'Invalid url.');
  const eventRef = db.collection('events').doc(eventId);
  const [eventSnap, attendeeSnap, mine] = await Promise.all([
    eventRef.get(),
    eventRef.collection('attendees').doc(uid).get(),
    eventRef.collection('photos').where('uid', '==', uid).count().get(),
  ]);
  const event = eventSnap.data();
  if (!event || event.approvalStatus !== 'Approved' || event.status === 'Cancelled') throw userError('not-found', 'eventMissing');
  if ((millis(event.startDateTime) ?? Infinity) > Date.now()) throw userError('failed-precondition', 'photosAfterStart');
  if (attendeeSnap.data()?.status !== 'CheckedIn' && !(await isHostLeader(event.projectId, uid))) {
    throw userError('permission-denied', 'photosCheckedInOnly');
  }
  if (mine.data().count >= EVENT_PHOTOS_MAX) throw userError('resource-exhausted', 'photosLimit', { n: EVENT_PHOTOS_MAX });
  await screenMedia([url], 'instant', uid);
  const profile = (await db.collection('users').doc(uid).get()).data() || {};
  const ref = eventRef.collection('photos').doc();
  await ref.set({
    url, uid, authorName: String(profile.fullName || profile.username || ''), createdAt: FieldValue.serverTimestamp(),
  });
  return { photoId: ref.id };
}));

export const deleteEventPhoto = fn.https.onCall(reported('deleteEventPhoto', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'eventPhotos');
  const eventId = requireDocId(data?.eventId, 'eventId');
  const photoId = requireDocId(data?.photoId, 'photoId');
  const ref = db.doc(`events/${eventId}/photos/${photoId}`);
  const [photoSnap, eventSnap] = await Promise.all([ref.get(), db.collection('events').doc(eventId).get()]);
  const photo = photoSnap.data();
  if (!photo) throw userError('not-found', 'photoMissing');
  const allowed = photo.uid === uid || await isLiveSuperAdmin(context)
    || await isHostLeader(String(eventSnap.data()?.projectId || ''), uid);
  if (!allowed) throw userError('permission-denied', 'photoNotYours');
  await ref.delete();
  if (photo.uid !== uid) await writeAudit(uid, 'deleteEventPhoto', 'event', eventId, { photoId });
  return { deleted: true };
}));

// The SUper bot's /events: approved events in the next 7 days (at most 8), in the chat's language
// and Tashkent time, with a button to all events.
export async function upcomingEventsText(language: BotLanguage): Promise<string> {
  const now = Date.now();
  const snap = await db.collection('events').where('approvalStatus', '==', 'Approved')
    .where('startDateTime', '>=', Timestamp.fromMillis(now)).orderBy('startDateTime', 'asc').limit(20).get();
  const soon = snap.docs.map((d) => d.data())
    .filter((e) => e.status !== 'Cancelled' && (millis(e.startDateTime) ?? Infinity) < now + 7 * DAY)
    .slice(0, 8);
  if (soon.length === 0) return botText(language, 'eventsNone');
  const locale = ({ en: 'en-GB', uz: 'uz-UZ', ru: 'ru-RU' } as Record<string, string>)[language] || 'en-GB';
  const when = (ms: number) => new Date(ms).toLocaleString(locale, {
    timeZone: 'Asia/Tashkent', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  });
  return [botText(language, 'eventsHeader'), '', ...soon.map((e) => `• ${when(millis(e.startDateTime) ?? now)} · ${e.title}${e.organizerName ? ` (${e.organizerName})` : ''}`)].join('\n');
}

// ---- Event reports: the organizers' recap after an event ----
// Optional and never locked: a Leader of the host project can write or edit it any time after the
// event ends. It shows on the event page, and its photos go to Community as one post from the project
// (kept in step on every save; removed if all photos are removed). reportStatus 'Due' (set when the
// event completes) drives the reminder that stays until a report exists.
export const saveEventReport = fnWith({ memory: '512MB' }).https.onCall(reported('saveEventReport', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await requireVerifiedEmail(context);
  await enforceRateLimit(uid, 'projectEdits');
  const eventId = requireDocId(data?.eventId, 'eventId', 128);
  const text = requireString(data?.text, 'text', 5000);
  const media = requireMedia(data?.media, 8);

  const eventRef = db.collection('events').doc(eventId);
  const event = (await eventRef.get()).data();
  if (!event) throw userError('not-found', 'eventNotFound');
  await requireLeader(event.projectId, uid);
  if (event.approvalStatus !== 'Approved' || event.status === 'Cancelled') {
    throw userError('failed-precondition', 'reportTookPlace');
  }
  if ((millis(event.endDateTime) ?? 0) > Date.now()) {
    throw userError('failed-precondition', 'reportAfterEnd');
  }
  // Photos added since the last save are checked (they show on the event page at once).
  const savedPhotos = new Set(((event.report?.media || []) as Array<{ url?: string }>).map((m) => m.url));
  const [textScreening] = await Promise.all([
    screenText([text]),
    screenMedia(media.map((m) => m.url).filter((url) => !savedPhotos.has(url)), 'instant', uid),
  ]);
  // The recap is public on the event page and in Community the moment it's saved, with no review
  // queue, so unchecked text (classifier outage) waits: the Leader is asked to try again.
  if (textScreening.unchecked) throw userError('unavailable', 'textCheckUnavailable');

  // The Community post (a Moment), from the host project.
  const project = (await db.collection('projects').doc(event.projectId).get()).data() || {};
  const caption = `${event.title}: event recap

${text}`.slice(0, 2000);
  let postId: string | null = event.report?.postId || null;
  const postRef = postId ? db.collection('posts').doc(postId) : null;
  const existing = postRef ? (await postRef.get()).data() : undefined;
  if (media.length > 0) {
    if (postRef && existing && !existing.isDeleted) {
      await postRef.update({ content: caption, media, editedAt: FieldValue.serverTimestamp() });
    } else if (project.approvalStatus === 'Approved') {
      const newRef = db.collection('posts').doc();
      await newRef.set({
        postType: 'Moment',
        authorId: uid,
        authorType: 'Project',
        authorName: project.name || event.organizerName || 'Project',
        authorAvatar: project.logoUrl || null,
        authorLeaderOf: null,
        linkedProjectId: event.projectId,
        linkedEventId: eventId,
        title: '',
        content: caption,
        tags: [],
        media,
        upvotes: 0, downvotes: 0, flagCount: 0, commentCount: 0, trendingScore: 0,
        isDeleted: false,
        isQuarantined: false, // the text passed screening above
        quarantineReason: null,
        moderationScores: null,
        collabStatus: null, applicantCount: null, expiresAt: null,
        createdAt: FieldValue.serverTimestamp(),
      });
      postId = newRef.id;
    }
  } else if (postRef && existing && !existing.isDeleted) {
    // No photos any more: the Community post goes; the report stays on the event page.
    await postRef.update({ isDeleted: true, deletedBy: uid, deletedAt: FieldValue.serverTimestamp() });
    postId = null;
  }

  await eventRef.update({
    report: {
      text,
      media,
      postId,
      updatedBy: uid,
      updatedAt: FieldValue.serverTimestamp(),
      createdAt: event.report?.createdAt || FieldValue.serverTimestamp(),
    },
    reportStatus: 'Done',
  });
  return { success: true, postId };
}));

// Plain text of stored rich-text HTML (used to compare descriptions in editEvent).
function searchText(html: unknown, max: number) {
  return String(html || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

// Edit Event & Re-approval: start/end time and the physical address are instant edits, and every
// Registered or Waitlisted attendee gets an EventUpdate. (Reviewed fields go through pendingEdit, so
// they only reach the live doc once approved; the event never drops back to Pending.)
export const onEventUpdate = fn.firestore
  .document('events/{eventId}')
  .onUpdate(reported('onEventUpdate', async (change, context) => {
    const before = change.before.data();
    const after = change.after.data();
    if (after.approvalStatus !== 'Approved' || after.status === 'Cancelled') return null;

    const ms = (t: FirebaseFirestore.Timestamp | undefined) => t?.toMillis?.() ?? null;
    const timeChanged = ms(before.startDateTime) !== ms(after.startDateTime) || ms(before.endDateTime) !== ms(after.endDateTime);
    const placeChanged = before.location !== after.location || before.locationType !== after.locationType
      || (before.city ?? null) !== (after.city ?? null) || (before.country ?? null) !== (after.country ?? null);
    if (!timeChanged && !placeChanged) return null;

    // An in-person event saved with its address "to be announced" now has one.
    const announced = !before.location && !!after.location && after.locationType !== 'Virtual' && before.locationType === after.locationType;
    const what = timeChanged && placeChanged ? 'eventTimePlaceChanged' : timeChanged ? 'eventTimeChanged'
      : announced ? 'eventPlaceAnnounced' : 'eventPlaceChanged';
    const attendees = await change.after.ref.collection('attendees')
      .where('status', 'in', ['Registered', 'Waitlisted']).get();
    await notifyMany(attendees.docs.map((a) => a.id), {
      senderId: after.projectId,
      type: 'EventUpdate',
      ...noteText(what, { title: after.title }),
      linkUrl: `/events/${context.params.eventId}`,
    });
    return null;
  }));


// --- EVENT REMINDERS ---
// Flow: Event Reminders. 24h and 1h reminders to Registered attendees only (waitlisted students have
// no ticket yet), skipping anyone whose notificationPrefs.eventReminders is false. The sent timestamp
// is checked, not the exact window, so a missed run still sends the reminder on the next one.
async function sendReminder(eventRef: FirebaseFirestore.DocumentReference, event: FirebaseFirestore.DocumentData, message: NoteText) {
  let last: FirebaseFirestore.QueryDocumentSnapshot | null = null;
  for (;;) {
    let page = eventRef.collection('attendees').where('status', '==', 'Registered').orderBy('__name__').limit(400);
    if (last) page = page.startAfter(last);
    const attendees = await page.get();
    if (attendees.empty) break;
    last = attendees.docs[attendees.docs.length - 1];
    const accounts = await db.getAll(...attendees.docs.map((a) => db.doc(`users/${a.id}/private/account`)));
    const receivers = attendees.docs.map((a) => a.id)
      .filter((_, i) => accounts[i].data()?.notificationPrefs?.eventReminders !== false);
    await notifyMany(receivers, { senderId: event.projectId || 'system', type: 'EventReminder', ...message, linkUrl: `/events/${eventRef.id}` });
    if (attendees.size < 400) break;
  }
}

export const sendEventReminders = fnWith({ timeoutSeconds: 300 })
  .pubsub.schedule('every 15 minutes').onRun(reported('sendEventReminders', async () => {
    const now = Date.now();
    const soon = await db.collection('events')
      .where('approvalStatus', '==', 'Approved')
      .where('status', '==', 'Upcoming')
      .where('startDateTime', '>', Timestamp.fromMillis(now))
      .where('startDateTime', '<=', Timestamp.fromMillis(now + DAY))
      .get();

    for (const eventDoc of soon.docs) {
      const event = eventDoc.data();
      const msLeft = event.startDateTime.toMillis() - now;
      try {
        if (msLeft <= HOUR && !event.reminder1hSentAt) {
          await sendReminder(eventDoc.ref, event, noteText('reminderHour', { title: event.title }));
          // An event that is already this close never also gets the 24h reminder.
          await eventDoc.ref.update({ reminder1hSentAt: Timestamp.now(), reminder24hSentAt: event.reminder24hSentAt || Timestamp.now() });
        } else if (msLeft > HOUR && !event.reminder24hSentAt) {
          const hours = Math.round(msLeft / HOUR);
          await sendReminder(eventDoc.ref, event, hours >= 20 ? noteText('reminderTomorrow', { title: event.title }) : noteText('reminderHours', { title: event.title, hours }));
          await eventDoc.ref.update({ reminder24hSentAt: Timestamp.now() });
        }
      } catch (e) {
        console.error(`Reminder for event ${eventDoc.id} failed; it will be retried`, e);
      }
    }
    return null;
  }));

// ---- Events: submission, edits and cancellation ----
interface EventInput {
  title: string; category: string; format: string | null; description: string; coverImageUrl: string | null;
  locationType: string; location: string; country: string | null; city: string | null;
  tags: string[]; startMs: number; endMs: number; capacity: number | null;
  allowGuests: boolean; registrationClosesMs: number | null; team: TeamSettings | null;
  branch: string | null;
  // Create wizard (details, registration, check-in):
  perks: string[]; faq: { q: string; a: string }[]; languages: string[]; audience: string[];
  registrationType: RegistrationType; questions: string[]; price: { amount: number; note: string } | null;
  membersOnly: boolean; coHostIds: string[]; doorCheckIn: { enabled: boolean; fans: boolean };
}

// rsvp: register, get a ticket. apply: organizers accept each request first (then a ticket).
// dropin: no registration, everyone checks in at the door QR. Team events are rsvp with team settings.
type RegistrationType = 'rsvp' | 'apply' | 'dropin';
const REGISTRATION_TYPES: RegistrationType[] = ['rsvp', 'apply', 'dropin'];
const EVENT_LANGUAGES = ['uz', 'ru', 'en'];
// The kind of event, picked first in the create wizard (src/lib/event-formats.ts). Optional.
const EVENT_FORMATS = ['meetup', 'workshop', 'talk', 'competition', 'social', 'trip', 'other'];
const CO_HOSTS_MAX = 2;

function parseEventExtras(data: Record<string, unknown>, hasTeam: boolean) {
  const faqRaw = data?.faq ?? [];
  if (!Array.isArray(faqRaw) || faqRaw.length > 6) throw new functions.https.HttpsError('invalid-argument', 'Invalid faq.');
  const faq = faqRaw.map((x) => ({
    q: requireString((x as { q?: unknown })?.q, 'faq', 150, false).trim(),
    a: requireString((x as { a?: unknown })?.a, 'faq', 500, false).trim(),
  })).filter((x) => x.q && x.a);
  const pick = (v: unknown, allowed: string[], field: string) => {
    const list = requireStringArray(v, field, allowed.length, 20);
    if (!list.every((x) => allowed.includes(x))) throw new functions.https.HttpsError('invalid-argument', `Invalid ${field}.`);
    return [...new Set(list)];
  };
  const type = (data?.registrationType ?? 'rsvp') as RegistrationType;
  if (!REGISTRATION_TYPES.includes(type) || (hasTeam && type !== 'rsvp')) {
    throw new functions.https.HttpsError('invalid-argument', 'Invalid registrationType.');
  }
  let price: { amount: number; note: string } | null = null;
  const p = data?.price as { amount?: unknown; note?: unknown } | null | undefined;
  if (p && p.amount !== undefined && p.amount !== null && p.amount !== '' && Number(p.amount) !== 0) {
    const amount = Number(p.amount);
    if (!Number.isInteger(amount) || amount < 0 || amount > 100_000_000) throw userError('invalid-argument', 'priceInvalid');
    price = { amount, note: requireString(p.note, 'price', 150, false).trim() };
  }
  const coHostIds = [...new Set(requireStringArray(data?.coHostIds, 'coHostIds', CO_HOSTS_MAX, 128))];
  if (!coHostIds.every(isDocId)) throw new functions.https.HttpsError('invalid-argument', 'Invalid coHostIds.');
  const door = data?.doorCheckIn as { enabled?: unknown; fans?: unknown } | undefined;
  return {
    perks: requireStringArray(data?.perks, 'perks', 5, 80),
    faq,
    languages: pick(data?.languages, EVENT_LANGUAGES, 'languages'),
    audience: pick(data?.audience, STUDENT_GRADES, 'audience'),
    registrationType: type,
    // Drop-in events have no registration, so nothing to ask.
    questions: type === 'dropin' ? [] : requireStringArray(data?.questions, 'questions', 3, 150),
    price,
    membersOnly: type !== 'dropin' && data?.membersOnly === true,
    coHostIds,
    // Drop-in events are checked in at the door, by anyone who comes.
    doorCheckIn: type === 'dropin' ? { enabled: true, fans: true } : { enabled: door?.enabled === true, fans: door?.enabled === true && door?.fans === true },
  };
}

// A country (ISO 3166 alpha-2, e.g. "UZ") and city: where an in-person event happens, and where a
// student lives. Both optional, so older clients still save. City is tidied ("  new   york " ->
// "New York") so the same city typed twice matches.
function parseEventPlace(data: Record<string, unknown>, locationType: string) {
  if (locationType === 'Virtual') return { country: null, city: null };
  return parsePlace(data);
}

// An online event's link becomes a button on the event page, so it must be a web address: http(s)
// only, never javascript:, data: or another app's scheme. "zoom.us/j/1" gets https:// in front.
export function meetingLink(value: string): string {
  const v = value.trim();
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v.replace(/^\/+/, '')}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw userError('invalid-argument', 'meetingLinkInvalid');
  }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname.includes('.') || /\s/.test(v)) {
    throw userError('invalid-argument', 'meetingLinkInvalid');
  }
  return url.toString();
}

export function parsePlace(data: Record<string, unknown>) {
  const country = requireString(data?.country, 'country', 2, false).toUpperCase();
  if (country && !/^[A-Z]{2}$/.test(country)) throw userError('invalid-argument', 'invalidCountry');
  const city = requireString(data?.city, 'city', 80, false).trim().replace(/\s+/g, ' ')
    .replace(/(^|[\s-])(\p{Ll})/gu, (_, sep, ch) => sep + ch.toUpperCase());
  if (city && !country) throw userError('invalid-argument', 'pickCountry');
  return { country: country || null, city: city || null };
}

function parseFormat(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || !EVENT_FORMATS.includes(v)) throw new functions.https.HttpsError('invalid-argument', 'Invalid format.');
  return v;
}

// Shared by submitEvent and editEvent. The event must start in the future and end after it starts.
async function parseEventInput(data: Record<string, unknown>): Promise<EventInput> {
  const locationType = requireString(data?.locationType, 'locationType', 20);
  if (!['Physical', 'Virtual'].includes(locationType)) {
    throw new functions.https.HttpsError('invalid-argument', 'Invalid locationType.');
  }
  const startMs = Number(data?.startDateTime);
  const endMs = Number(data?.endDateTime);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs || startMs <= Date.now()) {
    throw userError('invalid-argument', 'eventTimes');
  }
  let capacity: number | null = null;
  if (data?.capacity !== null && data?.capacity !== undefined && data?.capacity !== '') {
    capacity = Number(data.capacity);
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 100000) {
      throw userError('invalid-argument', 'capacityInvalid');
    }
  }
  const team = parseTeamSettings(data?.team);
  const registrationClosesMs = data?.registrationClosesAt === null || data?.registrationClosesAt === undefined || data?.registrationClosesAt === ''
    ? null : Number(data.registrationClosesAt);
  if (registrationClosesMs !== null && (!Number.isFinite(registrationClosesMs) || registrationClosesMs > startMs)) {
    throw userError('invalid-argument', 'registrationClosesInvalid');
  }
  return {
    // The branch it happens at (in person only); "My branch" filters and branch pages use it.
    branch: locationType === 'Physical' ? await parseBranch(data?.branch) : null,
    // Team events count teams, not seats, and have no +1s.
    allowGuests: !team && data?.allowGuests === true,
    registrationClosesMs,
    team,
    title: requireString(data?.title, 'title', 150),
    category: requireString(data?.category, 'category', 100, false),
    format: parseFormat(data?.format),
    description: requireString(data?.description, 'description', 20000),
    coverImageUrl: requireUploadUrl(data?.coverImageUrl, 'coverImageUrl') || null,
    locationType,
    // An in-person event may leave its address or room "to be announced" (empty); an online one needs its link.
    location: locationType === 'Virtual'
      ? meetingLink(requireString(data?.location, 'location', 500))
      : requireString(data?.location, 'location', 500, false),
    ...parseEventPlace(data, locationType),
    tags: requireStringArray(data?.tags, 'tags', 10, 50),
    startMs,
    endMs,
    capacity: team ? null : capacity,
    ...parseEventExtras(data, !!team),
  };
}

// currentCover: the cover already saved (an edit), which isn't checked again.
async function screenEventInput(f: EventInput, uid: string, currentCover: string | null = null) {
  await Promise.all([
    screenText([f.title, f.description, ...f.tags, ...(f.city ? [f.city] : []),
      ...f.perks, ...f.faq.flatMap((x) => [x.q, x.a]), ...f.questions, ...(f.price?.note ? [f.price.note] : [])]),
    f.coverImageUrl && f.coverImageUrl !== currentCover ? screenMedia([f.coverImageUrl], 'reviewed', uid) : null,
  ]);
  // Virtual links are structured, so invite links are allowed in `location` only.
  if (f.location) await screenText([f.location], { allowContacts: f.locationType === 'Virtual', classify: f.locationType !== 'Virtual' });
}

function eventFields(f: EventInput) {
  return {
    title: f.title,
    category: f.category,
    format: f.format,
    description: f.description,
    coverImageUrl: f.coverImageUrl,
    locationType: f.locationType,
    location: f.location,
    country: f.country,
    city: f.city,
    tags: f.tags,
    startDateTime: Timestamp.fromMillis(f.startMs),
    endDateTime: Timestamp.fromMillis(f.endMs),
    capacity: f.capacity,
    allowGuests: f.allowGuests,
    registrationClosesAt: f.registrationClosesMs === null ? null : Timestamp.fromMillis(f.registrationClosesMs),
    team: f.team,
    branch: f.branch,
    perks: f.perks,
    faq: f.faq,
    languages: f.languages,
    audience: f.audience,
    registrationType: f.registrationType,
    questions: f.questions,
    price: f.price,
    membersOnly: f.membersOnly,
    doorCheckIn: f.doorCheckIn,
  };
}

// Co-hosts: up to two other live clubs whose officers can also see registrations and check people in.
// The host invites them (coHostInvites); a club becomes a co-host (coHostIds, which gives the access)
// only once one of its officers accepts (respondCoHostInvite). The form sends the wanted list as coHostIds.
async function checkCoHosts(coHostIds: string[], hostId: string) {
  if (coHostIds.includes(hostId)) throw userError('invalid-argument', 'coHostSelf');
  const docs = coHostIds.length ? await db.getAll(...coHostIds.map((id) => db.collection('projects').doc(id))) : [];
  if (docs.some((d) => d.data()?.approvalStatus !== 'Approved')) throw userError('invalid-argument', 'coHostNotFound');
  return docs;
}

/** The wanted clubs split into accepted co-hosts (kept) and invitations (new ones and those still waiting). */
function coHostFields(wanted: string[], event: FirebaseFirestore.DocumentData = {}) {
  const accepted: string[] = event.coHostIds || [];
  return { coHostIds: wanted.filter((id) => accepted.includes(id)), coHostInvites: wanted.filter((id) => !accepted.includes(id)) };
}

async function clubOfficers(projectId: string) {
  return (await db.collection(`projects/${projectId}/members`).where('role', '==', 'Leader').get()).docs.map((m) => m.id);
}

async function inviteCoHosts(coHosts: FirebaseFirestore.DocumentSnapshot[], hostName: string, eventId: string, title: string, invite: string[]) {
  const fresh = coHosts.filter((c) => invite.includes(c.id));
  if (!fresh.length) return;
  const officers = await Promise.all(fresh.map((c) => clubOfficers(c.id)));
  const batch = db.batch();
  officers.forEach((ids, i) => ids.forEach((receiverId) => batch.set(db.collection('notifications').doc(), notificationDoc({
    receiverId, senderId: fresh[i].id, type: 'CoHostInvite',
    ...noteText('coHostInvite', { club: hostName, title, coHost: String(fresh[i].data()?.name || '') }),
    linkUrl: `/events/${eventId}`,
  }))));
  await batch.commit();
}

// An officer of an invited club accepts or declines. For a weekly series the answer covers every
// event of the series that still invites the club and hasn't ended.
export const respondCoHostInvite = fn.https.onCall(reported('respondCoHostInvite', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'projectEdits');
  const eventId = requireDocId(data?.eventId, 'eventId', 128);
  const projectId = requireDocId(data?.projectId, 'projectId', 128);
  const accept = data?.accept === true;
  await requireLeader(projectId, uid);
  const event = (await db.collection('events').doc(eventId).get()).data();
  if (!event) throw userError('not-found', 'eventNotFound');
  if (!(event.coHostInvites || []).includes(projectId)) throw userError('failed-precondition', 'coHostInviteGone');
  const club = (await db.collection('projects').doc(projectId).get()).data();
  if (accept && club?.approvalStatus !== 'Approved') throw userError('failed-precondition', 'coHostNotFound');

  const refs = event.seriesId
    ? (await db.collection('events').where('seriesId', '==', event.seriesId).get()).docs
      .filter((d) => (d.data().coHostInvites || []).includes(projectId) && (millis(d.data().endDateTime) ?? 0) > Date.now()).map((d) => d.ref)
    : [db.collection('events').doc(eventId)];
  if (!refs.some((r) => r.id === eventId)) refs.push(db.collection('events').doc(eventId));
  await db.runTransaction(async (t) => {
    const snaps = await Promise.all(refs.map((r) => t.get(r)));
    snaps.forEach((s) => {
      if (!(s.data()?.coHostInvites || []).includes(projectId)) return;
      t.update(s.ref, {
        coHostInvites: FieldValue.arrayRemove(projectId),
        ...(accept ? { coHostIds: FieldValue.arrayUnion(projectId) } : {}),
      });
    });
  });

  const officers = await clubOfficers(event.projectId);
  const batch = db.batch();
  officers.forEach((receiverId) => batch.set(db.collection('notifications').doc(), notificationDoc({
    receiverId, senderId: projectId, type: accept ? 'CoHostAccepted' : 'CoHostDeclined',
    ...noteText(accept ? 'coHostAccepted' : 'coHostDeclined', { coHost: String(club?.name || ''), title: String(event.title || '') }),
    linkUrl: `/events/${eventId}`,
  })));
  await batch.commit();
  return { result: accept ? 'accepted' : 'declined' };
}));

/** The host club's officers, or a co-host club's officers. Returns the event. */
export async function requireEventOrganizer(eventId: string, uid: string, context?: functions.https.CallableContext) {
  const event = (await db.collection('events').doc(eventId).get()).data();
  if (!event) throw userError('not-found', 'eventMissing');
  if (await isLiveSuperAdmin(context)) return event;
  const clubs = [event.projectId, ...(event.coHostIds || [])].filter(Boolean) as string[];
  const memberships = await db.getAll(...clubs.map((c) => db.doc(`projects/${c}/members/${uid}`)));
  if (!memberships.some((m) => m.data()?.role === 'Leader')) throw userError('permission-denied', 'checkInLeadersOnly');
  return event;
}

// Runs image screening (512 MB, as for posts).
export const submitEvent = fnWith(INTERACTIVE_AI).https.onCall(reported('submitEvent', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await requireVerifiedEmail(context);
  await enforceRateLimit(uid, 'submitEvent');

  const projectId = requireDocId(data?.projectId, 'projectId', 128);
  const input = await parseEventInput(data);

  await requireLeader(projectId, uid);
  const project = (await db.collection('projects').doc(projectId).get()).data();
  if (project?.approvalStatus !== 'Approved') {
    throw userError('failed-precondition', 'hostApprovedOnly');
  }
  const coHosts = await checkCoHosts(input.coHostIds, projectId);
  // A weekly series: the same event every week, `repeatWeeks` times in all (1 = a one-time event).
  const repeatWeeks = data?.repeatWeeks === undefined || data?.repeatWeeks === null ? 1 : Number(data.repeatWeeks);
  if (!Number.isInteger(repeatWeeks) || repeatWeeks < 1 || repeatWeeks > 12) {
    throw new functions.https.HttpsError('invalid-argument', 'Invalid repeatWeeks.');
  }
  await screenEventInput(input, uid);

  const refs = Array.from({ length: repeatWeeks }, () => db.collection('events').doc());
  const seriesId = repeatWeeks > 1 ? refs[0].id : null;
  const WEEK = 7 * DAY;
  const batch = db.batch();
  refs.forEach((eventRef, i) => batch.set(eventRef, {
    projectId,
    organizerName: project.name,
    ...eventFields(input),
    ...coHostFields(input.coHostIds),
    ...(seriesId ? {
      seriesId, seriesIndex: i + 1, seriesCount: repeatWeeks,
      startDateTime: Timestamp.fromMillis(input.startMs + i * WEEK),
      endDateTime: Timestamp.fromMillis(input.endMs + i * WEEK),
      registrationClosesAt: input.registrationClosesMs === null ? null : Timestamp.fromMillis(input.registrationClosesMs + i * WEEK),
    } : {}),
    registeredCount: 0,
    waitlistCount: 0,
    checkedInCount: 0,
    teamCount: 0,
    attendeePreview: [],
    reminder24hSentAt: null,
    reminder1hSentAt: null,
    status: 'Upcoming',
    // Official clubs' events go live right away (still screened); student groups' events wait for SU.
    approvalStatus: project.clubType === 'group' ? 'Pending' : 'Approved',
    ...(project.clubType === 'group' ? {} : { approvedAt: FieldValue.serverTimestamp(), approvedBy: 'official-club' }),
    createdBy: uid,
    createdAt: FieldValue.serverTimestamp(),
  }));
  await batch.commit();
  await inviteCoHosts(coHosts, String(project.name || ''), refs[0].id, input.title, input.coHostIds);
  if (project.clubType !== 'group') await notifyClubAudience(projectId, refs[0].id, input.title, uid);
  return { eventId: refs[0].id, eventIds: refs.map((r) => r.id), live: project.clubType !== 'group' };
}));

// Flow: Edit Event & Re-approval.
// - Pending: edited freely (answers "Request Changes"); Rejected: Edit & Resubmit back to Pending.
// - Approved: time, tags, capacity and a physical address change instantly (attendees get EventUpdate
//   from onEventUpdate); title, category, description, cover and virtual links go to admin review
//   through /events/{id}/private/pendingEdit while the live version stays public.
const EVENT_REVIEWED_FIELDS = ['title', 'category', 'description', 'coverImageUrl', 'perks', 'faq', 'questions'];

// Runs image screening (512 MB, as for posts).
export const editEvent = fnWith(INTERACTIVE_AI).https.onCall(reported('editEvent', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'projectEdits');

  const eventId = requireDocId(data?.eventId, 'eventId', 128);
  const eventRef = db.collection('events').doc(eventId);
  const event = (await eventRef.get()).data();
  if (!event) throw userError('not-found', 'eventNotFound');
  await requireLeader(event.projectId, uid);
  // The stored status can lag the 15-minute job, so the start time decides.
  if (event.status !== 'Upcoming' || (event.startDateTime?.toMillis?.() ?? 0) <= Date.now()) {
    throw userError('failed-precondition', 'editUpcomingOnly');
  }
  const input = await parseEventInput(data);
  if (JSON.stringify(input.team) !== JSON.stringify(event.team ?? null)
    && !(await eventRef.collection('teams').limit(1).get()).empty) {
    throw userError('failed-precondition', 'teamSettingsLocked');
  }
  if (input.allowGuests === false && event.allowGuests
    && !(await eventRef.collection('attendees').where('spots', '==', 2).limit(1).get()).empty) {
    throw userError('failed-precondition', 'guestsAlreadyComing');
  }
  const coHosts = await checkCoHosts(input.coHostIds, event.projectId);
  if (input.registrationType !== (event.registrationType || 'rsvp')
    && (event.registeredCount || 0) + (event.waitlistCount || 0) + (event.appliedCount || 0) > 0) {
    throw userError('failed-precondition', 'registrationTypeLocked');
  }
  await screenEventInput(input, uid, event.coverImageUrl || null);
  const fields = eventFields(input);
  // Series: an edit changes this one event; the series fields stay.
  // Invitations go only to clubs that weren't invited or co-hosting already.
  const newInvites = input.coHostIds.filter((id) => !(event.coHostIds || []).includes(id) && !(event.coHostInvites || []).includes(id));
  const invite = () => inviteCoHosts(coHosts, String(event.organizerName || ''), eventId, input.title, newInvites);

  // Co-hosts are worked out inside the write, so an invitation accepted meanwhile isn't undone.
  const updateWithCoHosts = (update: Record<string, unknown>) => db.runTransaction(async (t) => {
    const fresh = (await t.get(eventRef)).data() || {};
    t.update(eventRef, { ...update, ...coHostFields(input.coHostIds, fresh), updatedAt: FieldValue.serverTimestamp() });
  });
  if (event.approvalStatus === 'Pending') {
    await updateWithCoHosts(fields);
    await invite();
    return { result: 'updated' };
  }
  if (event.approvalStatus === 'Rejected') {
    await updateWithCoHosts({
      ...fields, approvalStatus: 'Pending', rejectionReason: FieldValue.delete(), changesRequested: FieldValue.delete(),
    });
    await invite();
    return { result: 'resubmitted' };
  }
  if (event.approvalStatus !== 'Approved') {
    throw userError('failed-precondition', 'cantEdit');
  }

  const virtual = input.locationType === 'Virtual';
  // Official clubs' events go live without review, and so do their edits (still screened above).
  const host = (await db.collection('projects').doc(event.projectId).get()).data();
  const reviewedKeys = host?.clubType !== 'group' ? []
    : [...EVENT_REVIEWED_FIELDS, ...(virtual ? ['locationType', 'location', 'country', 'city'] : [])];
  // An empty list is the same as none (events made before perks, FAQ and questions existed).
  const norm = (v: unknown) => (v === undefined || (Array.isArray(v) && v.length === 0) ? null : v);
  const same = (a: unknown, b: unknown) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));
  // The rich-text editor re-wraps unchanged text (e.g. in <p>), so descriptions compare by their text.
  const unchanged = (k: string, v: unknown) => k === 'description'
    ? searchText(v, 1e6) === searchText(event[k], 1e6)
    : same(v, event[k]);
  const reviewed = Object.fromEntries(Object.entries(fields)
    .filter(([k, v]) => reviewedKeys.includes(k) && !unchanged(k, v)));
  const instant = Object.fromEntries(Object.entries(fields).filter(([k]) => !reviewedKeys.includes(k)));

  await applyInstantEventEdit(eventRef, instant, input.capacity, input.coHostIds);
  await invite();
  if (Object.keys(reviewed).length === 0) return { result: 'updated' };

  // One pending edit at a time; a new save replaces it.
  await eventRef.collection('private').doc('pendingEdit').set({
    type: 'eventEdit', // lets the Approvals Inbox find edits with a collection-group query
    eventId,
    fields: reviewed,
    submittedBy: uid,
    submittedAt: FieldValue.serverTimestamp(),
  });
  return { result: 'pendingReview' };
}));

// Capacity cannot drop below registeredCount; raising it promotes the waitlist (earliest first).
async function applyInstantEventEdit(eventRef: FirebaseFirestore.DocumentReference, instant: Record<string, unknown>, capacity: number | null, coHosts: string[]) {
  await db.runTransaction(async (t) => {
    const event = (await t.get(eventRef)).data() || {};
    const registered = event.registeredCount || 0;
    const waitlisted = event.waitlistCount || 0;
    if (capacity !== null && capacity < registered) {
      throw userError('failed-precondition', 'capacityBelow', { registered });
    }
    const freeSeats = capacity === null ? waitlisted : Math.min(waitlisted, capacity - registered);
    // Each promotion is two writes (attendee + notification); a transaction allows 500.
    const promoted = freeSeats > 0
      ? (await t.get(eventRef.collection('attendees').where('status', '==', 'Waitlisted')
        .orderBy('joinedAt', 'asc').limit(Math.min(freeSeats, 200)))).docs
      : [];
    t.update(eventRef, {
      ...instant,
      ...coHostFields(coHosts, event),
      registeredCount: registered + promoted.length,
      waitlistCount: Math.max(0, waitlisted - promoted.length),
      updatedAt: FieldValue.serverTimestamp(),
    });
    for (const a of promoted) {
      t.update(a.ref, {
        status: 'Registered', ticketId: crypto.randomUUID(), ticketIssuedAt: FieldValue.serverTimestamp(), promotedFromWaitlist: true,
      });
      t.set(db.collection('notifications').doc(), notificationDoc({
        receiverId: a.id,
        senderId: event.projectId || 'system',
        type: 'WaitlistPromoted',
        ...noteText('waitlistPromoted', { title: String(instant.title || event.title) }),
        linkUrl: `/events/${eventRef.id}`,
      }));
    }
  });
}

export const cancelEvent = fn.https.onCall(reported('cancelEvent', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'projectEdits');

  const eventId = requireDocId(data?.eventId, 'eventId', 128);
  const eventRef = db.collection('events').doc(eventId);
  const event = (await eventRef.get()).data();
  if (!event) throw userError('not-found', 'eventNotFound');
  await requireLeader(event.projectId, uid);
  if (event.status === 'Cancelled' || event.status === 'Completed'
      || (event.endDateTime && event.endDateTime.toMillis() < Date.now())) {
    throw userError('failed-precondition', 'cantCancel');
  }

  // Cancelled is permanent. Attendee docs are kept for history.
  await eventRef.update({ status: 'Cancelled', cancelledAt: FieldValue.serverTimestamp(), cancelledBy: uid });

  const attendees = await eventRef.collection('attendees')
    .where('status', 'in', ['Registered', 'Waitlisted']).get();
  await commitInChunks(attendees.docs.map((a) => (batch: FirebaseFirestore.WriteBatch) => {
    batch.set(db.collection('notifications').doc(), notificationDoc({
      receiverId: a.id,
      senderId: event.projectId,
      type: 'EventCancelled',
      ...noteText('eventCancelled', { title: event.title }),
      linkUrl: `/events/${eventId}`,
    }));
  }));
  return { success: true, notified: attendees.size };
}));
