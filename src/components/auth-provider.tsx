"use client";

import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from "react";
import {
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  browserPopupRedirectResolver,
  signInWithEmailAndPassword,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  signOut,
  getIdTokenResult,
  type User,
} from "firebase/auth";
import { doc, getDoc, onSnapshot, Timestamp } from "firebase/firestore";
import { auth, db, functions } from "@/lib/firebase";
import { httpsCallable } from "firebase/functions";
import { t } from "@/i18n/translate";
export interface AppUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  username?: string; // Canonical handle
  role?: string; // From ID token custom claims: 'Student' | 'SuperAdmin'
  isSuspended?: boolean; // From public doc + custom claim
  deletionScheduledFor?: Date | null; // From private doc
  termsVersion?: string | null; // Terms version this user accepted (private doc)
  currentTermsVersion?: string; // Published version from /legal/terms ("0" before the first publish)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userData?: Record<string, any>; // Full firestore public + private data
}

/**
 * Auth Routing Gate states, checked in order per V2 canvas:
 * 1. suspended -> show Suspended Account screen
 * 2. pending_deletion -> show Pending Deletion screen
 * 3. needs_username -> show Claim Username screen (username + Terms checkbox)
 * 4. needs_terms -> accept the updated Terms before the shell loads
 * 5. ready -> render the app shell
 */
export type AuthGateState = "loading" | "unauthenticated" | "suspended" | "pending_deletion" | "needs_username" | "needs_terms" | "ready";

// Built-in browsers of other apps (Instagram, Facebook, TikTok, Android WebViews such as Telegram's,
// iOS app web views): Google refuses to sign in there ("disallowed_useragent").
function inAppBrowser() {
  const ua = navigator.userAgent;
  return /Instagram|FBAN|FBAV|FB_IAB|Line\/|Snapchat|musical_ly|TikTok|; wv\)/i.test(ua)
    || (/iPhone|iPad|iPod/.test(ua) && !/Safari\//.test(ua));
}

// Our own wording for Google sign-in failures, instead of Firebase's "auth/..." messages.
export function googleSignInError(err: unknown): string {
  const code = (err as { code?: string })?.code || "";
  if (code === "app/in-app-browser") {
    return t("googleErrors.inAppBrowser");
  }
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request" || code === "auth/user-cancelled") {
    return t("googleErrors.closed");
  }
  if (code === "auth/popup-blocked") return t("googleErrors.popupBlocked");
  if (code === "auth/network-request-failed") return t("errors.network");
  if (code === "auth/account-exists-with-different-credential") return t("googleErrors.useEmail");
  if (code === "auth/user-disabled") return t("googleErrors.disabled");
  return t("googleErrors.other");
}

interface AuthContextType {
  user: AppUser | null;
  loading: boolean;
  gateState: AuthGateState;
  googleError: string; // from a phone's redirect sign-in, which reports back after the page reloads
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string, remember?: boolean) => Promise<void>;
  signUpWithEmail: (email: string, password: string, username: string) => Promise<void>;
  logOut: () => Promise<void>;
  reloadUser: () => Promise<void>;
  loadFailed: boolean; // signed in, but the profile couldn't be loaded (AccountLoadNotice offers a retry)
  retryLoad: () => void;
}

// How long the first profile load may take before the student is offered a retry.
const LOAD_TIMEOUT_MS = 20_000;

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  gateState: "loading",
  googleError: "",
  signInWithGoogle: async () => {},
  signInWithEmail: async () => {},
  signUpWithEmail: async () => {},
  logOut: async () => {},
  reloadUser: async () => {},
  loadFailed: false,
  retryLoad: () => {},
});


// Set just before a phone leaves for Google's sign-in page, so the page it comes back to knows to
// finish the sign-in (and only then loads Google's helper). Kept for this tab only.
const GOOGLE_REDIRECT_KEY = "googleRedirectPending";
function markGoogleRedirect() {
  try { sessionStorage.setItem(GOOGLE_REDIRECT_KEY, "1"); } catch { /* storage unavailable */ }
}
function takeGoogleRedirect() {
  try {
    const pending = sessionStorage.getItem(GOOGLE_REDIRECT_KEY) === "1";
    sessionStorage.removeItem(GOOGLE_REDIRECT_KEY);
    return pending;
  } catch {
    return true; // can't tell: check, as before
  }
}


// The signed-in person's profile, kept on this device so the app opens with it (header, greeting,
// the gate) as soon as Firebase confirms who's signed in, instead of waiting for the database (and,
// on the live site, for App Check's reCAPTCHA first). The database copy replaces it moments later.
// Cleared on sign-out and ignored for any other account. Dates are stored as markers and revived,
// so code that calls .toDate() on profile fields keeps working.
const USER_CACHE_KEY = "signedInUser";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toStorable(value: any): any {
  if (value instanceof Timestamp) return { __ts: value.toMillis() };
  if (value instanceof Date) return { __date: value.getTime() };
  if (Array.isArray(value)) return value.map(toStorable);
  if (value && typeof value === "object") {
    if (Object.getPrototypeOf(value) !== Object.prototype) return undefined; // references, points: not needed early
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toStorable(v)]));
  }
  return value;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function fromStorable(value: any): any {
  if (Array.isArray(value)) return value.map(fromStorable);
  if (value && typeof value === "object") {
    if (typeof value.__ts === "number") return Timestamp.fromMillis(value.__ts);
    if (typeof value.__date === "number") return new Date(value.__date);
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fromStorable(v)]));
  }
  return value;
}

// "Remember me" off keeps Firebase's sign-in in sessionStorage; the profile copy follows it there,
// so it's gone when the browser closes (a shared computer keeps nothing).
function profileStore(): Storage {
  return Object.keys(sessionStorage).some((k) => k.startsWith("firebase:authUser:")) ? sessionStorage : localStorage;
}

function saveCachedUser(appUser: AppUser) {
  try { profileStore().setItem(USER_CACHE_KEY, JSON.stringify(toStorable(appUser))); } catch { /* storage unavailable or full */ }
}

function readCachedUser(uid: string): AppUser | null {
  try {
    const cached = fromStorable(JSON.parse(profileStore().getItem(USER_CACHE_KEY) || "null")) as AppUser | null;
    return cached?.uid === uid ? cached : null;
  } catch {
    return null;
  }
}

function clearCachedUser() {
  try { localStorage.removeItem(USER_CACHE_KEY); sessionStorage.removeItem(USER_CACHE_KEY); } catch { /* storage unavailable */ }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [gateState, setGateState] = useState<AuthGateState>("loading");
  const [googleError, setGoogleError] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const unsubUserDocRef = useRef<(() => void) | null>(null);

  /**
   * Determine the gate state from user data.
   * Order per V2 canvas: suspended -> pending deletion -> username null -> ready.
   */
  const computeGateState = useCallback((appUser: AppUser | null): AuthGateState => {
    if (!appUser) return "unauthenticated";
    if (appUser.isSuspended) return "suspended";
    if (appUser.deletionScheduledFor) return "pending_deletion";
    if (!appUser.username) return "needs_username";
    if (!appUser.termsVersion || Number(appUser.termsVersion) < Number(appUser.currentTermsVersion || 0)) return "needs_terms";
    return "ready";
  }, []);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const fetchUserData = useCallback(async (firebaseUser: any): Promise<AppUser | null> => {
    const userDocRef = doc(db, "users", firebaseUser.uid);
    const privateDocRef = doc(db, "users", firebaseUser.uid, "private", "account");

    // Read role from ID token custom claims (V2: roles via custom claims, not documents)
    let role = "Student";
    let isSuspendedClaim = false;
    try {
      const tokenResult = await getIdTokenResult(firebaseUser);
      role = (tokenResult.claims.role as string) || "Student";
      isSuspendedClaim = !!tokenResult.claims.suspended;
    } catch {
      // Fallback: role stays Student if token can't be read
    }

    const [userDoc, fetchedPrivateDoc, termsDoc] = await Promise.all([
      getDoc(userDocRef),
      getDoc(privateDocRef),
      getDoc(doc(db, "legal", "terms")).catch(() => null),
    ]);
    const currentTermsVersion = String(termsDoc?.data()?.version ?? "0");
    let privateDoc = fetchedPrivateDoc;

    // Accounts created before initAccount existed can have a profile but no /private/account doc
    // (Sparks, email, notification prefs). initAccount is idempotent: it only creates missing docs.
    if (userDoc.exists() && !privateDoc.exists() && !userDoc.data().isSuspended && !isSuspendedClaim) {
      try {
        await httpsCallable(functions, 'initAccount')();
        privateDoc = await getDoc(privateDocRef);
      } catch (e) {
        console.error("Could not repair the account's private settings:", e);
      }
    }

    if (userDoc.exists()) {
      const data = userDoc.data();
      const privateData = privateDoc.exists() ? privateDoc.data() : {};

      // V2: isSuspended from BOTH claim and doc (closes the up-to-1h claim-refresh gap)
      const isSuspended = isSuspendedClaim || !!data.isSuspended;

      // V2: deletionScheduledFor from private doc
      const deletionScheduledFor = privateData.deletionScheduledFor
        ? privateData.deletionScheduledFor.toDate?.() || null
        : null;

      const appUser: AppUser = {
        uid: firebaseUser.uid,
        email: privateData.email || firebaseUser.email,
        displayName: firebaseUser.displayName || data.fullName || data.displayName,
        photoURL: firebaseUser.photoURL || data.avatarUrl || data.photoURL,
        username: data.username,
        role,
        isSuspended,
        deletionScheduledFor,
        termsVersion: privateData.termsVersion ?? null,
        currentTermsVersion,
        userData: { ...data, ...privateData },
      };

      setUser(appUser);
      setGateState(computeGateState(appUser));
      saveCachedUser(appUser);
      return appUser;
    } else {
      // New OAuth user without a pre-created doc -- push basic info
      const newUser: AppUser = {
        uid: firebaseUser.uid,
        email: firebaseUser.email,
        displayName: firebaseUser.displayName,
        photoURL: firebaseUser.photoURL,
        role: "Student",
        userData: {},
      };
      // Public + private docs are created server-side (clients cannot set role, tokens or flags)
      await httpsCallable(functions, 'initAccount')();
      setUser(newUser);
      setGateState(computeGateState(newUser));
      return newUser;
    }
  }, [computeGateState]);

  const reloadUser = useCallback(async () => {
    if (auth.currentUser) {
      // Force token refresh to pick up any new custom claims
      await auth.currentUser.getIdToken(true);
      await fetchUserData(auth.currentUser);
    }
  }, [fetchUserData]);

  /**
   * V2: Real-time listener on own user doc.
   * Detects instant suspension or deletion scheduling (no 1h claim-refresh delay).
   * When isSuspended flips, forces a token refresh and updates gate state.
   */
  const setupUserDocListener = useCallback((uid: string) => {
    // Clean up previous listener
    if (unsubUserDocRef.current) {
      unsubUserDocRef.current();
    }

    const userDocRef = doc(db, "users", uid);
    unsubUserDocRef.current = onSnapshot(userDocRef, async (snapshot) => {
      if (!snapshot.exists() || !auth.currentUser) return;

      const data = snapshot.data();
      const wasSuspended = user?.isSuspended;
      const nowSuspended = !!data.isSuspended;

      // If suspension status changed, force token refresh
      if (wasSuspended !== nowSuspended && nowSuspended) {
        try {
          await auth.currentUser.getIdToken(true);
        } catch {
          // Token refresh may fail if revoked
        }
      }

      setUser(prev => {
        if (!prev) return prev;
        const updated = {
          ...prev,
          isSuspended: nowSuspended,
          username: data.username || prev.username,
          displayName: data.fullName || data.displayName || prev.displayName,
          photoURL: data.avatarUrl || data.photoURL || prev.photoURL,
          userData: { ...prev.userData, ...data },
        };
        setGateState(computeGateState(updated));
        saveCachedUser(updated);
        return updated;
      });
    });
  }, [user?.isSuspended, computeGateState]);

  // The profile after sign-in. When it can't be loaded (tried twice, or too slow), a profile kept on
  // this device stays in use; without one, loadFailed offers a retry instead of loading forever. A
  // slow load that still arrives clears it.
  const loadAccount = useCallback(async (firebaseUser: User, hasCached: boolean) => {
    const current = () => auth.currentUser?.uid === firebaseUser.uid;
    const load = fetchUserData(firebaseUser)
      .catch(() => new Promise((r) => setTimeout(r, 1500)).then(() => (current() ? fetchUserData(firebaseUser) : null)))
      .then(() => {
        if (!current()) return;
        setLoadFailed(false);
        setLoading(false);
      });
    try {
      await Promise.race([load, new Promise((_, reject) => setTimeout(() => reject(new Error("The profile took too long to load")), LOAD_TIMEOUT_MS))]);
    } catch (e) {
      console.error("Could not load the account:", e);
      load.catch(() => {}); // it may still fail after the time ran out
      if (!hasCached && current()) setLoadFailed(true);
    }
  }, [fetchUserData]);

  const retryLoad = () => {
    setLoadFailed(false);
    if (auth.currentUser) loadAccount(auth.currentUser, false);
  };

  useEffect(() => {
    let unsubscribe = () => {};
    let cancelled = false;
    // A phone's Google sign-in comes back here by redirect: finish it first, so the sign-in page
    // doesn't flash before the user arrives. Only then is Google's sign-in helper loaded.
    const redirect = takeGoogleRedirect()
      ? getRedirectResult(auth, browserPopupRedirectResolver).then(() => {}, (err) => setGoogleError(googleSignInError(err)))
      : Promise.resolve();
    redirect.finally(() => {
      if (cancelled) return;
      unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
        if (firebaseUser) {
          const cached = readCachedUser(firebaseUser.uid);
          if (cached) {
            setUser(cached);
            setGateState(computeGateState(cached));
            setLoading(false);
          }
          await loadAccount(firebaseUser, !!cached);
          // Also after a failed load: it catches a suspension as soon as the connection is back.
          if (auth.currentUser?.uid === firebaseUser.uid) setupUserDocListener(firebaseUser.uid);
        } else {
          setLoadFailed(false);
          clearCachedUser();
          setUser(null);
          setGateState("unauthenticated");
          // Cleanup listener
          if (unsubUserDocRef.current) {
            unsubUserDocRef.current();
            unsubUserDocRef.current = null;
          }
          setLoading(false);
        }
      });
    });

    return () => {
      cancelled = true;
      unsubscribe();
      if (unsubUserDocRef.current) {
        unsubUserDocRef.current();
        unsubUserDocRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Phones and tablets: a full-page redirect. Their "pop-up" is a separate tab that often never
  // reports back. Desktop keeps the pop-up. Either way the Google pages are served from our own
  // domain (authDomain, proxied in next.config.mjs), so no third-party storage is involved.
  const signInWithGoogle = async () => {
    if (inAppBrowser()) throw Object.assign(new Error("in-app browser"), { code: "app/in-app-browser" });
    setGoogleError("");
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    if (window.matchMedia("(pointer: coarse)").matches) {
      markGoogleRedirect();
      await signInWithRedirect(auth, provider, browserPopupRedirectResolver);
    } else await signInWithPopup(auth, provider, browserPopupRedirectResolver);
  };

  // "Remember me" off: the session ends when the browser closes.
  const signInWithEmail = async (email: string, password: string, remember = true) => {
    await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence);
    await signInWithEmailAndPassword(auth, email, password);
  };

  const signUpWithEmail = async (email: string, password: string, username: string) => {
    // We do not manually check or write to /usernames here to avoid race conditions.
    // The claimUsername callable will handle this securely.

    // Create Firebase Auth account
    const credential = await createUserWithEmailAndPassword(auth, email, password);
    const firebaseUser = credential.user;
    // Soft verification: the student goes straight into the app; the shell shows a reminder banner.
    sendEmailVerification(firebaseUser).catch((e) => console.warn("Verification email not sent", e));

    // Public + private docs are created server-side (clients cannot set role, tokens or flags)
    await httpsCallable(functions, 'initAccount')();

    // Call claimUsername
    const claimUsernameCallable = httpsCallable(functions, 'claimUsername');
    // The sign-up form requires the Terms checkbox; the server records the accepted version.
    await claimUsernameCallable({ username, acceptTerms: true });

    // Fetch the newly created user data into context
    await fetchUserData(firebaseUser);
  };

  const logOut = async () => {
    clearCachedUser();
    await signOut(auth);
  };

  return (
    <AuthContext.Provider
      value={{ user, loading, gateState, googleError, signInWithGoogle, signInWithEmail, signUpWithEmail, logOut, reloadUser, loadFailed, retryLoad }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
