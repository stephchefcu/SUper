// What a shared link may show about an event or project (link previews in Telegram, Instagram,
// iMessage…). Read on the server with the Admin SDK, so only approved, public things are returned.
import "server-only";
import { adminDb } from "@/lib/firebase-admin";

// SUper's home time zone: dates in previews are written the way students there read them.
const TIME_ZONE = "Asia/Tashkent";

const plain = (html: unknown) => String(html || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

export interface ShareEvent { title: string; category: string; when: string; place: string; host: string; going: number; cancelled: boolean; summary: string }
export interface ShareProject { name: string; category: string; members: number; recruiting: boolean; summary: string }

export async function loadShareEvent(id: string): Promise<ShareEvent | null> {
  const db = adminDb();
  if (!db) return null;
  const snap = await db.collection("events").doc(id).get().catch(() => null);
  const e = snap?.data();
  if (!e || e.approvalStatus !== "Approved") return null;
  const start: Date | null = e.startDateTime?.toDate?.() ?? null;
  const when = start
    ? `${start.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: TIME_ZONE })} · ${start.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TIME_ZONE })}`
    : "Date to be announced";
  return {
    title: String(e.title || "Event"),
    category: String(e.category || ""),
    when,
    // Previews are public (anyone with the link, signed in or not), so a physical event shows only
    // its city, never the room or building: the exact place is on the event page, behind sign-in.
    place: e.locationType === "Virtual" ? "Online" : String(e.city || "") || "In person",
    host: String(e.organizerName || ""),
    going: Number(e.registeredCount || 0),
    cancelled: e.status === "Cancelled",
    summary: plain(e.description).slice(0, 180),
  };
}

export async function loadShareProject(id: string): Promise<ShareProject | null> {
  const db = adminDb();
  if (!db) return null;
  const snap = await db.collection("projects").doc(id).get().catch(() => null);
  const p = snap?.data();
  if (!p || p.approvalStatus !== "Approved") return null;
  return {
    name: String(p.name || "Project"),
    category: String(p.category || ""),
    members: Number(p.memberCount || 1),
    recruiting: !!p.isRecruiting && Array.isArray(p.openRoles) && p.openRoles.length > 0,
    summary: plain(p.description).slice(0, 180),
  };
}
