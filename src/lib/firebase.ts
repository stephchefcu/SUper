import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth, initializeAuth, connectAuthEmulator, type Auth,
  indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence,
} from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import { getFunctions, connectFunctionsEmulator } from 'firebase/functions';
import { initializeAppCheck, ReCaptchaEnterpriseProvider, type AppCheck } from 'firebase/app-check';

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

const app = !getApps().length ? initializeApp(firebaseConfig) : getApp();

// Auth starts without Google's sign-in helper. With getAuth(), phones and Safari load that helper
// (a frame from apis.google.com) first and wait for it before saying who's signed in, so every page
// sat on the splash for it. Google sign-in passes it in when it's used (auth-provider, account-settings).
function startAuth(): Auth {
  if (typeof window === 'undefined') return getAuth(app);
  try {
    return initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence] });
  } catch {
    return getAuth(app); // already started (hot reload in development)
  }
}
const auth = startAuth();
const db = getFirestore(app);
// The region the functions are deployed to (FUNCTIONS_REGION on the server); us-central1 when unset.
const functions = getFunctions(app, process.env.NEXT_PUBLIC_FUNCTIONS_REGION || 'us-central1');

// Local full-stack runs (npm run dev:emulators): everything talks to the Firebase Emulator Suite and
// App Check is skipped (the functions emulator allows that only via functions/.env.local).
const useEmulators = process.env.NEXT_PUBLIC_USE_EMULATORS === 'true';
if (useEmulators && typeof window !== 'undefined' && !(globalThis as { __superEmulators?: boolean }).__superEmulators) {
  (globalThis as { __superEmulators?: boolean }).__superEmulators = true;
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);
}

// App Check (Security: App Check & Abuse Protection): reCAPTCHA Enterprise on the web client.
// Every callable rejects requests without a valid App Check token.
// Local dev: set NEXT_PUBLIC_APPCHECK_DEBUG_TOKEN (registered under App Check > Manage debug tokens),
// because reCAPTCHA cannot attest localhost. The debug token is never used in production builds.
let appCheck: AppCheck | undefined;
if (typeof window !== 'undefined' && !useEmulators && process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY) {
  if (process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_APPCHECK_DEBUG_TOKEN) {
    (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string }).FIREBASE_APPCHECK_DEBUG_TOKEN =
      process.env.NEXT_PUBLIC_APPCHECK_DEBUG_TOKEN;
  }
  appCheck = initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY),
    isTokenAutoRefreshEnabled: true
  });
} else if (typeof window !== 'undefined' && !useEmulators) {
  console.warn('App Check is not configured (NEXT_PUBLIC_RECAPTCHA_SITE_KEY missing): every callable will reject requests.');
}

// Storage is used only to upload photos, so its SDK loads on the first upload instead of with every page.
let storagePromise: Promise<import('firebase/storage').FirebaseStorage> | null = null;
export function getStorageClient() {
  storagePromise ??= import('firebase/storage').then(({ getStorage, connectStorageEmulator }) => {
    const storage = getStorage(app);
    if (useEmulators) connectStorageEmulator(storage, '127.0.0.1', 9199);
    return storage;
  });
  return storagePromise;
}

export { app, auth, db, functions, appCheck };
