import assert from "node:assert/strict";
import test from "node:test";
import { getProviderCoverage } from "./response-coverage";
import type { Analysis, Claim, ProviderId } from "./types";

function claim(id: string, provider: ProviderId): Claim {
  return {
    id,
    text: `${id} factual assertion.`,
    outcome: "Confirmed",
    verdict: "Supports",
    evidence: [],
    mentions: [
      {
        provider,
        responseId: `${provider}-answer`,
        prompt: "Describe the brand.",
        quote: `${id} factual assertion.`,
        citedUrl: null,
      },
    ],
    override: null,
    needsUpdateUrls: [],
  };
}

const analysis: Analysis = {
  model: "fixture",
  usage: {
    inputTokens: 1,
    outputTokens: 1,
    totalTokens: 2,
    estimatedCost: null,
  },
  summary: "Accepted claims are supported.",
  recommendations: [],
  claims: [claim("first", "chatgpt"), claim("second", "chatgpt")],
  responseCoverage: [
    {
      provider: "chatgpt",
      responseId: "chatgpt-answer",
      status: "incomplete",
      claimCount: 2,
      reason: "Factual eligibility review failed for other candidates.",
    },
  ],
  error: "A review batch could not be completed.",
};

test("confirmed accepted claims can coexist with incomplete response coverage", () => {
  const coverage = getProviderCoverage(analysis, "chatgpt");
  assert.equal(coverage.incomplete, true);
  assert.equal(coverage.acceptedClaimCount, 2);
  assert.equal(coverage.incompleteResponseCount, 1);
  assert.deepEqual(coverage.reasons, [
    "Factual eligibility review failed for other candidates.",
  ]);
  assert.match(coverage.explanation, /2 accepted claims are shown/);
  assert.match(coverage.explanation, /other candidate statements/);
  assert.match(
    coverage.explanation,
    /Inconclusive describes an accepted claim/,
  );
  assert.ok(analysis.claims.every((item) => item.outcome === "Confirmed"));
});

test("coverage diagnostics are scoped by provider and deduplicate response IDs and reasons", () => {
  const combined: Analysis = {
    ...analysis,
    claims: [
      ...analysis.claims,
      {
        ...claim("other", "claude"),
        mentions: [
          ...claim("other", "claude").mentions,
          ...claim("other", "claude").mentions,
        ],
      },
    ],
    responseCoverage: [
      ...analysis.responseCoverage!,
      ...analysis.responseCoverage!,
      {
        provider: "claude",
        responseId: "claude-answer",
        status: "incomplete",
        claimCount: 1,
        reason: "  The product relationship could not be established.  ",
      },
      {
        provider: "claude",
        responseId: "claude-second-answer",
        status: "incomplete",
        claimCount: 0,
        reason: "The product relationship could not be established.",
      },
      {
        provider: "claude",
        responseId: "claude-complete-answer",
        status: "extracted",
        claimCount: 0,
        reason: "This successful response must not add an incomplete reason.",
      },
    ],
  };
  assert.equal(
    getProviderCoverage(combined, "chatgpt").incompleteResponseCount,
    1,
  );
  const coverage = getProviderCoverage(combined, "claude");
  assert.equal(coverage.acceptedClaimCount, 1);
  assert.equal(coverage.incompleteResponseCount, 2);
  assert.deepEqual(coverage.reasons, [
    "The product relationship could not be established.",
  ]);
  assert.match(coverage.explanation, /1 accepted claim is shown/);
});

test("inconclusive claim evidence does not imply incomplete extraction or review coverage", () => {
  const completed: Analysis = {
    ...analysis,
    claims: [
      {
        ...analysis.claims[0],
        outcome: "Inconclusive",
        verdict: "Nothing relevant",
      },
    ],
    responseCoverage: [
      {
        ...analysis.responseCoverage![0],
        status: "extracted",
        claimCount: 1,
        reason: undefined,
      },
    ],
  };
  assert.deepEqual(getProviderCoverage(completed, "chatgpt"), {
    incomplete: false,
    acceptedClaimCount: 1,
    incompleteResponseCount: 0,
    reasons: [],
    explanation: "",
  });
});

test("unknown legacy coverage is not inferred from broad errors or regional flags", () => {
  const legacy: Analysis = {
    ...analysis,
    responseCoverage: undefined,
    error: "Regional pricing analysis is incomplete.",
    claims: analysis.claims.map((item) => ({
      ...item,
      regionalPricing: {
        status: "incomplete",
        reason: "Regional prices are unverified.",
        evidence: [],
      },
    })),
  };
  assert.equal(getProviderCoverage(legacy, "chatgpt").incomplete, false);
  assert.deepEqual(getProviderCoverage(null, "claude"), {
    incomplete: false,
    acceptedClaimCount: 0,
    incompleteResponseCount: 0,
    reasons: [],
    explanation: "",
  });
});

test("an incomplete response without a stored reason remains visibly incomplete", () => {
  const coverage = getProviderCoverage(
    {
      ...analysis,
      claims: [],
      responseCoverage: [
        { ...analysis.responseCoverage![0], claimCount: 0, reason: undefined },
      ],
    },
    "chatgpt",
  );
  assert.equal(coverage.incomplete, true);
  assert.equal(coverage.acceptedClaimCount, 0);
  assert.deepEqual(coverage.reasons, []);
  assert.match(coverage.explanation, /0 accepted claims are shown/);
});
