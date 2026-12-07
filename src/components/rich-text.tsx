"use client";

// Renders the rich-text HTML that the editor stores for project and event descriptions.
// Everything goes through DOMPurify first, so student-written HTML can't run scripts or inject
// event handlers. On the server (no DOM) it renders plain text until the browser takes over.
import DOMPurify from "dompurify";
import { useMemo, useSyncExternalStore } from "react";

const ALLOWED_TAGS = ["p", "br", "strong", "b", "em", "i", "u", "s", "a", "ul", "ol", "li", "h1", "h2", "h3", "blockquote", "code", "pre"];

// Plain text of stored rich text, for card previews.
export function toPlainText(html: string) {
  return String(html || "").replace(/<(br|\/p|\/li|\/h[1-3])\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")
    .replace(/&nbsp;|\u00A0/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .trim();
}

function sanitize(value: string) {
  // Text pasted from other apps often joins every word with non-breaking spaces; with wrapping
  // allowed anywhere, lines then break inside words. Plain spaces wrap between words.
  value = value.replace(/&nbsp;|\u00A0/g, " ");
  // data-list: Quill 2 writes every list as <ol> and marks bullet items with data-list="bullet".
  const sanitized = DOMPurify.sanitize(value, { ALLOWED_TAGS, ALLOWED_ATTR: ["href", "target", "rel", "data-list"] });
  // Links open in a new tab and can't reach back into the app.
  const container = document.createElement("div");
  container.innerHTML = sanitized;
  container.querySelectorAll("a").forEach((a) => { a.setAttribute("target", "_blank"); a.setAttribute("rel", "noopener noreferrer nofollow"); });
  return container.innerHTML;
}

// True in the browser, false on the server and while the page hydrates (so both render the same).
const noSubscribe = () => () => {};
const useInBrowser = () => useSyncExternalStore(noSubscribe, () => true, () => false);

export function RichText({ html, className = "" }: { html?: string; className?: string }) {
  const value = String(html || "");
  const inBrowser = useInBrowser();
  const clean = useMemo(() => (inBrowser ? sanitize(value) : null), [inBrowser, value]);

  // overflow-wrap: a long pasted link or word wraps instead of widening its container.
  const style = `leading-relaxed space-y-3 [overflow-wrap:anywhere] [&_img]:max-w-full [&_a]:text-primary [&_a]:underline [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6 [&_li[data-list=bullet]]:list-disc [&_h1]:text-2xl [&_h1]:font-bold [&_h2]:text-xl [&_h2]:font-bold [&_h3]:font-bold ${className}`;
  if (clean === null) return <div className={`${style} whitespace-pre-wrap`}>{toPlainText(value)}</div>;
  return <div className={style} dangerouslySetInnerHTML={{ __html: clean }} />;
}
