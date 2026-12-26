// Clubs (projects in the data): submission, joining and leaving, join settings, officers, role
// applications, the roster, settings and reviewed edits, becoming official, archive and restore, and
// deleting a club with no history.
import * as functions from 'firebase-functions/v1';
import { FieldValue } from 'firebase-admin/firestore';
import {
  accountRef, commitInChunks, db, enforceRateLimit, fn, fnWith, millis, noteText, notificationDoc, notifyMany,
  prefAllows, projectLeaderIds, reported, requireActiveCaller, requireBoolean, requireDocId, requireLeader,
  requireString, requireStringArray, requireSuperAdmin, requireVerifiedEmail, userError, writeAudit,
} from './core';
import { INTERACTIVE_AI, requireUploadUrl, screenMedia, screenText } from './moderation';
import { blockRef, connectionWrites, isActiveProfile, knownPeople, parseBranch } from './people';
import { dropInvite } from './su-core';

export const cleanupZombieProjects = fn.firestore
  .document('projects/{projectId}/members/{memberId}')
  .onDelete(reported('cleanupZombieProjects', async (snap, context) => {
    const projectId = context.params.projectId;
    const deletedMember = snap.data();

    // Only care if a Leader was deleted
    if (deletedMember.role !== 'Leader') {
      return null;
    }

    const membersRef = db.collection(`projects/${projectId}/members`);
    const leadersQuery = membersRef.where('role', '==', 'Leader').limit(1);
    
    try {
      // A deleted club (deleteProject) has nothing left to archive. An SU club stays open without
      // leaders: SU admins run it and invite the next one.
      const project = await db.collection('projects').doc(projectId).get();
      if (!project.exists || project.data()?.su === true) return null;
      const leadersSnap = await leadersQuery.get();

      // If no leaders remain, archive the project
      if (leadersSnap.empty) {
        console.log(`No leaders found for project ${projectId}. Archiving...`);
        await db.collection('projects').doc(projectId).update({
          approvalStatus: 'Archived',
          archivedAt: FieldValue.serverTimestamp(),
          archivedBy: 'System',
          archivedReason: 'Zero leaders remaining'
        });
        await runArchiveCascade(projectId);
      }
      return null;
    } catch (error) {
      console.error(`Error checking leaders for project ${projectId}:`, error);
      return null;
    }
  }));


// --- PROJECT ARCHIVAL ---
export const archiveProject = fn.https.onCall(reported('archiveProject', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'projectEdits');

  const projectId = requireDocId(data?.projectId, 'projectId');
  await requireLeader(projectId, uid);

  const projectRef = db.doc(`projects/${projectId}`);
  const status = (await projectRef.get()).data()?.approvalStatus;
  if (status === 'Archived') {
    throw userError('failed-precondition', 'alreadyArchived');
  }
  await projectRef.update({
    approvalStatus: 'Archived',
    // Restoring returns to this status, so archiving can never turn a project in review (or rejected)
    // into an approved one.
    archivedFromStatus: status || 'Pending',
    isRecruiting: false,
    archivedAt: FieldValue.serverTimestamp(),
    archivedBy: 'Leader',
  });
  await runArchiveCascade(projectId);
  return { success: true };
}));

// A club with no history can be deleted outright (one made by mistake, say): no events of its own or
// co-hosted, no posts, and nobody in it but the officer asking. Any other club can only be archived:
// members' records, certificates and event history point to it. The club document goes first, so the
// member triggers below find no club to update or archive.
export const deleteProject = fn.https.onCall(reported('deleteProject', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'projectEdits');

  const projectId = requireDocId(data?.projectId, 'projectId');
  await requireLeader(projectId, uid);

  const projectRef = db.doc(`projects/${projectId}`);
  const [events, coHosted, posts, members] = await Promise.all([
    db.collection('events').where('projectId', '==', projectId).limit(1).get(),
    db.collection('events').where('coHostIds', 'array-contains', projectId).limit(1).get(),
    db.collection('posts').where('linkedProjectId', '==', projectId).limit(1).get(),
    projectRef.collection('members').limit(2).get(),
  ]);
  if (!events.empty || !coHosted.empty || !posts.empty || members.docs.some((m) => m.id !== uid)) {
    throw userError('failed-precondition', 'clubHasHistory');
  }

  // Followers' own lists, open co-host invitations and budget lines go with it.
  const [project, followers, invites, budget] = await Promise.all([
    projectRef.get(),
    projectRef.collection('followers').get(),
    db.collection('events').where('coHostInvites', 'array-contains', projectId).get(),
    db.collection('budget').where('projectId', '==', projectId).get(),
  ]);
  await projectRef.delete();
  await commitInChunks([
    ...followers.docs.map((f) => (b: FirebaseFirestore.WriteBatch) => { b.delete(db.doc(`users/${f.id}/following/project_${projectId}`)); }),
    ...invites.docs.map((e) => (b: FirebaseFirestore.WriteBatch) => { b.update(e.ref, { coHostInvites: FieldValue.arrayRemove(projectId) }); }),
    ...budget.docs.map((d) => (b: FirebaseFirestore.WriteBatch) => { b.delete(d.ref); }),
  ]);
  await db.recursiveDelete(projectRef);
  await writeAudit(uid, 'deleteProject', 'project', projectId, { name: project.data()?.name || '', by: 'Leader' });
  return { success: true };
}));

// Archive cascade (Leadership & Archive Cascade, 3.), shared by archiveProject and the zombie safety net.
async function runArchiveCascade(projectId: string) {
  const ops: Array<(batch: FirebaseFirestore.WriteBatch) => void> = [];
  const eventsSnap = await db.collection('events').where('projectId', '==', projectId).get();

  for (const eventDoc of eventsSnap.docs) {
    const event = eventDoc.data();
    if (event.status === 'Cancelled' || event.status === 'Completed') continue;

    if (event.approvalStatus === 'Pending') {
      // Events pending approval are rejected; Leaders get EventRejected.
      ops.push((b) => b.update(eventDoc.ref, { approvalStatus: 'Rejected', rejectionReason: 'Project archived' }));
      if (event.createdBy) {
        ops.push((b) => b.set(db.collection('notifications').doc(), notificationDoc({
          receiverId: event.createdBy,
          senderId: projectId,
          type: 'EventRejected',
          ...noteText('eventWithdrawnArchived', { title: event.title }),
          linkUrl: `/events/${eventDoc.id}`,
        })));
      }
      continue;
    }

    // Upcoming / Active events are cancelled; every Registered and Waitlisted attendee is notified.
    ops.push((b) => b.update(eventDoc.ref, { status: 'Cancelled' }));
    const attendeesSnap = await eventDoc.ref.collection('attendees')
      .where('status', 'in', ['Registered', 'Waitlisted']).get();
    for (const attDoc of attendeesSnap.docs) {
      ops.push((b) => b.set(db.collection('notifications').doc(), notificationDoc({
        receiverId: attDoc.id,
        senderId: projectId,
        type: 'EventCancelled',
        ...noteText('eventCancelledArchived', { title: event.title }),
        linkUrl: `/events/${eventDoc.id}`,
      })));
    }
  }

  // Pending role applications are Declined.
  const appsSnap = await db.collection(`projects/${projectId}/applicants`).where('status', '==', 'Pending').get();
  const applicantAccounts = appsSnap.empty ? [] : await db.getAll(...appsSnap.docs.map((a) => accountRef(a.data().userId || a.id)));
  for (const [i, appDoc] of appsSnap.docs.entries()) {
    ops.push((b) => b.update(appDoc.ref, { status: 'Declined', decidedAt: FieldValue.serverTimestamp() }));
    if (!prefAllows(applicantAccounts[i], 'applicationUpdates')) continue;
    ops.push((b) => b.set(db.collection('notifications').doc(), notificationDoc({
      receiverId: appDoc.data().userId || appDoc.id,
      senderId: projectId,
      type: 'ApplicationDeclined',
      ...noteText('applicationClosedArchived'),
    })));
  }

  await commitInChunks(ops);
}

// Restore (Leadership & Archive Cascade, 4.): only Leader-archived projects; cancelled events stay cancelled.
// The project goes back to the status it was archived from: only one an admin approved comes back live.
// Archives from before archivedFromStatus was stored count as approved only if an admin approved them.
function statusAfterRestore(project: FirebaseFirestore.DocumentData): 'Approved' | 'Pending' | 'Rejected' {
  const from = project.archivedFromStatus;
  if (from === 'Approved' || from === 'Pending' || from === 'Rejected') return from;
  return project.approvedAt ? 'Approved' : 'Pending';
}

export const restoreProject = fn.https.onCall(reported('restoreProject', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'projectEdits');
  const projectId = requireDocId(data?.projectId, 'projectId');
  await requireLeader(projectId, uid);

  const projectRef = db.collection('projects').doc(projectId);
  const approvalStatus = await db.runTransaction(async (t) => {
    const project = (await t.get(projectRef)).data();
    if (project?.approvalStatus !== 'Archived' || project?.archivedBy !== 'Leader') {
      throw userError('failed-precondition', 'restoreLeaderArchivedOnly');
    }
    const next = statusAfterRestore(project);
    t.update(projectRef, { approvalStatus: next, archivedAt: null, archivedBy: null, archivedFromStatus: FieldValue.delete() });
    return next;
  });
  return { success: true, approvalStatus };
}));

// ---- Projects: submission, join, leave ----
// ---- Feature switches (Admin → Settings → Features), on settings/global.features ----
// groupsNeedReview: new student groups wait for SU like official clubs (when nobody can handle reports
// within a day yet). budgets / standing: shown to clubs only once SU Finance and the standing rules are
// ready. All off by default.
export const FEATURE_KEYS = ['groupsNeedReview', 'budgets', 'standing'] as const;
type Features = Record<(typeof FEATURE_KEYS)[number], boolean>;
export async function features(): Promise<Features> {
  const f = (await db.doc('settings/global').get()).data()?.features || {};
  return Object.fromEntries(FEATURE_KEYS.map((k) => [k, f[k] === true])) as Features;
}

// Admin → Clubs: set a club's kind (official club or student group) and its President, e.g. when
// sorting out clubs made before kinds and titles existed. Marks the club as checked.
export const adminUpdateClub = fn.https.onCall(reported('adminUpdateClub', async (data, context) => {
  const adminId = await requireSuperAdmin(context);
  const projectId = requireDocId(data?.projectId, 'projectId', 128);
  const projectRef = db.collection('projects').doc(projectId);
  if (!(await projectRef.get()).exists) throw userError('not-found', 'projectNotFound');
  const update: Record<string, unknown> = { adminCheckedAt: FieldValue.serverTimestamp() };
  if (data?.clubType !== undefined) {
    if (!['group', 'official'].includes(data.clubType)) throw new functions.https.HttpsError('invalid-argument', 'Invalid clubType.');
    update.clubType = data.clubType;
  }
  const batch = db.batch();
  if (data?.presidentId !== undefined) {
    const presidentId = requireDocId(data.presidentId, 'presidentId', 128);
    const leaders = await projectRef.collection('members').where('role', '==', 'Leader').get();
    if (!leaders.docs.some((m) => m.id === presidentId)) throw userError('failed-precondition', 'officerTitleOfficersOnly');
    leaders.docs.forEach((m) => {
      if (m.id === presidentId) batch.update(m.ref, { officerTitle: 'President' });
      else if (m.data().officerTitle === 'President' || !m.data().officerTitle) batch.update(m.ref, { officerTitle: 'Officer' });
    });
  }
  batch.update(projectRef, update);
  await batch.commit();
  await writeAudit(adminId, 'updateClub', 'project', projectId, { clubType: data?.clubType ?? null, presidentId: data?.presidentId ?? null });
  return { success: true };
}));

// ---- Clubs: join settings, officers, becoming official ----
const JOIN_POLICIES = ['open', 'approve', 'invite'];
const JOIN_QUESTIONS_MAX = 2;
const OFFICER_TITLES = ['Vice president', 'Treasurer', 'Officer'];

function parseJoinSettings(data: Record<string, unknown>) {
  const joinPolicy = requireString(data?.joinPolicy ?? 'approve', 'joinPolicy', 10);
  if (!JOIN_POLICIES.includes(joinPolicy)) throw new functions.https.HttpsError('invalid-argument', 'Invalid joinPolicy.');
  const joinQuestions = requireStringArray(data?.joinQuestions ?? [], 'joinQuestions', JOIN_QUESTIONS_MAX, 150)
    .map((q) => q.trim()).filter(Boolean);
  return { joinPolicy, joinQuestions: joinPolicy === 'approve' ? joinQuestions : [] };
}

// The President: the officer titled President, or (clubs from before titles) the officer who joined
// first, which is the one who created it.
export function presidentOf(leaders: FirebaseFirestore.QueryDocumentSnapshot[]): string | null {
  const titled = leaders.find((l) => l.data().officerTitle === 'President');
  if (titled) return titled.id;
  const byJoin = [...leaders].sort((a, b) => (millis(a.data().joinedAt) ?? 0) - (millis(b.data().joinedAt) ?? 0));
  return byJoin[0]?.id ?? null;
}

// A student group asks to become an official club; SU admins decide in Approvals.
export const requestOfficialClub = fn.https.onCall(reported('requestOfficialClub', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await requireVerifiedEmail(context);
  await enforceRateLimit(uid, 'submitProject');
  const projectId = requireDocId(data?.projectId, 'projectId', 128);
  const pitch = requireString(data?.pitch, 'pitch', 5000);
  const projectRef = db.collection('projects').doc(projectId);
  const [project, leaders] = await Promise.all([projectRef.get(), projectRef.collection('members').where('role', '==', 'Leader').get()]);
  const p = project.data();
  if (!p || p.approvalStatus !== 'Approved') throw userError('not-found', 'notFound');
  if (p.clubType !== 'group') throw userError('failed-precondition', 'alreadyOfficial');
  if (presidentOf(leaders.docs) !== uid) throw userError('permission-denied', 'presidentOnly');
  if (p.officialRequest?.status === 'Pending') throw userError('already-exists', 'officialRequestPending');
  await screenText([pitch]);
  await projectRef.update({ officialRequest: { status: 'Pending', by: uid, at: FieldValue.serverTimestamp() } });
  await projectRef.collection('private').doc('pitch').set({ pitch, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { status: 'Pending' };
}));

export const adminDecideOfficialClub = fn.https.onCall(reported('adminDecideOfficialClub', async (data, context) => {
  const adminId = await requireSuperAdmin(context);
  const projectId = requireDocId(data?.projectId, 'projectId', 128);
  const approve = requireBoolean(data?.approve, 'approve');
  const note = requireString(data?.note, 'note', 2000, !approve);
  const projectRef = db.collection('projects').doc(projectId);
  const p = (await projectRef.get()).data();
  if (!p || p.officialRequest?.status !== 'Pending') throw new functions.https.HttpsError('failed-precondition', 'No open request.');
  await projectRef.update(approve
    ? { clubType: 'official', officialRequest: { ...p.officialRequest, status: 'Approved', decidedAt: FieldValue.serverTimestamp() } }
    : { officialRequest: { ...p.officialRequest, status: 'Declined', note, decidedAt: FieldValue.serverTimestamp() } });
  await notifyMany(await projectLeaderIds(projectId), {
    senderId: 'system', type: approve ? 'ProjectApproved' : 'ProjectRejected',
    ...(approve ? noteText('officialApproved', { name: p.name }) : noteText('officialDeclined', { name: p.name, note })),
    linkUrl: `/clubs/${projectId}`,
  });
  await writeAudit(adminId, approve ? 'approveOfficialClub' : 'declineOfficialClub', 'project', projectId, note ? { note } : {});
  return { approved: approve };
}));

// Runs image screening (512 MB, as for posts).
export const submitProject = fnWith(INTERACTIVE_AI).https.onCall(reported('submitProject', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await requireVerifiedEmail(context);
  await enforceRateLimit(uid, 'submitProject');

  const name = requireString(data?.name, 'name', 100);
  const category = requireString(data?.category, 'category', 100);
  const description = requireString(data?.description, 'description', 20000);
  // Clubs (stored as projects): a student group goes live right away (screened, no badge); an
  // official club waits for SU approval. Older app versions send neither, so they ask for official.
  const clubType = data?.clubType === 'group' ? 'group' : 'official';
  // Student groups go live at once, unless SU has turned on review for them (Admin → Settings → Features).
  const groupLive = clubType === 'group' && !(await features()).groupsNeedReview;
  const adminPitch = requireString(data?.adminPitch, 'adminPitch', 5000, clubType === 'official');
  const branch = await parseBranch(data?.branch);
  const { joinPolicy, joinQuestions } = parseJoinSettings(data);
  if (clubType === 'group') await screenText([name, description, ...joinQuestions]);
  const logoUrl = requireUploadUrl(data?.logoUrl, 'logoUrl');
  const coverImageUrl = requireUploadUrl(data?.coverImageUrl, 'coverImageUrl');
  const socialLinks: string[] = Array.isArray(data?.socialLinks) ? data.socialLinks : [];
  if (socialLinks.length > 10 || socialLinks.some((l) => typeof l !== 'string' || l.length > 500)) {
    throw new functions.https.HttpsError('invalid-argument', 'Invalid socialLinks.');
  }
  await screenMedia([logoUrl, coverImageUrl], 'reviewed', uid);

  // Project + first Leader + private pitch in ONE batched write, so the project is never orphaned
  const batch = db.batch();
  const projectRef = db.collection('projects').doc();
  batch.set(projectRef, {
    name,
    description,
    category,
    logoUrl: logoUrl || null,
    coverImageUrl: coverImageUrl || null,
    socialLinks,
    isRecruiting: false,
    openRoles: [],
    leaderCount: 0, // maintained by onMemberWrite
    memberCount: 0, // maintained by onMemberWrite
    followerCount: 0,
    archivedAt: null,
    archivedBy: null,
    clubType,
    branch,
    joinPolicy,
    joinQuestions,
    approvalStatus: groupLive ? 'Approved' : 'Pending',
    ...(groupLive ? { approvedAt: FieldValue.serverTimestamp() } : {}),
    createdBy: uid,
    createdAt: FieldValue.serverTimestamp(),
  });
  batch.set(projectRef.collection('private').doc('pitch'), {
    pitch: adminPitch,
    createdAt: FieldValue.serverTimestamp(),
  });
  batch.set(projectRef.collection('members').doc(uid), {
    userId: uid,
    projectId: projectRef.id,
    role: 'Leader',
    officerTitle: 'President',
    joinedAt: FieldValue.serverTimestamp(),
  });
  await batch.commit();
  return { projectId: projectRef.id, clubType, live: groupLive };
}));

// Joining is a request the project's Leaders approve: an application (type 'Join', no role) decided
// with decideRoleApplication, like a role application. One open request per student per project
// (doc ID = UID); after a decline they can ask again in 7 days.
export const joinProject = fn.https.onCall(reported('joinProject', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await requireVerifiedEmail(context);
  await enforceRateLimit(uid, 'projectMembership');

  const projectId = requireDocId(data?.projectId, 'projectId', 128);
  const message = requireString(data?.message, 'message', 300, false) || '';
  const answers = requireStringArray(data?.answers ?? [], 'answers', JOIN_QUESTIONS_MAX, 300);
  if (message || answers.length) await screenText([message, ...answers]);
  const projectRef = db.collection('projects').doc(projectId);
  const memberRef = projectRef.collection('members').doc(uid);
  const requestRef = projectRef.collection('applicants').doc(uid);

  let joinedNow = false;
  const projectName = await db.runTransaction(async (t) => {
    const [projectSnap, memberSnap, requestSnap] = await Promise.all([t.get(projectRef), t.get(memberRef), t.get(requestRef)]);
    if (!projectSnap.exists || projectSnap.data()?.approvalStatus !== 'Approved') {
      throw userError('failed-precondition', 'joinApprovedOnly');
    }
    if (memberSnap.exists) {
      throw userError('already-exists', 'alreadyMember');
    }
    // Join settings: open clubs take members at once, invite-only clubs take no requests.
    const policy = projectSnap.data()?.joinPolicy || 'approve';
    if (policy === 'invite') throw userError('failed-precondition', 'clubInviteOnly');
    if (policy === 'open') {
      t.set(memberRef, { userId: uid, projectId, role: 'Member', joinedAt: FieldValue.serverTimestamp() });
      if (requestSnap.exists) t.delete(requestRef);
      joinedNow = true;
      return String(projectSnap.data()?.name || '');
    }
    const existing = requestSnap.data();
    if (existing?.status === 'Pending') {
      throw userError('already-exists', 'requestPending');
    }
    const decidedMs = existing?.decidedAt?.toMillis?.() ?? 0;
    if (existing?.status === 'Declined' && Date.now() - decidedMs < 7 * 24 * 3600e3) {
      throw userError('resource-exhausted', 'rejoinWait');
    }
    t.set(requestRef, {
      projectId,
      userId: uid,
      type: 'Join',
      targetRole: null,
      pitch: message,
      answers,
      status: 'Pending',
      createdAt: FieldValue.serverTimestamp(),
      decidedAt: null,
    });
    return String(projectSnap.data()?.name || 'your club');
  });

  if (joinedNow) return { success: true, status: 'Joined' };
  await notifyLeadersOfRequest(projectId, projectName, uid, null);
  return { success: true, status: 'Pending' };
}));

// Leaders hear about every new join request and role application.
async function notifyLeadersOfRequest(projectId: string, projectName: string, uid: string, targetRole: string | null) {
  const profile = (await db.collection('users').doc(uid).get()).data() || {};
  const who = profile.fullName || (profile.username ? `@${profile.username}` : 'A student');
  await notifyMany((await projectLeaderIds(projectId)).filter((id) => id !== uid), {
    senderId: uid,
    type: targetRole ? 'RoleApplication' : 'JoinRequest',
    ...(targetRole ? noteText('roleApplication', { who, project: projectName, role: targetRole }) : noteText('joinRequest', { who, project: projectName })),
    linkUrl: `/clubs/${projectId}/manage#applications`,
  });
}

export const leaveProject = fn.https.onCall(reported('leaveProject', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'projectMembership');

  const projectId = requireDocId(data?.projectId, 'projectId', 128);
  const projectRef = db.collection('projects').doc(projectId);
  const memberRef = projectRef.collection('members').doc(uid);

  await db.runTransaction(async (t) => {
    const memberSnap = await t.get(memberRef);
    if (!memberSnap.exists) {
      throw userError('not-found', 'notMember');
    }
    if (memberSnap.data()?.role === 'Leader') {
      // Last Leader protection: count Leaders inside the transaction
      const leadersSnap = await t.get(projectRef.collection('members').where('role', '==', 'Leader'));
      if (leadersSnap.size <= 1) {
        throw userError('failed-precondition', 'onlyLeaderLeave');
      }
    }
    t.delete(memberRef);
  });
  return { success: true };
}));

// ---- Display counters: memberCount / leaderCount, maintained from /members ----
export const onMemberWrite = fn.firestore
  .document('projects/{projectId}/members/{memberId}')
  .onWrite(reported('onMemberWrite', async (change, context) => {
    const before = change.before.exists ? change.before.data() : null;
    const after = change.after.exists ? change.after.data() : null;

    const memberDelta = (after ? 1 : 0) - (before ? 1 : 0);
    const leaderDelta = (after?.role === 'Leader' ? 1 : 0) - (before?.role === 'Leader' ? 1 : 0);
    if (memberDelta === 0 && leaderDelta === 0) return null;

    await db.collection('projects').doc(context.params.projectId).update({
      memberCount: FieldValue.increment(memberDelta),
      leaderCount: FieldValue.increment(leaderDelta),
    }).catch((e) => {
      // NOT_FOUND: the club was deleted (deleteProject) along with its members.
      if (e?.code !== 5) throw e;
    });
    return null;
  }));

// A club recruits through its "Looking for" posts: the club's openRoles / isRecruiting (the
// "Recruiting" badge on club cards) mirror its open ones. Runs only when a club post's status,
// title or deletion changes (not on likes or comments).
export const onClubPostWrite = fn.firestore.document('posts/{postId}').onWrite(reported('onClubPostWrite', async (change) => {
  const before = change.before.exists ? change.before.data()! : null;
  const after = change.after.exists ? change.after.data()! : null;
  const clubId: string | null = (after || before)?.linkedProjectId || null;
  if (!clubId || (after || before)?.postType !== 'Collab') return null;
  const same = before && after && before.collabStatus === after.collabStatus && before.title === after.title && before.isDeleted === after.isDeleted;
  if (same) return null;
  const open = await db.collection('posts').where('linkedProjectId', '==', clubId).where('postType', '==', 'Collab')
    .where('collabStatus', '==', 'Open').where('isDeleted', '==', false).limit(20).get();
  const roles = [...new Set(open.docs.map((d) => String(d.data().title || '')).filter(Boolean))];
  await db.collection('projects').doc(clubId).update({ openRoles: roles, isRecruiting: roles.length > 0 }).catch(() => null);
  return null;
}));

// ---- Projects: role applications ----
// Replaced by the club's "Looking for" posts (applyToCollab); new ones can't be sent. Officers can
// still decide applications sent before the change.
export const decideRoleApplication = fn.https.onCall(reported('decideRoleApplication', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'projectEdits');

  const projectId = requireDocId(data?.projectId, 'projectId', 128);
  const applicantId = requireDocId(data?.applicantId, 'applicantId', 128);
  const decision = requireString(data?.decision, 'decision', 10);
  if (!['Accepted', 'Declined'].includes(decision)) {
    throw new functions.https.HttpsError('invalid-argument', 'Invalid decision.');
  }
  await requireLeader(projectId, uid);

  const projectRef = db.collection('projects').doc(projectId);
  const applicationRef = projectRef.collection('applicants').doc(applicantId);
  const memberRef = projectRef.collection('members').doc(applicantId);

  await db.runTransaction(async (t) => {
    const [projectSnap, applicationSnap, memberSnap, applicantAccount, blockA, blockB] = await Promise.all([
      t.get(projectRef), t.get(applicationRef), t.get(memberRef), t.get(accountRef(applicantId)),
      t.get(blockRef(uid, applicantId)), t.get(blockRef(applicantId, uid)),
    ]);
    const application = applicationSnap.data();
    if (!application || application.status !== 'Pending') {
      throw userError('failed-precondition', 'alreadyDecided');
    }
    const projectName = projectSnap.data()?.name || 'the project';

    // A join request (no role) makes a plain Member; a role application also sets the role title.
    const role: string | null = application.targetRole || null;
    t.update(applicationRef, { status: decision, decidedAt: FieldValue.serverTimestamp() });
    if (decision === 'Accepted') {
      if (memberSnap.exists) {
        // Existing members get the titled role on their current doc.
        if (role) t.update(memberRef, { roleTitle: role });
      } else {
        t.set(memberRef, {
          userId: applicantId,
          projectId,
          role: 'Member',
          ...(role ? { roleTitle: role } : {}),
          joinedAt: FieldValue.serverTimestamp(),
        });
      }
      // The new teammate and the Leader who accepted them become contacts (see each other's links).
      if (!blockA.exists && !blockB.exists) for (const [r, d] of connectionWrites(uid, applicantId, 'project')) t.set(r, d);
    }
    const accepted = decision === 'Accepted';
    if (prefAllows(applicantAccount, 'applicationUpdates')) t.set(db.collection('notifications').doc(), notificationDoc({
      receiverId: applicantId,
      senderId: projectId,
      type: accepted ? 'ApplicationAccepted' : 'ApplicationDeclined',
      ...(role
        ? noteText(accepted ? 'roleAccepted' : 'roleDeclined', { project: projectName, role })
        : noteText(accepted ? 'joinAccepted' : 'joinDeclined', { project: projectName })),
      linkUrl: `/clubs/${projectId}`,
    }));
  });
  return { success: true };
}));

// ---- Projects: roster (Leadership & Archive Cascade, 1. Last Leader protection) ----
const MEMBER_ACTIONS = ['setOfficerTitle', 'demote', 'promote', 'remove', 'stepDown', 'transferLeadership', 'setRoleTitle'];

export const updateMember = fn.https.onCall(reported('updateMember', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'projectEdits');

  const projectId = requireDocId(data?.projectId, 'projectId', 128);
  const action = requireString(data?.action, 'action', 30);
  if (!MEMBER_ACTIONS.includes(action)) throw new functions.https.HttpsError('invalid-argument', 'Invalid action.');
  const memberId = action === 'stepDown' ? uid : requireDocId(data?.memberId, 'memberId', 128);
  const roleTitle = requireString(data?.roleTitle, 'roleTitle', 50, false);
  if (roleTitle) await screenText([roleTitle]);

  const membersRef = db.collection('projects').doc(projectId).collection('members');
  const callerRef = membersRef.doc(uid);
  const targetRef = membersRef.doc(memberId);

  await db.runTransaction(async (t) => {
    // Reads first: caller, target, and every Leader (counted inside the transaction so two
    // Leaders stepping down at once cannot both succeed).
    const [callerSnap, targetSnap, leadersSnap] = await Promise.all([
      t.get(callerRef), t.get(targetRef), t.get(membersRef.where('role', '==', 'Leader')),
    ]);
    if (callerSnap.data()?.role !== 'Leader') {
      throw userError('permission-denied', 'rosterLeadersOnly');
    }
    if (!targetSnap.exists) throw userError('not-found', 'memberNotFound');
    const targetIsLeader = targetSnap.data()?.role === 'Leader';
    // Officers (role Leader) carry a title; the President alone adds, retitles or removes officers
    // and hands the presidency on.
    const president = presidentOf(leadersSnap.docs);
    const callerIsPresident = president === uid;
    const presidentOnly = () => { if (!callerIsPresident) throw userError('permission-denied', 'presidentOnly'); };

    switch (action) {
      case 'promote':
        presidentOnly();
        if (targetIsLeader) throw userError('failed-precondition', 'alreadyLeader');
        t.update(targetRef, { role: 'Leader', officerTitle: OFFICER_TITLES.includes(roleTitle) ? roleTitle : 'Officer', roleTitle: FieldValue.delete() });
        break;
      case 'setOfficerTitle':
        presidentOnly();
        if (!targetIsLeader || memberId === uid) throw userError('failed-precondition', 'officerTitleOfficersOnly');
        if (!OFFICER_TITLES.includes(roleTitle)) throw new functions.https.HttpsError('invalid-argument', 'Invalid title.');
        t.update(targetRef, { officerTitle: roleTitle });
        break;
      case 'demote':
        presidentOnly();
        if (!targetIsLeader || memberId === uid) throw userError('failed-precondition', 'officerTitleOfficersOnly');
        t.update(targetRef, { role: 'Member', officerTitle: FieldValue.delete() });
        break;
      case 'remove':
        if (memberId === uid) throw userError('failed-precondition', 'useLeave');
        if (targetIsLeader) throw userError('permission-denied', 'cantRemoveLeader');
        t.delete(targetRef);
        break;
      case 'stepDown':
        if (leadersSnap.size <= 1) {
          throw userError('failed-precondition', 'onlyLeaderTransfer');
        }
        if (callerIsPresident) throw userError('failed-precondition', 'presidentTransferFirst');
        t.update(callerRef, { role: 'Member', officerTitle: FieldValue.delete() });
        break;
      case 'transferLeadership':
        // Hands the presidency to another member; the old President stays on as an officer.
        presidentOnly();
        if (memberId === uid) throw userError('failed-precondition', 'pickNonLeader');
        t.update(targetRef, { role: 'Leader', officerTitle: 'President', roleTitle: FieldValue.delete() });
        t.update(callerRef, { officerTitle: 'Officer' });
        break;
      case 'setRoleTitle':
        if (targetIsLeader) throw userError('failed-precondition', 'leadersNoTitle');
        t.update(targetRef, { roleTitle: roleTitle || FieldValue.delete() });
        break;
    }
  });
  // An SU club's leader link would let a removed officer straight back in.
  if (action === 'demote') await dropInvite(projectId);
  return { success: true };
}));

// ---- Projects: settings (instant) and edits (reviewed) ----
export const updateProjectSettings = fn.https.onCall(reported('updateProjectSettings', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'projectEdits');

  const projectId = requireDocId(data?.projectId, 'projectId', 128);
  // Open roles now follow the club's "Looking for" posts (onClubPostWrite); only older app versions
  // still send them.
  const legacyRoles = data?.isRecruiting !== undefined;
  const isRecruiting = legacyRoles ? requireBoolean(data?.isRecruiting, 'isRecruiting') : false;
  const openRoles = legacyRoles ? requireStringArray(data?.openRoles, 'openRoles', 20, 50) : [];
  await requireLeader(projectId, uid);
  if (legacyRoles) await screenText(openRoles);

  const projectRef = db.collection('projects').doc(projectId);
  if ((await projectRef.get()).data()?.approvalStatus === 'Archived') {
    throw userError('failed-precondition', 'archivedReadOnly');
  }
  // Join settings and branch: only when sent (older app versions don't).
  const extra: Record<string, unknown> = {};
  if (data?.joinPolicy !== undefined) {
    const { joinPolicy, joinQuestions } = parseJoinSettings(data);
    await screenText(joinQuestions);
    Object.assign(extra, { joinPolicy, joinQuestions });
  }
  if (data?.branch !== undefined) extra.branch = await parseBranch(data.branch);
  await projectRef.update({ ...(legacyRoles ? { isRecruiting, openRoles } : {}), ...extra });
  return { success: true };
}));

// Runs image screening (512 MB, as for posts).
export const editProject = fnWith(INTERACTIVE_AI).https.onCall(reported('editProject', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'projectEdits');

  const projectId = requireDocId(data?.projectId, 'projectId', 128);
  const fields: { name: string; category: string; description: string; logoUrl: string | null; socialLinks: string[]; coverImageUrl?: string | null } = {
    name: requireString(data?.name, 'name', 100),
    category: requireString(data?.category, 'category', 100),
    description: requireString(data?.description, 'description', 20000),
    logoUrl: requireUploadUrl(data?.logoUrl, 'logoUrl') || null,
    socialLinks: requireStringArray(data?.socialLinks, 'socialLinks', 10, 500),
  };
  // The cover: only when sent (older app versions don't, and must not clear it).
  if (data?.coverImageUrl !== undefined) fields.coverImageUrl = requireUploadUrl(data.coverImageUrl, 'coverImageUrl') || null;
  await requireLeader(projectId, uid);
  // Structured social links may contain handles; free text may not.
  await screenText([fields.name, fields.description]);
  await screenText(fields.socialLinks, { allowContacts: true, classify: false });

  const projectRef = db.collection('projects').doc(projectId);
  const current = (await projectRef.get()).data();
  const status = current?.approvalStatus;
  // New images (logo, cover) are screened and wait for an admin, like event covers.
  const newImages = [fields.logoUrl !== current?.logoUrl ? fields.logoUrl : null,
    fields.coverImageUrl !== current?.coverImageUrl ? fields.coverImageUrl : null].filter((u): u is string => !!u);
  if (newImages.length) await screenMedia(newImages, 'reviewed', uid);

  if (status === 'Pending') {
    // Before first approval: edit freely, stays in the queue (answers "Request Changes").
    await projectRef.update({ ...fields, updatedAt: FieldValue.serverTimestamp() });
    return { result: 'updated' };
  }
  if (status === 'Rejected') {
    // Edit & Resubmit: back in the queue, without the old decision
    await projectRef.update({
      ...fields, approvalStatus: 'Pending', rejectionReason: FieldValue.delete(), changesRequested: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    return { result: 'resubmitted' };
  }
  if (status === 'Approved') {
    // Reviewed fields: the live project stays as approved until an admin approves the edit.
    await projectRef.collection('private').doc('pendingEdit').set({
      type: 'projectEdit', // lets the Approvals Inbox find edits with a collection-group query
      projectId,
      fields,
      submittedBy: uid,
      submittedAt: FieldValue.serverTimestamp(),
    });
    return { result: 'pendingReview' };
  }
  throw userError('failed-precondition', 'archivedReadOnly');
}));

// ---- Clubs you might like (Clubs, Home) ----
// Live clubs you're not in and don't follow: first the ones where people you know are members (most
// of them first), then newer clubs, those in the categories of your own clubs first. With each, up
// to two of the people you know there (membership is public on club pages). The app keeps the
// answer for a day, so this runs about once a day per student.
const SUGGEST_CLUBS = 4;
const SUGGEST_KNOWN_MAX = 300;
const SUGGEST_FILL = 40; // newest clubs read to fill up the list
export const suggestClubs = fn.https.onCall(reported('suggestClubs', async (_data, context) => {
  const me = await requireActiveCaller(context);
  await enforceRateLimit(me, 'clubSuggestions');
  const [{ known }, mine, following, newest] = await Promise.all([
    knownPeople(me, SUGGEST_KNOWN_MAX),
    db.collectionGroup('members').where('userId', '==', me).select().get(),
    db.collection(`users/${me}/following`).select().get(),
    db.collection('projects').where('approvalStatus', '==', 'Approved').orderBy('createdAt', 'desc').limit(SUGGEST_FILL).get(),
  ]);
  const mineIds = [...new Set(mine.docs.map((m) => m.ref.parent.parent?.id || '').filter(Boolean))];
  const followedIds = following.docs.map((f) => f.id).filter((id) => id.startsWith('project_')).map((id) => id.slice(8));
  const skip = new Set([...mineIds, ...followedIds]);

  // Where the people you know are members.
  const chunks: string[][] = [];
  for (let i = 0; i < known.length; i += 30) chunks.push(known.slice(i, i + 30));
  const memberships = await Promise.all(chunks.map((chunk) =>
    db.collectionGroup('members').where('userId', 'in', chunk).select('userId').get()));
  const knownIn = new Map<string, string[]>(); // clubId -> uids
  for (const snap of memberships) {
    for (const m of snap.docs) {
      const clubId = m.ref.parent.parent?.id;
      if (clubId && !skip.has(clubId)) knownIn.set(clubId, [...new Set([...(knownIn.get(clubId) || []), String(m.data().userId)])]);
    }
  }
  const byKnown = [...knownIn.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 20).map(([id]) => id);
  const own = [...skip].slice(0, 30);
  const [knownClubs, ownClubs] = await Promise.all([
    byKnown.length ? db.getAll(...byKnown.map((id) => db.collection('projects').doc(id))) : Promise.resolve([]),
    own.length ? db.getAll(...own.map((id) => db.collection('projects').doc(id))) : Promise.resolve([]),
  ]);
  const myCategories = new Set(ownClubs.map((c) => c.data()?.category).filter(Boolean));
  const live = (c: FirebaseFirestore.DocumentSnapshot) => c.data()?.approvalStatus === 'Approved' && !c.data()?.archivedAt && !skip.has(c.id);

  const picked = knownClubs.filter(live);
  const fill = newest.docs.filter((c) => live(c) && !knownIn.has(c.id))
    .sort((a, b) => Number(myCategories.has(b.data().category)) - Number(myCategories.has(a.data().category))
      || (b.data().memberCount || 0) - (a.data().memberCount || 0));
  const ranked = [...picked, ...fill].slice(0, SUGGEST_CLUBS);

  const namesWanted = [...new Set(ranked.flatMap((c) => (knownIn.get(c.id) || []).slice(0, 2)))];
  const profiles = namesWanted.length ? await db.getAll(...namesWanted.map((u) => db.collection('users').doc(u))) : [];
  const nameOf = new Map(profiles.filter((p) => isActiveProfile(p.data())).map((p) => [p.id, String(p.data()?.fullName || p.data()?.username || '')]));
  return {
    clubs: ranked.map((c) => {
      const d = c.data() || {};
      const knownIds = knownIn.get(c.id) || [];
      return {
        id: c.id,
        name: String(d.name || ''),
        category: String(d.category || ''),
        logoUrl: d.logoUrl || null,
        memberCount: d.memberCount || 0,
        clubType: d.clubType || null,
        knownCount: knownIds.length,
        knownNames: knownIds.map((u) => nameOf.get(u)).filter(Boolean).slice(0, 2),
      };
    }),
  };
}));
