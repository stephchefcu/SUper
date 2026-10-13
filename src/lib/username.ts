import { t } from "@/i18n/translate";

// Mirrors the claimUsername callable (canvas: Username Claims). The server is the real check;
// this only gives instant feedback. Input is lowercased but never otherwise rewritten.
const RESERVED = new Set([
  "admin", "administrator", "superadmin", "super", "support", "moderator", "mod", "root", "system",
  "staff", "official", "help", "security", "mindspark", "majorspark", "activityspark", "unispark",
  "api", "www", "me", "null", "undefined", "settings", "login", "register", "terms", "privacy",
]);

export function normalizeUsername(input: string) {
  return input.trim().toLowerCase();
}

// Returns an error message, or null when the username looks valid.
export function usernameError(input: string): string | null {
  const name = normalizeUsername(input);
  if (!/^[a-z0-9_.]{3,20}$/.test(name) || name.startsWith(".") || name.endsWith(".") || name.includes("..")) {
    return t("username.invalid");
  }
  if (RESERVED.has(name)) return t("username.reserved");
  return null;
}
