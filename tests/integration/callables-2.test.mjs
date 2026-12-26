// Integration tests, part 2 of 3: feeds, profiles, Telegram, images, people and event extras.
// Each part runs in its own emulator session (package.json, README: Tests): the Functions emulator
// keeps a Node worker per function it has run, and all of them in one session no longer fit in a
// CI runner's memory. Shared seed helpers are in fixtures.mjs.
import { test, describe, before } from "node:test";
import assert from "node:assert/strict";
import { Timestamp } from "firebase-admin/firestore";
import { createHash, createHmac } from "node:crypto";
import { db, auth, createTestUser, call, eventually, postTelegramUpdate, signIn } from "./helpers.mjs";
import { id, HOUR, makeProject, makeEvent, attendee, eventDoc, scheduled, notificationsOf, withCleanClassifier, currentSeq, resetEmulators } from "./fixtures.mjs";

before(resetEmulators);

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

    const chatId = 7000 + currentSeq();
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
    const other = 7100 + currentSeq();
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
    const stranger = 7300 + currentSeq();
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
    const chatId = 7200 + currentSeq();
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
describe("Sign in with Telegram", () => {
  const BOT_TOKEN = "emulator-placeholder"; // tests/integration/prepare.mjs
  const webhookSecret = createHmac("sha256", BOT_TOKEN).update("super-telegram-webhook").digest("hex");
  // What Telegram's login page returns: the fields plus their signature.
  const signed = (fields) => {
    const check = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join("\n");
    const key = createHash("sha256").update(BOT_TOKEN).digest();
    return { ...fields, hash: createHmac("sha256", key).update(check).digest("hex") };
  };
  const now = () => Math.floor(Date.now() / 1000);

  test("a linked Telegram signs in to its account; forged or stale sign-ins are refused", async () => {
    const u = id("tgsign");
    const token = await createTestUser(u);
    const tgId = 8800000 + currentSeq();
    const link = await call("createTelegramLink", {}, { token });
    const code = new URL(link.data.url).searchParams.get("start");
    await postTelegramUpdate({ message: { chat: { id: tgId, type: "private" }, from: { username: "tg" }, text: `/start ${code}` } }, webhookSecret);
    // Pressing Start alone doesn't link until the code is confirmed in SUper.
    assert.equal((await db.doc(`telegramChats/${tgId}`).get()).exists, false);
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
  });

  // A custom token is a JWT whose payload names the account it signs in to.
  const tokenUid = (token) => JSON.parse(Buffer.from(String(token).split(".")[1], "base64url").toString()).uid;

  test("a Telegram with no account gets one (the bot's kind) and signs in to it again", async () => {
    const tgId = 8900000 + currentSeq();
    const first = await call("signInWithTelegram", signed({ id: tgId, first_name: "Nodira", last_name: "K", username: "nodira_k", auth_date: now() }));
    assert.ok(first.data?.token, JSON.stringify(first.error));
    const uid = (await db.doc(`telegramChats/${tgId}`).get()).data()?.uid;
    assert.equal(uid, `tg${tgId}`);
    assert.equal(tokenUid(first.data.token), uid);
    const profile = (await db.doc(`users/${uid}`).get()).data();
    assert.equal(profile.fullName, "Nodira K");
    assert.equal(profile.username, ""); // the app asks for one next (/claim)

    const again = await call("signInWithTelegram", signed({ id: tgId, first_name: "Nodira", auth_date: now() }));
    assert.equal(tokenUid(again.data?.token), uid);

    await db.doc(`users/${uid}`).update({ isSuspended: true });
    assert.equal((await call("signInWithTelegram", signed({ id: tgId, auth_date: now() }))).error?.status, "PERMISSION_DENIED");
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

  test("a result counts only for the file it was made for: another file at the same path is checked again", async () => {
    const u = id("swap");
    const token = await createTestUser(u);
    const save = () => call("updateProfile", { ...profile, avatarUrl: uploadUrl(u, "a.jpg") }, { token });
    const file = (generation, mode) => db.doc("config/emulatorModeration").set({ generation, ...(mode ? { mode } : {}) });
    try {
      await file("1", "clear");
      assert.ok((await save()).data);
      assert.equal((await scanRef(u, "a.jpg").get()).data().generation, "1");
      await db.doc(`users/${u}`).update({ avatarUrl: "" });
      // The checker is off from here on, so only a stored result can let the image through.
      await file("2");
      assert.equal((await save()).error?.details?.messageKey, "imageCheckUnavailable", "a swapped file isn't taken for the checked one");
      await file("1");
      assert.ok((await save()).data, "the checked file itself isn't checked twice");
    } finally {
      await db.doc("config/emulatorModeration").delete();
    }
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
    const skill = `Skill${currentSeq()}`;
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

  const connect = async (a, b) => {
    await db.doc(`users/${a}/connections/${b}`).set({ uid: b, via: "request" });
    await db.doc(`users/${b}/connections/${a}`).set({ uid: a, via: "request" });
  };

  test("who's going on event cards: one call for many events, as each one's setting allows", async () => {
    const leader = id("lead");
    await createTestUser(leader);
    const projectId = await makeProject(leader);
    const [first, second, other] = [await makeEvent(projectId, { capacity: 10 }), await makeEvent(projectId, { capacity: 10 }), await makeEvent(projectId, { capacity: 10 })];
    const [me, contact, hidden] = await students(3);
    for (const s of [contact, hidden]) await connect(me.uid, s.uid);
    await db.doc(`users/${hidden.uid}/private/account`).set({ privacy: { showGoing: "nobody" } }, { merge: true });
    assert.ok((await call("joinEvent", { eventId: first }, { token: contact.token })).data);
    assert.ok((await call("joinEvent", { eventId: second }, { token: hidden.token })).data);
    assert.ok((await call("joinEvent", { eventId: other }, { token: contact.token })).data);

    const res = await call("getEventsGoing", { eventIds: [first, second] }, { token: me.token });
    assert.ok(res.data, JSON.stringify(res.error));
    assert.deepEqual(Object.keys(res.data.events), [first], "only the events asked for, and not the hidden one");
    assert.equal(res.data.events[first].count, 1);
    assert.equal(res.data.events[first].faces[0].uid, contact.uid);
  });

  test("inviting contacts: only contacts, not twice, not those going; the Invites switch silences it", async () => {
    const leader = id("lead");
    await createTestUser(leader);
    const eventId = await makeEvent(await makeProject(leader), { capacity: 10 });
    const [me, friend, quiet, going, stranger] = await students(5);
    for (const s of [friend, quiet, going]) await connect(me.uid, s.uid);
    await db.doc(`users/${quiet.uid}/private/account`).set({ notificationPrefs: { invites: false } }, { merge: true });
    assert.ok((await call("joinEvent", { eventId }, { token: going.token })).data);

    let res = await call("eventInvites", { action: "list", eventId }, { token: me.token });
    assert.ok(res.data, JSON.stringify(res.error));
    assert.deepEqual(res.data.going, [going.uid]);
    assert.deepEqual(res.data.invited, []);

    res = await call("eventInvites", { action: "send", eventId, uids: [friend.uid, quiet.uid, going.uid, stranger.uid] }, { token: me.token });
    assert.deepEqual(res.data, { invited: 2, skipped: 2 }, JSON.stringify(res.error));
    assert.equal((await notificationsOf(friend.uid, "EventInvite")).length, 1);
    assert.equal((await notificationsOf(quiet.uid, "EventInvite")).length, 0, "invites turned off");
    assert.equal((await notificationsOf(stranger.uid, "EventInvite")).length, 0, "not a contact");

    // Not twice.
    res = await call("eventInvites", { action: "send", eventId, uids: [friend.uid] }, { token: me.token });
    assert.deepEqual(res.data, { invited: 0, skipped: 1 });
    assert.equal((await notificationsOf(friend.uid, "EventInvite")).length, 1);
    res = await call("eventInvites", { action: "list", eventId }, { token: me.token });
    assert.deepEqual(res.data.invited.sort(), [friend.uid, quiet.uid].sort());

    // Closed once the event has ended.
    const ended = await makeEvent(await makeProject(leader), { endDateTime: Timestamp.fromMillis(Date.now() - HOUR) });
    res = await call("eventInvites", { action: "send", eventId: ended, uids: [friend.uid] }, { token: me.token });
    assert.equal(res.error?.details?.messageKey, "inviteClosed");
  });

  test("clubs you might like: where people you know are, never the ones you're in", async () => {
    const [me, friend] = await students(2);
    await connect(me.uid, friend.uid);
    const mine = await makeProject(me.uid);
    const friends = await makeProject(friend.uid);
    const res = await call("suggestClubs", {}, { token: me.token });
    assert.ok(res.data, JSON.stringify(res.error));
    const ids = res.data.clubs.map((c) => c.id);
    assert.equal(ids[0], friends, JSON.stringify(res.data.clubs.slice(0, 2)));
    assert.equal(res.data.clubs[0].knownCount, 1);
    assert.ok(!ids.includes(mine));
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
describe("deleting a club", () => {
  test("a club with no history is deleted with its followers' lists; one with history can only be archived", async () => {
    const leader = id("leader");
    const fan = id("fan");
    const token = await createTestUser(leader);
    const empty = await makeProject(leader, { approvalStatus: "Pending" });
    await db.doc(`projects/${empty}/followers/${fan}`).set({ uid: fan });
    await db.doc(`users/${fan}/following/project_${empty}`).set({ targetType: "project", targetId: empty });
    const res = await call("deleteProject", { projectId: empty }, { token });
    assert.ok(res.data, JSON.stringify(res.error));
    assert.equal((await db.doc(`projects/${empty}`).get()).exists, false);
    assert.equal((await db.doc(`projects/${empty}/members/${leader}`).get()).exists, false);
    assert.equal((await db.doc(`users/${fan}/following/project_${empty}`).get()).exists, false);

    const withEvent = await makeProject(leader);
    await makeEvent(withEvent);
    const withMember = await makeProject(leader);
    await db.doc(`projects/${withMember}/members/${fan}`).set({ userId: fan, projectId: withMember, role: "Member" });
    for (const projectId of [withEvent, withMember]) {
      const refused = await call("deleteProject", { projectId }, { token });
      assert.equal(refused.error?.status, "FAILED_PRECONDITION", JSON.stringify(refused));
      assert.equal((await db.doc(`projects/${projectId}`).get()).exists, true);
    }
  });

  test("only an officer of the club can delete it", async () => {
    const leader = id("leader");
    const other = id("other");
    await createTestUser(leader);
    const otherToken = await createTestUser(other);
    const projectId = await makeProject(leader);
    const res = await call("deleteProject", { projectId }, { token: otherToken });
    assert.ok(res.error, "a non-officer was allowed to delete");
    assert.equal((await db.doc(`projects/${projectId}`).get()).exists, true);
  });
});
