// Shared by the integration test files (each runs in its own emulator session, see package.json):
// IDs, seed helpers and the classifier switch. Each file calls before(resetEmulators).
import { Timestamp } from "firebase-admin/firestore";
import { db, clearAll } from "./helpers.mjs";

export async function resetEmulators() {
  await clearAll();
  // Seeded before any screening runs: the functions cache the blocklist for 5 minutes.
  await db.doc("config/moderation").set({ blocklist: ["forbiddenword", "ass", "fuck", "хуй*", "son of a bitch"] });
}

let seq = 0;
export const id = (prefix) => `${prefix}${++seq}`;
// The number the last id() used (some tests build names and chat IDs from it).
export const currentSeq = () => seq;
export const HOUR = 3600e3;

export async function makeProject(leaderUid, overrides = {}) {
  const projectId = id("proj");
  await db.doc(`projects/${projectId}`).set({
    name: `Project ${projectId}`, category: "Tech", description: "d", approvalStatus: "Approved",
    isRecruiting: false, openRoles: [], leaderCount: 0, memberCount: 0, createdAt: Timestamp.now(), ...overrides,
  });
  await db.doc(`projects/${projectId}/members/${leaderUid}`).set({ userId: leaderUid, projectId, role: "Leader" });
  return projectId;
}

export async function makeEvent(projectId, overrides = {}) {
  const eventId = id("event");
  await db.doc(`events/${eventId}`).set({
    projectId, title: `Event ${eventId}`, approvalStatus: "Approved", status: "Upcoming",
    startDateTime: Timestamp.fromMillis(Date.now() + HOUR), endDateTime: Timestamp.fromMillis(Date.now() + 3 * HOUR),
    capacity: 2, registeredCount: 0, waitlistCount: 0, checkedInCount: 0, attendeePreview: [],
    createdAt: Timestamp.now(), ...overrides,
  });
  return eventId;
}

export const attendee = async (eventId, uid) => (await db.doc(`events/${eventId}/attendees/${uid}`).get()).data();
export const eventDoc = async (eventId) => (await db.doc(`events/${eventId}`).get()).data();

// Scheduled functions are invoked directly (the emulator run has no Pub/Sub); their Firestore
// writes still fire the emulated triggers.
export async function scheduled() {
  process.env.GCLOUD_PROJECT ||= "demo-super";
  process.env.GOOGLE_CLOUD_PROJECT ||= "demo-super";
  return (await import("../../functions/lib/index.js")).default;
}
export const notificationsOf = async (uid, type) =>
  (await db.collection("notifications").where("receiverId", "==", uid).where("type", "==", type).get()).docs.map((d) => d.data());

// The emulator has no classifier; this switch (emulator only) makes it answer "clean".
export async function withCleanClassifier(fn) {
  await db.doc("config/emulatorModeration").set({ mode: "clear" });
  try {
    return await fn();
  } finally {
    await db.doc("config/emulatorModeration").delete();
  }
}
