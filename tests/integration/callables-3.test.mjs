// Integration tests, part 3 of 3: perks, branches, clubs, the event wizard, settings and later.
// Each part runs in its own emulator session (package.json, README: Tests): the Functions emulator
// keeps a Node worker per function it has run, and all of them in one session no longer fit in a
// CI runner's memory. Shared seed helpers are in fixtures.mjs. New tests go here.
import { test, describe, before } from "node:test";
import assert from "node:assert/strict";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { createHash, createHmac } from "node:crypto";
import { db, auth, createTestUser, call, eventually, postTelegramUpdate } from "./helpers.mjs";
import { id, HOUR, makeProject, makeEvent, attendee, eventDoc, withCleanClassifier, resetEmulators, scheduled } from "./fixtures.mjs";

before(resetEmulators);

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

  test("an online event's link must be a web address", async () => {
    const leader = id("lead");
    const token = await createTestUser(leader);
    const projectId = await makeProject(leader);
    const form = {
      projectId, title: "Online night", category: "Tech", description: "On Zoom.", coverImageUrl: "",
      locationType: "Virtual", tags: [], capacity: 20, startDateTime: Date.now() + 48 * HOUR, endDateTime: Date.now() + 50 * HOUR,
    };
    for (const location of ["javascript:alert(document.cookie)", "data:text/html,<b>hi</b>", "tg://resolve?domain=x", "not a link"]) {
      const res = await withCleanClassifier(() => call("submitEvent", { ...form, location }, { token }));
      assert.equal(res.error?.details?.messageKey, "meetingLinkInvalid", location);
    }
    const res = await withCleanClassifier(() => call("submitEvent", { ...form, location: "zoom.us/j/123" }, { token }));
    assert.ok(res.data?.eventId, JSON.stringify(res.error));
    assert.equal((await db.doc(`events/${res.data.eventId}`).get()).data().location, "https://zoom.us/j/123");
  });

  test("someone removed as SuperAdmin loses admin powers at once, even with an older sign-in", async () => {
    const admin = id("admin");
    const token = await createTestUser(admin, { claims: { role: "SuperAdmin" } });
    assert.ok((await call("adminUsageStats", {}, { token })).data, "an admin while they are one");
    await auth.setCustomUserClaims(admin, { role: "Student" }); // the token still says SuperAdmin
    assert.equal((await call("adminUsageStats", {}, { token })).error?.status, "PERMISSION_DENIED");
    const leader = id("lead");
    await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader));
    assert.equal((await call("getEventAttendees", { eventId }, { token })).error?.status, "PERMISSION_DENIED", "no organizer access either");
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
    const big = await makeEvent(projectId, { ...held, checkedInCount: 3, manualCheckInCount: 2 });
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
    assert.equal(row.manual, 2);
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

  test("a weekly series creates one event per week; invited co-hosts get access once they accept", async () => {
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
    const coNotes = await db.collection("notifications").where("receiverId", "==", coLead).where("type", "==", "CoHostInvite").get();
    assert.equal(coNotes.size, 1);
    assert.ok(events.every((e) => e.coHostIds.length === 0 && e.coHostInvites[0] === coHost));

    const eventId = res.data.eventId;
    const student = id("s"); const studentToken = await createTestUser(student);
    assert.ok((await call("joinEvent", { eventId }, { token: studentToken })).data);
    // Invited isn't enough: no attendee list until an officer of the club accepts.
    assert.equal((await call("getEventAttendees", { eventId }, { token: coToken })).error?.status, "PERMISSION_DENIED");
    assert.equal((await call("respondCoHostInvite", { eventId, projectId: coHost, accept: true }, { token: outsiderToken })).error?.status, "PERMISSION_DENIED");
    const accepted = await call("respondCoHostInvite", { eventId, projectId: coHost, accept: true }, { token: coToken });
    assert.equal(accepted.data?.result, "accepted", JSON.stringify(accepted.error));
    // The answer covers the whole series.
    const after = await Promise.all(res.data.eventIds.map((e) => eventDoc(e)));
    assert.ok(after.every((e) => e.coHostIds[0] === coHost && e.coHostInvites.length === 0));
    assert.equal((await db.collection("notifications").where("receiverId", "==", leader).where("type", "==", "CoHostAccepted").get()).size, 1);
    assert.equal((await call("respondCoHostInvite", { eventId, projectId: coHost, accept: false }, { token: coToken })).error?.details?.messageKey, "coHostInviteGone");

    // Editing keeps an accepted co-host; a newly added club is invited, not added.
    const third = await makeProject(id("thirdlead"), { name: "Art Club" });
    const edit = await withCleanClassifier(() => call("editEvent", { eventId, ...form(projectId, { coHostIds: [coHost, third] }) }, { token }));
    assert.ok(edit.data, JSON.stringify(edit.error));
    const edited = await eventDoc(eventId);
    assert.deepEqual(edited.coHostIds, [coHost]);
    assert.deepEqual(edited.coHostInvites, [third]);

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
    assert.equal((await eventDoc(later)).manualCheckInCount, 1);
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

  test("People you may know falls back to the student's country when they have no branch", async () => {
    const me = id("me"); const token = await createTestUser(me);
    const country = "TM"; // a country no other test uses for profiles
    const near = id("p"); const far = id("p");
    await createTestUser(near); await createTestUser(far);
    await db.doc(`users/${near}`).set({ place: { country, city: "Ashgabat" } }, { merge: true });
    await db.doc(`users/${far}`).set({ place: { country: "KZ", city: "Almaty" } }, { merge: true });
    const res = await call("findPeople", { country, suggest: true }, { token });
    assert.ok(res.data, JSON.stringify(res.error));
    const uids = res.data.people.map((p) => p.uid);
    assert.ok(uids.includes(near) && !uids.includes(far), JSON.stringify(uids));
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

  test("a post as a club carries only that club's own (or co-hosted) events", async () => {
    const leader = id("lead"); const token = await createTestUser(leader);
    const club = await makeProject(leader);
    const other = await makeProject(id("lead"));
    const own = await makeEvent(club);
    const coHosted = await makeEvent(other, { coHostIds: [club] });
    const foreign = await makeEvent(other);
    const post = (eventId, asProjectId) => withCleanClassifier(() => call("createPost",
      { postType: "Moment", content: "Come!", tags: [], media: [], eventId, asProjectId }, { token }));
    for (const eventId of [own, coHosted]) {
      const ok = await post(eventId, club);
      assert.ok(ok.data?.postId, JSON.stringify(ok.error));
      assert.equal((await db.doc(`posts/${ok.data.postId}`).get()).data().eventId, eventId);
    }
    const bad = await post(foreign, club);
    assert.equal(bad.error?.details?.messageKey, "postEventNotClub");
    // As themselves, the same leader can still share any live event.
    const mine = await post(foreign, null);
    assert.ok(mine.data?.postId, JSON.stringify(mine.error));
  });

  test("posts and comments carry the author's photo, an older account's photoURL too, and a club's logo", async () => {
    const photo = "https://lh3.googleusercontent.com/a/old-account-photo";
    const u = id("u"); const token = await createTestUser(u, { profile: { avatarUrl: "", photoURL: photo } });
    const logo = "https://firebasestorage.googleapis.com/v0/b/demo-super.appspot.com/o/projects%2Fx%2Flogo.png?alt=media";
    const club = await makeProject(u, { logoUrl: logo });
    const mine = await withCleanClassifier(() => call("createPost", { postType: "Moment", content: "Hi!", tags: [], media: [] }, { token }));
    assert.ok(mine.data?.postId, JSON.stringify(mine.error));
    assert.equal((await db.doc(`posts/${mine.data.postId}`).get()).data().authorAvatar, photo);
    const asClub = await withCleanClassifier(() => call("createPost", { postType: "Moment", content: "Hi!", tags: [], media: [], asProjectId: club }, { token }));
    assert.equal((await db.doc(`posts/${asClub.data.postId}`).get()).data().authorAvatar, logo);
    const comment = await withCleanClassifier(() => call("createComment", { postId: mine.data.postId, content: "Me too" }, { token }));
    assert.ok(comment.data?.commentId, JSON.stringify(comment.error));
    assert.equal((await db.doc(`posts/${mine.data.postId}/comments/${comment.data.commentId}`).get()).data().authorAvatar, photo);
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
    await createTestUser(s);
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

// ---------------------------------------------------------------------------------------
describe("comments: authors edit and delete their own", () => {
  test("only the author; edits are screened; deleting lowers the count and clears a best answer", async () => {
    const author = id("c"); const token = await createTestUser(author);
    const other = id("c"); const otherToken = await createTestUser(other);
    const postId = id("post");
    const postRef = db.doc(`posts/${postId}`);
    await postRef.set({ authorId: other, postType: "SUgram", content: "hi", upvotes: 0, downvotes: 0, score: 0, commentCount: 0,
      isDeleted: false, isQuarantined: false, createdAt: Timestamp.now() });
    const ref = db.doc(`posts/${postId}/comments/c1`);
    await ref.set({ authorId: author, content: "first try", upvotes: 0, downvotes: 0, isDeleted: false, isQuarantined: false, createdAt: Timestamp.now() });
    await eventually(async () => (await postRef.get()).data().commentCount === 1, { timeoutMs: 30000 });

    const notMine = await call("editComment", { postId, commentId: "c1", content: "hijacked" }, { token: otherToken });
    assert.equal(notMine.error?.details?.messageKey, "ownRepliesOnly");
    assert.equal((await call("deleteComment", { postId, commentId: "c1" }, { token: otherToken })).error?.details?.messageKey, "ownRepliesOnly");

    const edited = await withCleanClassifier(() => call("editComment", { postId, commentId: "c1", content: "second try" }, { token }));
    assert.deepEqual(edited.data, { quarantined: false }, JSON.stringify(edited.error));
    const after = (await ref.get()).data();
    assert.equal(after.content, "second try");
    assert.ok(after.editedAt);

    await postRef.update({ bestAnswerId: "c1" });
    assert.ok((await call("deleteComment", { postId, commentId: "c1" }, { token })).data);
    assert.equal((await ref.get()).data().isDeleted, true);
    assert.equal((await postRef.get()).data().bestAnswerId, null);
    await eventually(async () => (await postRef.get()).data().commentCount === 0, { timeoutMs: 30000 });
    assert.equal((await call("deleteComment", { postId, commentId: "c1" }, { token })).error?.details?.messageKey, "commentGone");

    // The nightly recount leaves removed comments out too.
    await (await scheduled()).recountPostCounters.run({}, {});
    assert.equal((await postRef.get()).data().commentCount, 0);
  });
});

// ---------------------------------------------------------------------------------------
describe("SU: accounts from Telegram, the bot's home message and the Mini App API", () => {
  // The emulator's placeholder bot token (tests/integration/prepare.mjs) signs the webhook and the Mini App's init data.
  const BOT_TOKEN = "emulator-placeholder";
  const secret = createHmac("sha256", BOT_TOKEN).update("super-telegram-webhook").digest("hex");
  const message = (tgId, text, from = {}) => postTelegramUpdate({
    update_id: tgId, message: { message_id: 1, chat: { id: tgId, type: "private" }, from: { id: tgId, first_name: "Dilnoza", last_name: "K", username: "dilnoza_k", ...from }, text },
  }, secret);
  // Init data signed the way Telegram signs it for a Mini App.
  const initData = (user, authDate = Math.floor(Date.now() / 1000), token = BOT_TOKEN) => {
    const params = new URLSearchParams({ auth_date: String(authDate), query_id: "q1", user: JSON.stringify(user) });
    const check = [...params.entries()].map(([k, v]) => `${k}=${v}`).sort().join("\n");
    const key = createHmac("sha256", "WebAppData").update(token).digest();
    params.set("hash", createHmac("sha256", key).update(check).digest("hex"));
    return params.toString();
  };
  const api = async (route, headers = {}, body = {}) => {
    const res = await fetch(`http://${process.env.FUNCTIONS_EMULATOR_HOST || "127.0.0.1:5001"}/demo-super/us-central1/suApi/api/${route}`, {
      method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  let seq = 0;
  const tgId = () => 880000000 + Date.now() % 100000 * 10 + seq++;

  test("a student's first message makes their account from the Telegram profile; later messages reuse it", async () => {
    const t = tgId();
    assert.equal(await message(t, "/start"), 200);
    const uid = `tg${t}`;
    const profile = (await db.doc(`users/${uid}`).get()).data();
    assert.equal(profile.fullName, "Dilnoza K");
    assert.equal(profile.source, "su");
    assert.equal(profile.isSuspended, false);
    const account = (await db.doc(`users/${uid}/private/account`).get()).data();
    assert.equal(account.email, null, "no email is asked");
    assert.equal(account.role, "Student");
    assert.equal(account.telegram.chatId, t);
    assert.equal(account.telegram.username, "dilnoza_k");
    assert.deepEqual((await db.doc(`telegramChats/${t}`).get()).data().uid, uid);

    // A new Telegram name is picked up; still one account.
    assert.equal(await message(t, "hello", { first_name: "Dilnoza", last_name: "Karimova", username: "dk" }), 200);
    assert.equal((await db.doc(`users/${uid}`).get()).data().fullName, "Dilnoza Karimova");
    assert.equal((await db.doc(`users/${uid}/private/account`).get()).data().telegram.username, "dk");
    const accounts = await db.collection("telegramChats").where("uid", "==", uid).get();
    assert.equal(accounts.size, 1);

    // Buttons (callback queries) go through the same account.
    const cb = await postTelegramUpdate({ update_id: 2, callback_query: { id: "cb1", from: { id: t, first_name: "Dilnoza" }, data: "home", message: { chat: { id: t, type: "private" }, message_id: 5 } } }, secret);
    assert.equal(cb, 200);
  });

  test("a chat linked from SUper's Settings uses that SUper account, and /stop still unties it", async () => {
    const u = id("sclinked");
    const token = await createTestUser(u, { profile: { fullName: "Linked Person" } });
    const t = tgId();
    const code = new URL((await call("createTelegramLink", {}, { token })).data.url).searchParams.get("start");
    assert.equal(await message(t, `/start ${code}`), 200);
    await db.doc(`telegramLinkCodes/${code}`).update({ "pending.codeHash": (await import("node:crypto")).createHash("sha256").update(`${code}:123456`).digest("hex") });
    assert.ok((await call("confirmTelegramLink", { code: "123456" }, { token })).data?.linked);

    const me = await api("me", { "x-telegram-init-data": initData({ id: t, first_name: "Someone" }) });
    assert.equal(me.status, 200, JSON.stringify(me.body));
    assert.equal(me.body.user.id, u);
    assert.equal(me.body.user.name, "Linked Person");
    assert.equal((await db.doc(`users/tg${t}`).get()).exists, false, "no second account");

    assert.equal(await message(t, "/stop"), 200);
    assert.equal((await db.doc(`telegramChats/${t}`).get()).exists, false);
  });

  test("the Mini App API trusts only Telegram's signature", async () => {
    const t = tgId();
    assert.equal((await api("me")).status, 401, "no init data");
    assert.equal((await api("me", { "x-telegram-init-data": initData({ id: t, first_name: "A" }, undefined, "another-bot-token") })).status, 401, "signed by another bot");
    const old = Math.floor(Date.now() / 1000) - 8 * 24 * 3600;
    assert.equal((await api("me", { "x-telegram-init-data": initData({ id: t, first_name: "A" }, old) })).status, 401, "too old");
    const forged = initData({ id: t, first_name: "A" }).replace(encodeURIComponent(String(t)), encodeURIComponent(String(t + 1)));
    assert.equal((await api("me", { "x-telegram-init-data": forged })).status, 401, "changed after signing");
    assert.equal((await api("nothing-here", { "x-telegram-init-data": initData({ id: t, first_name: "A" }) })).status, 404);

    const ok = await api("me", { "x-telegram-init-data": initData({ id: t, first_name: "Aziz" }) });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.user.id, `tg${t}`, "opening the app first also makes the account");
    assert.equal(ok.body.role, "student");
    assert.deepEqual(ok.body.tabs, ["checkin", "me", "events"], "students don't get Organize");
    assert.equal(ok.body.stats.total, 0);
    assert.equal(JSON.stringify(ok.body).includes("SUper"), false, "nothing names SUper");
  });

  test("Me counts only SU events the student checked in to: this month, weeks in a row, history", async () => {
    const t = tgId();
    const uid = `tg${t}`;
    assert.equal(await message(t, "/start"), 200);
    const day = 24 * HOUR;
    const ev = async (agoMs, over = {}) => {
      const ref = db.collection("events").doc();
      await ref.set({ title: `Club night ${agoMs}`, organizerName: "Debate Club", branch: "Drujba", su: true, approvalStatus: "Approved", status: "Upcoming",
        startDateTime: Timestamp.fromMillis(Date.now() - agoMs), endDateTime: Timestamp.fromMillis(Date.now() - agoMs + 2 * HOUR), ...over });
      return ref.id;
    };
    const came = await ev(HOUR);
    const lastWeek = await ev(7 * day);
    const notSu = await ev(2 * HOUR, { su: false });
    const onlySignedUp = await ev(3 * HOUR);
    await db.doc(`events/${came}/attendees/${uid}`).set({ userId: uid, status: "CheckedIn" });
    await db.doc(`events/${lastWeek}/attendees/${uid}`).set({ userId: uid, status: "CheckedIn" });
    await db.doc(`events/${notSu}/attendees/${uid}`).set({ userId: uid, status: "CheckedIn" });
    await db.doc(`events/${onlySignedUp}/attendees/${uid}`).set({ userId: uid, status: "Registered" });

    const me = await api("me", { "x-telegram-init-data": initData({ id: t, first_name: "Dilnoza" }) });
    assert.equal(me.status, 200, JSON.stringify(me.body));
    const s = me.body.stats;
    assert.equal(s.total, 2);
    assert.deepEqual(s.history.map((h) => h.id), [came, lastWeek]);
    assert.equal(s.history[0].club, "Debate Club");
    assert.equal(s.streak, 2, "this week and last week");
    assert.ok(s.month >= 1 && s.month <= 2);
  });

  // ---- step 2: events, sign-up and waitlist, the channel check, live-QR check-in, reminders ----
  const as = (t, name = "Student") => ({ "x-telegram-init-data": initData({ id: t, first_name: name }) });
  const newPerson = async (name = "Student") => { const t = tgId(); assert.equal(await message(t, "/start", { first_name: name, last_name: "" }), 200); return t; };
  const newAdmin = async () => { const t = await newPerson("Admin"); await auth.setCustomUserClaims(`tg${t}`, { role: "SuperAdmin" }); return t; };
  // emulator/suChannel stands in for Telegram's answer to "is this person in the channel?".
  const channel = db.doc("emulator/suChannel");
  const useChannel = async () => { if (!(await channel.get()).exists) await channel.set({ members: [] }); };
  const joinChannel = async (...ids) => channel.set({ members: FieldValue.arrayUnion(...ids) }, { merge: true });
  const createEvent = async (admin, over = {}) => {
    const r = await api("org/create", as(admin), { title: "Debate night", clubName: "Debate", branch: "Drujba", minutes: 120, seats: 0, ...over });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.event;
  };

  test("an SU admin makes an event (and its club) in the Mini App; students can't", async () => {
    const admin = await newAdmin();
    const student = await newPerson();
    const me = await api("me", as(admin));
    assert.equal(me.body.role, "admin");
    assert.deepEqual(me.body.tabs, ["checkin", "me", "events", "org", "report", "people"]);
    assert.equal((await api("org/create", as(student), { title: "Mine", clubName: "Mine", minutes: 60 })).status, 403);
    assert.equal((await api("org/create", as(admin), { title: "x", clubName: "Debate", minutes: 60 })).status, 400, "title too short");
    assert.equal((await api("org/create", as(admin), { title: "Long one", clubName: "Debate", minutes: 5000 })).status, 400);

    const ev = await createEvent(admin, { startsAt: "2030-01-15T18:30", seats: 30, place: "Room 204" });
    assert.equal(ev.startsAt, Date.UTC(2030, 0, 15, 13, 30), "18:30 in Tashkent");
    const doc = (await db.doc(`events/${ev.id}`).get()).data();
    assert.equal(doc.su, true);
    assert.equal(doc.approvalStatus, "Approved");
    assert.equal(doc.capacity, 30);
    assert.equal(doc.location, "Room 204");
    assert.equal(doc.locationType, "Physical", "the same value as an in-person event made on the website");
    assert.ok((await db.doc(`events/${ev.id}/private/su`).get()).data().secret, "the QR's secret is kept apart");
    const club = (await db.doc(`projects/${doc.projectId}`).get()).data();
    assert.equal(club.su, true);
    assert.equal(club.approvalStatus, "Approved");
    // The same club name again (any case) is the same club.
    const again = await createEvent(admin, { clubName: "debate" });
    assert.equal((await db.doc(`events/${again.id}`).get()).data().projectId, doc.projectId);
    const org = await api("org/events", as(admin));
    assert.ok(org.body.clubs.some((c) => c.id === doc.projectId && c.name === "Debate"));
    assert.ok(org.body.events.some((e) => e.id === ev.id));
  });

  test("signing up asks to join the channel first; a full event has a waitlist; a freed seat goes to the next", async () => {
    const admin = await newAdmin();
    await useChannel();
    const ev = await createEvent(admin, { startsAt: "2030-02-01T15:00", seats: 1 });
    const a = await newPerson("Aziz");
    const b = await newPerson("Bekzod");

    const gate = await api("register", as(a), { eventId: ev.id });
    assert.deepEqual([gate.body.ok, gate.body.error], [false, "channel"]);
    assert.ok((await db.doc(`users/tg${a}/private/account`).get()).data().su.gateShownAt, "remembered for the reports");
    await joinChannel(a, b);
    const going = await api("register", as(a), { eventId: ev.id, fresh: true });
    assert.deepEqual([going.body.ok, going.body.status], [true, "going"]);
    assert.ok((await db.doc(`users/tg${a}/private/account`).get()).data().su.joinedViaBotAt, "joined after being asked");
    const waiting = await api("register", as(b), { eventId: ev.id });
    assert.deepEqual([waiting.body.status, waiting.body.pos], ["waitlist", 1]);
    const list = await api("events", as(b));
    const mine = list.body.events.find((e) => e.id === ev.id);
    assert.deepEqual([mine.myStatus, mine.full, mine.signedUp], ["waitlist", true, 1]);

    assert.equal((await api("cancel", as(a), { eventId: ev.id })).body.ok, true);
    assert.equal((await db.doc(`events/${ev.id}/attendees/tg${b}`).get()).data().status, "Registered", "moved up from the waitlist");
    const counts = (await db.doc(`events/${ev.id}`).get()).data();
    assert.deepEqual([counts.registeredCount, counts.waitlistCount], [1, 0]);
    assert.equal((await db.doc(`events/${ev.id}/attendees/tg${a}`).get()).exists, false);

    // From the chat: the sign-up link in a channel post (/start r<id>).
    const c = await newPerson("Dilshod");
    await joinChannel(c);
    assert.equal(await message(c, `/start r${ev.id}`), 200);
    assert.equal((await db.doc(`events/${ev.id}/attendees/tg${c}`).get()).data().status, "Waitlisted");
  });

  test("check-in: scan the live QR, tap I came (after the channel check); old codes, closed check-in and repeats don't count", async () => {
    const admin = await newAdmin();
    await useChannel();
    const ev = await createEvent(admin, { seats: 0 }); // starts now, so check-in is open
    const live = await api("org/live", as(admin), { eventId: ev.id });
    assert.equal(live.status, 200, JSON.stringify(live.body));
    assert.equal(live.body.open, true);
    assert.match(live.body.svg, /^<svg/);
    assert.match(live.body.screenUrl, /\/screen\/\?e=[A-Za-z0-9]{20}&k=[0-9a-f]{20}$/);
    const code = `c${ev.id}_${live.body.step}`;

    const s = await newPerson("Sardor"); // walks in without signing up
    assert.equal((await api("came", as(s), { eventId: ev.id })).body.error, "scan", "no scan yet");
    assert.equal((await api("scan", as(s), { param: `c${ev.id}_000000` })).body.error, "expired");
    const scanned = await api("scan", as(s), { param: code });
    assert.equal(scanned.body.ok, true, JSON.stringify(scanned.body));
    assert.equal((await api("came", as(s), { eventId: ev.id })).body.error, "channel");
    await joinChannel(s);
    const counted = await api("came", as(s), { eventId: ev.id, fresh: true });
    assert.equal(counted.body.ok, true, JSON.stringify(counted.body));
    assert.equal(counted.body.stats.total, 1);
    const a = (await db.doc(`events/${ev.id}/attendees/tg${s}`).get()).data();
    assert.deepEqual([a.status, a.fan, a.checkedInBy], ["CheckedIn", true, "su"]);
    assert.equal((await db.doc(`events/${ev.id}`).get()).data().checkedInCount, 1);
    assert.equal((await api("scan", as(s), { param: code })).body.error, "already");

    // From the chat: the QR's link opens the bot with /start c<id>_<code>, then the I came button.
    const t = await newPerson("Timur");
    await joinChannel(t);
    assert.equal(await message(t, `/start ${code}`), 200);
    assert.equal((await db.doc(`suState/tg${t}`).get()).data().eventId, ev.id);
    assert.equal(await postTelegramUpdate({ update_id: 3, callback_query: { id: "cb2", from: { id: t, first_name: "Timur" }, data: `came:${ev.id}`, message: { chat: { id: t, type: "private" }, message_id: 9 } } }, secret), 200);
    assert.equal((await db.doc(`events/${ev.id}/attendees/tg${t}`).get()).data().status, "CheckedIn");

    // Closed by the organizer: scans stop counting.
    assert.equal((await api("org/checkin", as(admin), { eventId: ev.id, mode: "closed" })).status, 200);
    const late = await newPerson();
    assert.equal((await api("scan", as(late), { param: code })).body.error, "closed");
    assert.equal((await api("org/live", as(late), { eventId: ev.id })).status, 403, "only organizers see the QR");

    // The projector page needs the key from the organizer's link.
    const key = new URL(live.body.screenUrl).searchParams.get("k");
    assert.equal((await api("screen", {}, { eventId: ev.id, key })).body.checked, 2);
    assert.equal((await api("screen", {}, { eventId: ev.id, key: "0".repeat(20) })).status, 403);
  });

  test("check-in: 10 wrong codes in 10 minutes and every code is refused, the right one too", async () => {
    const admin = await newAdmin();
    const ev = await createEvent(admin, { seats: 0 });
    const live = await api("org/live", as(admin), { eventId: ev.id });
    const right = live.body.step;
    const wrong = String((Number(right) + 500000) % 1000000).padStart(6, "0");

    const s = await newPerson("Guesser");
    // Sent all at once: the count is kept in a transaction, so none slip past.
    const tries = await Promise.all(Array.from({ length: 10 }, () => api("scan", as(s), { param: `c${ev.id}_${wrong}` })));
    assert.deepEqual(tries.map((r) => r.body.error), Array(10).fill("expired"));
    assert.equal((await api("scan", as(s), { param: `c${ev.id}_${right}` })).body.error, "tooMany");
    assert.equal(await message(s, `/start c${ev.id}_${right}`), 200);
    assert.equal((await db.doc(`suState/tg${s}`).get()).exists, false, "the chat refuses it too");

    // The window over, codes count again.
    await db.doc(`users/tg${s}/private/rateLimits`).set({ suWrongCodes: { count: 10, windowStart: Timestamp.fromMillis(Date.now() - 11 * 60000) } }, { merge: true });
    assert.equal((await api("scan", as(s), { param: `c${ev.id}_${right}` })).body.ok, true);

    // Someone else's wrong codes don't count against you.
    const other = await newPerson("Bystander");
    assert.equal((await api("scan", as(other), { param: `c${ev.id}_${right}` })).body.ok, true);
  });

  test("reminders go once a day before and once an hour before; a cancelled event tells everyone", async () => {
    const admin = await newAdmin();
    const fns = await scheduled();
    const soon = await createEvent(admin, { startsAt: new Date(Date.now() + 5 * HOUR + 5 * 3600000).toISOString().slice(0, 16) });
    const p = await newPerson();
    await joinChannel(p);
    assert.equal((await api("register", as(p), { eventId: soon.id })).body.status, "going");
    await fns.suTick.run({}, {});
    assert.deepEqual((await db.doc(`events/${soon.id}`).get()).data().suReminded, { day: true, hour: false });
    await fns.suTick.run({}, {});
    assert.deepEqual((await db.doc(`events/${soon.id}`).get()).data().suReminded, { day: true, hour: false }, "once");

    assert.equal(await postTelegramUpdate({ update_id: 4, callback_query: { id: "cb3", from: { id: admin, first_name: "Admin" }, data: `cny:${soon.id}`, message: { chat: { id: admin, type: "private" }, message_id: 1 } } }, secret), 200);
    assert.equal((await db.doc(`events/${soon.id}`).get()).data().status, "Cancelled");
    const list = await api("events", as(p));
    assert.equal(list.body.events.some((e) => e.id === soon.id), false, "gone from the list");
  });

  // ---- step 3: clubs and leaders, a new event in the chat, branches ----
  const tap = (t, data) => postTelegramUpdate({ update_id: 5, callback_query: { id: `cb${t}`, from: { id: t, first_name: "Someone" }, data, message: { chat: { id: t, type: "private" }, message_id: 1 } } }, secret);
  const say = async (t, text) => assert.equal(await message(t, text), 200);
  const clubNamed = async (name) => (await db.collection("projects").where("su", "==", true).where("nameKey", "==", name.toLowerCase()).get()).docs[0];

  test("an SU admin adds a club and invites its leader by link; the leader runs only that club's events", async () => {
    const admin = await newAdmin();
    await tap(admin, "ca");
    await say(admin, "Zakovat");
    const club = await clubNamed("Zakovat");
    assert.ok(club, "the club was made");
    assert.equal(club.data().su, true);
    await tap(admin, `li:${club.id}`);
    const token = (await db.doc(`projects/${club.id}/private/su`).get()).data().invite;
    assert.match(token, /^[A-Za-z0-9_-]{12}$/);
    assert.equal(club.data().suInvite, undefined, "the code isn't on the club, which everyone can read");

    const leader = await newPerson("Laylo");
    assert.equal((await api("me", as(leader))).body.role, "student");
    await say(leader, `/start lead_${token}`);
    const member = (await db.doc(`projects/${club.id}/members/tg${leader}`).get()).data();
    assert.deepEqual([member.role, member.officerTitle], ["Leader", "President"]);
    const me = await api("me", as(leader));
    assert.equal(me.body.role, "leader");
    assert.deepEqual(me.body.clubs, [{ id: club.id, name: "Zakovat" }]);
    assert.deepEqual(me.body.tabs, ["checkin", "me", "events", "org", "report"], "no People tab for leaders");

    // Their own club only; no new clubs.
    const other = await createEvent(admin, { clubName: "Chess" });
    const org = await api("org/events", as(leader));
    assert.deepEqual(org.body.clubs.map((c) => c.id), [club.id]);
    assert.equal(org.body.canAddClub, false);
    assert.equal(org.body.events.some((e) => e.id === other.id), false);
    const mine = await api("org/create", as(leader), { title: "Quiz night", clubId: club.id, minutes: 90 });
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.equal((await api("org/create", as(leader), { title: "Not mine", clubId: (await clubNamed("Chess")).id, minutes: 90 })).status, 400);
    assert.equal((await api("org/create", as(leader), { title: "New club", clubName: "Robotics", minutes: 90 })).status, 403);
    assert.equal((await api("org/live", as(leader), { eventId: mine.body.event.id })).status, 200);
    assert.equal((await api("org/live", as(leader), { eventId: other.id })).status, 403);
    await tap(leader, `cny:${other.id}`);
    assert.notEqual((await db.doc(`events/${other.id}`).get()).data().status, "Cancelled", "can't cancel another club's event");
    await tap(leader, "clubs");
    await tap(leader, `li:${club.id}`);
    assert.equal((await db.doc(`projects/${club.id}/private/su`).get()).data().invite, token, "only admins make links");

    // A second leader is an Officer; a new link stops the old one.
    const second = await newPerson("Otabek");
    await say(second, `/start lead_${token}`);
    assert.equal((await db.doc(`projects/${club.id}/members/tg${second}`).get()).data().officerTitle, "Officer");
    await tap(admin, `ln:${club.id}`);
    assert.notEqual((await db.doc(`projects/${club.id}/private/su`).get()).data().invite, token);
    const third = await newPerson();
    await say(third, `/start lead_${token}`);
    assert.equal((await db.doc(`projects/${club.id}/members/tg${third}`).get()).exists, false, "the old link no longer works");

    // Removed: asked first, then back to a student.
    await tap(admin, `lr:${club.id}:tg${leader}`);
    assert.equal((await db.doc(`projects/${club.id}/members/tg${leader}`).get()).exists, true, "asking removes nobody");
    await tap(admin, `lx:${club.id}:tg${leader}`);
    assert.equal((await db.doc(`projects/${club.id}/members/tg${leader}`).get()).exists, false);
    assert.equal((await api("me", as(leader))).body.role, "student");
    assert.equal((await api("org/live", as(leader), { eventId: mine.body.event.id })).status, 403);
  });

  test("removing a club's only leader keeps the club and its events; the old invite link is dead", async () => {
    const admin = await newAdmin();
    const name = `Solo ${Date.now()}`;
    const ev = await createEvent(admin, { clubName: name, startsAt: new Date(Date.now() + 3 * 24 * HOUR).toISOString().slice(0, 16) });
    const club = await clubNamed(name);
    await tap(admin, `li:${club.id}`);
    const token = (await db.doc(`projects/${club.id}/private/su`).get()).data().invite;
    const leader = await newPerson("Only");
    await say(leader, `/start lead_${token}`);
    await eventually(async () => (await db.doc(`projects/${club.id}`).get()).data().leaderCount === 1);

    // Only SU admins remove leaders.
    await tap(leader, `lx:${club.id}:tg${leader}`);
    assert.equal((await db.doc(`projects/${club.id}/members/tg${leader}`).get()).exists, true);
    await tap(admin, `lx:${club.id}:tg${leader}`);
    assert.equal((await db.doc(`projects/${club.id}/members/tg${leader}`).get()).exists, false);
    // The count and the archiving run after the same delete: once the count is down, give the other a moment.
    await eventually(async () => (await db.doc(`projects/${club.id}`).get()).data().leaderCount === 0);
    await new Promise((r) => setTimeout(r, 2000));
    const after = (await db.doc(`projects/${club.id}`).get()).data();
    assert.equal(after.approvalStatus, "Approved");
    assert.equal(after.archivedAt, null);
    assert.equal((await db.doc(`events/${ev.id}`).get()).data().status, "Upcoming");
    assert.ok((await api("org/events", as(admin))).body.clubs.some((c) => c.id === club.id), "still in the admins' list");

    // The link they came in with no longer works; a new one does, and its first leader is the President.
    await say(leader, `/start lead_${token}`);
    assert.equal((await db.doc(`projects/${club.id}/members/tg${leader}`).get()).exists, false);
    await tap(admin, `li:${club.id}`);
    const fresh = (await db.doc(`projects/${club.id}/private/su`).get()).data().invite;
    assert.notEqual(fresh, token);
    const next = await newPerson("Next");
    await say(next, `/start lead_${fresh}`);
    assert.equal((await db.doc(`projects/${club.id}/members/tg${next}`).get()).data().officerTitle, "President");
  });

  test("an archived club: its invite link is dead, and adding it again opens the same club", async () => {
    const admin = await newAdmin();
    const name = `Closed ${Date.now()}`;
    await createEvent(admin, { clubName: name });
    const club = await clubNamed(name);
    await tap(admin, `li:${club.id}`);
    const token = (await db.doc(`projects/${club.id}/private/su`).get()).data().invite;
    await db.doc(`projects/${club.id}`).update({ approvalStatus: "Archived", archivedAt: Timestamp.now(), archivedBy: "System", archivedReason: "x" });

    const student = await newPerson();
    await say(student, `/start lead_${token}`);
    assert.equal((await db.doc(`projects/${club.id}/members/tg${student}`).get()).exists, false, "nobody joins a closed club");

    await tap(admin, "ca");
    await say(admin, name.toUpperCase());
    const found = await db.collection("projects").where("su", "==", true).where("nameKey", "==", name.toLowerCase()).get();
    assert.deepEqual(found.docs.map((d) => d.id), [club.id], "the same club, not a second one");
    const d = found.docs[0].data();
    assert.deepEqual([d.approvalStatus, d.archivedAt, d.archivedBy, d.archivedReason], ["Approved", null, null, undefined]);
    assert.ok((await api("org/events", as(admin))).body.clubs.some((c) => c.id === club.id));
    await say(student, `/start lead_${token}`);
    assert.equal((await db.doc(`projects/${club.id}/members/tg${student}`).get()).exists, false, "links from before stay dead");
  });

  test("deleting an event: leaders only before anyone checks in, SU admins any; sign-ups hear it's off; it's audited", async () => {
    const admin = await newAdmin();
    const name = `Origami ${Date.now()}`;
    const later = new Date(Date.now() + 3 * 24 * HOUR).toISOString().slice(0, 16);
    const ev = await createEvent(admin, { clubName: name, startsAt: later });
    const club = await clubNamed(name);
    const leader = await newPerson("Laylo");
    await db.doc(`projects/${club.id}/members/tg${leader}`).set({ userId: `tg${leader}`, projectId: club.id, role: "Leader", officerTitle: "President" });
    const s = await newPerson();
    await useChannel();
    await joinChannel(s);
    assert.equal((await api("register", as(s), { eventId: ev.id })).body.status, "going");
    await db.doc(`posts/p_${ev.id}`).set({ eventId: ev.id, title: "Come fold paper", authorId: `tg${admin}` });

    // Students can't, in the app or the chat.
    assert.equal((await api("org/delete", as(s), { eventId: ev.id })).status, 403);
    await tap(s, `dly:${ev.id}`);
    assert.equal((await db.doc(`events/${ev.id}`).get()).exists, true);
    // The leader may (nobody checked in yet): the app says so once, not on every refresh. Asking deletes nothing.
    assert.equal((await api("org/live", as(leader), { eventId: ev.id, first: true })).body.canDelete, true);
    assert.equal((await api("org/live", as(leader), { eventId: ev.id })).body.canDelete, undefined);
    await tap(leader, `dl:${ev.id}`);
    assert.equal((await db.doc(`events/${ev.id}`).get()).exists, true, "asking deletes nothing");
    await tap(leader, `dly:${ev.id}`);
    // Gone with everything in it; posts that showed it keep their text.
    assert.equal((await db.doc(`events/${ev.id}`).get()).exists, false);
    assert.equal((await db.doc(`events/${ev.id}/attendees/tg${s}`).get()).exists, false);
    assert.equal((await db.doc(`events/${ev.id}/private/su`).get()).exists, false);
    assert.equal((await db.doc(`posts/p_${ev.id}`).get()).data().title, "Come fold paper");
    assert.equal((await db.doc(`posts/p_${ev.id}`).get()).data().eventId, null);
    const audit = (await db.collection("auditLog").where("targetId", "==", ev.id).get()).docs.map((d) => d.data());
    assert.deepEqual(audit.map((a) => [a.action, a.adminId, a.metadata.by, a.metadata.title, a.metadata.checkins]), [["deleteEvent", `tg${leader}`, "Leader", "Debate night", 0]]);
    assert.equal((await api("events", as(s))).body.events.some((e) => e.id === ev.id), false);
    assert.equal((await api("org/delete", as(admin), { eventId: ev.id })).status, 404, "already gone");

    // Someone checked in: the leader can't (by the records, even if the counter says 0); an SU admin can.
    const ev2 = await createEvent(admin, { clubName: name });
    await db.doc(`events/${ev2.id}/attendees/tg${s}`).set({ userId: `tg${s}`, status: "CheckedIn", checkedInAt: Timestamp.now(), spots: 1 });
    assert.equal((await api("me", as(s))).body.stats.total, 1);
    const refused = await api("org/delete", as(leader), { eventId: ev2.id });
    assert.deepEqual([refused.status, /only an SU admin/.test(refused.body.error)], [403, true]);
    await tap(leader, `dly:${ev2.id}`);
    assert.equal((await db.doc(`events/${ev2.id}`).get()).exists, true);
    await db.doc(`events/${ev2.id}`).update({ checkedInCount: 1 });
    assert.equal((await api("org/live", as(leader), { eventId: ev2.id, first: true })).body.canDelete, false, "no button for them");
    assert.equal((await api("org/live", as(admin), { eventId: ev2.id, first: true })).body.canDelete, true);
    const done = await api("org/delete", as(admin), { eventId: ev2.id });
    assert.deepEqual([done.status, done.body.deleted], [200, true]);
    assert.equal((await db.doc(`events/${ev2.id}`).get()).exists, false);
    assert.equal((await api("me", as(s))).body.stats.total, 0, "the check-in stops counting");
    const audit2 = (await db.collection("auditLog").where("targetId", "==", ev2.id).get()).docs.map((d) => d.data());
    assert.deepEqual(audit2.map((a) => [a.metadata.by, a.metadata.checkins]), [["SU admin", 1]]);

    // Another club's leader can't touch it.
    const ev3 = await createEvent(admin, { clubName: `Other ${Date.now()}` });
    assert.equal((await api("org/delete", as(leader), { eventId: ev3.id })).status, 403);
    assert.equal((await db.doc(`events/${ev3.id}`).get()).exists, true);
  });

  test("a leader makes an event step by step in the chat", async () => {
    const admin = await newAdmin();
    const ev0 = await createEvent(admin, { clubName: "Photo Club" });
    const club = (await db.doc(`events/${ev0.id}`).get()).data().projectId;
    await tap(admin, `li:${club}`);
    const token = (await db.doc(`projects/${club}/private/su`).get()).data().invite;
    const leader = await newPerson("Madina");
    await say(leader, `/start lead_${token}`);

    await tap(leader, "new");
    await say(leader, "Photo walk");
    await say(leader, "Chess"); // not their club: asked again
    assert.equal((await db.doc(`suState/tg${leader}`).get()).data().step, "new:club");
    await tap(leader, `nc:${club}`);
    await tap(leader, "nb:0");
    await say(leader, "2030-31-02 18:00"); // not a date: asked again
    assert.equal((await db.doc(`suState/tg${leader}`).get()).data().step, "new:when");
    await say(leader, "2030-03-02 18:00");
    await say(leader, "75");
    await say(leader, "Courtyard");
    await tap(leader, "ns");
    const draft = (await db.doc(`suState/tg${leader}`).get()).data();
    assert.equal(draft.step, "new:confirm");
    await tap(leader, "nf:save");
    assert.equal((await db.doc(`suState/tg${leader}`).get()).exists, false);
    const made = (await db.collection("events").where("su", "==", true).where("title", "==", "Photo walk").get()).docs.map((d) => d.data());
    assert.equal(made.length, 1);
    assert.equal(made[0].projectId, club);
    assert.equal(made[0].location, "Courtyard");
    assert.equal(made[0].startDateTime.toMillis(), Date.UTC(2030, 2, 2, 13, 0));
    assert.equal(made[0].endDateTime.toMillis() - made[0].startDateTime.toMillis(), 75 * 60000);
    assert.equal(made[0].capacity, null);

    // /cancel stops it; students can't start one.
    await tap(leader, "new");
    await say(leader, "/cancel");
    assert.equal((await db.doc(`suState/tg${leader}`).get()).exists, false);
    const student = await newPerson();
    await tap(student, "new");
    assert.equal((await db.doc(`suState/tg${student}`).get()).exists, false);
  });

  test("SU events: no club, open to everyone; everything on Sundays by default; organizers get a sign-up link", async () => {
    const admin = await newAdmin();
    // In the app: "su" instead of a club makes an SU event, hosted by one Student Union project that isn't a club.
    const r = await api("org/create", as(admin), { title: "SU Sunday fair", clubId: "su", branch: "Drujba", minutes: 120, seats: 0 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.event.kind, "event");
    assert.match(r.body.signUpLink, /\?start=r[A-Za-z0-9]{20}$/);
    const d = (await db.doc(`events/${r.body.event.id}`).get()).data();
    assert.equal(d.suKind, "event");
    assert.equal(d.organizerName, "Student Union");
    const host = (await db.doc(`projects/${d.projectId}`).get()).data();
    assert.equal(host.suHost, true);
    assert.notEqual(host.su, true, "not an SU club");
    const r2 = await api("org/create", as(admin), { title: "SU Sunday two", clubId: "su", minutes: 60 });
    assert.equal((await db.doc(`events/${r2.body.event.id}`).get()).data().projectId, d.projectId, "one host for all SU events");
    const list = await api("org/events", as(admin));
    assert.equal(list.body.canSuEvent, true);
    assert.ok(!list.body.clubs.some((c) => c.id === d.projectId), "the host isn't in the club list");
    assert.match(list.body.nextSunday, /^\d{4}-\d{2}-\d{2} 14:00$/);
    assert.equal(new Date(Date.parse(list.body.nextSunday.replace(" ", "T") + ":00Z")).getUTCDay(), 0, "a Sunday");
    // Club meetings stay club meetings; students can't make SU events.
    const club = await createEvent(admin, { clubName: "Debate" });
    assert.equal(club.kind, "club");
    assert.equal((await api("org/create", as(await newPerson()), { title: "Nope", clubId: "su", minutes: 60 })).status, 403);
    const live = await api("org/live", as(admin), { eventId: r.body.event.id, first: true });
    assert.equal(live.body.signUpLink, r.body.signUpLink);

    // In the chat: ⭐ SU event, then a bare time means the next Sunday at that time.
    await tap(admin, "new");
    await say(admin, "Sunday quiz");
    await tap(admin, "nc:su");
    await tap(admin, "nb:0");
    await say(admin, "15:30");
    await say(admin, "90");
    await tap(admin, "np");
    await tap(admin, "ns");
    await tap(admin, "nf:save");
    const made = (await db.collection("events").where("su", "==", true).where("title", "==", "Sunday quiz").get()).docs.map((x) => x.data());
    assert.equal(made.length, 1);
    assert.equal(made[0].suKind, "event");
    const local = new Date(made[0].startDateTime.toMillis() + 5 * HOUR);
    assert.equal(local.getUTCDay(), 0, "on a Sunday");
    assert.equal(`${local.getUTCHours()}:${local.getUTCMinutes()}`, "15:30");
    assert.ok(made[0].startDateTime.toMillis() > Date.now());

    // Club meetings are on Sundays too.
    const clubId = (await db.doc(`events/${club.id}`).get()).data().projectId;
    await tap(admin, "new");
    await say(admin, "Debate practice");
    await tap(admin, `nc:${clubId}`);
    await tap(admin, "nb:0");
    await say(admin, "16:00");
    await say(admin, "60");
    await tap(admin, "np");
    await tap(admin, "ns");
    await tap(admin, "nf:save");
    const meet = (await db.collection("events").where("su", "==", true).where("title", "==", "Debate practice").get()).docs.map((x) => x.data());
    assert.equal(meet[0].suKind, "club");
    const at = new Date(meet[0].startDateTime.toMillis() + 5 * HOUR);
    assert.equal(at.getUTCDay(), 0, "on a Sunday");
    assert.equal(at.getUTCHours(), 16);
  });

  test("an event's page shows who made it, when, and who came; only its organizers see it", async () => {
    const admin = await newAdmin();
    await useChannel();
    const ev = (await api("org/create", as(admin, "Admin"), { title: "Volleyball", clubId: "su", branch: "Drujba", minutes: 120 })).body.event;
    const live = await api("org/live", as(admin), { eventId: ev.id });
    const s = await newPerson("Sardor");
    await joinChannel(s);
    assert.equal((await api("scan", as(s), { param: `c${ev.id}_${live.body.step}` })).body.ok, true);
    assert.equal((await api("came", as(s), { eventId: ev.id })).body.ok, true);
    const page = await api("org/event", as(admin), { eventId: ev.id });
    assert.equal(page.status, 200, JSON.stringify(page.body));
    assert.equal(page.body.madeBy.uid, `tg${admin}`);
    assert.equal(page.body.madeBy.name, (await db.doc(`users/tg${admin}`).get()).data().fullName);
    assert.ok(page.body.createdAt > Date.now() - 10 * 60 * 1000);
    assert.equal(page.body.counted, 1);
    assert.deepEqual(page.body.people.map((p) => [p.name, p.came]), [[(await db.doc(`users/tg${s}`).get()).data().fullName, true]]);
    assert.equal((await api("org/event", as(s), { eventId: ev.id })).status, 403, "students can't");
  });

  // What the bot sends back for a tap: the handler is run here, where its logged (never sent) messages can be read.
  const repliesTo = async (t, data) => {
    await scheduled(); // loads the built functions
    const { handleSuCallback } = (await import("../../functions/lib/su.js")).default;
    const [log, emulator, sent] = [console.log, process.env.FUNCTIONS_EMULATOR, []];
    process.env.FUNCTIONS_EMULATOR = "true";
    console.log = (line, ...rest) => {
      const m = /^\[telegram\] sendMessage (.*)$/s.exec(String(line));
      if (m) sent.push(JSON.parse(m[1])); else log(line, ...rest);
    };
    try {
      await handleSuCallback({ id: `cb${t}`, from: { id: t, first_name: "Someone" }, data, message: { chat: { id: t } } });
    } finally {
      console.log = log;
      if (emulator === undefined) delete process.env.FUNCTIONS_EMULATOR; else process.env.FUNCTIONS_EMULATOR = emulator;
    }
    return sent;
  };

  test("an SU admin types a new club's name while making an event in the chat", async () => {
    const admin = await newAdmin();
    const name = `Origami ${Date.now()}`;
    await tap(admin, "new");
    await say(admin, "Paper cranes");
    await say(admin, name);
    const draft = (await db.doc(`suState/tg${admin}`).get()).data();
    assert.deepEqual([draft.step, draft.data.clubName, "clubId" in draft.data], ["new:branch", name, false]);
    await tap(admin, "nb:0");
    await say(admin, "15:00");
    await say(admin, "60");
    await tap(admin, "np");
    await tap(admin, "ns");
    await tap(admin, "nf:save");
    const made = (await db.collection("events").where("su", "==", true).where("organizerName", "==", name).get()).docs.map((x) => x.data());
    assert.deepEqual(made.map((e) => [e.title, e.suKind]), [["Paper cranes", "club"]]);
    assert.equal(made[0].projectId, (await clubNamed(name)).id);
  });

  test("the event card's sign-up link button sends the link, to its organizers only", async () => {
    const admin = await newAdmin();
    const ev = await createEvent(admin);
    const card = await repliesTo(admin, `ev:${ev.id}`);
    assert.ok(card[0].reply_markup.inline_keyboard.flat().some((b) => b.callback_data === `sl:${ev.id}`));
    const [reply, ...more] = await repliesTo(admin, `sl:${ev.id}`);
    assert.equal(more.length, 0);
    assert.match(reply.text, new RegExp(`\\?start=r${ev.id}`));
    assert.match(reply.reply_markup.inline_keyboard[0][0].url, /^https:\/\/t\.me\/share\/url\?url=/);
    const student = await newPerson();
    for (const r of await repliesTo(student, `sl:${ev.id}`)) assert.doesNotMatch(r.text, /start=r/);
  });

  // Everything the bot would send while fn runs here (calls to Telegram are only logged in the emulator).
  const botCalls = async (fn) => {
    await scheduled(); // loads the built functions
    const su = (await import("../../functions/lib/su.js")).default;
    const [log, emulator, calls] = [console.log, process.env.FUNCTIONS_EMULATOR, []];
    process.env.FUNCTIONS_EMULATOR = "true";
    console.log = (line, ...rest) => {
      const m = /^\[telegram\] (\w+) (.*)$/s.exec(String(line));
      if (m) calls.push({ method: m[1], ...JSON.parse(m[2].replace(/ \+ \S+ \(\d+ bytes\)$/, "")) }); else log(line, ...rest);
    };
    try { await fn(su); } finally {
      console.log = log;
      if (emulator === undefined) delete process.env.FUNCTIONS_EMULATOR; else process.env.FUNCTIONS_EMULATOR = emulator;
    }
    return calls;
  };
  const tapHere = (t, data) => botCalls((su) => su.handleSuCallback({ id: `cb${t}`, from: { id: t, first_name: "Someone" }, data, message: { chat: { id: t } } }));
  const sayHere = (t, text) => botCalls((su) => su.handleSuMessage(t, { id: t, first_name: "Someone" }, text));
  const textsTo = (calls, t) => calls.filter((c) => c.method === "sendMessage" && c.chat_id === t).map((c) => c.text);
  const stampOf = (ms) => new Date(ms + 5 * HOUR).toISOString().slice(0, 16).replace("T", " ");
  const inDays = (n, hh = "18:00") => `${new Date(Date.now() + n * 24 * HOUR + 5 * HOUR).toISOString().slice(0, 10)} ${hh}`;

  test("when handling a message or tap fails, the person still gets an answer (private chats only)", async () => {
    const t = tgId();
    const fromMessage = await botCalls((su) => su.replyToFailedUpdate({ message: { chat: { id: t, type: "private" } } }));
    assert.equal(textsTo(fromMessage, t).length, 1);
    assert.match(textsTo(fromMessage, t)[0], /something went wrong/i);
    const fromTap = await botCalls((su) => su.replyToFailedUpdate({ callback_query: { id: "q1", from: { id: t }, message: { chat: { id: t, type: "private" } } } }));
    assert.deepEqual(fromTap.map((c) => c.method), ["answerCallbackQuery", "sendMessage"]);
    const inGroup = await botCalls((su) => su.replyToFailedUpdate({ message: { chat: { id: -100123, type: "supergroup" } } }));
    assert.deepEqual(inGroup, [], "groups are never answered");
  });

  test("organizers edit an event: people on it hear about a new time or place; more seats go to the waitlist", async () => {
    const admin = await newAdmin();
    const ev = await createEvent(admin, { startsAt: inDays(3), seats: 1, place: "Hall" });
    const [a, b] = [await newPerson("Aziz"), await newPerson("Bobur")];
    await useChannel();
    await joinChannel(a, b);
    assert.equal((await api("register", as(a), { eventId: ev.id })).body.status, "going");
    assert.equal((await api("register", as(b), { eventId: ev.id })).body.status, "waitlist");
    const page = (await api("org/event", as(admin), { eventId: ev.id })).body;
    assert.equal(page.edit.minutes, 120);
    assert.deepEqual(page.message, { reach: 2, left: 10 });
    const doc = () => db.doc(`events/${ev.id}`).get().then((d) => d.data());

    // A student can't; a title alone tells no one.
    assert.equal((await api("org/edit", as(a), { eventId: ev.id, title: "Mine now" })).status, 403);
    let r = await api("org/edit", as(admin), { eventId: ev.id, title: "Debate final" });
    assert.deepEqual([r.status, r.body.told, (await doc()).title], [200, 0, "Debate final"]);
    assert.equal((await api("org/edit", as(admin), { eventId: ev.id, title: "x" })).status, 400);

    // A new start (from the app's form): both hear, and the reminders start over.
    await db.doc(`events/${ev.id}`).update({ suReminded: { day: true, hour: false } });
    const later = inDays(4, "15:00");
    r = await api("org/edit", as(admin), { eventId: ev.id, startsAt: later.replace(" ", "T"), minutes: 90 });
    assert.deepEqual([r.status, r.body.told], [200, 2], JSON.stringify(r.body));
    let d = await doc();
    assert.equal(d.endDateTime.toMillis() - d.startDateTime.toMillis(), 90 * 60000);
    assert.deepEqual(d.suReminded, { day: false, hour: false });
    assert.equal((await api("org/edit", as(admin), { eventId: ev.id, startsAt: "2020-01-01T10:00" })).status, 400, "not in the past");

    // More seats: the waitlist gets them. Fewer: nobody loses theirs.
    r = await api("org/edit", as(admin), { eventId: ev.id, seats: 2 });
    assert.equal(r.body.promoted, 1);
    assert.equal((await db.doc(`events/${ev.id}/attendees/tg${b}`).get()).data().status, "Registered");
    d = await doc();
    assert.deepEqual([d.registeredCount, d.waitlistCount, d.capacity], [2, 0, 2]);
    r = await api("org/edit", as(admin), { eventId: ev.id, seats: 1 });
    assert.match(r.body.saved, /1 more person is signed up than the new limit/);
    assert.equal((await doc()).registeredCount, 2);

    // In the chat: ✏️ Edit → Place → typed; Length by a button; a bare time keeps the day.
    const menu = await tapHere(admin, `ed:${ev.id}`);
    assert.ok(menu.find((x) => x.method === "sendMessage").reply_markup.inline_keyboard.flat().some((x) => x.callback_data === `ef:${ev.id}:place`));
    await tap(admin, `ef:${ev.id}:place`);
    assert.equal((await db.doc(`suState/tg${admin}`).get()).data().step, "edit:place");
    const placed = await sayHere(admin, "Room 204");
    assert.equal((await doc()).location, "Room 204");
    assert.equal(textsTo(placed, a).length, 1, "told about the new place");
    assert.match(textsTo(placed, a)[0], /has changed[\s\S]*Room 204/);
    assert.equal((await db.doc(`suState/tg${admin}`).get()).exists, false);
    await tap(admin, `ex:${ev.id}:dur:60`);
    d = await doc();
    assert.equal(d.endDateTime.toMillis() - d.startDateTime.toMillis(), 60 * 60000);
    await tap(admin, `ef:${ev.id}:when`);
    await say(admin, "17:30");
    assert.equal((await doc()).startDateTime.toMillis(), Date.parse(`${later.slice(0, 10)}T17:30:00+05:00`));
    // Not for students; not for a cancelled event.
    await tap(a, `ex:${ev.id}:dur:180`);
    d = await doc();
    assert.equal(d.endDateTime.toMillis() - d.startDateTime.toMillis(), 60 * 60000);
    await tap(admin, `cny:${ev.id}`);
    assert.equal((await api("org/edit", as(admin), { eventId: ev.id, title: "Back on" })).status, 400);
    assert.equal((await api("org/event", as(admin), { eventId: ev.id })).body.edit, null);
  });

  test("the same event again next Sunday: filled in from the event, checked and saved like a new one", async () => {
    const admin = await newAdmin();
    const name = `Chess ${Date.now()}`;
    const ev = await createEvent(admin, { clubName: name, startsAt: inDays(2, "16:30"), minutes: 90, seats: 12, place: "Room 5" });
    const club = await clubNamed(name);
    const page = (await api("org/event", as(admin), { eventId: ev.id })).body;
    const sunday = (stamp) => new Date(Date.parse(`${stamp.replace(" ", "T")}:00Z`)).getUTCDay() === 0;
    assert.ok(sunday(page.repeat.when) && page.repeat.when.endsWith("16:30"), page.repeat.when);
    assert.deepEqual([page.repeat.clubId, page.repeat.minutes, page.repeat.seats, page.repeat.place], [club.id, 90, 12, "Room 5"]);

    // In the chat it's the new-event preview, ready to save.
    await tap(admin, `rn:${ev.id}`);
    const st = (await db.doc(`suState/tg${admin}`).get()).data();
    assert.equal(st.step, "new:confirm");
    assert.equal(stampOf(st.data.startsAt), page.repeat.when);
    await tap(admin, "nf:save");
    const copies = (await db.collection("events").where("projectId", "==", club.id).where("title", "==", "Debate night").get()).docs.map((x) => x.data());
    assert.equal(copies.length, 2);
    const copy = copies.find((x) => x.startDateTime.toMillis() !== Date.parse(`${inDays(2, "16:30").replace(" ", "T")}:00+05:00`));
    assert.deepEqual([copy.location, copy.capacity, (copy.endDateTime.toMillis() - copy.startDateTime.toMillis()) / 60000], ["Room 5", 12, 90]);

    // A leader can't repeat an SU event (only SU admins make those).
    const su = (await api("org/create", as(admin), { title: "SU fair", clubId: "su", minutes: 60 })).body.event;
    const leader = await newPerson("Laylo");
    await db.doc(`projects/${club.id}/members/tg${leader}`).set({ userId: `tg${leader}`, projectId: club.id, role: "Leader", officerTitle: "President" });
    assert.notEqual((await api("org/event", as(leader), { eventId: ev.id })).body.repeat, null);
    assert.equal((await api("org/event", as(leader), { eventId: su.id })).status, 403, "not their event at all");
  });

  test("organizers message everyone on an event (signed up, waiting or came), up to 10 times", async () => {
    const admin = await newAdmin();
    const ev = await createEvent(admin, { seats: 1 });
    const [a, b, c] = [await newPerson("Aziz"), await newPerson("Bobur"), await newPerson("Camila")];
    await useChannel();
    await joinChannel(a, b);
    await api("register", as(a), { eventId: ev.id });
    await api("register", as(b), { eventId: ev.id });
    await db.doc(`events/${ev.id}/attendees/tg${c}`).set({ userId: `tg${c}`, status: "CheckedIn", checkedInAt: Timestamp.now(), spots: 1, fan: true });

    assert.equal((await api("org/message", as(a), { eventId: ev.id, text: "hi" })).status, 403);
    assert.equal((await api("org/message", as(admin), { eventId: ev.id, text: "   " })).status, 400);
    const sent = await api("org/message", as(admin), { eventId: ev.id, text: "We're in room 204.\nBring a pen!" });
    assert.deepEqual(sent.body, { sent: 3, left: 9 });

    // In the chat: ✉️, the text, a preview, then Send.
    const asked = await tapHere(admin, `mg:${ev.id}`);
    assert.match(textsTo(asked, admin)[0], /<b>3<\/b> people/);
    assert.equal((await db.doc(`suState/tg${admin}`).get()).data().step, "msg");
    const preview = await sayHere(admin, "Starting <now>!");
    assert.match(textsTo(preview, admin)[0], /Starting &lt;now&gt;!/, "their text is shown as text");
    const out = await tapHere(admin, `my:${ev.id}`);
    for (const t of [a, b, c]) assert.match(textsTo(out, t)[0] || "", /📣 <b>Debate night<\/b>\n<i>From Debate<\/i>\n\nStarting &lt;now&gt;!/);
    assert.match(textsTo(out, admin)[0], /Sent to 3 people\. 8 messages left/);
    assert.equal(textsTo(await tapHere(admin, `my:${ev.id}`), admin).some((x) => /Sent to/.test(x)), false, "a second tap sends nothing");

    await db.doc(`events/${ev.id}`).update({ suMessages: 10 });
    assert.equal((await api("org/message", as(admin), { eventId: ev.id, text: "One more" })).status, 429);
    const empty = await createEvent(admin);
    assert.equal((await api("org/message", as(admin), { eventId: empty.id, text: "Anyone?" })).status, 400, "no one to message");
  });

  // A tap on a button of message 7 in the person's chat, as Telegram sends it.
  const tapOn = (t, data) => botCalls((su) => su.handleSuCallback({ id: `cb${t}`, from: { id: t, first_name: "Someone" }, data, message: { chat: { id: t }, message_id: 7 } }));
  const shown = (calls, t) => calls.filter((c) => c.chat_id === t && (c.method === "editMessageText" || c.method === "sendMessage"));
  const buttons = (call) => (call.reply_markup?.inline_keyboard || []).flat().map((b) => b.callback_data || b.url || b.web_app?.url);

  test("a tap replaces the message it was on (no pile of old menus); every screen has a way back", async () => {
    const admin = await newAdmin();
    const [open, full] = [await createEvent(admin, { title: "Open mic", seats: 5 }), await createEvent(admin, { title: "Tiny talk", seats: 1 })];
    const [a, b] = [await newPerson("Aziz"), await newPerson("Bobur")];
    await useChannel();
    await joinChannel(a, b);
    await api("register", as(a), { eventId: open.id });
    await api("register", as(b), { eventId: full.id });

    // Events: one edit of message 7, nothing new in the chat.
    let calls = await tapOn(a, "list");
    assert.deepEqual(shown(calls, a).map((c) => [c.method, c.message_id]), [["editMessageText", 7]]);
    const list = shown(calls, a)[0];
    assert.match(list.text, /<b>\w{3} \d{1,2} \w{3}<\/b>/, "a heading per day");
    assert.match(list.text, /Open mic · .*✅ you’re signed up/);
    assert.match(list.text, /Tiny talk · .*🔴 full, waitlist open/);
    assert.ok(buttons(list).includes(`se:${open.id}`) && buttons(list).includes("home") && buttons(list).includes("mine"));
    assert.ok(list.reply_markup.inline_keyboard.flat().find((x) => x.callback_data === `se:${open.id}`).text.startsWith("✅ "));
    assert.match(shown(await tapOn(b, "list"), b)[0].text, /Open mic · .*4 seats left/);

    // An event, from the list and from My events: Back goes where they came from.
    let ev = shown(await tapOn(a, `se:${open.id}`), a)[0];
    assert.ok(buttons(ev).includes(`cx:${open.id}`) && buttons(ev).includes("list") && buttons(ev).includes("home"));
    assert.match(ev.text, /✅ you’re signed up/);
    ev = shown(await tapOn(a, `se:${open.id}:m`), a)[0];
    assert.ok(buttons(ev).includes("mine"));
    const mine = shown(await tapOn(a, "mine"), a)[0];
    assert.ok(buttons(mine).includes(`se:${open.id}:m`) && buttons(mine).includes("list") && buttons(mine).includes("home"));

    // Home: students get the app, events and their events (and Start a club); no organizer buttons.
    const home = shown(await tapOn(a, "home"), a)[0];
    assert.deepEqual(buttons(home).filter((x) => !x.startsWith("http")), ["list", "mine", "rq"]);
    // Organizers: one more button, and their tools behind it (SU admins also clubs and branches).
    assert.ok(buttons(shown(await tapOn(admin, "home"), admin)[0]).includes("org"));
    const org = shown(await tapOn(admin, "org"), admin)[0];
    for (const x of ["new", "admin", "rep:lw", "clubs", "br", "home"]) assert.ok(buttons(org).includes(x), x);
    assert.equal(shown(await tapOn(a, "org"), a)[0].text.includes("Organizer"), false, "students don't get it");

    // Without a message to edit (an old client), it still answers with a new message.
    calls = await tapHere(a, "list");
    assert.deepEqual(shown(calls, a).map((c) => c.method), ["sendMessage"]);
  });

  test("cancelling a sign-up asks first; Yes gives the seat to the waitlist, No keeps it", async () => {
    const admin = await newAdmin();
    const ev = await createEvent(admin, { seats: 1, startsAt: inDays(2) });
    const [a, b] = [await newPerson("Aziz"), await newPerson("Bobur")];
    await useChannel();
    await joinChannel(a, b);
    await api("register", as(a), { eventId: ev.id });
    await api("register", as(b), { eventId: ev.id });
    const status = async (t) => (await db.doc(`events/${ev.id}/attendees/tg${t}`).get()).data()?.status ?? "none";

    const ask = shown(await tapOn(a, `cx:${ev.id}`), a)[0];
    assert.match(ask.text, /Cancel your sign-up for <b>Debate night<\/b>\?/);
    assert.deepEqual(buttons(ask), [`cxy:${ev.id}`, `se:${ev.id}`]);
    assert.equal(await status(a), "Registered", "nothing happens before Yes");
    assert.match(shown(await tapOn(b, `cx:${ev.id}`), b)[0].text, /place on the waitlist/);

    const done = await tapOn(a, `cxy:${ev.id}`);
    assert.match(shown(done, a)[0].text, /is cancelled/);
    assert.ok(buttons(shown(done, a)[0]).includes("mine"), "where to go next");
    assert.deepEqual([await status(a), await status(b)], ["none", "Registered"]);
    assert.equal(done.filter((c) => c.chat_id === b && c.method === "sendMessage").length, 1, "Bobur hears with a new message");
    // An old Yes button once it's done: just the event again.
    assert.match(shown(await tapOn(a, `cxy:${ev.id}`), a)[0].text, /Debate night/);
  });

  test("an organizer's event card: the main actions, the rest under More; replies to taps stay one message", async () => {
    const admin = await newAdmin();
    const ev = await createEvent(admin);
    const card = shown(await tapOn(admin, `ev:${ev.id}`), admin)[0];
    assert.equal(card.method, "editMessageText");
    for (const x of [`sl:${ev.id}`, `ed:${ev.id}`, `mg:${ev.id}`, `ev:${ev.id}:r`, `mo:${ev.id}`, "admin"]) assert.ok(buttons(card).includes(x), x);
    for (const x of [`csv:${ev.id}`, `cn:${ev.id}`, `rp:${ev.id}`]) assert.ok(!buttons(card).includes(x), x);
    const more = shown(await tapOn(admin, `mo:${ev.id}`), admin)[0];
    for (const x of [`csv:${ev.id}`, `ci:${ev.id}:open`, `rp:${ev.id}`, `rn:${ev.id}`, `cn:${ev.id}`, `dl:${ev.id}`, `ev:${ev.id}`]) assert.ok(buttons(more).includes(x), x);

    // Opening check-in stays on More, now with Close.
    const ci = shown(await tapOn(admin, `ci:${ev.id}:open`), admin);
    assert.equal(ci.length, 1);
    assert.ok(buttons(ci[0]).includes(`ci:${ev.id}:closed`));
    // A change by button: what happened and the card, in one message.
    const saved = shown(await tapOn(admin, `ex:${ev.id}:dur:60`), admin);
    assert.equal(saved.length, 1);
    assert.match(saved[0].text, /^✅ Saved\.[\s\S]*Debate night/);
    // The sign-up link is a new message, to keep and forward; the card stays as it was.
    const link = shown(await tapOn(admin, `sl:${ev.id}`), admin);
    assert.deepEqual(link.map((c) => c.method), ["sendMessage"]);
    // Back from a message question drops it, so the next text isn't sent to anyone.
    await useChannel();
    const s1 = await newPerson("Sevara");
    await joinChannel(s1);
    await api("register", as(s1), { eventId: ev.id });
    await tapOn(admin, `mg:${ev.id}`);
    assert.equal((await db.doc(`suState/tg${admin}`).get()).data().step, "msg");
    await tapOn(admin, `ev:${ev.id}`);
    assert.equal((await db.doc(`suState/tg${admin}`).get()).exists, false);
  });

  test("each tap is answered once, at the end, with a small pop-up when something happened", async () => {
    const admin = await newAdmin();
    const ev = await createEvent(admin, { startsAt: inDays(2), seats: 5 });
    const [a, b] = [await newPerson("Aziz"), await newPerson("Bobur")];
    await useChannel();
    await joinChannel(a);
    const answers = (calls) => calls.filter((c) => c.method === "answerCallbackQuery");
    const popOf = async (t, data) => {
      const calls = await tapOn(t, data);
      assert.equal(answers(calls).length, 1, `${data}: answered once`);
      assert.equal(calls.at(-1).method, "answerCallbackQuery", `${data}: answered after the reply`);
      return answers(calls)[0];
    };

    assert.equal((await popOf(a, `rg:${ev.id}`)).text, "✅ You’re signed up");
    assert.equal((await popOf(a, `rg:${ev.id}`)).text, undefined, "already signed up: nothing new");
    assert.equal((await popOf(a, "list")).text, undefined, "moving around: no pop-up");
    assert.equal((await popOf(a, `cxy:${ev.id}`)).text, "Sign-up cancelled");
    assert.equal((await popOf(admin, `ci:${ev.id}:open`)).text, "🔓 Check-in is open");
    assert.equal((await popOf(admin, `ev:${ev.id}:r`)).text, "🔄 Up to date");
    assert.equal((await popOf(admin, `ev:${ev.id}`)).text, undefined);
    assert.equal((await popOf(admin, `ex:${ev.id}:dur:60`)).text, "✅ Saved");
    // The attendance list: answered before the file goes, so the button doesn't spin meanwhile.
    const csv = await tapOn(admin, `csv:${ev.id}`);
    assert.deepEqual(csv.map((c) => c.method), ["answerCallbackQuery", "sendDocument"]);
    // Not in the channel yet: "I've joined" says so in an alert, and nothing else.
    await tapOn(b, `rg:${ev.id}`);
    const notYet = await tapOn(b, "gate");
    assert.deepEqual(notYet.map((c) => c.method), ["answerCallbackQuery"]);
    assert.equal(notYet[0].show_alert, true);
    assert.match(notYet[0].text, /can’t see you in the channel/);
  });

  test("someone signing up or cancelling gets their answer before the channel post is updated", async () => {
    const admin = await newAdmin();
    const ev = await createEvent(admin, { startsAt: inDays(2), seats: 5 });
    await db.doc(`events/${ev.id}`).update({ suPost: { chatId: "@SATashkent_SU", messageId: 99 } });
    const a = await newPerson("Aziz");
    await useChannel();
    await joinChannel(a);
    for (const data of [`rg:${ev.id}`, `cxy:${ev.id}`]) {
      const calls = await tapOn(a, data);
      assert.deepEqual(calls.map((c) => [c.method, c.message_id]), [["editMessageText", 7], ["answerCallbackQuery", undefined], ["editMessageText", 99]], data);
    }
  });

  test("a role given or taken away counts from the next tap", async () => {
    const t = await newPerson("Aziz");
    const roleButton = async () => buttons(shown(await tapOn(t, "home"), t)[0]).includes("org");
    assert.equal(await roleButton(), false);
    await db.doc(`suAdmins/tg${t}`).set({ addedBy: "test" });
    assert.equal(await roleButton(), true);
    await db.doc(`suAdmins/tg${t}`).delete();
    assert.equal(await roleButton(), false);
  });

  test("the pings that keep the bot awake are refused, as anything without Telegram's secret is", async () => {
    const at = (path) => fetch(`http://${process.env.FUNCTIONS_EMULATOR_HOST || "127.0.0.1:5001"}/demo-super/us-central1/${path}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
    });
    assert.equal((await at("telegramWebhook")).status, 403);
    assert.equal((await at("suApi")).status, 404);
  });

  test("a message the bot doesn't understand gets a short line and the menu's buttons, not the whole welcome", async () => {
    const t = await newPerson("Aziz");
    for (const text of ["hello", "/whatever"]) {
      const [reply] = textsTo(await sayHere(t, text), t);
      assert.match(reply, /^🤔 I didn’t get that\./, text);
      assert.doesNotMatch(reply, /Hi /);
    }
    const stray = (await sayHere(t, "hello")).find((c) => c.method === "sendMessage");
    assert.deepEqual(buttons(stray).filter((x) => !x.startsWith("http")), ["list", "mine", "rq"]);
    for (const text of ["/start", "/help", "/menu"]) assert.match(textsTo(await sayHere(t, text), t)[0], /^Hi /, text);
  });

  test("SU admins add and remove branches in the bot; removed ones are kept as retired", async () => {
    const admin = await newAdmin();
    await tap(admin, "ba");
    await say(admin, "Samarkand");
    let g = (await db.doc("settings/global").get()).data();
    assert.ok(g.branches.includes("Samarkand"));
    const i = g.branches.indexOf("Samarkand");
    await tap(admin, `bx:${i}:00000000`); // a stale button does nothing
    assert.ok((await db.doc("settings/global").get()).data().branches.includes("Samarkand"));
    const { createHash } = await import("node:crypto");
    await tap(admin, `bx:${i}:${createHash("sha256").update("Samarkand").digest("hex").slice(0, 8)}`);
    g = (await db.doc("settings/global").get()).data();
    assert.equal(g.branches.includes("Samarkand"), false);
    assert.ok(g.retired.branches.includes("Samarkand"));
    const student = await newPerson();
    await tap(student, "ba");
    assert.equal((await db.doc(`suState/tg${student}`).get()).exists, false, "students can't");
  });

  // ---- step 4: reports ----
  const WEEK = 7 * 24 * HOUR;
  // Tashkent's Monday 00:00 of this week, as the report counts weeks.
  const mondayOf = (ms) => { const d = new Date(ms + 5 * HOUR); const day = (d.getUTCDay() + 6) % 7; return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day) - 5 * HOUR; };
  /** An SU event made through the app, then moved to a past time, with people checked in. */
  const pastEvent = async (admin, startsAt, people, over = {}) => {
    const ev = await createEvent(admin, over);
    await db.doc(`events/${ev.id}`).update({ startDateTime: Timestamp.fromMillis(startsAt), endDateTime: Timestamp.fromMillis(startsAt + 2 * HOUR) });
    for (const t of people) {
      await db.doc(`events/${ev.id}/attendees/tg${t}`).set({ userId: `tg${t}`, status: "CheckedIn", fan: true, checkedInAt: Timestamp.fromMillis(startsAt + 10 * 60000) });
    }
    return ev;
  };

  test("reports: people, check-ins, first-timers, channel joins, by branch and event; leaders see their own clubs", async () => {
    const admin = await newAdmin();
    const lastWeek = mondayOf(Date.now()) - WEEK + 2 * 24 * HOUR + 14 * HOUR; // last Wednesday 19:00
    const twoWeeksAgo = lastWeek - WEEK;
    const [a, b, c] = [await newPerson("Aziza"), await newPerson("Bobur"), await newPerson("Charos")];
    const club = `Reports ${Date.now()}`;
    await pastEvent(admin, twoWeeksAgo, [a], { clubName: club, branch: "Drujba" });
    const e1 = await pastEvent(admin, lastWeek, [a, b], { clubName: club, branch: "Drujba", title: "Book club" });
    await pastEvent(admin, lastWeek + HOUR, [a, c], { clubName: `${club} B`, branch: "Chilanzar", title: "Chess" });

    const r = (await api("org/report", as(admin), { kind: "lw" })).body;
    assert.equal(r.name, "Student Union");
    assert.match(r.label, /^\d/);
    const mine = r.events.filter((e) => e.club.startsWith(club));
    assert.deepEqual(mine.map((e) => e.n), [2, 2]);
    assert.ok(r.people >= 3 && r.checkins >= 4);
    assert.ok(r.top.some((t) => t.name === "Aziza" && t.n === 2), "Aziza came twice");
    assert.ok(r.branches.find((x) => x.name === "Drujba").people >= 2);
    assert.equal(typeof r.joined, "number");

    // A leader of the first club: only its events; Aziza came before, so one first-timer (Bobur).
    const clubId = (await db.doc(`events/${e1.id}`).get()).data().projectId;
    await tap(admin, `li:${clubId}`);
    const leader = await newPerson("Leader");
    await say(leader, `/start lead_${(await db.doc(`projects/${clubId}/private/su`).get()).data().invite}`);
    const lr = (await api("org/report", as(leader), { kind: "lw" })).body;
    assert.equal(lr.name, club);
    assert.equal(lr.joined, null, "channel joins are for admins");
    assert.deepEqual([lr.people, lr.checkins, lr.firstTime, lr.events.length], [2, 2, 1, 1]);
    assert.deepEqual(lr.prev, { people: 1, checkins: 1, word: "the week before" });
    assert.deepEqual(lr.branches, [{ name: "Drujba", people: 2 }]);
    assert.equal((await api("org/report-csv", as(leader), { kind: "lw" })).body.sent, true);
    assert.equal((await api("org/report", as(a), { kind: "lw" })).status, 403, "students can't");
    assert.equal(await tap(leader, "rep:lw"), 200);
    assert.equal(await tap(leader, "rc:lm"), 200);

    // Joining the channel after the bot asked is counted this week.
    await useChannel();
    const j = await newPerson();
    const ev = await createEvent(admin, { startsAt: "2030-05-01T10:00" });
    await api("register", as(j), { eventId: ev.id });
    await joinChannel(j);
    await api("register", as(j), { eventId: ev.id, fresh: true });
    assert.ok((await db.doc(`suJoins/tg${j}`).get()).exists);
    assert.ok((await api("org/report", as(admin), { kind: "tw" })).body.joined >= 1);
  });

  test("reports per department: Internal affairs (Drujba, Shahriston, Chilanzar) and Foreign affairs (every other branch)", async () => {
    const admin = await newAdmin();
    await useChannel();
    const tag = Date.now();
    const inside = (await api("org/create", as(admin), { title: `Inside ${tag}`, clubId: "su", branch: "Drujba", minutes: 120 })).body.event;
    const away = (await api("org/create", as(admin), { title: `Away ${tag}`, clubId: "su", branch: "Other", minutes: 120 })).body.event;
    for (const ev of [inside, away]) {
      const s = await newPerson();
      await joinChannel(s);
      const live = await api("org/live", as(admin), { eventId: ev.id });
      assert.equal((await api("scan", as(s), { param: `c${ev.id}_${live.body.step}` })).body.ok, true);
      assert.equal((await api("came", as(s), { eventId: ev.id })).body.ok, true);
    }
    const titles = (r) => r.body.events.map((e) => e.title).filter((t) => t.endsWith(String(tag)));
    const internal = await api("org/report", as(admin), { kind: "tw", dept: "internal" });
    assert.equal(internal.body.name, "Internal affairs");
    assert.deepEqual(titles(internal), [`Inside ${tag}`]);
    assert.equal(internal.body.joined, null, "channel joins only in the whole-SU report");
    const foreign = await api("org/report", as(admin), { kind: "tw", dept: "foreign" });
    assert.equal(foreign.body.name, "Foreign affairs");
    assert.deepEqual(titles(foreign), [`Away ${tag}`]);
    const all = await api("org/report", as(admin), { kind: "tw" });
    assert.deepEqual(titles(all).sort(), [`Away ${tag}`, `Inside ${tag}`]);
    assert.equal(typeof all.body.joined, "number");
  });

  test("reports go out on Monday from 09:00 (last week) and on the 1st from 09:00 (last month), once", async () => {
    await scheduled(); // loads the functions here, on the emulators (no bot token, so nothing is really sent)
    const core = await import("../../functions/lib/su-core.js");
    const { sendReports } = await import("../../functions/lib/su.js");
    const at = (iso) => Date.parse(`${iso}+05:00`);
    assert.deepEqual(core.reportsDue(at("2030-12-09T08:55:00")), []);
    assert.deepEqual(core.reportsDue(at("2030-12-09T09:05:00")).map((d) => d.kind), ["lw"]);
    assert.deepEqual(core.reportsDue(at("2030-12-10T09:05:00")), [], "only that day");
    assert.deepEqual(core.reportsDue(at("2030-12-01T09:05:00")).map((d) => d.kind), ["lm"]);
    assert.deepEqual(core.reportsDue(at("2031-09-01T10:00:00")), [{ kind: "lw", key: "week-2031-08-25" }, { kind: "lm", key: "month-2031-08" }]);
    await sendReports(at("2031-09-01T10:00:00"));
    assert.ok((await db.doc("suReports/week-2031-08-25").get()).exists);
    assert.ok((await db.doc("suReports/month-2031-08").get()).exists);
    assert.equal(await core.claimReport("month-2031-08"), false, "a second run doesn't send it again");
  });

  test("the chat commands: /clubs for SU admins, /admin, /new and /report for organizers", async () => {
    const admin = await newAdmin();
    const student = await newPerson();
    for (const cmd of ["/clubs", "/admin", "/report", "/new"]) {
      await say(admin, cmd);
      await say(student, cmd);
    }
    assert.equal((await db.doc(`suState/tg${admin}`).get()).data().step, "new:title", "/new starts a new event");
    assert.equal((await db.doc(`suState/tg${student}`).get()).exists, false, "students can't");
  });

  // ---- students ask to start a club; SU admins approve or decline ----
  const requestsOf = async (t) => (await db.collection("suClubRequests").where("uid", "==", `tg${t}`).get()).docs.map((d) => ({ id: d.id, ...d.data() }));

  test("a student asks to start a club; an SU admin approves it and the student leads it", async () => {
    const admin = await newAdmin();
    const s = await newPerson("Nodira");
    const name = `Chess ${Date.now()}`;
    await tap(s, "rq");
    await say(s, name);
    assert.equal((await db.doc(`suState/tg${s}`).get()).data().step, "req:about");
    await say(s, "Weekly games and a spring tournament");
    const [req] = await requestsOf(s);
    assert.deepEqual([req.name, req.about, req.status], [name, "Weekly games and a spring tournament", "pending"]);
    assert.equal((await db.doc(`suState/tg${s}`).get()).exists, false);

    // One request at a time; a student can't decide.
    await tap(s, "rq");
    assert.equal((await db.doc(`suState/tg${s}`).get()).exists, false, "told it's pending instead");
    await tap(s, `qa:${req.id}`);
    assert.equal((await db.doc(`suClubRequests/${req.id}`).get()).data().status, "pending");

    await tap(admin, `qa:${req.id}`);
    const done = (await db.doc(`suClubRequests/${req.id}`).get()).data();
    assert.deepEqual([done.status, done.decidedBy], ["approved", `tg${admin}`]);
    const club = await clubNamed(name);
    assert.ok(club, "the club was made");
    assert.equal(club.data().su, true);
    const member = (await db.doc(`projects/${club.id}/members/tg${s}`).get()).data();
    assert.deepEqual([member.role, member.officerTitle], ["Leader", "President"]);
    assert.equal((await api("me", as(s))).body.role, "leader");
    // A second tap (or another admin) changes nothing.
    await tap(admin, `qd:${req.id}`);
    assert.equal((await db.doc(`suClubRequests/${req.id}`).get()).data().status, "approved");

    // Asking for a club that exists is refused at once.
    const t = await newPerson();
    await tap(t, "rq");
    await say(t, name.toLowerCase());
    assert.deepEqual(await requestsOf(t), []);
    assert.equal((await db.doc(`suState/tg${t}`).get()).exists, false);
  });

  test("a declined request makes nothing; a club made meanwhile isn't handed over", async () => {
    const admin = await newAdmin();
    const s = await newPerson();
    const name = `Robotics ${Date.now()}`;
    await tap(s, "rq"); await say(s, name); await say(s, "Build robots");
    const [req] = await requestsOf(s);
    await tap(admin, `qd:${req.id}`);
    assert.equal((await db.doc(`suClubRequests/${req.id}`).get()).data().status, "declined");
    assert.equal(await clubNamed(name), undefined);
    assert.equal((await api("me", as(s))).body.role, "student");

    // Ask again; an admin makes a club of that name first; approving then hands nothing over.
    await tap(s, "rq"); await say(s, name); await say(s, "Build robots");
    const again = (await requestsOf(s)).find((r) => r.status === "pending");
    await createEvent(admin, { clubName: name });
    await tap(admin, `qa:${again.id}`);
    assert.equal((await db.doc(`suClubRequests/${again.id}`).get()).data().status, "pending", "left for the admin to decide");
    const club = await clubNamed(name);
    assert.equal((await db.doc(`projects/${club.id}/members/tg${s}`).get()).exists, false);
    await tap(admin, "rql");
  });

  // ---- one person, one account: connecting Telegram in SUper's Settings merges the bot account ----
  const linkTelegram = async (token, t) => {
    const link = await call("createTelegramLink", {}, { token });
    assert.ok(link.data, JSON.stringify(link.error));
    const code = new URL(link.data.url).searchParams.get("start");
    await say(t, `/start ${code}`);
    await db.doc(`telegramLinkCodes/${code}`).update({ "pending.codeHash": createHash("sha256").update(`${code}:123456`).digest("hex") });
    const ok = await call("confirmTelegramLink", { code: "123456" }, { token });
    assert.equal(ok.data?.linked, true, JSON.stringify(ok));
  };

  test("SU admins see everyone who uses the bot and make other people SU admins (bot powers only)", async () => {
    const admin = await newAdmin();
    const word = `Qz${Date.now().toString(36)}`;
    const s = await newPerson(`${word} Karimov`);
    const other = await newPerson(`${word} Aliyeva`);
    const sid = `tg${s}`, oid = `tg${other}`;
    // In the Mini App they keep their names (the name Telegram sends is the account's name).
    const asS = as(s, `${word} Karimov`), asO = as(other, `${word} Aliyeva`);

    // An admin has the tab and sees the newest bot users first, with their Telegram @username.
    assert.ok((await api("me", as(admin, "Admin"))).body.tabs.includes("people"));
    const page = (await api("admin/people", as(admin, "Admin"))).body;
    assert.ok(page.people.some((p) => p.uid === sid && p.username === "dilnoza_k" && p.admin === null), "the new student is listed");
    assert.ok(page.people.some((p) => p.uid === `tg${admin}` && p.admin === "website"));

    // A student sees no People tab and can't use it.
    const before = (await api("me", asS)).body;
    assert.deepEqual([before.role, before.tabs.includes("people")], ["student", false]);
    assert.equal((await api("admin/people", asS)).status, 403);
    assert.equal((await api("admin/set-admin", asS, { uid: oid, admin: true })).status, 403);
    assert.equal((await db.doc(`suAdmins/${oid}`).get()).exists, false);

    // Search by name.
    const found = await eventually(async () => {
      const r = (await api("admin/people", as(admin, "Admin"), { q: word.toLowerCase() })).body;
      return r.people.length === 2 ? r : null;
    });
    assert.deepEqual(found.people.map((p) => p.uid).sort(), [oid, sid].sort());
    assert.deepEqual((await api("admin/people", as(admin, "Admin"), { q: `${word} karim` })).body.people.map((p) => p.uid), [sid]);
    const detail = (await api("admin/person", as(admin, "Admin"), { uid: sid })).body;
    assert.deepEqual([detail.person.name, detail.person.checkins, detail.person.admin, detail.me], [`${word} Karimov`, 0, null, false]);
    assert.equal((await api("admin/person", as(admin, "Admin"), { uid: "nobody-here" })).status, 404);

    // Making the student an SU admin: recorded, audited, and they get the admin menu and the bot's powers.
    const made = await api("admin/set-admin", as(admin, "Admin"), { uid: sid, admin: true });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    assert.equal(made.body.person.admin, "su");
    assert.equal((await db.doc(`suAdmins/${sid}`).get()).data().addedBy, `tg${admin}`);
    const audit = await db.collection("auditLog").where("targetId", "==", sid).where("action", "==", "addSuAdmin").get();
    assert.equal(audit.size, 1);
    const now = (await api("me", asS)).body;
    assert.deepEqual([now.role, now.tabs.includes("people")], ["admin", true]);
    assert.equal((await auth.getUser(sid)).customClaims?.role, undefined, "no website admin role");
    assert.equal((await api("org/create", asS, { title: "Quiz", clubName: `Club ${word}`, branch: "Drujba", minutes: 60, seats: 0 })).status, 200, "can run any club's events");
    // Making them one again changes nothing.
    assert.equal((await api("admin/set-admin", as(admin, "Admin"), { uid: sid, admin: true })).status, 200);
    assert.equal((await db.collection("auditLog").where("targetId", "==", sid).where("action", "==", "addSuAdmin").get()).size, 1);

    // The new SU admin can promote others, but not change their own role or a website admin's.
    assert.equal((await api("admin/set-admin", asS, { uid: oid, admin: true })).status, 200);
    assert.equal((await api("admin/set-admin", asS, { uid: sid, admin: false })).status, 403);
    assert.equal((await api("admin/set-admin", asS, { uid: `tg${admin}`, admin: false })).status, 403);
    assert.equal((await auth.getUser(`tg${admin}`)).customClaims.role, "SuperAdmin");
    assert.equal((await api("admin/person", asS, { uid: sid })).body.me, true);

    // Removing: back to a student at once.
    assert.equal((await api("admin/set-admin", asS, { uid: oid, admin: false })).status, 200);
    assert.equal((await db.doc(`suAdmins/${oid}`).get()).exists, false);
    assert.equal((await api("me", asO)).body.role, "student");
    assert.equal((await api("admin/people", asO)).status, 403);

    // A suspended account can't be made one.
    await db.doc(`users/${oid}`).update({ isSuspended: true });
    assert.equal((await api("admin/set-admin", as(admin, "Admin"), { uid: oid, admin: true })).status, 403);
    assert.equal((await db.doc(`suAdmins/${oid}`).get()).exists, false);
  });

  test("connecting Telegram in Settings moves the bot account's history into the SUper account", async () => {
    const admin = await newAdmin();
    const u = id("main");
    const token = await createTestUser(u);
    const t = await newPerson("Dilshod");
    const bot = `tg${t}`;

    // The bot account: a club it leads (asked for and approved), sign-ups, a check-in, the channel join.
    const name = `Origami ${Date.now()}`;
    await tap(t, "rq"); await say(t, name); await say(t, "Folding paper");
    const [req] = (await db.collection("suClubRequests").where("uid", "==", bot).get()).docs;
    await tap(admin, `qa:${req.id}`);
    const club = await clubNamed(name);
    const [ev1, ev2, ev3] = [await createEvent(admin), await createEvent(admin), await createEvent(admin)];
    const set = (ev, uid, data, counts) => Promise.all([
      db.doc(`events/${ev.id}/attendees/${uid}`).set({ userId: uid, spots: 1, ...data }),
      Object.keys(counts).length ? db.doc(`events/${ev.id}`).update(counts) : null,
    ]);
    await set(ev1, bot, { status: "CheckedIn", fan: true }, { checkedInCount: 1 });
    await set(ev2, bot, { status: "Registered" }, { registeredCount: 1, waitlistCount: 1 });
    await set(ev2, u, { status: "Waitlisted" }, {});
    await set(ev3, bot, { status: "Registered" }, { registeredCount: 2, checkedInCount: 1 });
    await set(ev3, u, { status: "CheckedIn" }, {});
    await db.doc(`suJoins/${bot}`).set({ at: Timestamp.now() });
    await db.doc(`suAdmins/${bot}`).set({ addedBy: "someone", addedAt: Timestamp.now() }); // made an SU admin in the Mini App

    await linkTelegram(token, t);

    // The bot account is gone; the Telegram is the SUper account's.
    assert.equal((await db.doc(`users/${bot}`).get()).exists, false);
    assert.equal((await db.doc(`users/${bot}/private/account`).get()).exists, false);
    await assert.rejects(auth.getUser(bot));
    assert.equal((await db.doc(`telegramChats/${t}`).get()).data().uid, u);
    // Sign-ups moved; where both had one, the better stayed and the counts add up.
    const at = async (ev, uid) => (await db.doc(`events/${ev.id}/attendees/${uid}`).get()).data();
    assert.equal(await at(ev1, bot), undefined);
    assert.deepEqual([(await at(ev1, u)).status, (await at(ev1, u)).userId], ["CheckedIn", u]);
    assert.equal((await at(ev2, u)).status, "Registered", "Registered beats Waitlisted");
    assert.equal((await at(ev3, u)).status, "CheckedIn", "CheckedIn beats Registered");
    const counts = async (ev) => { const d = (await db.doc(`events/${ev.id}`).get()).data(); return [d.registeredCount, d.waitlistCount, d.checkedInCount]; };
    assert.deepEqual(await counts(ev1), [0, 0, 1]);
    assert.deepEqual(await counts(ev2), [1, 0, 0]);
    assert.deepEqual(await counts(ev3), [1, 0, 1]);
    // The club, the request and the channel join are theirs now.
    assert.equal((await db.doc(`projects/${club.id}/members/${u}`).get()).data().role, "Leader");
    assert.equal((await db.doc(`projects/${club.id}/members/${bot}`).get()).exists, false);
    assert.equal((await db.doc(`suClubRequests/${req.id}`).get()).data().uid, u);
    assert.equal((await db.doc(`suJoins/${u}`).get()).exists, true);
    assert.equal((await db.doc(`suJoins/${bot}`).get()).exists, false);
    assert.equal((await db.doc(`suAdmins/${u}`).get()).data().addedBy, "someone", "still an SU admin on the kept account");
    assert.equal((await db.doc(`suAdmins/${bot}`).get()).exists, false);
    const clubDoc = await eventually(async () => { const d = (await db.doc(`projects/${club.id}`).get()).data(); return d.leaderCount === 1 && d; });
    assert.equal(clubDoc.approvalStatus, "Approved", "never leaderless, so never archived");
    // The bot now works as the SUper account.
    const me = await api("me", as(t));
    assert.equal(me.status, 200, JSON.stringify(me.body));
    assert.equal(me.body.role, "admin", "an SU admin (who also leads a club)");
    assert.equal((await db.doc(`users/${u}/private/account`).get()).data().telegramMergeFrom, undefined, "done, so nothing left to finish");
  });

  test("a merge that stopped halfway is finished the next time they use SU", async () => {
    const admin = await newAdmin();
    const u = id("main");
    await createTestUser(u);
    const t = await newPerson("Malika");
    const bot = `tg${t}`;
    const ev = await createEvent(admin);
    await db.doc(`events/${ev.id}/attendees/${bot}`).set({ userId: bot, spots: 1, status: "Registered" });

    // Where confirmTelegramLink leaves things if the merge stops after deleting the sign-in account:
    // the chat is the SUper account's, the reminder is set, the bot account's profile is still there.
    await db.doc(`telegramChats/${t}`).set({ uid: u, linkedAt: Timestamp.now() });
    await db.doc(`users/${u}/private/account`).update({ telegram: { chatId: t }, telegramMergeFrom: bot });
    await auth.deleteUser(bot);

    assert.equal((await api("me", as(t, "Malika"))).status, 200);
    assert.equal((await db.doc(`users/${bot}`).get()).exists, false);
    assert.equal((await db.doc(`events/${ev.id}/attendees/${bot}`).get()).exists, false);
    assert.equal((await db.doc(`events/${ev.id}/attendees/${u}`).get()).data().status, "Registered");
    assert.equal((await db.doc(`users/${u}/private/account`).get()).data().telegramMergeFrom, undefined);
  });

  test("a suspended person can't come back by linking their Telegram to a new account", async () => {
    const link = async (token, t) => {
      const code = new URL((await call("createTelegramLink", {}, { token })).data.url).searchParams.get("start");
      assert.equal(await message(t, `/start ${code}`), 200);
      await db.doc(`telegramLinkCodes/${code}`).update({ "pending.codeHash": createHash("sha256").update(`${code}:123456`).digest("hex") });
      return call("confirmTelegramLink", { code: "123456" }, { token });
    };
    // A bot account, suspended.
    const t = await newPerson("Banned");
    await db.doc(`users/tg${t}`).update({ isSuspended: true });
    const u = id("fresh");
    const token = await createTestUser(u);
    assert.equal((await link(token, t)).error?.details?.messageKey, "telegramSuspended");
    assert.equal((await db.doc(`users/tg${t}`).get()).data().isSuspended, true, "the suspended account stays");
    assert.equal((await db.doc(`telegramChats/${t}`).get()).data().uid, `tg${t}`);
    assert.equal((await db.doc(`users/${u}/private/account`).get()).data().telegram, undefined);
    assert.equal((await api("me", as(t))).status, 403);
    // Also when the chat's link is gone: the bot account is still theirs.
    await db.doc(`telegramChats/${t}`).delete();
    assert.equal((await link(token, t)).error?.details?.messageKey, "telegramSuspended");

    // A website account, suspended: /stop doesn't untie the chat, so it can't start over.
    const old = id("old");
    const oldToken = await createTestUser(old);
    const t2 = tgId();
    assert.ok((await link(oldToken, t2)).data?.linked);
    await db.doc(`users/${old}`).update({ isSuspended: true });
    assert.equal(await message(t2, "/stop"), 200);
    assert.equal((await db.doc(`telegramChats/${t2}`).get()).data().uid, old);
    assert.equal((await db.doc(`users/tg${t2}`).get()).exists, false, "no new account");
    assert.equal((await link(token, t2)).error?.details?.messageKey, "telegramSuspended");
    // Someone who isn't suspended still links.
    assert.ok((await link(token, tgId())).data?.linked);
  });

  test("an account set up on the website isn't merged away", async () => {
    const u = id("main");
    const token = await createTestUser(u);
    const t = await newPerson();
    await db.doc(`users/tg${t}`).update({ username: `web${t}` });
    await linkTelegram(token, t);
    assert.equal((await db.doc(`users/tg${t}`).get()).exists, true);
    assert.equal((await db.doc(`users/${u}/private/account`).get()).data().telegramMergeFrom, undefined, "not a bot account: nothing to finish");
    assert.equal((await db.doc(`telegramChats/${t}`).get()).data().uid, u);
  });
});

