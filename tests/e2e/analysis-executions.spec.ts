import { expect, test, type Locator, type Page } from "@playwright/test";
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
  summary = run.analysis!.summary,
  detailOverrides: Partial<
    Pick<RunDetail, "analysis" | "selectedExecutionId">
  > = {},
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
      analysis: {
        ...run.analysis!,
        summary,
        usage: savedExecutions[0]?.usage ?? run.analysis!.usage,
      },
      ...detailOverrides,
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

async function openHelp(
  page: Page,
  button: Locator,
  method: "click" | "keyboard" | "tap" = "click",
) {
  if (method === "keyboard") {
    await button.focus();
    await button.press("Enter");
  } else if (method === "tap") {
    await button.tap();
  } else {
    await button.click();
  }
  await expect(button).toHaveAttribute("aria-expanded", "true");
  const contentId = await button.getAttribute("aria-controls");
  expect(contentId).toBeTruthy();
  const content = page.locator(`[id="${contentId}"]`);
  await expect(content).toBeVisible();
  return content;
}

async function closeHelp(button: Locator, content: Locator) {
  await button.focus();
  await button.press("Escape");
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await expect(content).not.toBeVisible();
}

async function expectTokenField(
  page: Page,
  content: Locator,
  label: string,
  value: string,
) {
  const row = content
    .getByRole("row")
    .filter({ has: page.getByText(label, { exact: true }) });
  await expect(row).toContainText(value);
}

async function openLatestCostBreakdown(history: Locator) {
  await history
    .getByRole("button", { name: "Cost breakdown", exact: true })
    .last()
    .click();
}

test("analysis history compares saved execution modes, durations and tokens and opens older results", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mockExecutions(page);
  const history = page.getByRole("tabpanel", { name: /Analysis history/ });
  await expect(
    history.getByText("Direct + one level", { exact: true }),
  ).toBeVisible();
  await expect(history.getByText("Direct only", { exact: true })).toBeVisible();
  await expect(history.getByText("4.0s", { exact: true })).toBeVisible();
  await expect(history.getByText("300", { exact: true })).toBeVisible();
  await history.getByRole("button", { name: "Expand row" }).first().click();
  await openLatestCostBreakdown(history);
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
    animations: "disabled",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await history.screenshot({
    path: "/private/tmp/ns-pw-analysis-history-mobile.png",
    animations: "disabled",
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  const older = history.getByRole("row").filter({ hasText: "Direct only" });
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
    history.getByText("Analysis in progress · updates automatically", {
      exact: true,
    }),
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
  await openLatestCostBreakdown(history);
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
  await expect(failed.getByText(timeout, { exact: true })).not.toBeVisible();
  const errorButton = failed.getByRole("button", {
    name: "Request error",
    exact: true,
  });
  const errorDetails = await openHelp(page, errorButton);
  await expect(errorDetails).toHaveText(timeout);
  await closeHelp(errorButton, errorDetails);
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
  await page.setViewportSize({ width: 1440, height: 1000 });
  const detailedUsage: Usage = {
    inputTokens: 200,
    outputTokens: 8000,
    textOutputTokens: 2000,
    reasoningTokens: 6000,
    totalTokens: 8200,
    estimatedCost: 0.01605,
    cachedInputTokens: 50,
    costSource: "catalog",
    costNote: "Fixture estimate excludes search fees and hosting.",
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
  const firstRow = history
    .getByRole("row")
    .filter({ hasText: "Direct + one level" })
    .first();
  await expect(firstRow.getByText("8,200", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Output text tokens", { exact: true }),
  ).not.toBeVisible();
  await expect(
    page.getByText("Fixture estimate excludes search fees and hosting.", {
      exact: true,
    }),
  ).not.toBeVisible();
  const outerTokenButton = firstRow.getByRole("button", {
    name: "Analysis token breakdown",
    exact: true,
  });
  const tokenHelp = await openHelp(page, outerTokenButton, "keyboard");
  await expectTokenField(page, tokenHelp, "Input tokens", "200");
  await expectTokenField(page, tokenHelp, "Output tokens", "8,000");
  await expectTokenField(page, tokenHelp, "Cached input tokens", "50");
  await expectTokenField(page, tokenHelp, "Output text tokens", "2,000");
  await expectTokenField(page, tokenHelp, "Reasoning tokens", "6,000");
  await expect(tokenHelp).toContainText(
    "Cached tokens are part of input; text and reasoning are part of output.",
  );
  await page.screenshot({
    path: "/private/tmp/ns-pw-analysis-token-help-desktop.png",
    animations: "disabled",
  });
  await closeHelp(outerTokenButton, tokenHelp);
  const outerCostButton = firstRow.getByRole("button", {
    name: "Analysis cost details",
    exact: true,
  });
  const costHelp = await openHelp(page, outerCostButton);
  await expect(costHelp).toContainText("Catalog rates");
  await expect(costHelp).toContainText(
    "Fixture estimate excludes search fees and hosting.",
  );
  await closeHelp(outerCostButton, costHelp);
  await history.getByRole("button", { name: "Expand row" }).first().click();
  await expect(
    history.getByRole("region", { name: "Claim extraction costs" }),
  ).not.toBeVisible();
  await expect(
    history.getByText("Output text tokens", { exact: true }),
  ).not.toBeVisible();
  const requestButton = history
    .getByRole("button", { name: "Request token breakdown", exact: true })
    .first();
  const requestHelp = await openHelp(page, requestButton);
  await expectTokenField(page, requestHelp, "Output text tokens", "2,000");
  await expectTokenField(page, requestHelp, "Reasoning tokens", "6,000");
  await closeHelp(requestButton, requestHelp);
  await history.getByRole("button", { name: "Expand row" }).first().click();
  const partialButton = history
    .getByRole("button", { name: "Execution token breakdown", exact: true })
    .nth(1);
  const partialHelp = await openHelp(page, partialButton);
  await expectTokenField(page, partialHelp, "Reasoning tokens", "0");
  await expectTokenField(
    page,
    partialHelp,
    "Output text tokens",
    "Unavailable",
  );
  await closeHelp(partialButton, partialHelp);
  await history.getByRole("button", { name: "Expand row" }).first().click();
  await expect(
    history.getByText("Step timings were not recorded for this execution.", {
      exact: true,
    }),
  ).toBeVisible();
  const legacyButton = history
    .getByRole("button", { name: "Execution token breakdown", exact: true })
    .last();
  const legacyHelp = await openHelp(page, legacyButton);
  await expect(
    legacyHelp.getByText("Reasoning tokens", { exact: true }),
  ).toHaveCount(0);
  await expect(
    legacyHelp.getByText("Output text tokens", { exact: true }),
  ).toHaveCount(0);
  await closeHelp(legacyButton, legacyHelp);
  await history.screenshot({
    path: "/private/tmp/ns-pw-output-token-details-desktop.png",
    animations: "disabled",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await history.screenshot({
    path: "/private/tmp/ns-pw-output-token-details-mobile.png",
    animations: "disabled",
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
  await openLatestCostBreakdown(history);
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
      has: page.getByRole("button", { name: "Request details", exact: true }),
    })
    .last();
  await expect(
    paidFailure.getByText("$0.00200", { exact: true }),
  ).toBeVisible();
  const sourceButton = paidFailure.getByRole("button", {
    name: "Request details",
    exact: true,
  });
  const sourceHelp = await openHelp(page, sourceButton);
  await expect(sourceHelp).toHaveText("failed-paid-response");
  await closeHelp(sourceButton, sourceHelp);
  const usageButton = paidFailure.getByRole("button", {
    name: "Request token breakdown",
    exact: true,
  });
  const usageHelp = await openHelp(page, usageButton);
  await expectTokenField(page, usageHelp, "Input tokens", "200");
  await expectTokenField(page, usageHelp, "Output tokens", "30");
  await closeHelp(usageButton, usageHelp);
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
  await openLatestCostBreakdown(history);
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
  await openLatestCostBreakdown(history);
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

test.describe("touch-friendly analysis help", () => {
  test.use({ hasTouch: true });

  test("token and cost help fit a mobile viewport while cost details start collapsed", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const requests = await mockExecutions(page);
    const history = page.getByRole("tabpanel", { name: /Analysis history/ });
    const tokenButton = history
      .getByRole("button", { name: "Analysis token breakdown", exact: true })
      .first();
    const tokenHelp = await openHelp(page, tokenButton, "tap");
    await expectTokenField(page, tokenHelp, "Input tokens", "200");
    await expectTokenField(page, tokenHelp, "Output tokens", "100");
    const tokenBounds = await tokenHelp.boundingBox();
    expect(tokenBounds).not.toBeNull();
    expect(tokenBounds!.x).toBeGreaterThanOrEqual(0);
    expect(tokenBounds!.x + tokenBounds!.width).toBeLessThanOrEqual(390);
    await page.screenshot({
      path: "/private/tmp/ns-pw-analysis-token-help-mobile.png",
      animations: "disabled",
    });
    await tokenButton.tap();
    await expect(tokenHelp).not.toBeVisible();
    await history.getByRole("button", { name: "Expand row" }).first().tap();
    const extraction = history.getByRole("region", {
      name: "Claim extraction costs",
    });
    await expect(extraction).not.toBeVisible();
    await history
      .getByRole("button", { name: "Cost breakdown", exact: true })
      .tap();
    await expect(extraction).toBeVisible();
    await expect(extraction.getByText("300", { exact: true })).toBeVisible();
    const stageButton = extraction.getByRole("button", {
      name: "About claim extraction",
      exact: true,
    });
    const stageHelp = await openHelp(page, stageButton, "tap");
    await expect(stageHelp).toContainText("One request per successful answer");
    await stageButton.tap();
    await expect(stageHelp).not.toBeVisible();
    const costButton = history.getByRole("button", {
      name: "About analysis costs",
      exact: true,
    });
    const costHelp = await openHelp(page, costButton, "tap");
    await expect(costHelp).toContainText("Failed requests may incur charges");
    const costBounds = await costHelp.boundingBox();
    expect(costBounds).not.toBeNull();
    expect(costBounds!.x).toBeGreaterThanOrEqual(0);
    expect(costBounds!.x + costBounds!.width).toBeLessThanOrEqual(390);
    await page.screenshot({
      path: "/private/tmp/ns-pw-analysis-cost-help-mobile.png",
      animations: "disabled",
    });
    await costButton.tap();
    await expect(costHelp).not.toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    expect(requests).toEqual([]);
  });
});

test("long analysis summaries expand and collapse while keeping result metrics available", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const ending =
    "End of evidence summary: each finding retains its captured source context.";
  const summary =
    "Northstar evidence summary. " +
    "The captured pages describe document exports and subscription options. Prices are compared only when product, market and billing period agree. Unverified details remain separate from supported facts. ".repeat(
      12,
    ) +
    ending;
  const requests = await mockExecutions(page, executions, summary);
  await page
    .getByRole("tab", { name: "Analysis & claims", exact: true })
    .click();
  const more = page.getByText("Read more", { exact: true });
  await expect(more).toBeVisible();
  await expect(page.getByText(ending, { exact: false })).not.toBeVisible();
  await page.screenshot({
    path: "/private/tmp/ns-pw-analysis-summary-collapsed-desktop.png",
    fullPage: true,
    animations: "disabled",
  });
  await more.click();
  await expect(page.getByText("Show less", { exact: true })).toBeVisible();
  await expect(page.getByText(ending, { exact: false })).toBeVisible();
  await page.screenshot({
    path: "/private/tmp/ns-pw-analysis-summary-expanded-desktop.png",
    fullPage: true,
    animations: "disabled",
  });
  await page.getByText("Show less", { exact: true }).click();
  await expect(more).toBeVisible();
  await expect(page.getByText(ending, { exact: false })).not.toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(more).toBeVisible();
  await more.click();
  await expect(page.getByText(ending, { exact: false })).toBeVisible();
  await page.getByText("Show less", { exact: true }).click();
  await expect(more).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "/private/tmp/ns-pw-analysis-summary-collapsed-mobile.png",
    fullPage: true,
    animations: "disabled",
  });
  expect(requests).toEqual([]);
});

function resultMetrics(page: Page) {
  return page.getByRole("table").filter({
    has: page.getByRole("columnheader", { name: "Final score", exact: true }),
  });
}

function analysisSummaryRow(page: Page) {
  return resultMetrics(page)
    .getByRole("row")
    .filter({
      has: page.getByText("Analysis", { exact: true }),
    });
}

function overviewStatistic(page: Page, title: string) {
  return page.locator(".ant-statistic").filter({
    has: page.getByText(title, { exact: true }),
  });
}

test("analysis summary follows provider rows and updates separate usage and overview totals for historical results", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const selectedUsage: Usage = {
    inputTokens: 600,
    outputTokens: 300,
    totalTokens: 900,
    estimatedCost: 0.009,
  };
  const olderUsage: Usage = {
    inputTokens: 100,
    outputTokens: 100,
    totalTokens: 200,
    estimatedCost: 0.002,
  };
  const recorded = [
    { ...executions[0], usage: { ...selectedUsage, estimatedCost: null } },
    { ...executions[1], usage: olderUsage },
  ];
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  const requests = await mockExecutions(page, recorded, run.analysis!.summary, {
    analysis: { ...run.analysis!, usage: selectedUsage },
  });
  const metrics = resultMetrics(page);
  const provider = metrics
    .getByRole("row")
    .filter({ has: page.getByText("Gemini", { exact: true }) });
  const summary = analysisSummaryRow(page);
  await expect(summary).toHaveCount(1);
  await expect(metrics.getByRole("row").last()).toContainText("Analysis");
  await expect(metrics.getByRole("row").nth(-2)).toContainText("Gemini");
  await expect(
    summary.getByRole("cell", { name: "4.0s", exact: true }),
  ).toBeVisible();
  await expect(
    summary.getByRole("cell", { name: "900", exact: true }),
  ).toBeVisible();
  await expect(
    summary.getByRole("cell", { name: "$0.00900", exact: true }),
  ).toBeVisible();
  await expect(
    summary.getByRole("cell", { name: "—", exact: true }),
  ).toBeVisible();
  await expect(
    provider.getByRole("cell", { name: "300", exact: true }),
  ).toBeVisible();
  await expect(
    provider.getByRole("cell", { name: "$0.00100", exact: true }),
  ).toBeVisible();
  await expect(overviewStatistic(page, "Total tokens")).toContainText("1,200");
  await expect(overviewStatistic(page, "Estimated cost (USD)")).toContainText(
    "$0.01000",
  );
  await metrics.screenshot({
    path: "/private/tmp/ns-pw-analysis-summary-row-desktop.png",
    animations: "disabled",
  });
  const helpButton = summary.getByRole("button", {
    name: "Analysis usage details",
    exact: true,
  });
  const help = await openHelp(page, helpButton, "keyboard");
  await expect(help).toContainText("analysis-test-model");
  await expect(help).toContainText(/website.*fetch|fetch.*website/i);
  await expect(help).toContainText(/extraction/i);
  await expect(help).toContainText(/review/i);
  await closeHelp(helpButton, help);

  const history = page.getByRole("tabpanel", { name: /Analysis history/ });
  await history
    .getByRole("row")
    .filter({ hasText: "Direct only" })
    .getByRole("button", { name: "View results", exact: true })
    .click();
  await expect(
    summary.getByRole("cell", { name: "2.0s", exact: true }),
  ).toBeVisible();
  await expect(
    summary.getByRole("cell", { name: "200", exact: true }),
  ).toBeVisible();
  await expect(
    summary.getByRole("cell", { name: "$0.00200", exact: true }),
  ).toBeVisible();
  await expect(
    provider.getByRole("cell", { name: "300", exact: true }),
  ).toBeVisible();
  await expect(
    provider.getByRole("cell", { name: "$0.00100", exact: true }),
  ).toBeVisible();
  await expect(overviewStatistic(page, "Total tokens")).toContainText("500");
  await expect(overviewStatistic(page, "Estimated cost (USD)")).toContainText(
    "$0.00300",
  );
  await expect(summary).toHaveCount(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await summary
    .getByRole("cell", { name: "$0.00200", exact: true })
    .scrollIntoViewIfNeeded();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "/private/tmp/ns-pw-analysis-summary-row-mobile.png",
    animations: "disabled",
  });
  expect(requests).toEqual([]);
  expect(errors).toEqual([]);
});

for (const state of [
  {
    name: "failed analysis with missing usage",
    status: "failed" as const,
    analysisPresent: true,
    durationMs: null,
    usage: {
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      estimatedCost: null,
    },
    tokens: "Unavailable",
    cost: "Unavailable",
    totalTokens: "Unavailable",
    totalCost: "Unavailable",
  },
  {
    name: "recorded zero usage without a saved analysis object",
    status: "completed" as const,
    analysisPresent: false,
    durationMs: null,
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedCost: 0,
    },
    tokens: "0",
    cost: "$0.00000",
    totalTokens: "300",
    totalCost: "$0.00100",
  },
  {
    name: "paid failed execution without a saved analysis object",
    status: "failed" as const,
    analysisPresent: false,
    durationMs: 4000,
    usage: {
      inputTokens: 400,
      outputTokens: 50,
      totalTokens: 450,
      estimatedCost: 0.006,
    },
    tokens: "450",
    cost: "$0.00600",
    totalTokens: "750",
    totalCost: "$0.00700",
  },
]) {
  test(`analysis summary preserves ${state.name}`, async ({ page }) => {
    const execution: AnalysisExecution = {
      ...executions[0],
      status: state.status,
      usage: state.usage,
      durationMs: state.durationMs,
      events: [],
      error: state.status === "failed" ? "Analysis request failed." : null,
    };
    const requests = await mockExecutions(
      page,
      [execution, executions[1]],
      run.analysis!.summary,
      {
        analysis: state.analysisPresent
          ? { ...run.analysis!, usage: state.usage, error: execution.error }
          : null,
        selectedExecutionId:
          state.status === "failed" && !state.analysisPresent
            ? null
            : execution.id,
      },
    );
    const summary = analysisSummaryRow(page);
    await expect(summary).toHaveCount(1);
    await expect(summary.getByRole("cell").nth(1)).toHaveText(
      state.durationMs === null ? "Unavailable" : "4.0s",
    );
    await expect(
      summary.getByRole("cell", { name: "0.0s", exact: true }),
    ).toHaveCount(0);
    if (state.tokens === state.cost) {
      await expect(
        summary.getByRole("cell", { name: "Unavailable", exact: true }),
      ).toHaveCount(3);
      await expect(
        summary.getByRole("cell", { name: "$0.00000", exact: true }),
      ).toHaveCount(0);
    } else {
      await expect(
        summary.getByRole("cell", { name: state.tokens, exact: true }),
      ).toBeVisible();
      await expect(
        summary.getByRole("cell", { name: state.cost, exact: true }),
      ).toBeVisible();
    }
    await expect(overviewStatistic(page, "Total tokens")).toContainText(
      state.totalTokens,
    );
    await expect(overviewStatistic(page, "Estimated cost (USD)")).toContainText(
      state.totalCost,
    );
    expect(requests).toEqual([]);
  });
}

test("analysis summary before any execution shows unavailable values rather than fabricated zero usage", async ({
  page,
}) => {
  const requests = await mockExecutions(page, [], run.analysis!.summary, {
    analysis: null,
    selectedExecutionId: null,
  });
  const summary = analysisSummaryRow(page);
  await expect(summary).toHaveCount(1);
  await expect(
    summary.getByRole("cell", { name: "Unavailable", exact: true }),
  ).toHaveCount(3);
  await expect(
    summary.getByRole("cell", { name: "0.0s", exact: true }),
  ).toHaveCount(0);
  await expect(
    summary.getByRole("cell", { name: "0", exact: true }),
  ).toHaveCount(0);
  await expect(
    summary.getByRole("cell", { name: "$0.00000", exact: true }),
  ).toHaveCount(0);
  expect(requests).toEqual([]);
});

test("analysis summary keeps the selected execution when a newer unselected retry has usage", async ({
  page,
}) => {
  const newer: AnalysisExecution = {
    ...executions[0],
    id: "newer-unselected-execution",
    status: "failed",
    durationMs: 9000,
    usage: {
      inputTokens: 9000,
      outputTokens: 900,
      totalTokens: 9900,
      estimatedCost: 0.099,
    },
    error: "The latest retry failed after consuming tokens.",
  };
  const requests = await mockExecutions(
    page,
    [newer, executions[0]],
    run.analysis!.summary,
    {
      analysis: null,
      selectedExecutionId: executions[0].id,
    },
  );
  const summary = analysisSummaryRow(page);
  await expect(
    summary.getByRole("cell", { name: "4.0s", exact: true }),
  ).toBeVisible();
  await expect(summary).not.toContainText("9.0s");
  await expect(
    summary.getByRole("cell", { name: "300", exact: true }),
  ).toBeVisible();
  await expect(
    summary.getByRole("cell", { name: "$0.00100", exact: true }),
  ).toBeVisible();
  await expect(summary).not.toContainText("9,900");
  await expect(summary).not.toContainText("$0.09900");
  await expect(overviewStatistic(page, "Total tokens")).toContainText("600");
  await expect(overviewStatistic(page, "Estimated cost (USD)")).toContainText(
    "$0.00200",
  );
  expect(requests).toEqual([]);
});
