import { t } from "@/i18n/translate";
import { serverText } from "@/lib/server-text";

// Our own wording for a failed action, in the student's language. Messages we raise on the server (HttpsError with a sentence)
// are shown as they are; Firebase's own codes and texts ("internal", "Firebase: Error (auth/...)",
// "Missing or insufficient permissions") never reach the screen.
// Message keys in src/messages/*.json ("errors.*"), per Firebase code.
const BY_CODE: Record<string, string> = {
  "unavailable": "errors.unavailable",
  "deadline-exceeded": "errors.timeout",
  "unauthenticated": "errors.sessionExpired",
  "permission-denied": "errors.noPermission",
  "resource-exhausted": "errors.tooOften",
  "not-found": "errors.notFound",
  "auth/network-request-failed": "errors.network",
  "auth/too-many-requests": "errors.tooManyAttempts",
  "auth/requires-recent-login": "errors.recentLogin",
  "auth/weak-password": "errors.weakPassword",
  "auth/password-does-not-meet-requirements": "errors.weakPassword",
  "auth/email-already-in-use": "errors.emailInUse",
  "auth/invalid-email": "errors.invalidEmail",
  "auth/user-not-found": "errors.noAccount",
  "auth/wrong-password": "errors.wrongPassword",
  "auth/invalid-credential": "errors.invalidCredential",
};
const byCode = (code: string) => (BY_CODE[code] ? t(BY_CODE[code]) : null);

export function errorText(e: unknown, fallback = t("errors.generic")): string {
  const err = (e ?? {}) as { code?: unknown; message?: unknown };
  const code = typeof err.code === "string" ? err.code.replace(/^functions\//, "") : "";
  // The Firebase Functions SDK appends the HTTP status to every message ("… [400]"): not for people.
  const message = typeof err.message === "string" ? err.message.trim().replace(/\s*\[\d+\]$/, "") : "";

  if (code.startsWith("auth/")) return byCode(code) || fallback;
  // Our refusals carry their key (userError on the server): shown in the student's language.
  const details = (e as { details?: { messageKey?: unknown; messageParams?: unknown } } | null)?.details;
  if (details && typeof details.messageKey === "string") {
    const text = serverText("errors", details);
    if (text) return text;
  }
  // A server sentence (our HttpsError) is more useful than any generic text.
  const isRawCode = !message || message.toLowerCase().replace(/[\s_]/g, "-") === code || /^firebase:|^internal\b|^missing or insufficient permissions/i.test(message);
  if (code === "internal" || code === "unknown") return fallback;
  if (code && !isRawCode) return message;
  if (code) return byCode(code) || fallback;
  if (/failed to fetch|network/i.test(message)) return t("errors.network");
  // Plain errors thrown by our own client code carry a readable sentence; anything else falls back.
  return message && !isRawCode && /\s/.test(message) ? message : fallback;
}
