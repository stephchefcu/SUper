// Monitoring & Observability, 1. Error Tracking (browser): unhandled exceptions, rejected promises and
// React errors (see app/global-error.tsx), plus a sample of performance traces for Web Vitals.
// Off unless NEXT_PUBLIC_SENTRY_DSN is set.
import * as Sentry from "@sentry/nextjs";
import { SENTRY_DATA_COLLECTION } from "@/lib/sentry-options";

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  enabled: !!process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || process.env.NEXT_PUBLIC_VERCEL_ENV || "development",
  tracesSampleRate: 0.1,
  dataCollection: SENTRY_DATA_COLLECTION,
});
