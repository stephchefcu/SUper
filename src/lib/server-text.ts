import { hasMessage, t } from "@/i18n/translate";

// What the server writes for students (refusals, check-in answers, notifications) comes as an English
// sentence plus its key and values (functions/src/server-text.json). Shown in the student's language
// when the app knows the key; otherwise (older notifications, a key from a newer server) as written.
type ServerText = { message?: unknown; messageKey?: unknown; messageParams?: unknown };

export function serverText(group: "errors" | "notifications", source: object | null | undefined): string | null {
  const item = source as ServerText | null | undefined;
  const key = item?.messageKey;
  if (typeof key === "string" && hasMessage(`server.${group}.${key}`)) {
    const values = item?.messageParams && typeof item.messageParams === "object" ? item.messageParams as Record<string, string | number> : {};
    return t(`server.${group}.${key}`, values);
  }
  return typeof item?.message === "string" ? item.message : null;
}

/** A notification's text in the reader's language. */
export const notificationText = (n: object) => serverText("notifications", n) || "";
