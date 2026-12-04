import assert from "node:assert/strict";
import test from "node:test";
import { createOpenAI } from "@ai-sdk/openai";
import { analyseRun } from "./analysis";
import { extractSnapshot } from "./snapshots";
import { getClaimRegionalPricing } from "./regional-pricing";
import type {
  AnalysisStep,
  ProviderResponse,
  RegionalPricingAssessment,
  RunInput,
  RunRegion,
} from "./types";

type WireRequest = {
  model: string;
  store: boolean;
  input: {
    role: string;
    content: string | { type: string; text: string }[];
  }[];
  text: {
    format: { type: string; strict: boolean; schema: unknown };
  };
};
type AnalysisPrompt = {
  response?: { id: string; excerpts: { id: string; text: string }[] };
  suppliedData?: {
    claims: { id: string }[];
    snapshots: { url: string; excerpts: { id: string; text: string }[] }[];
  };
};

// Test the serialized provider request, not just the SDK's abstract model call.
// OpenAI strict structured output requires every object property to be required,
// including nested properties that ordinary JSON-schema validation may omit.
function assertStrictObjects(
  value: unknown,
  path = "$",
  objects = { count: 0 },
) {
  if (!value || typeof value !== "object") return objects.count;
  if (Array.isArray(value)) {
    value.forEach((item, index) =>
      assertStrictObjects(item, `${path}[${index}]`, objects),
    );
    return objects.count;
  }
  const node = value as Record<string, unknown>;
  if (node.type === "object") {
    objects.count++;
    assert.ok(node.properties && typeof node.properties === "object", path);
    assert.ok(Array.isArray(node.required), `${path}.required is missing`);
    assert.deepEqual(
      [...node.required].sort(),
      Object.keys(node.properties).sort(),
      `${path} has optional properties in a strict provider request`,
    );
    assert.equal(node.additionalProperties, false, path);
  }
  for (const [key, child] of Object.entries(node))
    assertStrictObjects(child, `${path}.${key}`, objects);
  return objects.count;
}

const region: RunRegion = {
  countryCode: "NL",
  language: "en-GB",
  currency: "EUR",
  timeZone: "Europe/Amsterdam",
};
const brandUrl = "https://acme.example/";
type Fixture = {
  text: string;
  region?: RunRegion;
  regionalStatus: RegionalPricingAssessment["status"];
  pageText?: string;
  priceQuote?: string;
  pageLanguage?: string;
  evidenceVerdict?: string;
  evidenceReason?: string | null;
  shortenedIdLocation?: "claim-check" | "claim" | "recommendation";
  unsupportedAspects?: string[] | null;
  facts?: string[];
  duplicateClaimEntry?: boolean;
};

async function analyseThroughAdapter(fixture: Fixture, errorCode?: string) {
  const requests: WireRequest[] = [];
  const steps: AnalysisStep[] = [];
  const input: RunInput = {
    brandName: "Acme",
    brandUrl,
    providers: ["chatgpt"],
    prompts: ["Describe Acme's offer."],
    region: fixture.region,
  };
  const response: ProviderResponse = {
    id: "adapter-response",
    provider: "chatgpt",
    prompt: input.prompts[0],
    model: "fixture",
    status: "succeeded",
    text: fixture.text,
    citations: [brandUrl],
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
  const provider = createOpenAI({
    apiKey: "fixture-only-no-network",
    fetch: async (url, init) => {
      assert.equal(String(url), "https://api.openai.com/v1/responses");
      const request = JSON.parse(String(init?.body)) as WireRequest;
      requests.push(request);
      assert.equal(request.model, "gpt-5-mini");
      assert.equal(request.store, false);
      assert.equal(request.text.format.type, "json_schema");
      assert.equal(request.text.format.strict, true);
      assert.ok(assertStrictObjects(request.text.format.schema) >= 2);
      const content = request.input.find(
        (message) => message.role === "user",
      )?.content;
      assert.ok(Array.isArray(content));
      const text = content.find((part) => part.type === "input_text")?.text;
      assert.ok(text);
      const prompt = JSON.parse(text) as AnalysisPrompt;
      if (prompt.response) {
        const schema = JSON.stringify(request.text.format.schema);
        assert.match(schema, /"excerptId"/);
        assert.doesNotMatch(schema, /"quote"/);
      }
      const excerpt = prompt.suppliedData?.snapshots
        .flatMap((page) => page.excerpts)
        .find((item) => item.text.includes(fixture.priceQuote ?? fixture.text));
      if (!prompt.response) {
        assert.ok(excerpt, "The model must choose a supplied exact passage.");
        const schema = JSON.stringify(request.text.format.schema);
        assert.match(schema, /"excerptId"/);
        assert.doesNotMatch(schema, /"quote"/);
        const claims = request.text.format.schema as {
          properties: Record<
            string,
            {
              minItems?: number;
              maxItems?: number;
              maxLength?: number;
              items: { properties: Record<string, unknown> };
            }
          >;
        };
        const batchSize = prompt.suppliedData!.claims.length;
        assert.equal(claims.properties.summary.maxLength, 1500);
        assert.equal(claims.properties.claimChecks.minItems, batchSize);
        assert.equal(claims.properties.claimChecks.maxItems, batchSize);
        assert.equal(claims.properties.claims.maxItems, batchSize);
        assert.equal(claims.properties.recommendations.maxItems, 3);
        assert.ok(claims.properties.claims.items.properties.sourceClaimId);
        assert.equal(
          claims.properties.claims.items.properties.sourceClaimIds,
          undefined,
        );
        const recommendationIds = claims.properties.recommendations.items
          .properties.sourceClaimIds as { items: unknown; maxItems: number };
        assert.equal(recommendationIds.maxItems, Math.min(10, batchSize));
        const recommendationProperties =
          claims.properties.recommendations.items.properties;
        assert.equal(
          (recommendationProperties.title as { maxLength: number }).maxLength,
          160,
        );
        assert.equal(
          (recommendationProperties.description as { maxLength: number })
            .maxLength,
          800,
        );
        assert.equal(
          (recommendationProperties.evidenceUrls as { maxItems: number })
            .maxItems,
          6,
        );
        assert.equal(
          (
            claims.properties.claimChecks.items.properties.reason as {
              maxLength: number;
            }
          ).maxLength,
          400,
        );
        for (const reference of [
          claims.properties.claimChecks.items.properties.sourceClaimId,
          claims.properties.claims.items.properties.sourceClaimId,
          recommendationIds.items,
        ]) {
          const schema = reference as { enum?: string[]; const?: string };
          assert.deepEqual(
            schema.enum ?? [schema.const],
            prompt.suppliedData!.claims.map((claim) => claim.id),
            "Every review identity field must allow exactly this batch's complete claim IDs.",
          );
        }
        const evidence = claims.properties.claims.items.properties.evidence as {
          maxItems: number;
          items: {
            required: string[];
            properties: {
              verdict: { enum: string[] };
              reason: { type: string; minLength: number; maxLength: number };
            };
          };
        };
        assert.deepEqual(evidence.items.properties.verdict.enum, [
          "Supports",
          "Contradicts",
          "Nothing relevant",
        ]);
        assert.ok(evidence.items.required.includes("reason"));
        assert.equal(evidence.items.properties.reason.type, "string");
        assert.equal(evidence.items.properties.reason.minLength, 1);
        assert.equal(evidence.items.properties.reason.maxLength, 400);
        assert.equal(evidence.maxItems, 6);
        const unsupportedAspects = claims.properties.claims.items.properties
          .unsupportedAspects as {
          type: string;
          maxItems: number;
          items: { type: string; maxLength: number };
        };
        assert.equal(unsupportedAspects.type, "array");
        assert.equal(unsupportedAspects.maxItems, 5);
        assert.equal(unsupportedAspects.items.type, "string");
        assert.equal(unsupportedAspects.items.maxLength, 300);
        const regionalPricing = claims.properties.claims.items.properties
          .regionalPricing as {
          properties: {
            reason: { maxLength: number };
            evidence: { maxItems: number };
          };
        };
        assert.equal(regionalPricing.properties.reason.maxLength, 400);
        assert.equal(regionalPricing.properties.evidence.maxItems, 6);
        assert.equal(
          (
            claims.properties.claims.items.properties.needsUpdateUrls as {
              maxItems: number;
            }
          ).maxItems,
          6,
        );
      }
      if (!prompt.response && errorCode)
        return Response.json(
          {
            error: {
              message:
                "private-provider-body sk-fixture-secret supplied-content",
              type: "invalid_request_error",
              param: "text.format.schema",
              code: errorCode,
            },
          },
          { status: 400 },
        );
      const extractionResponse = prompt.response;
      const output = extractionResponse
        ? {
            claims: (fixture.facts ?? [fixture.text]).map((fact) => ({
              subject: "Acme",
              factuality: "factual",
              verificationCriterion:
                "Check whether the captured brand evidence establishes this offer.",
              text: fact,
              excerptId: extractionResponse.excerpts.find((item) =>
                item.text.includes(fact),
              )!.id,
              citedUrl: brandUrl,
            })),
          }
        : {
            summary: "The captured brand page supports the quoted assertion.",
            recommendations:
              fixture.shortenedIdLocation === "recommendation"
                ? [
                    {
                      priority: "low",
                      title: "Review the captured assertion",
                      description: "Verify the supplied evidence.",
                      evidenceUrls: [brandUrl],
                      kind: "evidence-verification",
                      sourceClaimIds: [
                        prompt.suppliedData!.claims[0].id.slice(0, 8),
                      ],
                    },
                  ]
                : [],
            claimChecks: prompt.suppliedData!.claims.map((claim) => ({
              sourceClaimId:
                fixture.shortenedIdLocation === "claim-check"
                  ? claim.id.slice(0, 8)
                  : claim.id,
              targetScope: "target-brand",
              eligibility: "factual",
              reason: "The quotation asserts an objectively checkable offer.",
            })),
            claims: (fixture.duplicateClaimEntry
              ? [...prompt.suppliedData!.claims, prompt.suppliedData!.claims[0]]
              : prompt.suppliedData!.claims
            ).map((claim) => ({
              sourceClaimId:
                fixture.shortenedIdLocation === "claim"
                  ? claim.id.slice(0, 8)
                  : claim.id,
              ...(fixture.unsupportedAspects === null
                ? {}
                : { unsupportedAspects: fixture.unsupportedAspects ?? [] }),
              evidence: [
                {
                  excerptId: excerpt!.id,
                  verdict: fixture.evidenceVerdict ?? "Supports",
                  ...(fixture.evidenceReason === null
                    ? {}
                    : {
                        reason:
                          fixture.evidenceReason ??
                          "The selected captured passage explicitly states the same offer as the provider assertion.",
                      }),
                },
              ],
              needsUpdateUrls: [],
              regionalPricing: {
                status: fixture.regionalStatus,
                reason:
                  fixture.regionalStatus === "verified"
                    ? "The captured pricing section establishes the Netherlands, EUR and the monthly offer."
                    : fixture.regionalStatus === "incomplete"
                      ? "The captured USD offer does not establish Dutch EUR pricing."
                      : "This is not a regional pricing assertion.",
                evidence:
                  fixture.regionalStatus === "verified"
                    ? [
                        {
                          excerptId: excerpt!.id,
                        },
                      ]
                    : [],
              },
            })),
          };
      return Response.json({
        id: `resp_adapter_${requests.length}`,
        object: "response",
        created_at: 1700000000,
        status: "completed",
        model: request.model,
        output: [
          {
            id: `msg_adapter_${requests.length}`,
            type: "message",
            status: "completed",
            role: "assistant",
            content: [
              {
                type: "output_text",
                text: JSON.stringify(output),
                annotations: [],
              },
            ],
          },
        ],
        usage: {
          input_tokens: 10,
          output_tokens: 10,
          total_tokens: 20,
          output_tokens_details: { reasoning_tokens: 0 },
        },
      });
    },
  });
  const analysis = await analyseRun(
    input,
    [response],
    [
      extractSnapshot(
        `<html lang="${fixture.pageLanguage ?? "en"}"><main>${fixture.pageText ?? fixture.text}</main></html>`,
        brandUrl,
      ),
    ],
    async () => ({ model: provider("gpt-5-mini"), modelId: "gpt-5-mini" }),
    (step) => steps.push(step),
  );
  return { analysis, requests, steps };
}

for (const fixture of [
  { text: "Acme sells bicycles.", regionalStatus: "not-applicable" },
  {
    text: "In the Netherlands, Acme Pro costs EUR 20 per month including VAT.",
    region,
    regionalStatus: "verified",
  },
  {
    text: "Acme Pro costs USD 20 per month.",
    region,
    regionalStatus: "incomplete",
  },
] satisfies Fixture[])
  test(`analysis serializes strict extraction and review schemas for ${fixture.regionalStatus} regional pricing`, async () => {
    const { analysis, requests, steps } = await analyseThroughAdapter(fixture);
    assert.equal(requests.length, 2);
    assert.deepEqual(
      steps.map((step) => [step.stage, step.status]),
      [
        ["claim-extraction", "succeeded"],
        ["evidence-review", "succeeded"],
      ],
    );
    assert.equal(analysis.claims.length, 1);
    assert.equal(analysis.claims[0].outcome, "Confirmed");
    assert.equal(
      analysis.claims[0].regionalPricing?.status,
      fixture.regionalStatus,
    );
    assert.equal(analysis.error, null);
    assert.equal(analysis.providerAssessments?.[0].status, "analysed");
  });

test("regional verification survives analysis and display when country, offer and price are separate page elements", async () => {
  const pageText =
    "Nederland. Acme Pro. Krijg uitgebreidere toegang tot nieuwe functies. € 21,99 EUR/maand";
  const { analysis, steps } = await analyseThroughAdapter({
    text: "Acme Pro is €21.99/month.",
    region,
    regionalStatus: "verified",
    pageText,
    priceQuote: "€ 21,99 EUR/maand",
    pageLanguage: "nl-NL",
  });
  assert.ok(steps.every((step) => step.status === "succeeded"));
  assert.equal(analysis.error, null);
  assert.equal(analysis.claims.length, 1);
  const saved = analysis.claims[0];
  assert.equal(saved.outcome, "Confirmed");
  assert.equal(saved.regionalPricing?.status, "verified");
  assert.equal(
    saved.providerAssessments?.[0].regionalPricing?.status,
    "verified",
  );
  assert.equal(analysis.providerAssessments?.[0].status, "analysed");
  // Persisted evidence carries the original regional context, not an invented
  // combined sentence or a flag that the results view must blindly trust.
  assert.ok(
    saved.regionalPricing.evidence.some((item) => /Nederland/.test(item.quote)),
  );
  assert.ok(
    saved.regionalPricing.evidence.every((item) =>
      pageText.includes(item.quote),
    ),
  );
  const restored = JSON.parse(JSON.stringify(saved)) as typeof saved;
  assert.equal(getClaimRegionalPricing(restored, region).status, "verified");
});

for (const code of ["invalid_json_schema", "unsupported_parameter"])
  test(`analysis reports a safe HTTP 400 diagnostic for ${code}`, async () => {
    const { analysis, requests, steps } = await analyseThroughAdapter(
      { text: "Acme sells bicycles.", regionalStatus: "not-applicable" },
      code,
    );
    assert.equal(requests.length, 2);
    assert.equal(steps[0].status, "succeeded");
    assert.equal(steps[1].status, "failed");
    assert.equal(analysis.responseCoverage?.[0].status, "incomplete");
    assert.equal(analysis.claims.length, 0);
    assert.match(analysis.error ?? "", /HTTP 400/);
    if (code === "invalid_json_schema") {
      assert.match(
        steps[1].error ?? "",
        /was rejected because its structured-output schema is invalid \(HTTP 400\)\. Update the analysis request format before retrying\./,
      );
    } else {
      assert.match(steps[1].error ?? "", /failed at the provider \(HTTP 400\)/);
      assert.doesNotMatch(steps[1].error ?? "", /schema is invalid/);
    }
    assert.doesNotMatch(
      JSON.stringify({ analysis, steps }),
      /private-provider-body|sk-fixture-secret|supplied-content/,
    );
  });

for (const malformed of [
  { name: "a missing evidence rationale", evidenceReason: null },
  {
    name: "an unexplained single-excerpt Mixed verdict",
    evidenceVerdict: "Mixed",
  },
])
  test(`the strict review adapter rejects ${malformed.name}`, async () => {
    const { analysis, steps } = await analyseThroughAdapter({
      text: "Acme sells bicycles.",
      regionalStatus: "not-applicable",
      ...malformed,
    });
    assert.deepEqual(
      steps.map((step) => [step.stage, step.status]),
      [
        ["claim-extraction", "succeeded"],
        ["evidence-review", "failed"],
      ],
    );
    assert.deepEqual(analysis.claims, []);
    assert.equal(analysis.responseCoverage?.[0].status, "incomplete");
    assert.ok(analysis.error);
  });

test("the strict review adapter persists its evidence rationale for the claim and provider", async () => {
  const reason =
    "The captured product page explicitly says Acme sells bicycles, matching the provider's assertion.";
  const { analysis } = await analyseThroughAdapter({
    text: "Acme sells bicycles.",
    regionalStatus: "not-applicable",
    evidenceReason: reason,
  });
  assert.equal(analysis.claims[0].evidence[0].reason, reason);
  assert.equal(
    analysis.claims[0].providerAssessments?.[0].evidence[0].reason,
    reason,
  );
});

for (const shortenedIdLocation of [
  "claim-check",
  "claim",
  "recommendation",
] as const)
  test(`the review schema rejects an eight-character UUID prefix in ${shortenedIdLocation} references`, async () => {
    const { analysis, steps } = await analyseThroughAdapter({
      text: "Acme sells bicycles.",
      regionalStatus: "not-applicable",
      shortenedIdLocation,
    });
    assert.deepEqual(
      steps.map((step) => [step.stage, step.status]),
      [
        ["claim-extraction", "succeeded"],
        ["evidence-review", "failed"],
      ],
    );
    assert.deepEqual(analysis.claims, []);
    assert.deepEqual(analysis.recommendations, []);
    assert.equal(analysis.summary, "");
    assert.equal(analysis.responseCoverage?.[0].status, "incomplete");
  });

test("the strict review adapter requires an explicit unsupported-aspects decision", async () => {
  const { analysis, steps } = await analyseThroughAdapter({
    text: "Acme sells bicycles.",
    regionalStatus: "not-applicable",
    unsupportedAspects: null,
  });
  assert.deepEqual(
    steps.map((step) => [step.stage, step.status]),
    [
      ["claim-extraction", "succeeded"],
      ["evidence-review", "failed"],
    ],
  );
  assert.deepEqual(analysis.claims, []);
  assert.equal(analysis.responseCoverage?.[0].status, "incomplete");
});

for (const count of [5, 11])
  test(`review request bounds match each actual batch for ${count} candidates`, async () => {
    const facts = Array.from(
      { length: count },
      (_, index) => `Acme product ${index} costs EUR 20 per month.`,
    );
    const { analysis, requests, steps } = await analyseThroughAdapter({
      text: facts.join("\n"),
      facts,
      priceQuote: facts[0],
      regionalStatus: "not-applicable",
    });
    assert.equal(requests.length, 1 + Math.ceil(count / 10));
    assert.equal(analysis.claims.length, count);
    assert.equal(analysis.error, null);
    assert.deepEqual(
      steps
        .filter((step) => step.stage === "evidence-review")
        .map((step) => step.claimCount)
        .sort((a, b) => a! - b!),
      count === 5 ? [5] : [1, 10],
    );
    assert.ok(steps.every((step) => step.status === "succeeded"));
  });

test("review rejects more claim decisions than the batch contains", async () => {
  const { analysis, steps } = await analyseThroughAdapter({
    text: "Acme sells bicycles.",
    regionalStatus: "not-applicable",
    duplicateClaimEntry: true,
  });
  assert.deepEqual(analysis.claims, []);
  assert.equal(analysis.responseCoverage?.[0].status, "incomplete");
  assert.equal(steps[1].status, "failed");
});
