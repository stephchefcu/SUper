// SU's rules, on SUper's data: clubs, events, sign-up and waitlist, the channel check, live-QR
// check-in and a student's attendance numbers. The chat and the Mini App (su.ts) only show them.
//
// Stored as SUper's own records, marked as SU's so the bot shows only what was made through it:
// - clubs: projects/{id} with su: true (official, approved);
// - events: events/{id} with su: true, approved at once; check-in mode in suCheckin ('auto' opens
//   30 min before the start and closes 30 min after the end; 'open' / 'closed' by hand); the QR's
//   secret in events/{id}/private/su; the channel post in suPost;
// - sign-ups and check-ins: events/{id}/attendees/{uid} (Registered, Waitlisted, CheckedIn; someone
//   who just comes is CheckedIn with fan: true), counted in registeredCount / waitlistCount /
//   checkedInCount as SUper does;
// - club leaders: projects/{id}/members/{uid} with role 'Leader', as in SUper; invited by a link
//   (suInvites/{token} → the club, server only; the club's current token in projects/{id}/private/su,
//   which only its leaders and admins can read, never on the club itself);
// - club requests: suClubRequests/{id} (server only): a student asks to start a club, an SU admin
//   approves (the club is made and the student becomes its leader) or declines;
// - branches: SUper's list (settings/global.branches), added and retired as in Admin → Settings;
// - what someone is in the middle of (a scan waiting for "I came", a new event): suState/{uid}
//   (server only);
// - for the reports: suJoins/{uid} when someone joined the channel after the bot asked, and
//   suReports/{week or month} once that report has been sent (both server only);
// - SU admins: SUper's SuperAdmins, plus anyone in suAdmins/{uid} (server only), made an SU admin in
//   the Mini App. That gives the bot's admin powers only (every club, event, branch and request),
//   none of the website's.
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { AsyncLocalStorage } from 'async_hooks';
import * as crypto from 'crypto';
import { accountRef, commitInChunks, DAY, db, HOUR, millis, MINUTE, writeAudit } from './core';
import { forgetBranches } from './people';
import { telegramApi } from './telegram-api';

// ---- settings ----
export const CODE_STEP_MS = 30_000; // the QR changes every 30 seconds
const CODE_WINDOWS = 4; // a scanned code counts for about 2 minutes (slow scans, clocks a little off)
export const SCAN_VALID_MS = 10 * MINUTE; // "I came" must follow the scan within 10 minutes
export const CHECKIN_BEFORE_MS = 30 * MINUTE;
export const CHECKIN_AFTER_MS = 30 * MINUTE;
// The channel students join before signing up or being counted (a test channel while testing).
export const SU_CHANNEL = process.env.SU_CHANNEL || '@SATashkent_SU';
// A private channel has no public name: SU_CHANNEL is then its id and SU_CHANNEL_URL its invite link.
export const channelUrl = () => process.env.SU_CHANNEL_URL || (SU_CHANNEL.startsWith('@') ? `https://t.me/${SU_CHANNEL.slice(1)}` : 'https://t.me/');
const DEFAULT_BRANCHES = ['Drujba', 'Shahriston', 'Chilanzar', 'Andijan', 'Bukhara', 'Fergana'];
export const OTHER_BRANCH = 'Other / online';

/** The bot's @username (asked from Telegram once, so a dev bot's links point at the dev bot). */
let botName: string | null = null;
export async function botUsername() {
  if (botName) return botName;
  const r = await telegramApi('getMe', {});
  botName = (r.result as { username?: string } | undefined)?.username || process.env.TELEGRAM_BOT_USERNAME || 'super_satashkent_bot';
  return botName;
}

// ---- Tashkent time (UTC+5 all year) ----
const TZ_OFFSET = 5 * HOUR;
const WEEK = 7 * DAY;
const local = (ms: number) => {
  const d = new Date(ms + TZ_OFFSET);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), dow: d.getUTCDay(), h: d.getUTCHours(), mi: d.getUTCMinutes() };
};
const dayStart = (y: number, m: number, d: number) => Date.UTC(y, m, d) - TZ_OFFSET;
export const weekStart = (ms: number) => { const p = local(ms); return dayStart(p.y, p.m, p.d - ((p.dow + 6) % 7)); };
export const monthStart = (ms: number) => { const p = local(ms); return dayStart(p.y, p.m, 1); };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');
/** "14:00" */
export const fmtTime = (ms: number) => { const p = local(ms); return `${pad(p.h)}:${pad(p.mi)}`; };
/** The next Sunday at hh:mm, Tashkent time (today if it's Sunday and that time hasn't passed). SU events are on Sundays. */
export function nextSunday(hh = 14, mm = 0, now = Date.now()) {
  const p = local(now);
  let at = dayStart(p.y, p.m, p.d + ((7 - p.dow) % 7)) + hh * 3_600_000 + mm * MINUTE;
  if (at <= now) at += WEEK;
  return at;
}
export const fmtDay = (ms: number) => { const p = local(ms); return `${DAYS[p.dow]} ${p.d} ${MONTHS[p.m]}`; };
/** "Sat, 6 Dec · 14:00" */
export const fmtWhen = (ms: number) => { const p = local(ms); return `${DAYS[p.dow]}, ${p.d} ${MONTHS[p.m]} · ${fmtTime(ms)}`; };
/** "2026-12-06 14:00" (for the CSV) */
export const fmtStamp = (ms: number | null) => (ms ? `${new Date(ms + TZ_OFFSET).toISOString().slice(0, 16).replace('T', ' ')}` : '');
/** "2026-12-06 14:00" or "2026-12-06T14:00" in Tashkent time → millis, or null. */
export function parseLocal(text: unknown): number | null {
  const m = /^\s*(\d{4})-(\d{1,2})-(\d{1,2})[ T]+(\d{1,2}):(\d{2})\s*$/.exec(String(text ?? ''));
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const ms = Date.UTC(y, mo - 1, d, h, mi) - TZ_OFFSET;
  const back = local(ms); // 31 February rolls into March: refuse it
  return back.d === d && back.m === mo - 1 ? ms : null;
}

// ---- the live code: 6 digits for each 30-second window, like an authenticator app ----
function codeAt(secret: string, step: number) {
  const h = crypto.createHmac('sha256', secret).update(String(step)).digest();
  return String(h.readUInt32BE(0) % 1_000_000).padStart(6, '0');
}
export function liveCode(secret: string, now = Date.now()) {
  const step = Math.floor(now / CODE_STEP_MS);
  return { code: codeAt(secret, step), leftMs: (step + 1) * CODE_STEP_MS - now };
}
export function tokenOk(secret: string, token: string, now = Date.now()) {
  if (!/^\d{6}$/.test(token)) return false;
  const step = Math.floor(now / CODE_STEP_MS);
  for (let k = 0; k < CODE_WINDOWS; k++) {
    if (crypto.timingSafeEqual(Buffer.from(codeAt(secret, step - k)), Buffer.from(token))) return true;
  }
  return false;
}
/** The key in the projector page's address, so only an organizer's link shows the code. */
export const screenKey = (secret: string) => crypto.createHmac('sha256', secret).update('screen').digest('hex').slice(0, 20);
export const eventSecret = async (eventId: string) => String((await db.doc(`events/${eventId}/private/su`).get()).data()?.secret || '');

// The QR's link: c<event id>_<code>. Opens the bot's chat, or the Mini App straight away once the
// bot has a main Mini App in BotFather (SU_QR_OPENS_APP=on).
export const scanParam = (eventId: string, code: string) => `c${eventId}_${code}`;
export function parseScan(param: unknown) {
  const m = /^c([A-Za-z0-9]{20})_(\d{6})$/.exec(String(param ?? ''));
  return m ? { eventId: m[1], token: m[2] } : null;
}
export async function scanLink(eventId: string, secret: string, now = Date.now()) {
  const p = scanParam(eventId, liveCode(secret, now).code);
  return `https://t.me/${await botUsername()}?${process.env.SU_QR_OPENS_APP === 'on' ? 'startapp' : 'start'}=${p}`;
}
export const signUpLink = async (eventId: string) => `https://t.me/${await botUsername()}?start=r${eventId}`;

// ---- people and roles ----
// SU admins: SUper's SuperAdmins and the people made SU admins in the Mini App (suAdmins/{uid}).
// Everything in SU. Club leaders: their own clubs' events.
//
// One message, tap or Mini App call asks for the same person's role several times (may they be here,
// may they touch this event, which buttons do they get), so within it the answer is looked up once.
// Never kept longer: a role taken away counts from the next tap.
const asked = new AsyncLocalStorage<Map<string, Promise<unknown>>>();
export const inOneRequest = <R>(run: () => Promise<R>) => asked.run(new Map(), run);
function once<R>(key: string, load: () => Promise<R>): Promise<R> {
  const seen = asked.getStore();
  if (!seen) return load();
  if (!seen.has(key)) seen.set(key, load());
  return seen.get(key) as Promise<R>;
}
/** After a change to clubs or their leaders: the rest of this request looks again. */
const forgetRoles = () => asked.getStore()?.clear();
export type Role = 'admin' | 'leader' | 'student';
export const isWebsiteAdmin = async (uid: string) =>
  (await getAuth().getUser(uid).catch(() => null))?.customClaims?.role === 'SuperAdmin';
export const isSuAdmin = async (uid: string) => (await db.doc(`suAdmins/${uid}`).get()).exists;
export const isAdmin = (uid: string) => once(`admin:${uid}`, async () => {
  const website = isWebsiteAdmin(uid); // asked at the same time (it never fails)
  return (await isSuAdmin(uid)) || website;
});
/** The SU clubs someone leads. */
export const ledClubs = (uid: string): Promise<Club[]> => once(`led:${uid}`, async () => {
  const memberships = await db.collectionGroup('members').where('userId', '==', uid).get();
  const refs = memberships.docs.filter((d) => d.data().role === 'Leader').map((d) => d.ref.parent.parent!);
  const docs = refs.length ? await db.getAll(...refs) : [];
  return docs.filter((c) => c.exists && c.data()?.su === true && !c.data()?.archivedAt)
    .map((c) => ({ id: c.id, name: String(c.data()?.name || '') })).sort((a, b) => a.name.localeCompare(b.name));
});
export async function roleOf(uid: string): Promise<Role> {
  const [admin, led] = await Promise.all([isAdmin(uid), ledClubs(uid)]);
  return admin ? 'admin' : led.length ? 'leader' : 'student';
}
export const isOrganizer = async (uid: string) => (await roleOf(uid)) !== 'student';
/** Clubs someone may make events for: every club for admins, their own for leaders. */
export async function clubsFor(uid: string): Promise<Club[]> {
  return (await isAdmin(uid)) ? clubs() : ledClubs(uid);
}
/** The chat to message someone in (their Telegram, linked to their account). */
export async function chatsOf(uids: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!uids.length) return out;
  const accounts = await db.getAll(...uids.map((u) => accountRef(u)));
  accounts.forEach((a, i) => { const id = a.data()?.telegram?.chatId; if (Number.isInteger(id)) out.set(uids[i], id); });
  return out;
}

// ---- branches (SUper's list: settings/global.branches) ----
export async function branches(): Promise<string[]> {
  const list = (await db.doc('settings/global').get()).data()?.branches;
  return Array.isArray(list) && list.length ? list.map(String) : DEFAULT_BRANCHES;
}

// ---- clubs ----
export type Club = { id: string; name: string };
export async function clubs(): Promise<Club[]> {
  const snap = await db.collection('projects').where('su', '==', true).get();
  return snap.docs.filter((d) => !d.data().archivedAt).map((d) => ({ id: d.id, name: String(d.data().name || '') }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
/** The club with this name (any case), made if it doesn't exist yet. For SU admins: a club of that name
 *  that was archived is opened again (reopened: true), so nobody ends up with a club no list shows. */
export async function ensureClub(name: string, uid: string): Promise<Club & { reopened?: boolean }> {
  const nameKey = name.toLowerCase();
  const found = (await db.collection('projects').where('su', '==', true).where('nameKey', '==', nameKey).get()).docs;
  const club = found.find((d) => !d.data().archivedAt) || found[0];
  if (club) {
    const it = { id: club.id, name: String(club.data().name) };
    if (!club.data().archivedAt) return it;
    await club.ref.update({
      approvalStatus: 'Approved', archivedAt: null, archivedBy: null,
      archivedReason: FieldValue.delete(), archivedFromStatus: FieldValue.delete(),
    });
    await dropInvite(club.id); // links sent before it was archived
    forgetRoles();
    await writeAudit(uid, 'reopenSuClub', 'project', club.id, { name: it.name });
    return { ...it, reopened: true };
  }
  const ref = db.collection('projects').doc();
  // The fields of a club made in SUper (submitProject): an official, approved club.
  await ref.set({
    name, nameKey, description: '', category: 'Club', logoUrl: null, coverImageUrl: null, socialLinks: [],
    isRecruiting: false, openRoles: [], leaderCount: 0, memberCount: 0, followerCount: 0, archivedAt: null, archivedBy: null,
    clubType: 'official', branch: null, joinPolicy: 'invite', joinQuestions: [],
    approvalStatus: 'Approved', approvedAt: FieldValue.serverTimestamp(), su: true,
    createdBy: uid, createdAt: FieldValue.serverTimestamp(),
  });
  return { id: ref.id, name };
}

/** The host of SU's own events (open to everyone, not a club's): one "Student Union" project, made once.
 *  It isn't an SU club (no su flag), so it never shows in the club lists and has no leaders; SU admins run its events. */
export async function suHost(uid: string): Promise<Club> {
  const found = await db.collection('projects').where('suHost', '==', true).limit(1).get();
  if (!found.empty) return { id: found.docs[0].id, name: String(found.docs[0].data().name) };
  const ref = db.collection('projects').doc();
  await ref.set({
    name: 'Student Union', nameKey: 'student union', description: 'Student Union | SATashkent events, open to everyone.', category: 'Club',
    logoUrl: null, coverImageUrl: null, socialLinks: [], isRecruiting: false, openRoles: [], leaderCount: 0, memberCount: 0, followerCount: 0,
    archivedAt: null, archivedBy: null, clubType: 'official', branch: null, joinPolicy: 'invite', joinQuestions: [],
    approvalStatus: 'Approved', approvedAt: FieldValue.serverTimestamp(), suHost: true,
    createdBy: uid, createdAt: FieldValue.serverTimestamp(),
  });
  return { id: ref.id, name: 'Student Union' };
}

// Branches: added and retired like SUper's Admin → Settings (never deleted, so old events keep theirs).
export async function changeBranch(adminId: string, action: 'add' | 'retire', name: string): Promise<'done' | 'exists' | 'missing'> {
  const ref = db.doc('settings/global');
  const result = await db.runTransaction(async (t) => {
    const current = (await t.get(ref)).data() || {};
    const active: string[] = Array.isArray(current.branches) && current.branches.length ? [...current.branches] : [...DEFAULT_BRANCHES];
    const retired: string[] = [...(current.retired?.branches || [])];
    const has = (list: string[]) => list.find((b) => b.toLowerCase() === name.toLowerCase());
    if (action === 'add') {
      if (has(active)) return 'exists' as const;
      const old = has(retired);
      if (old) retired.splice(retired.indexOf(old), 1);
      active.push(old || name);
    } else {
      const found = has(active);
      if (!found) return 'missing' as const;
      active.splice(active.indexOf(found), 1);
      retired.push(found);
    }
    t.set(ref, { branches: active, retired: { ...(current.retired || {}), branches: retired } }, { merge: true });
    return 'done' as const;
  });
  if (result === 'done') {
    forgetBranches();
    await writeAudit(adminId, action === 'add' ? 'addTaxonomy' : 'retireTaxonomy', 'taxonomy', 'branches', { value: name, via: 'su' });
  }
  return result;
}

/** A short tag of a branch name, so a Remove button acts only on the branch it was shown for. */
export const branchTag = (name: string) => crypto.createHash('sha256').update(name).digest('hex').slice(0, 8);
export const removeLabel = (name: string) => `✖ Remove ${name}`.slice(0, 60);

// ---- club leaders ----
/** An SU club by its id. Archived clubs don't count, as in the lists. */
export async function getClub(id: string): Promise<Club | null> {
  if (!/^[A-Za-z0-9]{20}$/.test(id)) return null;
  const d = await db.collection('projects').doc(id).get();
  return d.exists && d.data()?.su === true && !d.data()?.archivedAt ? { id: d.id, name: String(d.data()?.name || '') } : null;
}
export async function leadersOf(clubId: string) {
  const members = await db.collection(`projects/${clubId}/members`).where('role', '==', 'Leader').get();
  const ids = members.docs.map((d) => d.id);
  if (!ids.length) return [];
  const [profiles, accounts] = await Promise.all([db.getAll(...ids.map((u) => db.collection('users').doc(u))), db.getAll(...ids.map((u) => accountRef(u)))]);
  return ids.map((uid, i) => ({ uid, name: String(profiles[i].data()?.fullName || 'Leader'), username: accounts[i].data()?.telegram?.username || null }));
}
/** The club's leader invite token, made the first time (or a new one, which makes the old link stop working). */
export async function inviteToken(clubId: string, uid: string, fresh = false) {
  const ref = db.doc(`projects/${clubId}/private/su`);
  const current = (await ref.get()).data()?.invite as string | undefined;
  if (current && !fresh) return current;
  const token = crypto.randomBytes(9).toString('base64url');
  const batch = db.batch();
  if (current) batch.delete(db.collection('suInvites').doc(current));
  batch.set(db.collection('suInvites').doc(token), { clubId, createdBy: uid, createdAt: FieldValue.serverTimestamp() });
  batch.set(ref, { invite: token }, { merge: true });
  await batch.commit();
  return token;
}
/** The club's leader invite link stops working; the next "Invite a leader" makes a new one. */
export async function dropInvite(clubId: string) {
  const ref = db.doc(`projects/${clubId}/private/su`);
  const current = (await ref.get()).data()?.invite as string | undefined;
  if (!current) return;
  const batch = db.batch();
  batch.delete(db.collection('suInvites').doc(current));
  batch.update(ref, { invite: FieldValue.delete() });
  await batch.commit();
}
export const inviteLink = async (token: string) => `https://t.me/${await botUsername()}?start=lead_${token}`;
/** Someone opened a leader invite link: they become a leader of the club. Returns the club and who invited them. */
export async function acceptInvite(uid: string, token: string): Promise<{ club: Club; invitedBy: string } | null> {
  if (!/^[A-Za-z0-9_-]{12}$/.test(token)) return null;
  const invite = (await db.collection('suInvites').doc(token).get()).data();
  const club = invite ? await getClub(String(invite.clubId)) : null;
  if (!invite || !club) return null;
  await addLeader(club.id, uid);
  return { club, invitedBy: String(invite.createdBy || '') };
}
/** Makes someone a leader of a club (SUper's titles: the first leader is its President, later ones Officers). */
export async function addLeader(clubId: string, uid: string) {
  const member = db.doc(`projects/${clubId}/members/${uid}`);
  const was = (await member.get()).data();
  if (was?.role === 'Leader') return;
  const first = (await db.collection(`projects/${clubId}/members`).where('role', '==', 'Leader').limit(1).get()).empty;
  await member.set({ userId: uid, projectId: clubId, role: 'Leader', officerTitle: first ? 'President' : 'Officer', joinedAt: was?.joinedAt || FieldValue.serverTimestamp() }, { merge: true });
  forgetRoles();
}

// ---- club requests: a student asks to start a club; an SU admin approves or declines ----
export type ClubRequest = { id: string; uid: string; name: string; about: string; status: 'pending' | 'approved' | 'declined'; decidedBy: string | null };
const toRequest = (d: FirebaseFirestore.DocumentSnapshot): ClubRequest | null => {
  const x = d.data();
  return x ? { id: d.id, uid: String(x.uid), name: String(x.name), about: String(x.about || ''), status: x.status, decidedBy: x.decidedBy || null } : null;
};
export async function pendingRequestOf(uid: string) {
  const snap = await db.collection('suClubRequests').where('uid', '==', uid).where('status', '==', 'pending').limit(1).get();
  return snap.empty ? null : toRequest(snap.docs[0]);
}
export async function pendingRequests() {
  const snap = await db.collection('suClubRequests').where('status', '==', 'pending').limit(20).get();
  return snap.docs.map(toRequest).filter((r): r is ClubRequest => !!r);
}
export const findClub = async (name: string) => (await clubs()).find((c) => c.name.toLowerCase() === name.toLowerCase()) || null;
export async function requestClub(uid: string, name: string, about: string): Promise<ClubRequest | { error: 'pending' | 'exists'; name: string }> {
  const pending = await pendingRequestOf(uid);
  if (pending) return { error: 'pending', name: pending.name };
  const existing = await findClub(name);
  if (existing) return { error: 'exists', name: existing.name };
  const ref = db.collection('suClubRequests').doc();
  await ref.set({ uid, name, about, status: 'pending', createdAt: FieldValue.serverTimestamp(), decidedBy: null, decidedAt: null });
  return { id: ref.id, uid, name, about, status: 'pending', decidedBy: null };
}
/** An SU admin's answer. Approving makes the club (or uses one of the same name) and its leader. */
export async function decideRequest(adminId: string, id: string, approve: boolean): Promise<{ request: ClubRequest; club?: Club; already?: boolean; taken?: Club } | null> {
  if (!/^[A-Za-z0-9]{20}$/.test(id)) return null;
  const ref = db.collection('suClubRequests').doc(id);
  // A club of that name made since the request: never make the student its leader by accident.
  if (approve) {
    const r = toRequest(await ref.get());
    const taken = r && r.status === 'pending' ? await findClub(r.name) : null;
    if (r && taken) return { request: r, taken };
  }
  const result = await db.runTransaction(async (t) => {
    const r = toRequest(await t.get(ref));
    if (!r) return null;
    if (r.status !== 'pending') return { request: r, already: true };
    t.update(ref, { status: approve ? 'approved' : 'declined', decidedBy: adminId, decidedAt: FieldValue.serverTimestamp() });
    return { request: { ...r, status: approve ? 'approved' as const : 'declined' as const, decidedBy: adminId } };
  });
  if (!result || result.already || !approve) return result;
  const club = await ensureClub(result.request.name, adminId);
  await addLeader(club.id, result.request.uid);
  await writeAudit(adminId, 'approveSuClub', 'project', club.id, { requestedBy: result.request.uid });
  return { ...result, club };
}
/** SU admins: SUper's SuperAdmins and the people made SU admins in the Mini App. */
export async function adminIds() {
  const out = new Set<string>();
  let page: string | undefined;
  do {
    const r = await getAuth().listUsers(1000, page);
    r.users.filter((u) => u.customClaims?.role === 'SuperAdmin').forEach((u) => out.add(u.uid));
    page = r.pageToken;
  } while (page);
  (await db.collection('suAdmins').get()).docs.forEach((d) => out.add(d.id));
  return [...out];
}

// ---- people (SU admins, in the Mini App): everyone who uses the bot, and who is an SU admin ----
export const PEOPLE_PAGE = 50;
export type Person = { uid: string; name: string; username: string | null; joinedAt: number | null; admin: 'website' | 'su' | null };
// Website admins and SU admins among some people.
async function adminKinds(uids: string[]) {
  const kinds = new Map<string, 'website' | 'su'>();
  if (!uids.length) return kinds;
  const [su, auth] = await Promise.all([
    db.getAll(...uids.map((u) => db.doc(`suAdmins/${u}`))),
    getAuth().getUsers(uids.map((uid) => ({ uid }))),
  ]);
  su.forEach((d) => { if (d.exists) kinds.set(d.id, 'su'); });
  auth.users.forEach((u) => { if (u.customClaims?.role === 'SuperAdmin') kinds.set(u.uid, 'website'); });
  return kinds;
}
async function peopleRows(entries: { uid: string; joinedAt: number | null }[]): Promise<Person[]> {
  const uids = entries.map((e) => e.uid);
  if (!uids.length) return [];
  const [profiles, accounts, kinds] = await Promise.all([
    db.getAll(...uids.map((u) => db.collection('users').doc(u))),
    db.getAll(...uids.map((u) => accountRef(u))),
    adminKinds(uids),
  ]);
  return entries.flatMap((e, i) => {
    const p = profiles[i].data();
    if (!p || p.isDeleted) return [];
    return [{ uid: e.uid, name: String(p.fullName || 'Student'), username: accounts[i].data()?.telegram?.username || null, joinedAt: e.joinedAt, admin: kinds.get(e.uid) || null }];
  });
}
// The words of a search, built like the profiles' searchTerms (lowercase, accents stripped).
const searchWords = (q: string) => q.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w.slice(0, 15));
/**
 * Everyone who uses the bot (a Telegram chat linked to their account), newest first, a page at a
 * time; or, with `q`, the bot users whose name or SUper username starts with those words.
 */
export async function listPeople(q: string, after: string | null): Promise<{ people: Person[]; next: string | null }> {
  const words = searchWords(q);
  if (words.length) {
    const snap = await db.collection('users').where('searchTerms', 'array-contains', words[0]).limit(PEOPLE_PAGE).get();
    const matches = snap.docs.filter((d) => {
      const terms: unknown = d.data().searchTerms;
      return Array.isArray(terms) && words.every((w) => terms.includes(w));
    });
    const accounts = matches.length ? await db.getAll(...matches.map((d) => accountRef(d.id))) : [];
    const users = matches.flatMap((d, i) => {
      const tg = accounts[i].data()?.telegram;
      return tg?.chatId ? [{ uid: d.id, joinedAt: millis(tg.linkedAt) ?? null }] : [];
    });
    return { people: await peopleRows(users), next: null };
  }
  let query = db.collection('telegramChats').orderBy('linkedAt', 'desc').limit(PEOPLE_PAGE);
  if (after) {
    const last = /^\d{1,20}$/.test(after) ? await db.collection('telegramChats').doc(after).get() : null;
    if (last?.exists) query = query.startAfter(last);
  }
  const snap = await query.get();
  const chats = snap.docs.filter((d) => typeof d.data().uid === 'string');
  const people = await peopleRows(chats.map((d) => ({ uid: String(d.data().uid), joinedAt: millis(d.data().linkedAt) ?? null })));
  return { people, next: snap.size === PEOPLE_PAGE ? snap.docs[snap.size - 1].id : null };
}
/** One bot user for the Mini App's person screen; null when they don't use the bot. */
export async function personInfo(uid: string) {
  const [profile, account] = await Promise.all([db.collection('users').doc(uid).get(), accountRef(uid).get()]);
  const tg = account.data()?.telegram;
  if (!profile.exists || profile.data()?.isDeleted || !tg?.chatId) return null;
  const [kinds, clubs, stats] = await Promise.all([adminKinds([uid]), ledClubs(uid), statsFor(uid)]);
  return {
    uid, name: String(profile.data()?.fullName || 'Student'), username: tg.username || null,
    joinedAt: millis(tg.linkedAt) ?? null, suspended: profile.data()?.isSuspended === true,
    admin: kinds.get(uid) || null, clubs, checkins: stats.total, month: stats.month,
  };
}
/**
 * Makes someone an SU admin or takes it away. Website admins are SU admins anyway and are managed
 * on the website; nobody changes their own role (so the last SU admin can't lock everyone out).
 */
export async function setSuAdmin(by: string, uid: string, on: boolean): Promise<{ error: 'self' | 'website' | 'notFound' | 'suspended' } | { changed: boolean }> {
  if (uid === by) return { error: 'self' };
  const person = await personInfo(uid);
  if (!person) return { error: 'notFound' };
  if (person.admin === 'website') return { error: 'website' };
  if (on && person.suspended) return { error: 'suspended' };
  const ref = db.doc(`suAdmins/${uid}`);
  const changed = await db.runTransaction(async (t) => {
    const doc = await t.get(ref);
    if (doc.exists === on) return false;
    if (on) t.set(ref, { addedBy: by, addedAt: FieldValue.serverTimestamp() });
    else t.delete(ref);
    return true;
  });
  if (changed) await writeAudit(by, on ? 'addSuAdmin' : 'removeSuAdmin', 'user', uid, {});
  return { changed };
}
/** Takes someone off a club's leaders. The invite link goes first: with it they could come straight back. */
export async function removeLeader(clubId: string, uid: string) {
  const member = db.doc(`projects/${clubId}/members/${uid}`);
  if ((await member.get()).data()?.role !== 'Leader') return false;
  await dropInvite(clubId);
  await member.delete();
  forgetRoles();
  return true;
}

// ---- events ----
export type CheckinMode = 'auto' | 'open' | 'closed';
export type SuEvent = {
  id: string; title: string; club: string; clubId: string; branch: string; place: string;
  /** 'event': an SU event, open to everyone (on Sundays); 'club': a club's meeting, for SATashkent students */
  kind: 'event' | 'club';
  startsAt: number; endsAt: number; seats: number; status: 'open' | 'cancelled'; checkin: CheckinMode;
  going: number; waitlist: number; checked: number;
  post: { chatId: number | string; messageId: number } | null; reminded: { day: boolean; hour: boolean };
};
export function toEvent(doc: FirebaseFirestore.DocumentSnapshot): SuEvent | null {
  const d = doc.data();
  if (!d || d.su !== true) return null;
  return {
    id: doc.id, title: String(d.title || ''), club: String(d.organizerName || ''), clubId: String(d.projectId || ''),
    kind: d.suKind === 'event' ? 'event' : 'club',
    branch: String(d.branch || ''), place: String(d.location || ''),
    startsAt: millis(d.startDateTime) ?? 0, endsAt: millis(d.endDateTime) ?? 0, seats: Number(d.capacity) || 0,
    status: d.status === 'Cancelled' ? 'cancelled' : 'open', checkin: (['open', 'closed'].includes(d.suCheckin) ? d.suCheckin : 'auto') as CheckinMode,
    going: d.registeredCount || 0, waitlist: d.waitlistCount || 0, checked: d.checkedInCount || 0,
    post: d.suPost || null, reminded: { day: !!d.suReminded?.day, hour: !!d.suReminded?.hour },
  };
}
export const getEvent = async (id: string) => (/^[A-Za-z0-9]{20}$/.test(id) ? toEvent(await db.collection('events').doc(id).get()) : null);
export const isFull = (ev: SuEvent) => ev.seats > 0 && ev.going >= ev.seats;
export function checkinOpen(ev: SuEvent, now = Date.now()) {
  if (ev.status !== 'open' || ev.checkin === 'closed') return false;
  if (ev.checkin === 'open') return true;
  return now >= ev.startsAt - CHECKIN_BEFORE_MS && now <= ev.endsAt + CHECKIN_AFTER_MS;
}
/** When check-in opens by itself, if it hasn't yet. */
export const opensAt = (ev: SuEvent, now = Date.now()) =>
  (ev.checkin !== 'closed' && ev.status === 'open' && now < ev.startsAt - CHECKIN_BEFORE_MS ? ev.startsAt - CHECKIN_BEFORE_MS : null);

/** Upcoming SU events (not ended, not cancelled), soonest first. */
export async function upcomingEvents(now = Date.now()): Promise<SuEvent[]> {
  const snap = await db.collection('events').where('su', '==', true).where('endDateTime', '>', Timestamp.fromMillis(now)).get();
  return snap.docs.map(toEvent).filter((e): e is SuEvent => !!e && e.status === 'open')
    .sort((a, b) => a.startsAt - b.startsAt).slice(0, 30);
}
/** Events an organizer runs (admins: all; leaders: their clubs'), from the last week onward, cancelled ones too. */
export async function managedEvents(uid: string, now = Date.now()): Promise<SuEvent[]> {
  const admin = await isAdmin(uid);
  const mine = admin ? null : new Set((await ledClubs(uid)).map((c) => c.id));
  if (mine && !mine.size) return [];
  const snap = await db.collection('events').where('su', '==', true).where('endDateTime', '>', Timestamp.fromMillis(now - WEEK)).get();
  return snap.docs.map(toEvent).filter((e): e is SuEvent => !!e && (!mine || mine.has(e.clubId)))
    .sort((a, b) => a.startsAt - b.startsAt).slice(0, 40);
}
export async function canManage(uid: string, ev: SuEvent | null) {
  if (!ev) return false;
  if (await isAdmin(uid)) return true;
  return (await ledClubs(uid)).some((c) => c.id === ev.clubId);
}

/** club null: an SU event (hosted by the Student Union, open to everyone). */
export type NewEvent = { title: string; club: Club | null; branch: string; place: string; startsAt: number; minutes: number; seats: number };
export async function createEvent(uid: string, n: NewEvent): Promise<SuEvent> {
  const host = n.club || await suHost(uid);
  const ref = db.collection('events').doc();
  const batch = db.batch();
  // The fields of an event made in SUper (submitEvent), live at once like an official club's.
  batch.set(ref, {
    projectId: host.id, organizerName: host.name, suKind: n.club ? 'club' : 'event',
    title: n.title, category: 'Club', format: null, description: '', coverImageUrl: null,
    locationType: 'Physical', location: n.place, country: null, city: null, tags: [],
    startDateTime: Timestamp.fromMillis(n.startsAt), endDateTime: Timestamp.fromMillis(n.startsAt + n.minutes * MINUTE),
    capacity: n.seats > 0 ? n.seats : null, allowGuests: false, registrationClosesAt: null, team: null,
    branch: n.branch === OTHER_BRANCH ? null : n.branch, perks: [], faq: [], languages: [], audience: null,
    registrationType: 'rsvp', questions: [], price: null, membersOnly: false, doorCheckIn: null,
    registeredCount: 0, waitlistCount: 0, checkedInCount: 0, teamCount: 0, attendeePreview: [],
    // SUper's own reminders are for its website; the bot reminds SU's students (suReminded).
    reminder24hSentAt: Timestamp.now(), reminder1hSentAt: Timestamp.now(),
    status: 'Upcoming', approvalStatus: 'Approved', approvedAt: FieldValue.serverTimestamp(), approvedBy: 'su',
    createdBy: uid, createdAt: FieldValue.serverTimestamp(),
    su: true, suCheckin: 'auto', suPost: null, suReminded: { day: false, hour: false },
  });
  batch.set(ref.collection('private').doc('su'), { secret: crypto.randomBytes(16).toString('hex') });
  await batch.commit();
  return (await getEvent(ref.id))!;
}
export const setCheckin = (eventId: string, mode: CheckinMode) => db.collection('events').doc(eventId).update({ suCheckin: mode });
/** Cancels the event; returns who was signed up or waiting, to tell them. */
export async function cancelEvent(eventId: string): Promise<string[]> {
  const ref = db.collection('events').doc(eventId);
  await ref.update({ status: 'Cancelled', cancelledAt: FieldValue.serverTimestamp() });
  const people = await ref.collection('attendees').where('status', 'in', ['Registered', 'Waitlisted']).get();
  return people.docs.map((d) => d.id);
}

/** How many people checked in to an event (counted from the records, not the event's counter). */
export const checkinsOf = async (eventId: string) =>
  (await db.collection(`events/${eventId}/attendees`).where('status', '==', 'CheckedIn').count().get()).data().count;
/** SU admins may delete any event; a club leader only one of their club's that nobody has checked in to yet
 *  (for showing the button: deleteEvent checks the records themselves). */
export const canDelete = async (uid: string, ev: SuEvent) => (await isAdmin(uid)) || ((await canManage(uid, ev)) && ev.checked === 0);
/**
 * Deletes an event for good, with its sign-ups and check-ins (which stop counting in anyone's history and the reports).
 * For test events and mistakes; calling an event off is cancelEvent. Posts that showed it as a card keep their text.
 * Returns who to tell (people still signed up for an event that hasn't ended) and the deleted event, for its channel post.
 */
export async function deleteEvent(uid: string, eventId: string, now = Date.now()):
  Promise<{ error: 'notfound' | 'hasCheckins' } | { event: SuEvent; tell: string[]; checkins: number }> {
  const ev = await getEvent(eventId);
  if (!ev || !(await canManage(uid, ev))) return { error: 'notfound' };
  const admin = await isAdmin(uid);
  const ref = db.collection('events').doc(ev.id);
  const [checkins, waiting, posts] = await Promise.all([
    checkinsOf(ev.id),
    ev.status === 'open' && ev.endsAt > now ? ref.collection('attendees').where('status', 'in', ['Registered', 'Waitlisted']).get() : null,
    db.collection('posts').where('eventId', '==', ev.id).get(),
  ]);
  if (!admin && (checkins > 0 || ev.checked > 0)) return { error: 'hasCheckins' };
  await commitInChunks(posts.docs.map((p) => (b: FirebaseFirestore.WriteBatch) => { b.update(p.ref, { eventId: null }); }));
  await db.recursiveDelete(ref);
  await writeAudit(uid, 'deleteEvent', 'event', ev.id, {
    title: ev.title, club: ev.club, clubId: ev.clubId, startsAt: ev.startsAt, checkins, signedUp: ev.going, by: admin ? 'SU admin' : 'Leader', via: 'su',
  });
  return { event: ev, tell: waiting ? waiting.docs.map((d) => d.id) : [], checkins };
}

// ---- organizers: changing an event, the same again next Sunday, a message to everyone on it ----
export type EventChanges = { title?: string; branch?: string; place?: string; startsAt?: number; minutes?: number; seats?: number };
/**
 * Changes an event (checked by the caller: values, and that they may manage it). A cancelled event can't be changed.
 * Reminders start over for a new time (except ones whose moment has already come: the change notice is enough).
 * Raised or removed seat limits give freed seats to the waitlist, first come first served (before the start).
 * Returns what changed, and who to tell: everyone signed up or waiting when the time, place or branch changed
 * for an event that hasn't ended, and who got a seat.
 */
export async function editEvent(eventId: string, c: EventChanges, now = Date.now()):
  Promise<{ error: 'notfound' | 'cancelled' } | { before: SuEvent; event: SuEvent; moved: boolean; tell: string[]; promoted: string[] }> {
  const ref = db.collection('events').doc(eventId);
  type Done = { before: SuEvent; moved: boolean; tell: string[]; promoted: string[] };
  const r = await db.runTransaction(async (t): Promise<{ error: 'notfound' | 'cancelled' } | Done> => {
    const ev = toEvent(await t.get(ref));
    if (!ev) return { error: 'notfound' as const };
    if (ev.status === 'cancelled') return { error: 'cancelled' as const };
    const minutes = c.minutes ?? Math.round((ev.endsAt - ev.startsAt) / MINUTE);
    const startsAt = c.startsAt ?? ev.startsAt;
    const seats = c.seats ?? ev.seats;
    const timeChanged = startsAt !== ev.startsAt || startsAt + minutes * MINUTE !== ev.endsAt;
    const update: Record<string, unknown> = {};
    if (c.title !== undefined && c.title !== ev.title) update.title = c.title;
    if (c.place !== undefined && c.place !== ev.place) update.location = c.place;
    if (c.branch !== undefined && c.branch !== (ev.branch || OTHER_BRANCH)) update.branch = c.branch === OTHER_BRANCH ? null : c.branch;
    if (seats !== ev.seats) update.capacity = seats > 0 ? seats : null;
    if (timeChanged) {
      update.startDateTime = Timestamp.fromMillis(startsAt);
      update.endDateTime = Timestamp.fromMillis(startsAt + minutes * MINUTE);
      update.suReminded = { day: startsAt - now <= DAY, hour: startsAt - now <= HOUR };
    }
    // Freed seats go to the waitlist, before the event starts.
    const free = seats > 0 ? seats - ev.going : Infinity;
    const next = ev.waitlist > 0 && free > 0 && startsAt > now
      ? (await t.get(db.collection(`events/${eventId}/attendees`).where('status', '==', 'Waitlisted').orderBy('joinedAt', 'asc')
        .limit(Math.min(ev.waitlist, free === Infinity ? ev.waitlist : free)))).docs
      : [];
    const moved = timeChanged || 'location' in update || 'branch' in update;
    const tell = moved && ev.endsAt > now
      ? (await t.get(db.collection(`events/${eventId}/attendees`).where('status', 'in', ['Registered', 'Waitlisted']))).docs.map((d) => d.id)
      : [];
    for (const n of next) {
      t.update(n.ref, { status: 'Registered', ticketId: crypto.randomUUID(), spots: 1, ticketIssuedAt: FieldValue.serverTimestamp(), promotedFromWaitlist: true });
    }
    if (next.length) { update.registeredCount = FieldValue.increment(next.length); update.waitlistCount = FieldValue.increment(-next.length); }
    if (Object.keys(update).length) t.update(ref, { ...update, updatedAt: FieldValue.serverTimestamp() });
    return { before: ev, moved, tell, promoted: next.map((n) => n.id) };
  });
  if ('error' in r) return r;
  return { ...r, event: (await getEvent(eventId))! };
}
/** When the same event would be next week: the next Sunday after it, at the same time (or the next one still ahead). */
export function repeatAt(ev: SuEvent, now = Date.now()) {
  const p = local(ev.startsAt);
  const at = nextSunday(p.h, p.mi, ev.startsAt);
  return at > now ? at : nextSunday(p.h, p.mi, now);
}
/** Organizers' messages to everyone on an event: at most this many per event (so it can't become spam). */
export const MESSAGES_PER_EVENT = 10;
/**
 * Counts one more organizer message on the event and returns who gets it: everyone signed up, waiting or who came.
 * Null when it can't be sent: cancelled, or the event's messages are used up.
 */
export async function messageEvent(eventId: string): Promise<{ error: 'notfound' | 'cancelled' | 'limit' } | { event: SuEvent; to: string[]; left: number }> {
  const ref = db.collection('events').doc(eventId);
  return db.runTransaction(async (t): Promise<{ error: 'notfound' | 'cancelled' | 'limit' } | { event: SuEvent; to: string[]; left: number }> => {
    const doc = await t.get(ref);
    const ev = toEvent(doc);
    if (!ev) return { error: 'notfound' as const };
    if (ev.status === 'cancelled') return { error: 'cancelled' as const };
    const sent = Number(doc.data()?.suMessages) || 0;
    if (sent >= MESSAGES_PER_EVENT) return { error: 'limit' as const };
    const people = await t.get(ref.collection('attendees').where('status', 'in', ['Registered', 'Waitlisted', 'CheckedIn']));
    t.update(ref, { suMessages: sent + 1 });
    return { event: ev, to: people.docs.map((d) => d.id), left: MESSAGES_PER_EVENT - sent - 1 };
  });
}
/** How many people an organizer's message reaches: everyone signed up, waiting or who came. */
export const reachOf = async (eventId: string) =>
  (await db.collection(`events/${eventId}/attendees`).where('status', 'in', ['Registered', 'Waitlisted', 'CheckedIn']).count().get()).data().count;
/** How many organizer messages an event has left. */
export const messagesLeft = async (eventId: string) =>
  Math.max(0, MESSAGES_PER_EVENT - (Number((await db.collection('events').doc(eventId).get()).data()?.suMessages) || 0));

// ---- sign-up and waitlist ----
const attendee = (eventId: string, uid: string) => db.doc(`events/${eventId}/attendees/${uid}`);
export type Problem = 'notfound' | 'cancelled' | 'ended' | 'already' | 'closed' | 'expired' | 'tooMany' | 'scan' | 'channel';
export type SignUp = { status: 'going' | 'waitlist'; already: boolean; pos: number; event: SuEvent };

async function waitPos(eventId: string, uid: string) {
  const waiting = await db.collection(`events/${eventId}/attendees`).where('status', '==', 'Waitlisted').orderBy('joinedAt', 'asc').get();
  return waiting.docs.findIndex((d) => d.id === uid) + 1;
}

export async function signUp(uid: string, eventId: string, now = Date.now()): Promise<SignUp | { error: Problem; event?: SuEvent }> {
  const ref = db.collection('events').doc(eventId);
  type Done = Omit<SignUp, 'pos'> | { error: Problem; event?: SuEvent };
  const r: Done = await db.runTransaction(async (t): Promise<Done> => {
    const ev = toEvent(await t.get(ref));
    if (!ev) return { error: 'notfound' as const };
    if (ev.status === 'cancelled') return { error: 'cancelled' as const, event: ev };
    if (ev.endsAt <= now) return { error: 'ended' as const, event: ev };
    const mine = (await t.get(attendee(eventId, uid))).data();
    if (mine?.status === 'Registered') return { status: 'going' as const, already: true, event: ev };
    if (mine?.status === 'Waitlisted') return { status: 'waitlist' as const, already: true, event: ev };
    if (mine) return { error: 'already' as const, event: ev }; // already came
    if (isFull(ev)) {
      t.set(attendee(eventId, uid), { userId: uid, status: 'Waitlisted', answers: [], joinedAt: FieldValue.serverTimestamp() });
      t.update(ref, { waitlistCount: FieldValue.increment(1) });
      return { status: 'waitlist' as const, already: false, event: ev };
    }
    t.set(attendee(eventId, uid), {
      userId: uid, status: 'Registered', ticketId: crypto.randomUUID(), spots: 1, guest: null, answers: [],
      joinedAt: FieldValue.serverTimestamp(), ticketIssuedAt: FieldValue.serverTimestamp(),
    });
    t.update(ref, { registeredCount: FieldValue.increment(1) });
    return { status: 'going' as const, already: false, event: ev };
  });
  if ('error' in r) return r;
  return { ...r, pos: r.status === 'waitlist' ? await waitPos(eventId, uid) : 0 };
}
export async function myStatus(uid: string, eventIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!eventIds.length) return out;
  const docs = await db.getAll(...eventIds.map((id) => attendee(id, uid)));
  docs.forEach((d, i) => { if (d.exists) out.set(eventIds[i], String(d.data()?.status)); });
  return out;
}
export async function waitlistPosition(uid: string, eventId: string) {
  return waitPos(eventId, uid);
}

/** Cancels a sign-up. A freed seat before the start goes to the first on the waitlist; returns them. */
export async function cancelSignUp(uid: string, eventId: string, now = Date.now()): Promise<{ event: SuEvent; promoted: string[] } | null> {
  const ref = db.collection('events').doc(eventId);
  return db.runTransaction(async (t) => {
    const ev = toEvent(await t.get(ref));
    const mine = (await t.get(attendee(eventId, uid))).data();
    if (!ev || !mine || !['Registered', 'Waitlisted'].includes(mine.status)) return null;
    if (mine.status === 'Waitlisted') {
      t.delete(attendee(eventId, uid));
      t.update(ref, { waitlistCount: FieldValue.increment(-1) });
      return { event: ev, promoted: [] };
    }
    const canPromote = ev.status === 'open' && ev.startsAt > now && ev.seats > 0;
    const next = canPromote
      ? (await t.get(db.collection(`events/${eventId}/attendees`).where('status', '==', 'Waitlisted').orderBy('joinedAt', 'asc').limit(1))).docs
      : [];
    t.delete(attendee(eventId, uid));
    for (const n of next) {
      t.update(n.ref, { status: 'Registered', ticketId: crypto.randomUUID(), spots: 1, ticketIssuedAt: FieldValue.serverTimestamp(), promotedFromWaitlist: true });
    }
    t.update(ref, {
      registeredCount: FieldValue.increment(next.length - 1),
      waitlistCount: FieldValue.increment(-next.length),
      cancelledCount: FieldValue.increment(1),
    });
    return { event: ev, promoted: next.map((n) => n.id) };
  });
}

/** Upcoming events someone is signed up or waiting for. */
export async function myEvents(uid: string, now = Date.now()) {
  const mine = await db.collectionGroup('attendees').where('userId', '==', uid).get();
  const wanted = mine.docs.filter((a) => ['Registered', 'Waitlisted'].includes(a.data().status));
  const events = wanted.length ? await db.getAll(...wanted.map((a) => a.ref.parent.parent!)) : [];
  return events.map((e, i) => ({ event: toEvent(e), status: wanted[i].data().status as string }))
    .filter((x): x is { event: SuEvent; status: string } => !!x.event && x.event.status === 'open' && x.event.endsAt > now)
    .sort((a, b) => a.event.startsAt - b.event.startsAt);
}

// ---- the channel check ----
// Students join the SU channel before a sign-up or check-in counts. Checked with Telegram (the bot
// must be an admin of the channel); remembered for 10 minutes. If Telegram can't answer, nobody is
// stopped. In the emulator, emulator/suChannel { members: [telegram ids] } stands in for Telegram.
const memberUntil = new Map<number, number>();
export async function isMember(uid: string, telegramId: number, fresh: boolean, now = Date.now()) {
  if (!fresh && (memberUntil.get(telegramId) || 0) > now) return true;
  let member: boolean;
  const stand = process.env.FUNCTIONS_EMULATOR === 'true' && !process.env.SU_DEV_BOT_TOKEN
    ? (await db.doc('emulator/suChannel').get()).data() : undefined;
  if (stand) {
    member = Array.isArray(stand.members) && stand.members.includes(telegramId);
  } else {
    const r = await telegramApi('getChatMember', { chat_id: SU_CHANNEL, user_id: telegramId });
    const res = r.result as { status?: string; is_member?: boolean } | undefined;
    if (!r.ok || !res) {
      if (!r.ok) console.warn(`[su] can't check ${SU_CHANNEL} membership: ${r.description} (is the bot an admin there?)`);
      return true;
    }
    member = ['member', 'administrator', 'creator'].includes(res.status || '') || (res.status === 'restricted' && !!res.is_member);
  }
  if (member) {
    memberUntil.set(telegramId, now + 10 * MINUTE);
    // Joined after the bot asked: counted in the reports as a channel join.
    const su = (await accountRef(uid).get()).data()?.su;
    if (su?.gateShownAt && !su?.joinedViaBotAt) {
      const batch = db.batch();
      batch.update(accountRef(uid), { 'su.joinedViaBotAt': FieldValue.serverTimestamp() });
      batch.set(db.collection('suJoins').doc(uid), { at: FieldValue.serverTimestamp() });
      await batch.commit();
    }
  }
  return member;
}
export async function markGateShown(uid: string) {
  const su = (await accountRef(uid).get()).data()?.su;
  if (!su?.gateShownAt) await accountRef(uid).update({ 'su.gateShownAt': FieldValue.serverTimestamp() });
}

// ---- what someone is in the middle of (a scan waiting for "I came", the channel check) ----
// step 'scanned' / 'gate' (check-in and the channel check: eventId, at, kind), or a question the
// chat is waiting on (a new event's steps, a club or branch name: data).
export type State = { step: string; eventId?: string; at?: number; kind?: 'came' | 'signup'; data?: Record<string, unknown> };
const stateRef = (uid: string) => db.collection('suState').doc(uid);
export const getState = async (uid: string) => ((await stateRef(uid).get()).data() as State | undefined) || null;
export const setState = (uid: string, s: State) => stateRef(uid).set(s);
export const clearState = (uid: string) => stateRef(uid).delete();

// ---- check-in ----
// A code is 6 digits and 4 are valid at a time, so a script trying codes through the Mini App would
// soon get one right without being there. Each student gets 10 wrong codes per 10 minutes (a real
// scan is almost never wrong); after that every code is refused, the right one too, until the
// window ends. Counted in a transaction, so codes sent all at once can't get past the limit.
const WRONG_CODES_MAX = 10;
const WRONG_CODES_WINDOW_MS = 10 * MINUTE;
async function checkCode(uid: string, secret: string, token: string, now: number): Promise<'ok' | 'wrong' | 'tooMany'> {
  const ref = db.doc(`users/${uid}/private/rateLimits`);
  return db.runTransaction(async (t) => {
    const entry = (await t.get(ref)).data()?.suWrongCodes;
    const start = millis(entry?.windowStart) ?? 0;
    const inWindow = now - start < WRONG_CODES_WINDOW_MS;
    const count = inWindow ? Number(entry?.count) || 0 : 0;
    if (count >= WRONG_CODES_MAX) return 'tooMany';
    if (tokenOk(secret, token, now)) return 'ok';
    t.set(ref, { suWrongCodes: { count: count + 1, windowStart: inWindow ? entry.windowStart : Timestamp.fromMillis(now) } }, { merge: true });
    return 'wrong';
  });
}

/** A QR was scanned: the code must be current and check-in open. Then "I came" counts for 10 minutes. */
export async function scan(uid: string, eventId: string, token: string, now = Date.now()): Promise<{ ok: true; event: SuEvent } | { error: Problem; event?: SuEvent; opensAt?: number | null }> {
  const ev = await getEvent(eventId);
  if (!ev) return { error: 'notfound' };
  if (ev.status === 'cancelled') return { error: 'cancelled', event: ev };
  if ((await attendee(eventId, uid).get()).data()?.status === 'CheckedIn') return { error: 'already', event: ev };
  if (!checkinOpen(ev, now)) return { error: 'closed', event: ev, opensAt: opensAt(ev, now) };
  const code = await checkCode(uid, await eventSecret(eventId), token, now);
  if (code === 'tooMany') return { error: 'tooMany', event: ev };
  if (code === 'wrong') return { error: 'expired', event: ev };
  await setState(uid, { step: 'scanned', eventId, at: now });
  return { ok: true, event: ev };
}

/** "I came": counts them, or says why not. The channel check comes first. */
export type Stats = ReturnType<typeof attendanceStats>;
export type CameResult = { ok: true; event: SuEvent; stats: Stats } | { error: Problem; event?: SuEvent; opensAt?: number | null };
export async function came(uid: string, telegramId: number, eventId: string, fresh: boolean, now = Date.now()): Promise<CameResult> {
  const ev = await getEvent(eventId);
  if (!ev) return { error: 'notfound' as const };
  if ((await attendee(eventId, uid).get()).data()?.status === 'CheckedIn') return { error: 'already' as const, event: ev };
  const st = await getState(uid);
  if (!st || !['scanned', 'gate'].includes(st.step) || st.eventId !== eventId || now - (st.at || 0) > SCAN_VALID_MS) return { error: 'scan' as const, event: ev };
  if (!(await isMember(uid, telegramId, fresh, now))) {
    await markGateShown(uid);
    await setState(uid, { step: 'gate', kind: 'came', eventId, at: st.at });
    return { error: 'channel' as const, event: ev };
  }
  await clearState(uid);
  return checkIn(uid, eventId, now);
}

async function checkIn(uid: string, eventId: string, now: number): Promise<CameResult> {
  const ref = db.collection('events').doc(eventId);
  type Done = { ok: true; event: SuEvent } | { error: Problem; event?: SuEvent; opensAt?: number | null };
  const r: Done = await db.runTransaction(async (t): Promise<Done> => {
    const ev = toEvent(await t.get(ref));
    if (!ev) return { error: 'notfound' as const };
    if (!checkinOpen(ev, now)) return { error: 'closed' as const, event: ev, opensAt: opensAt(ev, now) };
    const a = (await t.get(attendee(eventId, uid))).data();
    if (a?.status === 'CheckedIn') return { error: 'already' as const, event: ev };
    if (a?.status === 'Registered') {
      t.update(attendee(eventId, uid), { status: 'CheckedIn', checkedInAt: FieldValue.serverTimestamp(), checkedInBy: 'su' });
      t.update(ref, { checkedInCount: FieldValue.increment(1) });
    } else {
      // Walked in (or was still waiting for a seat): counted all the same.
      t.set(attendee(eventId, uid), {
        userId: uid, status: 'CheckedIn', fan: true, spots: 1, guest: null, answers: [],
        joinedAt: a?.joinedAt || FieldValue.serverTimestamp(), checkedInAt: FieldValue.serverTimestamp(), checkedInBy: 'su',
      });
      t.update(ref, { checkedInCount: FieldValue.increment(1), ...(a?.status === 'Waitlisted' ? { waitlistCount: FieldValue.increment(-1) } : {}) });
    }
    return { ok: true as const, event: ev };
  });
  if (!('ok' in r)) return r;
  return { ...r, stats: await statsFor(uid, now) };
}

// ---- a student's numbers (the "Me" screen): events this month, weeks in a row, history ----
type Attended = { id: string; title: string; club: string; branch: string; startsAt: number };
export function attendanceStats(history: Attended[], now: number, memberSince: number | null) {
  const sorted = [...history].sort((a, b) => b.startsAt - a.startsAt);
  const month = sorted.filter((h) => h.startsAt >= monthStart(now)).length;
  // Weeks in a row with at least one event, counting back from this week (or last week, if none yet this week).
  const weeks = new Set(sorted.map((h) => weekStart(h.startsAt)));
  let w = weekStart(now);
  if (!weeks.has(w)) w -= WEEK;
  let streak = 0;
  while (weeks.has(w)) { streak++; w -= WEEK; }
  const thisWeek = sorted.filter((h) => weekStart(h.startsAt) === weekStart(now)).map((h) => (local(h.startsAt).dow + 6) % 7);
  return { total: sorted.length, month, streak, thisWeekDays: [...new Set(thisWeek)], history: sorted.slice(0, 30), memberSince };
}
export async function statsFor(uid: string, now = Date.now()) {
  const [attended, profile] = await Promise.all([
    db.collectionGroup('attendees').where('userId', '==', uid).get(), // filtered below: no extra index needed
    db.collection('users').doc(uid).get(),
  ]);
  const refs = attended.docs.filter((a) => a.data().status === 'CheckedIn').map((a) => a.ref.parent.parent!);
  const events = refs.length ? await db.getAll(...refs) : [];
  const history = events.map(toEvent).filter((e): e is SuEvent => !!e && e.status === 'open')
    .map((e) => ({ id: e.id, title: e.title, club: e.club, branch: e.branch, startsAt: e.startsAt }));
  return attendanceStats(history, now, millis(profile.data()?.createdAt) ?? null);
}

// ---- the attendance list (CSV) ----
/** Everyone on an event's list: who came (first come first) and who signed up. */
async function attendanceRows(eventId: string) {
  const people = await db.collection(`events/${eventId}/attendees`).get();
  const ids = people.docs.map((d) => d.id);
  const [profiles, accounts] = ids.length
    ? await Promise.all([db.getAll(...ids.map((u) => db.collection('users').doc(u))), db.getAll(...ids.map((u) => accountRef(u)))])
    : [[], []];
  return people.docs.map((d, i) => {
    const a = d.data();
    const tg = accounts[i].data()?.telegram;
    return {
      name: String(profiles[i].data()?.fullName || ''), username: tg?.username ? `@${tg.username}` : '',
      came: a.status === 'CheckedIn', at: millis(a.checkedInAt), signedUp: a.status === 'Waitlisted' ? 'waitlist' : a.fan ? 'no' : 'yes',
    };
  }).sort((x, y) => Number(y.came) - Number(x.came) || (x.at ?? 0) - (y.at ?? 0) || x.name.localeCompare(y.name));
}
/** An event's page for organizers: who made it and when, and who came. */
export async function eventDetails(ev: SuEvent) {
  const [doc, rows] = await Promise.all([db.collection('events').doc(ev.id).get(), attendanceRows(ev.id)]);
  const d = doc.data() || {};
  const by = typeof d.createdBy === 'string' && d.createdBy ? d.createdBy : null;
  const [profile, account] = by ? await Promise.all([db.collection('users').doc(by).get(), accountRef(by).get()]) : [null, null];
  const tg = account?.data()?.telegram;
  return {
    madeBy: by ? { uid: by, name: String(profile?.data()?.fullName || 'Someone'), username: tg?.username || null } : null,
    createdAt: millis(d.createdAt) ?? null,
    people: rows.map((r) => ({ name: r.name || 'Student', username: r.username, came: r.came, at: r.at, signedUp: r.signedUp })),
  };
}
export async function attendanceCsv(eventId: string) {
  const rows = await attendanceRows(eventId);
  const cell = (v: unknown) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [['Name', 'Telegram', 'Came', 'Checked in at', 'Signed up'], ...rows.map((r) => [r.name, r.username, r.came ? 'yes' : 'no', fmtStamp(r.at), r.signedUp])];
  return { csv: '﻿' + lines.map((l) => l.map(cell).join(',')).join('\r\n'), came: rows.filter((r) => r.came).length };
}
export const fileName = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'event';

// ---- reports: a week or a month of check-ins ----
// SU admins see every club; leaders see their own clubs. Sent by the bot on Monday 09:00 (last
// week) and on the 1st at 09:00 (last month), and shown any time in the chat and the Mini App.
export type ReportKind = 'tw' | 'lw' | 'tm' | 'lm';
export const REPORT_KINDS: ReportKind[] = ['tw', 'lw', 'tm', 'lm'];
export type Scope = { all: boolean; clubIds: Set<string>; name: string; scope: string; dept?: Dept };
// SU's two departments, each with its own report: Internal affairs runs the Tashkent branches,
// Foreign affairs every other branch (Andijan, Bukhara, Fergana and any added later, and "Other").
export type Dept = 'internal' | 'foreign';
export const DEPTS: Dept[] = ['internal', 'foreign'];
const INTERNAL_BRANCHES = ['drujba', 'shahriston', 'chilanzar', 'chilonzor'];
export const deptOf = (branch: string): Dept => (INTERNAL_BRANCHES.includes(branch.trim().toLowerCase()) ? 'internal' : 'foreign');
export const DEPT_NAMES: Record<Dept, string> = { internal: 'Internal affairs', foreign: 'Foreign affairs' };
const DEPT_SCOPES: Record<Dept, string> = { internal: 'Drujba, Shahriston, Chilanzar', foreign: 'Andijan, Bukhara, Fergana and other branches' };
/** Everything in one department, for SU admins. */
export const deptScope = (dept: Dept): Scope => ({ all: true, clubIds: new Set(), name: DEPT_NAMES[dept], scope: DEPT_SCOPES[dept], dept });
export const isDept = (x: unknown): x is Dept => x === 'internal' || x === 'foreign';
/** SU admins: all of SU, or one department (dept); club leaders: their clubs (dept doesn't apply). */
export async function scopeFor(uid: string, dept?: unknown): Promise<Scope | null> {
  if (await isAdmin(uid)) return isDept(dept) ? deptScope(dept) : { all: true, clubIds: new Set(), name: 'Student Union', scope: 'All clubs' };
  const led = await ledClubs(uid);
  if (!led.length) return null;
  return { all: false, clubIds: new Set(led.map((c) => c.id)), name: led.map((c) => c.name).join(', '), scope: led.length > 1 ? 'Your clubs' : 'Your club' };
}
const nextMonth = (ms: number) => monthStart(monthStart(ms) + 32 * DAY);
export function periodOf(kind: ReportKind, now: number) {
  const w = weekStart(now);
  const m = monthStart(now);
  switch (kind) {
    case 'tw': return { from: w, to: w + WEEK, prevFrom: w - WEEK, word: 'last week' };
    case 'lw': return { from: w - WEEK, to: w, prevFrom: w - 2 * WEEK, word: 'the week before' };
    case 'tm': return { from: m, to: nextMonth(m), prevFrom: monthStart(m - 1), word: 'last month' };
    case 'lm': { const f = monthStart(m - 1); return { from: f, to: m, prevFrom: monthStart(f - 1), word: 'the month before' }; }
  }
}
/** "1–7 Dec 2026", "29 Dec – 4 Jan 2027", "December 2026" */
export function periodLabel(kind: ReportKind, from: number, to: number) {
  const a = local(from);
  if (kind === 'tm' || kind === 'lm') return `${MONTHS_FULL[a.m]} ${a.y}`;
  const b = local(to - DAY);
  return a.m === b.m ? `${a.d}–${b.d} ${MONTHS[b.m]} ${b.y}` : `${a.d} ${MONTHS[a.m]} – ${b.d} ${MONTHS[b.m]} ${b.y}`;
}
const inScope = (scope: Scope, ev: SuEvent | null): ev is SuEvent => !!ev && ev.status === 'open' && (scope.all || scope.clubIds.has(ev.clubId))
  && (!scope.dept || deptOf(ev.branch) === scope.dept);
type Checkin = { uid: string; event: SuEvent; at: number | null; fan: boolean };
/** Events that started in [from, to) and everyone checked in at them. */
async function checkinsIn(scope: Scope, from: number, to: number) {
  const snap = await db.collection('events').where('su', '==', true)
    .where('startDateTime', '>=', Timestamp.fromMillis(from)).where('startDateTime', '<', Timestamp.fromMillis(to)).get();
  const events = snap.docs.map(toEvent).filter((e): e is SuEvent => inScope(scope, e)).sort((a, b) => a.startsAt - b.startsAt);
  const lists = await Promise.all(events.map((e) => db.collection(`events/${e.id}/attendees`).where('status', '==', 'CheckedIn').get()));
  const rows: Checkin[] = lists.flatMap((l, i) => l.docs.map((d) => ({ uid: d.id, event: events[i], at: millis(d.data().checkedInAt), fan: !!d.data().fan })));
  return { events, rows };
}
/** Whether someone had been checked in at an SU event (in the scope) before a time. */
async function cameBefore(scope: Scope, uid: string, before: number) {
  const mine = await db.collectionGroup('attendees').where('userId', '==', uid).get();
  const refs = mine.docs.filter((a) => a.data().status === 'CheckedIn').map((a) => a.ref.parent.parent!);
  const events = refs.length ? await db.getAll(...refs) : [];
  return events.map(toEvent).some((e) => inScope(scope, e) && e.startsAt < before);
}
async function inChunks<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>) {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...await Promise.all(items.slice(i, i + size).map(fn)));
  return out;
}
async function namesOf(uids: string[]) {
  const docs = uids.length ? await db.getAll(...uids.map((u) => db.collection('users').doc(u))) : [];
  return new Map(docs.map((d) => [d.id, String(d.data()?.fullName || 'Student')]));
}
export type Report = Awaited<ReturnType<typeof buildReport>>;
export async function buildReport(scope: Scope, kind: ReportKind, now = Date.now()) {
  const p = periodOf(kind, now);
  const [cur, prev] = await Promise.all([checkinsIn(scope, p.from, Math.min(p.to, now + 1)), checkinsIn(scope, p.prevFrom, p.from)]);
  const people = [...new Set(cur.rows.map((r) => r.uid))];
  const firsts = await inChunks(people, 20, async (uid) => !(await cameBefore(scope, uid, p.from)));
  // channel joins aren't tied to a branch, so only the whole-SU report has them
  const joined = scope.all && !scope.dept
    ? (await db.collection('suJoins').where('at', '>=', Timestamp.fromMillis(p.from)).where('at', '<', Timestamp.fromMillis(p.to)).count().get()).data().count
    : null;
  // People by branch, the events, and who came most.
  const byBranch = new Map<string, Set<string>>();
  for (const r of cur.rows) {
    const b = r.event.branch || 'Other';
    if (!byBranch.has(b)) byBranch.set(b, new Set());
    byBranch.get(b)!.add(r.uid);
  }
  const perPerson = new Map<string, number>();
  for (const r of cur.rows) perPerson.set(r.uid, (perPerson.get(r.uid) || 0) + 1);
  const topIds = [...perPerson.entries()].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 5); // came more than once
  const names = await namesOf(topIds.map(([u]) => u));
  return {
    kind, name: scope.name, scope: scope.scope, all: scope.all, dept: scope.dept || null, label: periodLabel(kind, p.from, p.to), from: p.from, to: p.to,
    people: people.length, checkins: cur.rows.length, firstTime: firsts.filter(Boolean).length, joined,
    events: cur.events.map((e) => ({ id: e.id, title: e.title, club: e.club, branch: e.branch, startsAt: e.startsAt, n: cur.rows.filter((r) => r.event.id === e.id).length })),
    branches: [...byBranch.entries()].map(([name, set]) => ({ name, people: set.size })).sort((a, b) => b.people - a.people || a.name.localeCompare(b.name)),
    top: topIds.map(([uid, n]) => ({ name: names.get(uid) || 'Student', n })),
    prev: { people: new Set(prev.rows.map((r) => r.uid)).size, checkins: prev.rows.length, word: p.word },
  };
}
/** Every check-in of the period, one row each (CSV). */
export async function reportCsv(scope: Scope, kind: ReportKind, now = Date.now()) {
  const p = periodOf(kind, now);
  const { rows } = await checkinsIn(scope, p.from, Math.min(p.to, now + 1));
  const ids = [...new Set(rows.map((r) => r.uid))];
  const [names, accounts] = await Promise.all([namesOf(ids), ids.length ? db.getAll(...ids.map((u) => accountRef(u))) : Promise.resolve([])]);
  const tg = new Map(accounts.map((a, i) => [ids[i], a.data()?.telegram?.username as string | undefined]));
  const sorted = [...rows].sort((a, b) => a.event.startsAt - b.event.startsAt || (a.at ?? 0) - (b.at ?? 0));
  const cell = (v: unknown) => { const x = String(v ?? ''); return /[",\r\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
  const lines = [['Event date', 'Event', 'Club', 'Branch', 'Name', 'Telegram', 'Checked in at', 'Signed up'],
    ...sorted.map((r) => [fmtStamp(r.event.startsAt), r.event.title, r.event.club, r.event.branch, names.get(r.uid), tg.get(r.uid) ? `@${tg.get(r.uid)}` : '', fmtStamp(r.at), r.fan ? 'no' : 'yes'])];
  return { csv: '﻿' + lines.map((l) => l.map(cell).join(',')).join('\r\n'), rows: rows.length, label: periodLabel(kind, p.from, p.to) };
}

/** Who gets the scheduled reports: SU admins (everything) and each club's leaders (their clubs). */
export async function reportRecipients(): Promise<{ uid: string; scope: Scope }[]> {
  const admins = await adminIds();
  const out = new Map<string, Scope>();
  for (const uid of admins) out.set(uid, { all: true, clubIds: new Set(), name: 'Student Union', scope: 'All clubs' });
  for (const club of await clubs()) {
    const leaders = await db.collection(`projects/${club.id}/members`).where('role', '==', 'Leader').get();
    for (const l of leaders.docs) {
      if (out.get(l.id)?.all) continue;
      const s = out.get(l.id) || { all: false, clubIds: new Set<string>(), name: '', scope: 'Your club' };
      s.clubIds.add(club.id);
      s.name = s.name ? `${s.name}, ${club.name}` : club.name;
      if (s.clubIds.size > 1) s.scope = 'Your clubs';
      out.set(l.id, s);
    }
  }
  return [...out.entries()].map(([uid, scope]) => ({ uid, scope }));
}
/** The report due now (Monday from 09:00: last week; the 1st from 09:00: last month), for one day. */
export function reportsDue(now: number): { kind: ReportKind; key: string }[] {
  const due: { kind: ReportKind; key: string }[] = [];
  const w = weekStart(now) + 9 * HOUR;
  if (now >= w && now < w + DAY) due.push({ kind: 'lw', key: `week-${fmtStamp(weekStart(now) - WEEK).slice(0, 10)}` });
  const m = monthStart(now) + 9 * HOUR;
  if (now >= m && now < m + DAY) due.push({ kind: 'lm', key: `month-${fmtStamp(monthStart(now) - 1).slice(0, 7)}` });
  return due;
}
/** Marks a report as sent; false if it already was (so overlapping runs send it once). */
export async function claimReport(key: string) {
  try {
    await db.collection('suReports').doc(key).create({ sentAt: FieldValue.serverTimestamp() });
    return true;
  } catch (e) {
    if ((e as { code?: number }).code === 6) return false; // ALREADY_EXISTS
    throw e;
  }
}


// ---- one person, one account: a bot account joins the SUper account its Telegram is linked to ----
// Someone with a SUper account who just starts the bot gets a bot account (suAccount). When they
// later connect that Telegram in SUper's Settings, the chat moves to their SUper account and
// mergeBotAccount moves everything the bot account did there (sign-ups and check-ins, clubs they
// lead or joined, club requests, events they made, notifications, the channel join), then deletes
// it. Only a pure bot account is merged: made by the bot or a Telegram sign-in (source 'su') and
// never set up on the website (no username, no email or Google sign-in).
// A merge that doesn't finish (an error, a timeout) is finished later: confirmTelegramLink leaves
// telegramMergeFrom on the SUper account, cleared only once the merge is done, and suAccount runs
// the merge again whenever that person uses SU. Every step can run twice, and the bot account's
// profile goes last, so a run that stops halfway still recognizes it as a bot account next time.
const STATUS_RANK: Record<string, number> = { CheckedIn: 3, Registered: 2, Waitlisted: 1 };
const counted = (a: FirebaseFirestore.DocumentData) => ({
  registered: a.status === 'Registered' || (a.status === 'CheckedIn' && !a.fan) ? Number(a.spots) || 1 : 0,
  waitlist: a.status === 'Waitlisted' ? 1 : 0,
  checked: a.status === 'CheckedIn' ? 1 : 0,
});
export async function isBotOnlyAccount(uid: string) {
  const profile = (await db.collection('users').doc(uid).get()).data();
  // A suspended account is never merged away: that would lift the suspension.
  if (!profile || profile.source !== 'su' || profile.username || profile.isDeleted || profile.isSuspended) return false;
  // No sign-in account left: an earlier merge deleted it just before the profile.
  const user = await getAuth().getUser(uid).catch((e) => {
    if ((e as { code?: string }).code === 'auth/user-not-found') return 'gone' as const;
    throw e;
  });
  if (user === 'gone') return true;
  return !user.email && !user.providerData.length && user.customClaims?.role !== 'SuperAdmin';
}
export async function mergeBotAccount(from: string, into: string): Promise<boolean> {
  const done = async () => {
    // Clears the reminder (only if it still names this account: a newer link may have set another).
    await db.runTransaction(async (t) => {
      const ref = accountRef(into);
      if ((await t.get(ref)).data()?.telegramMergeFrom === from) t.update(ref, { telegramMergeFrom: FieldValue.delete() });
    });
  };
  if (from === into || !(await isBotOnlyAccount(from))) {
    await done();
    return false;
  }

  // Sign-ups and check-ins: moved; on an event both signed up for, the better one stays.
  for (const a of (await db.collectionGroup('attendees').where('userId', '==', from).get()).docs) {
    const eventRef = a.ref.parent.parent!;
    const target = eventRef.collection('attendees').doc(into);
    await db.runTransaction(async (t) => {
      const [old, mine, ev] = await Promise.all([t.get(a.ref), t.get(target), t.get(eventRef)]);
      if (!old.exists) return;
      const o = old.data()!;
      if (mine.exists) {
        const m = mine.data()!;
        const keepOld = (STATUS_RANK[o.status] || 0) > (STATUS_RANK[m.status] || 0);
        const dropped = counted(keepOld ? m : o);
        if (keepOld) t.set(target, { ...o, userId: into });
        if (ev.exists) {
          t.update(eventRef, {
            registeredCount: FieldValue.increment(-dropped.registered),
            waitlistCount: FieldValue.increment(-dropped.waitlist),
            checkedInCount: FieldValue.increment(-dropped.checked),
          });
        }
      } else {
        t.set(target, { ...o, userId: into });
      }
      t.delete(a.ref);
    });
  }

  // Clubs: the SUper account takes the bot account's place (a leader stays a leader). The new
  // membership is written before the old one goes, so a club never looks leaderless.
  for (const m of (await db.collectionGroup('members').where('userId', '==', from).get()).docs) {
    const target = m.ref.parent.doc(into);
    const o = m.data();
    const mine = (await target.get()).data();
    if (!mine) await target.set({ ...o, userId: into });
    else if (o.role === 'Leader' && mine.role !== 'Leader') await target.update({ role: 'Leader', officerTitle: o.officerTitle || 'Officer' });
    await m.ref.delete();
  }

  // Club requests, events they made and their notifications.
  const [requests, events, notes] = await Promise.all([
    db.collection('suClubRequests').where('uid', '==', from).get(),
    db.collection('events').where('createdBy', '==', from).get(),
    db.collection('notifications').where('receiverId', '==', from).get(),
  ]);
  await commitInChunks([
    ...requests.docs.map((d) => (b: FirebaseFirestore.WriteBatch) => b.update(d.ref, { uid: into })),
    ...events.docs.map((d) => (b: FirebaseFirestore.WriteBatch) => b.update(d.ref, { createdBy: into })),
    ...notes.docs.map((d) => (b: FirebaseFirestore.WriteBatch) => b.update(d.ref, { receiverId: into })),
  ]);

  // The channel join (for the reports) and when they first used SU.
  const [join, oldAccount, account] = await Promise.all([db.doc(`suJoins/${from}`).get(), accountRef(from).get(), accountRef(into).get()]);
  if (join.exists && !(await db.doc(`suJoins/${into}`).get()).exists) await db.doc(`suJoins/${into}`).set(join.data()!);
  if (oldAccount.data()?.su && !account.data()?.su) await accountRef(into).update({ su: oldAccount.data()!.su });
  // An SU admin stays one on the account they keep.
  const suAdmin = await db.doc(`suAdmins/${from}`).get();
  if (suAdmin.exists) {
    if (!(await db.doc(`suAdmins/${into}`).get()).exists) await db.doc(`suAdmins/${into}`).set(suAdmin.data()!);
    await suAdmin.ref.delete();
  }

  // Then the bot account goes: it never had a username, posts or contacts, only what moved above.
  const userRef = db.collection('users').doc(from);
  await Promise.all([db.doc(`suJoins/${from}`).delete(), db.doc(`suState/${from}`).delete(), db.doc(`usageUsers/${from}`).delete()]);
  for (const c of (await db.collection('telegramChats').where('uid', '==', from).get()).docs) await c.ref.delete();
  for (const d of (await userRef.collection('private').get()).docs) await d.ref.delete();
  await getAuth().deleteUser(from).catch((e) => { if ((e as { code?: string }).code !== 'auth/user-not-found') throw e; });
  // The profile last: until it's gone, a stopped merge is picked up again (isBotOnlyAccount).
  await userRef.delete();
  await writeAudit(into, 'mergeSuAccount', 'user', into, { merged: from });
  await done();
  return true;
}
