// A club's standing under the SU rule (events per semester) and its budget lines (record-only:
// SU Finance approves by hand; no online payments).
import * as functions from 'firebase-functions/v1';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import {
  DAY, db, enforceRateLimit, fn, HOUR, millis, noteText, notificationDoc, reported, requireActiveCaller,
  requireBoolean, requireDocId, requireLeader, requireString, requireSuperAdmin, userError, writeAudit,
} from './core';
import { requireReceiptUrl, screenText } from './moderation';
import { features, presidentOf } from './clubs';
import { requireLeaderOrAdmin } from './insights';

// ---- Club standing (SU rule: events per semester) ----
// An event counts for its club once STANDING.minCheckIns people check in; a club needs
// STANDING.minimum counted events a semester, STANDING.good for good standing. Admins can change the
// numbers and the semester dates (Admin → Settings → Club standing). By default fall runs Sep 1 –
// Jan 31 and spring Feb 1 – Jun 30, in Tashkent time; fall ends the day before spring starts.
const DEFAULT_STANDING = { minCheckIns: 5, minimum: 2, good: 4, fallStart: '09-01', springStart: '02-01', springEnd: '06-30' };
type StandingRules = typeof DEFAULT_STANDING;

async function standingRules(): Promise<StandingRules> {
  const r = (await db.doc('settings/global').get()).data()?.clubStanding || {};
  const int = (k: 'minCheckIns' | 'minimum' | 'good') => (Number.isInteger(r[k]) ? r[k] : DEFAULT_STANDING[k]);
  const day = (k: 'fallStart' | 'springStart' | 'springEnd') => (/^\d\d-\d\d$/.test(r[k] || '') ? r[k] : DEFAULT_STANDING[k]);
  return {
    minCheckIns: int('minCheckIns'), minimum: int('minimum'), good: int('good'),
    fallStart: day('fallStart'), springStart: day('springStart'), springEnd: day('springEnd'),
  };
}

/**
 * The semester a moment falls in, or the one that just ended during the summer break:
 * { season: 'fall', year: 2026, startMs, endMs } (Tashkent time, UTC+5; endMs is exclusive).
 */
function semesterOf(rules: StandingRules, ms = Date.now()) {
  const local = new Date(ms + 5 * HOUR);
  const y = local.getUTCFullYear();
  const at = (year: number, mmdd: string, plusDays = 0) =>
    Date.UTC(year, +mmdd.slice(0, 2) - 1, +mmdd.slice(3) + plusDays) - 5 * HOUR;
  const fall = (year: number) => ({ season: 'fall', year, startMs: at(year, rules.fallStart), endMs: at(year + 1, rules.springStart) });
  const spring = { season: 'spring', year: y, startMs: at(y, rules.springStart), endMs: at(y, rules.springEnd, 1) };
  if (ms < spring.startMs) return fall(y - 1);
  if (ms < at(y, rules.fallStart)) return spring;
  return fall(y);
}

function standingStatus(counted: number, rules: { minimum: number; good: number }) {
  return counted >= rules.good ? 'good' : counted >= rules.minimum ? 'minimum' : 'below';
}

// Held events of one club this semester (approved, not cancelled, already ended).
async function heldEvents(projectId: string, startMs: number, endMs: number) {
  const snap = await db.collection('events').where('projectId', '==', projectId)
    .where('startDateTime', '>=', Timestamp.fromMillis(startMs)).orderBy('startDateTime', 'asc').get();
  return snap.docs.filter((d) => {
    const e = d.data();
    return e.approvalStatus === 'Approved' && e.status !== 'Cancelled'
      && (millis(e.startDateTime) ?? 0) < endMs && (millis(e.endDateTime) ?? Infinity) < Date.now();
  });
}

// For the club's officers (and admins): standing this semester, and each member's attendance at
// the club's events. Names only of the club's own members.
export const getClubStanding = fn.https.onCall(reported('getClubStanding', async (data, context) => {
  const projectId = requireDocId(data?.projectId, 'projectId', 128);
  const uid = await requireLeaderOrAdmin(projectId, context);
  await enforceRateLimit(uid, 'insights');
  const [rules, membersSnap] = await Promise.all([standingRules(), db.collection(`projects/${projectId}/members`).get()]);
  const sem = semesterOf(rules);
  const events = await heldEvents(projectId, sem.startMs, sem.endMs);
  const attended = new Map<string, { count: number; lastMs: number }>();
  await Promise.all(events.map(async (e) => {
    const ins = await e.ref.collection('attendees').where('status', '==', 'CheckedIn').get();
    ins.docs.forEach((a) => {
      const prev = attended.get(a.id) || { count: 0, lastMs: 0 };
      attended.set(a.id, { count: prev.count + 1, lastMs: Math.max(prev.lastMs, millis(e.data().startDateTime) ?? 0) });
    });
  }));
  const counted = events.filter((e) => Number(e.data().checkedInCount || 0) >= rules.minCheckIns);
  const profiles = membersSnap.size ? await db.getAll(...membersSnap.docs.map((m) => db.collection('users').doc(m.id))) : [];
  const president = presidentOf(membersSnap.docs.filter((m) => m.data().role === 'Leader'));
  return {
    semester: { season: sem.season, year: sem.year, startMs: sem.startMs, endMs: sem.endMs }, rules,
    counted: counted.length, status: standingStatus(counted.length, rules),
    events: events.map((e) => ({
      eventId: e.id, title: String(e.data().title || ''), startMs: millis(e.data().startDateTime) ?? 0,
      checkedIn: Number(e.data().checkedInCount || 0), counts: Number(e.data().checkedInCount || 0) >= rules.minCheckIns,
    })),
    members: membersSnap.docs.map((m, i) => {
      const p = profiles[i]?.data() || {};
      const a = attended.get(m.id);
      return {
        uid: m.id, name: String(p.fullName || p.username || ''), role: m.data().role === 'Leader' ? 'Leader' : 'Member',
        officerTitle: m.data().role !== 'Leader' ? null : m.id === president ? 'President' : (m.data().officerTitle || 'Officer'), grade: p.grade || null, branch: p.branch || null,
        attended: a?.count || 0, lastMs: a?.lastMs || null,
      };
    }).sort((x, y) => y.attended - x.attended),
  };
}));

// Admin → Clubs: every live club's standing this semester, from the events' check-in counts.
export const adminClubTracker = fn.https.onCall(reported('adminClubTracker', async (_data, context) => {
  await requireSuperAdmin(context);
  const rules = await standingRules();
  const sem = semesterOf(rules);
  const [clubs, events] = await Promise.all([
    db.collection('projects').where('approvalStatus', '==', 'Approved').get(),
    db.collection('events').where('approvalStatus', '==', 'Approved')
      .where('startDateTime', '>=', Timestamp.fromMillis(sem.startMs)).orderBy('startDateTime', 'asc').get(),
  ]);
  const byClub = new Map<string, { held: number; counted: number; checkIns: number; manual: number; lastMs: number }>();
  events.docs.forEach((d) => {
    const e = d.data();
    if (e.status === 'Cancelled' || (millis(e.startDateTime) ?? 0) >= sem.endMs || (millis(e.endDateTime) ?? Infinity) >= Date.now()) return;
    const row = byClub.get(e.projectId) || { held: 0, counted: 0, checkIns: 0, manual: 0, lastMs: 0 };
    const n = Number(e.checkedInCount || 0);
    row.held++; row.checkIns += n; row.manual += Number(e.manualCheckInCount || 0); if (n >= rules.minCheckIns) row.counted++;
    row.lastMs = Math.max(row.lastMs, millis(e.startDateTime) ?? 0);
    byClub.set(e.projectId, row);
  });
  return {
    semester: { season: sem.season, year: sem.year, startMs: sem.startMs, endMs: sem.endMs }, rules,
    clubs: clubs.docs.map((c) => {
      const row = byClub.get(c.id) || { held: 0, counted: 0, checkIns: 0, manual: 0, lastMs: 0 };
      return {
        projectId: c.id, name: String(c.data().name || ''), clubType: c.data().clubType === 'group' ? 'group' : 'official',
        branch: c.data().branch || null, members: Number(c.data().memberCount || 0), ...row,
        checked: !!c.data().adminCheckedAt,
        status: standingStatus(row.counted, rules),
      };
    }).sort((a, b) => a.counted - b.counted || a.name.localeCompare(b.name)),
  };
}));

// ---- Club budgets (record-only: SU Finance approves by hand; no online payments) ----
// Officers ask for money (a request) or log what they spent with a receipt photo (an expense); SU
// admins approve or decline each line in Admin → Finance. Lines live in /budget, read via callables.
const BUDGET_KINDS = ['request', 'expense'];

async function budgetRows(snap: FirebaseFirestore.QuerySnapshot) {
  return snap.docs.map((d) => {
    const b = d.data();
    return {
      id: d.id, projectId: b.projectId, clubName: b.clubName, kind: b.kind, title: b.title, amount: b.amount,
      note: b.note || '', receiptUrl: b.receiptUrl || null, eventId: b.eventId || null, status: b.status,
      createdBy: b.createdBy, createdAtMs: millis(b.createdAt), decisionNote: b.decisionNote || '', decidedAtMs: millis(b.decidedAt),
    };
  }).sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0));
}

export const addBudgetLine = fn.https.onCall(reported('addBudgetLine', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'projectEdits');
  if (!(await features()).budgets) throw userError('failed-precondition', 'budgetsOff');
  const projectId = requireDocId(data?.projectId, 'projectId', 128);
  await requireLeader(projectId, uid);
  const kind = requireString(data?.kind, 'kind', 20);
  if (!BUDGET_KINDS.includes(kind)) throw new functions.https.HttpsError('invalid-argument', 'Invalid kind.');
  const title = requireString(data?.title, 'title', 120).trim();
  const note = requireString(data?.note, 'note', 500, false).trim();
  const amount = Number(data?.amount);
  if (!Number.isInteger(amount) || amount < 1 || amount > 1_000_000_000) throw userError('invalid-argument', 'priceInvalid');
  const receiptUrl = requireReceiptUrl(data?.receiptUrl, uid) || null;
  if (kind === 'expense' && !receiptUrl) throw userError('invalid-argument', 'receiptRequired');
  const eventId = data?.eventId ? requireDocId(data.eventId, 'eventId', 128) : null;
  if (eventId && (await db.collection('events').doc(eventId).get()).data()?.projectId !== projectId) {
    throw new functions.https.HttpsError('invalid-argument', 'Not this club\'s event.');
  }
  await screenText([title, note]);
  const project = (await db.collection('projects').doc(projectId).get()).data() || {};
  const ref = await db.collection('budget').add({
    projectId, clubName: project.name || '', kind, title, amount, note, receiptUrl, eventId, currency: 'UZS',
    status: 'Pending', createdBy: uid, createdAt: FieldValue.serverTimestamp(),
  });
  return { lineId: ref.id };
}));

export const withdrawBudgetLine = fn.https.onCall(reported('withdrawBudgetLine', async (data, context) => {
  const uid = await requireActiveCaller(context);
  const lineId = requireDocId(data?.lineId, 'lineId', 128);
  const ref = db.collection('budget').doc(lineId);
  const line = (await ref.get()).data();
  if (!line) throw userError('not-found', 'budgetLineGone');
  await requireLeader(line.projectId, uid);
  if (line.status !== 'Pending') throw userError('failed-precondition', 'budgetLineDecided');
  await ref.delete();
  return { success: true };
}));

export const listClubBudget = fn.https.onCall(reported('listClubBudget', async (data, context) => {
  const projectId = requireDocId(data?.projectId, 'projectId', 128);
  await requireLeaderOrAdmin(projectId, context);
  // Fees collected (marked paid by organizers) for the club's events with a fee, this year.
  const since = Timestamp.fromMillis(Date.now() - 365 * DAY);
  const [lines, events] = await Promise.all([
    db.collection('budget').where('projectId', '==', projectId).limit(500).get(),
    db.collection('events').where('projectId', '==', projectId).where('startDateTime', '>=', since).orderBy('startDateTime', 'desc').limit(60).get(),
  ]);
  const priced = events.docs.filter((e) => e.data().price?.amount && e.data().status !== 'Cancelled');
  const fees = await Promise.all(priced.map(async (e) => {
    const paid = (await e.ref.collection('attendees').where('paid', '==', true).count().get()).data().count;
    return { eventId: e.id, title: String(e.data().title || ''), startMs: millis(e.data().startDateTime), price: Number(e.data().price.amount), paid, total: paid * Number(e.data().price.amount) };
  }));
  return {
    lines: await budgetRows(lines),
    events: events.docs.filter((e) => e.data().approvalStatus === 'Approved').map((e) => ({ id: e.id, title: String(e.data().title || ''), startMs: millis(e.data().startDateTime) })),
    fees: fees.filter((f) => f.paid > 0),
  };
}));

export const adminBudgetQueue = fn.https.onCall(reported('adminBudgetQueue', async (data, context) => {
  await requireSuperAdmin(context);
  const status = data?.status === 'Decided' ? 'Decided' : 'Pending';
  const snap = status === 'Pending'
    ? await db.collection('budget').where('status', '==', 'Pending').limit(500).get()
    : await db.collection('budget').where('status', 'in', ['Approved', 'Declined']).limit(500).get();
  return { lines: await budgetRows(snap) };
}));

export const adminDecideBudgetLine = fn.https.onCall(reported('adminDecideBudgetLine', async (data, context) => {
  const adminId = await requireSuperAdmin(context);
  const lineId = requireDocId(data?.lineId, 'lineId', 128);
  const approve = requireBoolean(data?.approve, 'approve');
  const note = requireString(data?.note, 'note', 500, false).trim();
  if (!approve && !note) throw userError('invalid-argument', 'budgetReasonRequired');
  const ref = db.collection('budget').doc(lineId);
  const line = (await ref.get()).data();
  if (!line) throw userError('not-found', 'budgetLineGone');
  if (line.status !== 'Pending') throw userError('failed-precondition', 'budgetLineDecided');
  await ref.update({ status: approve ? 'Approved' : 'Declined', decisionNote: note, decidedBy: adminId, decidedAt: FieldValue.serverTimestamp() });
  await db.collection('notifications').add(notificationDoc({
    receiverId: line.createdBy, senderId: 'system', type: approve ? 'BudgetApproved' : 'BudgetDeclined',
    ...noteText(approve ? 'budgetApproved' : 'budgetDeclined', { title: line.title, note }),
    linkUrl: `/clubs/${line.projectId}/manage`,
  }));
  await writeAudit(adminId, approve ? 'approveBudget' : 'declineBudget', 'budget', lineId);
  return { success: true };
}));
