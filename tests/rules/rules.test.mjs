// Security Rules tests (canvas: Environments & CI/CD, 5. Testing Gate).
// Run with:  npm run test:rules   (starts the Firestore + Storage emulators)
import { test, before, after, beforeEach, describe } from "node:test";
import { readFileSync } from "node:fs";
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from "@firebase/rules-unit-testing";
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, collection, collectionGroup, query, where, getDocs,
  serverTimestamp, Timestamp,
} from "firebase/firestore";
import { ref, uploadBytes } from "firebase/storage";

let env;

const ALICE = "alice";   // regular student, Leader of project p1
const BOB = "bob";       // regular student, not a member
const CAROL = "carol";   // suspended (public doc flag)

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-super",
    firestore: { rules: readFileSync("firestore.rules", "utf8") },
    storage: { rules: readFileSync("storage.rules", "utf8") },
  });
});

after(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const uid of [ALICE, BOB]) {
      await setDoc(doc(db, "users", uid), { uid, fullName: uid, isSuspended: false, profileCompletion: 80, gameScores: {} });
      await setDoc(doc(db, `users/${uid}/private/account`), { email: `${uid}@x.com`, role: "Student", dailyAiTokens: 20 });
    }
    await setDoc(doc(db, "users", CAROL), { uid: CAROL, isSuspended: true });

    await setDoc(doc(db, "projects", "p1"), { name: "Robotics", approvalStatus: "Approved", isRecruiting: true, openRoles: [], memberCount: 1, leaderCount: 1 });
    await setDoc(doc(db, "projects/p1/members", ALICE), { userId: ALICE, projectId: "p1", role: "Leader" });
    await setDoc(doc(db, "projects/p1/private/pitch"), { pitch: "secret" });

    await setDoc(doc(db, "events", "e1"), { projectId: "p1", title: "Demo", approvalStatus: "Approved", status: "Upcoming", registeredCount: 1 });
    await setDoc(doc(db, "events/e1/attendees", BOB), { userId: BOB, status: "Registered", ticketId: "t-bob" });

    await setDoc(doc(db, "posts", "post1"), { authorId: ALICE, authorType: "User", postType: "Collab", content: "hi", upvotes: 0, collabStatus: "Open", expiresAt: Timestamp.fromMillis(Date.now() + 3600e3) });
    await setDoc(doc(db, "notifications", "n1"), { receiverId: BOB, message: "hello", isRead: false });
    await setDoc(doc(db, "mindspark_sessions", "s1"), { userId: ALICE, aiPersona: "major", sessionTitle: "Chat" });
    await setDoc(doc(db, "legal", "terms"), { version: "1", bodyMarkdown: "..." });
    await setDoc(doc(db, "feedback", "f1"), { userId: BOB, details: "bug" });
  });
});

const as = (uid, claims = {}) => env.authenticatedContext(uid, claims).firestore();
const admin = () => env.authenticatedContext("root", { role: "SuperAdmin" }).firestore();

describe("users", () => {
  test("clients cannot create user docs (initAccount does)", async () => {
    await assertFails(setDoc(doc(as("dave"), "users", "dave"), { uid: "dave" }));
  });
  test("profile fields are written only by updateProfile, never directly", async () => {
    await assertFails(updateDoc(doc(as(ALICE), "users", ALICE), { fullName: "Alice A", bio: "hi", skills: ["Python"] }));
  });
  for (const field of ["isSuspended", "gameScores", "username", "profileCompletion", "followersCount", "isDeleted"]) {
    test(`owner cannot write server-only field ${field}`, async () => {
      await assertFails(updateDoc(doc(as(ALICE), "users", ALICE), { [field]: field === "gameScores" ? { snake: 999999 } : 100 }));
    });
  }
  test("cannot edit someone else's profile", async () => {
    await assertFails(updateDoc(doc(as(BOB), "users", ALICE), { bio: "pwned" }));
  });
  test("suspended claim blocks direct writes", async () => {
    await assertFails(updateDoc(doc(as(ALICE, { suspended: true }), "users", ALICE), { bio: "x" }));
  });
  test("suspended public doc blocks direct writes even without the claim", async () => {
    await assertFails(updateDoc(doc(as(CAROL), "users", CAROL), { bio: "x" }));
  });
});

describe("private account", () => {
  test("others cannot read it", async () => {
    await assertFails(getDoc(doc(as(BOB), `users/${ALICE}/private/account`)));
  });
  test("owner can read it and edit notification prefs", async () => {
    await assertSucceeds(getDoc(doc(as(ALICE), `users/${ALICE}/private/account`)));
    await assertSucceeds(updateDoc(doc(as(ALICE), `users/${ALICE}/private/account`), { notificationPrefs: { mentions: false } }));
  });
  test("owner can choose the app's language, only a supported one", async () => {
    await assertSucceeds(updateDoc(doc(as(ALICE), `users/${ALICE}/private/account`), { language: "uz" }));
    await assertSucceeds(updateDoc(doc(as(ALICE), `users/${ALICE}/private/account`), { language: "ru" }));
    await assertFails(updateDoc(doc(as(ALICE), `users/${ALICE}/private/account`), { language: "fr" }));
    await assertFails(updateDoc(doc(as(BOB), `users/${ALICE}/private/account`), { language: "en" }));
  });
  for (const field of ["role", "dailyAiTokens", "lastTokenReset", "termsVersion", "suspensionReason"]) {
    test(`owner cannot write ${field}`, async () => {
      await assertFails(updateDoc(doc(as(ALICE), `users/${ALICE}/private/account`), { [field]: field === "role" ? "SuperAdmin" : 999 }));
    });
  }
  test("owner cannot create it", async () => {
    await assertFails(setDoc(doc(as("dave"), `users/dave/private/account`), { role: "SuperAdmin" }));
  });
});

describe("rate limits", () => {
  const path = `users/${ALICE}/private/rateLimits`;
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), path), { createPost: { count: 5, windowStart: Timestamp.now() } });
    });
  });
  test("the owner cannot reset, edit or delete their own counters", async () => {
    await assertFails(updateDoc(doc(as(ALICE), path), { createPost: { count: 0, windowStart: Timestamp.now() } }));
    await assertFails(setDoc(doc(as(ALICE), path), {}));
    await assertFails(deleteDoc(doc(as(ALICE), path)));
  });
  test("nobody can create counters for a new user", async () => {
    await assertFails(setDoc(doc(as(BOB), `users/${BOB}/private/rateLimits`), { createPost: { count: 0 } }));
  });
  test("other students cannot read them", async () => {
    await assertFails(getDoc(doc(as(BOB), path)));
  });
});

describe("projects", () => {
  test("clients cannot create projects directly", async () => {
    await assertFails(setDoc(doc(as(ALICE), "projects", "p2"), { name: "X", approvalStatus: "Pending" }));
  });
  test("even leaders change settings only through updateProjectSettings", async () => {
    await assertFails(updateDoc(doc(as(ALICE), "projects", "p1"), { isRecruiting: false, openRoles: ["Designer"] }));
  });
  test("leader cannot change reviewed or server fields", async () => {
    await assertFails(updateDoc(doc(as(ALICE), "projects", "p1"), { name: "Renamed" }));
    await assertFails(updateDoc(doc(as(ALICE), "projects", "p1"), { approvalStatus: "Archived" }));
    await assertFails(updateDoc(doc(as(ALICE), "projects", "p1"), { memberCount: 500 }));
  });
  test("non-leader cannot update the project", async () => {
    await assertFails(updateDoc(doc(as(BOB), "projects", "p1"), { isRecruiting: false }));
  });
  test("members are public but never client-written", async () => {
    await assertSucceeds(getDoc(doc(as(BOB), "projects/p1/members", ALICE)));
    await assertFails(setDoc(doc(as(BOB), "projects/p1/members", BOB), { role: "Leader" }));
  });
  test("admin pitch is readable by leaders only", async () => {
    await assertSucceeds(getDoc(doc(as(ALICE), "projects/p1/private/pitch")));
    await assertFails(getDoc(doc(as(BOB), "projects/p1/private/pitch")));
  });
  test("role applications are created only by applyForRole", async () => {
    const valid = { userId: BOB, targetRole: "Designer", pitch: "I design", status: "Pending", createdAt: serverTimestamp() };
    await assertFails(setDoc(doc(as(BOB), "projects/p1/applicants", BOB), valid));
    await assertFails(setDoc(doc(as(ALICE), "projects/p1/applicants", ALICE), { ...valid, userId: ALICE, status: "Accepted" }));
  });
  test("applicant may withdraw a Pending application; leaders can read the inbox", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "projects/p1/applicants", BOB), { userId: BOB, targetRole: "Designer", pitch: "x", status: "Pending" });
    });
    await assertSucceeds(getDocs(collection(as(ALICE), "projects/p1/applicants")));
    await assertFails(getDocs(collection(as("dave"), "projects/p1/applicants")));
    await assertSucceeds(deleteDoc(doc(as(BOB), "projects/p1/applicants", BOB)));
  });
});

describe("event ratings", () => {
  test("only the rater and admins read a rating; organizers and others can't; nobody writes", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "events/e1/ratings", BOB), { userId: BOB, score: 2, comment: "meh", publicId: "r1" });
    });
    await assertSucceeds(getDoc(doc(as(BOB), "events/e1/ratings", BOB)));
    await assertSucceeds(getDoc(doc(admin(), "events/e1/ratings", BOB)));
    await assertFails(getDoc(doc(as(ALICE), "events/e1/ratings", BOB)), "the organizer");
    await assertFails(getDocs(collection(as(ALICE), "events/e1/ratings")));
    await assertFails(getDocs(collectionGroup(as(BOB), "ratings")));
    await assertSucceeds(getDocs(query(collectionGroup(admin(), "ratings"), where("isQuarantined", "==", true))));
    await assertFails(setDoc(doc(as(BOB), "events/e1/ratings", BOB), { score: 5 }));
  });
});

describe("events & attendees", () => {
  const newEvent = (over = {}) => ({
    title: "Hack", projectId: "p1", description: "d", category: "Tech",
    startDateTime: Timestamp.fromMillis(Date.now() + 86400e3), endDateTime: Timestamp.fromMillis(Date.now() + 90000e3),
    locationType: "Physical", location: "Room 1", capacity: 30, tags: [],
    registeredCount: 0, waitlistCount: 0, checkedInCount: 0, attendeePreview: [],
    reminder24hSentAt: null, reminder1hSentAt: null, status: "Upcoming", approvalStatus: "Pending", ...over,
  });
  test("events are created only by submitEvent, even by the host leader", async () => {
    await assertFails(setDoc(doc(as(ALICE), "events", "e2"), newEvent()));
    await assertFails(setDoc(doc(as(BOB), "events", "e2"), newEvent()));
    await assertFails(setDoc(doc(as(ALICE), "events", "e2"), newEvent({ approvalStatus: "Approved" })));
  });
  test("clients cannot update or cancel events directly", async () => {
    await assertFails(updateDoc(doc(as(ALICE), "events", "e1"), { registeredCount: 0 }));
    await assertFails(updateDoc(doc(as(ALICE), "events", "e1"), { status: "Cancelled" }));
  });
  test("attendee docs (ticketId) are private to the attendee and host leaders", async () => {
    await assertSucceeds(getDoc(doc(as(BOB), "events/e1/attendees", BOB)));
    await assertSucceeds(getDoc(doc(as(ALICE), "events/e1/attendees", BOB)));
    await assertFails(getDoc(doc(as("dave"), "events/e1/attendees", BOB)));
    await assertFails(getDocs(collection(as("dave"), "events/e1/attendees")));
  });
  test("attendee docs are never client-written", async () => {
    await assertFails(updateDoc(doc(as(BOB), "events/e1/attendees", BOB), { status: "CheckedIn" }));
  });
  test("My Events collection-group query works for your own tickets only", async () => {
    await assertSucceeds(getDocs(query(collectionGroup(as(BOB), "attendees"), where("userId", "==", BOB))));
    await assertFails(getDocs(collectionGroup(as(BOB), "attendees")));
  });
});

describe("community", () => {
  const newPost = (uid, over = {}) => ({
    postType: "SUgram", authorId: uid, authorType: "User", authorName: uid, content: "hello",
    upvotes: 0, downvotes: 0, flagCount: 0, commentCount: 0, trendingScore: 0,
    isDeleted: false, isQuarantined: false, collabStatus: null, applicantCount: null,
    tags: [], media: [], expiresAt: null, createdAt: serverTimestamp(), ...over,
  });
  describe("quarantine", () => {
    beforeEach(async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(doc(db, "posts", "visible"), { authorId: ALICE, content: "ok", isDeleted: false, isQuarantined: false });
        await setDoc(doc(db, "posts", "held"), { authorId: ALICE, content: "held", isDeleted: false, isQuarantined: true });
        await setDoc(doc(db, "posts/visible/comments", "c-ok"), { authorId: ALICE, content: "ok", isDeleted: false, isQuarantined: false });
        await setDoc(doc(db, "posts/visible/comments", "c-held"), { authorId: BOB, content: "held", isDeleted: false, isQuarantined: true });
      });
    });
    test("a held post is readable only by its author and admins", async () => {
      await assertFails(getDoc(doc(as(BOB), "posts", "held")));
      await assertSucceeds(getDoc(doc(as(ALICE), "posts", "held")));
      await assertSucceeds(getDoc(doc(admin(), "posts", "held")));
      await assertSucceeds(getDoc(doc(as(BOB), "posts", "visible")));
    });
    test("feed queries must exclude held posts", async () => {
      const posts = collection(as(BOB), "posts");
      await assertSucceeds(getDocs(query(posts, where("isDeleted", "==", false), where("isQuarantined", "==", false))));
      await assertFails(getDocs(posts)); // could return held posts
      await assertFails(getDocs(query(posts, where("isQuarantined", "==", true))));
    });
    test("For You candidate queries (authors, projects, skill tags) are allowed", async () => {
      const posts = collection(as(BOB), "posts");
      const visible = [where("isDeleted", "==", false), where("isQuarantined", "==", false)];
      await assertSucceeds(getDocs(query(posts, ...visible, where("authorId", "in", [ALICE, "someone"]))));
      await assertSucceeds(getDocs(query(posts, ...visible, where("linkedProjectId", "in", ["p1"]))));
      await assertSucceeds(getDocs(query(posts, ...visible, where("tags", "array-contains-any", ["Python", "python"]))));
      // Without the visibility filters the same query could return held posts.
      await assertFails(getDocs(query(posts, where("authorId", "in", [ALICE, "someone"]))));
    });
    test("authors can list their own posts, held ones included", async () => {
      await assertSucceeds(getDocs(query(collection(as(ALICE), "posts"), where("authorId", "==", ALICE))));
      await assertFails(getDocs(query(collection(as(BOB), "posts"), where("authorId", "==", ALICE))));
    });
    test("held comments: hidden from others, visible to their author through an author-scoped query", async () => {
      const comments = (who) => collection(who, "posts/visible/comments");
      await assertFails(getDoc(doc(as(ALICE), "posts/visible/comments", "c-held")));
      await assertSucceeds(getDocs(query(comments(as(ALICE)), where("isDeleted", "==", false), where("isQuarantined", "==", false))));
      await assertSucceeds(getDocs(query(comments(as(BOB)), where("authorId", "==", BOB), where("isQuarantined", "==", true))));
      await assertFails(getDocs(comments(as(ALICE))));
      await assertSucceeds(getDoc(doc(admin(), "posts/visible/comments", "c-held")));
    });
  });

  test("posts are created only by createPost (screened), never directly", async () => {
    await assertFails(setDoc(doc(as(BOB), "posts", "p-b"), newPost(BOB)));
    await assertFails(setDoc(doc(as(BOB), "posts", "p-b"), newPost(ALICE)));
    await assertFails(setDoc(doc(as(ALICE), "posts", "p-a"), newPost(ALICE, { authorType: "Project", linkedProjectId: "p1" })));
  });
  test("posts cannot be edited, soft-deleted or hard-deleted by clients", async () => {
    await assertFails(updateDoc(doc(as(ALICE), "posts", "post1"), { upvotes: 100 }));
    await assertFails(updateDoc(doc(as(ALICE), "posts", "post1"), { isDeleted: true }));
    await assertFails(deleteDoc(doc(as(ALICE), "posts", "post1")));
  });
  describe("votes", () => {
    beforeEach(async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        const thread = { authorId: ALICE, authorType: "User", postType: "SUgram", title: "Best robot?", content: "", isDeleted: false, isQuarantined: false, upvotes: 0, downvotes: 0 };
        await setDoc(doc(db, "posts", "thread1"), thread);
        await setDoc(doc(db, "posts", "gone"), { ...thread, isDeleted: true });
        await setDoc(doc(db, "posts", "held"), { ...thread, isQuarantined: true });
        await setDoc(doc(db, "posts", "talk"), { ...thread, postType: "Discussion" });
        await setDoc(doc(db, "posts/thread1/comments", "r1"), { authorId: ALICE, content: "this one", isDeleted: false, isQuarantined: false });
        await setDoc(doc(db, "posts/thread1/comments", "r2"), { authorId: ALICE, content: "removed", isDeleted: true, isQuarantined: false });
      });
    });
    test("own doc only, value must be +1 / -1", async () => {
      await assertSucceeds(setDoc(doc(as(BOB), "posts/thread1/votes", BOB), { userId: BOB, value: 1, createdAt: serverTimestamp() }));
      await assertSucceeds(setDoc(doc(as(BOB), "posts/thread1/votes", BOB), { userId: BOB, value: -1, createdAt: serverTimestamp() }));
      await assertFails(setDoc(doc(as(BOB), "posts/thread1/votes", BOB), { userId: BOB, value: 50 }));
      await assertFails(setDoc(doc(as(BOB), "posts/thread1/votes", ALICE), { userId: ALICE, value: 1 }));
    });
    test("only live SUgram threads take votes: not Looking for posts, removed or held threads, or missing ones", async () => {
      for (const id of ["post1", "talk", "gone", "held", "nope"]) {
        await assertFails(setDoc(doc(as(BOB), `posts/${id}/votes`, BOB), { userId: BOB, value: 1, createdAt: serverTimestamp() }));
      }
    });
    test("Community posts take likes (+1) only, while visible", async () => {
      await env.withSecurityRulesDisabled(async (ctx) => {
        const post = { authorId: ALICE, authorType: "User", postType: "Moment", content: "hi", isDeleted: false, isQuarantined: false, upvotes: 0 };
        await setDoc(doc(ctx.firestore(), "posts", "moment1"), post);
        await setDoc(doc(ctx.firestore(), "posts", "moment-held"), { ...post, isQuarantined: true });
      });
      await assertSucceeds(setDoc(doc(as(BOB), "posts/moment1/votes", BOB), { userId: BOB, value: 1, createdAt: serverTimestamp() }));
      await assertFails(setDoc(doc(as(BOB), "posts/moment1/votes", BOB), { userId: BOB, value: -1, createdAt: serverTimestamp() }));
      await assertSucceeds(deleteDoc(doc(as(BOB), "posts/moment1/votes", BOB)));
      await assertFails(setDoc(doc(as(BOB), "posts/moment-held/votes", BOB), { userId: BOB, value: 1, createdAt: serverTimestamp() }));
    });
    test("replies on a live thread take votes; removed replies don't", async () => {
      await assertSucceeds(setDoc(doc(as(BOB), "posts/thread1/comments/r1/votes", BOB), { userId: BOB, value: 1, createdAt: serverTimestamp() }));
      await assertFails(setDoc(doc(as(BOB), "posts/thread1/comments/r2/votes", BOB), { userId: BOB, value: 1, createdAt: serverTimestamp() }));
      await assertFails(setDoc(doc(as(BOB), "posts/talk/comments/r1/votes", BOB), { userId: BOB, value: 1, createdAt: serverTimestamp() }));
    });
    test("taking a vote back always works", async () => {
      await assertSucceeds(deleteDoc(doc(as(BOB), "posts/talk/votes", BOB)));
    });
  });
  test("reporting goes through reportContent: clients cannot write flags or reports", async () => {
    await assertFails(setDoc(doc(as(BOB), "posts/post1/flags", BOB), { reason: "spam", createdAt: serverTimestamp() }));
    await assertFails(setDoc(doc(as(BOB), "reports", `Post_post1_${BOB}`), { targetId: "post1", reporterId: BOB, status: "Open" }));
    await assertFails(getDoc(doc(as(ALICE), "posts/post1/flags", BOB)));
  });
  test("collab applications are created only by applyToCollab", async () => {
    const app = { pitch: "let me help", status: "Pending", createdAt: serverTimestamp() };
    await assertFails(setDoc(doc(as(BOB), "posts/post1/applicants", BOB), app));
  });
  test("collab applicants are visible to the post author and the applicant only", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "posts/post1/applicants", BOB), { pitch: "x", status: "Pending" });
    });
    await assertSucceeds(getDocs(collection(as(ALICE), "posts/post1/applicants")));
    await assertSucceeds(getDoc(doc(as(BOB), "posts/post1/applicants", BOB)));
    await assertFails(getDoc(doc(as("dave"), "posts/post1/applicants", BOB)));
  });
  test("comments are created only by createComment", async () => {
    const c = { authorId: BOB, authorName: "bob", content: "nice", parentId: null, parentName: null, upvotes: 0, createdAt: serverTimestamp() };
    await assertFails(setDoc(doc(as(BOB), "posts/post1/comments", "c1"), c));
  });
});

describe("notifications", () => {
  test("receiver can read and mark as read", async () => {
    await assertSucceeds(getDoc(doc(as(BOB), "notifications", "n1")));
    await assertSucceeds(updateDoc(doc(as(BOB), "notifications", "n1"), { isRead: true }));
  });
  test("receiver cannot change anything else; others cannot read", async () => {
    await assertFails(updateDoc(doc(as(BOB), "notifications", "n1"), { message: "edited" }));
    await assertFails(getDoc(doc(as(ALICE), "notifications", "n1")));
  });
  test("clients cannot create notifications", async () => {
    await assertFails(setDoc(doc(as(BOB), "notifications", "n2"), { receiverId: ALICE, message: "spam", isRead: false }));
  });
});

describe("mindspark", () => {
  test("sessions are private to their owner", async () => {
    await assertSucceeds(getDoc(doc(as(ALICE), "mindspark_sessions", "s1")));
    await assertFails(getDoc(doc(as(BOB), "mindspark_sessions", "s1")));
  });
  test("sessions are created and deleted only by the server", async () => {
    await assertFails(setDoc(doc(as(ALICE), "mindspark_sessions", "s2"), { userId: ALICE, aiPersona: "major", sessionTitle: "x" }));
    await assertFails(deleteDoc(doc(as(ALICE), "mindspark_sessions", "s1")));
  });
  test("owner can rename a session, nothing else", async () => {
    await assertSucceeds(updateDoc(doc(as(ALICE), "mindspark_sessions", "s1"), { sessionTitle: "Renamed" }));
    await assertFails(updateDoc(doc(as(ALICE), "mindspark_sessions", "s1"), { contextSummary: "injected" }));
    await assertFails(updateDoc(doc(as(BOB), "mindspark_sessions", "s1"), { sessionTitle: "x" }));
  });
  test("messages are server-written only (no forged AI replies, no safetyFlag edits)", async () => {
    await assertFails(setDoc(doc(as(ALICE), "mindspark_sessions/s1/messages", "m1"), { sender: "AI", text: "hi", timestamp: "x" }));
    await assertFails(setDoc(doc(as(ALICE), "mindspark_sessions/s1/messages", "m2"), { sender: "User", text: "hi", timestamp: "x" }));
  });
  test("AI usage counters are not client-writable", async () => {
    await assertFails(updateDoc(doc(as(ALICE), `users/${ALICE}/private/account`), { aiCallsToday: 0 }));
  });
  test("safety alerts are admin-only", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "safetyAlerts", "a1"), { uid: ALICE, status: "Open" });
    });
    await assertFails(getDoc(doc(as(ALICE), "safetyAlerts", "a1")));
    await assertFails(setDoc(doc(as(ALICE), "safetyAlerts", "a2"), { uid: ALICE }));
    // Even SuperAdmins open alerts only through the audit-logged callable
    await assertFails(getDoc(doc(admin(), "safetyAlerts", "a1")));
  });
  test("admins can never read MindSpark chats", async () => {
    await assertFails(getDoc(doc(admin(), "mindspark_sessions", "s1")));
    await assertFails(getDocs(collection(admin(), "mindspark_sessions/s1/messages")));
  });
  test("reports are server-written only", async () => {
    await assertFails(setDoc(doc(as(ALICE), "mindspark_reports", "r1"), { userId: ALICE, isPublic: true }));
  });
});

describe("admin & public config", () => {
  test("feedback is admin-only (created by submitFeedback)", async () => {
    await assertFails(setDoc(doc(as(BOB), "feedback", "f2"), { details: "x" }));
    await assertFails(getDoc(doc(as(BOB), "feedback", "f1")));
    await assertSucceeds(getDoc(doc(admin(), "feedback", "f1")));
  });
  test("admins read what the Admin Portal needs", async () => {
    await assertSucceeds(getDoc(doc(admin(), `users/${ALICE}/private/account`)));
    await assertSucceeds(getDoc(doc(admin(), "projects/p1/private/pitch")));
    await assertSucceeds(getDocs(query(collectionGroup(admin(), "private"), where("email", "==", "bob@x.com"))));
    await assertSucceeds(getDocs(collection(admin(), "auditLog")));
    await assertFails(getDocs(collection(as(BOB), "auditLog")));
  });
  test("admins write nothing directly (every admin action is an audit-logged callable)", async () => {
    await assertFails(updateDoc(doc(admin(), "projects", "p1"), { approvalStatus: "Rejected" }));
    await assertFails(updateDoc(doc(admin(), "users", BOB), { isSuspended: true }));
    await assertFails(setDoc(doc(admin(), "system_announcements", "x"), { title: "hi" }));
    await assertFails(setDoc(doc(admin(), "settings", "global"), { majors: [] }));
    await assertFails(setDoc(doc(admin(), "auditLog", "x"), { action: "fake" }));
    await assertFails(setDoc(doc(admin(), "notifications", "x"), { receiverId: BOB }));
  });
  test("a role stored in a document grants nothing", async () => {
    await assertFails(getDoc(doc(as(BOB, { role: "Student" }), "feedback", "f1")));
  });
  test("settings: students read the crisis helplines only; the moderation list and limits are admin-only", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "config", "helplines"), { list: [] });
      await setDoc(doc(ctx.firestore(), "config", "moderation"), { blocklist: ["word"] });
    });
    await assertSucceeds(getDoc(doc(as(BOB), "config", "helplines")));
    await assertFails(getDoc(doc(as(BOB), "config", "moderation")));
    await assertFails(getDoc(doc(as(BOB), "config", "games")));
    await assertSucceeds(getDoc(doc(admin(), "config", "moderation")));
    await assertFails(setDoc(doc(admin(), "config", "moderation"), { blocklist: [] }));
  });
  test("unpublished legal drafts are admin-only", async () => {
    await assertFails(getDoc(doc(as(ALICE), "legalDrafts", "terms")));
    await assertSucceeds(getDoc(doc(admin(), "legalDrafts", "terms")));
    await assertFails(setDoc(doc(admin(), "legalDrafts", "terms"), { bodyMarkdown: "x" }));
  });
  test("legal pages are public, even signed out", async () => {
    await assertSucceeds(getDoc(doc(env.unauthenticatedContext().firestore(), "legal", "terms")));
  });
  test("usernames and leaderboards are read-only", async () => {
    await assertFails(setDoc(doc(as(BOB), "usernames", "bob"), { uid: BOB }));
    await assertFails(setDoc(doc(as(BOB), "leaderboardCache", "snake"), { topPlayers: [] }));
  });
});

describe("SUgram topics and chat", () => {
  const seed = () => env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "topics/exams"), { name: "Exams", approvalStatus: "Approved", archived: false, createdBy: "root" });
    await setDoc(doc(db, "topics/chess"), { name: "Chess", approvalStatus: "Pending", archived: false, createdBy: BOB });
    await setDoc(doc(db, "topics/exams/chat/m1"), { authorId: ALICE, text: "hi", isDeleted: false, flagCount: 0 });
    await setDoc(doc(db, "topics/exams/chat/m2"), { authorId: ALICE, text: "removed", isDeleted: true, flagCount: 2 });
  });

  test("live topics are public to students; a request only to the student who asked", async () => {
    await seed();
    await assertSucceeds(getDocs(query(collection(as(ALICE), "topics"), where("approvalStatus", "==", "Approved"))));
    await assertSucceeds(getDoc(doc(as(BOB), "topics/chess")));
    await assertFails(getDoc(doc(as(ALICE), "topics/chess")));
    await assertFails(getDocs(collection(as(ALICE), "topics")));
    await assertSucceeds(getDocs(query(collection(admin(), "topics"), where("approvalStatus", "==", "Pending"))));
  });

  test("topics and chat are written only by the callables", async () => {
    await seed();
    await assertFails(setDoc(doc(as(ALICE), "topics/new"), { name: "Mine", approvalStatus: "Approved", createdBy: ALICE }));
    await assertFails(updateDoc(doc(as(BOB), "topics/chess"), { approvalStatus: "Approved" }));
    await assertFails(setDoc(doc(as(ALICE), "topics/exams/chat/m3"), { authorId: ALICE, text: "hi", isDeleted: false }));
    await assertFails(updateDoc(doc(as(ALICE), "topics/exams/chat/m1"), { text: "edited" }));
    await assertFails(deleteDoc(doc(as(ALICE), "topics/exams/chat/m1")));
  });

  test("students read the chat without removed lines; admins see reported ones across topics", async () => {
    await seed();
    await assertSucceeds(getDocs(query(collection(as(BOB), "topics/exams/chat"), where("isDeleted", "==", false))));
    await assertFails(getDocs(collection(as(BOB), "topics/exams/chat")));
    await assertFails(getDoc(doc(as(BOB), "topics/exams/chat/m2")));
    await assertFails(getDocs(query(collectionGroup(as(BOB), "chat"), where("flagCount", ">", 0))));
    await assertSucceeds(getDocs(query(collectionGroup(admin(), "chat"), where("flagCount", ">", 0))));
  });
});

describe("storage", () => {
  const img = (size) => new Uint8Array(size);
  const st = (uid, claims = {}) => env.authenticatedContext(uid, claims).storage();
  test("user can upload an image under their own uid", async () => {
    await assertSucceeds(uploadBytes(ref(st(BOB), `uploads/${BOB}/a.webp`), img(1024), { contentType: "image/webp" }));
  });
  test("cannot upload under another uid", async () => {
    await assertFails(uploadBytes(ref(st(BOB), `uploads/${ALICE}/a.webp`), img(1024), { contentType: "image/webp" }));
  });
  test("rejects files of 5MB or more and non-images", async () => {
    await assertFails(uploadBytes(ref(st(BOB), `uploads/${BOB}/big.webp`), img(5 * 1024 * 1024), { contentType: "image/webp" }));
    await assertFails(uploadBytes(ref(st(BOB), `uploads/${BOB}/x.html`), img(10), { contentType: "text/html" }));
    // The image safety check can't read GIFs (the app converts them to PNG).
    await assertFails(uploadBytes(ref(st(BOB), `uploads/${BOB}/a.gif`), img(10), { contentType: "image/gif" }));
  });
  test("suspended users cannot upload", async () => {
    await assertFails(uploadBytes(ref(st(BOB, { suspended: true }), `uploads/${BOB}/a.webp`), img(10), { contentType: "image/webp" }));
  });
  test("server-owned paths are not client-writable", async () => {
    await assertFails(uploadBytes(ref(st(BOB), `users/${BOB}/avatar_1`), img(10), { contentType: "image/webp" }));
  });
});

describe("unapproved projects and events stay with their team", () => {
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, "projects", "p2"), { name: "Chess", approvalStatus: "Pending", createdAt: Timestamp.now() });
      await setDoc(doc(db, "projects/p2/members", ALICE), { userId: ALICE, projectId: "p2", role: "Leader" });
      await setDoc(doc(db, "projects", "p3"), { name: "Old", approvalStatus: "Rejected", createdAt: Timestamp.now() });
      await setDoc(doc(db, "events", "e2"), { projectId: "p1", title: "Draft", approvalStatus: "Pending", startDateTime: Timestamp.now() });
      await setDoc(doc(db, "events", "e3"), { projectId: "p1", title: "No", approvalStatus: "Rejected", startDateTime: Timestamp.now() });
    });
  });

  test("a project in review: its members and admins read it, other students can't", async () => {
    await assertSucceeds(getDoc(doc(as(ALICE), "projects", "p2")));
    await assertSucceeds(getDoc(doc(admin(), "projects", "p2")));
    await assertFails(getDoc(doc(as(BOB), "projects", "p2")));
    await assertFails(getDoc(doc(as(BOB), "projects", "p3")));
    await assertSucceeds(getDoc(doc(as(BOB), "projects", "p1")));
  });
  test("project lists must ask for approved ones", async () => {
    await assertSucceeds(getDocs(query(collection(as(BOB), "projects"), where("approvalStatus", "==", "Approved"))));
    await assertFails(getDocs(collection(as(BOB), "projects")));
    await assertSucceeds(getDocs(query(collection(admin(), "projects"), where("approvalStatus", "==", "Pending"))));
  });
  test("an event in review or rejected: host Leaders and admins read it, other students can't", async () => {
    for (const id of ["e2", "e3"]) {
      await assertSucceeds(getDoc(doc(as(ALICE), "events", id)));
      await assertSucceeds(getDoc(doc(admin(), "events", id)));
      await assertFails(getDoc(doc(as(BOB), "events", id)));
    }
    await assertSucceeds(getDoc(doc(as(BOB), "events", "e1")));
  });
  test("a project page lists all its events for its Leaders, approved ones for everyone else", async () => {
    await assertSucceeds(getDocs(query(collection(as(ALICE), "events"), where("projectId", "==", "p1"))));
    await assertSucceeds(getDocs(query(collection(as(BOB), "events"), where("projectId", "==", "p1"), where("approvalStatus", "==", "Approved"))));
    await assertFails(getDocs(query(collection(as(BOB), "events"), where("projectId", "==", "p1"))));
    await assertFails(getDocs(collection(as(BOB), "events")));
  });
});

describe("topic followers", () => {
  test("each student reads only their own follow entry; nobody writes them directly", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "topics", "chess"), { name: "Chess", approvalStatus: "Approved", archived: false });
      await setDoc(doc(ctx.firestore(), "topics/chess/followers", ALICE), { followerId: ALICE });
    });
    await assertSucceeds(getDoc(doc(as(ALICE), "topics/chess/followers", ALICE)));
    await assertFails(getDoc(doc(as(BOB), "topics/chess/followers", ALICE)));
    await assertFails(getDocs(collection(as(BOB), "topics/chess/followers")));
    await assertFails(setDoc(doc(as(BOB), "topics/chess/followers", BOB), { followerId: BOB }));
    await assertSucceeds(getDoc(doc(admin(), "topics/chess/followers", ALICE)));
  });
});

describe("people: blocks, contacts and contact requests", () => {
  test("a block list is the owner's; a blocked student reads only the doc about themselves", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `users/${ALICE}/blocks`, BOB), { blockedUid: BOB });
      await setDoc(doc(ctx.firestore(), `users/${ALICE}/blocks`, "dave"), { blockedUid: "dave" });
    });
    await assertSucceeds(getDocs(collection(as(ALICE), `users/${ALICE}/blocks`)));
    await assertSucceeds(getDoc(doc(as(BOB), `users/${ALICE}/blocks`, BOB)));
    await assertFails(getDoc(doc(as(BOB), `users/${ALICE}/blocks`, "dave")));
    await assertFails(getDocs(collection(as(BOB), `users/${ALICE}/blocks`)));
    await assertFails(setDoc(doc(as(ALICE), `users/${ALICE}/blocks`, "erin"), { blockedUid: "erin" }));
    await assertFails(deleteDoc(doc(as(ALICE), `users/${ALICE}/blocks`, BOB)));
  });

  test("contacts are readable by their owner only and written only by the server", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), `users/${ALICE}/connections`, BOB), { uid: BOB, via: "request" });
    });
    await assertSucceeds(getDocs(collection(as(ALICE), `users/${ALICE}/connections`)));
    await assertFails(getDoc(doc(as(BOB), `users/${ALICE}/connections`, BOB)));
    await assertFails(setDoc(doc(as(BOB), `users/${BOB}/connections`, ALICE), { uid: ALICE, via: "request" }));
  });

  test("a contact request is readable by the two students only, and never client-written", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "contactRequests", `${ALICE}_${BOB}`), { from: ALICE, to: BOB, status: "Pending" });
    });
    await assertSucceeds(getDoc(doc(as(ALICE), "contactRequests", `${ALICE}_${BOB}`)));
    await assertSucceeds(getDoc(doc(as(BOB), "contactRequests", `${ALICE}_${BOB}`)));
    await assertFails(getDoc(doc(as("dave"), "contactRequests", `${ALICE}_${BOB}`)));
    await assertSucceeds(getDocs(query(collection(as(BOB), "contactRequests"), where("to", "==", BOB))));
    await assertFails(getDocs(collection(as(BOB), "contactRequests")));
    await assertFails(updateDoc(doc(as(BOB), "contactRequests", `${ALICE}_${BOB}`), { status: "Accepted" }));
    await assertFails(setDoc(doc(as(BOB), "contactRequests", `${BOB}_${ALICE}`), { from: BOB, to: ALICE, status: "Pending" }));
  });
});

describe("event extras: saved events and teams", () => {
  test("saved events are private; the owner adds them with the server time and removes them", async () => {
    const mine = doc(as(BOB), `users/${BOB}/savedEvents`, "e1");
    await assertSucceeds(setDoc(mine, { savedAt: serverTimestamp() }));
    await assertSucceeds(getDoc(mine));
    await assertSucceeds(getDocs(collection(as(BOB), `users/${BOB}/savedEvents`)));
    await assertFails(getDoc(doc(as(ALICE), `users/${BOB}/savedEvents`, "e1")));
    await assertFails(setDoc(doc(as(ALICE), `users/${BOB}/savedEvents`, "e2"), { savedAt: serverTimestamp() }));
    await assertFails(setDoc(doc(as(BOB), `users/${BOB}/savedEvents`, "e3"), { savedAt: serverTimestamp(), note: "x" }));
    await assertFails(setDoc(doc(as(BOB), `users/${BOB}/savedEvents`, "e4"), { savedAt: new Date(0) }));
    await assertFails(updateDoc(mine, { savedAt: serverTimestamp() }));
    await assertSucceeds(deleteDoc(mine));
  });

  test("teams are readable by signed-in students and never client-written", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), "events/e1/teams", "t1"), { name: "Net Ninjas", captainId: BOB, memberIds: [BOB], invitedIds: [], status: "Forming" });
    });
    await assertSucceeds(getDoc(doc(as(ALICE), "events/e1/teams", "t1")));
    await assertSucceeds(getDocs(query(collection(as(ALICE), "events/e1/teams"), where("status", "==", "Registered"))));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), "events/e1/teams", "t1")));
    await assertFails(updateDoc(doc(as(BOB), "events/e1/teams", "t1"), { status: "Registered" }));
    await assertFails(setDoc(doc(as(BOB), "events/e1/teams", "t2"), { name: "Mine", captainId: BOB, memberIds: [BOB], invitedIds: [], status: "Registered" }));
  });
});
