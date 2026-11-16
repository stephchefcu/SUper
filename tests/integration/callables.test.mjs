// Integration tests for the critical callables (canvas: Environments & CI/CD, 5. Testing Gate):
// registerForEvent (joinEvent), cancelRegistration (leaveEvent), checkInTicket, claimUsername,
// and createPost, plus the roster, suspension and admin invariants.
// Expectations come from the spec, not from the current implementation.
import { test, describe, before } from "node:test";
import assert from "node:assert/strict";
import { Timestamp } from "firebase-admin/firestore";
import { createHash, createHmac } from "node:crypto";
import { db, auth, createTestUser, call, clearAll, eventually, postTelegramUpdate, signIn } from "./helpers.mjs";

let seq = 0;
const id = (prefix) => `${prefix}${++seq}`;
const HOUR = 3600e3;

before(async () => {
  await clearAll();
  // Seeded before any screening runs: the functions cache the blocklist for 5 minutes.
  await db.doc("config/moderation").set({ blocklist: ["forbiddenword", "ass", "fuck", "хуй*", "son of a bitch"] });
});

async function makeProject(leaderUid, overrides = {}) {
  const projectId = id("proj");
  await db.doc(`projects/${projectId}`).set({
    name: `Project ${projectId}`, category: "Tech", description: "d", approvalStatus: "Approved",
    isRecruiting: false, openRoles: [], leaderCount: 0, memberCount: 0, createdAt: Timestamp.now(), ...overrides,
  });
  await db.doc(`projects/${projectId}/members/${leaderUid}`).set({ userId: leaderUid, projectId, role: "Leader" });
  return projectId;
}

async function makeEvent(projectId, overrides = {}) {
  const eventId = id("event");
  await db.doc(`events/${eventId}`).set({
    projectId, title: `Event ${eventId}`, approvalStatus: "Approved", status: "Upcoming",
    startDateTime: Timestamp.fromMillis(Date.now() + HOUR), endDateTime: Timestamp.fromMillis(Date.now() + 3 * HOUR),
    capacity: 2, registeredCount: 0, waitlistCount: 0, checkedInCount: 0, attendeePreview: [],
    createdAt: Timestamp.now(), ...overrides,
  });
  return eventId;
}

const attendee = async (eventId, uid) => (await db.doc(`events/${eventId}/attendees/${uid}`).get()).data();
const eventDoc = async (eventId) => (await db.doc(`events/${eventId}`).get()).data();

// ---------------------------------------------------------------------------------------
describe("registerForEvent (joinEvent)", () => {
  test("capacity holds when students register at the same moment", async () => {
    const leader = id("leader");
    await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader), { capacity: 2 });
    const students = [id("s"), id("s"), id("s"), id("s")];
    const tokens = await Promise.all(students.map((s) => createTestUser(s)));

    const results = await Promise.all(tokens.map((token) => call("joinEvent", { eventId }, { token })));
    assert.deepEqual(results.filter((r) => r.error), [], "no registration should error");
    const statuses = results.map((r) => r.data.status).sort();
    assert.deepEqual(statuses, ["registered", "registered", "waitlisted", "waitlisted"]);

    const event = await eventDoc(eventId);
    assert.equal(event.registeredCount, 2);
    assert.equal(event.waitlistCount, 2);
    const docs = await Promise.all(students.map((s) => attendee(eventId, s)));
    for (const a of docs) {
      if (a.status === "Registered") assert.ok(a.ticketId, "registered attendees get a ticket");
      else assert.equal(a.ticketId, undefined, "waitlisted attendees get no ticket");
    }
  });

  test("rejects events that are cancelled, not approved, or already started", async () => {
    const leader = id("leader");
    await createTestUser(leader);
    const projectId = await makeProject(leader);
    const token = await createTestUser(id("s"));
    const cancelled = await makeEvent(projectId, { status: "Cancelled" });
    const pending = await makeEvent(projectId, { approvalStatus: "Pending" });
    // Stored status still says Upcoming (the scheduler lags); the timestamps say it started.
    const started = await makeEvent(projectId, { startDateTime: Timestamp.fromMillis(Date.now() - 60e3) });
    for (const eventId of [cancelled, pending, started]) {
      const res = await call("joinEvent", { eventId }, { token });
      assert.ok(res.error, `registration for ${eventId} should be rejected`);
    }
  });

  test("suspended students cannot register", async () => {
    const leader = id("leader");
    await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader));
    const token = await createTestUser(id("s"), { profile: { isSuspended: true } });
    assert.equal((await call("joinEvent", { eventId }, { token })).error?.status, "PERMISSION_DENIED");
    assert.equal((await eventDoc(eventId)).registeredCount, 0);
  });

  test("a student cannot register twice", async () => {
    const leader = id("leader");
    await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader));
    const token = await createTestUser(id("s"));
    assert.ok((await call("joinEvent", { eventId }, { token })).data);
    assert.equal((await call("joinEvent", { eventId }, { token })).error?.status, "ALREADY_EXISTS");
    assert.equal((await eventDoc(eventId)).registeredCount, 1);
  });
});

// ---------------------------------------------------------------------------------------
describe("cancelRegistration (leaveEvent)", () => {
  test("a freed seat goes to the earliest waitlisted student, who gets a ticket and a notification", async () => {
    const leader = id("leader");
    await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader), { capacity: 1 });
    const [a, b, c] = [id("s"), id("s"), id("s")];
    const [ta, tb, tc] = await Promise.all([a, b, c].map((u) => createTestUser(u)));
    await call("joinEvent", { eventId }, { token: ta });
    await call("joinEvent", { eventId }, { token: tb });
    await call("joinEvent", { eventId }, { token: tc });

    const res = await call("leaveEvent", { eventId }, { token: ta });
    assert.ok(res.data, JSON.stringify(res.error));
    assert.equal(await attendee(eventId, a), undefined, "the leaver's ticket is revoked");
    const promoted = await attendee(eventId, b);
    assert.equal(promoted.status, "Registered");
    assert.ok(promoted.ticketId);
    assert.equal((await attendee(eventId, c)).status, "Waitlisted");
    const event = await eventDoc(eventId);
    assert.equal(event.registeredCount, 1);
    assert.equal(event.waitlistCount, 1);
    const notes = await db.collection("notifications").where("receiverId", "==", b).where("type", "==", "WaitlistPromoted").get();
    assert.equal(notes.size, 1);
  });

  test("leaving the waitlist frees the waitlist spot", async () => {
    const leader = id("leader");
    await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader), { capacity: 1 });
    const [ta, tb] = await Promise.all([id("s"), id("s")].map((u) => createTestUser(u)));
    await call("joinEvent", { eventId }, { token: ta });
    await call("joinEvent", { eventId }, { token: tb });
    assert.ok((await call("leaveEvent", { eventId }, { token: tb })).data);
    const event = await eventDoc(eventId);
    assert.equal(event.registeredCount, 1);
    assert.equal(event.waitlistCount, 0);
  });

  test("once the event has started the registration stays, and nobody is promoted late", async () => {
    const leader = id("leader");
    await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader), { capacity: 1 });
    const [a, b] = [id("s"), id("s")];
    const [ta, tb] = await Promise.all([a, b].map((u) => createTestUser(u)));
    await call("joinEvent", { eventId }, { token: ta });
    await call("joinEvent", { eventId }, { token: tb });
    await db.doc(`events/${eventId}`).update({ startDateTime: Timestamp.fromMillis(Date.now() - 60e3) });

    assert.equal((await call("leaveEvent", { eventId }, { token: ta })).error?.status, "FAILED_PRECONDITION");
    assert.equal((await attendee(eventId, a)).status, "Registered");
    assert.equal((await attendee(eventId, b)).status, "Waitlisted");
  });

  test("event IDs must be plain IDs", async () => {
    for (const eventId of [undefined, 42, { a: 1 }, "x/attendees/y"]) {
      const token = await createTestUser(id("s")); // one student per try: both calls are rate limited
      assert.equal((await call("leaveEvent", { eventId }, { token })).error?.status, "INVALID_ARGUMENT");
      assert.equal((await call("joinEvent", { eventId }, { token })).error?.status, "INVALID_ARGUMENT");
    }
  });
});

// ---------------------------------------------------------------------------------------
describe("checkInTicket", () => {
  async function setup(startsInMs = 30 * 60e3) {
    const leader = id("leader");
    const leaderToken = await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader), {
      startDateTime: Timestamp.fromMillis(Date.now() + startsInMs),
      endDateTime: Timestamp.fromMillis(Date.now() + startsInMs + 2 * HOUR),
    });
    const student = id("s");
    const studentToken = await createTestUser(student, { profile: { fullName: "Dilnoza" } });
    const reg = await call("joinEvent", { eventId }, { token: studentToken });
    return { eventId, leaderToken, student, studentToken, ticketId: reg.data.ticketId };
  }

  test("only a Leader of the host project can check tickets in", async () => {
    const { eventId, studentToken, ticketId } = await setup();
    const res = await call("checkInTicket", { eventId, ticketId }, { token: studentToken });
    assert.equal(res.error?.status, "PERMISSION_DENIED");
  });

  test("valid ticket, then a duplicate scan, then an unknown ticket", async () => {
    const { eventId, leaderToken, student, ticketId } = await setup();
    const first = await call("checkInTicket", { eventId, ticketId }, { token: leaderToken });
    assert.equal(first.data?.result, "checkedIn", JSON.stringify(first));
    assert.equal(first.data.name, "Dilnoza");
    assert.equal((await attendee(eventId, student)).status, "CheckedIn");
    assert.equal((await eventDoc(eventId)).checkedInCount, 1);

    const second = await call("checkInTicket", { eventId, ticketId }, { token: leaderToken });
    assert.equal(second.data?.result, "duplicate");
    const unknown = await call("checkInTicket", { eventId, ticketId: "not-a-ticket" }, { token: leaderToken });
    assert.equal(unknown.data?.result, "invalid");
  });

  test("two scanners reading the same ticket at once admit one person", async () => {
    const { eventId, leaderToken, ticketId } = await setup();
    const results = await Promise.all([1, 2].map(() => call("checkInTicket", { eventId, ticketId }, { token: leaderToken })));
    assert.deepEqual(results.map((r) => r.data?.result).sort(), ["checkedIn", "duplicate"]);
    assert.equal((await eventDoc(eventId)).checkedInCount, 1);
  });

  test("check-in is closed more than 2 hours before the start", async () => {
    const { eventId, leaderToken, ticketId } = await setup(5 * HOUR);
    const res = await call("checkInTicket", { eventId, ticketId }, { token: leaderToken });
    assert.equal(res.data?.result, "invalid");
  });
});

// ---------------------------------------------------------------------------------------
describe("initAccount", () => {
  test("repairs an older account: creates only the missing private doc, never touches the profile", async () => {
    const u = id("legacy");
    const token = await createTestUser(u, { profile: { username: "oldtimer", bio: "Built before initAccount", gameScores: { snake: 99 } } });
    await db.doc(`users/${u}/private/account`).delete(); // older accounts have no private doc

    const res = await call("initAccount", {}, { token });
    assert.ok(res.data, JSON.stringify(res.error));

    const profile = (await db.doc(`users/${u}`).get()).data();
    assert.equal(profile.username, "oldtimer");
    assert.equal(profile.bio, "Built before initAccount");
    assert.equal(profile.gameScores.snake, 99);
    const account = (await db.doc(`users/${u}/private/account`).get()).data();
    assert.equal(account.role, "Student");
    assert.equal(account.notificationPrefs?.eventReminders, true);
    assert.equal(account.email, `${u}@test.super.dev`);
  });

  test("running it again changes nothing", async () => {
    const u = id("legacy");
    const token = await createTestUser(u, { account: { dailyAiTokens: 3 } });
    assert.ok((await call("initAccount", {}, { token })).data);
    assert.equal((await db.doc(`users/${u}/private/account`).get()).data().dailyAiTokens, 3);
  });
});

// ---------------------------------------------------------------------------------------
describe("claimUsername", () => {
  test("two students racing for the same name: exactly one gets it", async () => {
    const [a, b] = [id("u"), id("u")];
    const [ta, tb] = await Promise.all([a, b].map((u) => createTestUser(u, { profile: { username: "" } })));
    const name = `racer${seq}`;
    const results = await Promise.all([ta, tb].map((token) => call("claimUsername", { username: name, acceptTerms: true }, { token })));
    assert.equal(results.filter((r) => r.data).length, 1, JSON.stringify(results));
    assert.equal(results.filter((r) => r.error?.status === "ALREADY_EXISTS").length, 1);
    const claim = (await db.doc(`usernames/${name}`).get()).data();
    const winner = results[0].data ? a : b;
    assert.equal(claim.uid, winner);
    const loser = winner === a ? b : a;
    assert.equal((await db.doc(`users/${loser}`).get()).data().username, "");
  });

  test("rejects invalid formats and reserved names instead of rewriting them", async () => {
    for (const username of ["ab", "has space", "Bad!Name", "admin", "support"]) {
      // A fresh student per attempt: claimUsername allows only 3 attempts a minute.
      const token = await createTestUser(id("u"), { profile: { username: "" } });
      const res = await call("claimUsername", { username, acceptTerms: true }, { token });
      assert.equal(res.error?.status, "INVALID_ARGUMENT", `"${username}" should be rejected`);
    }
  });

  test("a username cannot be changed after it is claimed", async () => {
    const u = id("u");
    const token = await createTestUser(u, { profile: { username: "" } });
    assert.ok((await call("claimUsername", { username: `first${seq}`, acceptTerms: true }, { token })).data);
    const second = await call("claimUsername", { username: `second${seq}`, acceptTerms: true }, { token });
    assert.ok(second.error, "a second claim must be rejected");
    assert.equal((await db.doc(`usernames/second${seq}`).get()).exists, false);
  });

  test("the Terms must be accepted, and the accepted version is stored with the claim", async () => {
    const u = id("u");
    const token = await createTestUser(u, { profile: { username: "" } });
    const refused = await call("claimUsername", { username: `terms${seq}` }, { token });
    assert.equal(refused.error?.status, "INVALID_ARGUMENT");
    assert.equal((await db.doc(`usernames/terms${seq}`).get()).exists, false);

    assert.ok((await call("claimUsername", { username: `terms${seq}`, acceptTerms: true }, { token })).data);
    const current = String((await db.doc("legal/terms").get()).data()?.version ?? "0");
    const account = (await db.doc(`users/${u}/private/account`).get()).data();
    assert.equal(account.termsVersion, current);
    assert.ok(account.termsAcceptedAt);
  });
});

// ---------------------------------------------------------------------------------------
describe("createPost", () => {
  test("when the safety classifier is unavailable the post is held for review (fail closed)", async () => {
    // The emulator has no Vertex AI access, so moderateText() fails like a provider outage.
    const u = id("p");
    const token = await createTestUser(u);
    const res = await call("createPost", { postType: "Moment", content: "Anyone preparing for the IELTS?" }, { token });
    assert.ok(res.data, JSON.stringify(res.error));
    const post = (await db.doc(`posts/${res.data.postId}`).get()).data();
    assert.equal(post.isQuarantined, true);
    assert.equal(post.authorId, u);
    assert.equal(post.upvotes, 0);
  });

  test("phone numbers and chat invite links are rejected", async () => {
    const token = await createTestUser(id("p"));
    for (const content of ["text me +998 90 123 45 67", "join t.me/+AbCdEfGh", "https://chat.whatsapp.com/xyz"]) {
      const res = await call("createPost", { postType: "Moment", content }, { token });
      assert.equal(res.error?.status, "INVALID_ARGUMENT", content);
    }
  });

  test("blocklisted words from /config/moderation are rejected", async () => {
    const token = await createTestUser(id("p"));
    const res = await call("createPost", { postType: "Moment", content: "this has ForbiddenWord inside" }, { token });
    assert.equal(res.error?.status, "INVALID_ARGUMENT");
  });

  test("blocklist catches disguised spellings", async () => {
    for (const content of [
      "what the f.u.c.k",          // spelled out
      "fuuuuck this",              // stretched letters
      "you are an a$$",            // symbol swap
      "xуй",                       // Latin x inside a Cyrillic word
      "ну хуйня какая-то",         // stem entry (хуй*) matches inflections
      "Son of a B1tch!",           // phrase entry + digit swap
    ]) {
      const token = await createTestUser(id("p")); // fresh student: createPost allows 5 per hour
      const res = await call("createPost", { postType: "Moment", content }, { token });
      assert.equal(res.error?.status, "INVALID_ARGUMENT", `should block: ${content}`);
    }
  });

  test("blocklist matches whole words, so ordinary words are not blocked", async () => {
    for (const content of [
      "Great class assignment on bass guitar",  // contains "ass" inside words
      "As I said, see you at 5",                 // "as" is not "ass"
      "Застрахуй машину перед поездкой",         // contains "хуй" mid-word, not at a word start
    ]) {
      const token = await createTestUser(id("p"));
      const res = await call("createPost", { postType: "Moment", content }, { token });
      assert.ok(res.data, `should allow: ${content} (${JSON.stringify(res.error)})`);
    }
  });

  test("cannot post as a project you do not lead", async () => {
    const leader = id("leader");
    await createTestUser(leader);
    const projectId = await makeProject(leader);
    const token = await createTestUser(id("p"));
    const res = await call("createPost", { postType: "Moment", content: "hello", asProjectId: projectId }, { token });
    assert.equal(res.error?.status, "PERMISSION_DENIED");
  });

  test("suspended students are rejected even before their token refreshes", async () => {
    const token = await createTestUser(id("p"), { profile: { isSuspended: true } });
    const res = await call("createPost", { postType: "Moment", content: "hello" }, { token });
    assert.equal(res.error?.status, "PERMISSION_DENIED");
  });
});

// ---------------------------------------------------------------------------------------
describe("roster: last Leader protection", () => {
  test("two Leaders stepping down at the same time: exactly one succeeds", async () => {
    const [a, b] = [id("l"), id("l")];
    const [ta, tb] = await Promise.all([a, b].map((u) => createTestUser(u)));
    const projectId = await makeProject(a);
    await db.doc(`projects/${projectId}/members/${b}`).set({ userId: b, projectId, role: "Leader" });

    const results = await Promise.all([ta, tb].map((token) => call("updateMember", { projectId, action: "stepDown" }, { token })));
    assert.equal(results.filter((r) => r.data).length, 1, JSON.stringify(results));
    const leaders = await db.collection(`projects/${projectId}/members`).where("role", "==", "Leader").get();
    assert.equal(leaders.size, 1);
  });
});

// ---------------------------------------------------------------------------------------
describe("admin callables", () => {
  test("students cannot call admin actions", async () => {
    const token = await createTestUser(id("s"));
    const res = await call("adminDecideSubmission", { kind: "project", id: "x", decision: "approve" }, { token });
    assert.equal(res.error?.status, "PERMISSION_DENIED");
  });

  test("approving a project publishes it, notifies its Leaders and is audit-logged", async () => {
    const adminToken = await createTestUser(id("admin"), { claims: { role: "SuperAdmin" } });
    const leader = id("leader");
    await createTestUser(leader);
    const projectId = await makeProject(leader, { approvalStatus: "Pending" });
    const res = await call("adminDecideSubmission", { kind: "project", id: projectId, decision: "approve" }, { token: adminToken });
    assert.ok(res.data, JSON.stringify(res.error));
    assert.equal((await db.doc(`projects/${projectId}`).get()).data().approvalStatus, "Approved");
    const notes = await db.collection("notifications").where("receiverId", "==", leader).where("type", "==", "ProjectApproved").get();
    assert.equal(notes.size, 1);
    const audit = await db.collection("auditLog").where("targetId", "==", projectId).get();
    assert.equal(audit.size, 1);
  });

  test("an event is only approved under a live project and before it starts", async () => {
    const adminToken = await createTestUser(id("admin"), { claims: { role: "SuperAdmin" } });
    const leader = id("leader");
    await createTestUser(leader);

    const archivedProject = await makeProject(leader, { approvalStatus: "Archived" });
    const orphan = await makeEvent(archivedProject, { approvalStatus: "Pending" });
    const res1 = await call("adminDecideSubmission", { kind: "event", id: orphan, decision: "approve" }, { token: adminToken });
    assert.equal(res1.error?.status, "FAILED_PRECONDITION");
    assert.equal((await eventDoc(orphan)).approvalStatus, "Pending");

    const liveProject = await makeProject(leader);
    const started = await makeEvent(liveProject, { approvalStatus: "Pending", startDateTime: Timestamp.fromMillis(Date.now() - HOUR) });
    const res2 = await call("adminDecideSubmission", { kind: "event", id: started, decision: "approve" }, { token: adminToken });
    assert.equal(res2.error?.status, "FAILED_PRECONDITION");

    const ok = await makeEvent(liveProject, { approvalStatus: "Pending" });
    const res3 = await call("adminDecideSubmission", { kind: "event", id: ok, decision: "approve" }, { token: adminToken });
    assert.ok(res3.data, JSON.stringify(res3.error));
    assert.equal((await eventDoc(ok)).approvalStatus, "Approved");
  });

  test("two admins deciding the same submission at once: exactly one decision lands", async () => {
    const [a1, a2] = await Promise.all([
      createTestUser(id("admin"), { claims: { role: "SuperAdmin" } }),
      createTestUser(id("admin"), { claims: { role: "SuperAdmin" } }),
    ]);
    const leader = id("leader");
    await createTestUser(leader);
    const projectId = await makeProject(leader, { approvalStatus: "Pending" });
    const results = await Promise.all([
      call("adminDecideSubmission", { kind: "project", id: projectId, decision: "approve" }, { token: a1 }),
      call("adminDecideSubmission", { kind: "project", id: projectId, decision: "reject", note: "Not a fit" }, { token: a2 }),
    ]);
    assert.equal(results.filter((r) => r.data).length, 1, JSON.stringify(results));
    const audit = await db.collection("auditLog").where("targetId", "==", projectId).get();
    assert.equal(audit.size, 1);
  });

  test("rejecting needs a reason; resubmitting a rejected project clears it and returns to the queue", async () => {
    const adminToken = await createTestUser(id("admin"), { claims: { role: "SuperAdmin" } });
    const leader = id("leader");
    const leaderToken = await createTestUser(leader);
    const projectId = await makeProject(leader, { approvalStatus: "Pending", name: "Chess Club", category: "Games" });

    const noReason = await call("adminDecideSubmission", { kind: "project", id: projectId, decision: "reject" }, { token: adminToken });
    assert.equal(noReason.error?.status, "INVALID_ARGUMENT");

    const rejected = await call("adminDecideSubmission", { kind: "project", id: projectId, decision: "reject", note: "Add a description" }, { token: adminToken });
    assert.ok(rejected.data, JSON.stringify(rejected.error));
    assert.equal((await db.doc(`projects/${projectId}`).get()).data().rejectionReason, "Add a description");
    const notes = await db.collection("notifications").where("receiverId", "==", leader).where("type", "==", "ProjectRejected").get();
    assert.equal(notes.size, 1);

    const resubmit = await withCleanClassifier(() => call("editProject", {
      projectId, name: "Chess Club", category: "Games", description: "Weekly games and a spring tournament.", socialLinks: [],
    }, { token: leaderToken }));
    assert.equal(resubmit.data?.result, "resubmitted", JSON.stringify(resubmit.error));
    const after = (await db.doc(`projects/${projectId}`).get()).data();
    assert.equal(after.approvalStatus, "Pending");
    assert.equal(after.rejectionReason, undefined);
  });

  test("an edit can't be approved once its event was cancelled", async () => {
    const admin = await createTestUser(id("admin"), { claims: { role: "SuperAdmin" } });
    const leader = id("leader");
    await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader), { status: "Cancelled" });
    await db.doc(`events/${eventId}/private/pendingEdit`).set({ type: "eventEdit", eventId, fields: { title: "New title" } });
    const res = await call("adminDecideSubmission", { kind: "eventEdit", id: eventId, decision: "approve" }, { token: admin });
    assert.equal(res.error?.status, "FAILED_PRECONDITION");
    const reject = await call("adminDecideSubmission", { kind: "eventEdit", id: eventId, decision: "reject", note: "Event was cancelled" }, { token: admin });
    assert.ok(reject.data, JSON.stringify(reject.error));
  });

  test("suspendUser: claim set, registration cancelled with waitlist promoted, sole-led project kept and listed", async () => {
    const adminToken = await createTestUser(id("admin"), { claims: { role: "SuperAdmin" } });
    const bad = id("bad");
    const badToken = await createTestUser(bad);
    const waiting = id("s");
    const waitingToken = await createTestUser(waiting);

    const otherLeader = id("leader");
    await createTestUser(otherLeader);
    const eventId = await makeEvent(await makeProject(otherLeader), { capacity: 1 });
    await call("joinEvent", { eventId }, { token: badToken });
    await call("joinEvent", { eventId }, { token: waitingToken });
    const ledProject = await makeProject(bad);

    const res = await call("suspendUser", { uid: bad, reason: "Harassment" }, { token: adminToken });
    assert.ok(res.data, JSON.stringify(res.error));
    assert.equal((await auth.getUser(bad)).customClaims?.suspended, true);
    assert.equal((await db.doc(`users/${bad}`).get()).data().isSuspended, true);
    assert.equal(await attendee(eventId, bad), undefined);
    assert.equal((await attendee(eventId, waiting)).status, "Registered");
    // Archiving would cancel the project's events for everyone else: it keeps running instead.
    assert.equal((await db.doc(`projects/${ledProject}`).get()).data().approvalStatus, "Approved");
    assert.deepEqual(res.data.soleLedProjects.map((p) => p.id), [ledProject]);

    // The suspended student's next write is refused.
    const blocked = await call("createPost", { postType: "Moment", content: "hi" }, { token: badToken });
    assert.equal(blocked.error?.status, "PERMISSION_DENIED");
  });
});

// ---------------------------------------------------------------------------------------
describe("joining a project needs a Leader's approval", () => {
  const member = async (projectId, uid) => (await db.doc(`projects/${projectId}/members/${uid}`).get()).data();
  const notificationsFor = async (uid) => (await db.collection("notifications").where("receiverId", "==", uid).get()).docs.map((d) => d.data());

  test("a request is pending (not a member) and the Leaders are notified; accepting makes a Member", async () => {
    const leader = id("leader");
    const leaderToken = await createTestUser(leader);
    const student = id("s");
    const token = await createTestUser(student);
    const projectId = await makeProject(leader);

    const res = await call("joinProject", { projectId }, { token });
    assert.equal(res.data?.status, "Pending", JSON.stringify(res.error));
    assert.equal(await member(projectId, student), undefined);
    const request = (await db.doc(`projects/${projectId}/applicants/${student}`).get()).data();
    assert.equal(request.type, "Join");
    assert.equal(request.status, "Pending");
    await eventually(async () => (await notificationsFor(leader)).some((n) => n.type === "JoinRequest"));

    // A second request while one is open is refused.
    assert.equal((await call("joinProject", { projectId }, { token })).error?.status, "ALREADY_EXISTS");

    const decided = await call("decideRoleApplication", { projectId, applicantId: student, decision: "Accepted" }, { token: leaderToken });
    assert.ok(decided.data, JSON.stringify(decided.error));
    const m = await member(projectId, student);
    assert.equal(m.role, "Member");
    assert.equal(m.roleTitle, undefined);
    assert.ok((await notificationsFor(student)).some((n) => n.type === "ApplicationAccepted"));
  });

  test("after a decline the student is not a member and can ask again only after 7 days", async () => {
    const leader = id("leader");
    const leaderToken = await createTestUser(leader);
    const student = id("s");
    const token = await createTestUser(student);
    const projectId = await makeProject(leader);

    assert.ok((await call("joinProject", { projectId }, { token })).data);
    assert.ok((await call("decideRoleApplication", { projectId, applicantId: student, decision: "Declined" }, { token: leaderToken })).data);
    assert.equal(await member(projectId, student), undefined);
    assert.equal((await call("joinProject", { projectId }, { token })).error?.status, "RESOURCE_EXHAUSTED");

    await db.doc(`projects/${projectId}/applicants/${student}`).update({ decidedAt: Timestamp.fromMillis(Date.now() - 8 * 24 * HOUR) });
    assert.equal((await call("joinProject", { projectId }, { token })).data?.status, "Pending");
  });

  test("only a Leader can decide a join request", async () => {
    const leader = id("leader");
    await createTestUser(leader);
    const student = id("s");
    const token = await createTestUser(student);
    const other = id("s");
    const otherToken = await createTestUser(other);
    const projectId = await makeProject(leader);

    assert.ok((await call("joinProject", { projectId }, { token })).data);
    const res = await call("decideRoleApplication", { projectId, applicantId: student, decision: "Accepted" }, { token: otherToken });
    assert.equal(res.error?.status, "PERMISSION_DENIED");
    assert.equal(await member(projectId, student), undefined);
  });
});

// ---------------------------------------------------------------------------------------
describe("rate limiting (Security: Platform-Wide Rate Limiting)", () => {
  test("event registrations: 3 per minute, counted in Firestore, with a retry hint", async () => {
    const leader = id("leader");
    await createTestUser(leader);
    const projectId = await makeProject(leader);
    const events = await Promise.all([1, 2, 3, 4].map(() => makeEvent(projectId, { capacity: null })));
    const s = id("s");
    const token = await createTestUser(s);

    for (const eventId of events.slice(0, 3)) {
      const res = await call("joinEvent", { eventId }, { token });
      assert.ok(res.data, JSON.stringify(res.error));
    }
    const blocked = await call("joinEvent", { eventId: events[3] }, { token });
    assert.equal(blocked.error?.status, "RESOURCE_EXHAUSTED");
    assert.match(blocked.error.message, /too fast\. Try again in \d+ seconds/);
    // The app shows it in the student's language from the key and values.
    assert.equal(blocked.error.details?.messageKey, "tooFastSeconds");
    assert.ok(blocked.error.details?.messageParams?.n > 0);
    assert.equal((await eventDoc(events[3])).registeredCount, 0, "the blocked call wrote nothing");

    const limits = (await db.doc(`users/${s}/private/rateLimits`).get()).data();
    assert.equal(limits.eventRegistration.count, 3);
  });

  test("a window that has passed resets on the next request", async () => {
    const leader = id("leader");
    await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader));
    const s = id("s");
    const token = await createTestUser(s);
    await db.doc(`users/${s}/private/rateLimits`).set({
      eventRegistration: { count: 3, windowStart: Timestamp.fromMillis(Date.now() - 2 * 60e3) },
    });
    const res = await call("joinEvent", { eventId }, { token });
    assert.ok(res.data, JSON.stringify(res.error));
    assert.equal((await db.doc(`users/${s}/private/rateLimits`).get()).data().eventRegistration.count, 1);
  });

  test("follow / unfollow: 30 per hour", async () => {
    const s = id("s");
    const token = await createTestUser(s);
    const target = id("t");
    await createTestUser(target);
    await db.doc(`users/${s}/private/rateLimits`).set({
      follow: { count: 30, windowStart: Timestamp.fromMillis(Date.now() - 60e3) },
    });
    const res = await call("toggleFollow", { targetUserId: target }, { token });
    assert.equal(res.error?.status, "RESOURCE_EXHAUSTED");
    assert.match(res.error.message, /Try again in \d+ minutes/);
    assert.equal((await db.doc(`users/${s}/following/${target}`).get()).exists, false);
  });
});

// ---------------------------------------------------------------------------------------
describe("Collab review (Flow: Collab Applicants - Review & Expiry)", () => {
  async function collabWithApplicants(n) {
    const author = id("a");
    const authorToken = await createTestUser(author, { profile: { fullName: "Ada Author" } });
    const postId = id("collab");
    await db.doc(`posts/${postId}`).set({
      authorId: author, authorType: "User", postType: "Collab", title: "Need a designer", content: "c",
      collabStatus: "Open", expiresAt: Timestamp.fromMillis(Date.now() + 24 * HOUR), applicantCount: 0,
      isDeleted: false, isQuarantined: false,
    });
    const applicants = [];
    for (let i = 0; i < n; i++) {
      const a = id("ap");
      await createTestUser(a);
      await db.doc(`posts/${postId}/applicants/${a}`).set({ userId: a, pitch: "me", status: "Pending", createdAt: Timestamp.now() });
      applicants.push(a);
    }
    return { authorToken, author, postId, applicants };
  }
  const notificationsFor = async (uid, type) =>
    (await db.collection("notifications").where("receiverId", "==", uid).where("type", "==", type).get()).docs.map((d) => d.data());

  test("accepting one applicant keeps the Collab open and the others decidable", async () => {
    const { authorToken, author, postId, applicants: [a, b] } = await collabWithApplicants(2);
    assert.ok((await call("decideCollabApplicant", { postId, applicantId: a, decision: "Accepted" }, { token: authorToken })).data);
    assert.equal((await db.doc(`posts/${postId}`).get()).data().collabStatus, "Open");
    assert.ok((await call("decideCollabApplicant", { postId, applicantId: b, decision: "Declined" }, { token: authorToken })).data);

    const [accepted] = await notificationsFor(a, "CollabAccepted");
    assert.equal(accepted.linkUrl, `/profile/${author}`, "links to the author's profile for contact");
    const [declined] = await notificationsFor(b, "CollabDeclined");
    assert.equal(declined.message, "The author has moved forward with other applicants.");
  });

  test("a decision cannot be changed, and only the author decides", async () => {
    const { authorToken, postId, applicants: [a] } = await collabWithApplicants(1);
    const stranger = await createTestUser(id("s"));
    assert.equal((await call("decideCollabApplicant", { postId, applicantId: a, decision: "Accepted" }, { token: stranger })).error?.status, "PERMISSION_DENIED");
    assert.ok((await call("decideCollabApplicant", { postId, applicantId: a, decision: "Declined" }, { token: authorToken })).data);
    assert.equal((await call("decideCollabApplicant", { postId, applicantId: a, decision: "Accepted" }, { token: authorToken })).error?.status, "FAILED_PRECONDITION");
    assert.equal((await db.doc(`posts/${postId}/applicants/${a}`).get()).data().status, "Declined");
  });
});

describe("event changes (Flow: Edit Event & Re-approval)", () => {
  test("a new time on an approved event stays live and notifies attendees", async () => {
    const leader = id("leader");
    await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader), { capacity: 1 });
    const [r, w] = [id("s"), id("s")];
    const [rt, wt] = await Promise.all([createTestUser(r), createTestUser(w)]);
    await call("joinEvent", { eventId }, { token: rt });
    await call("joinEvent", { eventId }, { token: wt });

    await db.doc(`events/${eventId}`).update({ startDateTime: Timestamp.fromMillis(Date.now() + 5 * HOUR), endDateTime: Timestamp.fromMillis(Date.now() + 6 * HOUR) });

    const updates = async (uid) => (await db.collection("notifications").where("receiverId", "==", uid).where("type", "==", "EventUpdate").get()).size;
    await eventually(async () => (await updates(r)) === 1 && (await updates(w)) === 1, { timeoutMs: 30000 });
    assert.equal((await eventDoc(eventId)).approvalStatus, "Approved", "the event never drops back to Pending");
  });
});

describe("comment cascade (Comment Data Schema)", () => {
  test("soft-deleting a post soft-deletes its comments", async () => {
    const postId = id("post");
    await db.doc(`posts/${postId}`).set({ authorId: "x", postType: "SUgram", content: "c", isDeleted: false, isQuarantined: false });
    await db.doc(`posts/${postId}/comments/c1`).set({ authorId: "y", content: "1", isDeleted: false, isQuarantined: false });
    await db.doc(`posts/${postId}/comments/c2`).set({ authorId: "z", content: "2", isDeleted: false, isQuarantined: false });
    await db.doc(`posts/${postId}`).update({ isDeleted: true });
    await eventually(async () => {
      const comments = await db.collection(`posts/${postId}/comments`).get();
      return comments.docs.every((c) => c.data().isDeleted === true);
    }, { timeoutMs: 30000 });
  });
});

// ---------------------------------------------------------------------------------------
describe("account deletion (Flow: Account Deletion & Data Retention)", () => {
  test("requires the exact username, and the only Leader of a live project is blocked", async () => {
    const u = id("del");
    const token = await createTestUser(u);
    const projectId = await makeProject(u);
    const wrong = await call("requestDeletion", { confirmUsername: "someone-else" }, { token });
    assert.equal(wrong.error?.status, "INVALID_ARGUMENT");
    const blocked = await call("requestDeletion", { confirmUsername: u }, { token });
    assert.equal(blocked.error?.status, "FAILED_PRECONDITION");
    assert.match(blocked.error.message, new RegExp(`Project ${projectId}`));
    assert.equal((await db.doc(`users/${u}`).get()).data().isPendingDeletion, undefined);
  });

  test("hides the profile, frees event seats for the waitlist, and can be restored", async () => {
    const leader = id("leader");
    await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader), { capacity: 1 });
    const [u, w] = [id("del"), id("s")];
    const [token, wToken] = await Promise.all([createTestUser(u), createTestUser(w)]);
    await call("joinEvent", { eventId }, { token });
    await call("joinEvent", { eventId }, { token: wToken });

    const res = await call("requestDeletion", { confirmUsername: u, deletePosts: true }, { token });
    assert.ok(res.data, JSON.stringify(res.error));
    assert.equal((await db.doc(`users/${u}`).get()).data().isPendingDeletion, true);
    const account = (await db.doc(`users/${u}/private/account`).get()).data();
    assert.ok(account.deletionScheduledFor.toMillis() > Date.now() + 13 * 24 * HOUR);
    assert.equal(account.deletePostsFlag, true);
    assert.equal(await attendee(eventId, u), undefined);
    assert.equal((await attendee(eventId, w)).status, "Registered", "the waitlist is promoted");
    const event = await eventDoc(eventId);
    assert.equal(event.registeredCount, 1);
    assert.equal(event.waitlistCount, 0);

    // While pending, other writes are refused but restoring works.
    assert.equal((await call("createPost", { postType: "Moment", content: "hi" }, { token })).error?.status, "PERMISSION_DENIED");
    assert.ok((await call("restoreAccount", {}, { token })).data);
    assert.equal((await db.doc(`users/${u}`).get()).data().isPendingDeletion, false);
    assert.equal((await db.doc(`users/${u}/private/account`).get()).data().deletionScheduledFor, undefined);
    assert.equal(await attendee(eventId, u), undefined, "cancelled registrations are not restored");
  });

  test("restoreAccount refuses accounts that are not scheduled for deletion", async () => {
    const token = await createTestUser(id("s"));
    assert.equal((await call("restoreAccount", {}, { token })).error?.status, "FAILED_PRECONDITION");
  });

  test("the final purge anonymizes the profile and removes the user's data", async () => {
    process.env.GCLOUD_PROJECT ||= "demo-super";
    process.env.GOOGLE_CLOUD_PROJECT ||= "demo-super";
    // The emulator runs triggers one at a time, so counter updates can take a while here.
    const SLOW = { timeoutMs: 60000 };
    const fns = (await import("../../functions/lib/index.js")).default;

    const u = id("del");
    await createTestUser(u, { profile: { bio: "hi", skills: ["Python"], gameScores: { snake: 500 } } });
    const [other, waiting] = [id("s"), id("s")];
    const [otherToken, waitingToken] = await Promise.all([createTestUser(other), createTestUser(waiting)]);
    const notYet = id("s");
    await createTestUser(notYet, { account: { deletionScheduledFor: Timestamp.fromMillis(Date.now() + HOUR) } });

    const leader = id("leader");
    await createTestUser(leader);
    const projectId = await makeProject(leader);
    const eventId = await makeEvent(projectId, { capacity: 1 });
    await db.doc(`events/${eventId}/attendees/${u}`).set({ userId: u, status: "Registered", ticketId: "t1", joinedAt: Timestamp.now() });
    await db.doc(`events/${eventId}`).update({ registeredCount: 1 });
    await call("joinEvent", { eventId }, { token: waitingToken });

    await db.doc(`usernames/${u}`).set({ uid: u });
    await db.doc(`projects/${projectId}/members/${u}`).set({ userId: u, projectId, role: "Member" });
    await db.doc(`projects/${projectId}/applicants/${u}`).set({ userId: u, projectId, status: "Pending" });
    await eventually(async () => (await db.doc(`projects/${projectId}`).get()).data().memberCount === 2, SLOW);

    await db.doc(`posts/p_${u}`).set({ authorId: u, authorType: "User", authorName: u, postType: "SUgram", content: "mine", isDeleted: false, isQuarantined: false });
    await db.doc(`posts/p_${other}`).set({ authorId: other, authorType: "User", postType: "SUgram", content: "theirs", upvotes: 0, downvotes: 0, isDeleted: false, isQuarantined: false });
    await db.doc(`posts/p_${other}/comments/c1`).set({ authorId: u, authorName: u, content: "nice", isDeleted: false, isQuarantined: false });
    await db.doc(`posts/p_${other}/votes/${u}`).set({ userId: u, value: 1 });
    await eventually(async () => (await db.doc(`posts/p_${other}`).get()).data().upvotes === 1, SLOW);

    await db.doc(`users/${u}/following/${other}`).set({ followedAt: Timestamp.now() });
    await db.doc(`users/${other}/followers/${u}`).set({ followedAt: Timestamp.now() });
    await db.doc(`users/${other}`).update({ followersCount: 1 });
    await db.doc(`notifications/n_${u}`).set({ receiverId: u, message: "hi", isRead: false });
    await db.doc(`mindspark_sessions/s_${u}`).set({ userId: u, aiPersona: "major" });
    await db.doc(`mindspark_sessions/s_${u}/messages/m1`).set({ sender: "User", text: "hello" });
    await db.doc(`mindspark_reports/r_${u}`).set({ userId: u, theVerdict: "CS" });
    await db.doc(`safetyAlerts/a_${u}`).set({ uid: u, messageText: "x", status: "Open" });
    await db.doc(`users/${u}/private/rateLimits`).set({ createPost: { count: 1, windowStart: Timestamp.now() } });
    await db.doc(`users/${u}/private/account`).update({ deletionScheduledFor: Timestamp.fromMillis(Date.now() - 1000), deletePostsFlag: false });
    await db.doc(`users/${u}`).update({ isPendingDeletion: true });
    void otherToken;

    await fns.purgeDeletedAccounts.run({}, {});

    const profile = (await db.doc(`users/${u}`).get()).data();
    assert.equal(profile.fullName, "Deleted user");
    assert.equal(profile.username, "");
    assert.equal(profile.bio, "");
    assert.deepEqual(profile.skills, []);
    assert.deepEqual(profile.gameScores, {});
    assert.equal(profile.isDeleted, true);
    assert.equal(profile.isPendingDeletion, false);
    await assert.rejects(auth.getUser(u), "the Auth user is deleted");
    assert.equal((await db.doc(`usernames/${u}`).get()).exists, false, "the username is released");
    assert.equal((await db.collection(`users/${u}/private`).get()).size, 0);

    assert.equal(await attendee(eventId, u), undefined);
    assert.equal((await attendee(eventId, waiting)).status, "Registered", "the freed seat goes to the waitlist");
    assert.equal((await db.doc(`projects/${projectId}/members/${u}`).get()).exists, false);
    assert.equal((await db.doc(`projects/${projectId}/applicants/${u}`).get()).exists, false);
    await eventually(async () => (await db.doc(`projects/${projectId}`).get()).data().memberCount === 1, SLOW);
    assert.equal((await db.doc(`posts/p_${other}/votes/${u}`).get()).exists, false);
    await eventually(async () => (await db.doc(`posts/p_${other}`).get()).data().upvotes === 0, SLOW);

    assert.equal((await db.doc(`users/${other}/followers/${u}`).get()).exists, false);
    assert.equal((await db.doc(`users/${other}`).get()).data().followersCount, 0);
    for (const path of [`notifications/n_${u}`, `mindspark_sessions/s_${u}`, `mindspark_sessions/s_${u}/messages/m1`,
      `mindspark_reports/r_${u}`, `safetyAlerts/a_${u}`]) {
      assert.equal((await db.doc(path).get()).exists, false, `${path} is deleted`);
    }

    // Posts and comments stay (the box was not ticked) but show "Deleted user".
    const post = (await db.doc(`posts/p_${u}`).get()).data();
    assert.equal(post.authorName, "Deleted user");
    assert.equal(post.isDeleted, false);
    assert.equal((await db.doc(`posts/p_${other}/comments/c1`).get()).data().authorName, "Deleted user");

    // An account whose grace period has not ended is untouched.
    assert.equal((await db.doc(`users/${notYet}`).get()).data().isDeleted, false);
    assert.ok((await db.doc(`users/${notYet}/private/account`).get()).exists);
  });

  test("with 'also delete my posts' ticked, posts and comments are soft-deleted", async () => {
    const fns = (await import("../../functions/lib/index.js")).default;
    const u = id("del");
    await createTestUser(u);
    await db.doc(`posts/q_${u}`).set({ authorId: u, authorType: "User", postType: "SUgram", content: "mine", isDeleted: false, isQuarantined: false });
    await db.doc(`posts/q_${u}/comments/c1`).set({ authorId: u, content: "me", isDeleted: false, isQuarantined: false });
    await db.doc(`users/${u}/private/account`).update({ deletionScheduledFor: Timestamp.fromMillis(Date.now() - 1000), deletePostsFlag: true });

    await fns.purgeDeletedAccounts.run({}, {});

    assert.equal((await db.doc(`posts/q_${u}`).get()).data().isDeleted, true);
    assert.equal((await db.doc(`posts/q_${u}/comments/c1`).get()).data().isDeleted, true);
  });
});

// ---------------------------------------------------------------------------------------
// Scheduled functions are invoked directly (the emulator run has no Pub/Sub); their Firestore
// writes still fire the emulated triggers.
async function scheduled() {
  process.env.GCLOUD_PROJECT ||= "demo-super";
  process.env.GOOGLE_CLOUD_PROJECT ||= "demo-super";
  return (await import("../../functions/lib/index.js")).default;
}
const notificationsOf = async (uid, type) =>
  (await db.collection("notifications").where("receiverId", "==", uid).where("type", "==", type).get()).docs.map((d) => d.data());

describe("event lifecycle (Technical Note: Event Lifecycle)", () => {
  test("Upcoming -> Active once started, -> Completed once ended; Cancelled is never touched", async () => {
    const fns = await scheduled();
    const leader = id("leader");
    await createTestUser(leader);
    const projectId = await makeProject(leader);
    const at = (h) => Timestamp.fromMillis(Date.now() + h * HOUR);
    const started = await makeEvent(projectId, { startDateTime: at(-1), endDateTime: at(1) });
    const ended = await makeEvent(projectId, { startDateTime: at(-3), endDateTime: at(-1) });
    const activeEnded = await makeEvent(projectId, { status: "Active", startDateTime: at(-3), endDateTime: at(-1) });
    const cancelled = await makeEvent(projectId, { status: "Cancelled", startDateTime: at(-3), endDateTime: at(-1) });
    const future = await makeEvent(projectId, { startDateTime: at(2), endDateTime: at(3) });

    await fns.updateEventStatuses.run({}, {});

    assert.equal((await eventDoc(started)).status, "Active");
    assert.equal((await eventDoc(ended)).status, "Completed");
    assert.equal((await eventDoc(activeEnded)).status, "Completed");
    assert.equal((await eventDoc(cancelled)).status, "Cancelled");
    assert.equal((await eventDoc(future)).status, "Upcoming");
  });
});

describe("event reports (after the event, by the host's Leaders)", () => {
  const at = (h) => Timestamp.fromMillis(Date.now() + h * HOUR);
  const photo = (n) => ({ url: `https://firebasestorage.googleapis.com/v0/b/demo-super.appspot.com/o/uploads%2Fx%2F${n}.jpg?alt=media`, aspectRatio: "4:5" });

  test("an ended event's report becomes due and its Leaders are reminded", async () => {
    const fns = await scheduled();
    const leader = id("leader");
    await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader), { startDateTime: at(-3), endDateTime: at(-1) });
    await fns.updateEventStatuses.run({}, {});
    assert.equal((await db.doc(`events/${eventId}`).get()).data().reportStatus, "Due");
    assert.ok((await notificationsOf(leader, "EventReportDue")).some((n) => n.linkUrl === `/events/${eventId}/report`));
  });

  test("a Leader saves it after the event: shown on the event, photos posted to Community, editable later", async () => {
    const leader = id("leader");
    const token = await createTestUser(leader);
    const projectId = await makeProject(leader);
    const eventId = await makeEvent(projectId, { status: "Completed", reportStatus: "Due", startDateTime: at(-3), endDateTime: at(-1) });

    const res = await withCleanClassifier(() => call("saveEventReport", { eventId, text: "Great turnout!", media: [photo(1), photo(2)] }, { token }));
    assert.ok(res.data?.postId, JSON.stringify(res.error));
    const event = (await db.doc(`events/${eventId}`).get()).data();
    assert.equal(event.reportStatus, "Done");
    assert.equal(event.report.text, "Great turnout!");
    assert.equal(event.report.media.length, 2);
    const post = (await db.doc(`posts/${res.data.postId}`).get()).data();
    assert.equal(post.postType, "Moment");
    assert.equal(post.authorType, "Project");
    assert.equal(post.linkedEventId, eventId);
    assert.equal(post.media.length, 2);

    // Editing keeps the same post; removing every photo removes the post, not the report.
    const edited = await withCleanClassifier(() => call("saveEventReport", { eventId, text: "Even better than planned.", media: [photo(3)] }, { token }));
    assert.equal(edited.data?.postId, res.data.postId);
    assert.equal((await db.doc(`posts/${res.data.postId}`).get()).data().media.length, 1);
    const noPhotos = await withCleanClassifier(() => call("saveEventReport", { eventId, text: "Text only now.", media: [] }, { token }));
    assert.equal(noPhotos.data?.postId, null);
    assert.equal((await db.doc(`posts/${res.data.postId}`).get()).data().isDeleted, true);
    assert.equal((await db.doc(`events/${eventId}`).get()).data().report.text, "Text only now.");
  });

  test("only the host's Leaders, and only after the event has ended", async () => {
    const leader = id("leader");
    const leaderToken = await createTestUser(leader);
    const other = id("s");
    const otherToken = await createTestUser(other);
    const projectId = await makeProject(leader);
    const ended = await makeEvent(projectId, { status: "Completed", startDateTime: at(-3), endDateTime: at(-1) });
    const upcoming = await makeEvent(projectId, { startDateTime: at(2), endDateTime: at(3) });

    assert.equal((await call("saveEventReport", { eventId: ended, text: "Hi" }, { token: otherToken })).error?.status, "PERMISSION_DENIED");
    assert.equal((await call("saveEventReport", { eventId: upcoming, text: "Hi" }, { token: leaderToken })).error?.status, "FAILED_PRECONDITION");
  });
});

describe("event reminders (Flow: Event Reminders)", () => {
  test("24h reminder: registered attendees only, respects prefs, never sent twice", async () => {
    const fns = await scheduled();
    const leader = id("leader");
    await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader), {
      capacity: 2, startDateTime: Timestamp.fromMillis(Date.now() + 20 * HOUR), endDateTime: Timestamp.fromMillis(Date.now() + 22 * HOUR),
    });
    const [r, off, w] = [id("s"), id("s"), id("s")];
    const tokens = await Promise.all([
      createTestUser(r),
      createTestUser(off, { account: { notificationPrefs: { eventReminders: false } } }),
      createTestUser(w),
    ]);
    for (const token of tokens) await call("joinEvent", { eventId }, { token }); // r, off registered; w waitlisted

    await fns.sendEventReminders.run({}, {});
    await fns.sendEventReminders.run({}, {});

    const [reminder, ...extra] = await notificationsOf(r, "EventReminder");
    assert.equal(extra.length, 0, "a second run does not send it again");
    assert.equal(reminder.linkUrl, `/events/${eventId}`);
    assert.ok(reminder.expireAt.toMillis() > Date.now() + 89 * 24 * HOUR, "standard 90-day TTL");
    assert.equal((await notificationsOf(off, "EventReminder")).length, 0, "reminders turned off");
    assert.equal((await notificationsOf(w, "EventReminder")).length, 0, "waitlisted students have no ticket yet");
    const event = await eventDoc(eventId);
    assert.ok(event.reminder24hSentAt);
    assert.equal(event.reminder1hSentAt ?? null, null);
  });

  test("an event inside the last hour gets only the 1h reminder", async () => {
    const fns = await scheduled();
    const leader = id("leader");
    await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader), { startDateTime: Timestamp.fromMillis(Date.now() + 30 * 60e3) });
    const r = id("s");
    await call("joinEvent", { eventId }, { token: await createTestUser(r) });

    await fns.sendEventReminders.run({}, {});

    const reminders = await notificationsOf(r, "EventReminder");
    assert.equal(reminders.length, 1);
    assert.match(reminders[0].message, /within the hour/);
    const event = await eventDoc(eventId);
    assert.ok(event.reminder1hSentAt && event.reminder24hSentAt);
  });
});

describe("reportContent (Report & Flag Schema)", () => {
  test("one report per student per target; flagCount counts reporters; admins dismiss", async () => {
    const author = id("a");
    await createTestUser(author);
    const postId = id("post");
    await db.doc(`posts/${postId}`).set({ authorId: author, postType: "SUgram", content: "c", flagCount: 0, isDeleted: false, isQuarantined: false });
    const [r1, r2] = [id("s"), id("s")];
    const [t1, t2] = await Promise.all([createTestUser(r1), createTestUser(r2)]);
    const adminToken = await createTestUser(id("admin"), { claims: { role: "SuperAdmin" } });

    assert.ok((await call("reportContent", { targetType: "Post", postId, reason: "spam" }, { token: t1 })).data);
    assert.equal((await call("reportContent", { targetType: "Post", postId, reason: "again" }, { token: t1 })).error?.status, "ALREADY_EXISTS");
    assert.ok((await call("reportContent", { targetType: "Post", postId, reason: "spam" }, { token: t2 })).data);
    const report = (await db.doc(`reports/Post_${postId}_${r1}`).get()).data();
    assert.equal(report.status, "Open");
    assert.equal(report.reporterId, r1);
    await eventually(async () => (await db.doc(`posts/${postId}`).get()).data().flagCount === 2, { timeoutMs: 30000 });

    assert.ok((await call("adminModerateContent", { postId, action: "dismissReports" }, { token: adminToken })).data);
    assert.equal((await db.doc(`posts/${postId}`).get()).data().flagCount, 0);
    assert.equal((await db.doc(`reports/Post_${postId}_${r2}`).get()).data().status, "Dismissed");
  });

  test("comments can be reported; your own content cannot", async () => {
    const author = id("a");
    const authorToken = await createTestUser(author);
    const postId = id("post");
    await db.doc(`posts/${postId}`).set({ authorId: author, postType: "SUgram", content: "c", isDeleted: false, isQuarantined: false });
    await db.doc(`posts/${postId}/comments/c1`).set({ authorId: "other", content: "x", flagCount: 0, isDeleted: false, isQuarantined: false });
    assert.equal((await call("reportContent", { targetType: "Post", postId, reason: "x" }, { token: authorToken })).error?.status, "FAILED_PRECONDITION");
    assert.ok((await call("reportContent", { targetType: "Comment", postId, commentId: "c1", reason: "x" }, { token: authorToken })).data);
    await eventually(async () => (await db.doc(`posts/${postId}/comments/c1`).get()).data().flagCount === 1, { timeoutMs: 30000 });
  });
});

describe("@mentions (Flow: @Mentions Resolution & Notifications)", () => {
  test("more than 5 mentions in a post is refused", async () => {
    const token = await createTestUser(id("s"));
    const content = "@aaa @bbb @ccc @ddd @eee @fff hello";
    assert.equal((await call("createPost", { postType: "Moment", content }, { token })).error?.status, "INVALID_ARGUMENT");
  });

  test("held content mentions nobody until approved; then only active users with mentions on", async () => {
    const [author, fan, quiet, gone] = [id("m"), id("m"), id("m"), id("m")];
    const authorToken = await createTestUser(author);
    await createTestUser(fan);
    await createTestUser(quiet, { account: { notificationPrefs: { mentions: false } } });
    await createTestUser(gone, { profile: { isSuspended: true } });
    for (const u of [author, fan, quiet, gone]) await db.doc(`usernames/${u}`).set({ uid: u });
    const adminToken = await createTestUser(id("admin"), { claims: { role: "SuperAdmin" } });

    // The emulator has no classifier, so the post is held for review (fail closed).
    const content = `Thanks @${fan}, @${quiet}. and @${gone} and @nobody_here and me @${author}`;
    const res = await call("createPost", { postType: "Moment", content }, { token: authorToken });
    assert.equal(res.data?.quarantined, true, JSON.stringify(res));
    assert.equal((await notificationsOf(fan, "Mention")).length, 0, "nothing is sent for held content");

    const approved = await call("adminModerateContent", { postId: res.data.postId, action: "approveQuarantine" }, { token: adminToken });
    assert.ok(approved.data, JSON.stringify(approved.error));
    const [mention] = await notificationsOf(fan, "Mention");
    assert.equal(mention.message, `@${author} mentioned you in a post`);
    assert.equal(mention.messageKey, "mentionPost");
    assert.deepEqual(mention.messageParams, { username: author });
    assert.equal(mention.linkUrl, `/community?post=${res.data.postId}`);
    assert.equal((await notificationsOf(quiet, "Mention")).length, 0, "mentions turned off (trailing dot trimmed)");
    assert.equal((await notificationsOf(gone, "Mention")).length, 0, "suspended users are skipped");
    assert.equal((await notificationsOf(author, "Mention")).length, 0, "no self-mention");
  });
});

describe("attendance insights", () => {
  // A project with two events: one ten days ago (2 came), one that started two hours ago.
  async function scenario() {
    const leader = id("lead"); const outsider = id("out"); const admin = id("admin");
    const people = [id("a"), id("a"), id("a"), id("a"), id("a"), id("w")];
    const leaderToken = await createTestUser(leader);
    const outsiderToken = await createTestUser(outsider);
    const adminToken = await createTestUser(admin, { claims: { role: "SuperAdmin" } });
    for (const [i, u] of people.entries()) {
      await createTestUser(u, { profile: { fullName: `Person ${i}`, intendedMajor: i < 3 ? "Computer Science" : "Medicine", skills: i < 3 ? ["Python"] : ["Biology"] } });
    }
    const [a1, a2, a3, a4, a5, w1] = people;
    const projectId = await makeProject(leader);
    const t = (ms) => Timestamp.fromMillis(ms);
    const now = Date.now();
    const past = await makeEvent(projectId, { startDateTime: t(now - 10 * 24 * HOUR), endDateTime: t(now - 10 * 24 * HOUR + 2 * HOUR), registeredCount: 2, checkedInCount: 2, status: "Completed" });
    for (const u of [a1, a2]) await db.doc(`events/${past}/attendees/${u}`).set({ userId: u, status: "CheckedIn", joinedAt: t(now - 12 * 24 * HOUR), checkedInAt: t(now - 10 * 24 * HOUR) });
    const recent = await makeEvent(projectId, { startDateTime: t(now - 2 * HOUR), endDateTime: t(now + HOUR), capacity: 5, registeredCount: 5, checkedInCount: 4, waitlistCount: 1, cancelledCount: 1, status: "Active" });
    for (const [i, u] of [a1, a2, a3, a4].entries()) {
      await db.doc(`events/${recent}/attendees/${u}`).set({ userId: u, status: "CheckedIn", joinedAt: t(now - (3 - i) * 24 * HOUR), checkedInAt: t(now - 2 * HOUR + i * 60e3) });
    }
    await db.doc(`events/${recent}/attendees/${a5}`).set({ userId: a5, status: "Registered", joinedAt: t(now - 24 * HOUR), promotedFromWaitlist: true });
    await db.doc(`events/${recent}/attendees/${w1}`).set({ userId: w1, status: "Waitlisted", joinedAt: t(now - 20 * HOUR) });
    return { leaderToken, outsiderToken, adminToken, projectId, past, recent, a5 };
  }

  test("event insights: Leaders and SuperAdmins only; totals, returning attendees, small groups hidden", async () => {
    const s = await scenario();
    const denied = await call("getEventInsights", { eventId: s.recent }, { token: s.outsiderToken });
    assert.equal(denied.error?.status, "PERMISSION_DENIED");

    const res = await call("getEventInsights", { eventId: s.recent }, { token: s.leaderToken });
    assert.ok(res.data, JSON.stringify(res.error));
    const d = res.data;
    assert.deepEqual([d.registered, d.checkedIn, d.waitlisted, d.cancelled, d.promoted], [5, 4, 1, 1, 1]);
    assert.equal(d.audienceBasis, "checkedIn");
    assert.equal(d.returning, 2, "two came to the earlier event too");
    assert.deepEqual(d.majors, [{ label: "Computer Science", count: 3 }], "Medicine (1 person) is not shown");
    assert.deepEqual(d.skills, [{ label: "Python", count: 3 }]);
    assert.equal(d.filledAtMs, d.joins[4], "full at the fifth registration");
    // The attendee list is only the people who were checked in, in arrival order.
    assert.deepEqual(d.checkedInList.map((r) => r.name), ["Person 0", "Person 1", "Person 2", "Person 3"]);
    assert.ok(!JSON.stringify(d).includes(s.a5), "no ids of people who didn't come");

    const asAdmin = await call("getEventInsights", { eventId: s.recent }, { token: s.adminToken });
    assert.equal(asAdmin.data?.checkedIn, 4, JSON.stringify(asAdmin.error));
  });

  test("project insights: reach, repeat attendees and average turnout", async () => {
    const s = await scenario();
    assert.equal((await call("getProjectInsights", { projectId: s.projectId }, { token: s.outsiderToken })).error?.status, "PERMISSION_DENIED");
    const res = await call("getProjectInsights", { projectId: s.projectId }, { token: s.leaderToken });
    assert.ok(res.data, JSON.stringify(res.error));
    assert.equal(res.data.eventsHeld, 2);
    assert.equal(res.data.uniqueAttendees, 4);
    assert.equal(res.data.repeatAttendees, 2);
    assert.equal(res.data.totalCheckIns, 6);
    assert.ok(Math.abs(res.data.averageTurnout - 0.9) < 1e-9, String(res.data.averageTurnout));
  });

  test("admin overview: SuperAdmins only; counts held events from their counters", async () => {
    const s = await scenario();
    assert.equal((await call("adminInsightsOverview", { days: 30 }, { token: s.leaderToken })).error?.status, "PERMISSION_DENIED");
    const res = await call("adminInsightsOverview", { days: 30 }, { token: s.adminToken });
    assert.ok(res.data, JSON.stringify(res.error));
    const row = res.data.events.find((e) => e.id === s.recent);
    assert.deepEqual([row?.registered, row?.checkedIn], [5, 4]);
    assert.ok(res.data.topProjects.some((p) => p.projectId === s.projectId));
  });

  test("a cancelled registration is counted", async () => {
    const leader = id("lead");
    await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader));
    const u = id("s");
    const token = await createTestUser(u);
    assert.ok((await call("joinEvent", { eventId }, { token })).data);
    assert.ok((await call("leaveEvent", { eventId }, { token })).data);
    assert.equal((await eventDoc(eventId)).cancelledCount, 1);
  });
});

describe("event ratings", () => {
  // An event that ended an hour ago, with `came` people checked in and one who registered but didn't come.
  async function endedEvent(came, { endedAgoMs = HOUR } = {}) {
    const leader = id("lead");
    const leaderToken = await createTestUser(leader);
    const projectId = await makeProject(leader);
    const now = Date.now();
    const eventId = await makeEvent(projectId, {
      startDateTime: Timestamp.fromMillis(now - endedAgoMs - 2 * HOUR), endDateTime: Timestamp.fromMillis(now - endedAgoMs), status: "Completed",
    });
    const tokens = [];
    for (let i = 0; i < came; i++) {
      const u = id("r");
      tokens.push({ uid: u, token: await createTestUser(u) });
      await db.doc(`events/${eventId}/attendees/${u}`).set({ userId: u, status: "CheckedIn", checkedInAt: Timestamp.now() });
    }
    const noShow = id("r");
    const noShowToken = await createTestUser(noShow);
    await db.doc(`events/${eventId}/attendees/${noShow}`).set({ userId: noShow, status: "Registered" });
    return { leaderToken, eventId, tokens, noShowToken };
  }

  test("only checked-in attendees, once, after the end and within 7 days", async () => {
    const s = await endedEvent(1);
    const [{ token }] = s.tokens;
    assert.equal((await call("rateEvent", { eventId: s.eventId, score: 4 }, { token: s.noShowToken })).error?.status, "PERMISSION_DENIED");
    assert.equal((await call("rateEvent", { eventId: s.eventId, score: 6 }, { token })).error?.status, "INVALID_ARGUMENT");
    assert.ok((await call("rateEvent", { eventId: s.eventId, score: 4 }, { token })).data);
    assert.equal((await call("rateEvent", { eventId: s.eventId, score: 1 }, { token })).error?.status, "ALREADY_EXISTS");

    const late = await endedEvent(1, { endedAgoMs: 8 * 24 * HOUR });
    assert.equal((await call("rateEvent", { eventId: late.eventId, score: 5 }, { token: late.tokens[0].token })).error?.status, "FAILED_PRECONDITION");
    const early = await endedEvent(1, { endedAgoMs: -HOUR }); // still running
    assert.equal((await call("rateEvent", { eventId: early.eventId, score: 5 }, { token: early.tokens[0].token })).error?.status, "FAILED_PRECONDITION");
  });

  test("organizers see nothing until 5 ratings, then totals and approved comments without names; reports go to admins", async () => {
    const s = await endedEvent(5);
    const adminToken = await createTestUser(id("admin"), { claims: { role: "SuperAdmin" } });
    const scores = [5, 4, 4, 2, 5];
    for (const [i, { token }] of s.tokens.slice(0, 4).entries()) {
      assert.ok((await call("rateEvent", { eventId: s.eventId, score: scores[i], comment: i === 0 ? "Loved the robots" : "" }, { token })).data);
    }
    let d = (await call("getEventInsights", { eventId: s.eventId }, { token: s.leaderToken })).data;
    assert.deepEqual(d.ratings, { count: 4, minimum: 5 }, "hidden below 5");

    assert.ok((await call("rateEvent", { eventId: s.eventId, score: 5 }, { token: s.tokens[4].token })).data);
    d = (await call("getEventInsights", { eventId: s.eventId }, { token: s.leaderToken })).data;
    assert.equal(d.ratings.count, 5);
    assert.equal(d.ratings.average, 4);
    assert.deepEqual(d.ratings.distribution, [0, 1, 0, 2, 2]);
    // The emulator has no classifier, so the comment is held until an admin approves it.
    assert.deepEqual(d.ratings.comments, []);
    const raterIds = s.tokens.map((t) => t.uid);
    assert.ok(!raterIds.some((u) => JSON.stringify(d.ratings).includes(u)), "ratings carry no rater ids");

    const held = (await db.collection(`events/${s.eventId}/ratings`).where("isQuarantined", "==", true).get()).docs;
    assert.equal(held.length, 1);
    assert.ok((await call("adminModerateRating", { eventId: s.eventId, ratingId: held[0].id, action: "approve" }, { token: adminToken })).data);
    d = (await call("getEventInsights", { eventId: s.eventId }, { token: s.leaderToken })).data;
    assert.equal(d.ratings.comments.length, 1);
    assert.equal(d.ratings.comments[0].comment, "Loved the robots");

    // Report: gone from the organizer's view, waiting for an admin.
    assert.ok((await call("reportEventRating", { eventId: s.eventId, ratingId: d.ratings.comments[0].id }, { token: s.leaderToken })).data);
    d = (await call("getEventInsights", { eventId: s.eventId }, { token: s.leaderToken })).data;
    assert.equal(d.ratings.comments.length, 0);
    assert.equal((await db.doc(`events/${s.eventId}/ratings/${held[0].id}`).get()).data().flagCount, 1);
    // Only organizers and admins can report, and only admins decide.
    assert.equal((await call("reportEventRating", { eventId: s.eventId, ratingId: "x" }, { token: s.tokens[1].token })).error?.status, "PERMISSION_DENIED");
    assert.equal((await call("adminModerateRating", { eventId: s.eventId, ratingId: held[0].id, action: "delete" }, { token: s.leaderToken })).error?.status, "PERMISSION_DENIED");
    assert.ok((await call("adminModerateRating", { eventId: s.eventId, ratingId: held[0].id, action: "delete" }, { token: adminToken })).data);
    d = (await call("getEventInsights", { eventId: s.eventId }, { token: s.leaderToken })).data;
    assert.deepEqual(d.ratings, { count: 4, minimum: 5 }, "a deleted rating no longer counts");
  });
});

describe("safety classifier outage", () => {
  // The emulator has no classifier, which behaves like a provider outage.
  test("profile saves still work; the blocklist and contact filter still apply", async () => {
    const u = id("p");
    const token = await createTestUser(u);
    const ok = await call("updateProfile", { fullName: "Ada Lovelace", bio: "I like engines.", skills: [], languages: [] }, { token });
    assert.ok(ok.data, JSON.stringify(ok.error));
    assert.equal((await db.doc(`users/${u}`).get()).data().bio, "I like engines.");
    const phone = await call("updateProfile", { fullName: "Ada", bio: "Call me on +998 90 123 45 67", skills: [], languages: [] }, { token });
    assert.equal(phone.error?.status, "INVALID_ARGUMENT", JSON.stringify(phone));
  });
});

describe("comment notifications", () => {
  test("post author and replied-to author are told once per thread; mentions and prefs respected", async () => {
    const [author, first, replier, quiet] = [id("c"), id("c"), id("c"), id("c")];
    await createTestUser(author);
    const firstToken = await createTestUser(first);
    const replierToken = await createTestUser(replier);
    const quietToken = await createTestUser(quiet, { account: { notificationPrefs: { comments: false } } });
    await db.doc(`usernames/${author}`).set({ uid: author });
    const adminToken = await createTestUser(id("admin"), { claims: { role: "SuperAdmin" } });
    const postId = id("post");
    await db.doc(`posts/${postId}`).set({ authorId: author, postType: "SUgram", content: "hi", isDeleted: false, isQuarantined: false });

    // The emulator has no classifier, so comments are held; notifications go out on approval.
    const comment = async (token, body) => {
      const res = await call("createComment", { postId, ...body }, { token });
      assert.ok(res.data, JSON.stringify(res.error));
      const ok = await call("adminModerateContent", { postId, commentId: res.data.commentId, action: "approveQuarantine" }, { token: adminToken });
      assert.ok(ok.data, JSON.stringify(ok.error));
      return res.data.commentId;
    };

    const firstId = await comment(firstToken, { content: "Nice one" });
    let [n] = await notificationsOf(author, "Comment");
    assert.equal(n.message, `@${first} commented on your post`);
    assert.equal(n.messageKey, "commentOnPost");
    assert.equal(n.linkUrl, `/community?post=${postId}#comment-${firstId}`);
    await db.doc(`notifications/comment_${postId}_${author}`).update({ isRead: true });

    // A reply: the replied-to author gets "replied", the post author's notification is replaced (still one).
    await comment(replierToken, { content: "Agreed", parentId: firstId, parentName: first });
    const [reply] = await notificationsOf(first, "Comment");
    assert.equal(reply.message, `@${replier} replied to your comment`);
    const forAuthor = await notificationsOf(author, "Comment");
    assert.equal(forAuthor.length, 1, "one notification per post");
    assert.equal(forAuthor[0].message, `@${replier} commented on your post`);
    assert.equal(forAuthor[0].isRead, false, "unread again");

    // Mentioned in the comment: the Mention covers it, the Comment notification is left alone.
    await comment(firstToken, { content: `@${author} look` });
    assert.equal((await notificationsOf(author, "Mention")).length, 1);
    assert.equal((await notificationsOf(author, "Comment"))[0].message, `@${replier} commented on your post`);

    // Own comments and turned-off preferences send nothing.
    const quietPost = id("post");
    await db.doc(`posts/${quietPost}`).set({ authorId: quiet, postType: "SUgram", content: "hi", isDeleted: false, isQuarantined: false });
    const res = await call("createComment", { postId: quietPost, content: "hello" }, { token: replierToken });
    await call("adminModerateContent", { postId: quietPost, commentId: res.data.commentId, action: "approveQuarantine" }, { token: adminToken });
    const own = await call("createComment", { postId: quietPost, content: "thanks" }, { token: quietToken });
    await call("adminModerateContent", { postId: quietPost, commentId: own.data.commentId, action: "approveQuarantine" }, { token: adminToken });
    assert.equal((await notificationsOf(quiet, "Comment")).length, 0);
    assert.equal((await notificationsOf(replier, "Comment")).length, 0, "commenting on a post doesn't subscribe you");
  });
});

describe("notification preferences (User Data Schema: notificationPrefs)", () => {
  test("application updates and Collab requests that are turned off are not sent", async () => {
    const author = id("a");
    const authorToken = await createTestUser(author, { account: { notificationPrefs: { collabRequests: false } } });
    const quiet = id("s");
    await createTestUser(quiet, { account: { notificationPrefs: { applicationUpdates: false } } });
    const loud = id("s");
    await createTestUser(loud);
    const postId = id("collab");
    await db.doc(`posts/${postId}`).set({
      authorId: author, authorType: "User", postType: "Collab", title: "t", content: "c", collabStatus: "Open",
      expiresAt: Timestamp.fromMillis(Date.now() + 24 * HOUR), isDeleted: false, isQuarantined: false,
    });
    for (const u of [quiet, loud]) {
      await db.doc(`posts/${postId}/applicants/${u}`).set({ userId: u, pitch: "p", status: "Pending", createdAt: Timestamp.now() });
    }
    await call("decideCollabApplicant", { postId, applicantId: quiet, decision: "Declined" }, { token: authorToken });
    await call("decideCollabApplicant", { postId, applicantId: loud, decision: "Declined" }, { token: authorToken });

    assert.equal((await notificationsOf(quiet, "CollabDeclined")).length, 0, "applicationUpdates off");
    assert.equal((await notificationsOf(loud, "CollabDeclined")).length, 1);
    // The applicant docs fired onApplicantCreate; the author turned Collab requests off.
    await new Promise((r) => setTimeout(r, 3000));
    assert.equal((await notificationsOf(author, "CollabRequest")).length, 0, "collabRequests off");
  });
});

describe("notification TTL (Notification Data Schema)", () => {
  test("reading a notification caps its lifetime at 30 more days", async () => {
    const ref = db.collection("notifications").doc();
    await ref.set({ receiverId: "x", message: "m", isRead: false, expireAt: Timestamp.fromMillis(Date.now() + 90 * 24 * HOUR) });
    await ref.update({ isRead: true });
    await eventually(async () => (await ref.get()).data().expireAt.toMillis() <= Date.now() + 30 * 24 * HOUR, { timeoutMs: 30000 });
  });
});

// The emulator has no classifier; this switch (emulator only) makes it answer "clean".
async function withCleanClassifier(fn) {
  await db.doc("config/emulatorModeration").set({ mode: "clear" });
  try {
    return await fn();
  } finally {
    await db.doc("config/emulatorModeration").delete();
  }
}

describe("editEvent (Flow: Edit Event & Re-approval)", () => {
  const hours = (h) => Date.now() + h * HOUR;
  const form = (overrides = {}) => ({
    title: "Robotics Night", category: "workshop", description: "Build a robot.", coverImageUrl: "",
    locationType: "Physical", location: "Room 204", tags: ["tech"], capacity: 1,
    startDateTime: hours(48), endDateTime: hours(50), ...overrides,
  });

  test("approved event: time and capacity change now (waitlist promoted), the title waits for review", async () => {
    const leader = id("leader");
    const leaderToken = await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader, { clubType: "group" }), {
      title: "Robotics Night", category: "workshop", description: "Build a robot.", locationType: "Physical", location: "Room 204",
      tags: ["tech"], capacity: 1, startDateTime: Timestamp.fromMillis(hours(48)), endDateTime: Timestamp.fromMillis(hours(50)),
    });
    const [r, w] = [id("s"), id("s")];
    const [rt, wt] = await Promise.all([createTestUser(r), createTestUser(w)]);
    await call("joinEvent", { eventId }, { token: rt });
    await call("joinEvent", { eventId }, { token: wt });

    const newStart = hours(72);
    const res = await withCleanClassifier(() => call("editEvent",
      { eventId, ...form({ title: "Robotics Night 2.0", capacity: 5, startDateTime: newStart, endDateTime: hours(74) }) }, { token: leaderToken }));
    assert.equal(res.data?.result, "pendingReview", JSON.stringify(res));

    const live = await eventDoc(eventId);
    assert.equal(live.title, "Robotics Night", "the reviewed field stays as approved");
    assert.equal(live.approvalStatus, "Approved");
    assert.equal(live.startDateTime.toMillis(), newStart, "the new time is live right away");
    assert.equal(live.capacity, 5);
    assert.equal(live.registeredCount, 2);
    assert.equal(live.waitlistCount, 0);
    assert.equal((await attendee(eventId, w)).status, "Registered", "raising capacity promotes the waitlist");
    const pending = (await db.doc(`events/${eventId}/private/pendingEdit`).get()).data();
    assert.deepEqual(pending.fields, { title: "Robotics Night 2.0" });
    await eventually(async () => (await notificationsOf(r, "EventUpdate")).length === 1, { timeoutMs: 30000 });

    // Admin approves the reviewed part.
    const admin = await createTestUser(id("admin"), { claims: { role: "SuperAdmin" } });
    assert.ok((await call("adminDecideSubmission", { kind: "eventEdit", id: eventId, decision: "approve" }, { token: admin })).data);
    assert.equal((await eventDoc(eventId)).title, "Robotics Night 2.0");
    assert.equal((await db.doc(`events/${eventId}/private/pendingEdit`).get()).exists, false);
    assert.equal((await notificationsOf(leader, "EditApproved")).length, 1);
  });

  test("capacity can't drop below registrations; only Leaders edit; started events are read-only", async () => {
    const leader = id("leader");
    const leaderToken = await createTestUser(leader);
    const projectId = await makeProject(leader);
    const eventId = await makeEvent(projectId, { capacity: 3, startDateTime: Timestamp.fromMillis(hours(48)), endDateTime: Timestamp.fromMillis(hours(50)) });
    for (const token of await Promise.all([createTestUser(id("s")), createTestUser(id("s"))])) await call("joinEvent", { eventId }, { token });
    const stranger = await createTestUser(id("s"));
    const started = await makeEvent(projectId, { startDateTime: Timestamp.fromMillis(hours(-1)) });

    await withCleanClassifier(async () => {
      assert.equal((await call("editEvent", { eventId, ...form({ capacity: 1 }) }, { token: leaderToken })).error?.status, "FAILED_PRECONDITION");
      assert.equal((await call("editEvent", { eventId, ...form() }, { token: stranger })).error?.status, "PERMISSION_DENIED");
      assert.equal((await call("editEvent", { eventId: started, ...form() }, { token: leaderToken })).error?.status, "FAILED_PRECONDITION");
    });
    assert.equal((await eventDoc(eventId)).capacity, 3);
  });

  test("pending events are edited in place; rejected ones are resubmitted", async () => {
    const leader = id("leader");
    const leaderToken = await createTestUser(leader);
    const projectId = await makeProject(leader);
    const pending = await makeEvent(projectId, { approvalStatus: "Pending", startDateTime: Timestamp.fromMillis(hours(48)) });
    const rejected = await makeEvent(projectId, { approvalStatus: "Rejected", rejectionReason: "Too vague", startDateTime: Timestamp.fromMillis(hours(48)) });

    await withCleanClassifier(async () => {
      assert.equal((await call("editEvent", { eventId: pending, ...form({ title: "Clearer title" }) }, { token: leaderToken })).data?.result, "updated");
      assert.equal((await call("editEvent", { eventId: rejected, ...form() }, { token: leaderToken })).data?.result, "resubmitted");
    });
    const p = await eventDoc(pending);
    assert.equal(p.title, "Clearer title");
    assert.equal(p.approvalStatus, "Pending");
    const r = await eventDoc(rejected);
    assert.equal(r.approvalStatus, "Pending");
    assert.equal(r.rejectionReason, undefined);
  });
});

describe("Collab closing and expiry (Collab Applicants - Review & Expiry)", () => {
  async function collab(author, overrides = {}) {
    const postId = id("collab");
    await db.doc(`posts/${postId}`).set({
      authorId: author, authorType: "User", postType: "Collab", title: "t", content: "c", collabStatus: "Open",
      expiresAt: Timestamp.fromMillis(Date.now() + 24 * HOUR), isDeleted: false, isQuarantined: false, ...overrides,
    });
    return postId;
  }

  test("the author closes a Collab; nobody can apply afterwards, pending decisions still work", async () => {
    const author = id("a");
    const authorToken = await createTestUser(author);
    const postId = await collab(author);
    const applicant = id("s");
    await createTestUser(applicant);
    await db.doc(`posts/${postId}/applicants/${applicant}`).set({ userId: applicant, pitch: "p", status: "Pending" });
    const late = await createTestUser(id("s"), { profile: { profileCompletion: 80 } });
    const stranger = await createTestUser(id("s"));

    assert.equal((await call("closeCollab", { postId }, { token: stranger })).error?.status, "PERMISSION_DENIED");
    assert.ok((await call("closeCollab", { postId }, { token: authorToken })).data);
    assert.equal((await db.doc(`posts/${postId}`).get()).data().collabStatus, "Closed");
    const lateApply = await withCleanClassifier(() => call("applyToCollab", { postId, pitch: "me" }, { token: late }));
    assert.equal(lateApply.error?.status, "FAILED_PRECONDITION");
    assert.ok((await call("decideCollabApplicant", { postId, applicantId: applicant, decision: "Accepted" }, { token: authorToken })).data);
  });

  test("the expiry job marks Open Collabs past expiresAt as Expired", async () => {
    const fns = await scheduled();
    const author = id("a");
    await createTestUser(author);
    const past = await collab(author, { expiresAt: Timestamp.fromMillis(Date.now() - 60e3) });
    const future = await collab(author);
    const closed = await collab(author, { collabStatus: "Closed", expiresAt: Timestamp.fromMillis(Date.now() - 60e3) });
    await fns.expireCollabs.run({}, {});
    assert.equal((await db.doc(`posts/${past}`).get()).data().collabStatus, "Expired");
    assert.equal((await db.doc(`posts/${future}`).get()).data().collabStatus, "Open");
    assert.equal((await db.doc(`posts/${closed}`).get()).data().collabStatus, "Closed");
  });
});

describe("follow graph (Architecture: Follow Graph & Social Relations)", () => {
  test("users and projects: prefixed docs, counters, toggle back off", async () => {
    const [me, them] = [id("f"), id("f")];
    const token = await createTestUser(me);
    await createTestUser(them);
    const leader = id("leader");
    await createTestUser(leader);
    const projectId = await makeProject(leader, { followerCount: 0 });

    assert.equal((await call("toggleFollow", { targetId: them, targetType: "user" }, { token })).data?.following, true);
    assert.equal((await call("toggleFollow", { targetId: projectId, targetType: "project" }, { token })).data?.following, true);
    assert.deepEqual((await db.doc(`users/${me}/following/user_${them}`).get()).data().targetId, them);
    assert.equal((await db.doc(`users/${me}/following/project_${projectId}`).get()).data().targetType, "project");
    assert.equal((await db.doc(`projects/${projectId}/followers/${me}`).get()).data().followerId, me);
    assert.equal((await db.doc(`users/${me}`).get()).data().followingCount, 2);
    assert.equal((await db.doc(`users/${them}`).get()).data().followersCount, 1);
    assert.equal((await db.doc(`projects/${projectId}`).get()).data().followerCount, 1);

    assert.equal((await call("toggleFollow", { targetId: projectId, targetType: "project" }, { token })).data?.following, false);
    assert.equal((await db.doc(`projects/${projectId}`).get()).data().followerCount, 0);
    assert.equal((await db.doc(`users/${me}/following/project_${projectId}`).get()).exists, false);
  });

  test("follows made before the prefix are recognised and removed on unfollow", async () => {
    const [me, them] = [id("f"), id("f")];
    const token = await createTestUser(me, { profile: { followingCount: 1 } });
    await createTestUser(them, { profile: { followersCount: 1 } });
    await db.doc(`users/${me}/following/${them}`).set({ followedAt: Timestamp.now() });
    await db.doc(`users/${them}/followers/${me}`).set({ followedAt: Timestamp.now() });

    assert.equal((await call("toggleFollow", { targetUserId: them }, { token })).data?.following, false);
    assert.equal((await db.doc(`users/${me}/following/${them}`).get()).exists, false);
    assert.equal((await db.doc(`users/${them}`).get()).data().followersCount, 0);
  });

  test("no self-follows, no unavailable accounts, no unapproved projects", async () => {
    const me = id("f");
    const token = await createTestUser(me);
    const gone = id("f");
    await createTestUser(gone, { profile: { isSuspended: true } });
    const leader = id("leader");
    await createTestUser(leader);
    const pendingProject = await makeProject(leader, { approvalStatus: "Pending" });

    assert.equal((await call("toggleFollow", { targetId: me, targetType: "user" }, { token })).error?.status, "INVALID_ARGUMENT");
    assert.equal((await call("toggleFollow", { targetId: gone, targetType: "user" }, { token })).error?.status, "FAILED_PRECONDITION");
    assert.equal((await call("toggleFollow", { targetId: pendingProject, targetType: "project" }, { token })).error?.status, "FAILED_PRECONDITION");
  });

  test("suspending a student keeps their user and project follows", async () => {
    const [me, them] = [id("f"), id("f")];
    const token = await createTestUser(me);
    await createTestUser(them);
    const leader = id("leader");
    await createTestUser(leader);
    const projectId = await makeProject(leader, { followerCount: 0 });
    await call("toggleFollow", { targetId: them, targetType: "user" }, { token });
    await call("toggleFollow", { targetId: projectId, targetType: "project" }, { token });
    const admin = await createTestUser(id("admin"), { claims: { role: "SuperAdmin" } });

    assert.ok((await call("suspendUser", { uid: me, reason: "Spam" }, { token: admin })).data);
    assert.equal((await db.doc(`projects/${projectId}`).get()).data().followerCount, 1);
    assert.equal((await db.doc(`projects/${projectId}/followers/${me}`).get()).exists, true);
    assert.equal((await db.doc(`users/${them}`).get()).data().followersCount, 1);
  });

});

describe("trending score (Pagination & Feed Performance, 4)", () => {
  test("canvas formula; project posts boosted; closed Collabs and deleted posts drop out", async () => {
    const fns = await scheduled();
    const hoursAgo = (h) => Timestamp.fromMillis(Date.now() - h * HOUR);
    const base = { isDeleted: false, isQuarantined: false, downvotes: 0, commentCount: 0 };
    const posts = {
      sugram: { ...base, postType: "SUgram", authorType: "User", upvotes: 10, commentCount: 5, createdAt: hoursAgo(2) },
      official: { ...base, postType: "SUgram", authorType: "Project", upvotes: 10, commentCount: 5, createdAt: hoursAgo(2) },
      older: { ...base, postType: "SUgram", authorType: "User", upvotes: 10, commentCount: 5, createdAt: hoursAgo(50) },
      closed: { ...base, postType: "Collab", authorType: "User", collabStatus: "Closed", upvotes: 50, trendingScore: 99, createdAt: hoursAgo(1) },
      deleted: { ...base, postType: "SUgram", authorType: "User", isDeleted: true, upvotes: 50, trendingScore: 99, createdAt: hoursAgo(1) },
    };
    const ids = {};
    for (const [k, v] of Object.entries(posts)) {
      ids[k] = id(`trend_${k}_`);
      await db.doc(`posts/${ids[k]}`).set(v);
    }

    await fns.recalculateTrendingScores.run({}, {});

    const score = async (k) => (await db.doc(`posts/${ids[k]}`).get()).data().trendingScore;
    // (10 - 0 + 2 x 5) / (2 + 2)^1.5 = 20 / 8 = 2.5
    assert.ok(Math.abs((await score("sugram")) - 2.5) < 0.01, String(await score("sugram")));
    assert.ok(Math.abs((await score("official")) - 3.75) < 0.01, "1.5x baseline for project posts");
    assert.ok((await score("older")) < (await score("sugram")), "older posts decay");
    assert.equal(await score("closed"), undefined, "closed Collabs leave Trending");
    assert.equal(await score("deleted"), undefined);
  });
});

describe("waitlist position (Flow: Unregister & Waitlist)", () => {
  test("each waitlisted student gets their place in line; others get nothing", async () => {
    const leader = id("leader");
    await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader), { capacity: 1 });
    const [a, b, c] = [id("s"), id("s"), id("s")];
    const [ta, tb, tc] = await Promise.all([a, b, c].map((u) => createTestUser(u)));
    for (const token of [ta, tb, tc]) await call("joinEvent", { eventId }, { token });

    const positions = async (token) => (await call("getWaitlistPositions", { eventIds: [eventId] }, { token })).data.positions;
    assert.deepEqual(await positions(ta), {}, "registered, not waitlisted");
    assert.deepEqual(await positions(tb), { [eventId]: 1 });
    assert.deepEqual(await positions(tc), { [eventId]: 2 });

    await call("leaveEvent", { eventId }, { token: tb });
    assert.deepEqual(await positions(tc), { [eventId]: 1 }, "moves up when someone ahead leaves");
  });
});

describe("editPost", () => {
  test("only the author edits; new mentions are notified once; edits are rescreened", async () => {
    const [author, old, fresh] = [id("m"), id("m"), id("m")];
    const authorToken = await createTestUser(author);
    await createTestUser(old);
    await createTestUser(fresh);
    for (const u of [old, fresh]) await db.doc(`usernames/${u}`).set({ uid: u });
    const postId = id("post");
    await db.doc(`posts/${postId}`).set({
      authorId: author, authorType: "User", postType: "SUgram", content: `hi @${old}`, tags: [], isDeleted: false, isQuarantined: false,
    });
    const stranger = await createTestUser(id("s"));
    const edit = { postId, content: `hi @${old} and @${fresh}`, tags: ["ielts"] };

    assert.equal((await call("editPost", edit, { token: stranger })).error?.status, "PERMISSION_DENIED");
    const res = await withCleanClassifier(() => call("editPost", edit, { token: authorToken }));
    assert.equal(res.data?.quarantined, false, JSON.stringify(res));
    const post = (await db.doc(`posts/${postId}`).get()).data();
    assert.equal(post.content, edit.content);
    assert.deepEqual(post.tags, ["ielts"]);
    assert.ok(post.editedAt);
    assert.equal((await notificationsOf(fresh, "Mention")).length, 1);
    assert.equal((await notificationsOf(old, "Mention")).length, 0, "already mentioned before the edit");

    // Without a classifier the edit is held for review (fail closed), and stays held.
    const held = await call("editPost", { postId, content: "second edit" }, { token: authorToken });
    assert.equal(held.data?.quarantined, true);
    assert.equal((await db.doc(`posts/${postId}`).get()).data().isQuarantined, true);
  });
});

describe("Terms & Privacy (System Settings > Legal)", () => {
  test("drafts stay private; publishing bumps the version that students then accept", async () => {
    const admin = await createTestUser(id("admin"), { claims: { role: "SuperAdmin" } });
    const s = id("s");
    const student = await createTestUser(s);
    const body = { terms: "# Terms\n\nBe kind.", privacy: "# Privacy\n\nWe keep little." };
    const before = String((await db.doc("legal/terms").get()).data()?.version ?? "0");

    assert.equal((await call("adminLegal", { action: "publish", ...body }, { token: student })).error?.status, "PERMISSION_DENIED");

    assert.ok((await call("adminLegal", { action: "saveDraft", ...body }, { token: admin })).data);
    assert.equal((await db.doc("legalDrafts/terms").get()).data().bodyMarkdown, body.terms);
    assert.equal(String((await db.doc("legal/terms").get()).data()?.version ?? "0"), before, "a draft does not change the live version");

    const published = await call("adminLegal", { action: "publish", ...body }, { token: admin });
    const next = String(Number(before) + 1);
    assert.equal(published.data?.version, next, JSON.stringify(published));
    for (const name of ["terms", "privacy"]) {
      const live = (await db.doc(`legal/${name}`).get()).data();
      assert.equal(live.version, next);
      assert.ok(live.lastUpdated);
      assert.equal((await db.doc(`legalDrafts/${name}`).get()).exists, false);
    }
    const audit = await db.collection("auditLog").where("action", "==", "publishLegal").get();
    assert.ok(audit.docs.some((d) => d.data().metadata.version === next));

    const accepted = await call("acceptTerms", {}, { token: student });
    assert.equal(accepted.data?.termsVersion, next);
    assert.equal((await db.doc(`users/${s}/private/account`).get()).data().termsVersion, next);
  });
});

describe("votes (posts: upvotes, downvotes and score)", () => {
  test("changing and taking back a vote keeps upvotes, downvotes and score right", async () => {
    const postId = id("post");
    const ref = db.doc(`posts/${postId}`);
    await ref.set({ authorId: "x", postType: "SUgram", topicId: "general", title: "t", content: "", upvotes: 0, downvotes: 0, score: 0, isDeleted: false, isQuarantined: false });
    const counts = async () => { const d = (await ref.get()).data(); return `${d.upvotes}/${d.downvotes}/${d.score}`; };
    const [a, b] = [id("v"), id("v")];
    await db.doc(`posts/${postId}/votes/${a}`).set({ userId: a, value: 1 });
    await db.doc(`posts/${postId}/votes/${b}`).set({ userId: b, value: -1 });
    await eventually(async () => (await counts()) === "1/1/0", { timeoutMs: 30000 });
    await db.doc(`posts/${postId}/votes/${b}`).set({ userId: b, value: 1 }); // changes their mind
    await eventually(async () => (await counts()) === "2/0/2", { timeoutMs: 30000 });
    await db.doc(`posts/${postId}/votes/${a}`).delete(); // takes it back
    await eventually(async () => (await counts()) === "1/0/1", { timeoutMs: 30000 });
  });

  test("new posts start with a score of 0", async () => {
    const token = await createTestUser(id("s"));
    const res = await call("createPost", { postType: "Moment", content: "Scored?" }, { token });
    assert.ok(res.data, JSON.stringify(res.error));
    assert.equal((await db.doc(`posts/${res.data.postId}`).get()).data().score, 0);
  });

  test("the nightly recount puts drifted counts back to the real numbers", async () => {
    const postId = id("post");
    const ref = db.doc(`posts/${postId}`);
    await ref.set({ authorId: "x", postType: "SUgram", topicId: "general", title: "t", content: "", upvotes: 0, downvotes: 0, score: 0,
      commentCount: 0, isDeleted: false, isQuarantined: false, createdAt: Timestamp.now() });
    await db.doc(`posts/${postId}/votes/v1`).set({ userId: "v1", value: 1 });
    await db.doc(`posts/${postId}/votes/v2`).set({ userId: "v2", value: 1 });
    await db.doc(`posts/${postId}/comments/c1`).set({ authorId: "x", content: "hi", upvotes: 0, downvotes: 0, isDeleted: false, isQuarantined: false, createdAt: Timestamp.now() });
    await db.doc(`posts/${postId}/comments/c1/votes/v1`).set({ userId: "v1", value: -1 });
    const counts = async () => { const d = (await ref.get()).data(); return `${d.upvotes}/${d.downvotes}/${d.score}/${d.commentCount}`; };
    await eventually(async () => (await counts()) === "2/0/2/1", { timeoutMs: 30000 });
    await eventually(async () => (await db.doc(`posts/${postId}/comments/c1`).get()).data().downvotes === 1, { timeoutMs: 30000 });

    // Drift: as if a trigger had run twice, or not at all.
    await ref.update({ upvotes: 3, downvotes: 1, score: 2, commentCount: 0 });
    await db.doc(`posts/${postId}/comments/c1`).update({ upvotes: 1, downvotes: 0 });
    const collabId = id("post");
    await db.doc(`posts/${collabId}`).set({ authorId: "x", postType: "Collab", title: "t", content: "", upvotes: 0, downvotes: 0,
      commentCount: 0, applicantCount: 5, isDeleted: false, isQuarantined: false, createdAt: Timestamp.now() });
    await db.doc(`posts/${collabId}/applicants/a1`).set({ userId: "a1", status: "Pending" });
    await eventually(async () => (await db.doc(`posts/${collabId}`).get()).data().applicantCount === 6, { timeoutMs: 30000 });

    await (await scheduled()).recountPostCounters.run({}, {});
    assert.equal(await counts(), "2/0/2/1");
    const reply = (await db.doc(`posts/${postId}/comments/c1`).get()).data();
    assert.deepEqual([reply.upvotes, reply.downvotes], [0, 1]);
    assert.equal((await db.doc(`posts/${collabId}`).get()).data().applicantCount, 1);
  });
});

describe("where a student lives (updateProfile: country and city)", () => {
  const profile = { fullName: "Loc Test", bio: "", avatarUrl: "", intendedMajor: "", dreamUniversity: "", skills: [], languages: [], externalLinks: {} };

  test("stored privately, tidied, and cleared when left empty", async () => {
    const u = id("loc");
    const token = await createTestUser(u);
    const res = await call("updateProfile", { ...profile, country: "uz", city: "  tashkent  " }, { token });
    assert.ok(res.data, JSON.stringify(res.error));
    const account = (await db.doc(`users/${u}/private/account`).get()).data();
    assert.equal(account.country, "UZ");
    assert.equal(account.city, "Tashkent");
    const pub = (await db.doc(`users/${u}`).get()).data();
    assert.equal(pub.country, undefined, "never on the public profile");
    assert.equal(pub.city, undefined);

    assert.ok((await call("updateProfile", { ...profile, country: "", city: "" }, { token })).data);
    const cleared = (await db.doc(`users/${u}/private/account`).get()).data();
    assert.equal(cleared.country, null);
    assert.equal(cleared.city, null);
  });

  test("a form that doesn't ask leaves it alone; bad values are refused", async () => {
    const u = id("loc");
    const token = await createTestUser(u, { account: { country: "KZ", city: "Almaty" } });
    assert.ok((await call("updateProfile", profile, { token })).data);
    const account = (await db.doc(`users/${u}/private/account`).get()).data();
    assert.equal(account.country, "KZ");
    assert.equal(account.city, "Almaty");
    assert.equal((await call("updateProfile", { ...profile, country: "Uzbekistan" }, { token })).error?.status, "INVALID_ARGUMENT");
    assert.equal((await call("updateProfile", { ...profile, country: "", city: "Tashkent" }, { token })).error?.status, "INVALID_ARGUMENT");
  });
});

// ---------------------------------------------------------------------------------------
describe("Telegram notifications (link, /start, /stop, unlink)", () => {
  // The emulator's placeholder bot token (tests/integration/prepare.mjs); the webhook secret is derived from it.
  const secret = createHmac("sha256", "emulator-placeholder").update("super-telegram-webhook").digest("hex");
  const start = (chatId, text, from = { username: "tg_user", first_name: "Tg", language_code: "ru" }) =>
    postTelegramUpdate({ update_id: chatId, message: { message_id: 1, chat: { id: chatId, type: "private" }, from, text } }, secret);
  const codeOf = (url) => new URL(url).searchParams.get("start");

  // The bot's 6-digit code isn't readable (only its hash is stored), so tests set a known one.
  const knownDigits = async (code, digits = "123456") => {
    await db.doc(`telegramLinkCodes/${code}`).update({ "pending.codeHash": createHash("sha256").update(`${code}:${digits}`).digest("hex") });
    return digits;
  };

  test("Start sends a code; the chat is linked only once the student types it in SUper; /stop unties it", async () => {
    const u = id("tg");
    const token = await createTestUser(u, { account: { language: "ru" } });
    const link = await call("createTelegramLink", {}, { token });
    assert.ok(link.data, JSON.stringify(link.error));
    assert.match(link.data.url, /^https:\/\/t\.me\/super_satashkent_bot\?start=[A-Za-z0-9_-]{24}$/);
    const code = codeOf(link.data.url);
    assert.equal((await db.doc(`telegramLinkCodes/${code}`).get()).data().uid, u);

    assert.equal(await postTelegramUpdate({ message: { chat: { id: 1, type: "private" }, text: `/start ${code}` } }, null), 403, "no secret, no entry");
    assert.equal(await postTelegramUpdate({ message: { chat: { id: 1, type: "private" }, text: `/start ${code}` } }, "wrong"), 403);

    const chatId = 7000 + seq;
    assert.equal(await start(chatId, `/start ${code}`), 200);
    let account = (await db.doc(`users/${u}/private/account`).get()).data();
    assert.equal(account.telegram, undefined, "pressing Start alone links nothing");
    assert.equal(account.telegramPending.username, "tg_user");
    assert.equal(account.telegramPending.codeHash, undefined, "the student's doc never holds the code");
    assert.equal((await db.doc(`telegramChats/${chatId}`).get()).exists, false);
    assert.equal((await db.doc(`telegramLinkCodes/${code}`).get()).data().pending.chatId, chatId);

    const digits = await knownDigits(code);
    const wrong = await call("confirmTelegramLink", { code: "000000" }, { token });
    assert.equal(wrong.error?.details?.messageKey, "telegramCodeWrong");
    const ok = await call("confirmTelegramLink", { code: digits }, { token });
    assert.equal(ok.data?.linked, true, JSON.stringify(ok));
    account = (await db.doc(`users/${u}/private/account`).get()).data();
    assert.equal(account.telegram.chatId, chatId);
    assert.equal(account.telegram.username, "tg_user");
    assert.equal(account.telegramPending, undefined);
    assert.equal((await db.doc(`telegramChats/${chatId}`).get()).data().uid, u);
    assert.equal((await db.doc(`telegramLinkCodes/${code}`).get()).exists, false, "the link is used up");

    // The same link again links nothing.
    const other = 7100 + seq;
    assert.equal(await start(other, `/start ${code}`), 200);
    assert.equal((await db.doc(`users/${u}/private/account`).get()).data().telegramPending, undefined);

    assert.equal(await start(chatId, "/stop"), 200);
    assert.equal((await db.doc(`users/${u}/private/account`).get()).data().telegram, undefined);
    assert.equal((await db.doc(`telegramChats/${chatId}`).get()).exists, false);
  });

  test("someone else who opens the link can't finish it: wrong codes run out, and the student can cancel", async () => {
    const u = id("tg");
    const token = await createTestUser(u);
    const code = codeOf((await call("createTelegramLink", {}, { token })).data.url);
    const stranger = 7300 + seq;
    assert.equal(await start(stranger, `/start ${code}`), 200);
    await knownDigits(code);
    for (let i = 0; i < 4; i++) {
      assert.equal((await call("confirmTelegramLink", { code: "999999" }, { token })).error?.details?.messageKey, "telegramCodeWrong");
    }
    assert.equal((await call("confirmTelegramLink", { code: "999999" }, { token })).error?.details?.messageKey, "telegramCodeTooMany");
    assert.equal((await db.doc(`users/${u}/private/account`).get()).data().telegram, undefined);
    assert.equal((await db.doc(`telegramChats/${stranger}`).get()).exists, false);
    assert.equal((await call("confirmTelegramLink", { code: "123456" }, { token })).error?.details?.messageKey, "telegramNothingToConfirm");

    const code2 = codeOf((await call("createTelegramLink", {}, { token })).data.url);
    assert.equal(await start(stranger, `/start ${code2}`), 200);
    const cancelled = await call("confirmTelegramLink", { cancel: true }, { token });
    assert.equal(cancelled.data?.linked, false, JSON.stringify(cancelled));
    assert.equal((await db.doc(`users/${u}/private/account`).get()).data().telegramPending, undefined);
    assert.equal((await db.doc(`telegramLinkCodes/${code2}`).get()).exists, false);
  });

  test("an expired code links nothing, and Disconnect in SUper unlinks", async () => {
    const u = id("tg");
    const token = await createTestUser(u);
    await db.doc("telegramLinkCodes/expiredcodeexpiredcode00").set({ uid: u, expiresAt: Timestamp.fromMillis(Date.now() - 1000) });
    const chatId = 7200 + seq;
    assert.equal(await start(chatId, "/start expiredcodeexpiredcode00"), 200);
    assert.equal((await db.doc(`users/${u}/private/account`).get()).data().telegramPending, undefined);

    const code = codeOf((await call("createTelegramLink", {}, { token })).data.url);
    assert.equal(await start(chatId, `/start ${code}`), 200);
    assert.ok((await call("confirmTelegramLink", { code: await knownDigits(code) }, { token })).data?.linked);
    assert.equal((await db.doc(`users/${u}/private/account`).get()).data().telegram.chatId, chatId);

    const unlinked = await call("unlinkTelegram", {}, { token });
    assert.ok(unlinked.data, JSON.stringify(unlinked.error));
    assert.equal((await db.doc(`users/${u}/private/account`).get()).data().telegram, undefined);
    assert.equal((await db.doc(`telegramChats/${chatId}`).get()).exists, false);
  });

  test("students can't read link codes or chat links, or set their own telegram field", async () => {
    // Server-only collections; the account's telegram field isn't on the owner's writable list.
    const rules = (await import("node:fs")).readFileSync(new URL("../../firestore.rules", import.meta.url), "utf8");
    assert.doesNotMatch(rules, /match \/(telegramLinkCodes|telegramChats|serverState)/, "no rule opens them (denied by default)");
    assert.doesNotMatch(rules.match(/changedOnly\(\[[^\]]*'language'\]\)/)[0], /telegram/);
  });
});

// ---------------------------------------------------------------------------------------
describe("Usage analytics (Admin > Usage)", () => {
  const today = () => new Date(Date.now() + 5 * HOUR).toISOString().slice(0, 10); // Tashkent day

  test("a student's day, page types and actions are counted; admins and odd paths aren't", async () => {
    const before = (await db.doc(`usageDaily/${today()}`).get()).data() || {};
    const s = id("usage");
    const token = await createTestUser(s, { account: { language: "ru" } });
    const res = await call("logUsage", { pages: ["/dashboard", "/events/[id]", "/events/[id]", "https://evil.example", "/Events/ABC", 42] }, { token });
    assert.ok(res.data, JSON.stringify(res.error));
    await call("logUsage", { pages: ["/community"] }, { token }); // same day: active only once

    const after = (await db.doc(`usageDaily/${today()}`).get()).data();
    assert.equal((after.active || 0) - (before.active || 0), 1);
    assert.equal((after.languages?.ru || 0) - (before.languages?.ru || 0), 1);
    assert.equal((after.views["/events/[id]"] || 0) - (before.views?.["/events/[id]"] || 0), 2);
    assert.equal(Object.keys(after.views).some((k) => k.includes("evil") || k.includes("ABC")), false, "only page types are kept");
    assert.equal((await db.doc(`usageUsers/${s}`).get()).data().lastActive, today());

    // A completed action counts as a use of that feature, and marks the first-event milestone.
    const projectId = await makeProject(id("lead"));
    const eventId = await makeEvent(projectId, { capacity: 5 });
    assert.ok((await call("joinEvent", { eventId }, { token })).data);
    await eventually(async () => (await db.doc(`usageUsers/${s}`).get()).data()?.milestones?.firstEvent === today());
    const counted = (await db.doc(`usageDaily/${today()}`).get()).data();
    assert.ok((counted.actions?.joinEvent || 0) >= 1);

    // Admins aren't counted, and only they can read the numbers.
    const admin = id("admin");
    const adminToken = await createTestUser(admin, { claims: { role: "SuperAdmin" } });
    await call("logUsage", { pages: ["/admin"] }, { token: adminToken });
    assert.equal((await db.doc(`usageUsers/${admin}`).get()).exists, false);
    assert.equal((await call("adminUsageStats", { days: 30 }, { token })).error?.status, "PERMISSION_DENIED");
    const stats = await call("adminUsageStats", { days: 30 }, { token: adminToken });
    assert.ok(stats.data, JSON.stringify(stats.error));
    assert.equal(stats.data.series.length, 30);
    assert.ok(stats.data.dau >= 1 && stats.data.wau >= 1 && stats.data.mau >= 1);
    assert.ok(stats.data.pages.some((p) => p.label === "/events/[id]"));
    assert.ok(stats.data.funnel.firstEvent >= 1);
  });
});

// ---------------------------------------------------------------------------------------
describe("Sign in with Telegram (accounts that connected Telegram)", () => {
  const BOT_TOKEN = "emulator-placeholder"; // tests/integration/prepare.mjs
  const webhookSecret = createHmac("sha256", BOT_TOKEN).update("super-telegram-webhook").digest("hex");
  // What Telegram's login page returns: the fields plus their signature.
  const signed = (fields) => {
    const check = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join("\n");
    const key = createHash("sha256").update(BOT_TOKEN).digest();
    return { ...fields, hash: createHmac("sha256", key).update(check).digest("hex") };
  };
  const now = () => Math.floor(Date.now() / 1000);

  test("a linked Telegram signs in to its account; anything else is refused", async () => {
    const u = id("tgsign");
    const token = await createTestUser(u);
    const tgId = 8800000 + seq;
    const link = await call("createTelegramLink", {}, { token });
    const code = new URL(link.data.url).searchParams.get("start");
    await postTelegramUpdate({ message: { chat: { id: tgId, type: "private" }, from: { username: "tg" }, text: `/start ${code}` } }, webhookSecret);
    // Pressing Start alone doesn't link (or allow sign-in) until the code is confirmed in SUper.
    assert.equal((await db.doc(`telegramChats/${tgId}`).get()).exists, false);
    assert.equal((await call("signInWithTelegram", signed({ id: tgId, first_name: "Tg", username: "tg", auth_date: now() }))).error?.status, "NOT_FOUND");
    await db.doc(`telegramLinkCodes/${code}`).update({ "pending.codeHash": createHash("sha256").update(`${code}:123456`).digest("hex") });
    assert.ok((await call("confirmTelegramLink", { code: "123456" }, { token })).data?.linked);
    assert.equal((await db.doc(`telegramChats/${tgId}`).get()).data()?.uid, u);

    const ok = await call("signInWithTelegram", signed({ id: tgId, first_name: "Tg", username: "tg", auth_date: now() }));
    assert.ok(ok.data?.token, JSON.stringify(ok.error));
    // The token signs in as that account (Auth emulator).
    const res = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=emulator`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: ok.data.token, returnSecureToken: true }),
    }).then((r) => r.json());
    const claims = JSON.parse(Buffer.from(String(res.idToken).split(".")[1], "base64url").toString());
    assert.equal(claims.user_id, u, JSON.stringify(res));

    const tampered = { ...signed({ id: tgId, first_name: "Tg", auth_date: now() }), first_name: "Someone else" };
    assert.equal((await call("signInWithTelegram", tampered)).error?.status, "PERMISSION_DENIED");
    const old = await call("signInWithTelegram", signed({ id: tgId, auth_date: now() - 3600 }));
    assert.equal(old.error?.status, "DEADLINE_EXCEEDED");
    const stranger = await call("signInWithTelegram", signed({ id: tgId + 1, auth_date: now() }));
    assert.equal(stranger.error?.status, "NOT_FOUND");
    assert.equal(stranger.error?.details?.messageKey, "telegramNotLinked");
  });
});

// ---------------------------------------------------------------------------------------
describe("Images come from SUper's own storage", () => {
  test("a post photo linking to another site is refused", async () => {
    const u = id("img");
    const token = await createTestUser(u);
    const res = await call("createPost", { postType: "Moment", content: "Look", media: [{ url: "https://example.com/tracker.png", aspectRatio: "4:5" }] }, { token });
    assert.equal(res.error?.status, "INVALID_ARGUMENT");
    assert.equal(res.error?.details?.messageKey, "imageNotUploaded");
  });
});

// ---------------------------------------------------------------------------------------
describe("archiving never approves a project", () => {
  const archiveAndRestore = async (token, projectId) => {
    assert.ok((await call("archiveProject", { projectId }, { token })).data);
    return call("restoreProject", { projectId }, { token });
  };

  test("a project in review or rejected comes back the way it was; an approved one comes back live", async () => {
    const leader = id("leader");
    const token = await createTestUser(leader);
    for (const status of ["Pending", "Rejected", "Approved"]) {
      const projectId = await makeProject(leader, { approvalStatus: status });
      const res = await archiveAndRestore(token, projectId);
      assert.ok(res.data, JSON.stringify(res.error));
      assert.equal(res.data.approvalStatus, status);
      assert.equal((await db.doc(`projects/${projectId}`).get()).data().approvalStatus, status);
    }
  });

  test("an older archive (no saved status) comes back live only if an admin approved it", async () => {
    const leader = id("leader");
    const token = await createTestUser(leader);
    const never = await makeProject(leader, { approvalStatus: "Archived", archivedBy: "Leader" });
    assert.equal((await call("restoreProject", { projectId: never }, { token })).data?.approvalStatus, "Pending");
    const approved = await makeProject(leader, { approvalStatus: "Archived", archivedBy: "Leader", approvedAt: Timestamp.now() });
    assert.equal((await call("restoreProject", { projectId: approved }, { token })).data?.approvalStatus, "Approved");
  });
});

// ---------------------------------------------------------------------------------------
describe("avatars and image screening", () => {
  const BUCKET = "demo-super.appspot.com";
  const uploadUrl = (owner, name) => `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/uploads%2F${owner}%2F${name}?alt=media`;
  const scanRef = (owner, name) => db.doc(`mediaScans/${createHash("sha256").update(`${BUCKET}/uploads/${owner}/${name}`).digest("hex")}`);
  const profile = { fullName: "Img Test", bio: "", intendedMajor: "", dreamUniversity: "", skills: [], languages: [], externalLinks: {} };

  test("an avatar is checked as a URL: a link dressed up as an upload is refused", async () => {
    const u = id("av");
    const token = await createTestUser(u);
    const res = await call("updateProfile", { ...profile, avatarUrl: `https://evil.example/x.png?/o/uploads%2F${u}%2Fa.jpg` }, { token });
    assert.equal(res.error?.status, "INVALID_ARGUMENT");
    assert.equal(res.error?.details?.messageKey, "imageNotUploaded");
    const other = await call("updateProfile", { ...profile, avatarUrl: uploadUrl("someoneelse", "a.jpg") }, { token });
    assert.equal(other.error?.details?.messageKey, "imageNotUploaded");
    const google = await call("updateProfile", { ...profile, avatarUrl: "https://lh3.googleusercontent.com/a/abc=s96-c" }, { token });
    assert.ok(google.data, JSON.stringify(google.error));
  });

  test("an outside avatar already stored is dropped on the next save instead of blocking it", async () => {
    const u = id("av");
    const token = await createTestUser(u, { profile: { avatarUrl: "https://evil.example/old.png" } });
    const res = await call("updateProfile", { ...profile, avatarUrl: "https://evil.example/old.png" }, { token });
    assert.ok(res.data, JSON.stringify(res.error));
    assert.equal((await db.doc(`users/${u}`).get()).data().avatarUrl, "");
  });

  test("a new profile takes the Auth photo only when it is a Google photo", async () => {
    const u = id("av");
    const token = await createTestUser(u);
    await db.doc(`users/${u}`).delete();
    await auth.updateUser(u, { photoURL: "https://evil.example/pixel.png", displayName: "New Student" });
    assert.ok((await call("initAccount", {}, { token })).data);
    const created = (await db.doc(`users/${u}`).get()).data();
    assert.equal(created.avatarUrl, "");
    assert.equal(created.fullName, "New Student");
  });

  test("a new avatar upload is checked before it's saved; no check, no save", async () => {
    const u = id("av");
    const token = await createTestUser(u);
    // The emulator has no classifier (an outage): an avatar is shown everywhere at once, so it waits.
    const outage = await call("updateProfile", { ...profile, avatarUrl: uploadUrl(u, "me.jpg") }, { token });
    assert.equal(outage.error?.status, "UNAVAILABLE", JSON.stringify(outage));
    assert.equal(outage.error?.details?.messageKey, "imageCheckUnavailable");
    const ok = await withCleanClassifier(() => call("updateProfile", { ...profile, avatarUrl: uploadUrl(u, "me2.jpg") }, { token }));
    assert.ok(ok.data, JSON.stringify(ok.error));
    assert.equal((await scanRef(u, "me2.jpg").get()).data()?.status, "clean");
    await scanRef(u, "bad.jpg").set({ status: "held", scores: {} });
    const held = await call("updateProfile", { ...profile, avatarUrl: uploadUrl(u, "bad.jpg") }, { token });
    assert.equal(held.error?.details?.messageKey, "imageFlagged");
  });

  test("post photos: refused when flagged, held for review when unchecked or borderline", async () => {
    const u = id("img");
    const token = await createTestUser(u);
    const post = (name) => call("createPost", { postType: "Moment", content: "Look", media: [{ url: uploadUrl(u, name), aspectRatio: "4:5" }] }, { token });

    await scanRef(u, "blocked.jpg").set({ status: "blocked", scores: {} });
    const blocked = await post("blocked.jpg");
    assert.equal(blocked.error?.details?.messageKey, "imageFlagged");

    const unchecked = await post("unchecked.jpg");
    assert.equal(unchecked.data?.quarantined, true, JSON.stringify(unchecked));

    await scanRef(u, "borderline.jpg").set({ status: "held", scores: {} });
    await scanRef(u, "clean.jpg").set({ status: "clean", scores: {} });
    const borderline = await withCleanClassifier(() => post("borderline.jpg"));
    assert.equal(borderline.data?.quarantined, true);
    const clean = await withCleanClassifier(() => post("clean.jpg"));
    assert.equal(clean.data?.quarantined, false, JSON.stringify(clean));
  });
});

// ---------------------------------------------------------------------------------------
describe("IDs from the app never point into another path", () => {
  test("following an ID with a slash in it is refused and writes nothing", async () => {
    const victim = id("v");
    await createTestUser(victim);
    const u = id("f");
    const token = await createTestUser(u);
    const res = await call("toggleFollow", { targetType: "user", targetId: `${victim}/private/account` }, { token });
    assert.equal(res.error?.status, "INVALID_ARGUMENT");
    assert.equal((await db.doc(`users/${victim}/private/account`).get()).data().followersCount, undefined);
    assert.equal((await call("getWaitlistPositions", { eventIds: ["a/attendees/b"] }, { token })).error?.status, "INVALID_ARGUMENT");
  });
});

describe("event recaps wait for the safety check", () => {
  test("with the classifier unavailable, a recap isn't published; the Leader is asked to try again", async () => {
    const leader = id("leader");
    const token = await createTestUser(leader);
    const projectId = await makeProject(leader);
    const eventId = await makeEvent(projectId, {
      status: "Completed", startDateTime: Timestamp.fromMillis(Date.now() - 3 * HOUR), endDateTime: Timestamp.fromMillis(Date.now() - HOUR),
    });
    const res = await call("saveEventReport", { eventId, text: "It went well." }, { token });
    assert.equal(res.error?.status, "UNAVAILABLE", JSON.stringify(res));
    assert.equal(res.error?.details?.messageKey, "textCheckUnavailable");
    assert.equal((await eventDoc(eventId)).report, undefined);
  });
});

// ---------------------------------------------------------------------------------------
describe("a confirmed email is needed to write what others see", () => {
  test("an unconfirmed account can't post, reply or apply; it can still set up its profile", async () => {
    const u = id("unv");
    const token = await createTestUser(u, { emailVerified: false });
    for (const [name, data] of [
      ["createPost", { postType: "Moment", content: "Hello" }],
      ["createComment", { postId: "anything", content: "Hi" }],
      ["joinProject", { projectId: "anything" }],
    ]) {
      const res = await call(name, data, { token });
      assert.equal(res.error?.status, "PERMISSION_DENIED", `${name}: ${JSON.stringify(res)}`);
      assert.equal(res.error?.details?.messageKey, "verifyEmailFirst", name);
    }
    const profile = await call("updateProfile", { fullName: "New Student", bio: "", skills: [], languages: [] }, { token });
    assert.ok(profile.data, JSON.stringify(profile.error));
  });

  test("right after confirming, the old sign-in token works too (the Auth record is checked)", async () => {
    const u = id("unv");
    const token = await createTestUser(u, { emailVerified: false });
    await auth.updateUser(u, { emailVerified: true });
    const res = await withCleanClassifier(() => call("createPost", { postType: "Moment", content: "Now I can post" }, { token }));
    assert.ok(res.data, JSON.stringify(res.error));
  });
});

// ---------------------------------------------------------------------------------------
describe("people: privacy, contacts, blocking and the people finder", () => {
  const profile = { fullName: "Pat", bio: "", intendedMajor: "", dreamUniversity: "", skills: [], languages: [] };
  const rel = async (token, uid) => (await call("getRelationship", { uid }, { token })).data;

  test("links are private by default; privacy settings decide what the public profile shows", async () => {
    const u = id("priv");
    const token = await createTestUser(u);
    const saved = await call("updateProfile", { ...profile, externalLinks: { telegram: "pat_tg" }, goals: ["teammates", "cofounder"] }, { token });
    assert.ok(saved.data, JSON.stringify(saved.error));
    let pub = (await db.doc(`users/${u}`).get()).data();
    assert.deepEqual(pub.externalLinks, {}, "contacts-only by default: nothing on the public profile");
    assert.equal(pub.hasLinks, true);
    assert.deepEqual(pub.goals, ["teammates", "cofounder"]);
    assert.equal((await db.doc(`users/${u}/private/account`).get()).data().externalLinks.telegram, "pat_tg");

    const res = await call("updatePrivacy", { links: "everyone", discoverable: false, showCity: false, contactRequests: "everyone" }, { token });
    assert.ok(res.data, JSON.stringify(res.error));
    pub = (await db.doc(`users/${u}`).get()).data();
    assert.equal(pub.externalLinks.telegram, "pat_tg");
    assert.equal(pub.isDiscoverable, false);
    const badGoal = await call("updateProfile", { ...profile, goals: ["fame"] }, { token });
    assert.equal(badGoal.error?.status, "INVALID_ARGUMENT");
  });

  test("a contact request: the other student accepts, and only then are links visible", async () => {
    const a = id("ca"); const b = id("cb");
    const [ta, tb] = await Promise.all([createTestUser(a), createTestUser(b)]);
    assert.ok((await call("updateProfile", { ...profile, externalLinks: { telegram: "bee" } }, { token: tb })).data);
    assert.deepEqual((await rel(ta, b)).links, {}, "not contacts yet");

    const sent = await call("sendContactRequest", { to: b, message: "Want to build a robot together?" }, { token: ta });
    assert.ok(sent.data, JSON.stringify(sent.error));
    assert.equal((await call("sendContactRequest", { to: b }, { token: ta })).error?.details?.messageKey, "contactRequestPending");
    assert.equal((await call("sendContactRequest", { to: a }, { token: tb })).error?.details?.messageKey, "contactRequestWaiting");
    const notes = await db.collection("notifications").where("receiverId", "==", b).where("type", "==", "ContactRequest").get();
    assert.equal(notes.size, 1);
    const seen = await rel(tb, a);
    assert.equal(seen.request, "received");
    assert.equal(seen.receivedMessage, "Want to build a robot together?");

    assert.ok((await call("respondContactRequest", { from: a, accept: true }, { token: tb })).data);
    assert.ok((await db.doc(`users/${a}/connections/${b}`).get()).exists);
    assert.ok((await db.doc(`users/${b}/connections/${a}`).get()).exists);
    const now = await rel(ta, b);
    assert.equal(now.contact, true);
    assert.equal(now.links.telegram, "bee");
    const list = (await call("listContacts", {}, { token: ta })).data;
    assert.equal(list.contacts[0].uid, b);
    assert.equal(list.contacts[0].links.telegram, "bee");
    assert.equal((await call("sendContactRequest", { to: b }, { token: ta })).error?.details?.messageKey, "alreadyContacts");
  });

  test("declined requests wait 30 days; students can turn requests off", async () => {
    const a = id("cd"); const b = id("ce"); const c = id("cf");
    const [ta, tb, tc] = await Promise.all([createTestUser(a), createTestUser(b), createTestUser(c)]);
    assert.ok((await call("sendContactRequest", { to: b }, { token: ta })).data);
    assert.ok((await call("respondContactRequest", { from: a, accept: false }, { token: tb })).data);
    assert.equal((await call("sendContactRequest", { to: b }, { token: ta })).error?.details?.messageKey, "contactRequestWait");
    assert.ok((await call("updatePrivacy", { links: "connections", discoverable: true, showCity: false, contactRequests: "nobody" }, { token: tb })).data);
    assert.equal((await call("sendContactRequest", { to: b }, { token: tc })).error?.details?.messageKey, "contactRequestsOff");
  });

  test("blocking ends contacts and follows, hides the profile and stops follows, requests and mentions", async () => {
    const a = id("ba"); const b = id("bb");
    const [ta, tb] = await Promise.all([createTestUser(a), createTestUser(b)]);
    await db.doc(`usernames/${a}`).set({ uid: a });
    assert.ok((await call("toggleFollow", { targetType: "user", targetId: a }, { token: tb })).data?.following);
    assert.ok((await call("sendContactRequest", { to: b }, { token: ta })).data);
    assert.ok((await call("respondContactRequest", { from: a, accept: true }, { token: tb })).data);

    const blocked = await call("blockUser", { uid: b }, { token: ta });
    assert.ok(blocked.data, JSON.stringify(blocked.error));
    assert.equal((await db.doc(`users/${a}/connections/${b}`).get()).exists, false);
    assert.equal((await db.doc(`users/${b}/following/user_${a}`).get()).exists, false);
    assert.equal((await db.doc(`users/${a}`).get()).data().followersCount, 0);
    assert.equal((await rel(tb, a)).unavailable, true, "the blocked student can't see the profile");
    assert.equal((await rel(ta, b)).blocked, true);
    assert.equal((await call("toggleFollow", { targetType: "user", targetId: a }, { token: tb })).error?.details?.messageKey, "followUnavailable");
    assert.equal((await call("sendContactRequest", { to: a }, { token: tb })).error?.details?.messageKey, "contactUnavailable");
    const post = await withCleanClassifier(() => call("createPost", { postType: "Moment", content: `Hi @${a}` }, { token: tb }));
    assert.ok(post.data, JSON.stringify(post.error));
    const mentions = await db.collection("notifications").where("receiverId", "==", a).where("type", "==", "Mention").get();
    assert.equal(mentions.size, 0, "a blocked student's mention doesn't notify");

    assert.ok((await call("unblockUser", { uid: b }, { token: ta })).data);
    assert.ok((await call("toggleFollow", { targetType: "user", targetId: a }, { token: tb })).data?.following);
  });

  test("the people finder filters, and leaves out hidden and blocked students", async () => {
    const me = id("pf");
    const token = await createTestUser(me);
    const skill = `Skill${seq}`;
    const fit = id("pfit"); const hidden = id("phid"); const blockedOne = id("pblk"); const other = id("poth");
    await Promise.all([
      createTestUser(fit, { profile: { skills: [skill], goals: ["teammates"], place: { country: "UZ", city: "Tashkent" }, profileCompletion: 80 } }),
      createTestUser(hidden, { profile: { skills: [skill], isDiscoverable: false } }),
      createTestUser(blockedOne, { profile: { skills: [skill] } }),
      createTestUser(other, { profile: { skills: ["Other"] } }),
    ]);
    assert.ok((await call("blockUser", { uid: blockedOne }, { token })).data);
    const res = await call("findPeople", { skill }, { token });
    assert.ok(res.data, JSON.stringify(res.error));
    assert.deepEqual(res.data.people.map((p) => p.uid), [fit]);
    assert.equal(res.data.people[0].relation, "none");
    assert.deepEqual((await call("findPeople", { skill, goal: "cofounder" }, { token })).data.people, []);
    assert.equal((await call("findPeople", { skill, country: "UZ", city: "tashkent" }, { token })).data.people.length, 1);

    // The blocked student doesn't find me either.
    const tb = await signIn(blockedOne);
    await db.doc(`users/${me}`).update({ skills: [skill] });
    assert.ok(!(await call("findPeople", { skill }, { token: tb })).data.people.some((p) => p.uid === me));
  });

  test("an accepted Collab applicant and the author become contacts", async () => {
    const author = id("cola"); const applicant = id("colb");
    const [ta] = await Promise.all([createTestUser(author), createTestUser(applicant)]);
    const postId = id("colpost");
    await db.doc(`posts/${postId}`).set({ postType: "Collab", authorId: author, collabStatus: "Open", isDeleted: false, isQuarantined: false, title: "Team" });
    await db.doc(`posts/${postId}/applicants/${applicant}`).set({ userId: applicant, status: "Pending", pitch: "me" });
    const res = await call("decideCollabApplicant", { postId, applicantId: applicant, decision: "Accepted" }, { token: ta });
    assert.ok(res.data, JSON.stringify(res.error));
    assert.equal((await db.doc(`users/${author}/connections/${applicant}`).get()).data()?.via, "collab");
    assert.ok((await db.doc(`users/${applicant}/connections/${author}`).get()).exists);
  });
});

// ---------------------------------------------------------------------------------------
describe("event extras: +1 guests, deadline, who's going, teams", () => {
  async function students(n) {
    const uids = Array.from({ length: n }, () => id("st"));
    const tokens = await Promise.all(uids.map((u) => createTestUser(u)));
    // Username claims, so captains can invite them by @username.
    await Promise.all(uids.map((u) => db.doc(`usernames/${u}`).set({ uid: u })));
    return uids.map((uid, i) => ({ uid, token: tokens[i] }));
  }

  test("a +1 takes a second spot, needs room for both, and leaving frees both to the waitlist", async () => {
    const leader = id("lead");
    await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader), { capacity: 3, allowGuests: true });
    const [a, b, c, d] = await students(4);

    const withGuest = await call("joinEvent", { eventId, guest: { name: "Aziz K.", from: "School 84" } }, { token: a.token });
    assert.equal(withGuest.data?.status, "registered", JSON.stringify(withGuest.error));
    assert.deepEqual((await attendee(eventId, a.uid)).guest, { name: "Aziz K.", from: "School 84" });
    assert.equal((await eventDoc(eventId)).registeredCount, 2);

    // One spot left: no room for b's guest, but b can come alone.
    assert.equal((await call("joinEvent", { eventId, guest: { name: "X" } }, { token: b.token })).error?.details?.messageKey, "guestNoRoom");
    assert.equal((await call("joinEvent", { eventId }, { token: b.token })).data?.status, "registered");
    assert.equal((await call("joinEvent", { eventId }, { token: c.token })).data?.status, "waitlisted");
    assert.equal((await call("joinEvent", { eventId }, { token: d.token })).data?.status, "waitlisted");

    assert.ok((await call("leaveEvent", { eventId }, { token: a.token })).data);
    assert.equal((await attendee(eventId, c.uid)).status, "Registered");
    assert.equal((await attendee(eventId, d.uid)).status, "Registered");
    const e = await eventDoc(eventId);
    assert.equal(e.registeredCount, 3);
    assert.equal(e.waitlistCount, 0);
  });

  test("guests only where the host allows them; removing a guest promotes the waitlist", async () => {
    const leader = id("lead");
    await createTestUser(leader);
    const projectId = await makeProject(leader);
    const closed = await makeEvent(projectId, { capacity: 5 });
    const [a, b] = await students(2);
    assert.equal((await call("joinEvent", { eventId: closed, guest: { name: "Y" } }, { token: a.token })).error?.details?.messageKey, "guestsNotAllowed");

    const eventId = await makeEvent(projectId, { capacity: 2, allowGuests: true });
    assert.ok((await call("joinEvent", { eventId }, { token: a.token })).data);
    assert.ok((await call("setEventGuest", { eventId, guest: { name: "Guest", from: "" } }, { token: a.token })).data);
    assert.equal((await eventDoc(eventId)).registeredCount, 2);
    assert.equal((await call("joinEvent", { eventId }, { token: b.token })).data?.status, "waitlisted");
    assert.ok((await call("setEventGuest", { eventId, guest: null }, { token: a.token })).data);
    assert.equal((await attendee(eventId, a.uid)).spots, 1);
    assert.equal((await attendee(eventId, b.uid)).status, "Registered");
    assert.equal((await eventDoc(eventId)).registeredCount, 2);
  });

  test("registration closes at the host's deadline", async () => {
    const leader = id("lead");
    await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader), { registrationClosesAt: Timestamp.fromMillis(Date.now() - 60e3) });
    const [a] = await students(1);
    assert.equal((await call("joinEvent", { eventId }, { token: a.token })).error?.details?.messageKey, "registrationDeadlinePassed");
  });

  test("who's going: contacts and follows, as each one's setting allows; never the blocked", async () => {
    const leader = id("lead");
    await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader), { capacity: 10 });
    const [me, contact, followed, hidden, blocker] = await students(5);
    for (const other of [contact, hidden, blocker]) {
      await db.doc(`users/${me.uid}/connections/${other.uid}`).set({ uid: other.uid, via: "request" });
      await db.doc(`users/${other.uid}/connections/${me.uid}`).set({ uid: me.uid, via: "request" });
    }
    await db.doc(`users/${me.uid}/following/user_${followed.uid}`).set({ targetType: "user", targetId: followed.uid });
    await db.doc(`users/${hidden.uid}/private/account`).set({ privacy: { showGoing: "nobody" } }, { merge: true });
    await db.doc(`users/${blocker.uid}/blocks/${me.uid}`).set({ blockedUid: me.uid });
    for (const s of [contact, followed, hidden, blocker]) assert.ok((await call("joinEvent", { eventId }, { token: s.token })).data);

    // Followed (not a contact) with the default "connections": not shown.
    let res = await call("getEventGoing", { eventId }, { token: me.token });
    assert.deepEqual(res.data?.friends.map((f) => f.uid), [contact.uid], JSON.stringify(res.error));
    await db.doc(`users/${followed.uid}/private/account`).set({ privacy: { showGoing: "everyone" } }, { merge: true });
    res = await call("getEventGoing", { eventId }, { token: me.token });
    assert.deepEqual(res.data?.friends.map((f) => f.uid), [contact.uid, followed.uid]);
    assert.equal(res.data?.friendsCount, 2);
  });

  test("teams: create, invite, accept, register (tickets for all), leave, disband", async () => {
    const leader = id("lead");
    await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader), { capacity: null, team: { min: 2, max: 3, maxTeams: 1 } });
    const [cap, p1, p2, solo] = await students(4);

    assert.equal((await call("joinEvent", { eventId }, { token: solo.token })).error?.details?.messageKey, "teamEventUseTeams");
    const created = await call("eventTeam", { eventId, action: "create", name: "Net Ninjas" }, { token: cap.token });
    const teamId = created.data?.teamId;
    assert.ok(teamId, JSON.stringify(created.error));
    assert.equal((await call("eventTeam", { eventId, action: "create", name: "Again" }, { token: cap.token })).error?.details?.messageKey, "alreadyOnTeam");

    // Only the captain invites; too few players can't register.
    assert.equal((await call("eventTeam", { eventId, action: "invite", teamId, username: p2.uid }, { token: p1.token })).error?.details?.messageKey, "teamCaptainOnly");
    assert.equal((await call("eventTeam", { eventId, action: "register", teamId }, { token: cap.token })).error?.details?.messageKey, "teamTooSmall");
    assert.ok((await call("eventTeam", { eventId, action: "invite", teamId, username: p1.uid }, { token: cap.token })).data);
    assert.ok((await call("eventTeam", { eventId, action: "answer", teamId, accept: true }, { token: p1.token })).data);

    const reg = await call("eventTeam", { eventId, action: "register", teamId }, { token: cap.token });
    assert.ok(reg.data, JSON.stringify(reg.error));
    for (const u of [cap.uid, p1.uid]) {
      const a = await attendee(eventId, u);
      assert.equal(a.status, "Registered");
      assert.equal(a.teamId, teamId);
      assert.ok(a.ticketId);
    }
    let e = await eventDoc(eventId);
    assert.equal(e.teamCount, 1);
    assert.equal(e.registeredCount, 2);

    // Joining a registered team comes with a ticket; team members leave through the team.
    assert.ok((await call("eventTeam", { eventId, action: "invite", teamId, username: p2.uid }, { token: cap.token })).data);
    assert.ok((await call("eventTeam", { eventId, action: "answer", teamId, accept: true }, { token: p2.token })).data);
    assert.equal((await attendee(eventId, p2.uid)).teamId, teamId);
    assert.equal((await call("leaveEvent", { eventId }, { token: p2.token })).error?.details?.messageKey, "leaveViaTeam");
    assert.ok((await call("eventTeam", { eventId, action: "remove", teamId }, { token: p2.token })).data);
    assert.equal(await attendee(eventId, p2.uid), undefined);
    assert.equal((await eventDoc(eventId)).registeredCount, 2);

    // maxTeams is 1: a second team can't register.
    const t2 = (await call("eventTeam", { eventId, action: "create", name: "Second" }, { token: solo.token })).data?.teamId;
    assert.ok((await call("eventTeam", { eventId, action: "invite", teamId: t2, username: p2.uid }, { token: solo.token })).data);
    assert.ok((await call("eventTeam", { eventId, action: "answer", teamId: t2, accept: true }, { token: p2.token })).data);
    assert.equal((await call("eventTeam", { eventId, action: "register", teamId: t2 }, { token: solo.token })).error?.details?.messageKey, "teamsFull");

    // Disbanding removes the tickets and frees the team spot.
    assert.ok((await call("eventTeam", { eventId, action: "disband", teamId }, { token: cap.token })).data);
    assert.equal(await attendee(eventId, cap.uid), undefined);
    e = await eventDoc(eventId);
    assert.equal(e.teamCount, 0);
    assert.equal(e.registeredCount, 0);
    assert.ok((await call("eventTeam", { eventId, action: "register", teamId: t2 }, { token: solo.token })).data);
  });

  test("a blocked student can't be invited", async () => {
    const leader = id("lead");
    await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader), { capacity: null, team: { min: 2, max: 4, maxTeams: 5 } });
    const [cap, other] = await students(2);
    await db.doc(`users/${other.uid}/blocks/${cap.uid}`).set({ blockedUid: cap.uid });
    const teamId = (await call("eventTeam", { eventId, action: "create", name: "Blockers" }, { token: cap.token })).data?.teamId;
    assert.equal((await call("eventTeam", { eventId, action: "invite", teamId, username: other.uid }, { token: cap.token })).error?.details?.messageKey, "playerNotFound");
  });
});

// ---------------------------------------------------------------------------------------
describe("perks: activity record, event albums, SAT study partners, bot /events", () => {
  const upload = (uid, n) => `https://firebasestorage.googleapis.com/v0/b/demo-super.appspot.com/o/uploads%2F${uid}%2F${n}.jpg?alt=media`;
  const pastEvent = (projectId, over = {}) => makeEvent(projectId, {
    startDateTime: Timestamp.fromMillis(Date.now() - 5 * HOUR), endDateTime: Timestamp.fromMillis(Date.now() - 2 * HOUR),
    status: "Completed", organizerName: "Robotics Club", checkedInCount: 7, ...over,
  });

  test("the activity record lists only verified activity: check-ins (with hours), held events of led projects, projects", async () => {
    const leader = id("lead");
    const leaderToken = await createTestUser(leader);
    const projectId = await makeProject(leader);
    const held = await pastEvent(projectId);
    const cancelled = await pastEvent(projectId, { status: "Cancelled" });
    const me = id("st");
    const token = await createTestUser(me);
    await db.doc(`events/${held}/attendees/${me}`).set({ userId: me, status: "CheckedIn", ticketId: "t1" });
    await db.doc(`events/${cancelled}/attendees/${me}`).set({ userId: me, status: "CheckedIn", ticketId: "t2" });
    const registeredOnly = await pastEvent(projectId);
    await db.doc(`events/${registeredOnly}/attendees/${me}`).set({ userId: me, status: "Registered", ticketId: "t3" });

    const mine = await call("getActivityRecord", {}, { token });
    assert.ok(mine.data, JSON.stringify(mine.error));
    assert.deepEqual(mine.data.attended.map((e) => e.eventId), [held]);
    assert.equal(mine.data.attended[0].hours, 3);
    assert.equal(mine.data.totals.eventsOrganized, 0);

    const lead = (await call("getActivityRecord", {}, { token: leaderToken })).data;
    assert.ok(lead.organized.some((e) => e.eventId === held && e.checkedIn === 7));
    assert.equal(lead.organized.some((e) => e.eventId === cancelled), false);
    assert.equal(lead.projects[0].role, "Leader");
    assert.equal(lead.totals.peopleReached >= 7, true);
  });

  test("event albums: only checked-in people and organizers add photos, after the start; uploader or organizer removes", async () => {
    const leader = id("lead");
    const leaderToken = await createTestUser(leader);
    const projectId = await makeProject(leader);
    const eventId = await pastEvent(projectId);
    const future = await makeEvent(projectId);
    const [guest, outsider] = [id("st"), id("st")];
    const guestToken = await createTestUser(guest);
    const outsiderToken = await createTestUser(outsider);
    await db.doc(`events/${eventId}/attendees/${guest}`).set({ userId: guest, status: "CheckedIn", ticketId: "t" });

    assert.equal((await call("addEventPhoto", { eventId, url: upload(outsider, 1) }, { token: outsiderToken })).error?.details?.messageKey, "photosCheckedInOnly");
    assert.equal((await call("addEventPhoto", { eventId: future, url: upload(leader, 1) }, { token: leaderToken })).error?.details?.messageKey, "photosAfterStart");
    const added = await withCleanClassifier(() => call("addEventPhoto", { eventId, url: upload(guest, 1) }, { token: guestToken }));
    assert.ok(added.data?.photoId, JSON.stringify(added.error));
    const photo = (await db.doc(`events/${eventId}/photos/${added.data.photoId}`).get()).data();
    assert.equal(photo.uid, guest);

    assert.equal((await call("deleteEventPhoto", { eventId, photoId: added.data.photoId }, { token: outsiderToken })).error?.details?.messageKey, "photoNotYours");
    assert.ok((await call("deleteEventPhoto", { eventId, photoId: added.data.photoId }, { token: leaderToken })).data);
    assert.equal((await db.doc(`events/${eventId}/photos/${added.data.photoId}`).get()).exists, false);
  });

  test("SAT month: saved on the profile, and the people finder matches the same month", async () => {
    const [a, b] = [id("sat"), id("sat")];
    const ta = await createTestUser(a, { profile: { isDiscoverable: true } });
    await createTestUser(b, { profile: { isDiscoverable: true, satMonth: "2099-01" } });
    const now = new Date();
    const month = `${now.getUTCFullYear() + 1}-03`;
    const profile = { fullName: a, bio: "", skills: [], languages: [] };
    assert.equal((await call("updateProfile", { ...profile, satMonth: "2001-01" }, { token: ta })).error?.details?.messageKey, "satMonthInvalid");
    assert.ok((await withCleanClassifier(() => call("updateProfile", { ...profile, satMonth: month }, { token: ta }))).data);
    assert.equal((await db.doc(`users/${a}`).get()).data().satMonth, month);
    await db.doc(`users/${b}`).update({ satMonth: month });
    const found = await call("findPeople", { satMonth: month }, { token: ta });
    assert.ok(found.data, JSON.stringify(found.error));
    assert.ok(found.data.people.some((p) => p.uid === b && p.satMonth === month));
  });

  test("the bot answers /events (the emulator sends nothing, so it just must not fail)", async () => {
    const secret = createHmac("sha256", "emulator-placeholder").update("super-telegram-webhook").digest("hex");
    const status = await postTelegramUpdate({ update_id: 991, message: { message_id: 1, chat: { id: 991, type: "private" }, from: { language_code: "uz" }, text: "/events" } }, secret);
    assert.equal(status, 200);
  });
});

// ---------------------------------------------------------------------------------------
describe("branches and grade", () => {
  const profile = (name) => ({ fullName: name, bio: "", skills: [], languages: [] });

  test("students set a branch and a student grade; Staff and Mentor only come from an admin", async () => {
    const u = id("br");
    const token = await createTestUser(u, { profile: { isDiscoverable: true } });
    assert.equal((await call("updateProfile", { ...profile(u), branch: "Nowhere" }, { token })).error?.details?.messageKey, "branchInvalid");
    assert.equal((await call("updateProfile", { ...profile(u), grade: "staff" }, { token })).error?.details?.messageKey, "gradeInvalid");
    const ok = await withCleanClassifier(() => call("updateProfile", { ...profile(u), branch: "Drujba", grade: "11" }, { token }));
    assert.ok(ok.data, JSON.stringify(ok.error));
    let p = (await db.doc(`users/${u}`).get()).data();
    assert.equal(p.branch, "Drujba");
    assert.equal(p.grade, "11");

    assert.equal((await call("adminSetGrade", { uid: u, grade: "staff" }, { token })).error?.status, "PERMISSION_DENIED");
    const admin = await createTestUser(id("admin"), { claims: { role: "SuperAdmin" } });
    assert.ok((await call("adminSetGrade", { uid: u, grade: "staff" }, { token: admin })).data);
    await withCleanClassifier(() => call("updateProfile", { ...profile(u), grade: "10" }, { token }));
    p = (await db.doc(`users/${u}`).get()).data();
    assert.equal(p.grade, "staff", "an admin-set grade stays");
  });

  test("the people finder filters by branch and grade", async () => {
    const [a, b, c] = [id("pf"), id("pf"), id("pf")];
    const ta = await createTestUser(a, { profile: { isDiscoverable: true } });
    await createTestUser(b, { profile: { isDiscoverable: true, branch: "Andijan", grade: "10" } });
    await createTestUser(c, { profile: { isDiscoverable: true, branch: "Andijan", grade: "11" } });
    const res = await call("findPeople", { branch: "Andijan", grade: "10" }, { token: ta });
    assert.ok(res.data, JSON.stringify(res.error));
    const ids = res.data.people.map((p) => p.uid);
    assert.ok(ids.includes(b));
    assert.equal(ids.includes(c), false);
    assert.equal(res.data.people.find((p) => p.uid === b).branch, "Andijan");
  });

  test("events can be tied to a branch (in person only)", async () => {
    const leader = id("lead");
    const token = await createTestUser(leader);
    const projectId = await makeProject(leader);
    const form = {
      projectId, title: "Branch night", category: "Tech", description: "At Drujba.", coverImageUrl: "",
      locationType: "Physical", location: "Room 3", country: "UZ", city: "Tashkent", tags: [], capacity: 20,
      startDateTime: Date.now() + 48 * HOUR, endDateTime: Date.now() + 50 * HOUR,
    };
    assert.equal((await withCleanClassifier(() => call("submitEvent", { ...form, branch: "Nowhere" }, { token }))).error?.details?.messageKey, "branchInvalid");
    const res = await withCleanClassifier(() => call("submitEvent", { ...form, branch: "Drujba" }, { token }));
    assert.ok(res.data?.eventId, JSON.stringify(res.error));
    assert.equal((await db.doc(`events/${res.data.eventId}`).get()).data().branch, "Drujba");
  });
});

// ---------------------------------------------------------------------------------------
describe("clubs: groups and official clubs, joining, officers", () => {
  const club = (over = {}) => ({ name: `Club ${id("c")}`, category: "Tech", description: "We build things.", logoUrl: "", socialLinks: [], ...over });
  const eventForm = (projectId) => ({
    projectId, title: "Club night", category: "Tech", description: "Come along.", coverImageUrl: "",
    locationType: "Physical", location: "Room 3", country: "UZ", city: "Tashkent", tags: [], capacity: 20,
    startDateTime: Date.now() + 48 * HOUR, endDateTime: Date.now() + 50 * HOUR,
  });

  test("a student group is live at once and its events wait for SU; an official club's events go live", async () => {
    const u = id("pres");
    const token = await createTestUser(u);
    const group = await withCleanClassifier(() => call("submitProject", club({ clubType: "group", adminPitch: "" }), { token }));
    assert.ok(group.data?.live, JSON.stringify(group.error));
    const g = (await db.doc(`projects/${group.data.projectId}`).get()).data();
    assert.equal(g.approvalStatus, "Approved");
    assert.equal(g.clubType, "group");
    assert.equal((await db.doc(`projects/${group.data.projectId}/members/${u}`).get()).data().officerTitle, "President");
    const groupEvent = await withCleanClassifier(() => call("submitEvent", eventForm(group.data.projectId), { token }));
    assert.equal((await db.doc(`events/${groupEvent.data.eventId}`).get()).data().approvalStatus, "Pending");

    const official = await withCleanClassifier(() => call("submitProject", club({ clubType: "official", adminPitch: "We meet weekly." }), { token }));
    assert.equal((await db.doc(`projects/${official.data.projectId}`).get()).data().approvalStatus, "Pending");
    const live = await makeProject(u, { clubType: "official" });
    const officialEvent = await withCleanClassifier(() => call("submitEvent", eventForm(live), { token }));
    assert.equal((await db.doc(`events/${officialEvent.data.eventId}`).get()).data().approvalStatus, "Approved");
  });

  test("join settings: open joins at once, invite only refuses, approve asks the club's questions", async () => {
    const leader = id("lead");
    await createTestUser(leader);
    const open = await makeProject(leader, { joinPolicy: "open" });
    const invite = await makeProject(leader, { joinPolicy: "invite" });
    const approve = await makeProject(leader, { joinPolicy: "approve", joinQuestions: ["Why join?"] });
    const s = id("st");
    const token = await createTestUser(s);
    assert.equal((await call("joinProject", { projectId: open }, { token })).data?.status, "Joined");
    assert.equal((await db.doc(`projects/${open}/members/${s}`).get()).data().role, "Member");
    assert.equal((await call("joinProject", { projectId: invite }, { token })).error?.details?.messageKey, "clubInviteOnly");
    const asked = await withCleanClassifier(() => call("joinProject", { projectId: approve, answers: ["I love robots"] }, { token }));
    assert.equal(asked.data?.status, "Pending");
    assert.deepEqual((await db.doc(`projects/${approve}/applicants/${s}`).get()).data().answers, ["I love robots"]);
  });

  test("only the President adds, retitles and removes officers, and hands the presidency on", async () => {
    const [p, o, m] = [id("p"), id("o"), id("m")];
    const [tp, to] = await Promise.all([createTestUser(p), createTestUser(o), createTestUser(m)]);
    const projectId = await makeProject(p);
    await db.doc(`projects/${projectId}/members/${p}`).update({ officerTitle: "President" });
    await db.doc(`projects/${projectId}/members/${o}`).set({ userId: o, projectId, role: "Leader", officerTitle: "Officer" });
    await db.doc(`projects/${projectId}/members/${m}`).set({ userId: m, projectId, role: "Member" });

    assert.equal((await call("updateMember", { projectId, memberId: m, action: "promote" }, { token: to })).error?.details?.messageKey, "presidentOnly");
    assert.ok((await call("updateMember", { projectId, memberId: o, action: "setOfficerTitle", roleTitle: "Treasurer" }, { token: tp })).data);
    assert.equal((await db.doc(`projects/${projectId}/members/${o}`).get()).data().officerTitle, "Treasurer");
    assert.ok((await call("updateMember", { projectId, memberId: m, action: "promote" }, { token: tp })).data);
    assert.equal((await db.doc(`projects/${projectId}/members/${m}`).get()).data().role, "Leader");
    assert.ok((await call("updateMember", { projectId, memberId: m, action: "demote" }, { token: tp })).data);
    assert.equal((await db.doc(`projects/${projectId}/members/${m}`).get()).data().role, "Member");
    assert.equal((await call("updateMember", { projectId, action: "stepDown" }, { token: tp })).error?.details?.messageKey, "presidentTransferFirst");
    assert.ok((await call("updateMember", { projectId, memberId: o, action: "transferLeadership" }, { token: tp })).data);
    assert.equal((await db.doc(`projects/${projectId}/members/${o}`).get()).data().officerTitle, "President");
    assert.equal((await db.doc(`projects/${projectId}/members/${p}`).get()).data().officerTitle, "Officer");
  });

  test("a student group asks to become official; an admin decides", async () => {
    const p = id("p");
    const tp = await createTestUser(p);
    const projectId = await makeProject(p, { clubType: "group" });
    const sent = await withCleanClassifier(() => call("requestOfficialClub", { projectId, pitch: "40 members, weekly meetings." }, { token: tp }));
    assert.equal(sent.data?.status, "Pending", JSON.stringify(sent.error));
    assert.equal((await call("requestOfficialClub", { projectId, pitch: "again" }, { token: tp })).error?.details?.messageKey, "officialRequestPending");
    const admin = await createTestUser(id("admin"), { claims: { role: "SuperAdmin" } });
    assert.ok((await call("adminDecideOfficialClub", { projectId, approve: true }, { token: admin })).data);
    const c = (await db.doc(`projects/${projectId}`).get()).data();
    assert.equal(c.clubType, "official");
    assert.equal(c.officialRequest.status, "Approved");
  });
});

// ---------------------------------------------------------------------------------------
describe("club standing: counted events and member attendance", () => {
  test("an event counts at the check-in threshold; officers see attendance; admins see every club", async () => {
    const adminToken = await createTestUser(id("admin"), { claims: { role: "SuperAdmin" } });
    // Rules are validated and stored on settings/global.
    const bad = await call("adminSetConfig", { key: "standing", value: { minCheckIns: 3, minimum: 3, good: 2, fallStart: "09-01", springStart: "02-01", springEnd: "06-30" } }, { token: adminToken });
    assert.equal(bad.error?.status, "INVALID_ARGUMENT", "good standing below the minimum is rejected");
    const badDates = await call("adminSetConfig", { key: "standing", value: { minCheckIns: 3, minimum: 1, good: 2, fallStart: "05-01", springStart: "02-01", springEnd: "06-30" } }, { token: adminToken });
    assert.equal(badDates.error?.status, "INVALID_ARGUMENT", "fall can't start before spring ends");
    const ok = await call("adminSetConfig", { key: "standing", value: { minCheckIns: 3, minimum: 1, good: 2, fallStart: "09-01", springStart: "02-01", springEnd: "06-30" } }, { token: adminToken });
    assert.ok(ok.data, JSON.stringify(ok.error));

    const leader = id("leader"); const leaderToken = await createTestUser(leader);
    const [a, b, c, outsider] = [id("m"), id("m"), id("m"), id("x")];
    const outsiderToken = await createTestUser(outsider);
    const projectId = await makeProject(leader, { memberCount: 4 });
    for (const m of [a, b, c]) await db.doc(`projects/${projectId}/members/${m}`).set({ userId: m, projectId, role: "Member" });
    const held = { status: "Completed", startDateTime: Timestamp.fromMillis(Date.now() - 3 * HOUR), endDateTime: Timestamp.fromMillis(Date.now() - HOUR) };
    const big = await makeEvent(projectId, { ...held, checkedInCount: 3 });
    const small = await makeEvent(projectId, { ...held, checkedInCount: 1 });
    await makeEvent(projectId, { checkedInCount: 9 }); // not held yet: ignored
    for (const m of [a, b, leader]) await db.doc(`events/${big}/attendees/${m}`).set({ userId: m, status: "CheckedIn" });
    await db.doc(`events/${small}/attendees/${a}`).set({ userId: a, status: "CheckedIn" });
    await db.doc(`events/${small}/attendees/${c}`).set({ userId: c, status: "Registered" });

    const denied = await call("getClubStanding", { projectId }, { token: outsiderToken });
    assert.equal(denied.error?.status, "PERMISSION_DENIED");

    const res = await call("getClubStanding", { projectId }, { token: leaderToken });
    assert.ok(res.data, JSON.stringify(res.error));
    assert.equal(res.data.events.length, 2);
    assert.equal(res.data.counted, 1);
    assert.equal(res.data.status, "minimum");
    assert.deepEqual(res.data.events.map((e) => e.counts).sort(), [false, true]);
    const byUid = Object.fromEntries(res.data.members.map((m) => [m.uid, m]));
    assert.equal(byUid[a].attended, 2);
    assert.equal(byUid[b].attended, 1);
    assert.equal(byUid[c].attended, 0, "registered but not checked in doesn't count");
    assert.equal(byUid[c].lastMs, null);
    assert.equal(byUid[leader].officerTitle, "President");

    const tracker = await call("adminClubTracker", {}, { token: adminToken });
    assert.ok(tracker.data, JSON.stringify(tracker.error));
    const row = tracker.data.clubs.find((x) => x.projectId === projectId);
    assert.equal(row.held, 2);
    assert.equal(row.counted, 1);
    assert.equal(row.checkIns, 4);
    const notAdmin = await call("adminClubTracker", {}, { token: leaderToken });
    assert.equal(notAdmin.error?.status, "PERMISSION_DENIED");
  });
});

// ---------------------------------------------------------------------------------------
describe("event wizard: series, co-hosts, registration types, door QR, fees, budgets", () => {
  const form = (projectId, extra = {}) => ({
    projectId, title: "Chess night", category: "Tech", description: "Weekly chess.", coverImageUrl: "",
    locationType: "Physical", location: "Room 3", country: "UZ", city: "Tashkent", tags: [], capacity: 20,
    startDateTime: Date.now() + 48 * HOUR, endDateTime: Date.now() + 50 * HOUR, ...extra,
  });

  test("a weekly series creates one event per week; co-hosts are notified and can see attendees", async () => {
    const leader = id("lead"); const token = await createTestUser(leader);
    const coLead = id("colead"); const coToken = await createTestUser(coLead);
    const outsiderToken = await createTestUser(id("x"));
    const projectId = await makeProject(leader, { name: "Chess Club" });
    const coHost = await makeProject(coLead, { name: "Math Club" });

    const self = await withCleanClassifier(() => call("submitEvent", form(projectId, { coHostIds: [projectId] }), { token }));
    assert.equal(self.error?.details?.messageKey, "coHostSelf");

    const res = await withCleanClassifier(() => call("submitEvent", form(projectId, {
      repeatWeeks: 3, coHostIds: [coHost], perks: ["Certificate", " "], faq: [{ q: "Beginners?", a: "Yes" }], languages: ["uz", "en"],
      audience: ["10", "11"], price: { amount: 20000, note: "pay at the door" },
    }), { token }));
    assert.ok(res.data?.eventIds, JSON.stringify(res.error));
    assert.equal(res.data.eventIds.length, 3);
    const events = await Promise.all(res.data.eventIds.map((e) => eventDoc(e)));
    assert.deepEqual(events.map((e) => e.seriesIndex), [1, 2, 3]);
    assert.ok(events.every((e) => e.seriesId === res.data.eventIds[0]));
    assert.equal(events[1].startDateTime.toMillis() - events[0].startDateTime.toMillis(), 7 * 24 * HOUR);
    assert.deepEqual(events[0].perks, ["Certificate"]);
    assert.deepEqual(events[0].price, { amount: 20000, note: "pay at the door" });
    const coNotes = await db.collection("notifications").where("receiverId", "==", coLead).where("type", "==", "CoHostAdded").get();
    assert.equal(coNotes.size, 1);

    const eventId = res.data.eventId;
    const student = id("s"); const studentToken = await createTestUser(student);
    assert.ok((await call("joinEvent", { eventId }, { token: studentToken })).data);
    const coView = await call("getEventAttendees", { eventId }, { token: coToken });
    assert.ok(coView.data, JSON.stringify(coView.error));
    assert.equal(coView.data.attendees.length, 1);
    assert.equal((await call("getEventAttendees", { eventId }, { token: outsiderToken })).error?.status, "PERMISSION_DENIED");

    const paid = await call("markAttendee", { eventId, userId: student, action: "paid" }, { token: coToken });
    assert.ok(paid.data, JSON.stringify(paid.error));
    assert.equal((await attendee(eventId, student)).paid, true);
  });

  test("drop-in, members-only, questions and apply-to-join", async () => {
    const leader = id("lead"); const token = await createTestUser(leader);
    const projectId = await makeProject(leader);
    const member = id("m"); const memberToken = await createTestUser(member);
    await db.doc(`projects/${projectId}/members/${member}`).set({ userId: member, projectId, role: "Member" });
    const other = id("o"); const otherToken = await createTestUser(other);

    const dropIn = await withCleanClassifier(() => call("submitEvent", form(projectId, { registrationType: "dropin", questions: ["Ignored?"] }), { token }));
    const dropInEvent = await eventDoc(dropIn.data.eventId);
    assert.deepEqual(dropInEvent.doorCheckIn, { enabled: true, fans: true });
    assert.deepEqual(dropInEvent.questions, []);
    assert.equal((await call("joinEvent", { eventId: dropIn.data.eventId }, { token: otherToken })).error?.details?.messageKey, "dropInNoRegistration");

    const members = await withCleanClassifier(() => call("submitEvent", form(projectId, { membersOnly: true, questions: ["Your level?"] }), { token }));
    const mid = members.data.eventId;
    assert.equal((await call("joinEvent", { eventId: mid, answers: ["Pro"] }, { token: otherToken })).error?.details?.messageKey, "membersOnlyEvent");
    assert.equal((await call("joinEvent", { eventId: mid }, { token: memberToken })).error?.details?.messageKey, "answersRequired");
    assert.equal((await call("joinEvent", { eventId: mid, answers: ["Beginner"] }, { token: memberToken })).data?.status, "registered");
    assert.deepEqual((await attendee(mid, member)).answers, ["Beginner"]);

    const apply = await withCleanClassifier(() => call("submitEvent", form(projectId, { registrationType: "apply", capacity: 1 }), { token }));
    const aid = apply.data.eventId;
    assert.equal((await call("joinEvent", { eventId: aid }, { token: otherToken })).data?.status, "applied");
    assert.equal((await eventDoc(aid)).registeredCount, 0);
    assert.equal((await eventDoc(aid)).appliedCount, 1);
    const accept = await call("decideEventApplication", { eventId: aid, userId: other, accept: true }, { token });
    assert.equal(accept.data?.result, "registered", JSON.stringify(accept.error));
    const a = await attendee(aid, other);
    assert.equal(a.status, "Registered");
    assert.ok(a.ticketId);
    assert.equal((await eventDoc(aid)).registeredCount, 1);
    // Full now: the next accepted request goes on the waitlist.
    assert.equal((await call("joinEvent", { eventId: aid }, { token: memberToken })).data?.status, "applied");
    assert.equal((await call("decideEventApplication", { eventId: aid, userId: member, accept: true }, { token })).data?.result, "waitlisted");
  });

  test("door QR: rotating code checks in registered students, fans only when allowed", async () => {
    const leader = id("lead"); const token = await createTestUser(leader);
    const projectId = await makeProject(leader);
    const now = Date.now();
    const live = { status: "Upcoming", startDateTime: Timestamp.fromMillis(now - 30 * 60_000), endDateTime: Timestamp.fromMillis(now + HOUR) };
    const eventId = await makeEvent(projectId, { ...live, capacity: 10, doorCheckIn: { enabled: true, fans: false } });
    const off = await makeEvent(projectId, { ...live });
    const [reg, walkIn] = [id("r"), id("w")];
    const [regToken, walkInToken] = await Promise.all([createTestUser(reg), createTestUser(walkIn)]);
    await db.doc(`events/${eventId}/attendees/${reg}`).set({ userId: reg, status: "Registered", ticketId: "t1" });

    assert.equal((await call("getDoorSecret", { eventId: off }, { token })).error?.details?.messageKey, "doorOff");
    assert.equal((await call("getDoorSecret", { eventId }, { token: regToken })).error?.status, "PERMISSION_DENIED");
    const { data } = await call("getDoorSecret", { eventId }, { token });
    const w = Math.floor(Date.now() / data.windowMs);
    const code = createHmac("sha256", data.secret).update(`${eventId}:${w}`).digest("base64url").slice(0, 12);

    assert.equal((await call("doorCheckIn", { eventId, code: "wrongwrong12", w }, { token: regToken })).error?.details?.messageKey, "doorCodeExpired");
    const old = createHmac("sha256", data.secret).update(`${eventId}:${w - 10}`).digest("base64url").slice(0, 12);
    assert.equal((await call("doorCheckIn", { eventId, code: old, w: w - 10 }, { token: regToken })).error?.details?.messageKey, "doorCodeExpired");
    assert.equal((await call("doorCheckIn", { eventId, code, w }, { token: regToken })).data?.result, "checkedIn");
    assert.equal((await call("doorCheckIn", { eventId, code, w }, { token: regToken })).data?.result, "duplicate");
    assert.equal((await call("doorCheckIn", { eventId, code, w }, { token: walkInToken })).error?.details?.messageKey, "doorNotRegistered");

    await db.doc(`events/${eventId}`).update({ doorCheckIn: { enabled: true, fans: true } });
    assert.equal((await call("doorCheckIn", { eventId, code, w }, { token: walkInToken })).data?.result, "checkedIn");
    assert.equal((await attendee(eventId, walkIn)).fan, true);
    assert.equal((await eventDoc(eventId)).checkedInCount, 2);
  });

  test("an official club's edit goes live right away", async () => {
    const leader = id("lead"); const token = await createTestUser(leader);
    const projectId = await makeProject(leader);
    const res = await withCleanClassifier(() => call("submitEvent", form(projectId), { token }));
    const edit = await withCleanClassifier(() => call("editEvent", { eventId: res.data.eventId, ...form(projectId), title: "Chess night: blitz" }, { token }));
    assert.equal(edit.data?.result, "updated", JSON.stringify(edit.error));
    assert.equal((await eventDoc(res.data.eventId)).title, "Chess night: blitz");
  });

  test("club budget lines go to SU Finance; decisions notify the officer", async () => {
    const leader = id("lead"); const token = await createTestUser(leader);
    const adminToken = await createTestUser(id("admin"), { claims: { role: "SuperAdmin" } });
    const memberToken = await createTestUser(id("m"));
    const projectId = await makeProject(leader, { name: "Volleyball" });
    const receipt = `https://firebasestorage.googleapis.com/v0/b/demo-super.appspot.com/o/receipts%2F${leader}%2Freceipt.jpg?alt=media`;
    // A receipt in the public uploads folder (or someone else's) is refused: receipts are private.
    const publicReceipt = `https://firebasestorage.googleapis.com/v0/b/demo-super.appspot.com/o/uploads%2F${leader}%2Freceipt.jpg?alt=media`;

    // Off until SU turns budgets on (Admin → Settings → Features).
    await db.doc("settings/global").set({ features: { budgets: false } }, { merge: true });
    assert.equal((await call("addBudgetLine", { projectId, kind: "request", title: "Prizes", amount: 1 }, { token })).error?.details?.messageKey, "budgetsOff");
    assert.ok((await call("adminSetConfig", { key: "features", value: { budgets: true } }, { token: adminToken })).data);

    const noReceipt = await withCleanClassifier(() => call("addBudgetLine", { projectId, kind: "expense", title: "Water", amount: 50000 }, { token }));
    assert.equal(noReceipt.error?.details?.messageKey, "receiptRequired");
    assert.equal((await call("addBudgetLine", { projectId, kind: "request", title: "Prizes", amount: 300000 }, { token: memberToken })).error?.status, "PERMISSION_DENIED");
    const req = await withCleanClassifier(() => call("addBudgetLine", { projectId, kind: "request", title: "Prizes", amount: 300000 }, { token }));
    assert.ok(req.data?.lineId, JSON.stringify(req.error));
    const leaked = await withCleanClassifier(() => call("addBudgetLine", { projectId, kind: "expense", title: "Water", amount: 50000, receiptUrl: publicReceipt }, { token }));
    assert.equal(leaked.error?.details?.messageKey, "imageNotUploaded");
    const exp = await withCleanClassifier(() => call("addBudgetLine", { projectId, kind: "expense", title: "Water", amount: 50000, receiptUrl: receipt }, { token }));
    assert.ok(exp.data?.lineId, JSON.stringify(exp.error));

    const queue = await call("adminBudgetQueue", {}, { token: adminToken });
    assert.ok(queue.data.lines.some((l) => l.id === req.data.lineId));
    assert.equal((await call("adminDecideBudgetLine", { lineId: exp.data.lineId, approve: false }, { token: adminToken })).error?.details?.messageKey, "budgetReasonRequired");
    assert.ok((await call("adminDecideBudgetLine", { lineId: req.data.lineId, approve: true, note: "Pick up on Friday" }, { token: adminToken })).data);
    assert.equal((await call("withdrawBudgetLine", { lineId: req.data.lineId }, { token })).error?.details?.messageKey, "budgetLineDecided");
    assert.ok((await call("withdrawBudgetLine", { lineId: exp.data.lineId }, { token })).data);

    const mine = await call("listClubBudget", { projectId }, { token });
    assert.deepEqual(mine.data.lines.map((l) => [l.title, l.status]), [["Prizes", "Approved"]]);
    const notes = await db.collection("notifications").where("receiverId", "==", leader).where("type", "==", "BudgetApproved").get();
    assert.equal(notes.size, 1);
  });
});

// ---------------------------------------------------------------------------------------
describe("settings: notifications in SUper and Telegram, quiet hours, weekly digest", () => {
  test("saves each kind per channel and checks the values", async () => {
    const uid = id("u"); const token = await createTestUser(uid);
    const bad = await call("updateNotificationSettings", { inApp: { nonsense: true }, telegram: {} }, { token });
    assert.equal(bad.error?.status, "INVALID_ARGUMENT");
    const badTime = await call("updateNotificationSettings", { inApp: {}, telegram: {}, quietHours: { enabled: true, from: "25:00", to: "08:00" } }, { token });
    assert.equal(badTime.error?.status, "INVALID_ARGUMENT");
    const ok = await call("updateNotificationSettings", {
      inApp: { comments: false }, telegram: { eventReminders: false }, quietHours: { enabled: true, from: "22:30", to: "07:00" }, weeklyDigest: false,
    }, { token });
    assert.ok(ok.data, JSON.stringify(ok.error));
    const a = (await db.doc(`users/${uid}/private/account`).get()).data();
    assert.equal(a.notificationPrefs.comments, false);
    assert.equal(a.notificationPrefs.mentions, true);
    assert.equal(a.telegramPrefs.eventReminders, false);
    assert.deepEqual(a.quietHours, { enabled: true, from: "22:30", to: "07:00" });
    assert.equal(a.weeklyDigest, false);
  });
});

// ---------------------------------------------------------------------------------------
describe("launch tools: sorting out clubs, feature switches", () => {
  test("admins set a club's kind and President; student groups can be made to wait for review", async () => {
    const adminToken = await createTestUser(id("admin"), { claims: { role: "SuperAdmin" } });
    const [a, b] = [id("a"), id("b")];
    const aToken = await createTestUser(a);
    await createTestUser(b);
    const projectId = await makeProject(a);
    await db.doc(`projects/${projectId}/members/${b}`).set({ userId: b, projectId, role: "Leader" });
    const outsider = id("o");
    await db.doc(`projects/${projectId}/members/${outsider}`).set({ userId: outsider, projectId, role: "Member" });

    assert.equal((await call("adminUpdateClub", { projectId, clubType: "group" }, { token: aToken })).error?.status, "PERMISSION_DENIED");
    assert.equal((await call("adminUpdateClub", { projectId, presidentId: outsider }, { token: adminToken })).error?.details?.messageKey, "officerTitleOfficersOnly");
    const ok = await call("adminUpdateClub", { projectId, clubType: "group", presidentId: b }, { token: adminToken });
    assert.ok(ok.data, JSON.stringify(ok.error));
    const club = (await db.doc(`projects/${projectId}`).get()).data();
    assert.equal(club.clubType, "group");
    assert.ok(club.adminCheckedAt);
    assert.equal((await db.doc(`projects/${projectId}/members/${b}`).get()).data().officerTitle, "President");
    assert.equal((await db.doc(`projects/${projectId}/members/${a}`).get()).data().officerTitle, "Officer");

    assert.ok((await call("adminSetConfig", { key: "features", value: { groupsNeedReview: true } }, { token: adminToken })).data);
    const res = await withCleanClassifier(() => call("submitProject", {
      name: "Chess Group", category: "Tech", description: "We play chess.", clubType: "group", joinPolicy: "open",
    }, { token: aToken }));
    assert.equal(res.data?.live, false, JSON.stringify(res.error));
    assert.equal((await db.doc(`projects/${res.data.projectId}`).get()).data().approvalStatus, "Pending");
    await call("adminSetConfig", { key: "features", value: {} }, { token: adminToken });
  });
});

// ---------------------------------------------------------------------------------------
describe("audit 2026-11 fixes", () => {
  test("hand check-in only during the check-in window; it's marked as manual", async () => {
    const leader = id("lead"); const token = await createTestUser(leader);
    const projectId = await makeProject(leader);
    const s = id("s"); await createTestUser(s);
    const later = await makeEvent(projectId); // starts in an hour: window open (2 h before)
    const past = await makeEvent(projectId, { status: "Completed", startDateTime: Timestamp.fromMillis(Date.now() - 5 * HOUR), endDateTime: Timestamp.fromMillis(Date.now() - 3 * HOUR) });
    const future = await makeEvent(projectId, { startDateTime: Timestamp.fromMillis(Date.now() + 48 * HOUR), endDateTime: Timestamp.fromMillis(Date.now() + 50 * HOUR) });
    for (const e of [later, past, future]) await db.doc(`events/${e}/attendees/${s}`).set({ userId: s, status: "Registered", ticketId: id("t") });
    assert.equal((await call("markAttendee", { eventId: past, userId: s, action: "checkIn" }, { token })).error?.details?.messageKey, "checkInWindow");
    assert.equal((await call("markAttendee", { eventId: future, userId: s, action: "checkIn" }, { token })).error?.details?.messageKey, "checkInWindow");
    assert.equal((await call("markAttendee", { eventId: later, userId: s, action: "checkIn" }, { token })).data?.result, "checkedIn");
    assert.equal((await attendee(later, s)).checkedInManually, true);
  });

  test("a suspended student's request to join is removed with its answers", async () => {
    const adminToken = await createTestUser(id("admin"), { claims: { role: "SuperAdmin" } });
    const leader = id("lead"); await createTestUser(leader);
    const projectId = await makeProject(leader);
    const s = id("s"); await createTestUser(s);
    const eventId = await makeEvent(projectId, { registrationType: "apply", appliedCount: 1 });
    await db.doc(`events/${eventId}/attendees/${s}`).set({ userId: s, status: "Applied", answers: ["private answer"], joinedAt: Timestamp.now() });
    assert.ok((await call("suspendUser", { uid: s, reason: "Spam" }, { token: adminToken })).data);
    assert.equal(await attendee(eventId, s), undefined);
    assert.equal((await eventDoc(eventId)).appliedCount, 0);
  });

  test("the way to sign up can't change while requests are pending", async () => {
    const leader = id("lead"); const token = await createTestUser(leader);
    const projectId = await makeProject(leader);
    const eventId = await makeEvent(projectId, {
      registrationType: "apply", appliedCount: 1, title: "Apply night", category: "Tech", description: "d", locationType: "Physical",
      location: "Room 1", startDateTime: Timestamp.fromMillis(Date.now() + 48 * HOUR), endDateTime: Timestamp.fromMillis(Date.now() + 50 * HOUR),
    });
    const res = await withCleanClassifier(() => call("editEvent", {
      eventId, title: "Apply night", category: "Tech", description: "d", locationType: "Physical", location: "Room 1", country: "UZ", city: "Tashkent",
      tags: [], capacity: 10, startDateTime: Date.now() + 48 * HOUR, endDateTime: Date.now() + 50 * HOUR, registrationType: "rsvp",
    }, { token }));
    assert.equal(res.error?.details?.messageKey, "registrationTypeLocked");
  });

  test("People you may know reads a few students from the branch", async () => {
    const me = id("me"); const token = await createTestUser(me);
    const branch = `B${id("x")}`;
    await db.doc("settings/global").set({ branches: ["Drujba", branch] }, { merge: true });
    const others = [id("p"), id("p")];
    for (const o of others) { await createTestUser(o); await db.doc(`users/${o}`).set({ branch, grade: "11" }, { merge: true }); }
    const res = await call("findPeople", { branch, suggest: true }, { token });
    assert.ok(res.data, JSON.stringify(res.error));
    assert.deepEqual(res.data.people.map((p) => p.uid).sort(), [...others].sort());
  });
});

// ---------------------------------------------------------------------------------------
describe("connecting the app: club news, events in posts, club recruiting, budgets", () => {
  test("followers and members hear about a club's new event; the creator and opted-out students don't", async () => {
    const leader = id("lead"); const token = await createTestUser(leader);
    const projectId = await makeProject(leader, { name: "Chess Club" });
    const [fan, member, quiet] = [id("f"), id("m"), id("q")];
    for (const u of [fan, member, quiet]) await createTestUser(u);
    await db.doc(`projects/${projectId}/followers/${fan}`).set({ createdAt: Timestamp.now() });
    await db.doc(`projects/${projectId}/followers/${quiet}`).set({ createdAt: Timestamp.now() });
    await db.doc(`users/${quiet}/private/account`).set({ notificationPrefs: { clubNews: false } }, { merge: true });
    await db.doc(`projects/${projectId}/members/${member}`).set({ userId: member, projectId, role: "Member" });
    const res = await withCleanClassifier(() => call("submitEvent", {
      projectId, title: "Blitz night", category: "Tech", description: "d", coverImageUrl: "", locationType: "Physical", location: "Room 1",
      country: "UZ", city: "Tashkent", tags: [], capacity: 20, startDateTime: Date.now() + 48 * HOUR, endDateTime: Date.now() + 50 * HOUR, repeatWeeks: 3,
    }, { token }));
    assert.ok(res.data?.eventId, JSON.stringify(res.error));
    const got = async (u) => (await db.collection("notifications").where("receiverId", "==", u).where("type", "==", "NewClubEvent").get()).size;
    assert.equal(await got(fan), 1, "a series is announced once");
    assert.equal(await got(member), 1);
    assert.equal(await got(quiet), 0);
    assert.equal(await got(leader), 0);
  });

  test("a post can carry a live event, not a pending one", async () => {
    const u = id("u"); const token = await createTestUser(u);
    const leader = id("lead"); await createTestUser(leader);
    const projectId = await makeProject(leader);
    const live = await makeEvent(projectId);
    const pending = await makeEvent(projectId, { approvalStatus: "Pending" });
    const ok = await withCleanClassifier(() => call("createPost", { postType: "Moment", content: "Come!", tags: [], media: [], eventId: live }, { token }));
    assert.ok(ok.data?.postId, JSON.stringify(ok.error));
    assert.equal((await db.doc(`posts/${ok.data.postId}`).get()).data().eventId, live);
    const bad = await withCleanClassifier(() => call("createPost", { postType: "Moment", content: "Come!", tags: [], media: [], eventId: pending }, { token }));
    assert.equal(bad.error?.details?.messageKey, "postEventInvalid");
  });

  test("clubs recruit through Looking-for posts: any officer decides; accepted applicants join with the role", async () => {
    const [a, b] = [id("lead"), id("lead")];
    const aToken = await createTestUser(a); const bToken = await createTestUser(b);
    const projectId = await makeProject(a, { name: "Robotics" });
    await db.doc(`projects/${projectId}/members/${b}`).set({ userId: b, projectId, role: "Leader" });
    const post = await withCleanClassifier(() => call("createPost", {
      postType: "Collab", title: "Designer", content: "We need a designer for our robot.", tags: [], media: [], expiry: "1m", asProjectId: projectId,
    }, { token: aToken }));
    assert.ok(post.data?.postId, JSON.stringify(post.error));
    const postId = post.data.postId;
    await eventually(async () => (await db.doc(`projects/${projectId}`).get()).data().openRoles?.includes("Designer"));
    assert.equal((await db.doc(`projects/${projectId}`).get()).data().isRecruiting, true);

    const s = id("s");
    const sToken = await createTestUser(s);
    // Like the other Collab tests: the application itself (applyToCollab has its own tests).
    await db.doc(`posts/${postId}/applicants/${s}`).set({ userId: s, pitch: "I draw robots", status: "Pending", createdAt: Timestamp.now() });
    // Officer b didn't write the post but decides; s joins as Designer.
    const decided = await call("decideCollabApplicant", { postId, applicantId: s, decision: "Accepted" }, { token: bToken });
    assert.ok(decided.data, JSON.stringify(decided.error));
    const member = (await db.doc(`projects/${projectId}/members/${s}`).get()).data();
    assert.equal(member.role, "Member");
    assert.equal(member.roleTitle, "Designer");

    assert.ok((await call("closeCollab", { postId }, { token: bToken })).data);
    await eventually(async () => (await db.doc(`projects/${projectId}`).get()).data().isRecruiting === false);

    // The old role applications are closed for new ones.
    const old = await call("applyForRole", { projectId, targetRole: "Designer", pitch: "x" }, { token: sToken });
    assert.equal(old.error?.details?.messageKey, "rolesMovedToPosts");
    // Saving join settings no longer touches open roles.
    await db.doc(`projects/${projectId}`).update({ openRoles: ["Coder"], isRecruiting: true });
    assert.ok((await call("updateProjectSettings", { projectId, joinPolicy: "approve", joinQuestions: [], branch: "" }, { token: aToken })).data);
    assert.deepEqual((await db.doc(`projects/${projectId}`).get()).data().openRoles, ["Coder"]);
  });

  test("budget lines name the club's own events; fees collected are counted", async () => {
    const leader = id("lead"); const token = await createTestUser(leader);
    await createTestUser(id("admin"), { claims: { role: "SuperAdmin" } });
    await db.doc("settings/global").set({ features: { budgets: true } }, { merge: true });
    const projectId = await makeProject(leader);
    const other = await makeProject(leader);
    const eventId = await makeEvent(projectId, { price: { amount: 20000, note: "" } });
    const elsewhere = await makeEvent(other);
    for (const [u, paid] of [[id("p"), true], [id("p"), true], [id("p"), false]]) {
      await db.doc(`events/${eventId}/attendees/${u}`).set({ userId: u, status: "Registered", paid });
    }
    const wrong = await withCleanClassifier(() => call("addBudgetLine", { projectId, kind: "request", title: "Prizes", amount: 1000, eventId: elsewhere }, { token }));
    assert.equal(wrong.error?.status, "INVALID_ARGUMENT");
    const ok = await withCleanClassifier(() => call("addBudgetLine", { projectId, kind: "request", title: "Prizes", amount: 1000, eventId }, { token }));
    assert.ok(ok.data, JSON.stringify(ok.error));
    const list = await call("listClubBudget", { projectId }, { token });
    assert.deepEqual(list.data.fees.map((f) => [f.eventId, f.paid, f.total]), [[eventId, 2, 40000]]);
    assert.ok(list.data.events.some((e) => e.id === eventId));
  });
});
