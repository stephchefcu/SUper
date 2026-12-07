// Main cities offered for a country before any event has used them, so the city pickers aren't
// empty in a new country. Students can still type any city. Names are in English, as organizers
// usually type them; cities already used by events are offered alongside.
const MAIN_CITIES: Record<string, string[]> = {
  UZ: ["Tashkent", "Samarkand", "Bukhara", "Andijan", "Namangan", "Fergana", "Nukus", "Karshi", "Navoi", "Jizzakh",
    "Termez", "Gulistan", "Urgench", "Khiva", "Kokand", "Margilan", "Chirchiq", "Angren", "Almalyk"],
  KZ: ["Almaty", "Astana", "Shymkent", "Karaganda", "Aktobe", "Taraz", "Pavlodar", "Turkistan"],
  KG: ["Bishkek", "Osh", "Jalal-Abad", "Karakol"],
  TJ: ["Dushanbe", "Khujand", "Bokhtar", "Kulob"],
  TM: ["Ashgabat", "Turkmenabat", "Dashoguz", "Mary"],
};

export const sameCity = (a: unknown, b: unknown) =>
  String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

/** The country's main cities plus the given ones (e.g. from events), each once, alphabetical. */
export function citySuggestions(countryCode: string, extra: unknown[] = []): string[] {
  const out: string[] = [];
  for (const c of [...extra, ...(MAIN_CITIES[countryCode] || [])]) {
    const name = String(c || "").trim();
    if (name && !out.some((o) => sameCity(o, name))) out.push(name);
  }
  return out.sort((a, b) => a.localeCompare(b));
}
