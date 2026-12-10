// Color and cover word for a category. Category names are admin-editable, so they are matched by
// the words they contain, in this order (e.g. Music before Arts, so "Performing Arts" is MUSIC).
// Each of the 16 standard categories gets its own color. They are muted on purpose: ruby stays the
// strongest color on any screen, and these only appear on covers, tags and logos without a picture.
// All of them keep white letters readable (contrast 5.8 or more) and are told apart side by side.
const STYLES: [RegExp, string, string][] = [
  [/robot|engineer|mechan/i, "#1B6468", "BUILD"],
  [/tech|cod|program|software|comput|hack|\bai\b|data/i, "#34489E", "CODE"],
  [/debate|speak|\bmun\b|model un|discuss/i, "#663A96", "DEBATE"],
  [/environment|sustain|climate|ecolog|nature/i, "#406B1A", "EARTH"],
  [/health|medic|doctor/i, "#1E6B4C", "HEALTH"],
  [/science|research|bio|chem|physic|stem|math/i, "#1F63A0", "SCIENCE"],
  [/educat|tutor|teach|mentor/i, "#0F6E8A", "LEARN"],
  [/media|journal|news|film|photo|podcast|radio/i, "#525158", "STORY"],
  [/language|book|read|writ|literat|cultur/i, "#94500F", "WORDS"],
  [/music|band|choir|danc|theat|perform|sing/i, "#5E2F6A", "MUSIC"],
  [/business|entrepren|startup|marketing/i, "#835A0E", "VENTURE"],
  [/art|design|draw|paint|craft/i, "#8A3F66", "CREATE"],
  [/sport|tournament|fitness|football|chess|game/i, "#606512", "PLAY"],
  [/econom|financ|invest/i, "#3A5A6E", "MONEY"],
  [/\blaw\b|legal|rights|justice|politic/i, "#3B3F6B", "JUSTICE"],
  [/volunteer|social|community|charity|meetup|network/i, "#6B4535", "TOGETHER"],
];

const FALLBACK = "#44474F";

export function categoryStyle(category?: string | null): { color: string; word: string } {
  const text = category || "";
  const hit = STYLES.find(([re]) => re.test(text));
  if (hit) return { color: hit[1], word: hit[2] };
  const first = text.split(/[\s&,/]+/)[0];
  return { color: FALLBACK, word: (first || "SUper").toUpperCase() };
}
