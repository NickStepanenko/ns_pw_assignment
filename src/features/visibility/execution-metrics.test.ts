import assert from "node:assert/strict";
import test from "node:test";
import { summarizeAnalysisStages } from "./execution-metrics";
import type { AnalysisStep, Usage } from "./types";

const usage: Usage = {
  inputTokens: 1_000,
  outputTokens: 200,
  totalTokens: 1_200,
  estimatedCost: 0.002,
};

function event(changes: Partial<AnalysisStep> = {}): AnalysisStep {
  return {
    stage: "claim-extraction",
    startedAt: "2026-12-03T18:00:00.000Z",
    durationMs: 10_000,
    status: "succeeded",
    usage,
    ...changes,
  };
}

test("stage summaries separate extraction and review and measure overlapping requests by elapsed time", () => {
  const summaries = summarizeAnalysisStages([
    event(),
    event({
      startedAt: "2026-12-03T18:00:05.000Z",
      durationMs: 10_000,
    }),
    event({
      stage: "evidence-review",
      startedAt: "2026-12-03T18:00:20.000Z",
      durationMs: 30_000,
      usage: { ...usage, estimatedCost: 0.02 },
    }),
  ]);
  assert.deepEqual(summaries, [
    {
      stage: "claim-extraction",
      requestCount: 2,
      succeededCount: 2,
      failedCount: 0,
      inputTokens: 2_000,
      outputTokens: 400,
      totalTokens: 2_400,
      estimatedCost: 0.004,
      knownCostSubtotal: 0.004,
      missingCostCount: 0,
      elapsedMs: 15_000,
    },
    {
      stage: "evidence-review",
      requestCount: 1,
      succeededCount: 1,
      failedCount: 0,
      inputTokens: 1_000,
      outputTokens: 200,
      totalTokens: 1_200,
      estimatedCost: 0.02,
      knownCostSubtotal: 0.02,
      missingCostCount: 0,
      elapsedMs: 30_000,
    },
  ]);
});

test("known failed-request charges remain included while missing usage prevents a complete total", () => {
  const [summary] = summarizeAnalysisStages([
    event({ status: "failed" }),
    event({
      usage: {
        inputTokens: 500,
        outputTokens: null,
        totalTokens: null,
        estimatedCost: null,
      },
    }),
  ]);
  assert.equal(summary.requestCount, 2);
  assert.equal(summary.succeededCount, 1);
  assert.equal(summary.failedCount, 1);
  assert.equal(summary.inputTokens, 1_500);
  assert.equal(summary.outputTokens, null);
  assert.equal(summary.totalTokens, null);
  assert.equal(summary.estimatedCost, null);
  assert.equal(summary.knownCostSubtotal, 0.002);
  assert.equal(summary.missingCostCount, 1);
});

test("unrecorded stages retain unknown metrics rather than inventing zero costs", () => {
  const summaries = summarizeAnalysisStages([]);
  assert.equal(summaries.length, 2);
  for (const summary of summaries) {
    assert.equal(summary.requestCount, 0);
    assert.equal(summary.succeededCount, 0);
    assert.equal(summary.failedCount, 0);
    assert.equal(summary.inputTokens, null);
    assert.equal(summary.outputTokens, null);
    assert.equal(summary.totalTokens, null);
    assert.equal(summary.estimatedCost, null);
    assert.equal(summary.knownCostSubtotal, null);
    assert.equal(summary.missingCostCount, 0);
    assert.equal(summary.elapsedMs, null);
  }
});

test("failed requests with entirely unknown usage have no known subtotal", () => {
  const [summary] = summarizeAnalysisStages([
    event({
      status: "failed",
      usage: {
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        estimatedCost: null,
      },
    }),
  ]);
  assert.equal(summary.estimatedCost, null);
  assert.equal(summary.knownCostSubtotal, null);
  assert.equal(summary.missingCostCount, 1);
  assert.equal(summary.inputTokens, null);
  assert.equal(summary.outputTokens, null);
  assert.equal(summary.totalTokens, null);
});

test("reported zero costs and token counts are preserved even in a partial subtotal", () => {
  const zero = event({
    durationMs: 0,
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedCost: 0,
    },
  });
  const [complete] = summarizeAnalysisStages([zero]);
  assert.equal(complete.inputTokens, 0);
  assert.equal(complete.outputTokens, 0);
  assert.equal(complete.totalTokens, 0);
  assert.equal(complete.estimatedCost, 0);
  assert.equal(complete.knownCostSubtotal, 0);
  assert.equal(complete.missingCostCount, 0);
  assert.equal(complete.elapsedMs, 0);
  const [partial] = summarizeAnalysisStages([
    zero,
    event({ usage: { ...usage, estimatedCost: null } }),
  ]);
  assert.equal(partial.estimatedCost, null);
  assert.equal(partial.knownCostSubtotal, 0);
  assert.equal(partial.missingCostCount, 1);
});

test("invalid numeric usage and timings are unavailable and do not contaminate known costs", () => {
  const [summary] = summarizeAnalysisStages([
    event(),
    event({
      startedAt: "invalid timestamp",
      usage: {
        inputTokens: Number.NaN,
        outputTokens: -1,
        totalTokens: Number.POSITIVE_INFINITY,
        estimatedCost: Number.NaN,
      },
    }),
  ]);
  assert.equal(summary.inputTokens, null);
  assert.equal(summary.outputTokens, null);
  assert.equal(summary.totalTokens, null);
  assert.equal(summary.estimatedCost, null);
  assert.equal(summary.knownCostSubtotal, 0.002);
  assert.equal(summary.missingCostCount, 1);
  assert.equal(summary.elapsedMs, null);
  for (const durationMs of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const [invalid] = summarizeAnalysisStages([event({ durationMs })]);
    assert.equal(invalid.elapsedMs, null);
  }
});
