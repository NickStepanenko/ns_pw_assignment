import { expect, test, type Page } from "@playwright/test";
import type {
  AnalysisExecution,
  Project,
  RunDetail,
  Usage,
} from "../../src/features/visibility/types";

const project: Project = {
  description: "",
  prompts: [],
  id: "execution-project",
  brandName: "Northstar",
  brandUrl: "https://northstar.example/",
  createdAt: "2026-12-03T10:00:00Z",
  archivedAt: null,
  runCount: 1,
};
const usage: Usage = {
  inputTokens: 200,
  outputTokens: 100,
  totalTokens: 300,
  estimatedCost: 0.001,
};
const executions: AnalysisExecution[] = [
  {
    id: "linked-execution",
    status: "completed",
    includeInternalLinks: true,
    createdAt: "2026-12-03T10:05:00Z",
    startedAt: "2026-12-03T10:05:01Z",
    completedAt: "2026-12-03T10:05:05Z",
    durationMs: 4000,
    fetchDurationMs: 1000,
    analysisDurationMs: 3000,
    usage,
    model: "analysis-test-model",
    error: null,
    pageCount: 4,
    successfulPageCount: 4,
    events: [
      {
        stage: "claim-extraction",
        responseId: "saved-response",
        provider: "gemini",
        startedAt: "2026-12-03T10:05:02Z",
        durationMs: 500,
        status: "succeeded",
        usage,
      },
    ],
  },
  {
    id: "direct-execution",
    status: "completed",
    includeInternalLinks: false,
    createdAt: "2026-12-03T10:00:00Z",
    startedAt: "2026-12-03T10:00:01Z",
    completedAt: "2026-12-03T10:00:03Z",
    durationMs: 2000,
    fetchDurationMs: 500,
    analysisDurationMs: 1500,
    usage: { ...usage, inputTokens: 100, outputTokens: 100, totalTokens: 200 },
    model: "analysis-test-model",
    error: null,
    pageCount: 1,
    successfulPageCount: 1,
    events: [],
  },
];
const run: RunDetail = {
  id: "execution-run",
  projectId: project.id,
  brandName: project.brandName,
  brandUrl: project.brandUrl,
  createdAt: "2026-12-03T10:00:00Z",
  status: "completed",
  providers: ["gemini"],
  prompts: ["Describe Northstar features."],
  providerDurationsMs: { gemini: 1000 },
  responses: [
    {
      id: "saved-response",
      provider: "gemini",
      prompt: "Describe Northstar features.",
      model: "gemini-test",
      status: "succeeded",
      text: "Northstar supports exporting documents.",
      citations: [],
      sources: [],
      durationMs: 1000,
      usage,
      error: null,
      searchEnabled: true,
    },
  ],
  snapshots: [],
  analysis: {
    summary: "Linked-page analysis summary.",
    recommendations: [],
    claims: [],
    usage,
    model: "analysis-test-model",
    error: null,
  },
  error: null,
  analysisExecutions: executions,
  selectedExecutionId: "linked-execution",
  analysisStatus: null,
};

async function mockExecutions(
  page: Page,
  savedExecutions: AnalysisExecution[] = executions,
) {
  const analysisRequests: unknown[] = [];
  let queued = false;
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/projects")
      return route.fulfill({ json: { projects: [project] } });
    if (url.pathname === "/api/providers")
      return route.fulfill({
        json: {
          providers: [
            {
              id: "gemini",
              configured: true,
              model: "gemini-test",
              route: "Test adapter",
              search: true,
              batch: false,
              note: "Mock provider",
            },
          ],
        },
      });
    if (
      url.pathname.endsWith("/analyses") &&
      route.request().method() === "POST"
    ) {
      analysisRequests.push(route.request().postDataJSON());
      queued = true;
      return route.fulfill({ status: 202, json: { id: "queued-execution" } });
    }
    const detail: RunDetail = {
      ...run,
      analysisStatus: queued ? "queued" : null,
      analysisExecutions: queued
        ? [
            {
              ...savedExecutions[1],
              id: "queued-execution",
              status: "queued",
              createdAt: "2026-12-03T10:10:00Z",
              startedAt: null,
              completedAt: null,
              durationMs: null,
              fetchDurationMs: null,
              analysisDurationMs: null,
              usage: {
                inputTokens: null,
                outputTokens: null,
                totalTokens: null,
                estimatedCost: null,
              },
              pageCount: 0,
              successfulPageCount: 0,
            },
            ...savedExecutions,
          ]
        : savedExecutions,
    };
    if (url.pathname === "/api/runs")
      return route.fulfill({ json: { runs: [detail] } });
    const selected = url.searchParams.get("executionId");
    if (selected === "direct-execution") {
      detail.selectedExecutionId = selected;
      detail.analysis = {
        ...run.analysis!,
        summary: "Direct-page analysis summary.",
        usage: savedExecutions[1].usage,
      };
    }
    return route.fulfill({ json: detail });
  });
  await page.goto("/");
  await page.getByRole("tab", { name: /Analysis history/ }).click();
  return analysisRequests;
}

test("analysis history compares saved execution modes, durations and tokens and opens older results", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mockExecutions(page);
  const history = page.getByRole("tabpanel", { name: /Analysis history/ });
  await expect(
    history.getByText("Direct pages + one level of links", { exact: true }),
  ).toBeVisible();
  await expect(
    history.getByText("Direct pages only", { exact: true }),
  ).toBeVisible();
  await expect(history.getByText("4.0s", { exact: true })).toBeVisible();
  await expect(history.getByText("300", { exact: true })).toBeVisible();
  await history.getByRole("button", { name: "Expand row" }).first().click();
  await expect(
    history.getByText("analysis-test-model", { exact: true }),
  ).toBeVisible();
  await expect(
    history.getByText("Claim extraction", { exact: true }),
  ).toBeVisible();
  await expect(
    history
      .getByRole("region", { name: "Claim extraction costs" })
      .getByText("0.5s", { exact: true }),
  ).toBeVisible();
  await history.screenshot({
    path: "/private/tmp/ns-pw-analysis-history-desktop.png",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await history.screenshot({
    path: "/private/tmp/ns-pw-analysis-history-mobile.png",
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  const older = history
    .getByRole("row")
    .filter({ hasText: "Direct pages only" });
  await older
    .getByRole("button", { name: "View results", exact: true })
    .click();
  await page
    .getByRole("tab", { name: "Analysis & claims", exact: true })
    .click();
  await expect(
    page.getByText("Direct-page analysis summary.", { exact: true }),
  ).toBeVisible();
});

test("analysis can rerun saved responses without internal links and prevents a duplicate execution", async ({
  page,
}) => {
  const requests = await mockExecutions(page);
  const history = page.getByRole("tabpanel", { name: /Analysis history/ });
  await history
    .getByRole("checkbox", { name: "Include one level of internal links" })
    .uncheck();
  await history
    .getByRole("button", { name: "Analyse saved responses", exact: true })
    .click();
  await expect(
    history.getByRole("button", {
      name: "Analyse saved responses",
      exact: true,
    }),
  ).toBeDisabled();
  await expect(
    history.getByText(
      "Analysis is in progress. Its execution record updates automatically.",
      { exact: true },
    ),
  ).toBeVisible();
  expect(requests).toEqual([{ includeInternalLinks: false }]);
});

test("parallel review batches show independent results without duplicate row keys", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const browserErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });
  page.on("pageerror", (error) => browserErrors.push(error.message));
  const timeout = "Evidence review timed out after 180 seconds.";
  const batchExecution: AnalysisExecution = {
    ...executions[0],
    status: "partial",
    error: "One review batch could not be completed.",
    events: [
      ...executions[0].events,
      {
        stage: "evidence-review",
        batchIndex: 1,
        batchCount: 2,
        claimCount: 8,
        startedAt: "2026-12-03T10:05:03Z",
        durationMs: 1200,
        status: "succeeded",
        usage,
      },
      {
        stage: "evidence-review",
        batchIndex: 2,
        batchCount: 2,
        claimCount: 1,
        startedAt: "2026-12-03T10:05:03Z",
        durationMs: 180000,
        status: "failed",
        usage: {
          inputTokens: null,
          outputTokens: null,
          totalTokens: null,
          estimatedCost: null,
        },
        error: timeout,
      },
    ],
  };
  await mockExecutions(page, [batchExecution, executions[1]]);
  const history = page.getByRole("tabpanel", { name: /Analysis history/ });
  await history.getByRole("button", { name: "Expand row" }).first().click();
  const succeeded = history
    .getByRole("row")
    .filter({
      has: page.getByText("Batch 1 of 2 · 8 candidates", { exact: true }),
    })
    .last();
  const failed = history
    .getByRole("row")
    .filter({
      has: page.getByText("Batch 2 of 2 · 1 candidate", { exact: true }),
    })
    .last();
  await expect(succeeded.getByText("succeeded", { exact: true })).toBeVisible();
  await expect(succeeded.getByText("300", { exact: true })).toBeVisible();
  await expect(failed.getByText("failed", { exact: true })).toBeVisible();
  await expect(failed.getByText(timeout, { exact: true })).toBeVisible();
  await expect(
    history.getByText("Claim extraction", { exact: true }),
  ).toBeVisible();
  await history.screenshot({
    path: "/private/tmp/ns-pw-analysis-batches-desktop.png",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await history.screenshot({
    path: "/private/tmp/ns-pw-analysis-batches-mobile.png",
  });
  expect(browserErrors).toEqual([]);
});

test("analysis diagnostics separate reasoning from text without double-counting or inventing missing usage", async ({
  page,
}) => {
  const browserErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });
  page.on("pageerror", (error) => browserErrors.push(error.message));
  const detailedUsage: Usage = {
    inputTokens: 200,
    outputTokens: 8000,
    textOutputTokens: 2000,
    reasoningTokens: 6000,
    totalTokens: 8200,
    estimatedCost: 0.01605,
  };
  const partialUsage: Usage = {
    ...usage,
    reasoningTokens: 0,
  };
  await mockExecutions(page, [
    {
      ...executions[0],
      usage: detailedUsage,
      events: [{ ...executions[0].events[0], usage: detailedUsage }],
    },
    {
      ...executions[1],
      usage: partialUsage,
      events: [
        {
          ...executions[0].events[0],
          responseId: "partial-breakdown-response",
          usage: partialUsage,
        },
      ],
    },
    { ...executions[1], id: "legacy-execution" },
  ]);
  const history = page.getByRole("tabpanel", { name: /Analysis history/ });
  await history.getByRole("button", { name: "Expand row" }).first().click();
  await expect(
    history.getByText("Output text tokens: 2,000", { exact: true }),
  ).toBeVisible();
  await expect(
    history.getByText("Reasoning tokens: 6,000", { exact: true }),
  ).toBeVisible();
  await expect(
    history.getByText("Output tokens: 8,000", { exact: true }),
  ).toBeVisible();
  await expect(history.getByText("8,200", { exact: true })).toHaveCount(3);
  await expect(
    history.getByText("Output text tokens", { exact: true }),
  ).toHaveCount(1);
  await expect(
    history.getByText("Reasoning tokens", { exact: true }),
  ).toHaveCount(1);
  await expect(
    history.getByText(
      "Output text and reasoning tokens are included in the output total.",
      { exact: true },
    ),
  ).toBeVisible();
  await history.getByRole("button", { name: "Expand row" }).first().click();
  await expect(
    history.getByText("Reasoning tokens: 0", { exact: true }),
  ).toBeVisible();
  await expect(
    history.getByText("Output text tokens: Unavailable", { exact: true }),
  ).toBeVisible();
  await history.getByRole("button", { name: "Expand row" }).first().click();
  await expect(
    history.getByText("Step timings were not recorded for this execution.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    history.getByText("Reasoning tokens", { exact: true }),
  ).toHaveCount(2);
  await history.screenshot({
    path: "/private/tmp/ns-pw-output-token-details-desktop.png",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await history.screenshot({
    path: "/private/tmp/ns-pw-output-token-details-mobile.png",
  });
  expect(browserErrors).toEqual([]);
});

test("analysis costs include paid failures and distinguish stage totals from incomplete subtotals", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const browserErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });
  page.on("pageerror", (error) => browserErrors.push(error.message));
  const unknownUsage: Usage = {
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    estimatedCost: null,
  };
  const costExecution: AnalysisExecution = {
    ...executions[0],
    status: "partial",
    usage: unknownUsage,
    events: [
      {
        ...executions[0].events[0],
        durationMs: 2000,
        usage: {
          inputTokens: 100,
          outputTokens: 20,
          totalTokens: 120,
          estimatedCost: 0.001,
        },
      },
      {
        ...executions[0].events[0],
        responseId: "failed-paid-response",
        startedAt: "2026-12-03T10:05:03Z",
        durationMs: 2000,
        status: "failed",
        error: "Structured extraction did not complete.",
        usage: {
          inputTokens: 200,
          outputTokens: 30,
          totalTokens: 230,
          estimatedCost: 0.002,
        },
      },
      {
        stage: "evidence-review",
        batchIndex: 1,
        batchCount: 2,
        claimCount: 10,
        startedAt: "2026-12-03T10:05:05Z",
        durationMs: 3000,
        status: "succeeded",
        usage: {
          inputTokens: 9000,
          outputTokens: 1000,
          totalTokens: 10000,
          estimatedCost: 0.01,
        },
      },
      {
        stage: "evidence-review",
        batchIndex: 2,
        batchCount: 2,
        claimCount: 1,
        startedAt: "2026-12-03T10:05:05Z",
        durationMs: 4000,
        status: "failed",
        usage: unknownUsage,
        error: "Request usage was not returned.",
      },
    ],
  };
  await mockExecutions(page, [costExecution, executions[1]]);
  const history = page.getByRole("tabpanel", { name: /Analysis history/ });
  await history.getByRole("button", { name: "Expand row" }).first().click();
  const extraction = history.getByRole("region", {
    name: "Claim extraction costs",
  });
  const review = history.getByRole("region", { name: "Evidence review costs" });
  await expect(extraction.getByText("$0.00300", { exact: true })).toBeVisible();
  await expect(extraction.getByText("300", { exact: true })).toBeVisible();
  await expect(extraction.getByText("50", { exact: true })).toBeVisible();
  await expect(extraction.getByText("350", { exact: true })).toBeVisible();
  await expect(extraction.getByText("3.0s", { exact: true })).toBeVisible();
  await expect(extraction).toContainText("1 succeeded");
  await expect(extraction).toContainText("1 failed");
  await expect(review).toContainText("Known subtotal: $0.01000");
  await expect(review).toContainText("Cost unavailable for 1 recorded request");
  await expect(
    review.getByText("Unavailable", { exact: true }),
  ).not.toHaveCount(0);
  await expect(review.getByText("$0.00000", { exact: true })).toHaveCount(0);
  await expect(review.getByText("4.0s", { exact: true })).toBeVisible();
  const paidFailure = history
    .getByRole("row")
    .filter({
      has: page.getByText("Response: failed-paid-response", { exact: true }),
    })
    .last();
  await expect(
    paidFailure.getByText("$0.00200", { exact: true }),
  ).toBeVisible();
  await expect(
    paidFailure.getByText("Input tokens: 200", { exact: true }),
  ).toBeVisible();
  await expect(
    paidFailure.getByText("Output tokens: 30", { exact: true }),
  ).toBeVisible();
  const successfulReview = history
    .getByRole("row")
    .filter({
      has: page.getByText("Batch 1 of 2 · 10 candidates", { exact: true }),
    })
    .last();
  await expect(
    successfulReview.getByText("$0.01000", { exact: true }),
  ).toBeVisible();
  await history.screenshot({
    path: "/private/tmp/ns-pw-analysis-stage-costs-desktop.png",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  const historyBounds = await history.boundingBox();
  expect(historyBounds).not.toBeNull();
  for (const stage of [extraction, review]) {
    const stageBounds = await stage.boundingBox();
    expect(stageBounds).not.toBeNull();
    expect(stageBounds!.width).toBeLessThanOrEqual(historyBounds!.width);
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await history.screenshot({
    path: "/private/tmp/ns-pw-analysis-stage-costs-mobile.png",
  });
  expect(browserErrors).toEqual([]);
});

test("legacy and running histories never imply missing stage usage is free", async ({
  page,
}) => {
  await mockExecutions(page, [
    {
      ...executions[0],
      status: "running",
      completedAt: null,
      usage: {
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        estimatedCost: null,
      },
    },
    executions[1],
  ]);
  const history = page.getByRole("tabpanel", { name: /Analysis history/ });
  await history.getByRole("button", { name: "Expand row" }).first().click();
  await expect(
    history.getByText(
      "Figures include finished requests only. In-flight usage and cost are not available yet.",
      { exact: true },
    ),
  ).toBeVisible();
  const extraction = history.getByRole("region", {
    name: "Claim extraction costs",
  });
  await expect(extraction.getByText("$0.00100", { exact: true })).toBeVisible();
  const review = history.getByRole("region", { name: "Evidence review costs" });
  await expect(review).toContainText(
    "No recorded requests. Usage and cost are unavailable.",
  );
  await expect(review.getByText("$0.00000", { exact: true })).toHaveCount(0);
  await history.getByRole("button", { name: "Expand row" }).first().click();
  const legacyExtraction = history
    .getByRole("region", { name: "Claim extraction costs" })
    .last();
  const legacyReview = history
    .getByRole("region", { name: "Evidence review costs" })
    .last();
  for (const stage of [legacyExtraction, legacyReview]) {
    await expect(stage).toContainText(
      "No recorded requests. Usage and cost are unavailable.",
    );
    await expect(stage.getByText("$0.00000", { exact: true })).toHaveCount(0);
  }
});
