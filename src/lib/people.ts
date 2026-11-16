// People: goals, privacy settings, contacts and blocks (server side: functions/src/people.ts).
"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { collection, onSnapshot } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db, functions } from "@/lib/firebase";
import { useAuth } from "@/components/auth-provider";
import { intlLocale } from "@/i18n/translate";

/** What a student is looking for (profile field `goals`, at most GOALS_MAX). Labels: people.goals.* */
export const GOALS = ["teammates", "cofounder", "studyPartner", "findMentor", "beMentor", "competition"] as const;
export type Goal = (typeof GOALS)[number];
export const GOALS_MAX = 3;

export type LinkVisibility = "nobody" | "connections" | "everyone";
export interface PrivacySettings { links: LinkVisibility; discoverable: boolean; showCity: boolean; contactRequests: "everyone" | "nobody"; showGoing: LinkVisibility }
export const DEFAULT_PRIVACY: PrivacySettings = { links: "connections", discoverable: true, showCity: false, contactRequests: "everyone", showGoing: "connections" };

/** The privacy settings stored on the private account doc, with the defaults filled in. */
export function privacyFrom(account: Record<string, unknown> | undefined): PrivacySettings {
  const p = (account?.privacy || {}) as Partial<PrivacySettings>;
  return {
    links: p.links === "nobody" || p.links === "everyone" ? p.links : "connections",
    discoverable: p.discoverable !== false,
    showCity: p.showCity === true,
    contactRequests: p.contactRequests === "nobody" ? "nobody" : "everyone",
    showGoing: p.showGoing === "nobody" || p.showGoing === "everyone" ? p.showGoing : "connections",
  };
}

export interface PersonCard {
  uid: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  intendedMajor: string;
  dreamUniversity: string;
  skills: string[];
  languages: string[];
  goals: string[];
  available: boolean;
  place: { country: string; city: string | null } | null;
  satMonth: string | null;
  branch: string | null;
  grade: string | null;
}

export type Relation = "contact" | "sent" | "received" | "none";

export interface Relationship {
  unavailable: boolean;
  blocked?: boolean;
  contact?: boolean;
  via?: "request" | "collab" | "project" | null;
  request?: "sent" | "received" | "none";
  receivedMessage?: string | null;
  canRequest?: boolean;
  linksVisibility?: LinkVisibility;
  links?: Record<string, string>;
}

export interface ContactsList {
  contacts: (PersonCard & { via: string; since: number | null; links: Record<string, string> })[];
  incoming: (PersonCard & { message: string | null; createdAt: number | null })[];
  outgoing: (PersonCard & { message: string | null; createdAt: number | null })[];
}

export interface PeopleFilters {
  q?: string; skill?: string; major?: string; university?: string; language?: string; goal?: string; satMonth?: string; branch?: string; grade?: string;
  country?: string; city?: string; available?: boolean; page?: number;
  /** Home's "People you may know": a small read from the branch instead of a full search. */
  suggest?: boolean;
}

/** "2027-03" as "March 2027" in the app's language. */
export function satMonthLabel(month: string) {
  const [y, m] = month.split("-").map(Number);
  if (!y || !m) return month;
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString(intlLocale(), { month: "long", year: "numeric", timeZone: "UTC" });
}

const call = <I, O>(name: string) => async (data: I) => (await httpsCallable<I, O>(functions, name)(data)).data;

export const peopleApi = {
  find: call<PeopleFilters, { total: number; hasMore: boolean; people: (PersonCard & { relation: Relation })[] }>("findPeople"),
  relationship: call<{ uid: string }, Relationship>("getRelationship"),
  contacts: call<Record<string, never>, ContactsList>("listContacts"),
  request: call<{ to: string; message: string }, { status: string }>("sendContactRequest"),
  respond: call<{ from: string; accept: boolean }, { status: string }>("respondContactRequest"),
  withdraw: call<{ to: string }, { status: string }>("withdrawContactRequest"),
  remove: call<{ uid: string }, { connected: boolean }>("removeContact"),
  block: call<{ uid: string }, { blocked: boolean }>("blockUser"),
  unblock: call<{ uid: string }, { blocked: boolean }>("unblockUser"),
  privacy: call<PrivacySettings, { privacy: PrivacySettings }>("updatePrivacy"),
};

export interface BlockedPerson { uid: string; name: string; username: string; avatarUrl: string | null }

// One live listener on the signed-in student's block list, shared by every component that hides
// blocked people (feed, replies, threads, chat, search).
let listeners: Set<(list: BlockedPerson[]) => void> = new Set();
let current: BlockedPerson[] = [];
let watching: { uid: string; stop: () => void } | null = null;

function watch(uid: string) {
  if (watching?.uid === uid) return;
  watching?.stop();
  current = [];
  const stop = onSnapshot(collection(db, "users", uid, "blocks"), (snap) => {
    current = snap.docs.map((d) => ({ uid: d.id, name: d.data().name || "", username: d.data().username || "", avatarUrl: d.data().avatarUrl || null }));
    listeners.forEach((l) => l(current));
  }, () => {
    current = [];
    listeners.forEach((l) => l(current));
  });
  watching = { uid, stop };
}

/** The people the signed-in student has blocked (live). */
const NOBODY: BlockedPerson[] = [];
export function useBlockedPeople(): BlockedPerson[] {
  const uid = useAuth().user?.uid;
  const subscribe = useCallback((onChange: () => void) => {
    if (!uid) return () => {};
    watch(uid);
    listeners.add(onChange);
    return () => { listeners.delete(onChange); if (listeners.size === 0) { watching?.stop(); watching = null; listeners = new Set(); } };
  }, [uid]);
  return useSyncExternalStore(subscribe, () => (uid && watching?.uid === uid ? current : NOBODY), () => NOBODY);
}

/** The uids of the people the signed-in student has blocked, for hiding their content. */
export function useBlockedIds(): Set<string> {
  const list = useBlockedPeople();
  return useMemo(() => new Set(list.map((p) => p.uid)), [list]);
}
