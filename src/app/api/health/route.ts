// Monitoring & Observability, 3. Uptime & Health Checks: pinged by UptimeRobot every 5 minutes.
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

async function checkTypesense(): Promise<Check> {
  const host = process.env.NEXT_PUBLIC_TYPESENSE_HOST;
  if (!host) return "not_configured";
  const protocol = process.env.NEXT_PUBLIC_TYPESENSE_PROTOCOL || "https";
  const port = process.env.NEXT_PUBLIC_TYPESENSE_PORT || (protocol === "https" ? "443" : "8108");
  try {
    // /health needs no API key.
    const res = await withTimeout(fetch(`${protocol}://${host}:${port}/health`, { cache: "no-store" }));
    return res.ok ? "ok" : "fail";
  } catch {
    return "fail";
  }
}

export async function GET() {
  const [firestore, typesense] = await Promise.all([checkFirestore(), checkTypesense()]);
  const healthy = firestore !== "fail" && typesense !== "fail";
  return NextResponse.json(
    { status: healthy ? "ok" : "degraded", checks: { firestore, typesense }, time: new Date().toISOString() },
    { status: healthy ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
