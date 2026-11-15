// Server-only Firebase Admin access for the Next.js app (health check, server-rendered Terms pages).
// Credentials come from the FIREBASE_SERVICE_ACCOUNT environment variable (the service-account JSON,
// set in the host, never committed), or from the runtime service account on App Hosting / Cloud Run.
// Without either, adminDb() returns null and callers degrade gracefully.
import "server-only";
import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

let cached: Firestore | null | undefined;

export function adminDb(): Firestore | null {
  if (cached !== undefined) return cached;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  // On Firebase App Hosting / Cloud Run (K_SERVICE is set) the runtime service account is used.
  const onGoogleRuntime = !!process.env.K_SERVICE;
  // Local development against the emulators (npm run emulators): no credentials needed.
  if (!raw && !onGoogleRuntime && process.env.NEXT_PUBLIC_USE_EMULATORS === "true") {
    process.env.FIRESTORE_EMULATOR_HOST ||= "127.0.0.1:8080";
    const app = getApps().find((a) => a.name === "server")
      ?? initializeApp({ projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "demo-super" }, "server");
    return (cached = getFirestore(app));
  }
  if (!raw && !onGoogleRuntime) return (cached = null);
  try {
    const app: App = getApps().find((a) => a.name === "server")
      ?? initializeApp(raw ? { credential: cert(JSON.parse(raw)) } : {}, "server");
    cached = getFirestore(app);
  } catch (e) {
    console.error("FIREBASE_SERVICE_ACCOUNT is not valid service-account JSON", e);
    cached = null;
  }
  return cached;
}
