// Links people type in: a full URL, a URL without https:// ("t.me/name") or, on profiles, a bare
// handle ("@name"). Used as an href as-is, the last two become pages on SUper itself.

const PROFILE_LINK_BASES: Record<string, string> = {
  linkedin: "https://www.linkedin.com/in/",
  github: "https://github.com/",
  instagram: "https://instagram.com/",
  telegram: "https://t.me/",
};

export const PROFILE_LINK_KINDS = Object.keys(PROFILE_LINK_BASES);

// Anything that isn't http(s) after normalizing (javascript:, mailto:, ...) is dropped.
function httpOnly(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

// A domain-shaped value ("t.me/name", "www.site.uz") gets https://.
function looksLikeDomain(value: string) {
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(value);
}

/** A project's social link, or a website. */
export function externalHref(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return httpOnly(v);
  return httpOnly(`https://${v.replace(/^\/+/, "")}`);
}

/** A profile link: kind is linkedin / github / instagram / telegram. */
export function profileLinkHref(kind: string, value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(v) || looksLikeDomain(v)) return externalHref(v);
  const base = PROFILE_LINK_BASES[kind];
  if (!base) return null;
  return httpOnly(base + encodeURIComponent(v.replace(/^@/, "")));
}

// How each profile link is named on a profile.
export const LINK_LABELS: Record<string, string> = { linkedin: "LinkedIn", github: "GitHub", instagram: "Instagram", telegram: "Telegram" };
