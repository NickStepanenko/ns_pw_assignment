import { expect, test, type Page } from "@playwright/test";
import type {
  Claim,
  ProviderCapability,
  RunDetail,
} from "../../src/features/visibility/types";

const capabilities: ProviderCapability[] = [
  "chatgpt",
  "claude",
  "gemini",
  "perplexity",
].map((id) => ({
  id: id as ProviderCapability["id"],
  configured: true,
  model: "test-model",
  route: "Test adapter",
  search: true,
  batch: false,
  note: "Mock provider for browser tests",
}));
const fixture: RunDetail = {
  id: "test-run",
  brandName: "Northstar",
  brandUrl: "https://northstar.example",
  createdAt: "2026-12-02T18:00:00Z",
  status: "partial",
  providers: ["chatgpt", "perplexity"],
  prompts: ["What does Northstar offer?"],
  error: null,
  providerDurationsMs: { chatgpt: 1200, perplexity: 800 },
  responses: [
    {
      id: "response-1",
      provider: "chatgpt",
      prompt: "What does Northstar offer?",
      model: "test-model",
      status: "succeeded",
      text: "Northstar offers free delivery.",
      citations: ["https://northstar.example/shipping"],
      durationMs: 1200,
      usage: {
        inputTokens: 100,
        outputTokens: 50,
        totalTokens: 150,
        estimatedCost: 0.001,
      },
      error: null,
      searchEnabled: true,
    },
    {
      id: "response-2",
      provider: "perplexity",
      prompt: "What does Northstar offer?",
      model: "test-model",
      status: "failed",
      text: "",
      citations: [],
      durationMs: 800,
      usage: {
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        estimatedCost: null,
      },
      error: "Provider quota exhausted. Try again later.",
      searchEnabled: true,
    },
  ],
  snapshots: [
    {
      url: "https://northstar.example/shipping",
      fetchedAt: "2026-12-02T18:01:00Z",
      status: "succeeded",
      error: null,
      title: "Shipping policy",
      description: "Our delivery policy",
      headings: [{ level: 1, text: "Shipping" }],
      text: "Delivery costs five euros.",
      structuredData: [],
      canonicalUrl: "https://northstar.example/shipping",
      openGraph: {},
      descriptions: [],
      internalLinks: [],
      robots: [],
    },
  ],
  analysis: {
    model: "test-analysis",
    usage: {
      inputTokens: 100,
      outputTokens: 100,
      totalTokens: 200,
      estimatedCost: 0.001,
    },
    summary:
      "One provider response was preserved despite a second provider failure.",
    error: null,
    recommendations: [
      {
        priority: "high",
        title: "Clarify delivery pricing",
        description: "Make the delivery charge clear on product pages.",
        evidenceUrls: ["https://northstar.example/shipping"],
      },
    ],
    claims: [
      {
        id: "claim-1",
        text: "Northstar offers free delivery.",
        mentions: [
          {
            responseId: "response-1",
            provider: "chatgpt",
            prompt: "What does Northstar offer?",
            quote: "Northstar offers free delivery.",
            citedUrl: "https://northstar.example/shipping",
          },
        ],
        evidence: [
          {
            url: "https://northstar.example/shipping",
            quote: "Delivery costs five euros.",
            verdict: "Contradicts",
            verified: true,
          },
        ],
        outcome: "Conflicting",
        verdict: "Contradicts",
        override: null,
        needsUpdateUrls: [],
      },
    ],
  },
};

async function mockApi(page: Page, initialRun: RunDetail | null = null) {
  let run = initialRun ? structuredClone(initialRun) : null;
  const submissions: unknown[] = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/providers")
      return route.fulfill({ json: { providers: capabilities } });
    if (path === "/api/runs" && request.method() === "POST") {
      submissions.push(request.postDataJSON());
      run = {
        ...structuredClone(fixture),
        status: "queued",
        responses: [],
        snapshots: [],
        analysis: null,
        providerDurationsMs: {},
      };
      return route.fulfill({ status: 202, json: { id: run.id } });
    }
    if (path === "/api/runs")
      return route.fulfill({ json: { runs: run ? [run] : [] } });
    if (path === "/api/claims/claim-1" && request.method() === "PATCH") {
      const body = request.postDataJSON() as { override: Claim["override"] };
      if (run?.analysis) run.analysis.claims[0].override = body.override;
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ json: run });
  });
  return submissions;
}

test("requires brand, URL, providers, and nonempty prompts; add/remove and maximum count", async ({
  page,
}) => {
  const submissions = await mockApi(page);
  await page.goto("/");
  const submit = page.getByRole("button", {
    name: "Run analysis",
    exact: true,
  });
  await expect(submit).toBeDisabled();
  await page.getByLabel("Brand name").fill("Northstar");
  await page.getByLabel("Brand website").fill("https://northstar.example");
  await page
    .getByLabel("Prompt 1", { exact: true })
    .fill("What does Northstar offer?");
  await expect(submit).toBeDisabled();
  await page.getByRole("button", { name: "ChatGPT", exact: true }).click();
  await expect(submit).toBeEnabled();
  await page.getByRole("button", { name: /Add prompt/ }).click();
  await expect(submit).toBeDisabled();
  await page
    .getByLabel("Prompt 2", { exact: true })
    .fill("Where does Northstar deliver?");
  await expect(submit).toBeEnabled();
  await page
    .getByRole("button", { name: "Remove prompt 1", exact: true })
    .click();
  await expect(page.getByLabel("Prompt 1", { exact: true })).toHaveValue(
    "Where does Northstar deliver?",
  );
  await page
    .getByRole("button", { name: "Remove prompt 1", exact: true })
    .click();
  await expect(submit).toBeDisabled();
  for (let index = 0; index < 10; index++)
    await page.getByRole("button", { name: /Add prompt/ }).click();
  await expect(page.getByRole("button", { name: /Add prompt/ })).toBeDisabled();
  await expect(page.getByRole("textbox", { name: /^Prompt \d+$/ })).toHaveCount(
    10,
  );
  expect(submissions).toHaveLength(0);
});

test("submits one valid run and displays its queued state", async ({
  page,
}) => {
  const submissions = await mockApi(page);
  await page.goto("/");
  await page.getByLabel("Brand name").fill("Northstar");
  await page.getByLabel("Brand website").fill("invalid-url");
  await page
    .getByLabel("Prompt 1", { exact: true })
    .fill("What does Northstar offer?");
  await page.getByRole("button", { name: "ChatGPT", exact: true }).click();
  await page.getByRole("button", { name: "Run analysis", exact: true }).click();
  await expect(
    page.getByText("Enter a complete HTTP or HTTPS website URL."),
  ).toBeVisible();
  expect(submissions).toHaveLength(0);
  await page.getByLabel("Brand website").fill("https://northstar.example");
  await page.getByRole("button", { name: "Run analysis", exact: true }).click();
  await expect(page.getByText("Run queued", { exact: true })).toBeVisible();
  expect(submissions).toHaveLength(1);
});

test("preserves partial responses and applies exclusive, persisted claim reviews", async ({
  page,
}) => {
  await mockApi(page, fixture);
  await page.goto("/");
  await expect(
    page.getByText(
      "One provider response was preserved despite a second provider failure.",
    ),
  ).toBeVisible();
  await page
    .getByText("Northstar offers free delivery.", { exact: true })
    .click();
  await expect(page.getByText("Verbatim quote verified")).toBeVisible();
  await page.getByRole("checkbox", { name: "Accurate", exact: true }).click();
  await expect(page.getByText("Reviewed: accurate")).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "Inaccurate", exact: true }),
  ).not.toBeChecked();
  await page.getByRole("checkbox", { name: "Inaccurate", exact: true }).click();
  await expect(page.getByText("Reviewed: inaccurate")).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "Accurate", exact: true }),
  ).not.toBeChecked();
  await page.getByRole("checkbox", { name: "Inaccurate", exact: true }).click();
  await expect(page.getByText("Reviewed: inaccurate")).toHaveCount(0);
  await expect(
    page.getByText("Contradicts · 60%", { exact: true }).first(),
  ).toBeVisible();
  await page.screenshot({
    path: "/private/tmp/ns-pw-desktop.png",
    fullPage: true,
  });
  await page.getByRole("tab", { name: "Responses (2)" }).click();
  await page
    .getByText("What does Northstar offer?", { exact: true })
    .last()
    .click();
  await expect(
    page.getByText("Provider quota exhausted. Try again later."),
  ).toBeVisible();
});

test("fits a mobile viewport and keeps run history and findings usable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page, fixture);
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "AI visibility", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "One provider response was preserved despite a second provider failure.",
    ),
  ).toBeVisible();
  const fits = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );
  expect(fits).toBe(true);
  const historyButton = page.getByRole("button", { name: /^Northstar \d/ });
  const buttonBox = await historyButton.boundingBox();
  const labelBox = await historyButton.locator("strong").boundingBox();
  expect(buttonBox).not.toBeNull();
  expect(labelBox).not.toBeNull();
  expect(labelBox!.y).toBeGreaterThanOrEqual(buttonBox!.y);
  expect(labelBox!.y + labelBox!.height).toBeLessThanOrEqual(
    buttonBox!.y + buttonBox!.height,
  );
  await page.screenshot({
    path: "/private/tmp/ns-pw-mobile.png",
    fullPage: true,
  });
});
