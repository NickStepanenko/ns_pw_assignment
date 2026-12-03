import type { RunRegion } from "./types";

const countries =
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW".split(
    " ",
  );
const countryNames = new Intl.DisplayNames(["en"], { type: "region" });
export const countryOptions = countries
  .map((value) => ({ value, label: countryNames.of(value) ?? value }))
  .sort((a, b) => a.label.localeCompare(b.label, "en"));
export const currencyCodes = Intl.supportedValuesOf("currency");

// Suggestions for recognizable city zones only. A timezone is not proof of a
// market, language or currency; explicit project settings always take precedence.
// UTC, fixed offsets and unlisted zones deliberately have no inferred market.
const defaults: Record<string, [string, string, string]> = {
  "Europe/Amsterdam": ["NL", "nl-NL", "EUR"],
  "Europe/London": ["GB", "en-GB", "GBP"],
  "Europe/Dublin": ["IE", "en-IE", "EUR"],
  "Europe/Paris": ["FR", "fr-FR", "EUR"],
  "Europe/Berlin": ["DE", "de-DE", "EUR"],
  "Europe/Brussels": ["BE", "nl-BE", "EUR"],
  "Europe/Luxembourg": ["LU", "fr-LU", "EUR"],
  "Europe/Madrid": ["ES", "es-ES", "EUR"],
  "Atlantic/Canary": ["ES", "es-ES", "EUR"],
  "Europe/Rome": ["IT", "it-IT", "EUR"],
  "Europe/Lisbon": ["PT", "pt-PT", "EUR"],
  "Europe/Zurich": ["CH", "de-CH", "CHF"],
  "Europe/Vienna": ["AT", "de-AT", "EUR"],
  "Europe/Warsaw": ["PL", "pl-PL", "PLN"],
  "Europe/Prague": ["CZ", "cs-CZ", "CZK"],
  "Europe/Stockholm": ["SE", "sv-SE", "SEK"],
  "Europe/Oslo": ["NO", "nb-NO", "NOK"],
  "Europe/Copenhagen": ["DK", "da-DK", "DKK"],
  "Europe/Helsinki": ["FI", "fi-FI", "EUR"],
  "Europe/Athens": ["GR", "el-GR", "EUR"],
  "Europe/Bucharest": ["RO", "ro-RO", "RON"],
  "Europe/Budapest": ["HU", "hu-HU", "HUF"],
  "Europe/Kyiv": ["UA", "uk-UA", "UAH"],
  "Europe/Kiev": ["UA", "uk-UA", "UAH"],
  "Europe/Istanbul": ["TR", "tr-TR", "TRY"],
  "America/New_York": ["US", "en-US", "USD"],
  "America/Chicago": ["US", "en-US", "USD"],
  "America/Denver": ["US", "en-US", "USD"],
  "America/Phoenix": ["US", "en-US", "USD"],
  "America/Los_Angeles": ["US", "en-US", "USD"],
  "America/Anchorage": ["US", "en-US", "USD"],
  "Pacific/Honolulu": ["US", "en-US", "USD"],
  "America/Toronto": ["CA", "en-CA", "CAD"],
  "America/Vancouver": ["CA", "en-CA", "CAD"],
  "America/Edmonton": ["CA", "en-CA", "CAD"],
  "America/Winnipeg": ["CA", "en-CA", "CAD"],
  "America/Halifax": ["CA", "en-CA", "CAD"],
  "America/St_Johns": ["CA", "en-CA", "CAD"],
  "America/Mexico_City": ["MX", "es-MX", "MXN"],
  "America/Sao_Paulo": ["BR", "pt-BR", "BRL"],
  "America/Argentina/Buenos_Aires": ["AR", "es-AR", "ARS"],
  "America/Buenos_Aires": ["AR", "es-AR", "ARS"],
  "America/Bogota": ["CO", "es-CO", "COP"],
  "America/Santiago": ["CL", "es-CL", "CLP"],
  "America/Lima": ["PE", "es-PE", "PEN"],
  "Asia/Tokyo": ["JP", "ja-JP", "JPY"],
  "Asia/Seoul": ["KR", "ko-KR", "KRW"],
  "Asia/Shanghai": ["CN", "zh-CN", "CNY"],
  "Asia/Hong_Kong": ["HK", "zh-HK", "HKD"],
  "Asia/Taipei": ["TW", "zh-TW", "TWD"],
  "Asia/Singapore": ["SG", "en-SG", "SGD"],
  "Asia/Kuala_Lumpur": ["MY", "ms-MY", "MYR"],
  "Asia/Kolkata": ["IN", "en-IN", "INR"],
  "Asia/Calcutta": ["IN", "en-IN", "INR"],
  "Asia/Bangkok": ["TH", "th-TH", "THB"],
  "Asia/Jakarta": ["ID", "id-ID", "IDR"],
  "Asia/Manila": ["PH", "en-PH", "PHP"],
  "Asia/Dubai": ["AE", "ar-AE", "AED"],
  "Asia/Riyadh": ["SA", "ar-SA", "SAR"],
  "Asia/Jerusalem": ["IL", "he-IL", "ILS"],
  "Africa/Johannesburg": ["ZA", "en-ZA", "ZAR"],
  "Africa/Cairo": ["EG", "ar-EG", "EGP"],
  "Africa/Lagos": ["NG", "en-NG", "NGN"],
  "Africa/Nairobi": ["KE", "en-KE", "KES"],
  "Australia/Sydney": ["AU", "en-AU", "AUD"],
  "Australia/Melbourne": ["AU", "en-AU", "AUD"],
  "Australia/Brisbane": ["AU", "en-AU", "AUD"],
  "Australia/Adelaide": ["AU", "en-AU", "AUD"],
  "Australia/Darwin": ["AU", "en-AU", "AUD"],
  "Australia/Perth": ["AU", "en-AU", "AUD"],
  "Australia/Hobart": ["AU", "en-AU", "AUD"],
  "Pacific/Auckland": ["NZ", "en-NZ", "NZD"],
};

export function regionDefaults(timeZone: string): RunRegion | null {
  let canonical: string;
  try {
    canonical = new Intl.DateTimeFormat("en", { timeZone }).resolvedOptions()
      .timeZone;
  } catch {
    return null;
  }
  const preset = defaults[timeZone] ?? defaults[canonical];
  if (!preset) return null;
  const [countryCode, language, currency] = preset;
  return { countryCode, language, currency, timeZone };
}

export function formatRegion(region: RunRegion): string {
  return `${countryNames.of(region.countryCode) ?? region.countryCode} · ${region.language} · ${region.currency} · ${region.timeZone}`;
}

export function regionalInstruction(
  region: RunRegion | null | undefined,
): string | undefined {
  if (!region) return undefined;
  return [
    `The requested audience is in ${countryNames.of(region.countryCode)} (${region.countryCode}). Respond in ${region.language}, using ${region.timeZone} for local time references.`,
    `Prioritize product availability, plans and prices offered in this market, in ${region.currency}. This is the target market, not a claim about your physical location.`,
    "Use region-specific sources when available. Preserve and identify currency, country, tax/VAT inclusion, billing period, plan conditions and dates for prices. Do not silently convert foreign prices or invent local prices; distinguish foreign-market prices and explicitly labelled conversions from actual local offers. If local pricing or availability cannot be verified, say so. An explicitly requested comparison with another market may still be answered, with each market clearly labelled.",
  ].join("\n");
}
