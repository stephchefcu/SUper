// Monitoring & Observability, 3. Uptime & Health Checks: called every 5 minutes by a Cloud Monitoring
// uptime check (alert policy "SUper test site is down").
// 200 when every configured dependency answers, 503 when one fails. A dependency whose credentials
// are not configured is reported as such but does not fail the check.
import { NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase-admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Check = "ok" | "fail" | "not_configured";
const TIMEOUT_MS = 3000;

function withTimeout<T>(promise: Promise<T>): Promise<T> {
  return Promise.race([promise, new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS))]);
}

async function checkFirestore(): Promise<Check> {
  const db = adminDb();
  if (!db) return "not_configured";
  try {
    await withTimeout(db.doc("legal/terms").get());
    return "ok";
  } catch {
    return "fail";
  }
}

export async function GET() {
  const firestore = await checkFirestore();
  const healthy = firestore !== "fail";
  return NextResponse.json(
    { status: healthy ? "ok" : "degraded", checks: { firestore }, time: new Date().toISOString() },
    { status: healthy ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
