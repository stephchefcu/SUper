// Shared harness for callable integration tests against the Firebase Emulator Suite
// (Auth + Firestore + Functions). Run with: npm run test:integration
import { initializeApp, getApps } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

export const PROJECT_ID = "demo-super";
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9099";
const FUNCTIONS_ORIGIN = `http://${process.env.FUNCTIONS_EMULATOR_HOST || "127.0.0.1:5001"}`;
process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
process.env.FIRESTORE_EMULATOR_HOST ||= "127.0.0.1:8080";

if (!getApps().length) initializeApp({ projectId: PROJECT_ID });
export const auth = getAuth();
export const db = getFirestore();

// Test-only password for emulator accounts (never a real credential).
const TEST_PASSWORD = "emulator-only-pass";

// Creates an emulator Auth user (plus public/private profile docs) and returns a real emulator ID token.
// Verified email by default (posting needs one); pass emailVerified: false for a fresh sign-up.
export async function createTestUser(uid, { claims, profile = {}, account = {}, emailVerified = true } = {}) {
  await auth.createUser({ uid, email: `${uid}@test.super.dev`, password: TEST_PASSWORD, emailVerified });
  if (claims) await auth.setCustomUserClaims(uid, claims);
  await db.doc(`users/${uid}`).set({
    uid, fullName: uid, username: uid, avatarUrl: "", isSuspended: false, isDeleted: false,
    profileCompletion: 0, gameScores: {}, followingCount: 0, followersCount: 0, ...profile,
  });
  await db.doc(`users/${uid}/private/account`).set({
    email: `${uid}@test.super.dev`, role: "Student", dailyAiTokens: 20, ...account,
  });
  return signIn(uid);
}

export async function signIn(uid) {
  const res = await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: `${uid}@test.super.dev`, password: TEST_PASSWORD, returnSecureToken: true }),
  });
  const body = await res.json();
  if (!body.idToken) throw new Error(`sign-in failed for ${uid}: ${JSON.stringify(body)}`);
  return body.idToken;
}

// Unsigned App Check token: the Functions emulator decodes App Check tokens without verifying them.
const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
export function emulatorAppCheckToken() {
  const now = Math.floor(Date.now() / 1000);
  return `${b64url({ alg: "RS256", typ: "JWT", kid: "emulator" })}.${b64url({
    sub: "1:000000000000:web:emulator", aud: ["projects/000000000000", `projects/${PROJECT_ID}`],
    iss: "https://firebaseappcheck.googleapis.com/000000000000", iat: now, exp: now + 3600,
  })}.signature`;
}

// Calls an HTTPS callable the way the Firebase client SDK does. Returns { data } or { error }.
export async function call(name, data, { token, appCheck = true } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (appCheck) headers["X-Firebase-AppCheck"] = emulatorAppCheckToken();
  const res = await fetch(`${FUNCTIONS_ORIGIN}/${PROJECT_ID}/us-central1/${name}`, {
    method: "POST", headers, body: JSON.stringify({ data }),
  });
  const body = await res.json().catch(() => ({}));
  if (body.error) return { error: { status: body.error.status, message: body.error.message, details: body.error.details } };
  return { data: body.result };
}

export async function clearAll() {
  await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: "DELETE" });
  await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT_ID}/accounts`, { method: "DELETE" });
}

// Triggers run asynchronously after a write; poll until a condition holds.
export async function eventually(check, { timeoutMs = 10000, intervalMs = 250 } = {}) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeoutMs) {
    last = await check();
    if (last) return last;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error("condition not met in time");
}

// Posts a Telegram update to the bot's webhook, as Telegram would (secret header included unless null).
export async function postTelegramUpdate(update, secret) {
  const headers = { "Content-Type": "application/json" };
  if (secret) headers["X-Telegram-Bot-Api-Secret-Token"] = secret;
  const res = await fetch(`${FUNCTIONS_ORIGIN}/${PROJECT_ID}/us-central1/telegramWebhook`, { method: "POST", headers, body: JSON.stringify(update) });
  return res.status;
}
