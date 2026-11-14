// What anyone with an event's link may see without signing in: the poster, time, place and
// description (decided with SU). Who's going, comments and registering need an account. Virtual
// events never show their meeting link here.
import { NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase-admin";

export const runtime = "nodejs";
export const revalidate = 60;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const db = adminDb();
  if (!db) return NextResponse.json({ error: "unavailable" }, { status: 503 });
  const e = (await db.collection("events").doc(id).get().catch(() => null))?.data();
  if (!e || e.approvalStatus !== "Approved") return NextResponse.json({ error: "not_found" }, { status: 404 });
  const virtual = e.locationType === "Virtual";
  return NextResponse.json({
    id,
    title: String(e.title || ""),
    category: String(e.category || ""),
    startMs: e.startDateTime?.toMillis?.() ?? null,
    endMs: e.endDateTime?.toMillis?.() ?? null,
    virtual,
    location: virtual ? "" : String(e.location || ""),
    city: virtual ? "" : String(e.city || ""),
    branch: virtual ? "" : String(e.branch || ""),
    host: String(e.organizerName || ""),
    description: String(e.description || ""),
    price: e.price || null,
    perks: Array.isArray(e.perks) ? e.perks : [],
    faq: Array.isArray(e.faq) ? e.faq : [],
    languages: Array.isArray(e.languages) ? e.languages : [],
    audience: Array.isArray(e.audience) ? e.audience : [],
    registrationType: e.team ? "team" : String(e.registrationType || "rsvp"),
    cancelled: e.status === "Cancelled",
  }, { headers: { "Cache-Control": "public, max-age=60, s-maxage=60" } });
}
