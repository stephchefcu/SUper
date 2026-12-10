import { functions } from './firebase';
import { httpsCallable } from 'firebase/functions';
import { getDocs, query, where, type QueryDocumentSnapshot } from 'firebase/firestore';

export async function startProject(userId: string, projectData: {
  name: string;
  description: string;
  category: string;
  logoUrl?: string;
  coverImageUrl?: string;
  socialLinks?: string[];
  adminPitch: string;
  clubType: "group" | "official";
  branch: string;
  joinPolicy: "open" | "approve" | "invite";
  joinQuestions: string[];
}) {
  // submitProject writes the club, its President and the private pitch in one server-side batch.
  // A student group is live at once; an official club waits for SU approval.
  const submitProject = httpsCallable<typeof projectData, { projectId: string; live: boolean }>(functions, 'submitProject');
  const result = await submitProject({ ...projectData, logoUrl: projectData.logoUrl || '', coverImageUrl: projectData.coverImageUrl || '', socialLinks: projectData.socialLinks || [] });
  return result.data;
}

// ---- Club officers ----
export const OFFICER_TITLES = ["President", "Vice president", "Treasurer", "Officer"] as const;
type MemberLike = { id: string; role?: string; officerTitle?: string; joinedAt?: { toMillis?: () => number } };

/** The President: the officer titled President, or (clubs from before titles) the officer who joined first. */
export function presidentIdOf(members: MemberLike[]): string | null {
  const leaders = members.filter((m) => m.role === "Leader");
  const titled = leaders.find((m) => m.officerTitle === "President");
  if (titled) return titled.id;
  const first = [...leaders].sort((a, b) => (a.joinedAt?.toMillis?.() ?? 0) - (b.joinedAt?.toMillis?.() ?? 0))[0];
  return first?.id ?? null;
}

/** An officer's title, with the same fallback as the server (first officer is President, others Officer). */
export function officerTitleOf(m: MemberLike, members: MemberLike[]): string {
  if (m.officerTitle && (OFFICER_TITLES as readonly string[]).includes(m.officerTitle)) return m.officerTitle;
  return presidentIdOf(members) === m.id ? "President" : "Officer";
}

/** An officer's title from their own membership doc, so lists of "my clubs" say what the club page
 *  says (President, not a generic "Officer"). Members get undefined. Clubs from before titles have no
 *  title stored, so only then the club's officers are read to find the President. */
export async function officerTitleFor(member: QueryDocumentSnapshot): Promise<string | undefined> {
  const m = member.data() as Omit<MemberLike, "id">;
  if (m.role !== "Leader") return undefined;
  if (m.officerTitle && (OFFICER_TITLES as readonly string[]).includes(m.officerTitle)) return m.officerTitle;
  const leaders = await getDocs(query(member.ref.parent, where("role", "==", "Leader"))).catch(() => null);
  if (!leaders) return "Officer";
  return officerTitleOf({ id: member.id, ...m }, leaders.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MemberLike, "id">) })));
}

/** Text key for an officer title (clubs.titles.*). */
export type OfficerTitleKey = "president" | "vicePresident" | "treasurer" | "officer";
export const officerTitleKey = (title: string): OfficerTitleKey =>
  ({ President: "president", "Vice president": "vicePresident", Treasurer: "treasurer", Officer: "officer" } as Record<string, OfficerTitleKey>)[title] || "officer";
