// Latin ⇄ Cyrillic, so "robototexnika" finds "Робототехника" and "Шахматы" finds "Shaxmatы"-style
// names: search tries what was typed and its other-alphabet spelling. Rough on purpose (Uzbek Latin and
// Russian spellings both map reasonably); it only widens a search, it never changes what's shown.
const CYR_TO_LAT: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m",
  н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "x", ц: "ts", ч: "ch", ш: "sh", щ: "sh",
  ъ: "", ы: "i", ь: "", э: "e", ю: "yu", я: "ya", ў: "o", қ: "q", ғ: "g", ҳ: "h",
};
const LAT_TO_CYR: [string, string][] = [
  ["shch", "щ"], ["sh", "ш"], ["ch", "ч"], ["zh", "ж"], ["kh", "х"], ["ts", "ц"], ["yo", "ё"], ["yu", "ю"], ["ya", "я"],
  ["o'", "ў"], ["g'", "ғ"], ["o‘", "ў"], ["g‘", "ғ"],
  ["a", "а"], ["b", "б"], ["c", "к"], ["d", "д"], ["e", "е"], ["f", "ф"], ["g", "г"], ["h", "х"], ["i", "и"], ["j", "ж"],
  ["k", "к"], ["l", "л"], ["m", "м"], ["n", "н"], ["o", "о"], ["p", "п"], ["q", "к"], ["r", "р"], ["s", "с"], ["t", "т"],
  ["u", "у"], ["v", "в"], ["w", "в"], ["x", "х"], ["y", "й"], ["z", "з"],
];

const hasCyrillic = (s: string) => /[Ѐ-ӿ]/.test(s);

export function toLatin(s: string) {
  return [...s.toLowerCase()].map((ch) => CYR_TO_LAT[ch] ?? ch).join("");
}

export function toCyrillic(s: string) {
  let out = "";
  const lower = s.toLowerCase();
  for (let i = 0; i < lower.length;) {
    const hit = LAT_TO_CYR.find(([lat]) => lower.startsWith(lat, i));
    if (hit) { out += hit[1]; i += hit[0].length; } else { out += lower[i]; i += 1; }
  }
  return out;
}

/** What was typed, plus the same in the other alphabet (when it differs). */
export function spellings(q: string): string[] {
  const other = hasCyrillic(q) ? toLatin(q) : toCyrillic(q);
  return other && other !== q.toLowerCase() ? [q, other] : [q];
}
