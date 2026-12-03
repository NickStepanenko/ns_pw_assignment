import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { getPrisma } from "../../src/lib/prisma";
import { createProject } from "../../src/features/visibility/projects";
import {
  createRun,
  getRun,
  saveResponse,
  toJson,
} from "../../src/features/visibility/repository";
import {
  executeAnalysis,
  queueAnalysis,
  recoverInterruptedAnalyses,
} from "../../src/features/visibility/analysis-execution";
import type {
  Analysis,
  AnalysisStep,
  PageSnapshot,
  ProviderResponse,
} from "../../src/features/visibility/types";

const usage = {
  inputTokens: 10,
  outputTokens: 20,
  textOutputTokens: 15,
  reasoningTokens: 5,
  totalTokens: 30,
  estimatedCost: 0.001,
};
const step: AnalysisStep = {
  stage: "claim-extraction",
  startedAt: "2026-12-03T17:00:00Z",
  durationMs: 42,
  status: "succeeded",
  usage,
};
const snapshot: PageSnapshot = {
  url: "https://example.com/",
  fetchedAt: new Date().toISOString(),
  status: "succeeded",
  error: null,
  title: "Recovery test",
  description: "",
  headings: [],
  text: "Recovery test supports PDF files.",
  structuredData: [],
  canonicalUrl: null,
  openGraph: {},
  descriptions: [],
  internalLinks: [],
  robots: [],
};

function result(response: ProviderResponse, summary: string): Analysis {
  return {
    summary,
    recommendations: [],
    error: null,
    model: "mock-analysis",
    usage,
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
        text: snapshot.text,
        mentions: [
          {
            responseId: response.id,
            provider: response.provider,
            prompt: response.prompt,
            quote: snapshot.text,
            citedUrl: null,
          },
        ],
        evidence: [
          {
            url: snapshot.url,
            quote: snapshot.text,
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
}

for (const lateResult of ["success", "failure"] as const)
  test(`recovery blocks late ${lateResult} from publishing or clearing a replacement analysis`, async () => {
    const db = getPrisma();
    const project = await createProject({
      brandName: "Recovery test",
      brandUrl: snapshot.url,
    });
    let releaseOld = () => {};
    let oldWork: ReturnType<typeof executeAnalysis> | undefined;
    try {
      const run = await createRun({
        projectId: project.id,
        prompts: ["Describe support"],
        providers: ["chatgpt"],
      });
      const response: ProviderResponse = {
        id: randomUUID(),
        provider: "chatgpt",
        prompt: "Describe support",
        model: "mock",
        status: "succeeded",
        text: snapshot.text,
        citations: [],
        sources: [],
        durationMs: 42,
        usage,
        error: null,
        searchEnabled: true,
      };
      await saveResponse(run.id, response);
      await db.visibilityRun.update({
        where: { id: run.id },
        data: { status: "running" },
      });
      const first = await queueAnalysis(run.id, false, true);
      let markEntered = () => {};
      const entered = new Promise<void>((resolve) => {
        markEntered = resolve;
      });
      const blocked = new Promise<void>((resolve) => {
        releaseOld = resolve;
      });
      oldWork = executeAnalysis(first.id, {
        collectSnapshots: async () => [snapshot],
        analyseRun: async (_input, _responses, _snapshots, _model, onStep) => {
          onStep?.(step);
          markEntered();
          await blocked;
          if (lateResult === "failure") throw new Error("Mock late failure");
          return result(response, "Stale result must never become current.");
        },
      });
      await entered;
      await db.analysisExecution.update({
        where: { id: first.id },
        data: {
          updatedAt: new Date(Date.now() - 180_000),
          events: toJson([step]),
        },
      });
      await recoverInterruptedAnalyses();
      const recovered = await db.analysisExecution.findUniqueOrThrow({
        where: { id: first.id },
      });
      assert.equal(recovered.status, "failed");
      assert.equal((recovered.usage as typeof usage).totalTokens, 30);
      const recoveredRun = await getRun(run.id);
      assert.equal(recoveredRun?.status, "partial");
      assert.equal(recoveredRun?.analysisStatus, null);
      const replacement = await queueAnalysis(run.id, true);
      releaseOld();
      await oldWork;
      assert.equal((await getRun(run.id))?.analysisStatus, "queued");
      assert.equal((await getRun(run.id))?.selectedExecutionId, null);
      assert.equal(
        await db.visibilityClaim.count({ where: { runId: run.id } }),
        0,
      );
      assert.equal(
        (
          await db.analysisExecution.findUniqueOrThrow({
            where: { id: first.id },
          })
        ).status,
        "failed",
      );
      assert.equal(
        (
          await db.analysisExecution.findUniqueOrThrow({
            where: { id: replacement.id },
          })
        ).status,
        "queued",
      );
      await executeAnalysis(replacement.id, {
        collectSnapshots: async () => [snapshot],
        analyseRun: async () =>
          result(response, "Replacement analysis is current."),
      });
      const completed = await getRun(run.id);
      assert.equal(completed?.selectedExecutionId, replacement.id);
      assert.equal(completed?.analysisStatus, null);
      assert.equal(
        completed?.analysis?.summary,
        "Replacement analysis is current.",
      );
      assert.equal(completed?.analysis?.claims.length, 1);
      assert.equal((await getRun(run.id, first.id))?.analysis, null);
      // A terminal publication releases the queue slot and must not clear a
      // subsequent queue even when the previous worker is called again.
      const next = await queueAnalysis(run.id, false);
      assert.equal(await executeAnalysis(replacement.id), null);
      assert.equal((await getRun(run.id))?.analysisStatus, "queued");
      assert.equal(
        (
          await db.analysisExecution.findUniqueOrThrow({
            where: { id: next.id },
          })
        ).status,
        "queued",
      );
    } finally {
      releaseOld();
      await oldWork?.catch(() => undefined);
      await db.visibilityRun.deleteMany({ where: { projectId: project.id } });
      await db.visibilityProject.delete({ where: { id: project.id } });
      await db.$disconnect();
    }
  });

test("failed analyses retain recorded step usage while unknown totals stay unknown", async () => {
  const db = getPrisma();
  const project = await createProject({
    brandName: "Recovery test",
    brandUrl: snapshot.url,
  });
  try {
    const run = await createRun({
      projectId: project.id,
      prompts: ["Describe support"],
      providers: ["chatgpt"],
    });
    const response: ProviderResponse = {
      id: randomUUID(),
      provider: "chatgpt",
      prompt: "Describe support",
      model: "mock",
      status: "succeeded",
      text: snapshot.text,
      citations: [],
      durationMs: 42,
      usage,
      error: null,
      searchEnabled: true,
    };
    await saveResponse(run.id, response);
    await db.visibilityRun.update({
      where: { id: run.id },
      data: { status: "completed" },
    });
    const execution = await queueAnalysis(run.id, true);
    await executeAnalysis(execution.id, {
      collectSnapshots: async () => [snapshot],
      analyseRun: async (_input, _responses, _snapshots, _model, onStep) => {
        onStep?.(step);
        onStep?.({
          ...step,
          stage: "evidence-review",
          usage: {
            ...usage,
            textOutputTokens: undefined,
            reasoningTokens: 0,
            totalTokens: null,
            estimatedCost: null,
          },
        });
        throw new Error("Mock exception after recorded steps");
      },
    });
    const failed = await db.analysisExecution.findUniqueOrThrow({
      where: { id: execution.id },
    });
    const totals = failed.usage as typeof usage;
    assert.equal(failed.status, "failed");
    assert.equal(totals.inputTokens, 20);
    assert.equal(totals.outputTokens, 40);
    assert.equal(totals.textOutputTokens, null);
    assert.equal(totals.reasoningTokens, 5);
    assert.equal(totals.totalTokens, null);
    assert.equal(totals.estimatedCost, null);
    assert.equal(failed.pageCount, 1);
    assert.notEqual(failed.durationMs, null);
    assert.equal((await getRun(run.id))?.analysisStatus, null);
  } finally {
    await db.visibilityRun.deleteMany({ where: { projectId: project.id } });
    await db.visibilityProject.delete({ where: { id: project.id } });
    await db.$disconnect();
  }
});
