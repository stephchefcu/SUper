// Short plain-text fields (report titles, bullets) that may contain stray Markdown markers.
export function stripMarkdown(text: string) {
  return String(text || "").replace(/\*\*|__/g, "").replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim();
}
