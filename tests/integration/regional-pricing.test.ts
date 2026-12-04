import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { getPrisma } from "../../src/lib/prisma";
import { analyseRun } from "../../src/features/visibility/analysis";
import {
  executeAnalysis,
  queueAnalysis,
} from "../../src/features/visibility/analysis-execution";
import { createProject } from "../../src/features/visibility/projects";
import {
  createRun,
  getRun,
  listRuns,
  saveAnalysis,
  saveResponse,
} from "../../src/features/visibility/repository";
import { extractSnapshot } from "../../src/features/visibility/snapshots";
import type {
  Analysis,
  ProviderResponse,
  RunInput,
  RunRegion,
} from "../../src/features/visibility/types";

// These fixtures deliberately queue analyses. Never expose them to the live
// application's worker; only run in a disposable database without a worker.
const isolated = { skip: process.env.ISOLATED_INTEGRATION_TESTS !== "1" };
const db = getPrisma();
after(() => db.$disconnect());
const region: RunRegion = {
  countryCode: "NL",
  language: "en-GB",
  currency: "EUR",
  timeZone: "Europe/Amsterdam",
};
const prompt = "What does Acme Pro cost in the Netherlands?";
const brandUrl = "https://example.com/";
const pricingUrl = `${brandUrl}pricing`;
const usage = {
  inputTokens: 10,
  outputTokens: 20,
  totalTokens: 30,
  estimatedCost: 0,
};

async function withRun(
  text: string,
  action: (
    run: Awaited<ReturnType<typeof createRun>>,
    response: ProviderResponse,
  ) => Promise<void>,
) {
  const project = await createProject({
    brandName: "Acme",
    brandUrl,
    description: "Isolated regional pricing fixture",
    prompts: [prompt],
    region,
  });
  try {
    const run = await createRun({
      projectId: project.id,
      prompts: project.prompts,
      providers: ["chatgpt"],
    });
    const response: ProviderResponse = {
      id: randomUUID(),
      provider: "chatgpt",
      prompt,
      model: "mock",
      status: "succeeded",
      text,
      citations: [pricingUrl],
      durationMs: 1,
      usage,
      error: null,
      searchEnabled: true,
    };
    await saveResponse(run.id, response);
    await db.visibilityRun.update({
      where: { id: run.id },
      data: { status: "completed" },
    });
    await action(run, response);
  } finally {
    await db.visibilityRun.deleteMany({ where: { projectId: project.id } });
    await db.visibilityProject.delete({ where: { id: project.id } });
  }
}

function pricingModel(text: string) {
  return new MockLanguageModelV4({
    doGenerate: async (options) => {
      const message = options.prompt.find((item) => item.role === "user");
      const part = message?.content.find((item) => item.type === "text");
      assert.ok(part?.type === "text");
      const request = JSON.parse(part.text) as {
        response?: { excerpts: { id: string; text: string }[] };
        regionalContext: RunRegion;
        suppliedData?: {
          claims: { id: string }[];
          snapshots: { excerpts: { id: string; text: string }[] }[];
        };
      };
      assert.deepEqual(request.regionalContext, region);
      const excerpt = request.suppliedData?.snapshots
        .flatMap((page) => page.excerpts)
        .find((item) => item.text.includes(text));
      if (!request.response) assert.ok(excerpt);
      const output = request.response
        ? {
            claims: [
              {
                subject: "Acme",
                factuality: "factual",
                verificationCriterion:
                  "Check Acme Pro's stated currency, amount, billing period and market against the captured pricing page.",
                text,
                excerptId: request.response.excerpts.find((item) =>
                  item.text.includes(text),
                )!.id,
                citedUrl: pricingUrl,
              },
            ],
          }
        : {
            summary: "The captured pricing page supports the quoted amount.",
            recommendations: [],
            claimChecks: request.suppliedData!.claims.map((claim) => ({
              sourceClaimId: claim.id,
              targetScope: "target-brand",
              eligibility: "factual",
              reason: "The provider asserts an objectively checkable price.",
            })),
            claims: request.suppliedData!.claims.map((claim) => ({
              sourceClaimId: claim.id,
              unsupportedAspects: [],
              evidence: [
                {
                  excerptId: excerpt!.id,
                  verdict: "Supports",
                  reason: "The captured passage states the asserted price.",
                },
              ],
              needsUpdateUrls: [],
              // Deliberately optimistic: the guard must reject a generic USD
              // quotation even when the model calls its regional scope verified.
              regionalPricing: {
                status: "verified",
                reason: "The quotation states the applicable regional offer.",
                evidence: [{ excerptId: excerpt!.id }],
              },
            })),
          };
      return {
        content: [{ type: "text", text: JSON.stringify(output) }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 20, text: 20, reasoning: 0 },
        },
        warnings: [],
      };
    },
  });
}

for (const fixture of [
  {
    text: "Acme Pro costs USD 20 per month.",
    status: "completed",
    regionalStatus: "incomplete",
  },
  {
    text: "In the Netherlands, Acme Pro costs EUR 20 per month including VAT.",
    status: "completed",
    regionalStatus: "verified",
  },
] as const)
  test(
    `regional price analysis persists ${fixture.status} for ${fixture.text}`,
    isolated,
    () =>
      withRun(fixture.text, async (run) => {
        const page = extractSnapshot(
          `<html lang="en"><main>${fixture.text}</main></html>`,
          pricingUrl,
        );
        const model = pricingModel(fixture.text);
        let fetched = false;
        const queued = await queueAnalysis(run.id, true);
        const execution = await executeAnalysis(queued.id, {
          collectSnapshots: async (urls, origin, options) => {
            fetched = true;
            assert.deepEqual(urls, [brandUrl, pricingUrl]);
            assert.equal(origin, brandUrl);
            assert.deepEqual(options, {
              includeInternalLinks: true,
              language: region.language,
              region,
            });
            return [page];
          },
          analyseRun: (input, responses, pages, _getModel, onStep) =>
            analyseRun(
              input,
              responses,
              pages,
              async () => ({ model, modelId: "mock-analysis" }),
              onStep,
            ),
        });
        assert.ok(fetched);
        assert.equal(model.doGenerateCalls.length, 2);
        assert.equal(execution?.status, fixture.status, execution?.error ?? "");
        const storedRun = await db.visibilityRun.findUniqueOrThrow({
          where: { id: run.id },
        });
        assert.equal(storedRun.status, fixture.status);
        const detail = await getRun(run.id);
        assert.equal(detail?.status, fixture.status);
        assert.equal(detail?.analysisExecutions?.[0].status, fixture.status);
        assert.equal(detail?.analysisExecutions?.[0].events.length, 2);
        assert.equal(detail?.analysis?.claims[0].outcome, "Confirmed");
        assert.equal(detail?.analysis?.claims[0].verdict, "Supports");
        assert.equal(
          detail?.analysis?.claims[0].regionalPricing?.status,
          fixture.regionalStatus,
        );
        assert.equal(
          detail?.analysis?.providerAssessments?.[0].status,
          "analysed",
        );
        assert.equal(
          detail?.analysis?.providerAssessments?.[0].outcome,
          "Confirmed",
        );
        assert.equal(detail?.analysis?.error, null);
      }),
  );

test(
  "legacy completed USD results keep factual completion while displaying regional uncertainty",
  isolated,
  () =>
    withRun("Acme Pro costs USD 20 per month.", async (run, response) => {
      const legacy: Analysis = {
        model: "mock-legacy-analysis",
        summary: "The captured default pricing page supports the statement.",
        recommendations: [],
        usage,
        error: null,
        responseCoverage: [
          {
            responseId: response.id,
            provider: response.provider,
            status: "extracted",
            claimCount: 1,
          },
        ],
        claims: [
          {
            id: randomUUID(),
            text: response.text,
            mentions: [
              {
                responseId: response.id,
                provider: response.provider,
                prompt: response.prompt,
                quote: response.text,
                citedUrl: pricingUrl,
              },
            ],
            evidence: [
              {
                url: pricingUrl,
                quote: response.text,
                verdict: "Supports",
                verified: true,
              },
            ],
            outcome: "Confirmed",
            verdict: "Supports",
            override: null,
            needsUpdateUrls: [],
          },
        ],
      };
      await saveAnalysis(run.id, run.input as RunInput, legacy);
      const before = await db.visibilityRun.findUniqueOrThrow({
        where: { id: run.id },
      });
      const detail = await getRun(run.id);
      assert.equal(detail?.status, "completed");
      assert.equal(detail?.analysis?.claims[0].outcome, "Confirmed");
      assert.equal(
        detail?.analysis?.providerAssessments?.[0].status,
        "analysed",
      );
      assert.equal(
        detail?.analysis?.providerAssessments?.[0].outcome,
        "Confirmed",
      );
      assert.equal(
        detail?.analysis?.claims[0].regionalPricing?.status,
        "incomplete",
      );
      assert.equal(detail?.analysis?.error, null);
      assert.equal(
        (await listRuns(run.projectId)).find((item) => item.id === run.id)
          ?.status,
        "completed",
      );
      const afterRead = await db.visibilityRun.findUniqueOrThrow({
        where: { id: run.id },
      });
      assert.equal(afterRead.status, "completed");
      assert.deepEqual(afterRead.analysis, before.analysis);
      assert.equal(afterRead.updatedAt.getTime(), before.updatedAt.getTime());
      const storedClaim = await db.visibilityClaim.findFirstOrThrow({
        where: { runId: run.id },
      });
      assert.equal(
        Object.hasOwn(storedClaim.data as object, "regionalPricing"),
        false,
      );
    }),
);

test(
  "saved regional notices and provider flags reflect current claim classification without rewriting execution history",
  isolated,
  () => {
    const price = "In the Netherlands, Acme Pro costs EUR 20 per month.";
    const availability = "Acme stopped serving its free tier in June 2026.";
    const vat =
      "The listing does not state whether the displayed price includes VAT.";
    const freeOffer = "Acme has a free starting option with basic limits.";
    return withRun(
      [price, availability, vat, freeOffer].join(" "),
      async (run, response) => {
        const notice =
          "Website evidence review used bounded page excerpts. 1 pricing claim has verified regional evidence for Netherlands in EUR. 3 pricing claims still need regional verification.";
        const claims: Analysis["claims"] = [
          price,
          availability,
          vat,
          freeOffer,
        ].map((text) => {
          const evidence: Analysis["claims"][number]["evidence"] =
            text === price
              ? [
                  {
                    url: pricingUrl,
                    quote: price,
                    verdict: "Supports",
                    verified: true,
                  },
                ]
              : [];
          const regionalPricing: NonNullable<
            Analysis["claims"][number]["regionalPricing"]
          > = {
            status: text === price ? "verified" : "incomplete",
            reason:
              text === price
                ? "The page establishes the local monthly offer."
                : "Regional pricing could not be verified.",
            evidence,
          };
          return {
            id: randomUUID(),
            text,
            evidence,
            regionalPricing,
            mentions: [
              {
                responseId: response.id,
                provider: response.provider,
                prompt: response.prompt,
                quote: text,
                citedUrl: pricingUrl,
              },
            ],
            outcome: text === price ? "Confirmed" : "Inconclusive",
            verdict: text === price ? "Supports" : "Nothing relevant",
            override: null,
            needsUpdateUrls: [],
            providerAssessments: [
              {
                provider: response.provider,
                outcome: text === price ? "Confirmed" : "Inconclusive",
                verdict: text === price ? "Supports" : "Nothing relevant",
                evidence,
                regionalPricing,
              },
            ],
          };
        });
        const saved: Analysis = {
          model: "mock-saved-analysis",
          summary:
            "The local paid price is verified; other evidence is incomplete.",
          recommendations: [],
          usage,
          error: notice,
          claims,
          responseCoverage: [
            {
              responseId: response.id,
              provider: response.provider,
              status: "extracted",
              claimCount: claims.length,
            },
          ],
        };
        const execution = await queueAnalysis(run.id, true);
        await db.analysisExecution.update({
          where: { id: execution.id },
          data: { status: "running" },
        });
        await saveAnalysis(run.id, run.input as RunInput, saved, {
          executionId: execution.id,
          snapshots: [extractSnapshot(`<main>${price}</main>`, pricingUrl)],
          completion: {
            status: "partial",
            runStatus: "partial",
            completedAt: new Date(),
            durationMs: 1,
            analysisDurationMs: 1,
            events: [],
          },
        });
        const before = await db.analysisExecution.findUniqueOrThrow({
          where: { id: execution.id },
        });
        const detail = await getRun(run.id);
        assert.equal(detail?.status, "partial");
        for (const text of [availability, vat]) {
          const claim: Analysis["claims"][number] | undefined =
            detail?.analysis?.claims.find((item) => item.text === text);
          assert.equal(claim?.regionalPricing?.status, "not-applicable");
          assert.equal(
            claim?.providerAssessments?.[0].regionalPricing?.status,
            "not-applicable",
          );
        }
        assert.equal(
          detail?.analysis?.claims.find((claim) => claim.text === price)
            ?.regionalPricing?.status,
          "verified",
        );
        assert.equal(
          detail?.analysis?.claims.find((claim) => claim.text === freeOffer)
            ?.regionalPricing?.status,
          "incomplete",
        );
        for (const message of [
          detail?.error,
          detail?.analysis?.error,
          detail?.analysisExecutions?.[0].error,
        ]) {
          assert.match(
            message ?? "",
            /Website evidence review used bounded page excerpts/,
          );
          assert.doesNotMatch(message ?? "", /1 pricing claim has verified/);
          assert.doesNotMatch(message ?? "", /incomplete for: ChatGPT/);
          assert.doesNotMatch(message ?? "", /3 pricing claims/);
        }
        const after = await db.analysisExecution.findUniqueOrThrow({
          where: { id: execution.id },
        });
        assert.deepEqual(after, before);
        const storedRun = await db.visibilityRun.findUniqueOrThrow({
          where: { id: run.id },
        });
        assert.equal(storedRun.error, notice);
        assert.deepEqual(storedRun.analysis, saved);
      },
    );
  },
);

test(
  "historical regional-only partial statuses complete on read while raw execution history remains unchanged",
  isolated,
  () =>
    withRun("Acme Pro costs USD 20 per month.", async (run, response) => {
      const text = response.text;
      const model = pricingModel(text);
      const queued = await queueAnalysis(run.id, true);
      const finished = await executeAnalysis(queued.id, {
        collectSnapshots: async () => [
          extractSnapshot(`<main>${text}</main>`, pricingUrl),
        ],
        analyseRun: (input, responses, pages, _getModel, onStep) =>
          analyseRun(
            input,
            responses,
            pages,
            async () => ({ model, modelId: "mock-analysis" }),
            onStep,
          ),
      });
      assert.ok(finished?.analysis);
      const notice =
        "Regional pricing analysis is incomplete. Pricing for Netherlands in EUR has not been verified from captured brand-page evidence. A supported general price does not establish the requested regional price.";
      const legacy = { ...(finished.analysis as Analysis), error: notice };
      await db.analysisExecution.update({
        where: { id: queued.id },
        data: {
          status: "partial",
          error: notice,
          analysis: JSON.parse(JSON.stringify(legacy)),
        },
      });
      await db.visibilityRun.update({
        where: { id: run.id },
        data: {
          status: "partial",
          error: notice,
          analysis: JSON.parse(JSON.stringify(legacy)),
        },
      });
      const before = await db.analysisExecution.findUniqueOrThrow({
        where: { id: queued.id },
      });
      const detail = await getRun(run.id);
      assert.equal(detail?.status, "completed");
      assert.equal(detail?.analysisExecutions?.[0].status, "completed");
      assert.equal(
        detail?.analysis?.providerAssessments?.[0].status,
        "analysed",
      );
      assert.equal(
        detail?.analysis?.claims[0].regionalPricing?.status,
        "incomplete",
      );
      assert.equal(detail?.error, null);
      assert.equal(detail?.analysis?.error, null);
      assert.equal(detail?.analysisExecutions?.[0].error, null);
      assert.equal((await listRuns(run.projectId))[0].status, "completed");
      assert.deepEqual(
        await db.analysisExecution.findUniqueOrThrow({
          where: { id: queued.id },
        }),
        before,
      );
      const raw = await db.visibilityRun.findUniqueOrThrow({
        where: { id: run.id },
      });
      assert.equal(raw.status, "partial");
      assert.equal(raw.error, notice);
      await db.analysisExecution.update({
        where: { id: queued.id },
        data: { pageCount: 2, successfulPageCount: 1 },
      });
      assert.equal((await getRun(run.id))?.status, "partial");
      assert.equal((await listRuns(run.projectId))[0].status, "partial");
    }),
);
