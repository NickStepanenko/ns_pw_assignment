import assert from "node:assert/strict";
import test from "node:test";
import { verifyAnalysis } from "./analysis";
import { extractSnapshot } from "./snapshots";
import type { ProviderResponse, RunInput } from "./types";

const input: RunInput = {
  brandName: "Northstar",
  brandUrl: "https://northstar.example/",
  providers: ["claude", "perplexity"],
  prompts: ["What does Aurora Plan cost in the Netherlands?"],
  region: {
    countryCode: "NL",
    currency: "EUR",
    language: "en-GB",
    timeZone: "Europe/Amsterdam",
  },
};
const localQuote =
  "Choose your plan. Netherlands. Aurora Plan. EUR 20 per month.";
const foreignQuote =
  "Choose your plan. Iceland. Aurora Plan. EUR 18 per month.";
const localPage = extractSnapshot(
  `<html lang="en-NL"><main>${localQuote}</main></html>`,
  `${input.brandUrl}nl/pricing`,
);
const foreignPage = extractSnapshot(
  `<html lang="en-IS"><main>${foreignQuote}</main></html>`,
  `${input.brandUrl}is/pricing`,
);
function response(
  provider: ProviderResponse["provider"],
  text: string,
): ProviderResponse {
  return {
    id: `${provider}-answer`,
    provider,
    prompt: input.prompts[0],
    model: "fixture",
    status: "succeeded",
    text,
    citations: [],
    durationMs: 1,
    usage: {
      inputTokens: 1,
      outputTokens: 1,
      totalTokens: 2,
      estimatedCost: null,
    },
    error: null,
    searchEnabled: false,
  };
}

test("another market cannot contradict independently supported local prices", () => {
  const responses = [
    response("claude", "Aurora Plan costs EUR 20/month (NL)."),
    response("perplexity", "Aurora Plan costs EUR 20 per month."),
  ];
  const result = verifyAnalysis(
    {
      summary: "The pages conflict on the Dutch price.",
      recommendations: [],
      claims: responses.map((answer) => ({
        text: answer.text,
        mentions: [
          { responseId: answer.id, quote: answer.text, citedUrl: null },
        ],
        evidence: [
          { url: localPage.url, quote: localQuote, verdict: "Supports" },
          { url: foreignPage.url, quote: foreignQuote, verdict: "Contradicts" },
        ],
        needsUpdateUrls: [],
        regionalPricing: {
          status: "incomplete",
          reason: "The model treated different markets as conflicting.",
          evidence: [],
        },
      })),
    },
    input,
    responses,
    [localPage, foreignPage],
  );
  assert.equal(result.claims.length, 2);
  for (const claim of result.claims) {
    assert.equal(claim.verdict, "Supports");
    assert.equal(claim.regionalPricing?.status, "verified");
    assert.equal(claim.providerAssessments?.[0].verdict, "Supports");
    assert.equal(
      claim.providerAssessments?.[0].regionalPricing?.status,
      "verified",
    );
    assert.deepEqual(
      claim.evidence.map((item) => item.url),
      [localPage.url],
    );
  }
  assert.equal(result.error, null);
  assert.equal(result.summary, "", "Do not retain invalidated model prose.");
  assert.equal(result.ignoredReferences?.length, 2);
  assert.ok(
    result.ignoredReferences?.every(
      (item) => item.disposition === "out-of-scope",
    ),
  );
});

test("an explicitly foreign price can be factual without verifying the requested market", () => {
  const answer = response(
    "claude",
    "Aurora Plan costs EUR 18 per month in Iceland.",
  );
  const result = verifyAnalysis(
    {
      summary: "The captured Iceland price is supported.",
      recommendations: [],
      claims: [
        {
          text: answer.text,
          mentions: [
            { responseId: answer.id, quote: answer.text, citedUrl: null },
          ],
          evidence: [
            {
              url: foreignPage.url,
              quote: foreignQuote,
              verdict: "Supports",
            },
          ],
          needsUpdateUrls: [],
        },
      ],
    },
    input,
    [answer],
    [foreignPage],
  );
  assert.equal(result.claims[0].verdict, "Supports");
  assert.equal(result.claims[0].regionalPricing?.status, "incomplete");
  assert.deepEqual(result.ignoredReferences, []);
});
