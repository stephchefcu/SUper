// Monitoring & Observability, 1. Error Tracking (browser): unhandled exceptions, rejected promises and
// React errors (see app/global-error.tsx), plus a sample of performance traces for Web Vitals.
// Off unless NEXT_PUBLIC_SENTRY_DSN is set.
//
// Loaded once the page is idle rather than with it: the SDK is ~70 kB (gzipped) that every page would
// otherwise download before it can show anything. Errors in the first moments of a visit (before it
// loads) aren't reported; the crash screen (global-error) loads it on demand.
import { SENTRY_DATA_COLLECTION } from "@/lib/sentry-options";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

if (dsn && typeof window !== "undefined") {
  const start = () => import("@/lib/sentry-browser").then((Sentry) => Sentry.init({
    dsn,
    enabled: true,
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || process.env.NEXT_PUBLIC_VERCEL_ENV || "development",
    tracesSampleRate: 0.1,
    dataCollection: SENTRY_DATA_COLLECTION,
  })).catch(() => { /* offline or blocked: the app works without it */ });
  if ("requestIdleCallback" in window) window.requestIdleCallback(() => { start(); }, { timeout: 4000 });
  else setTimeout(start, 2000);
}
