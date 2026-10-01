// Server-side read of /legal for the public Terms & Privacy pages (fast, shareable, crawlable).
// Returns null when the server has no Admin credentials; the page then loads the text in the browser.
import "server-only";
import { adminDb } from "@/lib/firebase-admin";
import type { LegalInitial, LegalKind } from "@/components/legal-document";

export async function loadLegal(kind: LegalKind): Promise<LegalInitial | null> {
  const db = adminDb();
  if (!db) return null;
  try {
    const data = (await db.doc(`legal/${kind}`).get()).data();
    return {
      version: data?.version ? String(data.version) : undefined,
      lastUpdatedMs: data?.lastUpdated?.toMillis?.() ?? null,
      bodyMarkdown: data?.bodyMarkdown || "",
    };
  } catch (e) {
    console.error(`Could not load legal/${kind}`, e);
    return null;
  }
}
