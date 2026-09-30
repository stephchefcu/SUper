// Architecture: Personalized Feed & Scoring Engine (the Community "For You" tab).
//
// forYouScore = (BaseAffinity x EngagementMultiplier) / (AgeInHours + 2)^1.5
//   BaseAffinity: +5 baseline, +40 project affinity (post linked to a project the student belongs to
//   or follows), +25 skill match (post tags overlap profile skills), +35 creator affinity (student
//   follows the author), +15 major match (author shares the student's intendedMajor).
//   EngagementMultiplier: 1 + 1.2 log10(1 + max(up - down, 0)) + 1.5 log10(1 + comments)
//
// Candidates come from a hybrid query pipeline: posts by followed students and by followed / joined
// projects (Firestore `in` queries, 30 IDs per chunk), plus posts tagged with the student's top 3
// skills (by trendingScore). With no follows and no skills, the plain Trending list is used. The
// merged pool is ranked here and the feed pages through it 20 at a time.
import { collection, collectionGroup, documentId, getDocs, limit, orderBy, query, where, type QueryConstraint } from "firebase/firestore";
import { db } from "./firebase";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type FeedPost = { id: string; [key: string]: any };

const FOLLOW_LIMIT = 90;
const IN_LIMIT = 30;
const PER_QUERY = 20;

const chunks = <T,>(items: T[], size: number) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size));

export function engagementMultiplier(post: FeedPost) {
  const net = Math.max((post.upvotes || 0) - (post.downvotes || 0), 0);
  return 1 + 1.2 * Math.log10(1 + net) + 1.5 * Math.log10(1 + (post.commentCount || 0));
}

interface Affinity {
  followedUsers: Set<string>;
  projects: Set<string>; // followed or joined
  skills: Set<string>; // lowercased
  major: string; // lowercased
  authorMajors: Map<string, string>; // authorId -> lowercased intendedMajor
}

export function forYouScore(post: FeedPost, a: Affinity, now: number) {
  let affinity = 5;
  if (post.linkedProjectId && a.projects.has(post.linkedProjectId)) affinity += 40;
  if ((post.tags || []).some((t: string) => a.skills.has(String(t).toLowerCase()))) affinity += 25;
  const followsCreator = post.authorType === "Project"
    ? a.projects.has(post.linkedProjectId)
    : a.followedUsers.has(post.authorId);
  if (followsCreator) affinity += 35;
  if (a.major && a.authorMajors.get(post.authorId) === a.major) affinity += 15;
  const ageHours = Math.max(0, (now - (post.createdAt?.toMillis?.() ?? now)) / 3600e3);
  return (affinity * engagementMultiplier(post)) / Math.pow(ageHours + 2, 1.5);
}

export async function loadForYouPool(uid: string, profile: { skills?: string[]; intendedMajor?: string }): Promise<FeedPost[]> {
  const [followSnap, memberSnap] = await Promise.all([
    getDocs(query(collection(db, `users/${uid}/following`), limit(FOLLOW_LIMIT))),
    getDocs(query(collectionGroup(db, "members"), where("userId", "==", uid))),
  ]);
  const followedUsers = new Set<string>();
  const projects = new Set<string>();
  followSnap.docs.forEach(d => {
    // Prefixed docs carry targetType / targetId; older docs are keyed by the followed student's ID.
    const type = d.data().targetType || (d.id.startsWith("project_") ? "project" : "user");
    const id = d.data().targetId || d.id.replace(/^(user|project)_/, "");
    (type === "project" ? projects : followedUsers).add(id);
  });
  memberSnap.docs.forEach(d => d.data().projectId && projects.add(d.data().projectId));
  const skills = (profile.skills || []).filter(Boolean);

  // Every public feed query asks only for visible posts (the rules require it).
  const visible: QueryConstraint[] = [where("isDeleted", "==", false), where("isQuarantined", "==", false)];
  const posts = collection(db, "posts");
  const queries = [
    ...chunks([...followedUsers], IN_LIMIT).map(ids =>
      query(posts, ...visible, where("authorId", "in", ids), orderBy("createdAt", "desc"), limit(PER_QUERY))),
    ...chunks([...projects], IN_LIMIT).map(ids =>
      query(posts, ...visible, where("linkedProjectId", "in", ids), orderBy("createdAt", "desc"), limit(PER_QUERY))),
  ];
  if (skills.length) {
    const top = skills.slice(0, 3);
    const variants = [...new Set([...top, ...top.map(s => s.toLowerCase())])];
    queries.push(query(posts, ...visible, where("tags", "array-contains-any", variants), orderBy("trendingScore", "desc"), limit(PER_QUERY)));
  }
  if (queries.length === 0) {
    queries.push(query(posts, ...visible, orderBy("trendingScore", "desc"), orderBy("createdAt", "desc"), limit(PER_QUERY)));
  }

  const results = await Promise.all(queries.map(q => getDocs(q).catch((e) => {
    console.warn("For You query failed", e);
    return null;
  })));
  const pool = new Map<string, FeedPost>();
  results.forEach(snap => snap?.docs.forEach(d => pool.set(d.id, { id: d.id, ...d.data() })));

  // MajorMatch needs the authors' majors: one batched read per 30 authors.
  const authorMajors = new Map<string, string>();
  const authorIds = [...new Set([...pool.values()].map(p => p.authorId).filter(Boolean))];
  await Promise.all(chunks(authorIds, IN_LIMIT).map(async ids => {
    const snap = await getDocs(query(collection(db, "users"), where(documentId(), "in", ids)));
    snap.docs.forEach(d => authorMajors.set(d.id, String(d.data().intendedMajor || "").toLowerCase()));
  }));

  const affinity: Affinity = {
    followedUsers,
    projects,
    skills: new Set(skills.map(s => s.toLowerCase())),
    major: String(profile.intendedMajor || "").toLowerCase(),
    authorMajors,
  };
  const now = Date.now();
  return [...pool.values()]
    .map(p => ({ ...p, _forYouScore: forYouScore(p, affinity, now) }))
    .sort((a, b) => b._forYouScore - a._forYouScore);
}
