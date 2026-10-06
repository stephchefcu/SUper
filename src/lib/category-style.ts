// Color and cover word for a category. Category names are admin-editable, so they are matched by
// the words they contain. The colors are muted on purpose: ruby stays the strongest color on any
// screen, and these only appear on covers, tags and logos without a picture.
const STYLES: [RegExp, string, string][] = [
  [/robot|engineer|mechan/i, "#1B6468", "BUILD"],
  [/tech|cod|program|software|comput|hack|\bai\b|data/i, "#34489E", "CODE"],
  [/debate|speak|\bmun\b|model un|discuss/i, "#5E3F8C", "DEBATE"],
  [/science|research|bio|chem|physic|stem|math/i, "#1F6B52", "SCIENCE"],
  [/health|medic|doctor/i, "#1F6B52", "HEALTH"],
  [/language|book|read|writ|literat|journal/i, "#9A5A1A", "WORDS"],
  [/sport|tournament|fitness|football|chess|game/i, "#4F6420", "PLAY"],
  [/art|design|photo|film|music|band|choir|danc|theat/i, "#7A4A2A", "CREATE"],
  [/business|econom|financ|entrepren|law|politic/i, "#3E5C76", "IDEAS"],
  [/volunteer|social|community|charity|meetup|network/i, "#3E5C76", "TOGETHER"],
];

const FALLBACK = "#44474F";

export function categoryStyle(category?: string | null): { color: string; word: string } {
  const text = category || "";
  const hit = STYLES.find(([re]) => re.test(text));
  if (hit) return { color: hit[1], word: hit[2] };
  const first = text.split(/[\s&,/]+/)[0];
  return { color: FALLBACK, word: (first || "SUper").toUpperCase() };
}

// The same muted palette for people without a photo, picked by name so it stays stable.
const AVATAR_COLORS = ["#34489E", "#1B6468", "#5E3F8C", "#1F6B52", "#9A5A1A", "#4F6420", "#3E5C76", "#7A4A2A"];

export function avatarColor(seed?: string | null): string {
  let h = 0;
  for (const ch of seed || "?") h = (h * 31 + ch.charCodeAt(0)) | 0;
  return AVATAR_COLORS[Math.abs(h) % AVATAR_COLORS.length];
}
