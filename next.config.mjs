import { withSentryConfig } from '@sentry/nextjs/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** @type {import('next').NextConfig} */
const nextConfig = {
  // This folder is the project root (not a parent checkout with its own lockfile).
  outputFileTracingRoot: path.dirname(fileURLToPath(import.meta.url)),
  // Don't advertise the framework in every response.
  poweredByHeader: false,
  // Security headers on every page. Framing is allowed only from the site itself (Firebase sign-in
  // uses a same-origin helper iframe); the camera is used by the check-in scanner.
  // Projects became Clubs: old links (shared posts, notifications) keep working.
  async redirects() {
    return [
      { source: '/projects', destination: '/clubs', permanent: true },
      // Games were removed in the MVP cut.
      { source: '/minigames/:path*', destination: '/dashboard', permanent: false },
      { source: '/minigames', destination: '/dashboard', permanent: false },
      { source: '/projects/:path*', destination: '/clubs/:path*', permanent: true },
    ];
  },
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        { key: 'Content-Security-Policy', value: "frame-ancestors 'self'; object-src 'none'; base-uri 'self'" },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()' },
      ],
    }];
  },
  // Browser builds: the Firestore SDK's regex engine (re2js, ~144 kB) is used only by its Pipelines
  // API, which the app doesn't use, so a stub stands in (src/lib/stubs/re2js.ts).
  turbopack: {
    resolveAlias: {
      re2js: { browser: './src/lib/stubs/re2js.ts' },
    },
  },
  // Server-only Admin SDK (health check, server-rendered Terms pages) stays a Node dependency.
  serverExternalPackages: ['firebase-admin'],
  // Shareable vanity URL (profileUrl = super.satashkent.uz/@username). A folder named @... would be a
  // parallel-route slot, so the route lives at /u/[username].
  async rewrites() {
    return [
      { source: '/@:username', destination: '/u/:username' },
      // Google sign-in runs on the site's own domain (NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN in
      // apphosting.yaml): Firebase's sign-in helper pages are proxied from firebaseapp.com. With a
      // firebaseapp.com authDomain, phones that partition third-party storage lose the result
      // ("popup closed by user").
      { source: '/__/auth/:path*', destination: `https://${process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID}.firebaseapp.com/__/auth/:path*` },
    ];
  },
  // Uploads are resized on demand to the displayed width and cached (see components/storage-image.tsx).
  // `unoptimized: false` must stay explicit: Firebase App Hosting's build adapter otherwise turns
  // optimization off. Upload URLs are immutable (unique file names), so copies are cached for 30 days.
  images: {
    unoptimized: false,
    // WebP only: smaller than JPEG everywhere, and AVIF encoding is slow on the first request.
    formats: ['image/webp'],
    minimumCacheTTL: 60 * 60 * 24 * 30,
    // Only this project's Storage bucket and Google profile photos, so the optimizer can't be used
    // to fetch and resize other sites' files (keep in sync with src/lib/images.ts).
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'firebasestorage.googleapis.com',
        pathname: `/v0/b/${process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || 'unset'}/o/**`,
      },
      { protocol: 'https', hostname: 'lh3.googleusercontent.com', pathname: '/a/**' },
      { protocol: 'https', hostname: 'lh3.googleusercontent.com', pathname: '/a-/**' },
    ],
  }
};

// Source maps are uploaded to Sentry only when SENTRY_AUTH_TOKEN / SENTRY_ORG / SENTRY_PROJECT are set
// (in the host: apphosting.yaml on Firebase App Hosting); otherwise the build is unchanged.
export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN },
  telemetry: false,
});
