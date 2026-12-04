import assert from "node:assert/strict";
import test from "node:test";
import {
  getClaimScore,
  getProviderAssessments,
  getProviderScores,
} from "./scoring";
import type { Analysis, Claim, ProviderId, ProviderResponse } from "./types";

const usage = {
  inputTokens: null,
  outputTokens: null,
  totalTokens: null,
  estimatedCost: null,
};

function response(provider: ProviderId, index: number): ProviderResponse {
  return {
    id: `${provider}-${index}`,
    provider,
    prompt: `Prompt ${index}`,
    model: "test-model",
    status: "succeeded",
    text: "Acme sells bicycles. Acme ships worldwide.",
    citations: [],
    durationMs: 1,
    usage,
    error: null,
    searchEnabled: false,
  };
}

const responses = [
  response("chatgpt", 1),
  response("chatgpt", 2),
  response("claude", 1),
  response("claude", 2),
];

function mention(
  provider: ProviderId,
  index: number,
  quote: string,
  citedUrl = "https://acme.example/products",
): Claim["mentions"][number] {
  return {
    responseId: `${provider}-${index}`,
    provider,
    prompt: `Prompt ${index}`,
    quote,
    citedUrl,
  };
}

const sharedClaim: Claim = {
  id: "shared-claim",
  text: "Acme sells bicycles.",
  mentions: [
    mention("chatgpt", 1, "Acme sells bicycles."),
    mention("chatgpt", 1, "Acme sells bicycles.", "https://acme.example/about"),
    mention("chatgpt", 2, "Acme sells bicycles."),
    mention("claude", 1, "Acme sells bicycles."),
  ],
  evidence: [],
  outcome: "Conflicting",
  verdict: "Mixed",
  override: null,
  needsUpdateUrls: [],
  providerAssessments: [
    {
      provider: "chatgpt",
      outcome: "Confirmed",
      verdict: "Supports",
      evidence: [],
    },
    {
      provider: "claude",
      outcome: "Inconclusive",
      verdict: "Nothing relevant",
      evidence: [],
    },
  ],
};

const contradictedClaim: Claim = {
  id: "contradicted-claim",
  text: "Acme ships worldwide.",
  mentions: [
    mention("chatgpt", 1, "Acme ships worldwide."),
    mention("claude", 1, "Acme ships worldwide."),
    mention("claude", 2, "Acme ships worldwide."),
  ],
  evidence: [],
  outcome: "Conflicting",
  verdict: "Contradicts",
  override: null,
  needsUpdateUrls: [],
};

function partialAnalysis(claims: Claim[]): Analysis {
  return {
    summary: "Some candidates could not be reviewed.",
    recommendations: [],
    claims,
    usage,
    model: "test-model",
    error: "Evidence review did not finish for every candidate.",
    responseCoverage: responses.map((item, index) => ({
      responseId: item.id,
      provider: item.provider,
      status: index === 0 || index === 3 ? "incomplete" : "extracted",
      claimCount: 2,
    })),
  };
}

test("claim overrides reset to each provider's original evidence score", () => {
  assert.equal(getClaimScore(sharedClaim), 30);
  assert.equal(getClaimScore(sharedClaim, "chatgpt"), 100);
  assert.equal(getClaimScore(sharedClaim, "claude"), 0);
  for (const provider of ["chatgpt", "claude"] as const) {
    assert.equal(
      getClaimScore({ ...sharedClaim, override: "accurate" }, provider),
      100,
    );
    assert.equal(
      getClaimScore({ ...sharedClaim, override: "inaccurate" }, provider),
      0,
    );
  }
  const reset = { ...sharedClaim, override: null };
  assert.equal(getClaimScore(reset, "chatgpt"), 100);
  assert.equal(getClaimScore(reset, "claude"), 0);
});

test("manual reviews update weighted provider scores while coverage remains incomplete", () => {
  const cases: {
    override: Claim["override"];
    chatgpt: [number, number];
    claude: [number, number];
  }[] = [
    { override: null, chatgpt: [86.67, 66.67], claude: [40, 0] },
    { override: "accurate", chatgpt: [86.67, 66.67], claude: [73.33, 33.33] },
    { override: "inaccurate", chatgpt: [20, 0], claude: [40, 0] },
    { override: null, chatgpt: [86.67, 66.67], claude: [40, 0] },
  ];
  const originalAssessments = getProviderAssessments(
    partialAnalysis([sharedClaim, contradictedClaim]),
    responses,
    ["chatgpt", "claude"],
    2,
  );
  assert.ok(originalAssessments.every((item) => item.status === "incomplete"));

  for (const scenario of cases) {
    const analysis = partialAnalysis([
      { ...sharedClaim, override: scenario.override },
      contradictedClaim,
    ]);
    const scores = getProviderScores(analysis.claims, responses);
    for (const provider of ["chatgpt", "claude"] as const) {
      const score = scores.find((item) => item.provider === provider);
      assert.ok(score);
      // Repeated answers count separately; duplicate citations do not.
      assert.equal(score.mentions, 3);
      assert.equal(score.score, scenario[provider][0]);
      assert.equal(score.confirmedPercentage, scenario[provider][1]);
    }
    // Review adjusts scores, not saved website verdicts or coverage status.
    assert.deepEqual(
      getProviderAssessments(analysis, responses, ["chatgpt", "claude"], 2),
      originalAssessments,
    );
  }
});

test("a provider with no scoreable claims stays unknown even when other providers are reviewed", () => {
  const noClaimsResponse = response("gemini", 1);
  const scores = getProviderScores(
    [{ ...sharedClaim, override: "accurate" }],
    [...responses, noClaimsResponse],
  );
  assert.deepEqual(
    scores.find((item) => item.provider === "gemini"),
    {
      provider: "gemini",
      mentions: 0,
      confirmedMentions: 0,
      score: null,
      confirmedPercentage: null,
    },
  );
});
