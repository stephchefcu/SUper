// Community: posts (Moments and Looking for), comments, Collab applications, follows, mentions,
// counters, trending scores, and reports of content.
import * as functions from 'firebase-functions/v1';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import {
  accountRef, commitInChunks, DAY, db, enforceRateLimit, fn, fnWith, HOUR, noteText, notificationDoc,
  notifyMany, prefAllows, reported, requireActiveCaller, requireDocId, requireLeader, requireString,
  requireStringArray, requireVerifiedEmail, userError,
} from './core';
import { INTERACTIVE_AI, requireMedia, ScreeningResult, screenMedia, screenText } from './moderation';
import { searchTermsFor } from './search';
import { blockRef, connectionWrites } from './people';

export const decideCollabApplicant = fn.https.onCall(reported('decideCollabApplicant', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'collabDecision');

  const postId = requireDocId(data?.postId, 'postId', 128);
  const applicantId = requireDocId(data?.applicantId, 'applicantId', 128);
  const decision = requireString(data?.decision, 'decision', 10);
  if (!['Accepted', 'Declined'].includes(decision)) {
    throw new functions.https.HttpsError('invalid-argument', 'Invalid decision.');
  }

  const postRef = db.collection('posts').doc(postId);
  const applicantRef = postRef.collection('applicants').doc(applicantId);
  const author = (await db.collection('users').doc(uid).get()).data() || {};

  // Status change and notification commit together. Deciding one applicant never closes the
  // Collab: the author closes it (or it expires), and Pending applicants can be decided afterwards.
  await db.runTransaction(async (t) => {
    const [postSnap, appSnap, applicantAccount, blockA, blockB] = await Promise.all([
      t.get(postRef), t.get(applicantRef), t.get(accountRef(applicantId)), t.get(blockRef(uid, applicantId)), t.get(blockRef(applicantId, uid)),
    ]);
    const post = postSnap.data();
    if (!post || post.postType !== 'Collab') throw userError('not-found', 'postNotFound');
    // A club's "Looking for" post (its way to recruit): any of the club's officers decides.
    const clubId: string | null = post.linkedProjectId || null;
    const officer = clubId ? (await t.get(db.doc(`projects/${clubId}/members/${uid}`))).data()?.role === 'Leader' : false;
    const membership = clubId ? await t.get(db.doc(`projects/${clubId}/members/${applicantId}`)) : null;
    const club = clubId ? (await t.get(db.collection('projects').doc(clubId))).data() : null;
    if (post.authorId !== uid && !officer) {
      throw userError('permission-denied', 'authorOnlyDecide');
    }
    if (appSnap.data()?.status !== 'Pending') {
      throw userError('failed-precondition', 'alreadyDecided');
    }
    t.update(applicantRef, { status: decision, decidedAt: FieldValue.serverTimestamp() });

    // SUper has no DMs: accepted, the author and applicant become contacts and see each other's
    // social links (unless one of them blocked the other).
    if (decision === 'Accepted' && !blockA.exists && !blockB.exists) {
      for (const [r, d] of connectionWrites(uid, applicantId, 'collab')) t.set(r, d);
    }
    // Accepted for a club role: they join the club with the post's title as their role.
    if (decision === 'Accepted' && clubId && club?.approvalStatus === 'Approved' && !membership?.exists) {
      t.set(db.doc(`projects/${clubId}/members/${applicantId}`), {
        userId: applicantId, projectId: clubId, role: 'Member', roleTitle: String(post.title || '').slice(0, 100), joinedAt: FieldValue.serverTimestamp(),
      });
    }
    if (prefAllows(applicantAccount, 'applicationUpdates')) t.set(db.collection('notifications').doc(), notificationDoc(decision === 'Accepted'
      ? {
        receiverId: applicantId,
        senderId: uid,
        type: 'CollabAccepted',
        ...(clubId && club ? noteText('clubRoleAccepted', { club: String(club.name || ''), role: String(post.title || '') })
          : noteText('collabAccepted', { name: author.fullName || 'The author' })),
        linkUrl: clubId ? `/clubs/${clubId}` : `/profile/${uid}`,
      }
      : {
        receiverId: applicantId,
        senderId: uid,
        type: 'CollabDeclined',
        ...noteText('collabDeclined'),
      }));
  });
  return { success: true };
}));

export const onApplicantCreate = fn.firestore
  .document('posts/{postId}/applicants/{userId}')
  .onCreate(reported('onApplicantCreate', async (snap, context) => {
    const post = (await db.collection('posts').doc(context.params.postId).get()).data();
    if (!post) return null;
    if (!prefAllows(await accountRef(post.authorId).get(), 'collabRequests')) return null;
    // The pitch is not copied into the notification.
    await db.collection('notifications').add(notificationDoc({
      receiverId: post.authorId,
      senderId: context.params.userId,
      type: 'CollabRequest',
      ...noteText('collabRequest', { title: post.title || 'Untitled' }),
      linkUrl: `/community?post=${context.params.postId}`,
    }));
    return null;
  }));

// Comment Data Schema, Cascade Rule: posts are never hard-deleted, so the cascade runs when a post's
// isDeleted turns true and soft-deletes its comments in batches of 400.
export const cascadeDeleteComments = fn.firestore
  .document('posts/{postId}')
  .onUpdate(reported('cascadeDeleteComments', async (change) => {
    if (change.before.data().isDeleted === true || change.after.data().isDeleted !== true) return null;
    const comments = await change.after.ref.collection('comments').where('isDeleted', '==', false).get();
    await commitInChunks(comments.docs.map((c) => (b: FirebaseFirestore.WriteBatch) => b.update(c.ref, { isDeleted: true })));
    return null;
  }));

// --- Phase 1.2 & 1.3: Counter Triggers ---

export const onPostVote = fn.firestore
  .document('posts/{postId}/votes/{userId}')
  .onWrite(reported('onPostVote', async (change, context) => {
    const postId = context.params.postId;
    const postRef = db.collection('posts').doc(postId);
    
    const oldData = change.before.data();
    const newData = change.after.data();

    const oldValue = oldData ? oldData.value : 0;
    const newValue = newData ? newData.value : 0;

    if (oldValue === newValue) return null;

    let upvotesDelta = 0;
    let downvotesDelta = 0;

    if (oldValue === 1) upvotesDelta -= 1;
    if (oldValue === -1) downvotesDelta -= 1;
    
    if (newValue === 1) upvotesDelta += 1;
    if (newValue === -1) downvotesDelta += 1;

    // score (upvotes minus downvotes) is what SUgram's Top sort orders by.
    return postRef.update({
      upvotes: FieldValue.increment(upvotesDelta),
      downvotes: FieldValue.increment(downvotesDelta),
      score: FieldValue.increment(upvotesDelta - downvotesDelta),
    });
  }));

export const onCommentVote = fn.firestore
  .document('posts/{postId}/comments/{commentId}/votes/{userId}')
  .onWrite(reported('onCommentVote', async (change, context) => {
    const { postId, commentId } = context.params;
    const commentRef = db.collection(`posts/${postId}/comments`).doc(commentId);
    
    const oldData = change.before.data();
    const newData = change.after.data();

    const oldValue = oldData ? oldData.value : 0;
    const newValue = newData ? newData.value : 0;

    if (oldValue === newValue) return null;

    let upvotesDelta = 0;
    let downvotesDelta = 0;

    if (oldValue === 1) upvotesDelta -= 1;
    if (oldValue === -1) downvotesDelta -= 1;
    
    if (newValue === 1) upvotesDelta += 1;
    if (newValue === -1) downvotesDelta += 1;

    return commentRef.update({
      upvotes: FieldValue.increment(upvotesDelta),
      downvotes: FieldValue.increment(downvotesDelta),
    });
  }));

export const onCommentCount = fn.firestore
  .document('posts/{postId}/comments/{commentId}')
  .onWrite(reported('onCommentCount', async (change, context) => {
    // Counts replies people can see: removing one (by its author or an admin) sets isDeleted, so
    // that counts as a deletion too.
    const shown = (d: FirebaseFirestore.DocumentSnapshot) => d.exists && d.data()?.isDeleted !== true;
    const before = shown(change.before);
    const after = shown(change.after);
    if (before === after) return null;

    const postId = context.params.postId;
    if (!postId) return null;

    const postRef = db.collection('posts').doc(postId);
    const isNew = !change.before.exists;

    // lastReplyAt: "replied 5m ago" in the SUgram list.
    return postRef.update({
      commentCount: FieldValue.increment(after ? 1 : -1),
      ...(isNew ? { lastReplyAt: FieldValue.serverTimestamp() } : {}),
    });
  }));

export const onApplicantCount = fn.firestore
  .document('posts/{postId}/applicants/{userId}')
  .onWrite(reported('onApplicantCount', async (change, context) => {
    const postId = context.params.postId;
    
    // Only care about creation or deletion
    if (change.before.exists && change.after.exists) return null;
    
    const postRef = db.collection('posts').doc(postId);
    const increment = change.after.exists ? 1 : -1;

    return postRef.update({
      applicantCount: FieldValue.increment(increment),
    });
  }));

// The counter triggers above add and subtract, and a trigger can (rarely) run twice or fail, so a
// count can drift by one. Every night the counts of the last 30 days' posts, and of the replies on
// their SUgram threads, are recounted from the vote / comment / applicant docs and fixed if off.
// Count queries cost one read per 1,000 docs counted; a post is written only when a number changed.
const RECOUNT_WINDOW_MS = 30 * DAY;
const RECOUNT_MAX_POSTS = 1000;
const RECOUNT_MAX_REPLIES = 200; // per thread

async function countWhere(ref: FirebaseFirestore.CollectionReference, value?: number) {
  const q = value === undefined ? ref : ref.where('value', '==', value);
  return (await q.count().get()).data().count;
}

export const recountPostCounters = fnWith({ timeoutSeconds: 540 })
  .pubsub.schedule('every day 04:00').timeZone('Asia/Tashkent')
  .onRun(reported('recountPostCounters', async () => {
    const posts = await db.collection('posts')
      .where('createdAt', '>=', Timestamp.fromMillis(Date.now() - RECOUNT_WINDOW_MS))
      .orderBy('createdAt', 'desc').limit(RECOUNT_MAX_POSTS).get();
    let fixedPosts = 0;
    let fixedReplies = 0;

    for (const post of posts.docs) {
      const p = post.data();
      const [up, down, comments, applicants] = await Promise.all([
        countWhere(post.ref.collection('votes'), 1),
        countWhere(post.ref.collection('votes'), -1),
        (await post.ref.collection('comments').where('isDeleted', '==', false).count().get()).data().count,
        p.postType === 'Collab' ? countWhere(post.ref.collection('applicants')) : Promise.resolve(null),
      ]);
      const fix: Record<string, number> = {};
      if ((p.upvotes || 0) !== up) fix.upvotes = up;
      if ((p.downvotes || 0) !== down) fix.downvotes = down;
      // SUgram's Top sort orders by score, so a thread without one would be left out.
      if (p.score !== up - down && (p.score !== undefined || p.postType === 'SUgram')) fix.score = up - down;
      if ((p.commentCount || 0) !== comments) fix.commentCount = comments;
      if (applicants !== null && (p.applicantCount || 0) !== applicants) fix.applicantCount = applicants;
      if (Object.keys(fix).length) {
        await post.ref.update(fix);
        fixedPosts++;
        console.warn(`Recount fixed post ${post.id}: ${JSON.stringify(fix)}`);
      }

      // Threads from before best answers and search: give them the fields their lists query.
      if (p.postType === 'SUgram' && (p.bestAnswerId === undefined || !Array.isArray(p.searchTerms))) {
        await post.ref.update({
          ...(p.bestAnswerId === undefined ? { bestAnswerId: null } : {}),
          ...(!Array.isArray(p.searchTerms) ? { searchTerms: searchTermsFor(p.title || '') } : {}),
        });
      }

      // Replies have votes only on SUgram threads.
      if (p.postType !== 'SUgram' || !comments) continue;
      const replies = await post.ref.collection('comments').orderBy('createdAt', 'desc').limit(RECOUNT_MAX_REPLIES).get();
      for (const reply of replies.docs) {
        const r = reply.data();
        const [rUp, rDown] = await Promise.all([
          countWhere(reply.ref.collection('votes'), 1),
          countWhere(reply.ref.collection('votes'), -1),
        ]);
        if ((r.upvotes || 0) !== rUp || (r.downvotes || 0) !== rDown) {
          await reply.ref.update({ upvotes: rUp, downvotes: rDown });
          fixedReplies++;
        }
      }
    }
    console.log(`Recount: ${posts.size} posts checked, ${fixedPosts} posts and ${fixedReplies} replies fixed.`);
    return null;
  }));


// --- FOLLOW GRAPH ---
// Architecture: Follow Graph. /users/{uid}/following/{targetType}_{targetId} (prefixed so a user ID
// and a project ID never collide), mirrored by /users/{id}/followers/{uid} or
// /projects/{id}/followers/{uid}. Docs hold IDs only. Counters change in the same transaction.
// Follows written before the prefix (following/{userId}) are still recognised.
export const toggleFollow = fn.https.onCall(reported('toggleFollow', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'follow');

  // targetUserId is the older, user-only form of this call.
  const targetType = data?.targetType === 'project' ? 'project' : 'user';
  const targetId = requireDocId(data?.targetId ?? data?.targetUserId, 'targetId', 128);
  if (targetType === 'user' && targetId === uid) {
    throw userError('invalid-argument', 'followSelf');
  }

  const meRef = db.collection('users').doc(uid);
  const targetRef = db.collection(targetType === 'user' ? 'users' : 'projects').doc(targetId);
  const followingRef = meRef.collection('following').doc(`${targetType}_${targetId}`);
  const legacyRef = targetType === 'user' ? meRef.collection('following').doc(targetId) : null;
  const followerRef = targetRef.collection('followers').doc(uid);
  const counter = targetType === 'user' ? 'followersCount' : 'followerCount';

  const following = await db.runTransaction(async (t) => {
    const [target, current, legacy, iBlocked, theyBlocked] = await Promise.all([
      t.get(targetRef), t.get(followingRef), legacyRef ? t.get(legacyRef) : Promise.resolve(null),
      targetType === 'user' ? t.get(blockRef(uid, targetId)) : Promise.resolve(null),
      targetType === 'user' ? t.get(blockRef(targetId, uid)) : Promise.resolve(null),
    ]);
    if (current.exists || legacy?.exists) {
      t.delete(followingRef);
      if (legacyRef && legacy?.exists) t.delete(legacyRef);
      t.delete(followerRef);
      t.update(meRef, { followingCount: FieldValue.increment(-1) });
      if (target.exists) t.update(targetRef, { [counter]: FieldValue.increment(-1) });
      return false;
    }
    const targetData = target.data();
    if (!targetData) throw userError('not-found', 'notFound');
    if (targetType === 'user' && (targetData.isSuspended || targetData.isPendingDeletion || targetData.isDeleted
        || iBlocked?.exists || theyBlocked?.exists)) {
      throw userError('failed-precondition', 'followUnavailable');
    }
    if (targetType === 'project' && targetData.approvalStatus !== 'Approved') {
      throw userError('failed-precondition', 'followApprovedOnly');
    }
    t.set(followingRef, { targetType, targetId, createdAt: FieldValue.serverTimestamp() });
    t.set(followerRef, { followerId: uid, createdAt: FieldValue.serverTimestamp() });
    t.update(meRef, { followingCount: FieldValue.increment(1) });
    t.update(targetRef, { [counter]: FieldValue.increment(1) });
    return true;
  });
  return { following };
}));


// --- MENTIONS RESOLUTION ---
// Flow: @Mentions. Same charset as usernames; handles are lowercased, trailing dots trimmed and
// de-duplicated. Resolved through /usernames, sent only for content that passed screening, and only
// to active users who have not turned mention notifications off.
const MENTION_RE = /@([a-z0-9_.]{3,20})/gi;

export function extractMentions(text: string): string[] {
  const handles = new Set<string>();
  for (const m of String(text || '').matchAll(MENTION_RE)) {
    const handle = m[1].toLowerCase().replace(/\.+$/, '');
    if (handle.length >= 3) handles.add(handle);
  }
  return [...handles];
}

function requireMentionLimit(text: string, max: number): string[] {
  const handles = extractMentions(text);
  if (handles.length > max) {
    throw userError('invalid-argument', 'mentionLimit', { max });
  }
  return handles;
}

// Returns who was notified, so a comment's author/reply notification can skip them.
export async function notifyMentions(handles: string[], senderId: string, where: 'post' | 'comment', linkUrl: string): Promise<string[]> {
  if (handles.length === 0) return [];
  const claims = await db.getAll(...handles.map((h) => db.collection('usernames').doc(h)));
  const uids = [...new Set(claims.map((c) => c.data()?.uid as string | undefined))]
    .filter((u): u is string => !!u && u !== senderId);
  if (uids.length === 0) return [];
  const [profiles, accounts, sender, blocks] = await Promise.all([
    db.getAll(...uids.map((u) => db.collection('users').doc(u))),
    db.getAll(...uids.map((u) => db.doc(`users/${u}/private/account`))),
    db.collection('users').doc(senderId).get(),
    db.getAll(...uids.map((u) => blockRef(u, senderId))),
  ]);
  const receivers = uids.filter((_, i) => {
    const p = profiles[i].data();
    if (!p || p.isSuspended || p.isPendingDeletion || p.isDeleted || blocks[i].exists) return false;
    return accounts[i].data()?.notificationPrefs?.mentions !== false; // dropped silently
  });
  // No post text is copied; name and avatar come from the sender's public profile.
  await notifyMany(receivers, {
    senderId,
    type: 'Mention',
    ...noteText(where === 'post' ? 'mentionPost' : 'mentionComment', { username: sender.data()?.username || 'someone' }),
    linkUrl,
  });
  return receivers;
}

// --- COMMENT NOTIFICATIONS ---
// A post's author hears about new comments, and a comment's author about replies to it, unless they
// were @mentioned in that comment (the Mention covers it) or wrote it. One notification per post (or
// per replied-to comment) per person: a newer comment replaces it and makes it unread again, so a busy
// thread doesn't flood the bell. Sent only for comments that passed screening.
export async function notifyComment(postId: string, commentId: string, comment: { authorId: string; parentId?: string | null }, skip: string[]) {
  const [post, parent] = await Promise.all([
    db.collection('posts').doc(postId).get(),
    comment.parentId ? db.doc(`posts/${postId}/comments/${comment.parentId}`).get() : null,
  ]);
  const targets = new Map<string, { id: string; what: 'commentReply' | 'commentOnPost' }>();
  const parentAuthor = parent?.data()?.isDeleted ? undefined : parent?.data()?.authorId;
  if (parentAuthor) targets.set(parentAuthor, { id: `reply_${comment.parentId}_${parentAuthor}`, what: 'commentReply' });
  const postAuthor = post.data()?.authorId;
  if (postAuthor && !targets.has(postAuthor)) targets.set(postAuthor, { id: `comment_${postId}_${postAuthor}`, what: 'commentOnPost' });
  for (const u of [comment.authorId, ...skip]) targets.delete(u);
  const uids = [...targets.keys()];
  if (uids.length === 0) return;

  const [profiles, accounts, sender, blocks] = await Promise.all([
    db.getAll(...uids.map((u) => db.collection('users').doc(u))),
    db.getAll(...uids.map((u) => accountRef(u))),
    db.collection('users').doc(comment.authorId).get(),
    db.getAll(...uids.map((u) => blockRef(u, comment.authorId))),
  ]);
  const batch = db.batch();
  uids.forEach((u, i) => {
    const p = profiles[i].data();
    if (!p || p.isSuspended || p.isPendingDeletion || p.isDeleted || blocks[i].exists || !prefAllows(accounts[i], 'comments')) return;
    const { id, what } = targets.get(u)!;
    batch.set(db.collection('notifications').doc(id), notificationDoc({
      receiverId: u,
      senderId: comment.authorId,
      type: 'Comment',
      ...noteText(what, { username: sender.data()?.username || 'someone' }),
      linkUrl: `/community?post=${postId}#comment-${commentId}`,
    }));
  });
  await batch.commit();
}


// --- TRENDING SCORE (Architecture: Pagination & Feed Performance, 4-5) ---
// Firestore can't sort by "velocity", so a job precomputes trendingScore every hour (Phase 1:
// posts from the last 7 days plus still-open Collabs). Posts that must not trend (deleted, held for
// review, closed or expired Collabs) lose the field, so the Trending query (orderBy trendingScore)
// leaves them out. Latest ignores trendingScore entirely.
const TRENDING_WINDOW_MS = 7 * DAY;
const OFFICIAL_POST_BOOST = 1.5; // Project-authored posts, Trending only
const COLLAB_URGENCY_HOURS = 48;

function trendingScoreOf(post: FirebaseFirestore.DocumentData, now: number): number | null {
  if (post.isDeleted || post.isQuarantined) return null;
  if (post.postType === 'Collab' && post.collabStatus !== 'Open') return null;
  const createdMs = post.createdAt?.toMillis?.() ?? now;
  const decay = Math.pow(Math.max(0, (now - createdMs) / HOUR) + 2, 1.5);
  const engagement = (post.upvotes || 0) - (post.downvotes || 0) + 2 * (post.commentCount || 0);

  let score: number;
  if (post.postType === 'Collab') {
    // Base engagement (applications count too) plus a boost that grows to 2x in the last 48 hours.
    const hoursLeft = post.expiresAt ? (post.expiresAt.toMillis() - now) / HOUR : Infinity;
    const urgency = hoursLeft < COLLAB_URGENCY_HOURS ? 1 + (COLLAB_URGENCY_HOURS - Math.max(hoursLeft, 0)) / COLLAB_URGENCY_HOURS : 1;
    score = ((1 + Math.max(engagement, 0) + 3 * (post.applicantCount || 0)) / decay) * urgency;
  } else {
    score = engagement / decay;
  }
  return post.authorType === 'Project' ? score * OFFICIAL_POST_BOOST : score;
}

export const recalculateTrendingScores = fnWith({ timeoutSeconds: 540 })
  // Hourly, not every 10 minutes: every run reads each post of the week and rewrites most of them (the
  // score decays with time), so this keeps reads and writes inside the free daily quota as posts grow.
  // A new post starts at 0 and gets its real score on the next run.
  .pubsub.schedule('every 60 minutes').onRun(reported('recalculateTrendingScores', async () => {
    const started = Date.now();
    const [recent, openCollabs] = await Promise.all([
      db.collection('posts').where('createdAt', '>=', Timestamp.fromMillis(started - TRENDING_WINDOW_MS)).get(),
      db.collection('posts').where('postType', '==', 'Collab').where('collabStatus', '==', 'Open').get(),
    ]);
    const posts = new Map([...recent.docs, ...openCollabs.docs].map((d) => [d.id, d]));

    const ops: Array<(b: FirebaseFirestore.WriteBatch) => void> = [];
    for (const doc of posts.values()) {
      const data = doc.data();
      const score = trendingScoreOf(data, started);
      if (score === null) {
        if (data.trendingScore !== undefined) ops.push((b) => b.update(doc.ref, { trendingScore: FieldValue.delete() }));
      } else if (data.trendingScore !== score) {
        ops.push((b) => b.update(doc.ref, { trendingScore: score }));
      }
    }
    await commitInChunks(ops);

    // Guardrail: runs are logged; past 300s this workload needs the Phase 2 (dirty flag) strategy.
    const elapsedMs = Date.now() - started;
    const log = elapsedMs > 300e3 ? console.warn : console.log;
    log(`Trending: ${posts.size} posts checked, ${ops.length} updated in ${elapsedMs} ms.`);
    return null;
  }));

// ---- Report & Flag Schema: /reports/{targetType}_{targetId}_{reporterId}, created only by reportContent ----
// The deterministic ID means each student can report a target once, so flagCount counts distinct reporters.
export const reportContent = fn.https.onCall(reported('reportContent', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'report');

  const targetType = requireString(data?.targetType, 'targetType', 10);
  if (!['Post', 'Comment'].includes(targetType)) throw new functions.https.HttpsError('invalid-argument', 'Invalid targetType.');
  const postId = requireDocId(data?.postId, 'postId', 128);
  const commentId = targetType === 'Comment' ? requireDocId(data?.commentId, 'commentId', 128) : '';
  const reason = requireString(data?.reason, 'reason', 500);

  const targetRef = commentId ? db.doc(`posts/${postId}/comments/${commentId}`) : db.collection('posts').doc(postId);
  const target = (await targetRef.get()).data();
  if (!target || target.isDeleted) throw userError('not-found', 'contentNotFound');
  if (target.authorId === uid) throw userError('failed-precondition', 'reportOwn');

  const targetId = commentId || postId;
  try {
    await db.collection('reports').doc(`${targetType}_${targetId}_${uid}`).create({
      targetId,
      targetType,
      postId, // lets the trigger and admins find a comment
      reporterId: uid,
      reason,
      status: 'Open',
      createdAt: FieldValue.serverTimestamp(),
    });
  } catch (e) {
    if ((e as { code?: number }).code === 6) throw userError('already-exists', 'alreadyReported');
    throw e;
  }
  return { success: true };
}));

export const onReportCreate = fn.firestore
  .document('reports/{reportId}')
  .onCreate(reported('onReportCreate', async (snap) => {
    const report = snap.data();
    // Reports on SUgram chat lines (targetType Message) predate its removal: nothing to flag.
    if (report.targetType === 'Message') return null;
    const ref = report.targetType === 'Comment' ? db.doc(`posts/${report.postId}/comments/${report.targetId}`)
      : db.collection('posts').doc(report.targetId);
    await ref.update({ flagCount: FieldValue.increment(1) });
    return null;
  }));

// =====================================================================================
// Step 3: write paths moved behind callables (Write-Path Rule). Clients have no direct
// write access to posts, comments, applications, events, project docs or profile fields.
// =====================================================================================

// ---- Community: posts ----
// New posts: Moment (a post) and Collab ("Looking for"). Old SUgram threads stay stored as posts.
const POST_TYPES = ['Moment', 'Collab'];
// Clubs recruiting (their "Looking for" posts) often need longer than a week: up to a month.
const COLLAB_EXPIRY_MS: Record<string, number> = { '24h': 24 * 3600e3, '48h': 48 * 3600e3, '1w': 7 * 24 * 3600e3, '1m': 30 * 24 * 3600e3 };

// Name of the first Approved project the user leads (for the "Leader: Project" badge).
async function ledProjectName(uid: string): Promise<string | null> {
  const memberships = await db.collectionGroup('members').where('userId', '==', uid).get();
  for (const m of memberships.docs) {
    if (m.data().role !== 'Leader') continue;
    const project = await db.collection('projects').doc(m.data().projectId).get();
    if (project.data()?.approvalStatus === 'Approved') return project.data()?.name || null;
  }
  return null;
}

export const createPost = fnWith(INTERACTIVE_AI).https.onCall(reported('createPost', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await requireVerifiedEmail(context);
  await enforceRateLimit(uid, 'createPost');

  const postType = requireString(data?.postType, 'postType', 20);
  if (!POST_TYPES.includes(postType)) throw new functions.https.HttpsError('invalid-argument', 'Invalid postType.');
  const title = requireString(data?.title, 'title', 150, postType === 'Collab');
  // A post (Moment) needs a body or photos; a Collab needs a body.
  const hasMedia = Array.isArray(data?.media) && data.media.length > 0;
  const content = requireString(data?.content, 'content', 10000, !(postType === 'Moment' && hasMedia));
  const tags = requireStringArray(data?.tags, 'tags', 5, 50);
  const media = requireMedia(data?.media, 4);
  const asProjectId = requireDocId(data?.asProjectId, 'asProjectId', 128, false);
  // A post can carry one event (shown as a card with Register): live and not cancelled.
  const eventId = requireDocId(data?.eventId, 'eventId', 128, false) || null;
  if (eventId) {
    const ev = (await db.collection('events').doc(eventId).get()).data();
    if (!ev || ev.approvalStatus !== 'Approved' || ev.status === 'Cancelled') throw userError('invalid-argument', 'postEventInvalid');
    // Posting as a club: only an event that club hosts or co-hosts (a student may share any event).
    if (asProjectId && ev.projectId !== asProjectId && !(ev.coHostIds || []).includes(asProjectId)) {
      throw userError('invalid-argument', 'postEventNotClub');
    }
  }

  let expiresAt: Timestamp | null = null;
  if (postType === 'Collab') {
    const expiry = requireString(data?.expiry, 'expiry', 5);
    if (!COLLAB_EXPIRY_MS[expiry]) throw new functions.https.HttpsError('invalid-argument', 'Invalid expiry.');
    expiresAt = Timestamp.fromMillis(Date.now() + COLLAB_EXPIRY_MS[expiry]);
  }

  const mentions = requireMentionLimit(`${title} ${content}`, 5);
  const [textScreening, mediaScreening] = await Promise.all([
    screenText([title, content, ...tags], { onBorderline: 'quarantine' }),
    screenMedia(media.map((m) => m.url), 'publish', uid),
  ]);
  const screening: ScreeningResult = {
    ...textScreening,
    quarantine: textScreening.quarantine || mediaScreening.quarantine,
    reason: textScreening.reason || mediaScreening.reason,
  };

  // Identity is decided server-side: personal account, or an Approved project the caller leads.
  const profile = (await db.collection('users').doc(uid).get()).data() || {};
  let authorType = 'User';
  let authorName = profile.fullName || profile.username || 'Student';
  let authorAvatar: string | null = profile.avatarUrl || profile.photoURL || null;
  let linkedProjectId: string | null = null;
  if (asProjectId) {
    await requireLeader(asProjectId, uid);
    const project = (await db.collection('projects').doc(asProjectId).get()).data();
    if (project?.approvalStatus !== 'Approved') {
      throw userError('failed-precondition', 'projectPostsApprovedOnly');
    }
    authorType = 'Project';
    authorName = project.name;
    authorAvatar = project.logoUrl || null;
    linkedProjectId = asProjectId;
  }

  const postRef = db.collection('posts').doc();
  const batch = db.batch();

  batch.set(postRef, {
    postType,
    authorId: uid,
    authorType,
    authorName,
    authorAvatar, // denormalized like authorName (shown in the feed header)
    authorLeaderOf: authorType === 'User' ? await ledProjectName(uid) : null,
    linkedProjectId,
    eventId,
    title,
    content,
    tags,
    media,
    upvotes: 0,
    downvotes: 0,
    score: 0,
    flagCount: 0,
    commentCount: 0,
    trendingScore: 0,
    isDeleted: false,
    // Borderline or unscreened (classifier outage) posts are visible only to the author and admins
    isQuarantined: screening.quarantine,
    quarantineReason: screening.reason || null,
    moderationScores: screening.scores || null,
    collabStatus: postType === 'Collab' ? 'Open' : null,
    applicantCount: postType === 'Collab' ? 0 : null,
    expiresAt,
    createdAt: FieldValue.serverTimestamp(),
  });
  await batch.commit();
  if (!screening.quarantine) {
    await notifyMentions(mentions, uid, 'post', `/community?post=${postRef.id}`);
  }
  return { postId: postRef.id, quarantined: screening.quarantine };
}));

// Posts are edited only through editPost (screening, rate limit, mentions). Media and type stay as
// published. Content already held for review stays held until an admin approves it.
export const editPost = fn.https.onCall(reported('editPost', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'postEdits');

  const postId = requireDocId(data?.postId, 'postId', 128);
  const postRef = db.collection('posts').doc(postId);
  const post = (await postRef.get()).data();
  if (!post || post.isDeleted) throw userError('not-found', 'postNotFound');
  if (post.authorId !== uid) throw userError('permission-denied', 'ownPostsOnly');

  const title = requireString(data?.title, 'title', 150, post.postType === 'Collab');
  const content = requireString(data?.content, 'content', 10000,
    !(post.postType === 'SUgram' && title) && !(post.postType === 'Moment' && post.media?.length));
  const tags = requireStringArray(data?.tags, 'tags', 5, 50);
  const mentions = requireMentionLimit(`${title} ${content}`, 5);
  const screening = await screenText([title, content, ...tags], { onBorderline: 'quarantine' });
  const quarantined = screening.quarantine || post.isQuarantined === true;

  await postRef.update({
    title,
    content,
    tags,
    ...(post.postType === 'SUgram' ? { searchTerms: searchTermsFor(title) } : {}),
    isQuarantined: quarantined,
    quarantineReason: screening.reason || (quarantined ? post.quarantineReason || null : null),
    moderationScores: screening.scores || null,
    editedAt: FieldValue.serverTimestamp(),
  });
  if (!quarantined) {
    // Only people newly mentioned by this edit are notified.
    const before = new Set(extractMentions(`${post.title || ''} ${post.content || ''}`));
    await notifyMentions(mentions.filter((h) => !before.has(h)), uid, 'post', `/community?post=${postId}`);
  }
  return { quarantined };
}));

// The author takes down their own post or thread (soft delete, like moderation: replies stay stored).
export const deletePost = fn.https.onCall(reported('deletePost', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'postEdits');
  const postRef = db.collection('posts').doc(requireDocId(data?.postId, 'postId'));
  const post = (await postRef.get()).data();
  if (!post || post.isDeleted) throw userError('not-found', 'postNotFound');
  if (post.authorId !== uid) throw userError('permission-denied', 'ownPostsDeleteOnly');
  await postRef.update({ isDeleted: true, deletedBy: uid, deletedAt: FieldValue.serverTimestamp() });
  return { deleted: true };
}));

async function ownComment(uid: string, data: Record<string, unknown>) {
  const postId = requireDocId(data?.postId, 'postId');
  const ref = db.collection('posts').doc(postId).collection('comments').doc(requireDocId(data?.commentId, 'commentId'));
  const comment = (await ref.get()).data();
  if (!comment || comment.isDeleted) throw userError('not-found', 'commentGone');
  if (comment.authorId !== uid) throw userError('permission-denied', 'ownRepliesOnly');
  return { postId, ref, comment };
}

// The author rewrites their reply: screened again; one already held for review stays held.
export const editComment = fn.https.onCall(reported('editComment', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'postEdits');
  const content = requireString(data?.content, 'content', 2000);
  requireMentionLimit(content, 3);
  const { ref, comment } = await ownComment(uid, data);
  const screening = await screenText([content], { onBorderline: 'quarantine' });
  const quarantined = screening.quarantine || comment.isQuarantined === true;
  await ref.update({
    content,
    isQuarantined: quarantined,
    quarantineReason: screening.reason || (quarantined ? comment.quarantineReason || null : null),
    moderationScores: screening.scores || null,
    editedAt: FieldValue.serverTimestamp(),
  });
  return { quarantined };
}));

// The author takes down their reply. Replies to it stay, shown as replying to its author. If it
// was the thread's best answer, the thread is unanswered again.
export const deleteComment = fn.https.onCall(reported('deleteComment', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'postEdits');
  const { postId, ref } = await ownComment(uid, data);
  const postRef = db.collection('posts').doc(postId);
  await db.runTransaction(async (t) => {
    const post = (await t.get(postRef)).data();
    t.update(ref, { isDeleted: true, deletedBy: uid, deletedAt: FieldValue.serverTimestamp() });
    if (post?.bestAnswerId === ref.id) t.update(postRef, { bestAnswerId: null, bestAnswerAt: null });
  });
  return { deleted: true };
}));

// ---- Collab Applicants - Review & Expiry: closing ----
export const closeCollab = fn.https.onCall(reported('closeCollab', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'postEdits');
  const postRef = db.collection('posts').doc(requireDocId(data?.postId, 'postId', 128));
  await db.runTransaction(async (t) => {
    const post = (await t.get(postRef)).data();
    if (!post || post.isDeleted || post.postType !== 'Collab') throw userError('not-found', 'postNotFound');
    const officer = post.linkedProjectId
      ? (await t.get(db.doc(`projects/${post.linkedProjectId}/members/${uid}`))).data()?.role === 'Leader' : false;
    if (post.authorId !== uid && !officer) throw userError('permission-denied', 'authorOnlyClose');
    if (post.collabStatus !== 'Open') throw userError('failed-precondition', 'postAlreadyClosed');
    // Pending applicants can still be reviewed after closing.
    t.update(postRef, { collabStatus: 'Closed', closedAt: FieldValue.serverTimestamp(), trendingScore: FieldValue.delete() });
  });
  return { success: true };
}));

// Every 15 minutes: Open Collabs past expiresAt become Expired (no new applications, out of Trending).
export const expireCollabs = fn.pubsub.schedule('every 15 minutes').onRun(reported('expireCollabs', async () => {
  const due = await db.collection('posts')
    .where('postType', '==', 'Collab')
    .where('collabStatus', '==', 'Open')
    .where('expiresAt', '<', Timestamp.now())
    .get();
  await commitInChunks(due.docs.map((d) => (b: FirebaseFirestore.WriteBatch) =>
    b.update(d.ref, { collabStatus: 'Expired', trendingScore: FieldValue.delete() })));
  return null;
}));

// ---- Community: comments ----
export const createComment = fnWith({ memory: '512MB' }).https.onCall(reported('createComment', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await requireVerifiedEmail(context);
  await enforceRateLimit(uid, 'createComment');

  const postId = requireDocId(data?.postId, 'postId', 128);
  const content = requireString(data?.content, 'content', 2000);
  const mentions = requireMentionLimit(content, 3);
  const parentId = requireDocId(data?.parentId, 'parentId', 128, false);
  // parentName ("replying to …") comes from the parent reply itself, never from the client.

  // The lookups and the safety check don't depend on each other, so they run together (the check is
  // the slow part).
  const postRef = db.collection('posts').doc(postId);
  const [post, parent, profileSnap, screening] = await Promise.all([
    postRef.get(),
    parentId ? postRef.collection('comments').doc(parentId).get() : Promise.resolve(null),
    db.collection('users').doc(uid).get(),
    screenText([content], { onBorderline: 'quarantine' }),
  ]);
  if (!post.exists || post.data()?.isDeleted) {
    throw userError('not-found', 'postNotFound');
  }
  if (parent && !parent.exists) throw userError('not-found', 'replyTargetMissing');

  const profile = profileSnap.data() || {};
  const commentRef = postRef.collection('comments').doc();
  await commentRef.set({
    postId,
    authorId: uid,
    authorName: profile.fullName || profile.username || 'Student',
    authorAvatar: profile.avatarUrl || profile.photoURL || null, // denormalized like authorName
    content,
    parentId: parentId || null,
    parentName: parent?.data()?.authorName || null,
    upvotes: 0,
    downvotes: 0,
    flagCount: 0,
    isQuarantined: screening.quarantine,
    quarantineReason: screening.reason || null,
    moderationScores: screening.scores || null,
    isDeleted: false,
    createdAt: FieldValue.serverTimestamp(),
  });
  if (!screening.quarantine) {
    const mentioned = await notifyMentions(mentions, uid, 'comment', `/community?post=${postId}#comment-${commentRef.id}`);
    await notifyComment(postId, commentRef.id, { authorId: uid, parentId: parentId || null }, mentioned);
  }
  return { commentId: commentRef.id, quarantined: screening.quarantine };
}));

// ---- Community: Collab applications ----
export const applyToCollab = fn.https.onCall(reported('applyToCollab', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await requireVerifiedEmail(context);
  await enforceRateLimit(uid, 'applyToCollab');

  const postId = requireDocId(data?.postId, 'postId', 128);
  const pitch = requireString(data?.pitch, 'pitch', 280);
  await screenText([pitch]);

  const postRef = db.collection('posts').doc(postId);
  const applicantRef = postRef.collection('applicants').doc(uid);
  const userRef = db.collection('users').doc(uid);

  await db.runTransaction(async (t) => {
    const [postSnap, applicantSnap, userSnap] = await Promise.all([t.get(postRef), t.get(applicantRef), t.get(userRef)]);
    const post = postSnap.data();
    if (!post || post.isDeleted || post.postType !== 'Collab') {
      throw userError('not-found', 'postNotFound');
    }
    if (post.authorId === uid) {
      throw userError('failed-precondition', 'ownPost');
    }
    if (post.collabStatus !== 'Open' || (post.expiresAt && post.expiresAt.toMillis() < Date.now())) {
      throw userError('failed-precondition', 'postClosed');
    }
    if ((userSnap.data()?.profileCompletion || 0) < 60) {
      throw userError('failed-precondition', 'profileIncomplete');
    }
    if (applicantSnap.exists) {
      throw userError('already-exists', 'alreadyApplied');
    }
    t.set(applicantRef, {
      userId: uid,
      pitch,
      status: 'Pending',
      createdAt: FieldValue.serverTimestamp(),
      decidedAt: null,
    });
  });
  return { success: true };
}));
