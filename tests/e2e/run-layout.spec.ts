import { expect, test, type Page } from "@playwright/test";
import type {
  ProviderCapability,
  RunDetail,
} from "../../src/features/visibility/types";

const run: RunDetail = {
  id: "layout-run",
  brandName: "Adobe Premiere Pro",
  brandUrl: "https://www.adobe.com/products/premiere.html",
  createdAt: "2026-12-03T10:00:00Z",
  status: "partial",
  providers: ["gemini", "chatgpt"],
  prompts: [
    "What are Premiere Pro's strengths and subscription options?",
    "How does Premiere Pro support professional editing workflows?",
  ],
  error: "Some quoted references could not be verified.",
  providerDurationsMs: { gemini: 1200, chatgpt: 900 },
  responses: [
    {
      id: "gemini-layout",
      provider: "gemini",
      prompt: "What are Premiere Pro's strengths and subscription options?",
      model: "gemini-3.8-flash",
      status: "succeeded",
      text: "Premiere Pro supports multicam editing.",
      citations: ["https://www.adobe.com/products/premiere.html"],
      durationMs: 1200,
      usage: {
        inputTokens: 100,
        outputTokens: 200,
        totalTokens: 300,
        estimatedCost: 0.0008,
        costSource: "catalog",
        costNote:
          "Estimated from published token rates; search charges are additional.",
      },
      error: null,
      searchEnabled: true,
    },
    {
      id: "chatgpt-layout",
      provider: "chatgpt",
      prompt: "What are Premiere Pro's strengths and subscription options?",
      model: "gpt-6-luna",
      status: "succeeded",
      text: "Premiere Pro offers professional video editing.",
      citations: [],
      durationMs: 900,
      usage: {
        inputTokens: 100,
        outputTokens: 200,
        totalTokens: 300,
        estimatedCost: 0.001,
      },
      error: null,
      searchEnabled: true,
    },
  ],
  snapshots: [],
  analysis: {
    model: "gpt-6-luna",
    usage: {
      inputTokens: 200,
      outputTokens: 100,
      totalTokens: 300,
      estimatedCost: 0.001,
    },
    summary: "Premiere Pro is described as a professional video editor.",
    recommendations: [],
    error: "Some quoted references could not be verified.",
    claims: [
      {
        id: "premiere-claim",
        text: "Premiere Pro supports multicam editing.",
        mentions: [
          {
            responseId: "gemini-layout",
            provider: "gemini",
            prompt:
              "What are Premiere Pro's strengths and subscription options?",
            quote: "Premiere Pro supports multicam editing.",
            citedUrl: null,
          },
        ],
        evidence: [],
        verdict: "Nothing relevant",
        outcome: "Inconclusive",
        override: null,
        needsUpdateUrls: [],
      },
    ],
    ignoredReferences: [
      {
        kind: "evidence",
        reason: "This URL is outside the brand website origin.",
        provider: "gemini",
        responseId: "gemini-layout",
        url: "https://third-party.example/review",
        quote: "An unverified external description.",
      },
      {
        kind: "mention",
        reason: "The quote was not found in the provider response.",
        provider: "chatgpt",
        responseId: "chatgpt-layout",
        quote: "A sentence that does not occur in the response.",
      },
    ],
    responseCoverage: [
      {
        responseId: "gemini-layout",
        provider: "gemini",
        status: "extracted",
        claimCount: 1,
      },
      {
        responseId: "chatgpt-layout",
        provider: "chatgpt",
        status: "incomplete",
        claimCount: 0,
        reason: "Claim extraction did not complete for this response.",
      },
    ],
  },
};

async function mockLayout(page: Page) {
  const capabilities: ProviderCapability[] = run.providers.map((id) => ({
    id,
    configured: true,
    model: `${id}-configured`,
    route: "Test adapter",
    search: true,
    batch: false,
    note: "Mock provider",
  }));
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/projects")
      return route.fulfill({
        json: {
          projects: [
            {
              id: "layout-project",
              brandName: run.brandName,
              brandUrl: run.brandUrl,
              createdAt: run.createdAt,
              archivedAt: null,
              runCount: 1,
            },
          ],
        },
      });
    if (path.endsWith("/schedule"))
      return route.fulfill({ json: { schedule: null } });
    if (path === "/api/providers")
      return route.fulfill({ json: { providers: capabilities } });
    if (path === "/api/runs") return route.fulfill({ json: { runs: [run] } });
    return route.fulfill({ json: run });
  });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: run.brandName, exact: true }),
  ).toBeVisible();
}

test("desktop separates run details from results and expands ignored references on demand", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mockLayout(page);
  const sidebar = page.getByRole("complementary", { name: "Run details" });
  const results = page.getByRole("region", { name: "Run results" });
  await expect(sidebar.getByRole("link", { name: run.brandUrl })).toBeVisible();
  await expect(
    sidebar.getByText("gemini-3.8-flash", { exact: true }),
  ).toBeVisible();
  await expect(sidebar.getByText("gpt-6-luna", { exact: true })).toBeVisible();
  await expect(sidebar.getByText("Prompts (2)", { exact: true })).toBeVisible();
  await expect(
    sidebar.getByText(run.prompts[1], { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Brand name", { exact: true })).toHaveCount(0);
  const left = await sidebar.boundingBox();
  const right = await results.boundingBox();
  expect(left).not.toBeNull();
  expect(right).not.toBeNull();
  expect(right!.x).toBeGreaterThan(left!.x + left!.width);
  expect(right!.width).toBeGreaterThan(left!.width * 2);
  const projectBounds = await page
    .getByRole("region", { name: "Projects", exact: true })
    .boundingBox();
  expect(Math.abs(right!.y - projectBounds!.y)).toBeLessThan(2);
  await expect(
    results.getByText("2 ignored references", { exact: true }),
  ).toBeVisible();
  await expect(results.getByText(run.error!, { exact: true })).toHaveCount(0);
  await expect(
    results.getByText("Extraction incomplete", { exact: true }).first(),
  ).toBeVisible();
  await page.screenshot({
    path: "/private/tmp/ns-pw-layout-desktop.png",
    fullPage: true,
  });
  await results.getByText("Run notices", { exact: true }).click();
  await expect(results.getByText(run.error!, { exact: true })).toHaveCount(1);
  await expect(
    results.getByText("This URL is outside the brand website origin.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    results.getByText("https://third-party.example/review", { exact: true }),
  ).toBeVisible();
  await expect(
    results.locator('a[href="https://third-party.example/review"]'),
  ).toHaveCount(0);
  await expect(
    results.getByText("“An unverified external description.”", { exact: true }),
  ).toBeVisible();
  await results.getByText("$0.00080", { exact: true }).hover();
  await expect(page.getByRole("tooltip")).toContainText(
    "published token rates",
  );
  await page.getByRole("button", { name: "New run", exact: true }).click();
  await expect(page.getByLabel("Prompt 1", { exact: true })).toBeVisible();
  const dialog = page.getByRole("dialog", {
    name: "New visibility run",
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await page.screenshot({
    path: "/private/tmp/ns-pw-new-run-modal-desktop.png",
    animations: "disabled",
  });
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByLabel("Brand name", { exact: true }),
  ).not.toBeVisible();
});

test("mobile stacks the sidebar and results without losing model or prompt details", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockLayout(page);
  const sidebar = page.getByRole("complementary", { name: "Run details" });
  const results = page.getByRole("region", { name: "Run results" });
  const left = await sidebar.boundingBox();
  const right = await results.boundingBox();
  expect(right!.y).toBeGreaterThan(left!.y + left!.height);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await expect(
    sidebar.getByRole("combobox", { name: "Select saved run" }),
  ).toBeVisible();
  await expect(
    sidebar.getByText(run.prompts[1], { exact: true }),
  ).toBeVisible();
  await expect(
    results.getByText("2 ignored references", { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: "/private/tmp/ns-pw-layout-mobile.png",
    fullPage: true,
  });
});

test("new-run modal fits a mobile viewport and returns to the selected run on cancel", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockLayout(page);
  await page.getByRole("button", { name: "New run", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "New visibility run",
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Prompt 1", { exact: true })).toBeVisible();
  const bounds = await dialog.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  expect(bounds!.y).toBeGreaterThanOrEqual(0);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(844);
  await page.screenshot({
    path: "/private/tmp/ns-pw-new-run-modal-mobile.png",
    animations: "disabled",
  });
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByRole("heading", { name: run.brandName, exact: true }),
  ).toBeVisible();
});
