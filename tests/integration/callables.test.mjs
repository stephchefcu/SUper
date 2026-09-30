// Integration tests for the critical callables (canvas: Environments & CI/CD, 5. Testing Gate):
// registerForEvent (joinEvent), cancelRegistration (leaveEvent), checkInTicket, claimUsername,
// submitScore (submitGameScore) and createPost, plus the roster, suspension and admin invariants.
// Expectations come from the spec, not from the current implementation.
import { test, describe, before } from "node:test";
import assert from "node:assert/strict";
import { Timestamp } from "firebase-admin/firestore";
import { db, auth, createTestUser, call, clearAll, eventually } from "./helpers.mjs";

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
    assert.equal(account.dailyAiTokens, 20);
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
    const results = await Promise.all([ta, tb].map((token) => call("claimUsername", { username: name }, { token })));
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
      const res = await call("claimUsername", { username }, { token });
      assert.equal(res.error?.status, "INVALID_ARGUMENT", `"${username}" should be rejected`);
    }
  });

  test("a username cannot be changed after it is claimed", async () => {
    const u = id("u");
    const token = await createTestUser(u, { profile: { username: "" } });
    assert.ok((await call("claimUsername", { username: `first${seq}` }, { token })).data);
    const second = await call("claimUsername", { username: `second${seq}` }, { token });
    assert.ok(second.error, "a second claim must be rejected");
    assert.equal((await db.doc(`usernames/second${seq}`).get()).exists, false);
  });
});

// ---------------------------------------------------------------------------------------
describe("submitScore (submitGameScore)", () => {
  // Starts a session and pretends the game has been running for `seconds` (server-side clock).
  async function play(uid, token, gameId, seconds) {
    const { data, error } = await call("startGame", { gameId }, { token });
    assert.ok(data, JSON.stringify(error));
    await db.doc(`gameSessions/${uid}_${gameId}`).update({ startTime: Timestamp.fromMillis(Date.now() - seconds * 1000) });
    return data.sessionToken;
  }
  const submit = (token, gameId, score, jwt) => call("submitGameScore", { gameId, score, jwt }, { token });

  test("a session token can be used once; the personal best is stored server-side", async () => {
    const u = id("g");
    const token = await createTestUser(u);
    const jwt = await play(u, token, "snake", 60);
    const first = await submit(token, "snake", 420, jwt);
    assert.ok(first.data, JSON.stringify(first.error));
    assert.equal(first.data.tokensEarned, undefined, "games never grant AI Sparks");
    const replay = await submit(token, "snake", 9000, jwt);
    assert.equal(replay.error?.status, "PERMISSION_DENIED");
    assert.equal((await db.doc(`users/${u}`).get()).data().gameScores.snake, 420);
    assert.equal((await db.doc(`users/${u}/private/account`).get()).data().dailyAiTokens, 20);
  });

  test("replaying one token in parallel still counts only once", async () => {
    const u = id("g");
    const token = await createTestUser(u);
    const jwt = await play(u, token, "snake", 60);
    const results = await Promise.all([100, 200, 300].map((score) => submit(token, "snake", score, jwt)));
    assert.equal(results.filter((r) => r.data).length, 1, JSON.stringify(results));
  });

  test("another student's session token is rejected", async () => {
    const [a, b] = [id("g"), id("g")];
    const [ta, tb] = await Promise.all([a, b].map((u) => createTestUser(u)));
    const jwt = await play(a, ta, "snake", 60);
    assert.equal((await submit(tb, "snake", 50, jwt)).error?.status, "PERMISSION_DENIED");
  });

  test("starting a new game voids the previous token (one open session per game)", async () => {
    const u = id("g");
    const token = await createTestUser(u);
    const old = await play(u, token, "snake", 60);
    await play(u, token, "snake", 60);
    assert.equal((await submit(token, "snake", 100, old)).error?.status, "PERMISSION_DENIED");
  });

  test("implausible scores are rejected by the per-game table", async () => {
    const u = id("g");
    const token = await createTestUser(u);
    // Canvas example: 50,000 in Grid 2048 after 4 seconds fails maxScorePerSecond.
    assert.equal((await submit(token, "grid2048", 50000, await play(u, token, "grid2048", 4))).error?.status, "PERMISSION_DENIED");
    // A reaction under 100 ms (score above 900) is a false start or a spoof.
    assert.equal((await submit(token, "reflextester", 950, await play(u, token, "reflextester", 5))).error?.status, "PERMISSION_DENIED");
    // Brain Match cannot be finished in under 5 seconds.
    assert.equal((await submit(token, "brainmatch", 2900, await play(u, token, "brainmatch", 2))).error?.status, "PERMISSION_DENIED");
    // A realistic score passes.
    assert.ok((await submit(token, "reflextester", 750, await play(u, token, "reflextester", 5))).data);
    const best = (await db.doc(`users/${u}`).get()).data().gameScores;
    assert.deepEqual(best, { reflextester: 750 });
  });

  test("tokens older than 30 minutes are rejected", async () => {
    const u = id("g");
    const token = await createTestUser(u);
    const jwt = await play(u, token, "grid2048", 31 * 60);
    assert.equal((await submit(token, "grid2048", 2000, jwt)).error?.status, "PERMISSION_DENIED");
  });

  test("unknown games are refused, so no stray leaderboards appear", async () => {
    const token = await createTestUser(id("g"));
    assert.equal((await call("startGame", { gameId: "madeup" }, { token })).error?.status, "INVALID_ARGUMENT");
    assert.equal((await db.doc("leaderboardCache/madeup").get()).exists, false);
  });

  test("a worse game never lowers the leaderboard entry, which shows the username", async () => {
    const u = id("g");
    const token = await createTestUser(u, { profile: { username: `${u}_handle`, avatarUrl: "https://x/a.png" } });
    assert.ok((await submit(token, "pixelsprint", 800, await play(u, token, "pixelsprint", 60))).data);
    assert.ok((await submit(token, "pixelsprint", 300, await play(u, token, "pixelsprint", 60))).data);
    const entry = (await db.doc("leaderboardCache/pixelsprint").get()).data().topPlayers.find((p) => p.userId === u);
    assert.deepEqual(entry, { userId: u, username: `${u}_handle`, avatarUrl: "https://x/a.png", score: 800 });
  });
});

// ---------------------------------------------------------------------------------------
describe("createPost", () => {
  test("when the safety classifier is unavailable the post is held for review (fail closed)", async () => {
    // The emulator has no Vertex AI access, so moderateText() fails like a provider outage.
    const u = id("p");
    const token = await createTestUser(u);
    const res = await call("createPost", { postType: "SUgram", content: "Anyone preparing for the IELTS?" }, { token });
    assert.ok(res.data, JSON.stringify(res.error));
    const post = (await db.doc(`posts/${res.data.postId}`).get()).data();
    assert.equal(post.isQuarantined, true);
    assert.equal(post.authorId, u);
    assert.equal(post.upvotes, 0);
  });

  test("phone numbers and chat invite links are rejected", async () => {
    const token = await createTestUser(id("p"));
    for (const content of ["text me +998 90 123 45 67", "join t.me/+AbCdEfGh", "https://chat.whatsapp.com/xyz"]) {
      const res = await call("createPost", { postType: "SUgram", content }, { token });
      assert.equal(res.error?.status, "INVALID_ARGUMENT", content);
    }
  });

  test("blocklisted words from /config/moderation are rejected", async () => {
    const token = await createTestUser(id("p"));
    const res = await call("createPost", { postType: "SUgram", content: "this has ForbiddenWord inside" }, { token });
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
      const res = await call("createPost", { postType: "SUgram", content }, { token });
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
      const res = await call("createPost", { postType: "SUgram", content }, { token });
      assert.ok(res.data, `should allow: ${content} (${JSON.stringify(res.error)})`);
    }
  });

  test("cannot post as a project you do not lead", async () => {
    const leader = id("leader");
    await createTestUser(leader);
    const projectId = await makeProject(leader);
    const token = await createTestUser(id("p"));
    const res = await call("createPost", { postType: "SUgram", content: "hello", asProjectId: projectId }, { token });
    assert.equal(res.error?.status, "PERMISSION_DENIED");
  });

  test("suspended students are rejected even before their token refreshes", async () => {
    const token = await createTestUser(id("p"), { profile: { isSuspended: true } });
    const res = await call("createPost", { postType: "SUgram", content: "hello" }, { token });
    assert.equal(res.error?.status, "PERMISSION_DENIED");
  });
});

// ---------------------------------------------------------------------------------------
describe("MindSpark (without the AI)", () => {
  // Vertex AI is disabled in the emulator, which behaves like a provider outage.
  test("if the AI cannot answer, the Spark is refunded and nothing is saved", async () => {
    const u = id("m");
    const token = await createTestUser(u, { account: { dailyAiTokens: 5, lastTokenReset: Timestamp.now() } });
    const res = await call("sendMindsparkMessage", { persona: "major", text: "Is computer science right for me?" }, { token });
    assert.equal(res.error?.status, "UNAVAILABLE", JSON.stringify(res));
    const account = (await db.doc(`users/${u}/private/account`).get()).data();
    assert.equal(account.dailyAiTokens, 5, "the Spark comes back");
    assert.equal(account.aiCallsToday, 1, "the call still counts toward the daily cap");
    const sessions = await db.collection("mindspark_sessions").where("userId", "==", u).get();
    assert.equal(sessions.size, 0, "no session or unchecked message is stored");
  });

  test("with no Sparks left the message is refused before any AI call", async () => {
    const u = id("m");
    const token = await createTestUser(u, { account: { dailyAiTokens: 0, lastTokenReset: Timestamp.now() } });
    const res = await call("sendMindsparkMessage", { persona: "uni", text: "Compare MIT and Stanford" }, { token });
    assert.equal(res.error?.status, "RESOURCE_EXHAUSTED");
    assert.equal((await db.doc(`users/${u}/private/account`).get()).data().aiCallsToday, undefined);
  });

  test("Sparks reset on a new day (Asia/Tashkent)", async () => {
    const u = id("m");
    const yesterday = Timestamp.fromMillis(Date.now() - 36 * HOUR);
    const token = await createTestUser(u, { account: { dailyAiTokens: 0, lastTokenReset: yesterday } });
    const res = await call("sendMindsparkMessage", { persona: "activity", text: "Find me a robotics club" }, { token });
    // The AI is unavailable here, so the reply fails, but the budget was reset (20) and refunded.
    assert.equal(res.error?.status, "UNAVAILABLE");
    assert.equal((await db.doc(`users/${u}/private/account`).get()).data().dailyAiTokens, 20);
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

  test("suspendUser: claim set, registration cancelled with waitlist promoted, sole-led project archived", async () => {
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
    const project = (await db.doc(`projects/${ledProject}`).get()).data();
    assert.equal(project.approvalStatus, "Archived");
    assert.equal(project.archivedBy, "Admin");

    // The suspended student's next write is refused.
    const blocked = await call("createPost", { postType: "SUgram", content: "hi" }, { token: badToken });
    assert.equal(blocked.error?.status, "PERMISSION_DENIED");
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
    assert.equal((await eventDoc(events[3])).registeredCount, 0, "the blocked call wrote nothing");

    const limits = (await db.doc(`users/${s}/private/rateLimits`).get()).data();
    assert.equal(limits.eventRegistration.count, 3);
  });

  test("actions have separate buckets: games do not use up event registrations", async () => {
    const leader = id("leader");
    await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader));
    const token = await createTestUser(id("s"));
    for (let i = 0; i < 5; i++) await call("startGame", { gameId: "snake" }, { token });
    const res = await call("joinEvent", { eventId }, { token });
    assert.ok(res.data, JSON.stringify(res.error));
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

// Keep the eventually() helper referenced for trigger-based assertions added later.
void eventually;
