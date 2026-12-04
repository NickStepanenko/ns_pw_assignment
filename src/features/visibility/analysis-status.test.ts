import assert from "node:assert/strict";
import test from "node:test";
import { isRegionalOnlyPartial } from "./analysis-status";
import type { AnalysisStep, RunInput } from "./types";

const notice =
  "Regional pricing analysis is incomplete. Pricing for Netherlands in EUR has not been verified from captured brand-page evidence. A supported general price does not establish the requested regional price.";
const input: Pick<RunInput, "providers" | "prompts"> = {
  providers: ["chatgpt"],
  prompts: ["What does it cost?"],
};
const complete = {
  status: "partial",
  error: notice,
  analysis: {
    error: notice,
    responseCoverage: [
      {
        responseId: "answer",
        provider: "chatgpt" as const,
        status: "extracted" as const,
        claimCount: 1,
      },
    ],
  },
  pageCount: 1,
  successfulPageCount: 1,
  input,
};
const step: AnalysisStep = {
  stage: "evidence-review",
  startedAt: "2026-12-04T00:00:00Z",
  durationMs: 1,
  status: "succeeded",
  usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2, estimatedCost: 0 },
};

test("regional-only legacy partial status can complete when saved coverage and fetches succeeded", () => {
  assert.equal(isRegionalOnlyPartial(complete), true);
  assert.equal(isRegionalOnlyPartial({ ...complete, events: [step] }), true);
  assert.equal(
    isRegionalOnlyPartial({
      ...complete,
      input: undefined,
      analysis: undefined,
      events: [step],
    }),
    true,
  );
});

test("regional-only status normalization preserves actual failures and uncertain history", () => {
  for (const changed of [
    { status: "queued" },
    { status: "running" },
    { status: "failed" },
    { error: `${notice} Website fetch failed.` },
    {
      analysis: {
        ...complete.analysis,
        error: `${notice} Evidence review failed (HTTP 400).`,
      },
    },
    {
      analysis: {
        ...complete.analysis,
        responseCoverage: [
          {
            ...complete.analysis.responseCoverage[0],
            status: "incomplete" as const,
          },
        ],
      },
    },
    { analysis: { ...complete.analysis, responseCoverage: [] } },
    { analysis: { error: notice } },
    { input: { ...input, prompts: ["One?", "Two?"] } },
    { successfulPageCount: 0 },
    { pageCount: 0, successfulPageCount: 0 },
    { events: [{ ...step, status: "failed" as const }] },
    { error: null, analysis: { ...complete.analysis, error: null } },
  ])
    assert.equal(
      isRegionalOnlyPartial({ ...complete, ...changed }),
      false,
      JSON.stringify(changed),
    );
  assert.equal(
    isRegionalOnlyPartial({
      ...complete,
      input: undefined,
      analysis: undefined,
      events: [],
    }),
    false,
  );
});
