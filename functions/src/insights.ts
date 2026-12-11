// Attendance insights for club Leaders and admins, and event ratings (post-event feedback).
import * as functions from 'firebase-functions/v1';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import * as crypto from 'crypto';
import {
  DAY, db, enforceRateLimit, fn, isLiveSuperAdmin, millis, reported, requireActiveCaller, requireDocId, requireLeader,
  requireString, requireSuperAdmin, requireVerifiedEmail, userError, writeAudit,
} from './core';
import { ScreeningResult, screenText } from './moderation';

// ---- Attendance insights (project Leaders for their own events and projects; SuperAdmins for all) ----
// Totals only: nobody's attendance or absence is listed by name. The one list is the CSV of people who
// were checked in (name, @username, time), which the organizer saw at the door anyway. Majors and
// skills seen fewer than INSIGHT_MIN_GROUP times are left out so a small group can't single anyone out.
const INSIGHT_MIN_GROUP = 3;
const RATING_MIN_SHOWN = 5; // ratings stay hidden from organizers until this many people have rated
const RATING_WINDOW_MS = 7 * DAY;

export async function requireLeaderOrAdmin(projectId: string, context: functions.https.CallableContext): Promise<string> {
  const uid = await requireActiveCaller(context);
  if (!(await isLiveSuperAdmin(context))) await requireLeader(projectId, uid);
  return uid;
}

// Insights: the caller (checked alongside the first read) must lead the project or be a SuperAdmin.
async function requireInsightsAccess(projectId: string, uid: string, context: functions.https.CallableContext) {
  await Promise.all([
    isLiveSuperAdmin(context).then((admin) => (admin ? null : requireLeader(projectId, uid))),
    enforceRateLimit(uid, 'insights'),
  ]);
}

// Insights are opened now and then, so a cold start (several seconds) can be most of their load
// time; the reads below run in parallel to keep the rest short.

function topCounts(values: string[], limit: number) {
  const counts = new Map<string, number>();
  for (const raw of values) {
    const v = String(raw || '').trim();
    if (v) counts.set(v, (counts.get(v) || 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, n]) => n >= INSIGHT_MIN_GROUP)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([label, count]) => ({ label, count }));
}

// Who checked in at each of a project's events (status CheckedIn), for returning/repeat counts.
async function checkedInSets(eventIds: string[]): Promise<Map<string, Set<string>>> {
  const sets = new Map<string, Set<string>>();
  await Promise.all(eventIds.map(async (id) => {
    const snap = await db.collection(`events/${id}/attendees`).where('status', '==', 'CheckedIn').select().get();
    sets.set(id, new Set(snap.docs.map((d) => d.id)));
  }));
  return sets;
}

export const getEventInsights = fn.https.onCall(reported('getEventInsights', async (data, context) => {
  const eventId = requireDocId(data?.eventId, 'eventId', 128);
  const eventRef = db.collection('events').doc(eventId);
  const [eventSnap, uid] = await Promise.all([eventRef.get(), requireActiveCaller(context)]);
  if (!eventSnap.exists) throw userError('not-found', 'eventNotFound');
  const event = eventSnap.data() || {};
  await requireInsightsAccess(event.projectId, uid, context);

  const startMs = millis(event.startDateTime) ?? Date.now();
  const endMs = millis(event.endDateTime) ?? startMs;
  const publishedMs = millis(event.approvedAt) ?? millis(event.createdAt);

  // Everything below is independent, so it is read in parallel.
  const attendeesP = eventRef.collection('attendees').get().then((snap) => snap.docs
    .map((d) => ({ uid: d.id, ...(d.data() as { status?: string; joinedAt?: unknown; checkedInAt?: unknown; promotedFromWaitlist?: boolean }) })));
  // Returning: checked in at an earlier event of the same project (last 20).
  const checkedInBeforeP = db.collection('events')
    .where('projectId', '==', event.projectId)
    .where('startDateTime', '<', Timestamp.fromMillis(startMs))
    .orderBy('startDateTime', 'desc').limit(20).select().get()
    .then(async (earlier) => {
      const before = new Set<string>();
      for (const set of (await checkedInSets(earlier.docs.map((d) => d.id))).values()) set.forEach((u) => before.add(u));
      return before;
    });
  const [attendees, before, ratingSnap, moments, newFollowers] = await Promise.all([
    attendeesP,
    checkedInBeforeP,
    eventRef.collection('ratings').get(),
    db.collection('posts').where('tags', 'array-contains', eventId).where('isDeleted', '==', false).count().get(),
    db.collection(`projects/${event.projectId}/followers`)
      .where('createdAt', '>=', Timestamp.fromMillis(startMs))
      .where('createdAt', '<', Timestamp.fromMillis(endMs + 7 * DAY)).count().get(),
  ]);

  const seated = attendees.filter((a) => a.status === 'Registered' || a.status === 'CheckedIn');
  const came = attendees.filter((a) => a.status === 'CheckedIn');
  const capacity = typeof event.capacity === 'number' && event.capacity > 0 ? event.capacity : null;

  // Registration times of everyone holding a seat now (cancelled registrations are deleted).
  const joins = seated.map((a) => millis(a.joinedAt)).filter((m): m is number => m !== null).sort((a, b) => a - b);
  const checkIns = came.map((a) => millis(a.checkedInAt)).filter((m): m is number => m !== null).sort((a, b) => a - b);
  const filledAtMs = capacity && joins.length >= capacity ? joins[capacity - 1] : null;

  // Audience: who came once check-in has been used, otherwise who is registered. Its profiles are
  // read once and also give the CSV's names (the CSV lists only people who were checked in).
  const audience = came.length > 0 ? came : seated;
  const profileSnaps = audience.length ? await db.getAll(...audience.map((a) => db.collection('users').doc(a.uid))) : [];
  const profiles = profileSnaps.map((p) => p.data() || {});
  const returning = audience.filter((a) => before.has(a.uid)).length;

  // Ratings: no names, nothing until RATING_MIN_SHOWN people have rated, comments dated by day only.
  const ratingDocs = ratingSnap.docs.map((d) => d.data());
  const ratingCount = ratingDocs.length;
  const ratings = ratingCount >= RATING_MIN_SHOWN
    ? {
      count: ratingCount,
      minimum: RATING_MIN_SHOWN,
      average: ratingDocs.reduce((s, r) => s + (r.score || 0), 0) / ratingCount,
      distribution: [1, 2, 3, 4, 5].map((n) => ratingDocs.filter((r) => r.score === n).length),
      comments: ratingDocs
        .filter((r) => r.comment && !r.isQuarantined && !(r.flagCount > 0))
        .map((r) => ({ id: r.publicId as string, comment: r.comment as string, score: r.score as number, day: Math.floor((millis(r.createdAt) ?? 0) / DAY) * DAY }))
        .sort((a, b) => b.day - a.day),
    }
    : { count: ratingCount, minimum: RATING_MIN_SHOWN };

  // CSV: only people who were checked in (the audience, whenever anyone was).
  const checkedInList = came.map((a, i) => ({
    name: profiles[i]?.fullName || 'Student',
    username: profiles[i]?.username || '',
    checkedInAt: millis(a.checkedInAt),
  })).sort((a, b) => (a.checkedInAt ?? 0) - (b.checkedInAt ?? 0));

  return {
    event: {
      id: eventId, title: event.title || '', projectId: event.projectId, organizerName: event.organizerName || '',
      status: event.status, startMs, endMs, publishedMs, capacity,
    },
    registered: seated.length,
    checkedIn: came.length,
    waitlisted: attendees.filter((a) => a.status === 'Waitlisted').length,
    cancelled: event.cancelledCount || 0,
    promoted: attendees.filter((a) => a.promotedFromWaitlist).length,
    joins,
    checkIns,
    filledAtMs,
    audienceBasis: came.length > 0 ? 'checkedIn' : 'registered',
    audienceSize: audience.length,
    returning,
    majors: topCounts(profiles.map((p) => p.intendedMajor), 6),
    skills: topCounts(profiles.flatMap((p) => (Array.isArray(p.skills) ? p.skills : [])), 8),
    moments: moments.data().count,
    newFollowers: newFollowers.data().count,
    ratings,
    checkedInList,
  };
}));

export const getProjectInsights = fn.https.onCall(reported('getProjectInsights', async (data, context) => {
  const projectId = requireDocId(data?.projectId, 'projectId', 128);
  const [projectSnap, uid] = await Promise.all([db.collection('projects').doc(projectId).get(), requireActiveCaller(context)]);
  if (!projectSnap.exists) throw userError('not-found', 'projectNotFound');
  await requireInsightsAccess(projectId, uid, context);
  const project = projectSnap.data() || {};

  const eventsSnap = await db.collection('events').where('projectId', '==', projectId)
    .orderBy('startDateTime', 'desc').limit(50).get();
  const now = Date.now();
  const events = eventsSnap.docs
    .map((d) => {
      const e = d.data();
      return {
        id: d.id, title: e.title || '', status: e.status as string, approvalStatus: e.approvalStatus as string,
        startMs: millis(e.startDateTime) ?? 0, capacity: e.capacity || null,
        registered: e.registeredCount || 0, checkedIn: e.checkedInCount || 0,
      };
    })
    .filter((e) => e.approvalStatus === 'Approved');
  const held = events.filter((e) => e.startMs <= now && e.status !== 'Cancelled');

  const sets = await checkedInSets(held.map((e) => e.id));
  const timesSeen = new Map<string, number>();
  for (const set of sets.values()) set.forEach((u) => timesSeen.set(u, (timesSeen.get(u) || 0) + 1));
  // Turnout only where check-in was used (an event nobody scanned tells us nothing about turnout).
  const scanned = held.filter((e) => e.checkedIn > 0 && e.registered > 0);
  const turnouts = scanned.map((e) => e.checkedIn / e.registered);

  return {
    project: { id: projectId, name: project.name || '', followers: project.followerCount || 0, members: project.memberCount || 0 },
    eventsHeld: held.length,
    upcoming: events.filter((e) => e.startMs > now && e.status !== 'Cancelled').length,
    totalCheckIns: held.reduce((s, e) => s + e.checkedIn, 0),
    uniqueAttendees: timesSeen.size,
    repeatAttendees: [...timesSeen.values()].filter((n) => n >= 2).length,
    averageTurnout: turnouts.length ? turnouts.reduce((s, t) => s + t, 0) / turnouts.length : null,
    events,
  };
}));

// Platform overview for SuperAdmins: every approved event that started in the window, from the
// counters on each event doc (no attendee reads).
export const adminInsightsOverview = fn.https.onCall(reported('adminInsightsOverview', async (data, context) => {
  await requireSuperAdmin(context);
  const days = [30, 90, 365].includes(data?.days) ? data.days : 30;
  const now = Date.now();
  const snap = await db.collection('events')
    .where('startDateTime', '>=', Timestamp.fromMillis(now - days * DAY))
    .where('startDateTime', '<=', Timestamp.fromMillis(now + 30 * DAY))
    .orderBy('startDateTime', 'desc').limit(500).get();
  const all = snap.docs.map((d) => {
    const e = d.data();
    return {
      id: d.id, title: e.title || '', projectId: e.projectId || '', projectName: e.organizerName || '',
      status: e.status as string, approvalStatus: e.approvalStatus as string, startMs: millis(e.startDateTime) ?? 0,
      capacity: e.capacity || null, registered: e.registeredCount || 0, checkedIn: e.checkedInCount || 0,
    };
  }).filter((e) => e.approvalStatus === 'Approved');
  const held = all.filter((e) => e.startMs <= now && e.status !== 'Cancelled');
  const scanned = held.filter((e) => e.checkedIn > 0 && e.registered > 0);
  const registrations = held.reduce((s, e) => s + e.registered, 0);
  const checkIns = held.reduce((s, e) => s + e.checkedIn, 0);

  const byProject = new Map<string, { projectId: string; name: string; events: number; checkIns: number; registered: number }>();
  for (const e of held) {
    const p = byProject.get(e.projectId) || { projectId: e.projectId, name: e.projectName, events: 0, checkIns: 0, registered: 0 };
    p.events += 1; p.checkIns += e.checkedIn; p.registered += e.registered;
    byProject.set(e.projectId, p);
  }
  return {
    days,
    eventsHeld: held.length,
    cancelled: all.filter((e) => e.startMs <= now && e.status === 'Cancelled').length,
    upcoming: all.filter((e) => e.startMs > now && e.status !== 'Cancelled').length,
    registrations,
    checkIns,
    turnout: scanned.length
      ? scanned.reduce((s, e) => s + e.checkedIn, 0) / scanned.reduce((s, e) => s + e.registered, 0)
      : null,
    eventsWithoutCheckIn: held.length - scanned.length,
    topProjects: [...byProject.values()].sort((a, b) => b.checkIns - a.checkIns || b.registered - a.registered).slice(0, 8),
    events: all,
  };
}));

// ---- Event ratings (post-event feedback) ----
// Safeguards against bad-faith reviews: only people checked in at the door can rate, once each, from
// the end of the event for 7 days. Ratings are never public: organizers see them through
// getEventInsights without names, and only once RATING_MIN_SHOWN people have rated, so no rater can be
// identified and one person can't sink an event. Comments are screened and held for admin review like
// posts; organizers can report one. The rating doc id is the rater's uid (one per person); organizers
// only ever see its random publicId. Admins see who wrote it (Admin > Users & safety queues).
export const rateEvent = fn.https.onCall(reported('rateEvent', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'rateEvent');
  const eventId = requireDocId(data?.eventId, 'eventId', 128);
  const score = data?.score;
  if (!Number.isInteger(score) || score < 1 || score > 5) {
    throw userError('invalid-argument', 'pickStars');
  }
  const comment = requireString(data?.comment, 'comment', 500, false).trim();
  // Stars alone come from someone checked in at the door; a written comment needs a confirmed email.
  if (comment) await requireVerifiedEmail(context);

  const eventRef = db.collection('events').doc(eventId);
  const [eventSnap, attendeeSnap] = await Promise.all([eventRef.get(), eventRef.collection('attendees').doc(uid).get()]);
  if (!eventSnap.exists) throw userError('not-found', 'eventNotFound');
  const event = eventSnap.data() || {};
  if (attendeeSnap.data()?.status !== 'CheckedIn') {
    throw userError('permission-denied', 'rateCheckedInOnly');
  }
  const endMs = millis(event.endDateTime) ?? 0;
  const now = Date.now();
  if (event.status === 'Cancelled' || now < endMs) {
    throw userError('failed-precondition', 'rateAfterEnd');
  }
  if (now > endMs + RATING_WINDOW_MS) {
    throw userError('failed-precondition', 'ratingsClosed');
  }

  const ref = eventRef.collection('ratings').doc(uid);
  if ((await ref.get()).exists) throw userError('already-exists', 'alreadyRated');
  const screening: ScreeningResult = comment ? await screenText([comment], { onBorderline: 'quarantine' }) : { quarantine: false };
  const profile = (await db.collection('users').doc(uid).get()).data() || {};
  await db.runTransaction(async (t) => {
    if ((await t.get(ref)).exists) throw userError('already-exists', 'alreadyRated');
    t.set(ref, {
      userId: uid,
      authorName: profile.fullName || profile.username || 'Student', // for admins only
      eventId,
      projectId: event.projectId,
      publicId: crypto.randomUUID(),
      score,
      comment: comment || null,
      isQuarantined: screening.quarantine,
      quarantineReason: screening.reason || null,
      moderationScores: screening.scores || null,
      flagCount: 0,
      createdAt: FieldValue.serverTimestamp(),
    });
  });
  return { success: true, held: screening.quarantine };
}));

// An organizer reports a rating comment (by its publicId): it leaves their view and goes to the admins.
export const reportEventRating = fn.https.onCall(reported('reportEventRating', async (data, context) => {
  const eventId = requireDocId(data?.eventId, 'eventId', 128);
  const publicId = requireString(data?.ratingId, 'ratingId', 64);
  const event = (await db.collection('events').doc(eventId).get()).data();
  if (!event) throw userError('not-found', 'eventNotFound');
  const uid = await requireLeaderOrAdmin(event.projectId, context);
  await enforceRateLimit(uid, 'report');
  const match = await db.collection(`events/${eventId}/ratings`).where('publicId', '==', publicId).limit(1).get();
  if (match.empty) throw userError('not-found', 'commentGone');
  await match.docs[0].ref.update({ flagCount: FieldValue.increment(1), reportedBy: uid, reportedAt: FieldValue.serverTimestamp() });
  return { success: true };
}));

// Admin decision on a held or reported rating: approve (held comment shown), dismiss (report closed),
// or delete (the whole rating, score included: an abusive comment marks a bad-faith rating).
export const adminModerateRating = fn.https.onCall(reported('adminModerateRating', async (data, context) => {
  const adminId = await requireSuperAdmin(context);
  const eventId = requireDocId(data?.eventId, 'eventId', 128);
  const ratingId = requireDocId(data?.ratingId, 'ratingId', 128);
  const action = requireString(data?.action, 'action', 20);
  if (!['approve', 'dismiss', 'delete'].includes(action)) throw new functions.https.HttpsError('invalid-argument', 'Invalid action.');
  const ref = db.doc(`events/${eventId}/ratings/${ratingId}`);
  if (!(await ref.get()).exists) throw new functions.https.HttpsError('not-found', 'Rating not found.');
  if (action === 'delete') await ref.delete();
  else if (action === 'approve') await ref.update({ isQuarantined: false, quarantineReason: null, reviewedBy: adminId, reviewedAt: FieldValue.serverTimestamp() });
  else await ref.update({ flagCount: 0, reportsDismissedAt: FieldValue.serverTimestamp() });
  await writeAudit(adminId, `rating_${action}`, 'rating', ratingId, { eventId });
  return { success: true };
}));
