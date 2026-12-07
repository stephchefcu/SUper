// The two Sentry calls the browser uses, imported by name so the bundle keeps only what they need.
// Loading "@sentry/nextjs" whole (import("@sentry/nextjs")) also pulled in session replay and the
// feedback widget, which the app doesn't use (~170 kB). Loaded on demand: see instrumentation-client.ts
// and app/global-error.tsx.
export { init, captureException } from "@sentry/nextjs";
