// Which images SUper shows: only this project's Storage bucket and Google profile photos (the same
// patterns as images.remotePatterns in next.config.mjs), plus the local Storage emulator. Anything
// else (an older link to another site) isn't loaded at all, so a viewer's browser never contacts an
// outside address and nothing unscreened is shown. Tested in tests/lib.test.mjs.

const bucket = () => process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET;
const emulators = () => process.env.NEXT_PUBLIC_USE_EMULATORS === "true";

/** An image the Next.js optimizer may fetch and resize: this bucket's files and Google photos. */
export function optimizableImage(src: string): boolean {
  try {
    const { protocol, hostname, pathname } = new URL(src);
    if (protocol !== "https:") return false;
    const b = bucket();
    if (hostname === "firebasestorage.googleapis.com") return !!b && pathname.startsWith(`/v0/b/${b}/o/`);
    if (hostname === "lh3.googleusercontent.com") return /^\/a-?\//.test(pathname);
    return false;
  } catch {
    return false;
  }
}

function emulatorFile(src: string): boolean {
  try {
    return emulators() && ["127.0.0.1", "localhost"].includes(new URL(src).hostname);
  } catch {
    return false;
  }
}

/** Whether SUper shows this image at all. */
export function isShownImage(src: string | null | undefined): src is string {
  return !!src && (optimizableImage(src) || emulatorFile(src));
}

/** A person's photo on their public profile: the uploaded one, else an older account's photoURL. */
export function profilePhoto(profile: { avatarUrl?: unknown; photoURL?: unknown } | null | undefined): string | null {
  const pick = [profile?.avatarUrl, profile?.photoURL].find((v) => typeof v === "string" && v);
  return (pick as string | undefined) || null;
}

// Google sign-in photos come as 96px (".../photo=s96-c"), stretched and blurry at profile size.
// The same URL serves any size: ask for 512px and let the optimizer scale it down.
export function fullSizeGooglePhoto(src: string): string {
  try {
    if (new URL(src).hostname !== "lh3.googleusercontent.com") return src;
  } catch {
    return src;
  }
  return src.replace(/=s\d+(-c)?$/, "=s512-c");
}
