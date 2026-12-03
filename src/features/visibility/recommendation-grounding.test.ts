import assert from "node:assert/strict";
import test from "node:test";
import { groundRecommendations } from "./recommendation-grounding";
import type { RecommendationProposal } from "./recommendation-grounding";
import type { Claim, PageSnapshot, RunInput } from "./types";

const pricingUrl = "https://brand.example/pricing";
const termsUrl = "https://brand.example/billing";
const input: RunInput = {
  brandName: "Acme",
  brandUrl: "https://brand.example/",
  prompts: ["What does Acme cost?"],
  providers: ["chatgpt"],
  region: {
    countryCode: "NL",
    language: "en-GB",
    currency: "EUR",
    timeZone: "Europe/Amsterdam",
  },
};
function page(url: string, text: string): PageSnapshot {
  return {
    url,
    text,
    status: "succeeded",
    fetchedAt: "2026-12-03T20:00:00Z",
    error: null,
    title: "Acme plans",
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
const pricing = page(pricingUrl, "Acme Pro costs USD 20 per month.");
const billing = page(termsUrl, "Acme Pro costs USD 25 per month.");
const confirmed: Claim = {
  id: "confirmed-price",
  text: "Acme Pro costs USD 20 per month.",
  mentions: [
    {
      responseId: "saved-answer",
      provider: "chatgpt",
      prompt: input.prompts[0],
      quote: "Acme Pro costs USD 20 per month.",
      citedUrl: pricingUrl,
    },
  ],
  evidence: [
    {
      url: pricingUrl,
      quote: pricing.text,
      verdict: "Supports",
      verified: true,
    },
  ],
  outcome: "Confirmed",
  verdict: "Supports",
  override: null,
  needsUpdateUrls: [],
};
const conflicted: Claim = {
  ...confirmed,
  id: "conflicting-price",
  text: "Acme Pro costs USD 25 per month.",
  evidence: [
    { ...confirmed.evidence[0], verdict: "Contradicts" },
    {
      url: termsUrl,
      quote: billing.text,
      verdict: "Supports",
      verified: true,
    },
  ],
  outcome: "Conflicting",
  verdict: "Mixed",
  needsUpdateUrls: [pricingUrl],
};
function proposal(
  changes: Partial<RecommendationProposal> = {},
): RecommendationProposal {
  return {
    priority: "high",
    title: "Change all prices to EUR",
    description: "Replace USD with EUR immediately and claim VAT is included.",
    evidenceUrls: [pricingUrl],
    kind: "website-correction",
    claimTexts: [confirmed.text],
    ...changes,
  };
}

test("NL and EUR preferences cannot turn a supported USD fact into a website correction", () => {
  const result = groundRecommendations(
    [proposal()],
    [confirmed],
    [pricing],
    input,
  );
  assert.deepEqual(result.recommendations, []);
  assert.equal(result.ignoredReferences.length, 1);
  assert.match(
    result.ignoredReferences[0].reason,
    /Regional preferences alone/,
  );
});

test("regional verification replaces unsupported model prose and urgency with fixed conditional guidance", () => {
  const result = groundRecommendations(
    [proposal({ kind: "regional-verification" })],
    [confirmed],
    [pricing],
    input,
  );
  assert.deepEqual(result.ignoredReferences, []);
  const [recommendation] = result.recommendations;
  assert.equal(recommendation.kind, "investigation");
  assert.equal(recommendation.priority, "low");
  assert.equal(recommendation.title, "Verify the actual regional offer");
  assert.match(recommendation.description, /Netherlands/);
  assert.match(recommendation.description, /EUR/);
  assert.match(
    recommendation.description,
    /does not by itself establish the local offer or a website error/,
  );
  assert.doesNotMatch(
    recommendation.description,
    /Replace USD|VAT is included/,
  );
  assert.deepEqual(recommendation.evidenceUrls, [pricingUrl]);
});

test("a verified two-page conflict permits a correction and retains both evidence pages", () => {
  const proposed = proposal({
    title: "Reconcile the conflicting monthly USD prices",
    description:
      "Check the USD 20 pricing card against the USD 25 billing terms.",
    claimTexts: ["  ACME   PRO COSTS USD 25 PER MONTH.  "],
  });
  const result = groundRecommendations(
    [proposed],
    [conflicted],
    [pricing, billing],
    input,
  );
  assert.deepEqual(result.ignoredReferences, []);
  assert.deepEqual(result.recommendations, [
    {
      kind: "website-correction",
      priority: proposed.priority,
      title: proposed.title,
      description: proposed.description,
      evidenceUrls: [pricingUrl, termsUrl],
    },
  ]);
});

test("discarded or unverified quotations cannot support a correction", () => {
  for (const claim of [
    { ...conflicted, needsUpdateUrls: [] },
    {
      ...conflicted,
      evidence: conflicted.evidence.map((item) => ({
        ...item,
        verified: false,
      })),
    },
    { ...conflicted, evidence: [conflicted.evidence[0]] },
  ]) {
    const result = groundRecommendations(
      [proposal({ claimTexts: [claim.text] })],
      [claim],
      [pricing, billing],
      input,
    );
    assert.deepEqual(result.recommendations, []);
    assert.equal(result.ignoredReferences.length, 1);
  }
});

test("non-price factual website conflicts remain eligible without keyword filtering", () => {
  const first = page(pricingUrl, "The Free plan supports document exports.");
  const second = page(
    termsUrl,
    "The Free plan does not support document exports.",
  );
  const claim: Claim = {
    ...conflicted,
    text: second.text,
    evidence: [
      {
        url: first.url,
        quote: first.text,
        verdict: "Contradicts",
        verified: true,
      },
      {
        url: second.url,
        quote: second.text,
        verdict: "Supports",
        verified: true,
      },
    ],
  };
  const result = groundRecommendations(
    [
      proposal({
        title: "Reconcile Free plan export documentation",
        description: "Check the conflicting feature descriptions.",
        claimTexts: [claim.text],
      }),
    ],
    [claim],
    [first, second],
    input,
  );
  assert.equal(result.recommendations.length, 1);
  assert.equal(result.recommendations[0].kind, "website-correction");
  assert.deepEqual(result.recommendations[0].evidenceUrls, [
    pricingUrl,
    termsUrl,
  ]);
});

test("every reference must be captured on the brand origin and every claim must be known", () => {
  const external = page(
    "https://elsewhere.example/pricing",
    "Acme costs EUR 20.",
  );
  const failed = {
    ...page("https://brand.example/missing", ""),
    status: "failed" as const,
  };
  for (const changes of [
    { evidenceUrls: [] },
    { evidenceUrls: [pricingUrl, external.url] },
    { evidenceUrls: [failed.url] },
    { evidenceUrls: ["https://brand.example/not-captured"] },
    { evidenceUrls: ["not a URL"] },
    { claimTexts: [] },
    { claimTexts: [" "] },
    { claimTexts: [confirmed.text, "Invented price claim"] },
  ]) {
    const result = groundRecommendations(
      [proposal({ kind: "regional-verification", ...changes })],
      [confirmed],
      [pricing, external, failed],
      input,
    );
    assert.deepEqual(result.recommendations, []);
    assert.equal(result.ignoredReferences.length, 1);
  }
});

test("corrections cannot cite unrelated captured pages or omit the page needing correction", () => {
  const unrelated = page("https://brand.example/about", "About Acme.");
  for (const evidenceUrls of [[termsUrl], [pricingUrl, unrelated.url]]) {
    const result = groundRecommendations(
      [proposal({ claimTexts: [conflicted.text], evidenceUrls })],
      [conflicted],
      [pricing, billing, unrelated],
      input,
    );
    assert.deepEqual(result.recommendations, []);
    assert.equal(result.ignoredReferences.length, 1);
  }
});

test("regional verification requires a saved region and new ungrounded proposals are rejected", () => {
  const absentRegion = groundRecommendations(
    [proposal({ kind: "regional-verification" })],
    [confirmed],
    [pricing],
    { ...input, region: null },
  );
  assert.deepEqual(absentRegion.recommendations, []);
  assert.match(absentRegion.ignoredReferences[0].reason, /saved target region/);
  for (const changes of [{ kind: undefined }, { claimTexts: undefined }]) {
    const result = groundRecommendations(
      [proposal(changes)],
      [confirmed],
      [pricing],
      input,
    );
    assert.deepEqual(result.recommendations, []);
    assert.match(result.ignoredReferences[0].reason, /explicit evidence basis/);
  }
});

test("generic investigations cannot publish invented site defects and identical safe outputs deduplicate", () => {
  const result = groundRecommendations(
    [
      proposal({ kind: "evidence-verification" }),
      proposal({
        kind: "evidence-verification",
        title: "Invent a pricing FAQ",
      }),
    ],
    [confirmed],
    [pricing],
    { ...input, region: null },
  );
  assert.equal(result.recommendations.length, 1);
  assert.deepEqual(result.ignoredReferences, []);
  assert.equal(result.recommendations[0].kind, "investigation");
  assert.equal(result.recommendations[0].priority, "low");
  assert.match(
    result.recommendations[0].description,
    /does not establish that information is missing/,
  );
  assert.doesNotMatch(
    JSON.stringify(result.recommendations),
    /Change all prices|Invent a pricing FAQ|Replace USD/,
  );
});
