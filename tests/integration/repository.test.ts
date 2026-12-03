import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { test } from "node:test";
import { getPrisma } from "../../src/lib/prisma";
import { scopeResponse } from "../../src/features/visibility/evidence-scope";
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
      project: {
        create: { brandName: input.brandName, brandUrl: input.brandUrl },
      },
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
      sources: [
        {
          id: "1",
          marker: "[web:1]",
          title: "Brand details",
          url: `${input.brandUrl}/#details`,
        },
        {
          id: "12",
          marker: "[web:12]",
          title: "Another reference to the same page",
          url: `${input.brandUrl}/#details`,
        },
        {
          id: "2",
          marker: "[web:2]",
          title: "External review",
          url: "https://third-party.example/review",
        },
      ],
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
    await saveResponse(run.id, scopeResponse(response, input.brandUrl));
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
      ignoredReferences: [
        {
          kind: "evidence",
          reason: "Quoted text was not found in the captured page.",
          url: input.brandUrl,
          quote: "An unmatched quotation.",
        },
      ],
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
    const savedResponse = result?.responses.find(
      (item) => item.id === response.id,
    );
    assert.deepEqual(savedResponse?.sources, response.sources);
    assert.deepEqual(savedResponse?.citations, [`${input.brandUrl}/`]);
    assert.deepEqual(
      (
        (
          await db.providerResult.findUniqueOrThrow({
            where: { id: response.id },
          })
        ).data as ProviderResponse
      ).sources,
      response.sources,
    );
    assert.equal(
      result?.responses.filter((item) => item.status === "succeeded").length,
      1,
    );
    assert.equal(result?.snapshots[0].text, quote);
    assert.deepEqual(
      result?.analysis?.ignoredReferences,
      analysis.ignoredReferences,
    );
    assert.deepEqual(
      result?.analysis?.responseCoverage,
      analysis.responseCoverage,
    );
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

    // Older runs can contain third-party evidence. Scope reads without changing
    // the saved provider output or deleting evidence from the original run.
    const externalUrl = "https://third-party.example/article";
    await saveResponse(run.id, {
      ...response,
      citations: [input.brandUrl, externalUrl, `${input.brandUrl}/#duplicate`],
    });
    await db.websiteSnapshot.create({
      data: {
        runId: run.id,
        url: externalUrl,
        urlHash: createHash("sha256").update(externalUrl).digest("hex"),
        data: toJson({ ...snapshot, url: externalUrl }),
      },
    });
    await db.visibilityClaim.update({
      where: { id: claimId },
      data: {
        override: "accurate",
        data: toJson({
          ...analysis.claims[0],
          mentions: [
            { ...analysis.claims[0].mentions[0], citedUrl: externalUrl },
          ],
          evidence: [{ ...analysis.claims[0].evidence[0], url: externalUrl }],
        }),
      },
    });
    const scoped = await getRun(run.id);
    assert.deepEqual(
      scoped?.responses.find((item) => item.id === response.id)?.citations,
      [`${input.brandUrl}/`],
    );
    assert.equal(scoped?.snapshots.length, 1);
    assert.equal(scoped?.analysis?.claims[0].id, claimId);
    assert.equal(scoped?.analysis?.claims[0].override, "accurate");
    assert.equal(scoped?.analysis?.claims[0].mentions[0].citedUrl, null);
    assert.deepEqual(scoped?.analysis?.claims[0].evidence, []);
    assert.equal(scoped?.analysis?.claims[0].verdict, "Nothing relevant");
    assert.equal(scoped?.analysis?.summary, "");
    assert.match(scoped?.analysis?.error ?? "", /third-party evidence/);
    assert.equal(
      await db.websiteSnapshot.count({ where: { runId: run.id } }),
      2,
    );
    const stored = await db.providerResult.findUniqueOrThrow({
      where: { id: response.id },
    });
    assert.ok(
      (stored.data as ProviderResponse).citations.includes(externalUrl),
    );
  } finally {
    await db.visibilityRun.delete({ where: { id: run.id } });
    await db.visibilityProject.delete({ where: { id: run.projectId } });
    await db.$disconnect();
  }
});
