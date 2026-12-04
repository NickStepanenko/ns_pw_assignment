import type {
  Claim,
  PageSnapshot,
  ProviderId,
  RegionalPricingAssessment,
  RunRegion,
} from "./types";
import { PROVIDER_LABELS } from "./types";
import { isBrandUrl, normalizePageUrl } from "./website-urls";

export type RegionalPricingProposal = {
  status: RegionalPricingAssessment["status"];
  reason: string;
  evidence: { url: string; quote: string }[];
};

const MAX_REGIONAL_CONTEXT_CHARACTERS = 4000;

const ambiguousCurrencyCodes = new Set([
  "ALL",
  "TRY",
  "CAD",
  "AMD",
  "ANG",
  "BAM",
  "BOB",
  "COP",
  "CUP",
  "GEL",
  "MAD",
  "PEN",
  "RON",
  "RUB",
  "SAR",
  "SOS",
  "TOP",
  "WST",
]);
const currencies = Intl.supportedValuesOf("currency");
const currencyCodes = new RegExp(
  `(?<![\\p{L}\\p{N}_])(?:${currencies.filter((code) => !ambiguousCurrencyCodes.has(code)).join("|")})(?![\\p{L}\\p{N}_])`,
  "u",
);

function prose(text: string) {
  return text
    .replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/https?:\/\/[^\s<>]+|www\.[^\s<>]+/gi, " ")
    .replace(/\b[\w.-]+\.[a-z]{2,}(?:\/[^\s<>]*)?/gi, " ");
}

// Currency alone is meaningful here only when explicitly named, or attached to
// an amount. For example, a dollar sign in source code is not a pricing fact.
export function isPricingText(text: string): boolean {
  const value = prose(text);
  return (
    /\b(?:prices?|pricing|priced|price[- ]wise|costs?|costing|fees?|billing|billed|refunds?)\b/i.test(
      value,
    ) ||
    /\b(?:free|paid|complimentary)\b[^.!?\n]{0,60}\b(?:subscriptions?|plans?|tiers?|trials?|accounts?|versions?|access)\b/i.test(
      value,
    ) ||
    /\b(?:subscriptions?|plans?|tiers?|trials?|accounts?|versions?|access)\b[^.!?\n]{0,60}\b(?:free|paid|complimentary)\b/i.test(
      value,
    ) ||
    /\bfree (?:of charge|to use)\b|\b(?:euros?|dollars?|pounds sterling)\b/i.test(
      value,
    ) ||
    currencyCodes.test(value) ||
    /[$€£¥₹₩₽₺₫฿₴₦₱₪₡₲₭₮₵₸₼₾]\s*\d|\d\s*[$€£¥₹₩₽₺₫฿₴₦₱₪₡₲₭₮₵₸₼₾]/u.test(value)
  );
}

function isPricingClaim(text: string): boolean {
  const value = prose(text);
  // A compound statement still needs verification when it asserts an actual
  // amount or currency, even if it also discusses availability or caveats.
  if (
    monetaryAmounts(value).length ||
    currencyCodes.test(value) ||
    /\b(?:euros?|dollars?|pounds sterling)\b/i.test(value)
  )
    return true;
  const actualOffer =
    /\b(?:has|offers?|provides?)\s+(?:(?:no|an?|another)\s+)?(?:free|paid|complimentary)\s+(?:starting\s+)?(?:subscriptions?|plans?|tiers?|trials?|accounts?|versions?|access|options?)\b|\b(?:is|are|remains?)\s+(?:free|paid|complimentary)\b/i.test(
      value,
    );
  if (actualOffer) return true;
  // Mentioning the name of a free/paid tier does not make a service-retirement
  // date a statement about its regional price.
  if (
    /\b(?:stopped|ceased|ended)\s+(?:serving|supporting|offering)\b|\b(?:discontinued|retired|sunsetted)\b|\bno longer\s+(?:sold|available|offered|supported)\b/i.test(
      value,
    ) &&
    !/\b(?:prices?|pricing|costs?|fees?|billing|billed|refunds?)\b/i.test(value)
  )
    return false;
  // This is a disclosure limitation, rather than a second assertion that the
  // offer has a particular amount or tax treatment. Keep its factual verdict.
  if (
    /^\s*(?:the\s+)?(?:listing|page|website|site|source|offer)\s+(?:does not|doesn['’]t)\s+(?:state|specify|say|disclose|indicate|confirm)\s+whether\s+(?:the\s+)?(?:displayed\s+)?(?:price|pricing)\s+(?:includes?|excludes?)\s+(?:VAT|tax(?:es)?)\s*[.!]?\s*$/i.test(
      value,
    )
  )
    return false;
  return (
    isPricingText(value) ||
    /\b(?:free|paid|complimentary)\s+(?:starting\s+)?options?\b/i.test(value) ||
    /\b(?:includes?|excludes?|including|excluding)\s+(?:VAT|tax(?:es)?)\b/i.test(
      value,
    )
  );
}

function containsName(text: string, name: string) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`,
    "iu",
  ).test(text);
}

function countryName(region: RunRegion) {
  return (
    new Intl.DisplayNames(["en"], { type: "region" }).of(region.countryCode) ??
    region.countryCode
  );
}

function countryNames(region: RunRegion) {
  return [
    countryName(region),
    new Intl.DisplayNames([region.language], { type: "region" }).of(
      region.countryCode,
    ),
    ...(region.countryCode === "NL"
      ? ["Dutch", "Nederland", "Nederlandse"]
      : []),
  ].filter((value): value is string => Boolean(value));
}

function hasCurrency(text: string, region: RunRegion) {
  if (containsName(text, region.currency)) return true;
  for (const language of new Set(["en", region.language])) {
    const names = [
      new Intl.DisplayNames([language], { type: "currency" }).of(
        region.currency,
      ),
      new Intl.NumberFormat(language, {
        style: "currency",
        currency: region.currency,
        currencyDisplay: "name",
      })
        .formatToParts(2)
        .find((part) => part.type === "currency")?.value,
    ];
    if (names.some((name) => name && containsName(text, name))) return true;
  }
  // Bare $, £ and ¥ are shared by multiple currencies. They cannot establish
  // the selected currency, even when the requested country happens to use it.
  return (
    (region.currency === "EUR" && text.includes("€")) ||
    (region.currency === "USD" && /\bUS\s*\$/i.test(text))
  );
}

function monetaryAmounts(text: string) {
  const currency = `(?:${currencies.join("|")}|euros?|US dollars?|[$€£¥₹])`;
  const number = "([0-9]+(?:[.,][0-9]+)*)";
  const pattern = new RegExp(
    `${currency}\\s*${number}|${number}\\s*${currency}`,
    "giu",
  );
  return [...prose(text).matchAll(pattern)].map((match) => {
    const value = match[1] ?? match[2];
    const finalSeparator = Math.max(
      value.lastIndexOf("."),
      value.lastIndexOf(","),
    );
    const decimalDigits =
      finalSeparator < 0 ? 0 : value.length - finalSeparator - 1;
    const normalized =
      finalSeparator >= 0 && decimalDigits !== 3
        ? `${value.slice(0, finalSeparator).replace(/[.,]/g, "")}.${value.slice(finalSeparator + 1)}`
        : value.replace(/[.,]/g, "");
    return Number(normalized);
  });
}

function billingPeriods(text: string) {
  const periods = [
    [
      "day",
      /\b(?:daily|dagelijks|per\s+(?:day|dag)|(?:a|each|every)\s+day)\b|\/\s*(?:day|dag)\b/i,
    ],
    [
      "week",
      /\b(?:weekly|wekelijks|per\s+week|(?:a|each|every)\s+week)\b|\/\s*(?:week|wk)\b/i,
    ],
    [
      "month",
      /\b(?:monthly|maandelijks|per\s+(?:month|maand)|(?:a|each|every)\s+month)\b|\/\s*(?:month|mo|maand)\b/i,
    ],
    [
      "year",
      /\b(?:annually|annual|yearly|jaarlijks|per\s+(?:year|jaar|annum)|(?:a|each|every)\s+year)\b|\/\s*(?:year|yr|jaar)\b/i,
    ],
  ] as const;
  return periods
    .filter(([, pattern]) => pattern.test(text))
    .map(([period]) => period);
}

function hasCompatiblePrice(claim: string, quote: string, region: RunRegion) {
  const text = prose(claim);
  const namedCurrencies = currencies.filter(
    (code) => !ambiguousCurrencyCodes.has(code) && containsName(text, code),
  );
  if (text.includes("€") || /\beuros?\b/i.test(text))
    namedCurrencies.push("EUR");
  if (/\bUS dollars?\b|US\$/i.test(text)) namedCurrencies.push("USD");
  if (namedCurrencies.some((currency) => currency !== region.currency))
    return false;
  const amounts = monetaryAmounts(text);
  const quotedAmounts = monetaryAmounts(quote);
  const periods = billingPeriods(text);
  const quotedPeriods = billingPeriods(quote);
  return (
    amounts.every((amount) => quotedAmounts.includes(amount)) &&
    periods.every((period) => quotedPeriods.includes(period))
  );
}

function regionalExcerptMatches(
  quote: string,
  region: RunRegion,
  claim: string,
) {
  if (!isPricingText(quote) || !hasCurrency(prose(quote), region)) return false;
  if (!hasCompatiblePrice(claim, quote, region)) return false;
  const names = countryNames(region);
  const targetScope =
    names.some((name) => containsName(quote, name)) ||
    new RegExp(
      `(?<![\\p{L}\\p{N}_])${region.countryCode}(?![\\p{L}\\p{N}_])`,
      "u",
    ).test(quote);
  const globalScope =
    /\b(?:worldwide|globally|all (?:countries|markets))\b/i.test(quote);
  if (targetScope && !globalScope && hasOtherMarket(quote, region))
    return false;
  // A quotation saying that local prices are unknown or excluding markets is
  // not proof of an applicable offer. Keep uncertain cases incomplete.
  const excludedTarget = /\b(?:except|excluding|outside)\b([^.!?]*)/i.exec(
    quote,
  )?.[1];
  const qualifiedScope =
    /\b(?:unverified|unconfirmed|unknown|hypothetical|converted|not\s+(?:confirmed|verified|available|offered|applicable|worldwide)|cannot\s+(?:verify|confirm)|can['’]t\s+(?:verify|confirm)|(?:may|might)\s+cost)\b/i.test(
      quote,
    ) ||
    Boolean(
      excludedTarget &&
      [...names, region.countryCode].some((name) =>
        containsName(excludedTarget, name),
      ),
    ) ||
    (globalScope &&
      /\b(?:except|excluding)\s+(?!(?:VAT|tax(?:es)?)\b)/i.test(quote));
  return (targetScope || globalScope) && !qualifiedScope;
}

function hasRegionalEvidence(quote: string, region: RunRegion, claim: string) {
  const excerpts = quote.split(/(?<=[.!?])\s+|\n\s*\n/u);
  if (
    excerpts.some((excerpt) => regionalExcerptMatches(excerpt, region, claim))
  )
    return true;
  // Pricing cards often put the country selector above the offer. Preserve a
  // contiguous excerpt beginning at that market marker, so the saved evidence
  // can be checked again without requiring a country in every price sentence.
  const marketIndex = excerpts.findIndex((excerpt) =>
    countryNames(region).some((name) => containsName(excerpt, name)),
  );
  return (
    quote.length <= MAX_REGIONAL_CONTEXT_CHARACTERS &&
    marketIndex >= 0 &&
    !hasOtherMarket(quote, region) &&
    regionalExcerptMatches(quote, region, claim) &&
    excerpts
      .slice(marketIndex)
      .some(
        (offer) =>
          isPricingText(offer) &&
          hasCurrency(prose(offer), region) &&
          hasCompatiblePrice(claim, offer, region),
      )
  );
}

function capturedMarkets(snapshot: PageSnapshot) {
  return [snapshot.capture?.htmlLanguage, snapshot.capture?.contentLanguage]
    .flatMap((value) => value?.split(",").map((part) => part.trim()) ?? [])
    .flatMap((locale) => {
      try {
        const country = new Intl.Locale(locale).region;
        return country && /^[A-Z]{2}$/.test(country) ? [country] : [];
      } catch {
        return [];
      }
    });
}

export function isOtherMarketEvidence(
  quote: string,
  page: PageSnapshot,
  region: RunRegion | null | undefined,
  claimText?: string,
): boolean {
  if (!region || page.status !== "succeeded") return false;
  // Preferences do not rewrite an assertion's stated market. Leave explicit
  // foreign-market or cross-market claims to the factual evidence review.
  if (claimText && hasOtherMarket(claimText, region)) return false;
  // A page in another language or locale may still explicitly discuss the
  // requested market or a global offer. Keep those passages for review.
  if (
    countryNames(region).some((name) => containsName(quote, name)) ||
    new RegExp(
      `(?<![\\p{L}\\p{N}_])${region.countryCode}(?![\\p{L}\\p{N}_])`,
      "u",
    ).test(quote) ||
    /\b(?:worldwide|globally|all (?:countries|markets))\b/i.test(quote)
  )
    return false;
  const locales = new Set(capturedMarkets(page));
  const url = new URL(page.capture?.finalUrl ?? page.url);
  if (url.origin !== new URL(page.url).origin) return false;
  const segment = url.pathname.split("/")[1]?.toUpperCase();
  const pathMarket =
    segment && /^[A-Z]{2}(?:-[A-Z]{2})?$/.test(segment)
      ? segment.split("-").at(-1)
      : undefined;
  if (
    pathMarket &&
    new Intl.DisplayNames(["en"], { type: "region", fallback: "none" }).of(
      pathMarket,
    )
  )
    locales.add(pathMarket);
  if (locales.size !== 1) return false;
  const [countryCode] = locales;
  if (countryCode === region.countryCode) return false;
  const otherRegion = { ...region, countryCode };
  const quoteStart = page.text.indexOf(quote);
  if (quoteStart < 0) return false;
  const context = page.text.slice(
    Math.max(0, quoteStart - MAX_REGIONAL_CONTEXT_CHARACTERS),
    quoteStart + quote.length,
  );
  // Locale/path is only corroboration. A captured country marker must govern
  // this passage; a multi-country availability list is not a selected market.
  return (
    countryNames(otherRegion).some((name) => containsName(context, name)) &&
    !hasOtherMarket(context, otherRegion)
  );
}

const otherMarketPatterns = new Map<string, RegExp>();

function hasOtherMarket(text: string, region: RunRegion) {
  const targetNames = countryNames(region);
  for (const language of new Set(["en", region.language])) {
    const key = `${language}:${region.countryCode}`;
    let pattern = otherMarketPatterns.get(key);
    if (!pattern) {
      const display = new Intl.DisplayNames([language], {
        type: "region",
        fallback: "none",
      });
      const names = new Set<string>();
      for (let first = 65; first <= 90; first++) {
        for (let second = 65; second <= 90; second++) {
          const country = String.fromCharCode(first, second);
          const name = display.of(country);
          if (
            name &&
            country !== region.countryCode &&
            !targetNames.includes(name)
          )
            names.add(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
        }
      }
      pattern = new RegExp(
        `(?<![\\p{L}\\p{N}_])(?:${[...names].join("|")})(?![\\p{L}\\p{N}_])`,
        "iu",
      );
      otherMarketPatterns.set(key, pattern);
    }
    if (pattern.test(text)) return true;
  }
  return false;
}

function contextualPriceQuote(
  snapshot: PageSnapshot,
  quote: string,
  region: RunRegion,
  claim: string,
) {
  if (
    !isPricingText(quote) ||
    !hasCurrency(prose(quote), region) ||
    !hasCompatiblePrice(claim, quote, region)
  )
    return null;
  const returnedMarkets = capturedMarkets(snapshot);
  if (returnedMarkets.some((country) => country !== region.countryCode))
    return null;
  const pageUrl = new URL(snapshot.capture?.finalUrl ?? snapshot.url);
  if (pageUrl.origin !== new URL(snapshot.url).origin) return null;
  const localizedPath = pageUrl.pathname.split("/")[1]?.toUpperCase();
  const hasReturnedMarket =
    returnedMarkets.includes(region.countryCode) ||
    localizedPath === region.countryCode ||
    (localizedPath &&
      /^[A-Z]{2}-[A-Z]{2}$/.test(localizedPath) &&
      localizedPath.endsWith(`-${region.countryCode}`));
  if (!hasReturnedMarket) return null;
  for (
    let end = snapshot.text.indexOf(quote);
    end >= 0;
    end = snapshot.text.indexOf(quote, end + 1)
  ) {
    const preceding = snapshot.text.slice(
      Math.max(0, end - MAX_REGIONAL_CONTEXT_CHARACTERS),
      end,
    );
    for (const name of countryNames(region)) {
      const marker = preceding.toLowerCase().lastIndexOf(name.toLowerCase());
      if (
        marker < 0 ||
        !containsName(
          preceding.slice(Math.max(0, marker - 1), marker + name.length + 1),
          name,
        )
      )
        continue;
      // Do not discard an exclusion or uncertainty immediately before the
      // country by cutting a larger sentence at its country name.
      const prefix = preceding.slice(Math.max(0, marker - 100), marker);
      if (
        /\b(?:except|excluding|outside|not|unknown|unverified|unconfirmed)\b[^.!?\n]*$/i.test(
          prefix,
        )
      )
        continue;
      // Retain the entire sentence around the marker. Starting at the country
      // alone would turn an availability list (France, Belgium, Netherlands)
      // into a misleading Netherlands-only pricing section.
      const boundaries = [
        ...preceding.slice(0, marker).matchAll(/[.!?]\s+|\n\s*\n/gu),
      ];
      const boundary = boundaries.at(-1);
      const start = boundary ? boundary.index + boundary[0].length : 0;
      const expanded = `${preceding.slice(start)}${quote}`;
      if (hasRegionalEvidence(expanded, region, claim)) return expanded;
    }
  }
  return null;
}

function incomplete(region: RunRegion): RegionalPricingAssessment {
  return {
    status: "incomplete",
    reason: `Regional pricing analysis is incomplete. Pricing for ${countryName(region)} in ${region.currency} has not been verified from captured brand-page evidence. A supported general price does not establish the requested regional price.`,
    evidence: [],
  };
}

const notApplicable = (): RegionalPricingAssessment => ({
  status: "not-applicable",
  reason: "No regional pricing verification is required for this claim.",
  evidence: [],
});

function hasSupportingQuote(
  item: { url: string; quote: string },
  supportingEvidence: Claim["evidence"],
) {
  return supportingEvidence.some(
    (support) =>
      support.verified &&
      support.verdict === "Supports" &&
      normalizePageUrl(support.url) === normalizePageUrl(item.url) &&
      support.quote.trim() &&
      (item.quote.includes(support.quote.trim()) ||
        support.quote.includes(item.quote.trim())),
  );
}

function verifiedRegionalReason(region: RunRegion) {
  return `Captured supporting evidence verifies this offer for ${countryName(region)} in ${region.currency}.`;
}

export function refreshRegionalPricingNotice(
  message: string | null | undefined,
  reason: string | null,
): string | null {
  // Only replace our generated paragraphs; preserve provider errors, factual
  // coverage warnings and other historical diagnostics in the saved analysis.
  const retained = (message ?? "")
    .replace(
      /Regional pricing analysis is incomplete\. Pricing for .+? in [A-Z]{3} has not been verified from captured brand-page evidence\. A supported general price does not establish the requested regional price\./g,
      "",
    )
    .replace(
      /\b(?:All )?\d+ pricing claims? (?:has|have) verified regional evidence for .+? in [A-Z]{3}\./g,
      "",
    )
    .replace(
      /\b\d+ pricing claims? still (?:needs?|need) regional verification\./g,
      "",
    )
    .replace(
      /Regional pricing is still incomplete for: (?:ChatGPT|Claude|Gemini|Perplexity)(?:, (?:ChatGPT|Claude|Gemini|Perplexity))*\./g,
      "",
    )
    .replace(/ {2,}/g, " ")
    .trim();
  return [retained, reason?.trim()].filter(Boolean).join(" ") || null;
}

export function getClaimRegionalPricing(
  claim: Claim,
  region?: RunRegion | null,
): RegionalPricingAssessment {
  if (!region) return notApplicable();
  const saved = claim.regionalPricing;
  if (!isPricingClaim(claim.text)) return notApplicable();
  if (
    saved?.status === "verified" &&
    typeof saved.reason === "string" &&
    saved.reason.trim() &&
    Array.isArray(saved.evidence) &&
    saved.evidence.some(
      (item) =>
        item.verified &&
        item.verdict === "Supports" &&
        typeof item.quote === "string" &&
        hasRegionalEvidence(item.quote, region, claim.text),
    )
  )
    return saved;
  if (
    saved?.status === "incomplete" &&
    typeof saved.reason === "string" &&
    saved.reason.trim() &&
    Array.isArray(saved.evidence)
  ) {
    const supported = saved.evidence.filter(
      (item) =>
        item.verified &&
        item.verdict === "Supports" &&
        hasRegionalEvidence(item.quote, region, claim.text) &&
        hasSupportingQuote(item, claim.evidence),
    );
    if (supported.length)
      return {
        status: "verified",
        reason: verifiedRegionalReason(region),
        evidence: supported,
      };
    return saved;
  }
  return incomplete(region);
}

export function getRegionalPricingSummary(
  claims: Claim[],
  region?: RunRegion | null,
  pricingRequested = false,
  providers?: ProviderId[],
): {
  status: RegionalPricingAssessment["status"];
  verifiedCount: number;
  incompleteCount: number;
  reason: string;
} {
  const assessments = claims.map((claim) =>
    getClaimRegionalPricing(claim, region),
  );
  const verifiedCount = assessments.filter(
    (item) => item.status === "verified",
  ).length;
  const incompleteCount = assessments.filter(
    (item) => item.status === "incomplete",
  ).length;
  const missingRequestedPrices = Boolean(
    region && pricingRequested && !verifiedCount && !incompleteCount,
  );
  const missingProviders =
    region && pricingRequested
      ? (providers ?? []).filter((provider) => {
          const sourceClaims = claims
            .filter((claim) =>
              claim.mentions.some((mention) => mention.provider === provider),
            )
            .map((claim) => {
              const source = claim.providerAssessments?.find(
                (assessment) => assessment.provider === provider,
              );
              return {
                ...claim,
                evidence: source ? source.evidence : claim.evidence,
                regionalPricing: source
                  ? source.regionalPricing
                  : claim.regionalPricing,
              };
            });
          return (
            getRegionalPricingSummary(sourceClaims, region, true).status ===
            "incomplete"
          );
        })
      : [];
  const status: RegionalPricingAssessment["status"] =
    incompleteCount || missingRequestedPrices || missingProviders.length
      ? "incomplete"
      : verifiedCount
        ? "verified"
        : "not-applicable";
  return {
    status,
    verifiedCount,
    incompleteCount,
    reason:
      status === "incomplete"
        ? [
            verifiedCount
              ? `${verifiedCount} pricing ${verifiedCount === 1 ? "claim has" : "claims have"} verified regional evidence for ${countryName(region!)} in ${region!.currency}.`
              : missingProviders.length
                ? incomplete(region!).reason
                : "",
            missingProviders.length
              ? `Regional pricing is still incomplete for: ${missingProviders.map((provider) => PROVIDER_LABELS[provider]).join(", ")}.`
              : incompleteCount && verifiedCount
                ? `${incompleteCount} pricing ${incompleteCount === 1 ? "claim still needs" : "claims still need"} regional verification.`
                : incomplete(region!).reason,
          ]
            .filter(Boolean)
            .join(" ")
        : status === "verified"
          ? `All ${verifiedCount} pricing claims have verified regional evidence for ${countryName(region!)} in ${region!.currency}.`
          : "No regional pricing verification is required.",
  };
}

export function verifyRegionalPricing(
  proposed: RegionalPricingProposal | undefined,
  claim: Pick<Claim, "text">,
  region: RunRegion | null | undefined,
  snapshots: PageSnapshot[],
  brandUrl: string,
  supportingEvidence: Claim["evidence"] = [],
): RegionalPricingAssessment {
  if (!region) return notApplicable();
  if (!isPricingClaim(claim.text)) return notApplicable();
  const evidence: RegionalPricingAssessment["evidence"] = [];
  const supporting = supportingEvidence.filter(
    (item) => item.verified && item.verdict === "Supports",
  );
  for (const item of [...(proposed?.evidence ?? []), ...supporting]) {
    if (!isBrandUrl(item.url, brandUrl)) continue;
    const url = normalizePageUrl(item.url);
    const snapshot = snapshots.find(
      (page) =>
        page.status === "succeeded" &&
        isBrandUrl(page.url, brandUrl) &&
        normalizePageUrl(page.url) === url,
    );
    const originalQuote = item.quote.trim();
    if (!originalQuote || !snapshot?.text.includes(originalQuote)) continue;
    const quote = hasRegionalEvidence(originalQuote, region, claim.text)
      ? originalQuote
      : (contextualPriceQuote(snapshot, originalQuote, region, claim.text) ??
        originalQuote);
    if (
      evidence.some(
        (existing) => existing.url === url && existing.quote === quote,
      )
    )
      continue;
    evidence.push({ url, quote, verdict: "Supports", verified: true });
  }
  const applicable = evidence.filter((item) =>
    hasRegionalEvidence(item.quote, region, claim.text),
  );
  const supported = applicable.filter((item) =>
    hasSupportingQuote(item, supporting),
  );
  if (supported.length)
    return {
      status: "verified",
      reason: verifiedRegionalReason(region),
      evidence: supported,
    };
  if (
    proposed?.status === "verified" &&
    proposed.reason.trim() &&
    applicable.length
  )
    return {
      status: "verified",
      reason: proposed.reason.trim(),
      evidence: applicable,
    };
  return { ...incomplete(region), evidence };
}
