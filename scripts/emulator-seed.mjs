// Seeds the local Firebase Emulator Suite with a small, realistic data set for click-through testing
// (npm run dev:emulators). Never touches a real project: it refuses to run unless the emulator hosts
// are set and the project is a demo-* project.
//
// Test accounts (emulator only; the password below exists nowhere else):
//   admin@super.test (SuperAdmin), alice@super.test (Leader of Robotics Club),
//   bob@super.test (member), carol@super.test (Leader of a pending project)
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PROJECT_ID = process.env.GCLOUD_PROJECT || "demo-super";
process.env.FIRESTORE_EMULATOR_HOST ||= "127.0.0.1:8080";
process.env.FIREBASE_AUTH_EMULATOR_HOST ||= "127.0.0.1:9099";
if (!PROJECT_ID.startsWith("demo-")) {
  console.error("emulator-seed only runs against demo-* projects.");
  process.exit(1);
}
const TEST_PASSWORD = "emulator-only-pass";

initializeApp({ projectId: PROJECT_ID });
const auth = getAuth();
const db = getFirestore();
const now = Date.now();
const HOUR = 3600e3;
const ts = (ms) => Timestamp.fromMillis(ms);

const taxonomy = JSON.parse(readFileSync(fileURLToPath(new URL("./taxonomy.json", import.meta.url)), "utf-8"));

const people = [
  { uid: "admin", username: "admin_sam", fullName: "Sam Admin", email: "admin@super.test", claims: { role: "SuperAdmin" } },
  { uid: "alice", username: "alice", fullName: "Alice Karimova", email: "alice@super.test",
    profile: { bio: "Robotics captain. I like building things that move.", intendedMajor: "Computer Science", dreamUniversity: "MIT",
      skills: ["Python", "Robotics", "Public Speaking"], languages: ["Uzbek", "English"], externalLinks: { telegram: "alice_bots" } } },
  { uid: "bob", username: "bob.t", fullName: "Bob Tursunov", email: "bob@super.test",
    profile: { bio: "Designer and debater.", intendedMajor: "Economics", skills: ["UI/UX", "Figma", "Debate"], languages: ["Russian", "English"] } },
  { uid: "carol", username: "carol", fullName: "Carol Ismoilova", email: "carol@super.test",
    profile: { intendedMajor: "Medicine", skills: ["Biology"] } },
];

async function upsertAuthUser(p) {
  try {
    await auth.getUser(p.uid);
  } catch {
    await auth.createUser({ uid: p.uid, email: p.email, password: TEST_PASSWORD, displayName: p.fullName, emailVerified: true });
  }
  if (p.claims) await auth.setCustomUserClaims(p.uid, p.claims);
}

// Same five steps as the onUserUpdate trigger (Progressive Onboarding), which only runs on updates.
const completion = (d) => [
  d.avatarUrl, d.intendedMajor && d.dreamUniversity, (d.skills || []).length >= 3, d.bio,
  Object.values(d.externalLinks || {}).some(Boolean),
].filter(Boolean).length * 20;

for (const p of people) {
  await upsertAuthUser(p);
  await db.doc(`users/${p.uid}`).set({
    uid: p.uid, fullName: p.fullName, username: p.username, profileUrl: `super.satashkent.uz/@${p.username}`,
    avatarUrl: "", bio: "", intendedMajor: "", dreamUniversity: "", languages: [], skills: [], externalLinks: {},
    isAvailableForProjects: true, profileCompletion: 0, followingCount: 0, followersCount: 0,
    isSuspended: false, isPendingDeletion: false, isDeleted: false, gameScores: {}, createdAt: ts(now - 30 * 24 * HOUR),
    ...(p.profile || {}),
    profileCompletion: completion(p.profile || {}),
  });
  await db.doc(`users/${p.uid}/private/account`).set({
    email: p.email, role: p.claims?.role || "Student", dailyAiTokens: 20, lastTokenReset: ts(now), lastLogin: ts(now),
    notificationPrefs: { eventReminders: true, applicationUpdates: true, collabRequests: true, mentions: true },
    dismissedAnnouncements: [], termsVersion: "1", termsAcceptedAt: ts(now),
  });
  await db.doc(`usernames/${p.username}`).set({ uid: p.uid, createdAt: ts(now) });
}

// Platform config
await db.doc("settings/global").set({ ...taxonomy, retired: {} });
await db.doc("config/emulatorModeration").set({ mode: "clear" }); // no Vertex AI in the emulator
await db.doc("config/helplines").set({ items: [
  { name: "Emergency", phone: "112", hours: "24/7", languages: ["Uzbek", "Russian"] },
  { name: "Ambulance", phone: "103", hours: "24/7", languages: ["Uzbek", "Russian"] },
] });
for (const [name, title] of [["terms", "Terms of Service"], ["privacy", "Privacy Policy"]]) {
  await db.doc(`legal/${name}`).set({
    version: "1", lastUpdated: ts(now),
    bodyMarkdown: `# ${title}\n\nThis is **test text** for the local emulator.\n\n## Contact\n\nsupport@super.test`,
  });
}
await db.collection("system_announcements").doc("welcome").set({
  authorId: "admin", title: "Welcome to the local test build", message: "Everything here runs on the Firebase emulators.",
  type: "FeatureUpdate", isDismissible: true, linkUrl: null, activeFrom: ts(now - HOUR), activeUntil: ts(now + 7 * 24 * HOUR), createdAt: ts(now - HOUR),
});

// Projects (counters are normally trigger-maintained; set here so the seed is consistent at once)
const projects = [
  { id: "robotics", name: "Robotics Club", category: taxonomy.projectCategories[0] || "Tech", approvalStatus: "Approved",
    description: "<p>We build robots and compete in national contests.</p>", isRecruiting: true, openRoles: ["Designer", "Programmer"],
    members: [["alice", "Leader"], ["bob", "Member"]], socialLinks: ["https://t.me/robotics_club"] },
  { id: "debate", name: "Debate Society", category: taxonomy.projectCategories[1] || "Arts", approvalStatus: "Approved",
    description: "<p>Weekly debates in English and Uzbek.</p>", isRecruiting: false, openRoles: [], members: [["bob", "Leader"]], socialLinks: [] },
  { id: "medclub", name: "Future Doctors", category: taxonomy.projectCategories[2] || "Science", approvalStatus: "Pending",
    description: "<p>Biology olympiad prep and hospital visits.</p>", isRecruiting: false, openRoles: [], members: [["carol", "Leader"]], socialLinks: [],
    pitch: "Many students want to study medicine and have no club for it." },
];
for (const p of projects) {
  const { members, pitch, id, ...fields } = p;
  await db.doc(`projects/${id}`).set({
    ...fields, logoUrl: null, followerCount: 0, archivedAt: null, archivedBy: null,
    memberCount: members.length, leaderCount: members.filter(([, r]) => r === "Leader").length, createdAt: ts(now - 10 * 24 * HOUR),
  });
  for (const [uid, role] of members) {
    await db.doc(`projects/${id}/members/${uid}`).set({ userId: uid, projectId: id, role, joinedAt: ts(now - 9 * 24 * HOUR) });
  }
  await db.doc(`projects/${id}/private/pitch`).set({ pitch: pitch || "Seeded project.", createdAt: ts(now) });
}

// Events
const events = [
  { id: "robot-night", projectId: "robotics", organizerName: "Robotics Club", title: "Robot Build Night", approvalStatus: "Approved",
    start: now + 26 * HOUR, end: now + 29 * HOUR, capacity: 2, locationType: "Physical", location: "Room 204, Main Building", tags: ["Workshop"] },
  { id: "debate-open", projectId: "debate", organizerName: "Debate Society", title: "Open Debate: AI in Schools", approvalStatus: "Approved",
    start: now + 3 * 24 * HOUR, end: now + 3 * 24 * HOUR + 2 * HOUR, capacity: null, locationType: "Virtual", location: "https://meet.google.com/abc-defg-hij", tags: ["Virtual"] },
  { id: "robot-expo", projectId: "robotics", organizerName: "Robotics Club", title: "Spring Robot Expo", approvalStatus: "Pending",
    start: now + 10 * 24 * HOUR, end: now + 10 * 24 * HOUR + 4 * HOUR, capacity: 100, locationType: "Physical", location: "School gym", tags: [] },
  // A team event (teams of 3 to 5, 6 teams) and one that allows a +1 guest.
  { id: "debate-cup", projectId: "debate", organizerName: "Debate Society", title: "Debate Cup: Teams of 3", approvalStatus: "Approved",
    start: now + 5 * 24 * HOUR, end: now + 5 * 24 * HOUR + 5 * HOUR, capacity: null, locationType: "Physical", location: "Main hall",
    tags: [], team: { min: 3, max: 5, maxTeams: 6 }, teamCount: 0 },
  { id: "movie-night", projectId: "robotics", organizerName: "Robotics Club", title: "Movie Night: The Martian", approvalStatus: "Approved",
    start: now + 2 * 24 * HOUR, end: now + 2 * 24 * HOUR + 3 * HOUR, capacity: 30, locationType: "Physical", location: "Room 3",
    tags: [], allowGuests: true, registrationClosesAt: ts(now + 2 * 24 * HOUR - 2 * HOUR) },
];
for (const e of events) {
  const { id, start, end, ...fields } = e;
  await db.doc(`events/${id}`).set({
    ...fields, category: e.projectId === "debate" ? (taxonomy.projectCategories[1] || "Debate") : (taxonomy.projectCategories[0] || "Tech"), description: `Join us for ${e.title}.`, coverImageUrl: null,
    startDateTime: ts(start), endDateTime: ts(end), registeredCount: 0, waitlistCount: 0, checkedInCount: 0, attendeePreview: [],
    reminder24hSentAt: null, reminder1hSentAt: null, status: "Upcoming", createdBy: e.projectId === "robotics" ? "alice" : "bob",
    createdAt: ts(now - 2 * 24 * HOUR),
  });
}

// SUgram topics (threads below sit in them)
const topic = (id, name, description, color) => db.doc(`topics/${id}`).set({
  name, nameKey: name.toLowerCase(), description, color, approvalStatus: "Approved", archived: false, createdBy: "admin",
  threadCount: 0, lastThreadAt: null, createdAt: ts(now - 7 * 24 * HOUR),
});
await topic("general", "General", "Anything that doesn't fit another topic.", "#44474F");
await topic("exams", "SAT & exams", "SAT, IELTS, TOEFL, AP: prep, scores and tips.", "#34489E"); // onThreadWrite counts the thread
await db.doc("topics/robotics-club-talk").set({
  name: "Robotics club talk", nameKey: "robotics club talk", description: "A topic a student asked for (waiting in Approvals).", color: "#1B6468",
  approvalStatus: "Pending", archived: false, createdBy: "bob", threadCount: 0, lastThreadAt: null, createdAt: ts(now - HOUR),
});

// Posts
const post = (id, fields) => db.doc(`posts/${id}`).set({
  authorType: "User", authorLeaderOf: null, linkedProjectId: null, linkedReportId: null, title: "", tags: [], media: [],
  upvotes: 0, downvotes: 0, flagCount: 0, commentCount: 0, trendingScore: 0, isDeleted: false, isQuarantined: false,
  quarantineReason: null, moderationScores: null, collabStatus: null, applicantCount: null, expiresAt: null, ...fields,
  score: (fields.upvotes || 0) - (fields.downvotes || 0),
});
await post("welcome", { postType: "SUgram", topicId: "exams", topicName: "SAT & exams", authorId: "alice", authorName: "Alice Karimova", authorLeaderOf: "Robotics Club",
  title: "IELTS this spring?", content: "Who else is preparing for the IELTS this spring? Tips welcome! @bob.t", tags: ["IELTS"], upvotes: 4, trendingScore: 1.2, createdAt: ts(now - 3 * HOUR) });
await post("collab-designer", { postType: "Collab", authorId: "alice", authorName: "Alice Karimova", title: "Looking for a UI designer",
  content: "Our robot needs a control app. Need someone who knows Figma.", tags: ["UI/UX", "Figma"], collabStatus: "Open", applicantCount: 0,
  expiresAt: ts(now + 40 * HOUR), trendingScore: 0.8, createdAt: ts(now - 5 * HOUR) });
await post("moment-1", { postType: "Moment", authorId: "bob", authorName: "Bob Tursunov", content: "First debate of the year!", upvotes: 2, trendingScore: 0.4, createdAt: ts(now - 8 * HOUR) });

console.log(`Seeded ${people.length} accounts, ${projects.length} projects, ${events.length} events, 3 SUgram topics and 3 posts into ${PROJECT_ID}.`);
console.log("Sign in with alice@super.test, bob@super.test, carol@super.test or admin@super.test (password: see scripts/emulator-seed.mjs).");
