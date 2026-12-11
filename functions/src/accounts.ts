// Accounts: the server-side sign-up (initAccount), usernames, accepting the terms, profile
// completion, and account deletion (grace period, restore, purge).
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { getStorage } from 'firebase-admin/storage';
import {
  commitInChunks, DAY, db, enforceRateLimit, fn, fnWith, MINUTE, projectLeaderIds, reported,
  requireActiveCaller, requireString, userError,
} from './core';
import { isGooglePhoto, screenText } from './moderation';
import { SITE_URL } from './telegram';
import { connectionRef } from './people';
import { removeAttendee } from './event-registration';
import { removeFollowGraph } from './admin';

// Roles are set only by the setUserRole callable (SuperAdmin-only); the first SuperAdmin is created
// with scripts/bootstrap-superadmin.mjs. The /private/account `role` field is a display mirror only.

// ---- Terms & Privacy ----
// /legal/{terms|privacy} { version, lastUpdated, bodyMarkdown } are public. Both documents are published
// together, so /legal/terms.version is the currentTermsVersion every user accepts once. Before the
// first publish the version is "0".
export const LEGAL_TERMS_REF = () => db.doc('legal/terms');
export const termsVersionOf = (snap: FirebaseFirestore.DocumentSnapshot) => String(snap.data()?.version ?? '0');

export const acceptTerms = fn.https.onCall(reported('acceptTerms', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'acceptTerms');
  const termsVersion = termsVersionOf(await LEGAL_TERMS_REF().get());
  await db.doc(`users/${uid}/private/account`).set({
    termsVersion,
    termsAcceptedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  return { termsVersion };
}));

const RESERVED_USERNAMES = new Set([
  'admin', 'administrator', 'superadmin', 'super', 'support', 'moderator', 'mod', 'root', 'system',
  'staff', 'official', 'help', 'security', 'mindspark', 'majorspark', 'activityspark', 'unispark',
  'api', 'www', 'me', 'null', 'undefined', 'settings', 'login', 'register', 'terms', 'privacy',
]);

export const claimUsername = fn.https.onCall(reported('claimUsername', async (data, context) => {
  // App Check + auth + suspension (claim AND public doc), like every write callable
  await requireActiveCaller(context);
  await enforceRateLimit(context.auth.uid, 'claimUsername');

  // Username Claims: lowercase, 3-20 chars of [a-z0-9_.], reserved words blocked. Invalid input is
  // rejected, never silently rewritten (the student must see the exact handle they get).
  const { username } = data;
  if (data?.acceptTerms !== true) {
    throw userError('invalid-argument', 'acceptTerms');
  }
  const cleanUsername = typeof username === 'string' ? username.trim().toLowerCase() : '';
  if (!/^[a-z0-9_.]{3,20}$/.test(cleanUsername) || cleanUsername.startsWith('.') || cleanUsername.endsWith('.')
      || cleanUsername.includes('..')) {
    throw userError('invalid-argument', 'usernameFormat');
  }
  if (RESERVED_USERNAMES.has(cleanUsername)) {
    throw userError('invalid-argument', 'usernameReserved');
  }
  const uid = context.auth.uid;
  const usernameRef = db.collection('usernames').doc(cleanUsername);
  const userRef = db.collection('users').doc(uid);

  return await db.runTransaction(async (t) => {
    const [usernameDoc, userDoc, termsDoc] = await Promise.all([t.get(usernameRef), t.get(userRef), t.get(LEGAL_TERMS_REF())]);
    // Usernames are read-only after the claim (@username is a shareable URL).
    if (userDoc.data()?.username) {
      throw userError('failed-precondition', 'hasUsername');
    }
    if (usernameDoc.exists) {
      throw userError('already-exists', 'usernameTaken');
    }

    t.set(usernameRef, {
      uid: uid,
      createdAt: FieldValue.serverTimestamp()
    });

    t.update(userRef, {
      username: cleanUsername,
      profileUrl: `${SITE_URL.replace(/^https?:\/\//, '')}/@${cleanUsername}`
    });
    t.set(db.doc(`users/${uid}/private/account`), {
      termsVersion: termsVersionOf(termsDoc),
      termsAcceptedAt: FieldValue.serverTimestamp(),
    }, { merge: true });

    return { success: true, username: cleanUsername };
  });
}));

// --- ACCOUNT DELETION FLOW ---
// Flow: Account Deletion & Data Retention. requestDeletion starts a 14-day grace period (profile hidden,
// registrations cancelled); restoreAccount ends it; purgeDeletedAccounts runs the final purge.
const DELETION_GRACE_MS = 14 * DAY;
const RECENT_LOGIN_MS = 5 * MINUTE;

export const requestDeletion = fn.https.onCall(reported('requestDeletion', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'accountDeletion');

  // Re-authentication: the ID token must come from a sign-in within the last 5 minutes.
  const authTimeMs = Number(context.auth?.token.auth_time || 0) * 1000;
  if (Date.now() - authTimeMs > RECENT_LOGIN_MS) {
    throw userError('failed-precondition', 'signInAgain', {}, { reason: 'requires-recent-login' });
  }
  const userRef = db.collection('users').doc(uid);
  const profile = (await userRef.get()).data() || {};
  const confirmUsername = requireString(data?.confirmUsername, 'confirmUsername', 40).toLowerCase();
  if (!profile.username || confirmUsername !== profile.username) {
    throw userError('invalid-argument', 'typeUsername');
  }
  const deletePosts = data?.deletePosts === true;

  // Blocker: the only Leader of a live project must transfer leadership or archive it first.
  const soleLeaderOf: Array<{ id: string; name: string }> = [];
  const led = await db.collectionGroup('members').where('userId', '==', uid).get();
  for (const m of led.docs) {
    if (m.data().role !== 'Leader') continue;
    const projectId = m.data().projectId || m.ref.parent.parent?.id;
    const project = (await db.collection('projects').doc(projectId).get()).data();
    if (!project || project.approvalStatus === 'Archived') continue;
    if ((await projectLeaderIds(projectId)).length <= 1) soleLeaderOf.push({ id: projectId, name: project.name || 'Untitled project' });
  }
  if (soleLeaderOf.length) {
    throw userError('failed-precondition', 'soleLeader',
      { projects: soleLeaderOf.map((p) => `"${p.name}"`).join(', ') }, { projects: soleLeaderOf });
  }

  const deletionScheduledFor = Timestamp.fromMillis(Date.now() + DELETION_GRACE_MS);
  const batch = db.batch();
  batch.set(db.doc(`users/${uid}/private/account`), { deletionScheduledFor, deletePostsFlag: deletePosts }, { merge: true });
  // Hides the profile (treated like isSuspended by others) and drops the user from search.
  batch.update(userRef, { isPendingDeletion: true });
  await batch.commit();

  // Registrations are cancelled through the normal path, so seats are freed and the waitlist is
  // promoted. They are not restored if the account is.
  await cancelActiveRegistrations(uid);
  return { deletionScheduledFor: deletionScheduledFor.toMillis() };
}));

export const restoreAccount = fn.https.onCall(reported('restoreAccount', async (data, context) => {
  const uid = await requireActiveCaller(context, { allowPendingDeletion: true });
  await enforceRateLimit(uid, 'accountDeletion');
  const accountRef = db.doc(`users/${uid}/private/account`);
  if (!(await accountRef.get()).data()?.deletionScheduledFor) {
    throw userError('failed-precondition', 'notScheduled');
  }
  const batch = db.batch();
  batch.update(accountRef, { deletionScheduledFor: FieldValue.delete(), deletePostsFlag: FieldValue.delete() });
  batch.update(db.collection('users').doc(uid), { isPendingDeletion: false }); // the search sync re-indexes
  await batch.commit();
  return { success: true };
}));

// Registered / Waitlisted spots and requests to join (Applied) for events that have not ended, cancelled like cancelRegistration.
async function cancelActiveRegistrations(uid: string) {
  const attendance = await db.collectionGroup('attendees').where('userId', '==', uid).get();
  for (const a of attendance.docs) {
    if (!['Registered', 'Waitlisted', 'Applied'].includes(a.data().status)) continue; // Applied: a request to join, with answers
    const eventRef = a.ref.parent.parent;
    const event = eventRef ? (await eventRef.get()).data() : null;
    if (!eventRef || !event || (event.endDateTime && event.endDateTime.toMillis() < Date.now())) continue;
    try {
      await removeAttendee(eventRef.id, uid);
    } catch (e) {
      console.error(`Could not cancel registration of ${uid} for event ${eventRef.id}`, e);
    }
  }
}

async function deleteAll(docs: FirebaseFirestore.QueryDocumentSnapshot[]) {
  await commitInChunks(docs.map((d) => (b: FirebaseFirestore.WriteBatch) => b.delete(d.ref)));
}

// Firebase download URL -> object path, only for files this user uploaded.
function ownStoragePath(url: string, uid: string): string | null {
  const match = /\/o\/([^?]+)/.exec(url || '');
  if (!match) return null;
  const path = decodeURIComponent(match[1]);
  return path.startsWith(`uploads/${uid}/`) || path.startsWith(`users/${uid}/`) ? path : null;
}

async function deleteStorage(uid: string, avatarUrl: string, deletePosts: boolean) {
  // With emulated Firestore but no Storage emulator, never reach a real bucket.
  const emulated = process.env.FUNCTIONS_EMULATOR === 'true' || !!process.env.FIRESTORE_EMULATOR_HOST;
  if (emulated && !process.env.FIREBASE_STORAGE_EMULATOR_HOST) return;
  try {
    const bucket = getStorage().bucket();
    await bucket.deleteFiles({ prefix: `users/${uid}/` });
    const avatarPath = ownStoragePath(avatarUrl, uid);
    if (avatarPath) await bucket.file(avatarPath).delete({ ignoreNotFound: true });
    if (deletePosts) {
      // uploads/{uid}/ also holds post images, so it is only cleared when posts are deleted.
      await bucket.deleteFiles({ prefix: `uploads/${uid}/` });
      await bucket.deleteFiles({ prefix: `posts/${uid}/` });
    }
  } catch (e) {
    console.error(`Storage cleanup failed for ${uid}`, e);
  }
}

// Final purge (Flow: Account Deletion, 3.). Safe to re-run: the private account doc, which marks the
// account for purging, is deleted last, so a failed run is retried the next day.
async function purgeAccount(uid: string, deletePosts: boolean) {
  const userRef = db.collection('users').doc(uid);
  const profile = (await userRef.get()).data() || {};

  // The /usernames claim is released (only if it still belongs to this user).
  if (profile.username) {
    const claimRef = db.collection('usernames').doc(profile.username);
    if ((await claimRef.get()).data()?.uid === uid) await claimRef.delete();
  }

  // Event registrations: open seats are freed through removeAttendee, then every attendee doc goes.
  await cancelActiveRegistrations(uid);
  await deleteAll((await db.collectionGroup('attendees').where('userId', '==', uid).get()).docs);
  await deleteAll((await db.collectionGroup('ratings').where('userId', '==', uid).get()).docs);

  // Memberships, votes, role and Collab applications (triggers adjust the counters).
  await deleteAll((await db.collectionGroup('members').where('userId', '==', uid).get()).docs);
  await deleteAll((await db.collectionGroup('votes').where('userId', '==', uid).get()).docs);
  await deleteAll((await db.collectionGroup('applicants').where('userId', '==', uid).get()).docs);

  // Follow graph, both directions, counters adjusted.
  await removeFollowGraph(uid);

  // Blocks (theirs and others' of them), contacts on both sides, and contact requests either way.
  const [ownBlocks, blocksOfThem, ownConnections, requestsFrom, requestsTo] = await Promise.all([
    db.collection(`users/${uid}/blocks`).get(),
    db.collectionGroup('blocks').where('blockedUid', '==', uid).get(),
    db.collection(`users/${uid}/connections`).get(),
    db.collection('contactRequests').where('from', '==', uid).get(),
    db.collection('contactRequests').where('to', '==', uid).get(),
  ]);
  await deleteAll([...ownBlocks.docs, ...blocksOfThem.docs, ...ownConnections.docs, ...requestsFrom.docs, ...requestsTo.docs]);
  await commitInChunks(ownConnections.docs.map((c) => (b: FirebaseFirestore.WriteBatch) => b.delete(connectionRef(c.id, uid))));

  // Notifications, MindSpark sessions (with messages), reports and safety alerts.
  await deleteAll((await db.collection('notifications').where('receiverId', '==', uid).get()).docs);
  await deleteAll((await db.collection('telegramChats').where('uid', '==', uid).get()).docs);
  await db.doc(`usageUsers/${uid}`).delete();
  // SU (the bot): club requests (a name and a pitch), held Telegram messages, unused link codes,
  // the channel join and where they were in a conversation with the bot.
  const [clubRequests, telegramQueue, linkCodes] = await Promise.all([
    db.collection('suClubRequests').where('uid', '==', uid).get(),
    db.collection('telegramQueue').where('uid', '==', uid).get(),
    db.collection('telegramLinkCodes').where('uid', '==', uid).get(),
  ]);
  await deleteAll([...clubRequests.docs, ...telegramQueue.docs, ...linkCodes.docs]);
  await Promise.all([db.doc(`suJoins/${uid}`).delete(), db.doc(`suState/${uid}`).delete(), db.doc(`suAdmins/${uid}`).delete()]);
  for (const session of (await db.collection('mindspark_sessions').where('userId', '==', uid).get()).docs) {
    await db.recursiveDelete(session.ref);
  }
  await deleteAll((await db.collection('mindspark_reports').where('userId', '==', uid).get()).docs);
  await deleteAll((await db.collection('safetyAlerts').where('uid', '==', uid).get()).docs);

  // Remaining posts and comments render as "Deleted user"; ticked ones are soft-deleted too.
  const contentUpdate = { authorName: 'Deleted user', authorAvatar: null, authorLeaderOf: null, ...(deletePosts ? { isDeleted: true } : {}) };
  const posts = (await db.collection('posts').where('authorId', '==', uid).get()).docs
    .filter((p) => p.data().authorType !== 'Project'); // project-authored posts belong to the project
  const comments = (await db.collectionGroup('comments').where('authorId', '==', uid).get()).docs;
  await commitInChunks([...posts, ...comments].map((d) => (b: FirebaseFirestore.WriteBatch) => b.update(d.ref, contentUpdate)));

  await deleteStorage(uid, String(profile.avatarUrl || profile.photoURL || ''), deletePosts);

  // The public doc is ANONYMIZED, not deleted (referential integrity). isDeleted drops it from search.
  await userRef.set({
    fullName: 'Deleted user',
    username: '',
    profileUrl: '',
    avatarUrl: '',
    bio: '',
    intendedMajor: '',
    dreamUniversity: '',
    languages: [],
    skills: [],
    externalLinks: {},
    isAvailableForProjects: false,
    gameScores: {},
    profileCompletion: 0,
    isPendingDeletion: false,
    isDeleted: true,
    deletedAt: FieldValue.serverTimestamp(),
    displayName: FieldValue.delete(), // legacy fields
    photoURL: FieldValue.delete(),
    headline: FieldValue.delete(),
  }, { merge: true });

  try {
    await getAuth().deleteUser(uid);
  } catch (e) {
    if ((e as { code?: string }).code !== 'auth/user-not-found') throw e;
  }

  // Last: every private doc (rate limits, then the account doc that marks the purge).
  const privateDocs = (await userRef.collection('private').get()).docs;
  await deleteAll(privateDocs.filter((d) => d.id !== 'account'));
  await userRef.collection('private').doc('account').delete();
}

export const purgeDeletedAccounts = fnWith({ timeoutSeconds: 540 })
  .pubsub.schedule('every 24 hours').onRun(reported('purgeDeletedAccounts', async () => {
    // The account doc lives in the `private` collection (users/{uid}/private/account).
    const due = await db.collectionGroup('private')
      .where('deletionScheduledFor', '<=', Timestamp.now())
      .get();
    for (const accountDoc of due.docs) {
      const uid = accountDoc.ref.parent.parent?.id;
      if (accountDoc.id !== 'account' || !uid) continue;
      try {
        console.log(`Starting final purge for user: ${uid}`);
        await purgeAccount(uid, accountDoc.data().deletePostsFlag === true);
      } catch (e) {
        console.error(`Purge failed for ${uid}; it will be retried on the next run`, e);
      }
    }
    return null;
  }));


// --- PROFILE COMPLETION TRIGGER ---
export const onUserUpdate = fn.firestore
  .document('users/{uid}')
  .onUpdate(reported('onUserUpdate', async (change, context) => {
    const data = change.after.data();
    
    // Progressive Onboarding: 5 steps x 20%
    let score = 0;
    if (data.photoURL || data.avatarUrl) score += 20;
    if (data.intendedMajor && data.dreamUniversity) score += 20;
    if (data.skills && data.skills.length >= 3) score += 20;
    if (data.bio) score += 20;
    // Links are private by default; hasLinks says they exist without showing them.
    if (data.hasLinks === true || (data.externalLinks && Object.values(data.externalLinks).some(Boolean))) score += 20;

    if (data.profileCompletion !== score) {
      await change.after.ref.update({
        profileCompletion: score
      });
    }
  }));

// ---- Account bootstrap: public + private user docs are created server-side only ----
export const initAccount = fn.https.onCall(reported('initAccount', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'initAccount');

  const userRef = db.collection('users').doc(uid);
  const accountRef = userRef.collection('private').doc('account');
  const authUser = await getAuth().getUser(uid);

  // The Auth profile's name and photo can be set by the client itself, so a new profile takes them
  // only through the same checks as updateProfile: the name screened (dropped if it fails), the photo
  // only if it's a Google account photo (anything else would be an unchecked outside image).
  let startName = '';
  let startPhoto = '';
  if (!(await userRef.get()).exists) {
    const name = String(authUser.displayName || '').trim().slice(0, 100);
    if (name) startName = await screenText([name]).then(() => name, () => '');
    startPhoto = isGooglePhoto(authUser.photoURL || '') ? String(authUser.photoURL) : '';
  }

  await db.runTransaction(async (t) => {
    const [userSnap, accountSnap] = await Promise.all([t.get(userRef), t.get(accountRef)]);
    if (!userSnap.exists) {
      t.set(userRef, {
        uid,
        fullName: startName,
        username: '',
        profileUrl: '',
        avatarUrl: startPhoto,
        bio: '',
        intendedMajor: '',
        dreamUniversity: '',
        languages: [],
        skills: [],
        externalLinks: {},
        isAvailableForProjects: true,
        profileCompletion: 0,
        followingCount: 0,
        followersCount: 0,
        isSuspended: false,
        isPendingDeletion: false,
        isDeleted: false,
        createdAt: FieldValue.serverTimestamp(),
      });
    }
    if (!accountSnap.exists) {
      t.set(accountRef, {
        email: authUser.email || null,
        role: 'Student',
        lastLogin: FieldValue.serverTimestamp(),
        notificationPrefs: {
          eventReminders: true,
          applicationUpdates: true,
          collabRequests: true,
          mentions: true,
          comments: true,
        },
        dismissedAnnouncements: [],
      });
    }
  });
  return { success: true };
}));
