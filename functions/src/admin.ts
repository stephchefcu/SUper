// The Admin portal's callables (SuperAdmin only, each written to the audit log), and the feedback
// students send that admins answer in Admin → Feedback.
import * as functions from 'firebase-functions/v1';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import {
  commitInChunks, db, enforceRateLimit, fn, fnWith, noteText, notificationDoc, notifyClubAudience, notifyMany,
  projectLeaderIds, reported, requireActiveCaller, requireBoolean, requireDocId, requireString,
  requireStringArray, requireSuperAdmin, userError, writeAudit,
} from './core';
import { forgetAiConfig, forgetBlocklist } from './moderation';
import { LEGAL_TERMS_REF, termsVersionOf } from './accounts';
import { forgetBranches } from './people';
import { FEATURE_KEYS } from './clubs';
import { removeAttendee } from './event-registration';
import { extractMentions, notifyComment, notifyMentions } from './community';

// ---- Feedback ----
const FEEDBACK_CATEGORIES = ['Bug Report', 'Feature Request', 'General Feedback'];

export const submitFeedback = fn.https.onCall(reported('submitFeedback', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'feedback');

  const category = requireString(data?.category, 'category', 50);
  if (!FEEDBACK_CATEGORIES.includes(category)) {
    throw new functions.https.HttpsError('invalid-argument', 'Invalid category.');
  }
  const details = requireString(data?.details, 'details', 5000);
  const userAgent = requireString(data?.userAgent, 'userAgent', 500, false);

  const ref = await db.collection('feedback').add({
    userId: uid,
    category,
    details,
    userAgent: userAgent || null,
    status: 'Open',
    createdAt: FieldValue.serverTimestamp(),
  });
  return { id: ref.id };
}));

// =====================================================================================
// Step 5: Admin Portal. Every admin action is a SuperAdmin callable (role from the ID token's
// custom claim, never from a document) and is written to the append-only /auditLog.
// =====================================================================================


// ---- Approvals Inbox ----
const SUBMISSION_NOTIFICATIONS: Record<string, Record<string, string>> = {
  project: { approve: 'ProjectApproved', reject: 'ProjectRejected', requestChanges: 'ProjectChangesRequested' },
  event: { approve: 'EventApproved', reject: 'EventRejected', requestChanges: 'EventChangesRequested' },
};
const SUBMISSION_COLLECTIONS: Record<string, string> = { project: 'projects', event: 'events' };
const SUBMISSION_PATHS: Record<string, string> = { project: 'clubs', event: 'events' };

export const adminDecideSubmission = fn.https.onCall(reported('adminDecideSubmission', async (data, context) => {
  const adminId = await requireSuperAdmin(context);
  const kind = requireString(data?.kind, 'kind', 20);
  const id = requireDocId(data?.id, 'id', 128);
  const decision = requireString(data?.decision, 'decision', 20);
  const note = requireString(data?.note, 'note', 2000, false);
  if (!['project', 'event', 'projectEdit', 'eventEdit'].includes(kind) || !['approve', 'reject', 'requestChanges'].includes(decision)) {
    throw new functions.https.HttpsError('invalid-argument', 'Invalid decision.');
  }
  if (decision !== 'approve' && !note) {
    throw new functions.https.HttpsError('invalid-argument', 'A reason is required.');
  }

  // Post-Approval Edits: approve copies the reviewed fields onto the live doc; reject leaves it untouched.
  if (kind === 'projectEdit' || kind === 'eventEdit') {
    if (decision === 'requestChanges') {
      throw new functions.https.HttpsError('invalid-argument', 'Edits can only be approved or rejected.');
    }
    const isEvent = kind === 'eventEdit';
    const liveRef = db.collection(isEvent ? 'events' : 'projects').doc(id);
    const editRef = liveRef.collection('private').doc('pendingEdit');
    const [liveSnap, editSnap] = await Promise.all([liveRef.get(), editRef.get()]);
    const edit = editSnap.data();
    const live = liveSnap.data();
    if (!edit || !live) throw new functions.https.HttpsError('not-found', 'This edit was already handled.');
    // An edit can only go live on a project / event that is itself still live.
    if (decision === 'approve' && (live.approvalStatus !== 'Approved' || (isEvent && live.status === 'Cancelled'))) {
      throw new functions.https.HttpsError('failed-precondition',
        `This ${isEvent ? 'event' : 'project'} is no longer live (${isEvent && live.status === 'Cancelled' ? 'cancelled' : String(live.approvalStatus).toLowerCase()}). Reject the edit instead.`);
    }
    const batch = db.batch();
    // A changed virtual link reaches attendees through onEventUpdate's EventUpdate.
    if (decision === 'approve') batch.update(liveRef, { ...edit.fields, updatedAt: FieldValue.serverTimestamp() });
    batch.delete(editRef);
    await batch.commit();

    const nameKey = isEvent ? 'title' : 'name';
    const name = (decision === 'approve' ? edit.fields?.[nameKey] : undefined) || live[nameKey] || (isEvent ? 'your event' : 'your club');
    await notifyMany(await projectLeaderIds(isEvent ? live.projectId : id), {
      senderId: 'system',
      type: decision === 'approve' ? 'EditApproved' : 'EditRejected',
      ...(decision === 'approve' ? noteText('editApproved', { name }) : noteText('editRejected', { name, note })),
      linkUrl: `/${isEvent ? 'events' : 'clubs'}/${id}`,
    });
    await writeAudit(adminId, decision === 'approve' ? 'approveEdit' : 'rejectEdit', isEvent ? 'event' : 'project', id, note ? { note } : {});
    return { success: true };
  }

  const ref = db.collection(SUBMISSION_COLLECTIONS[kind]).doc(id);
  // One transaction: two admins deciding the same submission at once can't both succeed.
  const item = await db.runTransaction(async (t) => {
    const current = (await t.get(ref)).data();
    if (!current) throw new functions.https.HttpsError('not-found', 'Submission not found.');
    if (current.approvalStatus !== 'Pending') {
      throw new functions.https.HttpsError('failed-precondition', 'This submission was already decided.');
    }
    if (kind === 'event' && decision === 'approve') {
      // An event goes live only under a live project, and only before it starts.
      const project = (await t.get(db.collection('projects').doc(current.projectId))).data();
      if (project?.approvalStatus !== 'Approved') {
        throw new functions.https.HttpsError('failed-precondition',
          `Its project isn't live (${String(project?.approvalStatus || 'missing').toLowerCase()}). Reject the event instead.`);
      }
      if ((current.startDateTime?.toMillis?.() ?? 0) <= Date.now()) {
        throw new functions.https.HttpsError('failed-precondition', 'This event has already started. Reject it instead.');
      }
    }

    if (decision === 'approve') {
      t.update(ref, { approvalStatus: 'Approved', approvedAt: FieldValue.serverTimestamp(), approvedBy: adminId, changesRequested: FieldValue.delete() });
    } else if (decision === 'reject') {
      // Soft delete: rejected items are kept for history, never hard-deleted.
      t.update(ref, { approvalStatus: 'Rejected', rejectionReason: note, rejectedAt: FieldValue.serverTimestamp(), changesRequested: FieldValue.delete() });
    } else {
      // Stays Pending; the creator edits it and it keeps its place in the queue with an "Updated" badge.
      t.update(ref, { changesRequested: { note, at: FieldValue.serverTimestamp() } });
    }
    return current;
  });

  const name = item.name || item.title || 'your submission';
  const receivers = kind === 'project'
    ? await projectLeaderIds(id)
    : (item.createdBy ? [item.createdBy] : await projectLeaderIds(item.projectId));
  const messages = {
    approve: noteText('submissionApproved', { name }),
    reject: noteText('submissionRejected', { name, note }),
    requestChanges: noteText('changesRequested', { name, note }),
  };
  await notifyMany(receivers, {
    senderId: 'system',
    type: SUBMISSION_NOTIFICATIONS[kind][decision],
    ...messages[decision],
    linkUrl: `/${SUBMISSION_PATHS[kind]}/${id}`,
  });
  // A student group's event that just went live: tell the club's followers and members (a series once).
  if (kind === 'event' && decision === 'approve' && (!item.seriesIndex || item.seriesIndex === 1)) {
    await notifyClubAudience(item.projectId, id, String(item.title || ''), item.createdBy);
  }
  await writeAudit(adminId, `${decision}${kind.charAt(0).toUpperCase()}${kind.slice(1)}`, kind, id, note ? { note } : {});
  return { success: true };
}));

// ---- User Directory & Moderation: suspension and roles ----
export async function removeFollowGraph(uid: string) {
  const userRef = db.collection('users').doc(uid);
  const [following, followers] = await Promise.all([
    userRef.collection('following').get(),
    userRef.collection('followers').get(),
  ]);
  const ops: Array<(b: FirebaseFirestore.WriteBatch) => void> = [];
  for (const f of following.docs) {
    // Prefixed docs carry targetType / targetId; legacy docs are keyed by the followed user's ID.
    const targetType = f.data().targetType || (f.id.startsWith('project_') ? 'project' : 'user');
    const targetId = f.data().targetId || f.id.replace(/^(user|project)_/, '');
    const targetRef = db.collection(targetType === 'project' ? 'projects' : 'users').doc(targetId);
    ops.push((b) => b.delete(targetRef.collection('followers').doc(uid)));
    ops.push((b) => b.update(targetRef, { [targetType === 'project' ? 'followerCount' : 'followersCount']: FieldValue.increment(-1) }));
    ops.push((b) => b.delete(f.ref));
  }
  for (const f of followers.docs) {
    const followerRef = db.collection('users').doc(f.id);
    ops.push((b) => b.delete(followerRef.collection('following').doc(`user_${uid}`)));
    ops.push((b) => b.delete(followerRef.collection('following').doc(uid))); // legacy
    ops.push((b) => b.update(followerRef, { followingCount: FieldValue.increment(-1) }));
    ops.push((b) => b.delete(f.ref));
  }
  ops.push((b) => b.update(userRef, { followingCount: 0, followersCount: 0 }));
  await commitInChunks(ops);
}


// Suspended Account & Effects. A suspension is reversible: the account is signed out, blocked from
// every write and hidden (profile unavailable, off the leaderboards), but nothing of theirs is deleted.
// Follows, memberships, posts and scores stay; unsuspendUser puts them back on the leaderboards.
// Only upcoming registrations are cancelled, so their seats go to the waitlist. Projects they lead
// alone keep running (archiving would cancel events for everyone else); the admin sees which.
export const suspendUser = fnWith({ timeoutSeconds: 300 }).https.onCall(reported('suspendUser', async (data, context) => {
  const adminId = await requireSuperAdmin(context);
  const uid = requireDocId(data?.uid, 'uid', 128);
  const reason = requireString(data?.reason, 'reason', 500);
  if (uid === adminId) throw new functions.https.HttpsError('failed-precondition', 'You cannot suspend yourself.');

  const authUser = await getAuth().getUser(uid);
  if (authUser.customClaims?.role === 'SuperAdmin') {
    throw new functions.https.HttpsError('failed-precondition', 'Remove the SuperAdmin role before suspending this account.');
  }

  // 1. Claim (merged, so other claims survive) + revoke refresh tokens
  await getAuth().setCustomUserClaims(uid, { ...(authUser.customClaims || {}), suspended: true });
  await getAuth().revokeRefreshTokens(uid);

  // 2. Public flag (the client listener redirects immediately) + private reason
  await db.collection('users').doc(uid).update({ isSuspended: true });
  await db.doc(`users/${uid}/private/account`).set({
    suspensionReason: reason, suspendedAt: FieldValue.serverTimestamp(), suspendedBy: adminId,
  }, { merge: true });

  // 3. Registrations and waitlist spots for events that have not ended
  const attendance = await db.collectionGroup('attendees').where('userId', '==', uid).get();
  let cancelledRegistrations = 0;
  for (const a of attendance.docs) {
    if (!['Registered', 'Waitlisted', 'Applied'].includes(a.data().status)) continue; // Applied: a request to join, with answers
    const eventRef = a.ref.parent.parent;
    if (!eventRef) continue;
    const event = (await eventRef.get()).data();
    if (!event || (event.endDateTime && event.endDateTime.toMillis() < Date.now())) continue;
    try {
      await removeAttendee(eventRef.id, uid);
      cancelledRegistrations++;
    } catch (e) {
      console.error(`suspendUser: could not cancel registration for event ${eventRef.id}`, e);
    }
  }

  // 4. Projects they lead with no other Leader keep running; listed so the admin can promote someone.
  const memberships = await db.collectionGroup('members').where('userId', '==', uid).get();
  const soleLedProjects: Array<{ id: string; name: string }> = [];
  for (const m of memberships.docs) {
    if (m.data().role !== 'Leader') continue;
    const projectId = m.data().projectId || m.ref.parent.parent?.id;
    if (!projectId) continue;
    const otherLeaders = (await projectLeaderIds(projectId)).filter((id) => id !== uid);
    const project = (await db.collection('projects').doc(projectId).get()).data();
    if (otherLeaders.length === 0 && project && project.approvalStatus !== 'Archived') {
      soleLedProjects.push({ id: projectId, name: project.name || 'Untitled project' });
    }
  }

  // Search skips suspended users on its own.

  await writeAudit(adminId, 'suspendUser', 'user', uid, { reason, cancelledRegistrations, soleLedProjects: soleLedProjects.map((p) => p.id) });
  return { success: true, cancelledRegistrations, soleLedProjects };
}));

// Lifts the suspension and puts their best scores back on the leaderboards. Registrations cancelled
// by the suspension are not restored (those seats went to the waitlist).
export const unsuspendUser = fn.https.onCall(reported('unsuspendUser', async (data, context) => {
  const adminId = await requireSuperAdmin(context);
  const uid = requireDocId(data?.uid, 'uid', 128);
  const authUser = await getAuth().getUser(uid);
  const claims = { ...(authUser.customClaims || {}) };
  delete claims.suspended;
  await getAuth().setCustomUserClaims(uid, claims);
  await db.collection('users').doc(uid).update({ isSuspended: false });
  await db.doc(`users/${uid}/private/account`).set({
    suspensionReason: FieldValue.delete(), suspendedAt: FieldValue.delete(), suspendedBy: FieldValue.delete(),
  }, { merge: true });
  await writeAudit(adminId, 'unsuspendUser', 'user', uid);
  return { success: true };
}));

export const setUserRole = fn.https.onCall(reported('setUserRole', async (data, context) => {
  const adminId = await requireSuperAdmin(context);
  const uid = requireDocId(data?.uid, 'uid', 128);
  const role = requireString(data?.role, 'role', 20);
  if (!['Student', 'SuperAdmin'].includes(role)) throw new functions.https.HttpsError('invalid-argument', 'Invalid role.');
  if (uid === adminId && role !== 'SuperAdmin') {
    throw new functions.https.HttpsError('failed-precondition', 'You cannot remove your own SuperAdmin role.');
  }
  const authUser = await getAuth().getUser(uid);
  const previousRole = authUser.customClaims?.role || 'Student';
  await getAuth().setCustomUserClaims(uid, { ...(authUser.customClaims || {}), role });
  // Demotion takes effect at once instead of after the next hourly token refresh
  if (previousRole === 'SuperAdmin' && role !== 'SuperAdmin') await getAuth().revokeRefreshTokens(uid);
  await db.doc(`users/${uid}/private/account`).set({ role }, { merge: true }); // display mirror only
  await writeAudit(adminId, 'setUserRole', 'user', uid, { from: previousRole, to: role });
  return { success: true };
}));

// ---- Content moderation: reported posts/comments and the quarantine queue ----
export const adminModerateContent = fn.https.onCall(reported('adminModerateContent', async (data, context) => {
  const adminId = await requireSuperAdmin(context);
  const postId = requireDocId(data?.postId, 'postId', 128);
  const commentId = requireDocId(data?.commentId, 'commentId', 128, false);
  const action = requireString(data?.action, 'action', 30);
  if (!['delete', 'dismissReports', 'approveQuarantine'].includes(action)) {
    throw new functions.https.HttpsError('invalid-argument', 'Invalid action.');
  }
  const ref = commentId ? db.doc(`posts/${postId}/comments/${commentId}`) : db.collection('posts').doc(postId);
  if (!(await ref.get()).exists) throw userError('not-found', 'contentNotFound');

  const openReports = await db.collection('reports')
    .where('targetType', '==', commentId ? 'Comment' : 'Post')
    .where('targetId', '==', commentId || postId)
    .where('status', '==', 'Open').get();
  const closeReports = (status: string) => commitInChunks(openReports.docs.map((r) => (b: FirebaseFirestore.WriteBatch) =>
    b.update(r.ref, { status, decidedBy: adminId, decidedAt: FieldValue.serverTimestamp() })));

  if (action === 'delete') {
    // Soft delete; a post's comments are cascade-soft-deleted by cascadeDeleteComments.
    await ref.update({ isDeleted: true, deletedBy: adminId, deletedAt: FieldValue.serverTimestamp() });
    await closeReports('ActionTaken');
  } else if (action === 'approveQuarantine') {
    const content = (await ref.get()).data() || {};
    await ref.update({ isQuarantined: false, quarantineReason: null, reviewedBy: adminId, reviewedAt: FieldValue.serverTimestamp() });
    // The content has now passed review, so its mentions (and, for a comment, its author/reply
    // notifications) go out.
    const mentioned = await notifyMentions(extractMentions(`${content.title || ''} ${content.content || ''}`), content.authorId,
      commentId ? 'comment' : 'post', commentId ? `/community?post=${postId}#comment-${commentId}` : `/community?post=${postId}`);
    if (commentId) await notifyComment(postId, commentId, { authorId: content.authorId, parentId: content.parentId }, mentioned);
  } else {
    // Dismiss: the reports are closed and the item leaves the reported queue.
    await closeReports('Dismissed');
    await ref.update({ flagCount: 0, reportsDismissedAt: FieldValue.serverTimestamp() });
  }
  await writeAudit(adminId, action, commentId ? 'comment' : 'post', commentId || postId, commentId ? { postId } : {});
  return { success: true };
}));

// ---- Feedback Inbox ----
export const adminHandleFeedback = fn.https.onCall(reported('adminHandleFeedback', async (data, context) => {
  const adminId = await requireSuperAdmin(context);
  const feedbackId = requireDocId(data?.feedbackId, 'feedbackId', 128);
  const action = requireString(data?.action, 'action', 20);
  if (!['reply', 'resolve', 'reopen'].includes(action)) throw new functions.https.HttpsError('invalid-argument', 'Invalid action.');
  const ref = db.collection('feedback').doc(feedbackId);
  const ticket = (await ref.get()).data();
  if (!ticket) throw new functions.https.HttpsError('not-found', 'Ticket not found.');

  if (action === 'reply') {
    const message = requireString(data?.message, 'message', 1000);
    await db.collection('notifications').add(notificationDoc({
      receiverId: ticket.userId,
      senderId: 'system',
      type: 'FeedbackReply',
      ...noteText('feedbackReply', { reply: message }),
    }));
    await ref.update({ replies: FieldValue.arrayUnion({ message, adminId, at: Timestamp.now() }), lastRepliedAt: FieldValue.serverTimestamp() });
  } else {
    await ref.update({ status: action === 'resolve' ? 'Resolved' : 'Open', statusChangedAt: FieldValue.serverTimestamp() });
  }
  await writeAudit(adminId, `${action}Feedback`, 'feedback', feedbackId);
  return { success: true };
}));

// ---- System Settings ----
// Taxonomy lists stay in settings/global as the ACTIVE arrays every dropdown reads, plus
// settings/global.retired.{list}. Retiring hides a value from new input; existing data keeps it.
// Items are never hard-deleted, so old data never points at a missing value.
const TAXONOMY_LISTS = ['projectCategories', 'eventTags', 'majors', 'skills', 'universities', 'branches'];

export const adminUpdateTaxonomy = fn.https.onCall(reported('adminUpdateTaxonomy', async (data, context) => {
  const adminId = await requireSuperAdmin(context);
  const list = requireString(data?.list, 'list', 40);
  const action = requireString(data?.action, 'action', 20);
  const value = requireString(data?.value, 'value', 100);
  if (!TAXONOMY_LISTS.includes(list) || !['add', 'retire', 'reactivate'].includes(action)) {
    throw new functions.https.HttpsError('invalid-argument', 'Invalid taxonomy change.');
  }
  const ref = db.doc('settings/global');
  await db.runTransaction(async (t) => {
    const current = (await t.get(ref)).data() || {};
    const active: string[] = [...(current[list] || [])];
    const retired: string[] = [...(current.retired?.[list] || [])];
    if (action === 'add') {
      if (active.includes(value)) throw new functions.https.HttpsError('already-exists', 'This item already exists.');
      if (retired.includes(value)) throw new functions.https.HttpsError('already-exists', 'This item is retired. Reactivate it instead.');
      active.push(value);
    } else if (action === 'retire') {
      if (!active.includes(value)) throw new functions.https.HttpsError('not-found', 'Item not found.');
      active.splice(active.indexOf(value), 1);
      retired.push(value);
    } else {
      if (!retired.includes(value)) throw new functions.https.HttpsError('not-found', 'Item not found.');
      retired.splice(retired.indexOf(value), 1);
      active.push(value);
    }
    t.set(ref, { [list]: active, retired: { ...(current.retired || {}), [list]: retired } }, { merge: true });
  });
  if (list === 'branches') forgetBranches();
  await writeAudit(adminId, `${action}Taxonomy`, 'taxonomy', list, { value });
  return { success: true };
}));

export const adminSetConfig = fn.https.onCall(reported('adminSetConfig', async (data, context) => {
  const adminId = await requireSuperAdmin(context);
  const key = requireString(data?.key, 'key', 20);
  const value = data?.value || {};
  let doc: Record<string, unknown>;

  if (key === 'ai') {
    doc = {
      classifierModel: requireString(value.classifierModel, 'classifierModel', 100),
    };
    forgetAiConfig();
  } else if (key === 'moderation') {
    doc = { blocklist: requireStringArray(value.blocklist, 'blocklist', 5000, 100).map((w) => w.toLowerCase()) };
    forgetBlocklist();
  } else if (key === 'features') {
    const next = Object.fromEntries(FEATURE_KEYS.map((k) => [k, value[k] === true]));
    await db.doc('settings/global').set({ features: next }, { merge: true });
    await writeAudit(adminId, 'setConfig', 'config', 'features', next);
    return { success: true };
  } else if (key === 'standing') {
    // Club standing rules live on settings/global (readable by everyone signed in), not /config.
    const n = (v: unknown, lo: number, hi: number) => {
      const x = Number(v);
      if (!Number.isInteger(x) || x < lo || x > hi) throw new functions.https.HttpsError('invalid-argument', 'Invalid standing rules.');
      return x;
    };
    const day = (v: unknown) => {
      const m = /^(\d\d)-(\d\d)$/.exec(String(v || ''));
      if (!m || +m[1] < 1 || +m[1] > 12 || +m[2] < 1 || +m[2] > 31) throw new functions.https.HttpsError('invalid-argument', 'Invalid semester date.');
      return m[0];
    };
    const rules = {
      minCheckIns: n(value.minCheckIns, 1, 500), minimum: n(value.minimum, 0, 50), good: n(value.good, 1, 50),
      fallStart: day(value.fallStart), springStart: day(value.springStart), springEnd: day(value.springEnd),
    };
    if (rules.good < rules.minimum) throw new functions.https.HttpsError('invalid-argument', 'Good standing must be at least the minimum.');
    if (!(rules.springStart < rules.springEnd && rules.springEnd < rules.fallStart)) {
      throw new functions.https.HttpsError('invalid-argument', 'Spring must start before it ends, and fall must start after spring ends.');
    }
    await db.doc('settings/global').set({ clubStanding: rules }, { merge: true });
    await writeAudit(adminId, 'setConfig', 'config', 'standing');
    return { success: true };
  } else {
    throw new functions.https.HttpsError('invalid-argument', 'Unknown setting.');
  }
  await db.doc(`config/${key}`).set({ ...doc, updatedBy: adminId, updatedAt: FieldValue.serverTimestamp() });
  await writeAudit(adminId, 'setConfig', 'config', key,
    key === 'moderation' ? { words: (doc.blocklist as string[]).length } : doc);
  return { success: true };
}));

// ---- System Settings > Legal: drafts stay private; publishing bumps the version for everyone ----
export const adminLegal = fn.https.onCall(reported('adminLegal', async (data, context) => {
  const adminId = await requireSuperAdmin(context);
  const action = requireString(data?.action, 'action', 20);
  if (!['saveDraft', 'publish'].includes(action)) throw new functions.https.HttpsError('invalid-argument', 'Invalid action.');
  const terms = requireString(data?.terms, 'terms', 100000);
  const privacy = requireString(data?.privacy, 'privacy', 100000);

  if (action === 'saveDraft') {
    const batch = db.batch();
    for (const [name, bodyMarkdown] of [['terms', terms], ['privacy', privacy]]) {
      batch.set(db.doc(`legalDrafts/${name}`), { bodyMarkdown, updatedBy: adminId, updatedAt: FieldValue.serverTimestamp() });
    }
    await batch.commit();
    return { success: true };
  }

  const version = await db.runTransaction(async (t) => {
    const current = Number(termsVersionOf(await t.get(LEGAL_TERMS_REF()))) || 0;
    const next = String(current + 1);
    for (const [name, bodyMarkdown] of [['terms', terms], ['privacy', privacy]]) {
      t.set(db.doc(`legal/${name}`), { version: next, lastUpdated: FieldValue.serverTimestamp(), bodyMarkdown });
      t.delete(db.doc(`legalDrafts/${name}`));
    }
    return next;
  });
  await writeAudit(adminId, 'publishLegal', 'legal', 'terms+privacy', { version });
  return { success: true, version };
}));

// ---- Broadcast Center: one announcement doc, read by every client on startup (O(1)) ----
export const adminCreateAnnouncement = fn.https.onCall(reported('adminCreateAnnouncement', async (data, context) => {
  const adminId = await requireSuperAdmin(context);
  const title = requireString(data?.title, 'title', 120);
  const message = requireString(data?.message, 'message', 2000);
  const type = requireString(data?.type, 'type', 20);
  if (!['Maintenance', 'FeatureUpdate', 'Alert'].includes(type)) throw new functions.https.HttpsError('invalid-argument', 'Invalid type.');
  const linkUrl = requireString(data?.linkUrl, 'linkUrl', 500, false);
  const isDismissible = data?.isDismissible === undefined ? true : requireBoolean(data.isDismissible, 'isDismissible');
  const activeDays = data?.activeDays === undefined ? 7 : Number(data.activeDays);
  if (!Number.isInteger(activeDays) || activeDays < 1 || activeDays > 30) {
    throw new functions.https.HttpsError('invalid-argument', 'Active period must be 1-30 days.');
  }
  const now = Date.now();
  const ref = await db.collection('system_announcements').add({
    authorId: adminId, title, message, linkUrl: linkUrl || null, type, isDismissible,
    activeFrom: Timestamp.fromMillis(now),
    activeUntil: Timestamp.fromMillis(now + activeDays * 24 * 3600e3),
    createdAt: FieldValue.serverTimestamp(),
  });
  await writeAudit(adminId, 'broadcast', 'announcement', ref.id, { title, type, activeDays });
  return { id: ref.id };
}));

export const adminEndAnnouncement = fn.https.onCall(reported('adminEndAnnouncement', async (data, context) => {
  const adminId = await requireSuperAdmin(context);
  const id = requireDocId(data?.id, 'id', 128);
  await db.collection('system_announcements').doc(id).update({ activeUntil: Timestamp.now() });
  await writeAudit(adminId, 'endBroadcast', 'announcement', id);
  return { success: true };
}));
