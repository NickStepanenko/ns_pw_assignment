import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { test } from "node:test";
import { getPrisma } from "../../src/lib/prisma";
import {
  getRun,
  saveAnalysis,
  saveResponse,
  toJson,
} from "../../src/features/visibility/repository";
import type {
  Analysis,
  ProviderResponse,
  RunInput,
} from "../../src/features/visibility/types";

test("PostgreSQL persists responses, long evidence, snapshots, claims and overrides independently", async () => {
  const db = getPrisma();
  const input: RunInput = {
    brandName: "Integration test",
    brandUrl: "https://example.com",
    prompts: ["Describe the brand"],
    providers: ["chatgpt", "gemini"],
  };
  const run = await db.visibilityRun.create({
    data: {
      brandName: input.brandName,
      brandUrl: input.brandUrl,
      input: toJson(input),
      status: "completed",
    },
  });
  try {
    const quote = "This is a factual statement. ".repeat(130);
    const response: ProviderResponse = {
      id: randomUUID(),
      provider: "chatgpt",
      prompt: input.prompts[0],
      model: "mock-model",
      status: "succeeded",
      text: quote,
      citations: [input.brandUrl],
      durationMs: 42,
      usage: {
        inputTokens: 10,
        outputTokens: 20,
        totalTokens: 30,
        estimatedCost: null,
      },
      error: null,
      searchEnabled: true,
    };
    await saveResponse(run.id, response);
    await saveResponse(run.id, {
      ...response,
      id: randomUUID(),
      provider: "gemini",
      status: "failed",
      text: "",
      error: "Mock provider failure",
    });
    const analysis: Analysis = {
      summary: "Mock integration analysis",
      recommendations: [],
      usage: response.usage,
      model: "mock-model",
      error: null,
      claims: [
        {
          id: randomUUID(),
          text: "A factual statement",
          mentions: [
            {
              responseId: response.id,
              provider: response.provider,
              prompt: response.prompt,
              quote,
              citedUrl: input.brandUrl,
            },
          ],
          evidence: [
            { url: input.brandUrl, quote, verdict: "Supports", verified: true },
          ],
          outcome: "Confirmed",
          verdict: "Supports",
          override: null,
          needsUpdateUrls: [],
        },
      ],
    };
    await saveAnalysis(run.id, input, analysis);
    const snapshot = {
      url: input.brandUrl,
      fetchedAt: new Date().toISOString(),
      status: "succeeded",
      error: null,
      title: "Test",
      description: "",
      headings: [],
      text: quote,
      structuredData: [],
      canonicalUrl: null,
      openGraph: {},
      descriptions: [],
      internalLinks: [],
      robots: [],
    };
    await db.websiteSnapshot.create({
      data: {
        runId: run.id,
        url: input.brandUrl,
        urlHash: createHash("sha256").update(input.brandUrl).digest("hex"),
        data: toJson(snapshot),
      },
    });
    const result = await getRun(run.id);
    assert.equal(result?.responses.length, 2);
    assert.equal(
      result?.responses.filter((item) => item.status === "succeeded").length,
      1,
    );
    assert.equal(result?.snapshots[0].text, quote);
    const claimId = result!.analysis!.claims[0].id;
    assert.equal(await db.claimMention.count({ where: { claimId } }), 1);
    await db.visibilityClaim.update({
      where: { id: claimId },
      data: { override: "inaccurate" },
    });
    assert.equal(
      (await getRun(run.id))?.analysis?.claims[0].override,
      "inaccurate",
    );
    await db.visibilityClaim.update({
      where: { id: claimId },
      data: { override: null },
    });
    assert.equal((await getRun(run.id))?.analysis?.claims[0].override, null);
  } finally {
    await db.visibilityRun.delete({ where: { id: run.id } });
    await db.$disconnect();
  }
});
