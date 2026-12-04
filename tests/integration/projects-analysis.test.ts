import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { getPrisma } from "../../src/lib/prisma";
import { PATCH as patchClaim } from "../../src/app/api/claims/[id]/route";
import {
  getClaimScore,
  getProviderScores,
} from "../../src/features/visibility/scoring";
import {
  archiveProject,
  createProject,
  listProjects,
} from "../../src/features/visibility/projects";
import {
  createRun,
  getRun,
  listRuns,
  saveResponse,
} from "../../src/features/visibility/repository";
import {
  executeAnalysis,
  queueAnalysis,
  recoverInterruptedAnalyses,
} from "../../src/features/visibility/analysis-execution";
import type {
  Analysis,
  Claim,
  PageSnapshot,
  ProviderResponse,
} from "../../src/features/visibility/types";

test("projects isolate runs, archival preserves history, and analysis executions retain evidence, metrics and overrides", async () => {
  const db = getPrisma();
  const project = await createProject({
    brandName: "Acme",
    brandUrl: "https://example.com/",
  });
  const other = await createProject({
    brandName: "Other test brand",
    brandUrl: "https://other.example/",
  });
  try {
    const run = await createRun({
      projectId: project.id,
      prompts: ["Describe Acme"],
      providers: ["chatgpt"],
    });
    const otherRun = await createRun({
      projectId: other.id,
      prompts: ["Describe Other"],
      providers: ["chatgpt"],
    });
    assert.deepEqual(
      (await listRuns(project.id)).map((value) => value.id),
      [run.id],
    );
    assert.equal(run.brandName, "Acme");
    assert.equal(
      (await listProjects()).find((value) => value.id === project.id)?.runCount,
      1,
    );
    await assert.rejects(
      () => queueAnalysis(run.id, true),
      /Wait for this run/,
    );
    await db.visibilityRun.update({
      where: { id: run.id },
      data: { status: "completed" },
    });
    const usage = {
      inputTokens: 10,
      outputTokens: 20,
      totalTokens: 30,
      estimatedCost: 0.001,
    };
    const response: ProviderResponse = {
      id: randomUUID(),
      provider: "chatgpt",
      prompt: "Describe Acme",
      model: "mock",
      status: "succeeded",
      text: "Acme supports PDF files. https://example.com/docs",
      citations: [],
      sources: [],
      durationMs: 42,
      usage,
      error: null,
      searchEnabled: true,
    };
    await saveResponse(run.id, response);
    assert.equal(
      (await getRun(run.id))?.responses[0].brandMentions?.nameCount,
      1,
    );
    assert.equal(
      (await getRun(run.id))?.responses[0].brandMentions?.websiteCount,
      1,
    );
    const attempts = await Promise.allSettled([
      queueAnalysis(run.id, true),
      queueAnalysis(run.id, false),
    ]);
    assert.equal(
      attempts.filter((result) => result.status === "fulfilled").length,
      1,
    );
    const first = attempts.find((result) => result.status === "fulfilled")!;
    assert.equal(first.status, "fulfilled");
    const firstId = first.value.id;
    const snapshot: PageSnapshot = {
      url: "https://example.com/",
      fetchedAt: new Date().toISOString(),
      status: "succeeded",
      error: null,
      title: "Acme",
      description: "",
      headings: [],
      text: "Acme supports PDF files.",
      structuredData: [],
      canonicalUrl: null,
      openGraph: {},
      descriptions: [],
      internalLinks: [],
      robots: [],
      depth: 0,
    };
    const analysis: Analysis = {
      model: "mock-analysis",
      summary: "Saved evidence supports the claim.",
      recommendations: [],
      error: null,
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
          text: "Acme supports PDF files.",
          mentions: [
            {
              responseId: response.id,
              provider: response.provider,
              prompt: response.prompt,
              quote: "Acme supports PDF files.",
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
    const fetchedModes: boolean[] = [];
    const dependencies: NonNullable<Parameters<typeof executeAnalysis>[1]> = {
      collectSnapshots: async (_urls, _brand, options) => {
        fetchedModes.push(options?.includeInternalLinks ?? false);
        return [snapshot];
      },
      analyseRun: async (_input, _responses, _snapshots, _model, onStep) => {
        onStep?.({
          stage: "evidence-review",
          startedAt: new Date().toISOString(),
          durationMs: 10,
          status: "succeeded",
          usage,
        });
        return analysis;
      },
    };
    await executeAnalysis(firstId, dependencies);
    const initial = await getRun(run.id);
    assert.equal(initial?.analysisExecutions?.[0].usage.totalTokens, 30);
    assert.equal(initial?.analysisExecutions?.[0].events.length, 1);
    assert.notEqual(initial?.analysisExecutions?.[0].durationMs, null);
    assert.equal(initial?.selectedExecutionId, firstId);
    const originalClaim = initial!.analysis!.claims[0].id;
    const reviewClaim = async (id: string, override: Claim["override"]) => {
      const result = await patchClaim(
        new Request(`http://localhost/api/claims/${id}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://localhost",
          },
          body: JSON.stringify({ override }),
        }),
        { params: Promise.resolve({ id }) },
      );
      assert.equal(result.status, 200);
      assert.deepEqual(await result.json(), { ok: true });
    };
    const assertReview = async (
      executionId: string | undefined,
      override: Claim["override"],
      expectedScore: number,
    ) => {
      // Reload through the repository, as a refresh or history selection does.
      const detail = await getRun(run.id, executionId);
      const claim = detail!.analysis!.claims[0];
      assert.equal(claim.override, override);
      assert.equal(getClaimScore(claim), expectedScore);
      assert.equal(
        getProviderScores(detail!.analysis!.claims, detail!.responses)[0].score,
        expectedScore,
      );
      // A manual score review must not rewrite the model's evidence verdicts.
      assert.equal(claim.verdict, "Supports");
      assert.equal(claim.evidence[0].verdict, "Supports");
    };
    await reviewClaim(originalClaim, "inaccurate");
    await assertReview(undefined, "inaccurate", 0);
    await reviewClaim(originalClaim, "accurate");
    await assertReview(undefined, "accurate", 100);
    await reviewClaim(originalClaim, null);
    await assertReview(undefined, null, 100);
    await reviewClaim(originalClaim, "inaccurate");
    const second = await queueAnalysis(
      run.id,
      !first.value.includeInternalLinks,
    );
    await executeAnalysis(second.id, dependencies);
    assert.deepEqual(fetchedModes, [
      first.value.includeInternalLinks,
      !first.value.includeInternalLinks,
    ]);
    const latest = await getRun(run.id);
    assert.equal(latest?.selectedExecutionId, second.id);
    assert.notEqual(latest?.analysis?.claims[0].id, originalClaim);
    const historical = await getRun(run.id, firstId);
    assert.equal(historical?.analysis?.claims[0].override, "inaccurate");
    assert.equal(historical?.analysis?.claims[0].id, originalClaim);
    assert.equal(historical?.snapshots[0].text, snapshot.text);
    assert.equal(historical?.analysisExecutions?.length, 2);
    await reviewClaim(originalClaim, "accurate");
    await assertReview(firstId, "accurate", 100);
    await assertReview(undefined, null, 100);
    await reviewClaim(originalClaim, null);
    await assertReview(firstId, null, 100);
    await assertReview(undefined, null, 100);
    await reviewClaim(originalClaim, "inaccurate");
    await assertReview(firstId, "inaccurate", 0);
    await assertReview(undefined, null, 100);
    await assert.rejects(
      () => getRun(otherRun.id, firstId),
      /not found for this run/,
    );
    await archiveProject(project.id, true);
    await assert.rejects(
      () =>
        createRun({
          projectId: project.id,
          prompts: ["x"],
          providers: ["chatgpt"],
        }),
      /Restore this project/,
    );
    await assert.rejects(
      () => queueAnalysis(run.id, true),
      /Restore this project/,
    );
    assert.equal(
      (await getRun(run.id, firstId))?.analysis?.claims[0].override,
      "inaccurate",
    );
    await archiveProject(project.id, false);
    const interrupted = await queueAnalysis(run.id, true);
    await db.analysisExecution.update({
      where: { id: interrupted.id },
      data: { status: "running", updatedAt: new Date(Date.now() - 180_000) },
    });
    await recoverInterruptedAnalyses();
    assert.equal(
      (
        await db.analysisExecution.findUniqueOrThrow({
          where: { id: interrupted.id },
        })
      ).status,
      "failed",
    );
    assert.equal((await getRun(run.id))?.analysisStatus, null);
    assert.equal((await getRun(run.id))?.selectedExecutionId, second.id);
    assert.equal((await getRun(run.id))?.responses.length, 1);
  } finally {
    await db.visibilityRun.deleteMany({
      where: { projectId: { in: [project.id, other.id] } },
    });
    await db.visibilityProject.deleteMany({
      where: { id: { in: [project.id, other.id] } },
    });
    await db.$disconnect();
  }
});
