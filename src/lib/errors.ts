// Our own wording for a failed action. Messages we raise on the server (HttpsError with a sentence)
// are shown as they are; Firebase's own codes and texts ("internal", "Firebase: Error (auth/...)",
// "Missing or insufficient permissions") never reach the screen.
const GENERIC = "Something went wrong on our side. Try again in a minute.";

const BY_CODE: Record<string, string> = {
  "unavailable": "We can't reach SUper right now. Check your connection and try again.",
  "deadline-exceeded": "That took too long. Try again.",
  "unauthenticated": "Your session expired. Sign in again.",
  "permission-denied": "You don't have permission to do that.",
  "resource-exhausted": "You're doing that too often. Wait a moment and try again.",
  "not-found": "That no longer exists.",
  "auth/network-request-failed": "No connection. Check your internet and try again.",
  "auth/too-many-requests": "Too many attempts. Wait a few minutes and try again.",
  "auth/requires-recent-login": "For your security, sign out and sign back in, then try again.",
  "auth/weak-password": "Use a stronger password, at least 8 characters.",
  "auth/password-does-not-meet-requirements": "Use a password of at least 8 characters.",
  "auth/email-already-in-use": "An account with this email already exists.",
  "auth/invalid-email": "Enter a valid email address.",
  "auth/user-not-found": "No account uses this email.",
  "auth/wrong-password": "That password is not correct.",
  "auth/invalid-credential": "That email or password is not correct.",
};

export function errorText(e: unknown, fallback = GENERIC): string {
  const err = (e ?? {}) as { code?: unknown; message?: unknown };
  const code = typeof err.code === "string" ? err.code.replace(/^functions\//, "") : "";
  // The Firebase Functions SDK appends the HTTP status to every message ("… [400]"): not for people.
  const message = typeof err.message === "string" ? err.message.trim().replace(/\s*\[\d+\]$/, "") : "";

  if (code.startsWith("auth/")) return BY_CODE[code] || fallback;
  // A server sentence (our HttpsError) is more useful than any generic text.
  const isRawCode = !message || message.toLowerCase().replace(/[\s_]/g, "-") === code || /^firebase:|^internal\b|^missing or insufficient permissions/i.test(message);
  if (code === "internal" || code === "unknown") return fallback;
  if (code && !isRawCode) return message;
  if (code) return BY_CODE[code] || fallback;
  if (/failed to fetch|network/i.test(message)) return BY_CODE["auth/network-request-failed"];
  // Plain errors thrown by our own client code carry a readable sentence; anything else falls back.
  return message && !isRawCode && /\s/.test(message) ? message : fallback;
}
