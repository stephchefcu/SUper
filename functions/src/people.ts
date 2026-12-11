// People: privacy settings, blocking, contacts and the people finder; branches and grades; profile.
import * as functions from 'firebase-functions/v1';
import { FieldValue } from 'firebase-admin/firestore';
import {
  accountRef, DAY, db, enforceRateLimit, fn, fnWith, millis, MINUTE, noteText, notificationDoc, prefAllows,
  reported, requireActiveCaller, requireBoolean, requireDocId, requireString, requireStringArray,
  requireSuperAdmin, requireVerifiedEmail, userError, writeAudit,
} from './core';
import { avatarSource, INTERACTIVE_AI, screenMedia, screenText } from './moderation';
import { parsePlace } from './events';

// =====================================================================================
// People: privacy settings, blocking, contacts and the people finder
// =====================================================================================
// Social links are the only way students reach each other (SUper has no direct messages), and
// most students are minors, so links are not public by default:
// - Privacy settings (/private/account.privacy): who sees my social links (nobody, my contacts,
//   all students), whether I appear in search and the people finder, whether my city is shown,
//   and whether students can send me contact requests.
// - Contacts: a contact request (a short screened message) that the other student accepts or
//   declines; accepted, the two are contacts (users/{uid}/connections/{other}, both sides) and see
//   each other's links. Accepted Collab applicants and project members become contacts on their own.
// - Blocking (users/{uid}/blocks/{other}): the blocked student can't see my profile, follow me,
//   send me contact requests or notify me with mentions and replies, and their content is hidden
//   from me in the app. Blocking also ends follows, contact and pending requests both ways.
// Links live on /private/account.externalLinks; the public profile carries a copy only when they
// are shown to all students. getRelationship and listContacts hand them out to contacts.
const GOALS = ['teammates', 'cofounder', 'studyPartner', 'findMentor', 'beMentor', 'competition'];
const GOALS_MAX = 3;
const LINK_VISIBILITY = ['nobody', 'connections', 'everyone'] as const;
type LinkVisibility = typeof LINK_VISIBILITY[number];
interface PrivacySettings { links: LinkVisibility; discoverable: boolean; showCity: boolean; contactRequests: 'everyone' | 'nobody'; showGoing: LinkVisibility }
const BLOCKS_MAX = 200;
const PENDING_REQUESTS_MAX = 20;
const REREQUEST_WAIT_MS = 30 * DAY;
const PEOPLE_PAGE = 24;
const PEOPLE_SCAN = 400; // candidate profiles read per search; the filters are applied to these
const SUGGEST_SCAN = 40; // Home's "People you may know": profiles read from the student's branch

export function privacyOf(account: FirebaseFirestore.DocumentData | undefined): PrivacySettings {
  const p = account?.privacy || {};
  return {
    links: LINK_VISIBILITY.includes(p.links) ? p.links : 'connections',
    discoverable: p.discoverable !== false,
    showCity: p.showCity === true,
    contactRequests: p.contactRequests === 'nobody' ? 'nobody' : 'everyone',
    // Who sees which events you're going to (event pages: "people you know are going").
    showGoing: LINK_VISIBILITY.includes(p.showGoing) ? p.showGoing : 'connections',
  };
}

// A student's links: on the private doc; accounts saved before privacy settings still have them
// only on the public doc (scripts/backfill-contact-privacy.mjs moves them).
function linksOf(account: FirebaseFirestore.DocumentData | undefined, profile: FirebaseFirestore.DocumentData | undefined): Record<string, string> {
  const own = account?.externalLinks;
  const links = own && typeof own === 'object' ? own : profile?.externalLinks;
  return Object.fromEntries(Object.entries(links && typeof links === 'object' ? links : {})
    .filter(([, v]) => typeof v === 'string' && v)) as Record<string, string>;
}

// What the privacy settings put on the public profile, readable by every signed-in student.
function publicMirror(privacy: PrivacySettings, links: Record<string, string>, account: FirebaseFirestore.DocumentData | undefined) {
  return {
    externalLinks: privacy.links === 'everyone' ? links : {},
    hasLinks: Object.keys(links).length > 0, // profile completion counts links without seeing them
    isDiscoverable: privacy.discoverable,
    place: privacy.showCity && account?.country ? { country: account.country, city: account.city || null } : null,
  };
}

export const blockRef = (owner: string, other: string) => db.doc(`users/${owner}/blocks/${other}`);
export const connectionRef = (owner: string, other: string) => db.doc(`users/${owner}/connections/${other}`);
const contactRequestRef = (from: string, to: string) => db.collection('contactRequests').doc(`${from}_${to}`);

export async function blockedEitherWay(a: string, b: string): Promise<boolean> {
  const [x, y] = await db.getAll(blockRef(a, b), blockRef(b, a));
  return x.exists || y.exists;
}

// Everyone this student blocked or was blocked by (excluded from their search results).
export async function blockedSet(uid: string): Promise<Set<string>> {
  const [mine, theirs] = await Promise.all([
    db.collection(`users/${uid}/blocks`).select().get(),
    db.collectionGroup('blocks').where('blockedUid', '==', uid).select().get(),
  ]);
  return new Set([...mine.docs.map((d) => d.id), ...theirs.docs.map((d) => d.ref.parent.parent?.id || '')].filter(Boolean));
}

// The people a student knows: contacts, then the people they follow, without anyone blocked either
// way, at most `max`. Used for who's going (event pages and cards) and clubs you might like.
export async function knownPeople(uid: string, max: number): Promise<{ contacts: Set<string>; known: string[] }> {
  const [connections, following, blocked] = await Promise.all([
    db.collection(`users/${uid}/connections`).select().limit(max).get(),
    db.collection(`users/${uid}/following`).select().limit(max).get(),
    blockedSet(uid),
  ]);
  const contacts = new Set(connections.docs.map((d) => d.id).filter((u) => !blocked.has(u)));
  // following/{user_<uid>}; older follows are stored under the bare uid; clubs and topics are skipped.
  const followed = following.docs.map((d) => d.id)
    .map((id) => id.startsWith('user_') ? id.slice(5) : /^(project|topic)_/.test(id) ? '' : id)
    .filter(Boolean);
  const known = [...new Set([...contacts, ...followed])].filter((u) => u !== uid && !blocked.has(u)).slice(0, max);
  return { contacts, known };
}

// Writes that make two students contacts (both sides), for a batch or transaction.
export function connectionWrites(a: string, b: string, via: 'request' | 'collab' | 'project'): Array<[FirebaseFirestore.DocumentReference, FirebaseFirestore.DocumentData]> {
  const since = FieldValue.serverTimestamp();
  return [[connectionRef(a, b), { uid: b, via, since }], [connectionRef(b, a), { uid: a, via, since }]];
}

export const isActiveProfile = (p: FirebaseFirestore.DocumentData | undefined) =>
  !!p && !p.isSuspended && !p.isPendingDeletion && !p.isDeleted && !!p.username;

// ---- Branches and grade ----
// Branch: one of SATashkent's branches (settings/global.branches, edited in Admin → Settings; these
// six until then). Grade: students pick 9, 10, 11, gap year or alumni themselves; Staff and Mentor
// are set only by an admin (adminSetGrade), so nobody can claim them.
const DEFAULT_BRANCHES = ['Drujba', 'Shahriston', 'Chilanzar', 'Andijan', 'Bukhara', 'Fergana'];
export const STUDENT_GRADES = ['9', '10', '11', 'gap', 'alumni'];
const ADMIN_GRADES = ['staff', 'mentor'];
let branchCache: { list: string[]; at: number } | null = null;
/** After Admin changes the branch list: read it again on next use. */
export const forgetBranches = () => { branchCache = null; };

async function branchList(): Promise<string[]> {
  if (branchCache && Date.now() - branchCache.at < 5 * MINUTE) return branchCache.list;
  const list = (await db.doc('settings/global').get()).data()?.branches;
  branchCache = { list: Array.isArray(list) && list.length ? list : DEFAULT_BRANCHES, at: Date.now() };
  return branchCache.list;
}

// '' clears it; otherwise one of the active branches.
export async function parseBranch(value: unknown): Promise<string | null> {
  const branch = requireString(value, 'branch', 60, false).trim();
  if (!branch) return null;
  if (!(await branchList()).includes(branch)) throw userError('invalid-argument', 'branchInvalid');
  return branch;
}

export const adminSetGrade = fn.https.onCall(reported('adminSetGrade', async (data, context) => {
  const adminId = await requireSuperAdmin(context);
  const uid = requireDocId(data?.uid, 'uid');
  const grade = requireString(data?.grade, 'grade', 10, false);
  if (grade && ![...STUDENT_GRADES, ...ADMIN_GRADES].includes(grade)) throw new functions.https.HttpsError('invalid-argument', 'Invalid grade.');
  const ref = db.collection('users').doc(uid);
  if (!(await ref.get()).exists) throw userError('not-found', 'notFound');
  await ref.update({ grade: grade || null });
  await writeAudit(adminId, 'setGrade', 'user', uid, { grade: grade || null });
  return { grade: grade || null };
}));

function personCard(id: string, p: FirebaseFirestore.DocumentData) {
  return {
    uid: id,
    name: String(p.fullName || p.username || ''),
    username: String(p.username || ''),
    avatarUrl: p.avatarUrl || null,
    intendedMajor: p.intendedMajor || '',
    dreamUniversity: p.dreamUniversity || '',
    skills: (Array.isArray(p.skills) ? p.skills : []).slice(0, 6),
    languages: Array.isArray(p.languages) ? p.languages : [],
    goals: Array.isArray(p.goals) ? p.goals : [],
    available: p.isAvailableForProjects !== false,
    place: p.place || null,
    satMonth: typeof p.satMonth === 'string' ? p.satMonth : null,
    branch: typeof p.branch === 'string' ? p.branch : null,
    grade: typeof p.grade === 'string' ? p.grade : null,
  };
}

// The month of a student's next SAT ("2027-03"), for finding study partners on the same test date:
// from last month to two years ahead. '' or null clears it.
function parseSatMonth(value: unknown): string | null {
  if (value === null || value === '') return null;
  const month = requireString(value, 'satMonth', 7);
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  const now = new Date();
  const index = (y: number, mo: number) => y * 12 + mo;
  const here = index(now.getUTCFullYear(), now.getUTCMonth() + 1);
  if (!m || index(Number(m[1]), Number(m[2])) < here - 1 || index(Number(m[1]), Number(m[2])) > here + 24) {
    throw userError('invalid-argument', 'satMonthInvalid');
  }
  return month;
}

function requireGoals(value: unknown): string[] {
  const goals = requireStringArray(value, 'goals', GOALS_MAX, 30);
  if (goals.some((g) => !GOALS.includes(g))) throw new functions.https.HttpsError('invalid-argument', 'Invalid goals.');
  return [...new Set(goals)];
}

export const updatePrivacy = fn.https.onCall(reported('updatePrivacy', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'updateProfile');
  const links = requireString(data?.links, 'links', 20);
  if (!LINK_VISIBILITY.includes(links as LinkVisibility)) throw new functions.https.HttpsError('invalid-argument', 'Invalid links.');
  const contactRequests = requireString(data?.contactRequests, 'contactRequests', 20);
  if (!['everyone', 'nobody'].includes(contactRequests)) throw new functions.https.HttpsError('invalid-argument', 'Invalid contactRequests.');
  // Optional, so older app versions keep the setting they don't know about.
  const showGoing = data?.showGoing === undefined ? null : requireString(data.showGoing, 'showGoing', 20);
  if (showGoing !== null && !LINK_VISIBILITY.includes(showGoing as LinkVisibility)) throw new functions.https.HttpsError('invalid-argument', 'Invalid showGoing.');
  const [profileSnap, accountSnap] = await db.getAll(db.collection('users').doc(uid), accountRef(uid));
  const account = accountSnap.data();
  const privacy: PrivacySettings = {
    links: links as LinkVisibility,
    discoverable: requireBoolean(data?.discoverable, 'discoverable'),
    showCity: requireBoolean(data?.showCity, 'showCity'),
    contactRequests: contactRequests as 'everyone' | 'nobody',
    showGoing: (showGoing as LinkVisibility | null) ?? privacyOf(account).showGoing,
  };
  const ownLinks = linksOf(account, profileSnap.data());
  const batch = db.batch();
  batch.set(accountRef(uid), { privacy, externalLinks: ownLinks }, { merge: true });
  batch.update(db.collection('users').doc(uid), publicMirror(privacy, ownLinks, account));
  await batch.commit();
  return { privacy };
}));

export const blockUser = fn.https.onCall(reported('blockUser', async (data, context) => {
  const me = await requireActiveCaller(context);
  await enforceRateLimit(me, 'block');
  const target = requireDocId(data?.uid, 'uid');
  if (target === me) throw userError('invalid-argument', 'blockSelf');
  const profile = (await db.collection('users').doc(target).get()).data();
  if (!profile) throw userError('not-found', 'contactUnavailable');
  const count = (await db.collection(`users/${me}/blocks`).count().get()).data().count;
  if (count >= BLOCKS_MAX) throw userError('resource-exhausted', 'blocksLimit', { n: BLOCKS_MAX });

  const meRef = db.collection('users').doc(me);
  const targetRef = db.collection('users').doc(target);
  await db.runTransaction(async (t) => {
    // Follows both ways end, with their counters (prefixed and older unprefixed follow docs).
    const [myFollow, myLegacy, theirFollow, theirLegacy] = await Promise.all([
      t.get(meRef.collection('following').doc(`user_${target}`)), t.get(meRef.collection('following').doc(target)),
      t.get(targetRef.collection('following').doc(`user_${me}`)), t.get(targetRef.collection('following').doc(me)),
    ]);
    if (myFollow.exists || myLegacy.exists) {
      if (myFollow.exists) t.delete(myFollow.ref);
      if (myLegacy.exists) t.delete(myLegacy.ref);
      t.delete(targetRef.collection('followers').doc(me));
      t.update(meRef, { followingCount: FieldValue.increment(-1) });
      t.update(targetRef, { followersCount: FieldValue.increment(-1) });
    }
    if (theirFollow.exists || theirLegacy.exists) {
      if (theirFollow.exists) t.delete(theirFollow.ref);
      if (theirLegacy.exists) t.delete(theirLegacy.ref);
      t.delete(meRef.collection('followers').doc(target));
      t.update(targetRef, { followingCount: FieldValue.increment(-1) });
      t.update(meRef, { followersCount: FieldValue.increment(-1) });
    }
    t.set(blockRef(me, target), {
      blockedUid: target,
      name: String(profile.fullName || profile.username || ''),
      username: String(profile.username || ''),
      avatarUrl: profile.avatarUrl || null,
      createdAt: FieldValue.serverTimestamp(),
    });
    // Contact and pending requests end too.
    t.delete(connectionRef(me, target));
    t.delete(connectionRef(target, me));
    t.delete(contactRequestRef(me, target));
    t.delete(contactRequestRef(target, me));
  });
  return { blocked: true };
}));

export const unblockUser = fn.https.onCall(reported('unblockUser', async (data, context) => {
  const me = await requireActiveCaller(context);
  await enforceRateLimit(me, 'block');
  await blockRef(me, requireDocId(data?.uid, 'uid')).delete();
  return { blocked: false };
}));

export const sendContactRequest = fn.https.onCall(reported('sendContactRequest', async (data, context) => {
  const me = await requireActiveCaller(context);
  await requireVerifiedEmail(context);
  await enforceRateLimit(me, 'contactRequest');
  const to = requireDocId(data?.to, 'to');
  if (to === me) throw userError('invalid-argument', 'contactSelf');
  const message = requireString(data?.message, 'message', 300, false);
  // Screened like a reply; phone numbers and invite links are refused (that's what accepting is for).
  if (message) await screenText([message]);

  const [targetSnap, targetAccount, connected, mine, theirs, myProfile] = await db.getAll(
    db.collection('users').doc(to), accountRef(to), connectionRef(me, to), contactRequestRef(me, to), contactRequestRef(to, me),
    db.collection('users').doc(me),
  );
  if (!isActiveProfile(targetSnap.data()) || await blockedEitherWay(me, to)) throw userError('not-found', 'contactUnavailable');
  if (privacyOf(targetAccount.data()).contactRequests === 'nobody') throw userError('failed-precondition', 'contactRequestsOff');
  if (connected.exists) throw userError('already-exists', 'alreadyContacts');
  if (theirs.data()?.status === 'Pending') throw userError('failed-precondition', 'contactRequestWaiting');
  const previous = mine.data();
  if (previous?.status === 'Pending') throw userError('already-exists', 'contactRequestPending');
  const declinedMs = millis(previous?.decidedAt);
  if (previous?.status === 'Declined' && declinedMs && Date.now() - declinedMs < REREQUEST_WAIT_MS) {
    throw userError('resource-exhausted', 'contactRequestWait', { days: Math.ceil((declinedMs + REREQUEST_WAIT_MS - Date.now()) / DAY) });
  }
  const pending = (await db.collection('contactRequests').where('from', '==', me).where('status', '==', 'Pending').count().get()).data().count;
  if (pending >= PENDING_REQUESTS_MAX) throw userError('resource-exhausted', 'contactRequestsLimit', { n: PENDING_REQUESTS_MAX });

  await contactRequestRef(me, to).set({
    from: me, to, message: message || null, status: 'Pending', createdAt: FieldValue.serverTimestamp(), decidedAt: null,
  });
  if (prefAllows(targetAccount, 'contacts')) {
    const p = myProfile.data() || {};
    await db.collection('notifications').add(notificationDoc({
      receiverId: to,
      senderId: me,
      type: 'ContactRequest',
      ...noteText('contactRequest', { name: p.fullName || (p.username ? `@${p.username}` : 'A student') }),
      linkUrl: '/people?tab=requests',
    }));
  }
  return { status: 'Pending' };
}));

export const respondContactRequest = fn.https.onCall(reported('respondContactRequest', async (data, context) => {
  const me = await requireActiveCaller(context);
  await enforceRateLimit(me, 'contactResponse');
  const from = requireDocId(data?.from, 'from');
  const accept = requireBoolean(data?.accept, 'accept');
  const ref = contactRequestRef(from, me);
  await db.runTransaction(async (t) => {
    const request = (await t.get(ref)).data();
    if (request?.status !== 'Pending' || request.to !== me) throw userError('failed-precondition', 'alreadyDecided');
    t.update(ref, { status: accept ? 'Accepted' : 'Declined', decidedAt: FieldValue.serverTimestamp() });
    if (accept) for (const [r, d] of connectionWrites(from, me, 'request')) t.set(r, d);
  });
  // Declining is quiet; accepting tells the student who asked.
  if (accept) {
    const [requesterAccount, myProfile] = await db.getAll(accountRef(from), db.collection('users').doc(me));
    if (prefAllows(requesterAccount, 'contacts')) {
      const p = myProfile.data() || {};
      await db.collection('notifications').add(notificationDoc({
        receiverId: from,
        senderId: me,
        type: 'ContactAccepted',
        ...noteText('contactAccepted', { name: p.fullName || (p.username ? `@${p.username}` : 'A student') }),
        linkUrl: `/profile/${me}`,
      }));
    }
  }
  return { status: accept ? 'Accepted' : 'Declined' };
}));

export const withdrawContactRequest = fn.https.onCall(reported('withdrawContactRequest', async (data, context) => {
  const me = await requireActiveCaller(context);
  await enforceRateLimit(me, 'contactResponse');
  const ref = contactRequestRef(me, requireDocId(data?.to, 'to'));
  await db.runTransaction(async (t) => {
    if ((await t.get(ref)).data()?.status === 'Pending') t.delete(ref);
  });
  return { status: 'none' };
}));

export const removeContact = fn.https.onCall(reported('removeContact', async (data, context) => {
  const me = await requireActiveCaller(context);
  await enforceRateLimit(me, 'contactResponse');
  const other = requireDocId(data?.uid, 'uid');
  const batch = db.batch();
  batch.delete(connectionRef(me, other));
  batch.delete(connectionRef(other, me));
  await batch.commit();
  return { connected: false };
}));

// What a profile page needs about the two students: contacts or not, requests either way, whether a
// request can be sent, whether I blocked them, and their links if I may see them. A student who
// blocked me gets "unavailable", like a deleted account.
export const getRelationship = fn.https.onCall(reported('getRelationship', async (data, context) => {
  const me = await requireActiveCaller(context);
  await enforceRateLimit(me, 'peopleSearch');
  const other = requireDocId(data?.uid, 'uid');
  const [profileSnap, account, iBlocked, theyBlocked, connected, sent, received] = await db.getAll(
    db.collection('users').doc(other), accountRef(other), blockRef(me, other), blockRef(other, me),
    connectionRef(me, other), contactRequestRef(me, other), contactRequestRef(other, me),
  );
  const profile = profileSnap.data();
  if (!isActiveProfile(profile) || theyBlocked.exists) return { unavailable: true };
  const privacy = privacyOf(account.data());
  const isContact = connected.exists;
  const mayLink = other === me || privacy.links === 'everyone' || (privacy.links === 'connections' && isContact);
  const sentStatus = sent.data()?.status;
  const receivedRequest = received.data()?.status === 'Pending' ? received.data() : null;
  return {
    unavailable: false,
    blocked: iBlocked.exists,
    contact: isContact,
    via: connected.data()?.via || null,
    request: sentStatus === 'Pending' ? 'sent' : receivedRequest ? 'received' : 'none',
    receivedMessage: receivedRequest?.message || null,
    canRequest: !iBlocked.exists && !isContact && privacy.contactRequests === 'everyone' && other !== me,
    linksVisibility: privacy.links,
    links: mayLink && !iBlocked.exists ? linksOf(account.data(), profile) : {},
  };
}));

// The People page's Contacts tab: my contacts (with their links where they share them with
// contacts), requests waiting for me, and the requests I sent.
export const listContacts = fn.https.onCall(reported('listContacts', async (_data, context) => {
  const me = await requireActiveCaller(context);
  await enforceRateLimit(me, 'peopleSearch');
  const [connections, incoming, outgoing] = await Promise.all([
    db.collection(`users/${me}/connections`).limit(500).get(),
    db.collection('contactRequests').where('to', '==', me).where('status', '==', 'Pending').limit(100).get(),
    db.collection('contactRequests').where('from', '==', me).where('status', '==', 'Pending').limit(100).get(),
  ]);
  const ids = [...new Set([...connections.docs.map((d) => d.id), ...incoming.docs.map((d) => d.data().from), ...outgoing.docs.map((d) => d.data().to)])];
  if (ids.length === 0) return { contacts: [], incoming: [], outgoing: [] };
  const [profiles, accounts] = await Promise.all([
    db.getAll(...ids.map((u) => db.collection('users').doc(u))),
    db.getAll(...ids.map((u) => accountRef(u))),
  ]);
  const byId = new Map(ids.map((u, i) => [u, { profile: profiles[i].data(), account: accounts[i].data() }]));
  const card = (u: string) => {
    const entry = byId.get(u);
    return entry && isActiveProfile(entry.profile) ? personCard(u, entry.profile!) : null;
  };
  return {
    contacts: connections.docs.map((d) => {
      const c = card(d.id);
      if (!c) return null;
      const entry = byId.get(d.id)!;
      const links = privacyOf(entry.account).links === 'nobody' ? {} : linksOf(entry.account, entry.profile);
      return { ...c, via: d.data().via || 'request', since: millis(d.data().since), links };
    }).filter(Boolean).sort((a, b) => (b!.since ?? 0) - (a!.since ?? 0)),
    incoming: incoming.docs.map((d) => {
      const c = card(d.data().from);
      return c && { ...c, message: d.data().message || null, createdAt: millis(d.data().createdAt) };
    }).filter(Boolean).sort((a, b) => (b!.createdAt ?? 0) - (a!.createdAt ?? 0)),
    outgoing: outgoing.docs.map((d) => {
      const c = card(d.data().to);
      return c && { ...c, message: d.data().message || null, createdAt: millis(d.data().createdAt) };
    }).filter(Boolean).sort((a, b) => (b!.createdAt ?? 0) - (a!.createdAt ?? 0)),
  };
}));

// The people finder. Firestore can't combine this many filters in one query, so one indexed
// condition picks up to PEOPLE_SCAN candidates (a name word, a skill, a goal, or else the most
// complete profiles) and the other filters are checked here. Hidden, unavailable and blocked
// (either way) students are left out.
function queryWords(text: string): string[] {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w.slice(0, 15));
}

export const findPeople = fn.https.onCall(reported('findPeople', async (data, context) => {
  const me = await requireActiveCaller(context);
  await enforceRateLimit(me, 'peopleSearch');
  const q = requireString(data?.q, 'q', 80, false);
  const skill = requireString(data?.skill, 'skill', 50, false);
  const major = requireString(data?.major, 'major', 100, false);
  const university = requireString(data?.university, 'university', 150, false);
  const language = requireString(data?.language, 'language', 50, false).toLowerCase();
  const goal = requireString(data?.goal, 'goal', 30, false);
  if (goal && !GOALS.includes(goal)) throw new functions.https.HttpsError('invalid-argument', 'Invalid goal.');
  const satMonth = requireString(data?.satMonth, 'satMonth', 7, false);
  const branch = requireString(data?.branch, 'branch', 60, false);
  const grade = requireString(data?.grade, 'grade', 10, false);
  const country = requireString(data?.country, 'country', 2, false).toUpperCase();
  const city = requireString(data?.city, 'city', 80, false).toLowerCase();
  const availableOnly = data?.available === true;
  const page = Number.isInteger(data?.page) && data.page >= 0 && data.page < 20 ? data.page : 0;
  // Home's "People you may know": a few students from your branch (or, without one, your country),
  // so a small read (not a search).
  const suggest = data?.suggest === true && !!(branch || country);

  const words = queryWords(q.replace(/^@/, ''));
  const users = db.collection('users');
  const candidates = suggest ? (branch ? users.where('branch', '==', branch) : users.where('place.country', '==', country)).limit(SUGGEST_SCAN)
    : words.length
    ? users.where('searchTerms', 'array-contains', words.reduce((a, b) => (b.length > a.length ? b : a)))
    : skill ? users.where('skills', 'array-contains', skill)
    : goal ? users.where('goals', 'array-contains', goal)
    : users.orderBy('profileCompletion', 'desc');
  const [snap, blocked, connections, sent, received] = await Promise.all([
    (suggest ? candidates : candidates.limit(PEOPLE_SCAN)).get(),
    blockedSet(me),
    db.collection(`users/${me}/connections`).select().get(),
    db.collection('contactRequests').where('from', '==', me).where('status', '==', 'Pending').select('to').get(),
    db.collection('contactRequests').where('to', '==', me).where('status', '==', 'Pending').select('from').get(),
  ]);
  const contactIds = new Set(connections.docs.map((d) => d.id));
  const sentIds = new Set(sent.docs.map((d) => d.data().to));
  const receivedIds = new Set(received.docs.map((d) => d.data().from));
  const has = (list: unknown, value: string) => Array.isArray(list) && list.some((v) => String(v).toLowerCase() === value.toLowerCase());

  const matches = snap.docs.filter((d) => {
    const p = d.data();
    if (d.id === me || blocked.has(d.id) || !isActiveProfile(p) || p.isDiscoverable === false) return false;
    if (words.length && !(Array.isArray(p.searchTerms) && words.every((w) => p.searchTerms.includes(w)))) return false;
    if (skill && !has(p.skills, skill)) return false;
    if (goal && !has(p.goals, goal)) return false;
    if (satMonth && p.satMonth !== satMonth) return false;
    if (branch && p.branch !== branch) return false;
    if (grade && p.grade !== grade) return false;
    if (major && p.intendedMajor !== major) return false;
    if (university && p.dreamUniversity !== university) return false;
    if (language && !has(p.languages, language)) return false;
    if (country && p.place?.country !== country) return false;
    if (city && String(p.place?.city || '').toLowerCase() !== city) return false;
    if (availableOnly && p.isAvailableForProjects === false) return false;
    return true;
  });
  // Open to projects first, then the most complete profiles.
  matches.sort((a, b) => Number(b.data().isAvailableForProjects !== false) - Number(a.data().isAvailableForProjects !== false)
    || (b.data().profileCompletion || 0) - (a.data().profileCompletion || 0));
  const slice = matches.slice(page * PEOPLE_PAGE, (page + 1) * PEOPLE_PAGE);
  return {
    total: matches.length,
    hasMore: matches.length > (page + 1) * PEOPLE_PAGE,
    people: slice.map((d) => ({
      ...personCard(d.id, d.data()),
      relation: contactIds.has(d.id) ? 'contact' : sentIds.has(d.id) ? 'sent' : receivedIds.has(d.id) ? 'received' : 'none',
    })),
  };
}));

// ---- Profile ----
const EXTERNAL_LINK_KEYS = ['linkedin', 'github', 'instagram', 'telegram'];

// Runs image screening (512 MB, as for posts).
export const updateProfile = fnWith(INTERACTIVE_AI).https.onCall(reported('updateProfile', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'updateProfile');

  const fullName = requireString(data?.fullName, 'fullName', 100, false);
  const bio = requireString(data?.bio, 'bio', 1000, false);
  const intendedMajor = requireString(data?.intendedMajor, 'intendedMajor', 100, false);
  const dreamUniversity = requireString(data?.dreamUniversity, 'dreamUniversity', 150, false);
  const skills = requireStringArray(data?.skills, 'skills', 30, 50);
  const languages = requireStringArray(data?.languages, 'languages', 20, 50);
  const avatarUrl = requireString(data?.avatarUrl, 'avatarUrl', 2000, false);
  const isAvailableForProjects = data?.isAvailableForProjects === undefined
    ? true : requireBoolean(data.isAvailableForProjects, 'isAvailableForProjects');
  // Goals: what the student is looking for (people finder filter); left as they are when not sent.
  const goals = data?.goals === undefined ? undefined : requireGoals(data.goals);
  // Optional, so older app versions keep the month they don't know about.
  const satMonth = data?.satMonth === undefined ? undefined : parseSatMonth(data.satMonth);
  // Branch and grade: optional too. A grade an admin set (Staff, Mentor) can't be changed here.
  const branch = data?.branch === undefined ? undefined : await parseBranch(data.branch);
  let grade = data?.grade === undefined ? undefined : requireString(data.grade, 'grade', 10, false) || null;
  if (grade && !STUDENT_GRADES.includes(grade)) throw userError('invalid-argument', 'gradeInvalid');

  const externalLinks: Record<string, string> = {};
  const rawLinks = data?.externalLinks || {};
  if (typeof rawLinks !== 'object' || Array.isArray(rawLinks)) {
    throw new functions.https.HttpsError('invalid-argument', 'Invalid externalLinks.');
  }
  for (const [key, value] of Object.entries(rawLinks)) {
    if (!EXTERNAL_LINK_KEYS.includes(key)) throw new functions.https.HttpsError('invalid-argument', `Unknown link: ${key}.`);
    const link = requireString(value, key, 200, false);
    if (link) externalLinks[key] = link;
  }

  // Avatar: the caller's own upload, their Google profile photo, or none. Checked as a parsed URL
  // (host, bucket and path), never as text inside it. A stored avatar that no longer passes (an older
  // link to another site) is dropped when the profile is saved, instead of blocking the save.
  // (An unchanged older upload outside uploads/{uid}/, from before uploads were scoped, is kept.)
  const currentProfile = (await db.collection('users').doc(uid).get()).data() || {};
  const currentAvatar = String(currentProfile.avatarUrl || '');
  if (ADMIN_GRADES.includes(currentProfile.grade)) grade = undefined; // Staff / Mentor stay as the admin set them
  let avatar = avatarUrl;
  const avatarKind = avatarSource(avatar, uid);
  if (avatar !== currentAvatar && (avatarKind === null || avatarKind === 'otherUpload')) {
    throw userError('invalid-argument', 'imageNotUploaded');
  }
  if (avatarKind === null) avatar = '';

  // Where the student lives (optional; sent only by forms that ask). Private: on /private/account,
  // seen by the student and admins only, and used to show events near them first.
  const place = data?.country !== undefined || data?.city !== undefined ? parsePlace(data) : null;

  await Promise.all([
    screenText([fullName, bio, intendedMajor, dreamUniversity, ...skills, ...languages]),
    // A new photo is shown everywhere at once, so it is checked before it's saved.
    avatarKind === 'upload' && avatar !== currentAvatar ? screenMedia([avatar], 'instant', uid) : null,
  ]);
  await screenText(Object.values(externalLinks), { allowContacts: true, classify: false });
  if (place?.city) await screenText([place.city], { classify: false });

  // Links and place are kept on the private doc; the public profile gets what the privacy settings
  // show to all students (publicMirror).
  const account = (await accountRef(uid).get()).data() || {};
  const nextAccount = { ...account, ...(place || {}), externalLinks };
  const batch = db.batch();
  batch.update(db.collection('users').doc(uid), {
    fullName, bio, intendedMajor, dreamUniversity, skills, languages, avatarUrl: avatar, isAvailableForProjects,
    ...(goals !== undefined ? { goals } : {}),
    ...(satMonth !== undefined ? { satMonth } : {}),
    ...(branch !== undefined ? { branch } : {}),
    ...(grade !== undefined ? { grade } : {}),
    ...publicMirror(privacyOf(account), externalLinks, nextAccount),
  });
  batch.set(accountRef(uid), { externalLinks, ...(place || {}) }, { merge: true });
  await batch.commit();
  return { success: true };
}));
