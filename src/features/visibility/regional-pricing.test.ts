import assert from "node:assert/strict";
import test from "node:test";
import {
  getClaimRegionalPricing,
  getRegionalPricingSummary,
  isPricingText,
  isOtherMarketEvidence,
  refreshRegionalPricingNotice,
  verifyRegionalPricing,
  type RegionalPricingProposal,
} from "./regional-pricing";
import type { Claim, PageSnapshot, RunRegion } from "./types";

const region: RunRegion = {
  countryCode: "NL",
  language: "en-GB",
  currency: "EUR",
  timeZone: "Europe/Amsterdam",
};
const brandUrl = "https://example.com/";
const price = "Acme Pro costs EUR 20 per month.";
const localPrice =
  "In the Netherlands, Acme Pro costs EUR 20 per month, including VAT.";

function claim(text = price): Claim {
  return {
    id: "claim-1",
    text,
    mentions: [],
    evidence: [],
    verdict: "Supports",
    outcome: "Confirmed",
    override: null,
    needsUpdateUrls: [],
  };
}

function page(text: string, url = brandUrl): PageSnapshot {
  return {
    url,
    text,
    fetchedAt: "2026-12-03T00:00:00Z",
    status: "succeeded",
    error: null,
    title: "Pricing",
    description: "",
    headings: [],
    structuredData: [],
    canonicalUrl: null,
    openGraph: {},
    descriptions: [],
    internalLinks: [],
    robots: [],
  };
}

function proposal(quote = localPrice): RegionalPricingProposal {
  return {
    status: "verified",
    reason:
      "The quoted offer names the Netherlands and EUR with the same price.",
    evidence: [{ url: brandUrl, quote }],
  };
}

function verify(text: string, quote = localPrice, targetRegion = region) {
  return verifyRegionalPricing(
    proposal(quote),
    claim(text),
    targetRegion,
    [page(quote)],
    brandUrl,
  );
}

test("pricing detection recognizes prices, currencies and free subscriptions without reading code or URL paths", () => {
  for (const text of [
    "Which coding assistant is best price-wise?",
    "Anthropic prices are in USD.",
    "Pro has a free subscription.",
    "Pro has no free subscription.",
    "The basic plan is free.",
    "Acme Pro is €20 per month.",
    "Acme Pro is EUR 20 per month.",
    "Acme Pro is $20 per month.",
    "Amounts are in euros.",
    "Acme is free to use.",
  ])
    assert.equal(isPricingText(text), true, text);
  for (const text of [
    "Acme supports CAD drawings.",
    "TRY again using ALL files on AMD hardware.",
    "Acme makes costumes and priceless memories.",
    "Acme can free memory after parsing.",
    "See https://example.com/pricing/USD-20 for details.",
    "See example.com/pricing for details.",
    "Run `const price = '$20';` in the console.",
    "```js\nconst cost = 'EUR 20';\n```",
    "The command expands $HOME.",
  ])
    assert.equal(isPricingText(text), false, text);
});

test("legacy pricing claims stay factually supported but regional pricing defaults to incomplete", () => {
  const saved = claim("Anthropic prices are in USD.");
  const assessment = getClaimRegionalPricing(saved, region);
  assert.equal(assessment.status, "incomplete");
  assert.match(assessment.reason, /regional pricing.*incomplete/i);
  assert.match(assessment.reason, /Netherlands.*EUR/);
  assert.equal(saved.outcome, "Confirmed");
  assert.equal(saved.verdict, "Supports");
  assert.equal(saved.regionalPricing, undefined);
  assert.equal(getClaimRegionalPricing(saved).status, "not-applicable");
  assert.equal(
    getClaimRegionalPricing(claim("Acme accepts PDF uploads."), region).status,
    "not-applicable",
  );
});

test("a model cannot waive a pricing claim with not-applicable", () => {
  const saved = claim();
  saved.regionalPricing = {
    status: "not-applicable",
    reason: "Only the public page was reviewed.",
    evidence: [],
  };
  assert.equal(getClaimRegionalPricing(saved, region).status, "incomplete");
  assert.equal(
    verifyRegionalPricing(
      { ...proposal(), status: "not-applicable" },
      saved,
      region,
      [page(localPrice)],
      brandUrl,
    ).status,
    "incomplete",
  );
});

test("regional verification ignores mistaken model pricing flags for availability and disclosure facts", () => {
  for (const text of [
    "Google stopped serving the individual and free tier of Gemini Code Assist on 18 June 2026.",
    "Gemini Code Assist is no longer sold to new customers.",
    "The free tier was discontinued in June 2026.",
    "The listing does not state whether the displayed price includes VAT.",
    "The website doesn't specify whether the price includes taxes.",
    "Acme accepts PDF uploads.",
  ]) {
    const saved = {
      ...claim(text),
      regionalPricing: {
        status: "incomplete" as const,
        reason: "The model incorrectly marked this as pricing.",
        evidence: [],
      },
    };
    assert.equal(
      getClaimRegionalPricing(saved, region).status,
      "not-applicable",
      text,
    );
    assert.equal(
      verifyRegionalPricing(saved.regionalPricing, saved, region, [], brandUrl)
        .status,
      "not-applicable",
      text,
    );
    assert.equal(
      saved.regionalPricing.status,
      "incomplete",
      "Saved history is not mutated.",
    );
    assert.equal(
      saved.verdict,
      "Supports",
      "The factual verdict is preserved.",
    );
  }
});

test("actual amounts, currencies, tax assertions and free offers remain regional pricing claims", () => {
  for (const text of [
    "Antigravity also has a free starting option with basic limits.",
    "Acme has a free subscription.",
    "Acme has no free subscription.",
    "The plan is free.",
    "The plan is paid.",
    "Anthropic prices are in USD.",
    "The free tier was discontinued; Acme Pro costs EUR 20 per month.",
    "The free tier was discontinued, but Acme has another free option.",
    "Acme Pro is €21.99/month; the listing does not state whether the price includes VAT.",
    "The displayed price includes VAT.",
    "The plan excludes VAT.",
  ]) {
    const saved = claim(text);
    assert.equal(
      getClaimRegionalPricing(saved, region).status,
      "incomplete",
      text,
    );
    assert.equal(
      verifyRegionalPricing(undefined, saved, region, [], brandUrl).status,
      "incomplete",
      text,
    );
  }
});

test("refreshing regional notices preserves other diagnostics and removes only generated pricing messages", () => {
  const old = getClaimRegionalPricing(claim(), region).reason;
  const factual =
    "3 unverified candidate claims were excluded. Factual claim analysis is incomplete for one response.";
  const current =
    "1 pricing claim has verified regional evidence for Netherlands in EUR. 1 pricing claim still needs regional verification.";
  assert.equal(
    refreshRegionalPricingNotice(`${factual} ${old}`, current),
    `${factual} ${current}`,
  );
  assert.equal(
    refreshRegionalPricingNotice(`${factual} ${current}`, null),
    factual,
  );
  const mixed =
    "1 pricing claim has verified regional evidence for Netherlands in EUR. Regional pricing is still incomplete for: Claude, ChatGPT.";
  assert.equal(
    refreshRegionalPricingNotice(`${factual} ${mixed}`, current),
    `${factual} ${current}`,
  );
  assert.equal(refreshRegionalPricingNotice(old, null), null);
  assert.equal(refreshRegionalPricingNotice(undefined, current), current);
  assert.equal(refreshRegionalPricingNotice(null, null), null);
  const unrelated =
    "The provider said regional pricing is incomplete. Website evidence review failed (HTTP 400).";
  assert.equal(refreshRegionalPricingNotice(unrelated, null), unrelated);
});

test("regional verification requires the exact same-origin quotation for the target market and currency", () => {
  const assessment = verify(price);
  assert.equal(assessment.status, "verified");
  assert.deepEqual(assessment.evidence, [
    {
      url: brandUrl,
      quote: localPrice,
      verdict: "Supports",
      verified: true,
    },
  ]);
  const saved = { ...claim(), regionalPricing: assessment };
  assert.equal(getClaimRegionalPricing(saved, region).status, "verified");
  for (const quote of [
    "Acme Pro costs EUR 20 per month.",
    "In the Netherlands, Acme Pro costs USD 20 per month.",
    "In the Netherlands, local Acme Pro pricing in EUR is unverified.",
    "Acme Pro costs EUR 20 per month outside the Netherlands.",
  ])
    assert.equal(verify(price, quote).status, "incomplete", quote);
});

test("foreign prices and different amounts cannot establish the requested regional price", () => {
  assert.equal(verify("Acme Pro costs USD 20 per month.").status, "incomplete");
  assert.equal(
    verify(price, localPrice.replace("20", "99")).status,
    "incomplete",
  );
  assert.equal(
    verify(price, localPrice.replace("20", "20.00")).status,
    "verified",
  );
  assert.equal(
    verify(price, localPrice.replace("EUR 20", "€20,00")).status,
    "verified",
  );
});

test("regional verification preserves the asserted price period and mixed annual billing", () => {
  for (const [claimPeriod, quotePeriod] of [
    ["per month", "per year"],
    ["monthly", "annually"],
    ["per week", "per day"],
    ["daily", "weekly"],
    ["annually", "monthly"],
  ]) {
    assert.equal(
      verify(
        `Acme Pro costs EUR 20 ${claimPeriod}.`,
        `In the Netherlands, Acme Pro costs EUR 20 ${quotePeriod}.`,
      ).status,
      "incomplete",
      `${claimPeriod} must not use ${quotePeriod}`,
    );
  }
  assert.equal(verify(price).status, "verified");
  assert.equal(
    verify(
      "Acme Pro costs EUR 20 per month, billed annually.",
      "In the Netherlands, Acme Pro costs EUR 20 per month, billed annually.",
    ).status,
    "verified",
  );
});

test("unconfirmed or hypothetical local amounts cannot establish regional prices", () => {
  for (const quote of [
    "The Netherlands price is not confirmed, but Acme Pro might cost EUR 20 per month.",
    "The Netherlands price is not verified, but Acme Pro costs EUR 20 per month.",
    "We cannot confirm whether Acme Pro costs EUR 20 per month in the Netherlands.",
    "In the Netherlands, Acme Pro might cost EUR 20 per month.",
    "In the Netherlands, Acme Pro may cost EUR 20 per month.",
    "A hypothetical Netherlands price for Acme Pro is EUR 20 per month.",
  ])
    assert.equal(verify(price, quote).status, "incomplete", quote);
});

test("a bare dollar sign cannot prove USD even in a US quotation", () => {
  const us: RunRegion = { ...region, countryCode: "US", currency: "USD" };
  const usdClaim = "Acme Pro costs USD 20 per month.";
  assert.equal(
    verify(usdClaim, "In the United States, Acme Pro costs $20 per month.", us)
      .status,
    "incomplete",
  );
  assert.equal(
    verify(
      usdClaim,
      "In the United States, Acme Pro costs USD 20 per month.",
      us,
    ).status,
    "verified",
  );
});

test("country names in the requested language and explicit global scope are eligible", () => {
  const dutch = { ...region, language: "nl-NL" };
  assert.equal(
    verify(price, "In Nederland: Acme Pro kost EUR 20 per maand.", dutch)
      .status,
    "verified",
  );
  assert.equal(
    verify(price, "Acme Pro costs EUR 20 per month worldwide.").status,
    "verified",
  );
  assert.equal(
    verify(
      price,
      "Acme Pro costs EUR 20 per month worldwide except in the Netherlands.",
    ).status,
    "incomplete",
  );
});

test("country and currency cannot be borrowed from separate quotes or a page footer", () => {
  const euroPrice = "Acme Pro costs EUR 20 per month.";
  const footer = "Available in the Netherlands.";
  const assessment = verifyRegionalPricing(
    {
      ...proposal(),
      evidence: [
        { url: brandUrl, quote: euroPrice },
        { url: brandUrl, quote: footer },
      ],
    },
    claim(),
    region,
    [page(`${euroPrice}\n${footer}`)],
    brandUrl,
  );
  assert.equal(assessment.status, "incomplete");
  assert.equal(assessment.evidence.length, 2);
  assert.equal(
    verify(
      price,
      "In the Netherlands, Acme Max costs EUR 99. Acme Pro costs EUR 20 per month in France.",
    ).status,
    "incomplete",
  );
});

test("a captured local pricing section can establish country context above a price card", () => {
  const url = "https://example.com/nl/subscriptions/?hl=nl";
  const quote = "€ 21,99 EUR/maand";
  const text = `Kies een abonnement. Nederland. Kosteloos € 0 EUR/maand. Google AI Pro. Krijg uitgebreidere toegang tot nieuwe functies. ${quote}`;
  const snapshot = {
    ...page(text, url),
    capture: {
      method: "server-html" as const,
      requestedLanguage: "en-GB",
      contentLanguage: null,
      htmlLanguage: "nl-NL",
      finalUrl: url,
    },
  };
  for (const savedClaim of [
    claim("Google AI Pro is €21.99/month."),
    claim("The Google AI Pro listing shows an official Netherlands EUR price."),
  ]) {
    const assessment = verifyRegionalPricing(
      { ...proposal(), evidence: [{ url, quote }] },
      savedClaim,
      region,
      [snapshot],
      brandUrl,
    );
    assert.equal(assessment.status, "verified");
    assert.equal(assessment.evidence.length, 1);
    assert.match(assessment.evidence[0].quote, /^Nederland\./);
    assert.ok(assessment.evidence[0].quote.endsWith(quote));
    assert.ok(text.includes(assessment.evidence[0].quote));
    assert.equal(
      getClaimRegionalPricing(
        { ...savedClaim, regionalPricing: assessment },
        region,
      ).status,
      "verified",
    );
  }
  const flat = { ...snapshot, text: text.replaceAll(". ", " ") };
  assert.equal(
    verifyRegionalPricing(
      { ...proposal(), evidence: [{ url, quote }] },
      claim("Google AI Pro is €21.99/month."),
      region,
      [flat],
      brandUrl,
    ).status,
    "verified",
  );
});

test("local section context preserves amount and billing checks without treating requested locale as proof", () => {
  const quote = "€ 21,99 EUR/maand";
  const text = `Nederland. Google AI Pro. Expanded model access. ${quote}`;
  const snapshot = {
    ...page(text),
    capture: {
      method: "server-html" as const,
      requestedLanguage: "nl-NL",
      contentLanguage: null,
      htmlLanguage: "nl-NL",
      finalUrl: brandUrl,
    },
  };
  const proposed = { ...proposal(), evidence: [{ url: brandUrl, quote }] };
  const savedClaim = claim("Google AI Pro is €21.99/month.");
  assert.equal(
    verifyRegionalPricing(proposed, savedClaim, region, [snapshot], brandUrl)
      .status,
    "verified",
  );
  for (const incompatible of [
    "Google AI Pro is €21.99/year.",
    "Google AI Pro is €22.99/month.",
    "Google AI Pro is USD 21.99/month.",
  ])
    assert.equal(
      verifyRegionalPricing(
        proposed,
        claim(incompatible),
        region,
        [snapshot],
        brandUrl,
      ).status,
      "incomplete",
    );
  for (const altered of [
    { ...snapshot, capture: { ...snapshot.capture, htmlLanguage: "en" } },
    { ...snapshot, capture: { ...snapshot.capture, htmlLanguage: "nl-BE" } },
    {
      ...snapshot,
      capture: { ...snapshot.capture, finalUrl: "https://other.example/nl/" },
    },
    { ...snapshot, text: text.replace("Nederland", "Except in Nederland") },
    {
      ...snapshot,
      text: text.replace(
        "Expanded model access",
        "This offer is available in France",
      ),
    },
    {
      ...snapshot,
      text: text.replace(
        "Nederland.",
        "Available in France, Belgium and the Netherlands.",
      ),
    },
    { ...snapshot, text: `${quote}. Nederland.` },
  ])
    assert.equal(
      verifyRegionalPricing(proposed, savedClaim, region, [altered], brandUrl)
        .status,
      "incomplete",
      JSON.stringify(altered),
    );
});

test("ID-selected price excerpts retain bounded market context beyond the excerpt boundary", () => {
  const url = "https://example.com/nl/subscriptions/";
  const quote =
    "Acme Pro costs EUR 20 per month. Advanced coding tools are included. ".padEnd(
      1400,
      "x",
    );
  const context = "Nederland. ".padEnd(1600, "x") + ". ";
  const text = context + quote;
  const proposed = { ...proposal(), evidence: [{ url, quote }] };
  const assessment = verifyRegionalPricing(
    proposed,
    claim(),
    region,
    [page(text, url)],
    brandUrl,
  );
  assert.equal(assessment.status, "verified");
  assert.equal(assessment.evidence[0].quote, text);
  assert.ok(assessment.evidence[0].quote.length > 2500);
  assert.ok(assessment.evidence[0].quote.length <= 4000);
  assert.equal(
    getClaimRegionalPricing({ ...claim(), regionalPricing: assessment }, region)
      .status,
    "verified",
  );
  const excessive = "Nederland. ".padEnd(3000, "x") + ". " + quote;
  assert.equal(
    verifyRegionalPricing(
      proposed,
      claim(),
      region,
      [page(excessive, url)],
      brandUrl,
    ).status,
    "incomplete",
  );
});

test("an introductory sentence before a country heading does not hide a local monthly price", () => {
  const url = "https://example.com/nl/subscriptions/";
  const quote =
    "Choose the plan for your needs. Personal Business Nederland. Acme Plus includes coding tools. € 4,99 EUR/maand. Extra model access is included.";
  const saved = claim("Acme Plus costs €4.99/month (NL)");
  const assessment = verifyRegionalPricing(
    { ...proposal(), evidence: [{ url, quote }] },
    saved,
    region,
    [page(quote, url)],
    brandUrl,
  );
  assert.equal(assessment.status, "verified");
  assert.equal(
    getClaimRegionalPricing({ ...saved, regionalPricing: assessment }, region)
      .status,
    "verified",
  );
});

test("verified factual support can resolve a model's incomplete regional status without transferring unrelated evidence", () => {
  const url = "https://example.com/nl/subscriptions/";
  const quote =
    "Choose your plan. Nederland. Acme Pro. € 21,99 EUR/maand. Coding agents are included.";
  const saved = claim("Acme Pro costs €21.99/month (NL)");
  const proposed = {
    status: "incomplete" as const,
    reason: "The model was uncertain about region.",
    evidence: [{ url, quote }],
  };
  const supporting = [
    { url, quote, verdict: "Supports" as const, verified: true },
  ];
  const assessment = verifyRegionalPricing(
    proposed,
    saved,
    region,
    [page(quote, url)],
    brandUrl,
    supporting,
  );
  assert.equal(assessment.status, "verified");
  assert.match(assessment.reason, /supporting evidence verifies/);
  const stored = {
    ...saved,
    evidence: supporting,
    regionalPricing: { ...proposed, evidence: supporting },
  };
  assert.equal(getClaimRegionalPricing(stored, region).status, "verified");
  assert.equal(
    stored.regionalPricing.status,
    "incomplete",
    "Historical data remains immutable.",
  );
  for (const otherEvidence of [
    [],
    [{ ...supporting[0], verdict: "Contradicts" as const }],
    [{ ...supporting[0], verified: false }],
    [{ ...supporting[0], url: "https://example.com/another-plan/" }],
    [{ ...supporting[0], quote: "Acme Basic costs EUR 9 per month." }],
  ]) {
    assert.equal(
      verifyRegionalPricing(
        proposed,
        saved,
        region,
        [page(quote, url)],
        brandUrl,
        otherEvidence,
      ).status,
      "incomplete",
    );
    assert.equal(
      getClaimRegionalPricing({ ...stored, evidence: otherEvidence }, region)
        .status,
      "incomplete",
    );
  }
  assert.equal(
    verifyRegionalPricing(
      proposed,
      claim("Acme Pro costs €22.99/month (NL)"),
      region,
      [page(quote, url)],
      brandUrl,
      supporting,
    ).status,
    "incomplete",
  );
});

test("an independently supported Dutch price remains regionally verified when its source row contains an opinion and a separate VAT caveat", () => {
  const row =
    "| Northstar | Plus | €4,99 per maand | Goedkoopste betaalde keuze. |";
  const source = `De website vermeldt niet of de getoonde prijzen inclusief btw zijn.\n${row}`;
  const quote =
    "Kies een abonnement. Nederland. Northstar Plus biedt extra functies. € 4,99 EUR/maand.";
  const atomic: Claim = {
    ...claim("Northstar Plus kost €4,99 per maand."),
    mentions: [
      {
        provider: "claude",
        responseId: "dutch-answer",
        prompt: "Welke abonnementen zijn beschikbaar?",
        quote: source,
        citedUrl: brandUrl,
      },
    ],
    evidence: [{ url: brandUrl, quote, verdict: "Supports", verified: true }],
  };
  const proposed: RegionalPricingProposal = {
    status: "incomplete",
    reason: "The source separately says that VAT inclusion is unspecified.",
    evidence: [{ url: brandUrl, quote }],
  };
  const assessment = verifyRegionalPricing(
    proposed,
    atomic,
    region,
    [page(quote)],
    brandUrl,
    atomic.evidence,
  );
  assert.equal(assessment.status, "verified");
  assert.equal(
    getClaimRegionalPricing({ ...atomic, regionalPricing: assessment }, region)
      .status,
    "verified",
  );
  assert.equal(
    atomic.mentions[0].quote,
    source,
    "The full provider context is retained.",
  );
  assert.equal(atomic.text, "Northstar Plus kost €4,99 per maand.");
  assert.equal(atomic.outcome, "Confirmed");

  const mixed: Claim = {
    ...atomic,
    text: row,
    verdict: "Mixed",
    outcome: "Conflicting",
    evidence: atomic.evidence.map((item) => ({ ...item, verdict: "Mixed" })),
  };
  const unresolved = verifyRegionalPricing(
    proposed,
    mixed,
    region,
    [page(quote)],
    brandUrl,
    mixed.evidence,
  );
  assert.equal(
    unresolved.status,
    "incomplete",
    "An amount match alone cannot approve a compound claim's pricing component.",
  );
  assert.equal(
    getClaimRegionalPricing({ ...mixed, regionalPricing: unresolved }, region)
      .status,
    "incomplete",
  );
  assert.equal(
    mixed.verdict,
    "Mixed",
    "Regional checks do not rewrite factual verdicts.",
  );
});

test("an unresolved asserted tax qualifier cannot be dropped to verify a compound price", () => {
  const quote = "Nederland. Northstar Plus kost € 4,99 EUR/maand.";
  const qualified: Claim = {
    ...claim("Northstar Plus kost €4,99 per maand, inclusief btw."),
    verdict: "Nothing relevant",
    outcome: "Inconclusive",
    evidence: [
      {
        url: brandUrl,
        quote,
        verdict: "Nothing relevant",
        verified: true,
        reason:
          "The captured amount matches, but the asserted VAT inclusion is not established.",
      },
    ],
  };
  const assessment = verifyRegionalPricing(
    {
      status: "incomplete",
      reason: "The full assertion includes an unresolved tax qualifier.",
      evidence: [{ url: brandUrl, quote }],
    },
    qualified,
    region,
    [page(quote)],
    brandUrl,
    qualified.evidence,
  );
  assert.equal(assessment.status, "incomplete");
  assert.equal(
    getClaimRegionalPricing(
      { ...qualified, regionalPricing: assessment },
      region,
    ).status,
    "incomplete",
  );
  assert.equal(qualified.outcome, "Inconclusive");
  assert.match(qualified.text, /inclusief btw/);
});

test("different market evidence requires captured country context and preserves target or global passages", () => {
  const url = "https://example.com/is/subscriptions/";
  const quote = "Acme Pro costs €18.87 per month.";
  const captured = {
    ...page(`Choose a plan. Personal Business Iceland. ${quote}`, url),
    capture: {
      method: "server-html" as const,
      requestedLanguage: "en-GB",
      htmlLanguage: "en-IS",
      contentLanguage: null,
      finalUrl: url,
    },
  };
  assert.equal(isOtherMarketEvidence(quote, captured, region), true);
  assert.equal(
    isOtherMarketEvidence(
      quote,
      captured,
      region,
      "Acme Pro costs €21.99 per month in the Netherlands.",
    ),
    true,
  );
  assert.equal(
    isOtherMarketEvidence(
      quote,
      captured,
      region,
      "Acme Pro costs €21.99 per month.",
    ),
    true,
  );
  assert.equal(
    isOtherMarketEvidence(
      quote,
      captured,
      region,
      "Acme Pro costs €18.87 per month in Iceland.",
    ),
    false,
    "The requested region cannot rewrite an explicitly foreign-market fact.",
  );
  assert.equal(
    isOtherMarketEvidence(
      quote,
      captured,
      region,
      "Acme Pro has different prices in Iceland and the Netherlands.",
    ),
    false,
    "Cross-market comparisons remain factual review decisions.",
  );
  for (const targetQuote of [
    "In the Netherlands, Acme Pro costs €21.99 per month.",
    "Acme Pro costs EUR 21.99 per month (NL).",
    "Acme Pro costs EUR 21.99 per month worldwide.",
  ])
    assert.equal(
      isOtherMarketEvidence(
        targetQuote,
        { ...captured, text: `Iceland. ${targetQuote}` },
        region,
      ),
      false,
    );
  assert.equal(
    isOtherMarketEvidence(quote, { ...captured, text: quote }, region),
    false,
    "Locale alone is not market proof.",
  );
  assert.equal(
    isOtherMarketEvidence(
      quote,
      {
        ...captured,
        url: brandUrl,
        capture: {
          ...captured.capture,
          finalUrl: brandUrl,
          htmlLanguage: "is",
        },
      },
      region,
    ),
    false,
    "A language-only locale does not select a country.",
  );
  assert.equal(
    isOtherMarketEvidence(
      quote,
      {
        ...captured,
        text: `Available in France, Belgium and Iceland. ${quote}`,
      },
      region,
    ),
    false,
    "A multi-country availability list is not a market selector.",
  );
  assert.equal(
    isOtherMarketEvidence(
      quote,
      {
        ...captured,
        capture: { ...captured.capture, htmlLanguage: "nl-NL" },
      },
      region,
    ),
    false,
    "Conflicting returned locale and URL remain uncertain.",
  );
});

test("failed pages, external pages and invented quotes cannot support regional verification", () => {
  for (const snapshots of [
    [page("Acme has a general pricing page.")],
    [{ ...page(localPrice), status: "failed" as const }],
    [page(localPrice, "https://other.example/")],
    [],
  ]) {
    const assessment = verifyRegionalPricing(
      proposal(),
      claim(),
      region,
      snapshots,
      brandUrl,
    );
    assert.equal(assessment.status, "incomplete");
    assert.deepEqual(assessment.evidence, []);
  }
  const external = "https://other.example/";
  const assessment = verifyRegionalPricing(
    { ...proposal(), evidence: [{ url: external, quote: localPrice }] },
    claim(),
    region,
    [page(localPrice, external)],
    brandUrl,
  );
  assert.equal(assessment.status, "incomplete");
  assert.deepEqual(assessment.evidence, []);
});

test("saved verified status cannot bypass missing evidence, incompatible context or an unverified quote", () => {
  const assessment = verify(price);
  for (const regionalPricing of [
    { ...assessment, evidence: [] },
    { ...assessment, reason: " " },
    {
      ...assessment,
      evidence: assessment.evidence.map((item) => ({
        ...item,
        verified: false,
      })),
    },
    {
      ...assessment,
      evidence: assessment.evidence.map((item) => ({
        ...item,
        quote: "Acme Pro costs USD 20 per month.",
      })),
    },
  ]) {
    assert.equal(
      getClaimRegionalPricing({ ...claim(), regionalPricing }, region).status,
      "incomplete",
    );
  }
});

test("overall regional pricing is incomplete if any pricing claim is unresolved", () => {
  const verified = { ...claim(), regionalPricing: verify(price) };
  const irrelevant = claim("Acme accepts PDF uploads.");
  assert.deepEqual(
    {
      ...getRegionalPricingSummary([verified, irrelevant], region),
      reason: "",
    },
    { status: "verified", verifiedCount: 1, incompleteCount: 0, reason: "" },
  );
  const partial = getRegionalPricingSummary(
    [verified, claim("Acme Max costs USD 100.")],
    region,
  );
  assert.equal(partial.status, "incomplete");
  assert.equal(partial.verifiedCount, 1);
  assert.equal(partial.incompleteCount, 1);
  assert.equal(
    getRegionalPricingSummary([irrelevant], region).status,
    "not-applicable",
  );
  assert.equal(
    getRegionalPricingSummary([], region, true).status,
    "incomplete",
  );
  assert.equal(
    getRegionalPricingSummary([irrelevant], region, true).status,
    "incomplete",
  );
  assert.equal(
    getRegionalPricingSummary([], null, true).status,
    "not-applicable",
  );
});

test("one provider's verified prices cannot hide another provider's missing prices", () => {
  const verified: Claim = {
    ...claim(),
    regionalPricing: verify(price),
    mentions: [
      {
        provider: "claude",
        responseId: "claude-response",
        prompt: "What does Acme cost?",
        quote: price,
        citedUrl: null,
      },
    ],
  };
  const complete = getRegionalPricingSummary([verified], region, true, [
    "claude",
  ]);
  assert.equal(complete.status, "verified");
  const missing = getRegionalPricingSummary([verified], region, true, [
    "claude",
    "gemini",
  ]);
  assert.equal(missing.status, "incomplete");
  assert.equal(missing.verifiedCount, 1);
  assert.match(
    missing.reason,
    /1 pricing claim has verified regional evidence for Netherlands in EUR/,
  );
  assert.match(
    missing.reason,
    /Regional pricing is still incomplete for: Gemini\./,
  );
  const shared: Claim = {
    ...verified,
    mentions: [
      ...verified.mentions,
      {
        ...verified.mentions[0],
        provider: "gemini",
        responseId: "gemini-response",
      },
    ],
    providerAssessments: [
      {
        provider: "claude",
        verdict: "Supports",
        outcome: "Confirmed",
        evidence: [],
        regionalPricing: verify(price),
      },
      {
        provider: "gemini",
        verdict: "Supports",
        outcome: "Confirmed",
        evidence: [],
      },
    ],
  };
  assert.equal(
    getRegionalPricingSummary([shared], region, true, ["claude", "gemini"])
      .status,
    "incomplete",
  );
});

test("regional offers may explicitly exclude VAT without being mistaken for an excluded country", () => {
  assert.equal(
    verify(price, localPrice.replace("including VAT", "excluding VAT")).status,
    "verified",
  );
  assert.equal(
    verify(price, "Acme Pro costs EUR 20 per month worldwide, excluding taxes.")
      .status,
    "verified",
  );
});
