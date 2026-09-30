// One-off: grant the SuperAdmin custom claim to the FIRST admin (Security: Data Exposure, 2.).
// After that, admins manage roles in the Admin Portal (setUserRole callable), never by editing documents.
//
// Usage (needs credentials with Firebase Admin rights on the target project):
//   GOOGLE_APPLICATION_CREDENTIALS=path/to/service-account.json \
//     node scripts/bootstrap-superadmin.mjs someone@example.com super-dev
//
// The user must sign out and back in (or wait up to 1 hour) for the new claim to reach their ID token.
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

const [email, projectId] = process.argv.slice(2);
if (!email || !projectId) {
  console.error("Usage: node scripts/bootstrap-superadmin.mjs <email> <firebase-project-id>");
  process.exit(1);
}

initializeApp({ credential: applicationDefault(), projectId });
const auth = getAuth();
const db = getFirestore();

const user = await auth.getUserByEmail(email);
const existingAdmins = (await auth.listUsers(1000)).users.filter((u) => u.customClaims?.role === "SuperAdmin");
if (existingAdmins.length > 0 && !process.argv.includes("--force")) {
  console.error(`A SuperAdmin already exists (${existingAdmins.map((u) => u.email).join(", ")}). ` +
    "Use the Admin Portal to add more, or pass --force.");
  process.exit(1);
}

await auth.setCustomUserClaims(user.uid, { ...(user.customClaims || {}), role: "SuperAdmin" });
await db.doc(`users/${user.uid}/private/account`).set({ role: "SuperAdmin" }, { merge: true }); // display mirror
await db.collection("auditLog").add({
  adminId: "bootstrap-script",
  action: "setUserRole",
  targetType: "user",
  targetId: user.uid,
  metadata: { to: "SuperAdmin", via: "scripts/bootstrap-superadmin.mjs" },
  timestamp: FieldValue.serverTimestamp(),
});
console.log(`${email} (${user.uid}) is now a SuperAdmin on ${projectId}. They need to sign in again.`);
