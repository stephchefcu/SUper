import { withSentryConfig } from '@sentry/nextjs/config';

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Next 14 runs src/instrumentation.ts (server-side Sentry) only with this flag.
  experimental: {
    instrumentationHook: true,
    // Server-only Admin SDK (health check, server-rendered Terms pages) stays a Node dependency.
    serverComponentsExternalPackages: ['firebase-admin'],
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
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
    formats: ['image/avif', 'image/webp'],
    minimumCacheTTL: 60 * 60 * 24 * 30,
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'firebasestorage.googleapis.com',
      },
      {
        protocol: 'https',
        hostname: 'lh3.googleusercontent.com',
      }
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
