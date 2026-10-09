// The image a shared link shows (1200×630): the category's color with its word set huge, the
// SUper wordmark, the title in the wordmark's font, the details, and a ruby call to action.
// Same look as the covers in the app (CoverArt).
import "server-only";
import { ImageResponse } from "next/og";
import { categoryStyle } from "@/lib/category-style";

export const SHARE_SIZE = { width: 1200, height: 630 };
export const SHARE_TYPE = "image/png";

// Google Fonts serves TTF to a plain fetch, which is what the image renderer needs. Only the
// letters on the card are requested. A failed fetch falls back to the default font.
async function font(family: string, weight: number, text: string): Promise<ArrayBuffer | null> {
  try {
    const css = await (await fetch(`https://fonts.googleapis.com/css2?family=${family}:wght@${weight}&text=${encodeURIComponent(text)}`)).text();
    const url = css.match(/src: url\((.+?)\) format\('(?:opentype|truetype)'\)/)?.[1];
    return url ? await (await fetch(url)).arrayBuffer() : null;
  } catch {
    return null;
  }
}

const RUBY = "#9B111E";

export async function shareCard({ category, color, word, eyebrow, title, details, action }: {
  category?: string;
  color?: string;
  word?: string;
  eyebrow: string;
  title: string;
  details: string[];
  action: string;
}) {
  const style = categoryStyle(category);
  const big = (word || style.word).toUpperCase();
  const shown = title.length > 64 ? `${title.slice(0, 62).trimEnd()}…` : title;
  const brandText = `SUper${big}${shown}${action}`;
  // The eyebrow is shown in capitals, so the font must include them too.
  const bodyText = `${eyebrow.toUpperCase()}${details.join("")}${category || ""}·`;
  const [brand, body] = await Promise.all([font("Unbounded", 700, brandText), font("Inter", 500, bodyText)]);
  const fonts = [
    ...(brand ? [{ name: "Unbounded", data: brand, weight: 700 as const, style: "normal" as const }] : []),
    ...(body ? [{ name: "Inter", data: body, weight: 500 as const, style: "normal" as const }] : []),
  ];
  const bigSize = Math.min(470, Math.round(1440 / Math.max(3, big.length)));
  const titleSize = shown.length > 40 ? 58 : 72;

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: color || style.color, color: "white", padding: 64, position: "relative", overflow: "hidden", fontFamily: "Inter" }}>
        <div style={{ position: "absolute", left: -12, bottom: -Math.round(bigSize * 0.24), fontFamily: "Unbounded", fontSize: bigSize, letterSpacing: -bigSize * 0.06, lineHeight: 1, color: "rgba(255,255,255,0.13)", whiteSpace: "nowrap", display: "flex" }}>
          {big}
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", fontFamily: "Unbounded", fontSize: 44, letterSpacing: -2 }}>SUper</div>
          {category && (
            <div style={{ display: "flex", fontSize: 26, padding: "10px 22px", borderRadius: 999, background: "rgba(255,255,255,0.18)" }}>{category}</div>
          )}
        </div>
        <div style={{ display: "flex", flexDirection: "column", maxWidth: 1000 }}>
          <div style={{ display: "flex", fontSize: 28, textTransform: "uppercase", letterSpacing: 2, color: "rgba(255,255,255,0.8)" }}>{eyebrow}</div>
          <div style={{ display: "flex", fontFamily: "Unbounded", fontSize: titleSize, lineHeight: 1.08, letterSpacing: -titleSize * 0.035, marginTop: 14 }}>{shown}</div>
          {details.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", fontSize: 30, color: "rgba(255,255,255,0.88)", marginTop: 22 }}>
              {details.join("  ·  ")}
            </div>
          )}
          <div style={{ display: "flex", marginTop: 34 }}>
            <div style={{ display: "flex", fontFamily: "Unbounded", fontSize: 28, background: "white", color: RUBY, padding: "16px 30px", borderRadius: 20 }}>{action}</div>
          </div>
        </div>
      </div>
    ),
    { ...SHARE_SIZE, fonts },
  );
}

// When the event or project can't be shown (not approved, removed): the general SUper card.
export function genericShareCard() {
  return shareCard({ category: "", color: RUBY, word: "SUPER", eyebrow: "Extracurriculars, reimagined", title: "Projects, events and people at SUper", details: [], action: "Open SUper" });
}
