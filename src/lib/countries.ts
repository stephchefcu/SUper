import { intlLocale } from "@/i18n/translate";

// Countries for event locations, stored as ISO 3166 alpha-2 codes ("UZ") and named in the app's
// language at display time.
const CODES = (
  "AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ " +
  "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM " +
  "FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE " +
  "JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN " +
  "MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS " +
  "PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK " +
  "TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW"
).split(" ");

let uzbek: Record<string, string> | null = null;
/** Uzbek names, handed over by LanguageProvider when Uzbek loads (some browsers have none of their own). */
export function setUzbekCountryNames(names: Record<string, string>) {
  uzbek = names;
}

const displays = new Map<string, Intl.DisplayNames | null>();
function nameIn(locale: string, code: string): string {
  if (locale === "uz-Latn" && uzbek) return uzbek[code] || code;
  if (!displays.has(locale)) {
    try { displays.set(locale, new Intl.DisplayNames(locale, { type: "region" })); } catch { displays.set(locale, null); }
  }
  try {
    return displays.get(locale)?.of(code) || code;
  } catch {
    return code;
  }
}

export const countryName = (code: string) => nameIn(intlLocale(), code);

// Most students live here, so it heads the list.
const HOME = "UZ";

/** [{ code, name, searchText }]: Uzbekistan first, then alphabetical by name. searchText adds the
 *  English, Russian and Uzbek names, so a country is found whichever language the student types in. */
export function countryOptions() {
  const locale = intlLocale();
  return CODES.map((code) => ({
    code,
    name: nameIn(locale, code),
    searchText: [nameIn("en", code), nameIn("ru", code), uzbek?.[code] || "", code].join(" "),
  })).sort((a, b) => (a.code === HOME ? -1 : b.code === HOME ? 1 : a.name.localeCompare(b.name, locale)));
}
