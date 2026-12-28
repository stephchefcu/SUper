// Shared by every area: Firebase setup, the region every function is declared in (fn), server
// texts in the student's language, error reporting (reported), usage counting, rate limits, input
// guards, notification docs, and the SuperAdmin check with its audit log.
import * as functions from 'firebase-functions/v1';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import SERVER_TEXT from './server-text.json';
import type * as SentryNode from '@sentry/node';

initializeApp();
export const db = getFirestore();

// Where the functions run: us-central1 on the test project. Production sets FUNCTIONS_REGION in
// functions/.env.<project> (next to its database, e.g. europe-west3) and the web app the same value
// in NEXT_PUBLIC_FUNCTIONS_REGION. Every function is declared through fn, or fnWith(options) when it
// needs more memory, a longer timeout or a secret.
export const FUNCTIONS_REGION = process.env.FUNCTIONS_REGION || 'us-central1';
// In firebase-functions v1, runWith() changes the builder it is called on, so options given to one
// function would carry over to every function declared after it from the same builder (that's how
// most functions once ended up with the Telegram token, 512 MB and 9-minute timeouts). fn is frozen,
// so calling runWith on it fails at load; fnWith() starts a fresh builder for each function.
export const fn = Object.freeze(functions.region(FUNCTIONS_REGION));
export const fnWith = (options: functions.RuntimeOptions) => functions.region(FUNCTIONS_REGION).runWith(options);

// ---- Server texts in the student's language ----
// What students read from the server (refusals, check-in answers, notifications) is written in
// English from server-text.json and also carries its key and values, so the app shows it in the
// student's language (server.* in src/messages). tests/messages.test.mjs keeps the two in step.
export type TextValues = Record<string, string | number>;
type ServerErrorKey = keyof typeof SERVER_TEXT.errors;
export type NotificationKey = keyof typeof SERVER_TEXT.notifications;
export type NoteText = { message: string; messageKey?: string; messageParams?: TextValues };

export const fillText = (text: string, values: TextValues) =>
  text.replace(/\{(\w+)\}/g, (whole, name) => (name in values ? String(values[name]) : whole));
// Values are stored with the text: Firestore refuses undefined, so a missing one is left out.
const present = (values: TextValues): TextValues =>
  Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined && v !== null));

/** A refusal the student sees, e.g. throw userError('failed-precondition', 'postClosed'). */
export function userError(code: functions.https.FunctionsErrorCode, key: ServerErrorKey, values: TextValues = {}, details: Record<string, unknown> = {}) {
  return new functions.https.HttpsError(code, fillText(SERVER_TEXT.errors[key], values), { ...details, messageKey: key, messageParams: present(values) });
}

/** A sentence returned (not thrown) to the app, e.g. a check-in answer. */
export function serverMessage(key: ServerErrorKey, values: TextValues = {}) {
  return { message: fillText(SERVER_TEXT.errors[key], values), messageKey: key, messageParams: present(values) };
}

/** A notification's text: the English sentence plus its key and values. */
export function noteText(key: NotificationKey, values: TextValues = {}): NoteText {
  return { message: fillText(SERVER_TEXT.notifications[key], values), messageKey: key, messageParams: present(values) };
}

// ---- Monitoring & Observability, 1. Error Tracking (Cloud Functions) ----
// Every callable and trigger handler is wrapped in reported(): unexpected crashes go to Sentry, tagged
// with the function name. HttpsError is an expected answer to the client, not a crash. Off in the
// emulator and unless SENTRY_DSN is set (functions/.env.<project-id>). Like the web app, it sends
// errors only, never who the student is or what they sent.
const SENTRY_DSN = process.env.SENTRY_DSN;
const sentryEnabled = !!SENTRY_DSN && process.env.FUNCTIONS_EMULATOR !== 'true';
// Loaded with the first error, not at start-up: the SDK is about two thirds of a cold start's work and
// half its memory, and almost no copy of a function ever has an error to report.
let sentry: typeof SentryNode | null = null;
function loadSentry(): typeof SentryNode {
  if (sentry) return sentry;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const sdk = require('@sentry/node') as typeof SentryNode;
  sdk.init({
    dsn: SENTRY_DSN,
    environment: process.env.SENTRY_ENVIRONMENT || process.env.GCLOUD_PROJECT,
    tracesSampleRate: 0,
    dataCollection: {
      userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false,
      graphQL: { document: false, variables: false }, genAI: { inputs: false, outputs: false }, databaseQueryData: false,
    },
  });
  sentry = sdk;
  return sdk;
}
/** Sends a crash to Sentry (when it's on), tagged with the function. Awaited before the function answers:
 *  afterwards it may be frozen. Never throws, so reporting can't fail what it reports on. */
export async function reportError(e: unknown, name: string) {
  if (!sentryEnabled) return;
  try {
    const sdk = loadSentry();
    sdk.captureException(e, { tags: { function: name } });
    await sdk.flush(2000);
  } catch (err) {
    console.error('Could not report an error to Sentry', err);
  }
}

// ---- Waking up ----
/** Opens this copy's database connection, which the first query otherwise waits for. The warm-up pings
 *  (warmEventFunctions) call it through the bot's functions; one read per copy, however often it's called. */
let dbWarm: Promise<unknown> | null = null;
export const warmDb = () => (dbWarm ??= db.doc('serverState/telegramWebhook').get().catch(() => { dbWarm = null; }));

// Local full-stack runs (npm run dev:emulators): a browser on localhost can't get an App Check token,
// so functions/.env.local may switch the check off. Only ever inside the emulator.
export const emulatorSkipsAppCheck = process.env.FUNCTIONS_EMULATOR === 'true'
  && process.env.EMULATOR_ALLOW_MISSING_APP_CHECK === 'true';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function reported<T extends (...args: any[]) => any>(name: string, handler: T): T {
  return (async (...args: Parameters<T>) => {
    try {
      const result = await handler(...args);
      // Awaited (a function's work after it answers may never run); counting never fails the call.
      await countCallable(name, args[1]).catch((e) => console.warn('Usage count failed', e));
      return result;
    } catch (e) {
      if (!(e instanceof functions.https.HttpsError)) await reportError(e, name);
      throw e;
    }
  }) as T;
}

// ---- Security: Platform-Wide Rate Limiting ----
// Per-user fixed windows in /users/{uid}/private/rateLimits { [action]: { count, windowStart } },
// counted in a Firestore transaction so the limit holds across instances and cold starts.
// Windows reset lazily on the next request (no CRON). The first block mirrors the canvas table;
// the rest are abuse guards for callables the table does not list.
export const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
const RATE_LIMITS = {
  createPost: { max: 5, windowMs: HOUR },
  createComment: { max: 3, windowMs: MINUTE },
  applyToCollab: { max: 10, windowMs: HOUR },
  eventRegistration: { max: 3, windowMs: MINUTE },
  feedback: { max: 3, windowMs: DAY },
  report: { max: 10, windowMs: HOUR },
  follow: { max: 30, windowMs: HOUR },
  projectMembership: { max: 10, windowMs: HOUR },
  submitProject: { max: 3, windowMs: DAY },
  submitEvent: { max: 5, windowMs: DAY },
  projectEdits: { max: 20, windowMs: HOUR }, // project / event edits, incl. roster changes
  updateProfile: { max: 20, windowMs: HOUR },

  eventCancellation: { max: 3, windowMs: MINUTE },
  claimUsername: { max: 3, windowMs: MINUTE },
  collabDecision: { max: 10, windowMs: MINUTE },
  checkIn: { max: 60, windowMs: MINUTE },
  telegramLink: { max: 10, windowMs: HOUR },
  usage: { max: 240, windowMs: HOUR }, // the app sends about two batches a minute while open
  initAccount: { max: 10, windowMs: MINUTE },
  accountDeletion: { max: 5, windowMs: DAY }, // request + restore
  acceptTerms: { max: 10, windowMs: HOUR },
  postEdits: { max: 20, windowMs: HOUR }, // editPost, closeCollab
  waitlistLookup: { max: 60, windowMs: MINUTE },
  rateEvent: { max: 10, windowMs: HOUR },
  insights: { max: 60, windowMs: HOUR }, // getEventInsights / getProjectInsights read whole attendee lists
  contactRequest: { max: 10, windowMs: DAY },
  contactResponse: { max: 60, windowMs: HOUR }, // accept, decline, withdraw, remove
  block: { max: 30, windowMs: HOUR },
  peopleSearch: { max: 60, windowMs: MINUTE }, // findPeople, getRelationship, listContacts
  eventGoing: { max: 60, windowMs: MINUTE }, // getEventGoing, getEventsGoing (event cards)
  eventInvite: { max: 30, windowMs: HOUR }, // eventInvites: listing who you can invite, sending invites
  clubSuggestions: { max: 20, windowMs: HOUR }, // suggestClubs (the app keeps the answer for a day)
  eventGuest: { max: 10, windowMs: HOUR }, // setEventGuest
  teamAction: { max: 60, windowMs: HOUR }, // eventTeam: create, invite, answer, leave, register
  activityRecord: { max: 30, windowMs: HOUR }, // getActivityRecord reads a student's whole history
  eventPhotos: { max: 30, windowMs: HOUR }, // addEventPhoto, deleteEventPhoto
  doorCheckIn: { max: 10, windowMs: MINUTE }, // a student scanning the door QR (retries included)
  attendeeList: { max: 300, windowMs: HOUR }, // getEventAttendees: reloaded after each action at the door
};
type RateLimitAction = keyof typeof RATE_LIMITS;

// "Try again in 40 seconds / 3 minutes / 2 hours" (rounded up), with the wait for the app.
function waitError(retryAfterSeconds: number) {
  const [key, n] = retryAfterSeconds < 90 ? ['tooFastSeconds', retryAfterSeconds] as const
    : retryAfterSeconds < 90 * 60 ? ['tooFastMinutes', Math.ceil(retryAfterSeconds / 60)] as const
    : ['tooFastHours', Math.ceil(retryAfterSeconds / 3600)] as const;
  return userError('resource-exhausted', key, { n }, { retryAfterSeconds });
}

export async function enforceRateLimit(uid: string, action: RateLimitAction) {
  const { max, windowMs } = RATE_LIMITS[action];
  const ref = db.doc(`users/${uid}/private/rateLimits`);
  await db.runTransaction(async (t) => {
    const entry = (await t.get(ref)).data()?.[action];
    const now = Date.now();
    const windowStartMs: number = entry?.windowStart?.toMillis?.() ?? 0;
    const inWindow = now - windowStartMs < windowMs;
    const count: number = inWindow ? (entry?.count ?? 0) : 0;
    if (count >= max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((windowStartMs + windowMs - now) / 1000));
      throw waitError(retryAfterSeconds);
    }
    t.set(ref, {
      [action]: { count: count + 1, windowStart: inWindow ? entry.windowStart : Timestamp.fromMillis(now) },
    }, { merge: true });
  });
}
export const millis = (v: unknown): number | null =>
  (v as { toMillis?: () => number } | null)?.toMillis?.() ?? null;

// ---- Usage analytics (first-party, admins only) ----
// What admins see in Admin > Usage, without tracking anyone across the web: per Tashkent day,
// usageDaily/{day} counts active students, page views by page type (never ids or content), feature
// use (successful callables) and the language students use. usageUsers/{uid} keeps only the last
// active day and the day of a few sign-up milestones. Admins (SuperAdmin) aren't counted. Neither
// collection is readable by clients; both go when an account is purged.
export const usageDayKey = (ms = Date.now()) => new Date(ms + 5 * 60 * 60 * 1000).toISOString().slice(0, 10);
const USAGE_MILESTONES: Record<string, string> = {
  initAccount: 'accountCreated', claimUsername: 'usernameClaimed', joinEvent: 'firstEvent',
  createPost: 'firstPost', joinProject: 'firstProjectRequest',
  createTelegramLink: 'telegramStarted',
};
// Calls that are only reads or bookkeeping, not something a student chose to do.
const USAGE_SKIP = new Set(['logUsage', 'getWaitlistPositions', 'getTelegramLoginUrl']);

async function countCallable(name: string, context: unknown) {
  const ctx = context as functions.https.CallableContext | undefined;
  if (!ctx || typeof ctx !== 'object' || !('rawRequest' in ctx)) return; // triggers and schedules
  if (!ctx.auth || ctx.auth.token.role === 'SuperAdmin' || name.startsWith('admin') || USAGE_SKIP.has(name)) return;
  const day = usageDayKey();
  const writes: Promise<unknown>[] = [
    db.doc(`usageDaily/${day}`).set({ day, actions: { [name]: FieldValue.increment(1) } }, { merge: true }),
  ];
  const milestone = USAGE_MILESTONES[name];
  if (milestone) {
    const ref = db.doc(`usageUsers/${ctx.auth.uid}`);
    writes.push(db.runTransaction(async (t) => {
      const doc = await t.get(ref);
      if (!doc.data()?.milestones?.[milestone]) t.set(ref, { milestones: { [milestone]: day } }, { merge: true });
    }));
  }
  await Promise.all(writes);
}

// ---- Shared guard for write callables: App Check + auth + suspension (claim AND public doc) ----
export async function requireActiveCaller(
  context: functions.https.CallableContext,
  { allowPendingDeletion = false } = {},
): Promise<string> {
  if (!context.app && !emulatorSkipsAppCheck) {
    throw new functions.https.HttpsError('failed-precondition', 'The function must be called from an App Check verified app.');
  }
  if (!context.auth) {
    throw userError('unauthenticated', 'signIn');
  }
  const uid = context.auth.uid;
  if (context.auth.token.suspended === true) {
    throw userError('permission-denied', 'suspended');
  }
  const userSnap = await db.collection('users').doc(uid).get();
  const userData = userSnap.data() || {};
  if (userData.isSuspended || userData.isDeleted || (userData.isPendingDeletion && !allowPendingDeletion)) {
    throw userError('permission-denied', 'accountUnavailable');
  }
  return uid;
}

// Writing anything other students see (posts, replies, chat, applications, submissions) needs a
// confirmed email address, so throwaway accounts can't post. Google sign-ins are verified already.
// The ID token's claim can lag a verification by up to an hour, so a "no" is checked against the
// Auth record before refusing.
export async function requireVerifiedEmail(context: functions.https.CallableContext) {
  if (context.auth?.token.email_verified === true) return;
  if (context.auth && (await getAuth().getUser(context.auth.uid)).emailVerified) return;
  throw userError('permission-denied', 'verifyEmailFirst');
}

export function requireString(value: unknown, field: string, maxLength: number, required = true): string {
  if (value === undefined || value === null || value === '') {
    if (required) throw new functions.https.HttpsError('invalid-argument', `Missing ${field}.`);
    return '';
  }
  if (typeof value !== 'string' || value.length > maxLength) {
    throw new functions.https.HttpsError('invalid-argument', `Invalid ${field}.`);
  }
  return value.trim();
}

// A document ID from the client: a string without "/", so it can't point into another path (e.g.
// targetId "someone/private/account"), and not one Firestore refuses ("." / ".." / "__x__"). Every ID
// that goes into a document path is read with this, never with requireString.
export function isDocId(id: string): boolean {
  return !id.includes('/') && id !== '.' && id !== '..' && !/^__.*__$/.test(id);
}

export function requireDocId(value: unknown, field: string, maxLength = 128, required = true): string {
  const id = requireString(value, field, maxLength, required);
  if (id && !isDocId(id)) throw new functions.https.HttpsError('invalid-argument', `Invalid ${field}.`);
  return id;
}

export function requireStringArray(value: unknown, field: string, maxItems: number, maxLength: number): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > maxItems
      || value.some((v) => typeof v !== 'string' || v.length > maxLength)) {
    throw new functions.https.HttpsError('invalid-argument', `Invalid ${field}.`);
  }
  return value.map((v: string) => v.trim()).filter(Boolean);
}

export function requireBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') {
    throw new functions.https.HttpsError('invalid-argument', `Invalid ${field}.`);
  }
  return value;
}

// Notification preferences (/private/account notificationPrefs): a type that is turned off is not sent.
export type NotificationPref = 'eventReminders' | 'applicationUpdates' | 'collabRequests' | 'mentions' | 'comments' | 'contacts' | 'clubNews' | 'invites';
export const accountRef = (uid: string) => db.doc(`users/${uid}/private/account`);
export const prefAllows = (account: FirebaseFirestore.DocumentSnapshot | undefined, pref: NotificationPref) =>
  account?.data()?.notificationPrefs?.[pref] !== false;

// Standard notification shape (Notification Data Schema): server-created, 90-day TTL via expireAt.
export function notificationDoc(fields: { receiverId: string; senderId: string; type: string; linkUrl?: string } & NoteText) {
  return {
    ...fields,
    linkUrl: fields.linkUrl || null,
    isRead: false,
    createdAt: FieldValue.serverTimestamp(),
    expireAt: Timestamp.fromDate(new Date(Date.now() + 90 * 24 * 60 * 60 * 1000)),
  };
}

// Fan-out writes in batches of 400 (Firestore caps a batch at 500 operations).
export async function commitInChunks(ops: Array<(batch: FirebaseFirestore.WriteBatch) => void>) {
  for (let i = 0; i < ops.length; i += 400) {
    const batch = db.batch();
    ops.slice(i, i + 400).forEach((op) => op(batch));
    await batch.commit();
  }
}

export async function requireLeader(projectId: string, uid: string) {
  const memberSnap = await db.doc(`projects/${projectId}/members/${uid}`).get();
  if (!memberSnap.exists || memberSnap.data()?.role !== 'Leader') {
    throw userError('permission-denied', 'leadersOnly');
  }
}

// The role in a sign-in token can be up to an hour old: someone removed as SuperAdmin keeps a token
// that says SuperAdmin until it refreshes (revoking their sessions doesn't change the token they
// already hold). So admin powers are checked against the Auth record itself, which changes at once.
// The token is checked first, so nobody else costs an Auth lookup.
export async function isLiveSuperAdmin(context: functions.https.CallableContext | undefined): Promise<boolean> {
  if (!context?.auth || context.auth.token.role !== 'SuperAdmin') return false;
  const user = await getAuth().getUser(context.auth.uid).catch(() => null);
  return !!user && !user.disabled && user.customClaims?.role === 'SuperAdmin' && user.customClaims?.suspended !== true;
}

export async function requireSuperAdmin(context: functions.https.CallableContext): Promise<string> {
  if (!context.app && !emulatorSkipsAppCheck) {
    throw new functions.https.HttpsError('failed-precondition', 'The function must be called from an App Check verified app.');
  }
  if (!context.auth) throw userError('unauthenticated', 'signIn');
  if (!(await isLiveSuperAdmin(context))) {
    throw new functions.https.HttpsError('permission-denied', 'SuperAdmin only.');
  }
  return context.auth.uid;
}

// Monitoring & Observability, 4. Audit Logging: { adminId, action, targetId, targetType, timestamp, metadata },
// SuperAdmin-readable, retained 1 year (TTL on expireAt).
export async function writeAudit(adminId: string, action: string, targetType: string, targetId: string, metadata: Record<string, unknown> = {}) {
  await db.collection('auditLog').add({
    adminId, action, targetType, targetId, metadata,
    timestamp: FieldValue.serverTimestamp(),
    expireAt: Timestamp.fromMillis(Date.now() + 365 * 24 * 3600e3),
  });
}

export async function projectLeaderIds(projectId: string): Promise<string[]> {
  const snap = await db.collection(`projects/${projectId}/members`).where('role', '==', 'Leader').get();
  return snap.docs.map((d) => d.id);
}

// A club's new event, to its followers and members (not whoever made it), as each one's "New events
// from clubs I follow" setting allows. A weekly series is announced once.
export async function notifyClubAudience(projectId: string, eventId: string, title: string, excludeUid?: string) {
  const projectRef = db.collection('projects').doc(projectId);
  const [project, followers, members] = await Promise.all([
    projectRef.get(), projectRef.collection('followers').select().get(), projectRef.collection('members').select().get(),
  ]);
  const uids = [...new Set([...followers.docs, ...members.docs].map((d) => d.id))].filter((u) => u !== excludeUid);
  const allowed: string[] = [];
  for (let i = 0; i < uids.length; i += 300) {
    const chunk = uids.slice(i, i + 300);
    const accounts = await db.getAll(...chunk.map((u) => accountRef(u)));
    chunk.forEach((u, j) => { if (prefAllows(accounts[j], 'clubNews')) allowed.push(u); });
  }
  if (!allowed.length) return;
  await notifyMany(allowed, {
    senderId: projectId, type: 'NewClubEvent',
    ...noteText('newClubEvent', { club: String(project.data()?.name || ''), title }),
    linkUrl: `/events/${eventId}`,
  });
}

export async function notifyMany(receiverIds: string[], fields: { senderId: string; type: string; linkUrl?: string } & NoteText) {
  await commitInChunks([...new Set(receiverIds)].map((receiverId) => (b: FirebaseFirestore.WriteBatch) =>
    b.set(db.collection('notifications').doc(), notificationDoc({ receiverId, ...fields }))));
}
