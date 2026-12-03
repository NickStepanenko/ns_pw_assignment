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
  await page.getByRole("button", { name: "New run", exact: true }).click();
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
  await page.getByRole("button", { name: "New run", exact: true }).click();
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
  await expect(
    page.getByRole("dialog", { name: "New visibility run", exact: true }),
  ).not.toBeVisible();
  expect(submissions).toHaveLength(1);
  await page.getByRole("button", { name: "New run", exact: true }).click();
  await expect(page.getByLabel("Brand name", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Prompt 1", { exact: true })).toHaveValue("");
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
  const historySelect = page.getByRole("combobox", {
    name: "Select saved run",
  });
  await expect(historySelect).toBeVisible();
  const selectorBox = await historySelect.boundingBox();
  const sidebarBox = await page
    .getByRole("complementary", { name: "Run details" })
    .boundingBox();
  expect(selectorBox).not.toBeNull();
  expect(sidebarBox).not.toBeNull();
  expect(selectorBox!.x).toBeGreaterThanOrEqual(sidebarBox!.x);
  expect(selectorBox!.x + selectorBox!.width).toBeLessThanOrEqual(
    sidebarBox!.x + sidebarBox!.width,
  );
  await page.screenshot({
    path: "/private/tmp/ns-pw-mobile.png",
    fullPage: true,
  });
});

test("completed runs stay idle until an explicit refresh", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/")) requests.push(path);
  });
  await mockApi(page, { ...structuredClone(fixture), status: "completed" });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Northstar", exact: true }),
  ).toBeVisible();
  const before = [...requests];
  // Completed and partial runs must not keep the API busy while the page is idle.
  await page.waitForTimeout(6500);
  expect(requests).toEqual(before);
  await page.getByRole("button", { name: "Refresh run history" }).click();
  await expect.poll(() => requests.length).toBe(before.length + 3);
  for (const path of ["/api/providers", "/api/runs", "/api/runs/test-run"])
    expect(requests.filter((request) => request === path)).toHaveLength(
      before.filter((request) => request === path).length + 1,
    );
});

test("active runs refresh results and stop polling after the final status", async ({
  page,
}) => {
  let completed = false;
  const requests: string[] = [];
  const finalRun = {
    ...structuredClone(fixture),
    status: "completed" as const,
    analysis: {
      ...structuredClone(fixture.analysis!),
      summary: "Final analysis received automatically.",
    },
  };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    if (path === "/api/providers")
      return route.fulfill({ json: { providers: capabilities } });
    const run = completed
      ? finalRun
      : { ...finalRun, status: "running", analysis: null, responses: [] };
    return route.fulfill({
      json: path === "/api/runs" ? { runs: [run] } : run,
    });
  });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Northstar", exact: true }),
  ).toBeVisible();
  const configRequests = requests.filter(
    (path) => path === "/api/providers",
  ).length;
  const historyRequests = requests.filter(
    (path) => path === "/api/runs",
  ).length;
  completed = true;
  await expect(
    page.getByText("Final analysis received automatically.", { exact: true }),
  ).toBeVisible({ timeout: 10000 });
  expect(
    requests.filter((path) => path === "/api/runs").length,
  ).toBeGreaterThan(historyRequests);
  expect(requests.filter((path) => path === "/api/providers")).toHaveLength(
    configRequests,
  );
  const after = [...requests];
  await page.waitForTimeout(6500);
  expect(requests).toEqual(after);
});

test("history tracks an unselected active run without reloading completed detail", async ({
  page,
}) => {
  const selected = { ...structuredClone(fixture), status: "completed" };
  let otherStatus = "running";
  const requests: string[] = [];
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    if (path === "/api/providers")
      return route.fulfill({ json: { providers: capabilities } });
    if (path === "/api/runs")
      return route.fulfill({
        json: {
          runs: [
            selected,
            { ...selected, id: "other-run", status: otherStatus },
          ],
        },
      });
    return route.fulfill({ json: selected });
  });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Northstar", exact: true }),
  ).toBeVisible();
  const before = [...requests];
  await expect
    .poll(() => requests.length, { timeout: 10000 })
    .toBe(before.length + 1);
  expect(requests.at(-1)).toBe("/api/runs");
  otherStatus = "failed";
  await expect
    .poll(() => requests.length, { timeout: 10000 })
    .toBe(before.length + 2);
  const after = [...requests];
  await page.waitForTimeout(6500);
  expect(requests).toEqual(after);
  expect(requests.filter((path) => path === "/api/runs/test-run")).toHaveLength(
    before.filter((path) => path === "/api/runs/test-run").length,
  );
});

test("run selection fetches only its detail and ignores a late previous response", async ({
  page,
}) => {
  const first = structuredClone(fixture);
  const second = {
    ...structuredClone(fixture),
    id: "second-run",
    brandName: "Second brand",
  };
  const third = {
    ...structuredClone(fixture),
    id: "third-run",
    brandName: "Third brand",
  };
  const requests: string[] = [];
  let secondDelivered = false;
  let releaseSecond = () => {};
  const secondReady = new Promise<void>((resolve) => {
    releaseSecond = resolve;
  });
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    if (path === "/api/providers")
      return route.fulfill({ json: { providers: capabilities } });
    if (path === "/api/runs")
      return route.fulfill({ json: { runs: [first, second, third] } });
    if (path === "/api/runs/second-run") {
      await secondReady;
      await route.fulfill({ json: second });
      secondDelivered = true;
      return;
    }
    return route.fulfill({ json: path.endsWith("third-run") ? third : first });
  });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Northstar", exact: true }),
  ).toBeVisible();
  const configurationRequests = requests.filter(
    (path) => path === "/api/providers",
  ).length;
  const historyRequests = requests.filter(
    (path) => path === "/api/runs",
  ).length;
  await page.getByRole("combobox", { name: "Select saved run" }).click();
  await page
    .getByText(/^Second brand ·/)
    .last()
    .click();
  await expect.poll(() => requests.includes("/api/runs/second-run")).toBe(true);
  await expect(
    page.getByRole("heading", { name: "Northstar", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByLabel("Loading selected run")).toBeVisible();
  await page.getByRole("combobox", { name: "Select saved run" }).click();
  await page
    .getByText(/^Third brand ·/)
    .last()
    .click();
  await expect(
    page.getByRole("heading", { name: "Third brand", exact: true }),
  ).toBeVisible();
  releaseSecond();
  await expect.poll(() => secondDelivered).toBe(true);
  await expect(
    page.getByRole("heading", { name: "Third brand", exact: true }),
  ).toBeVisible();
  await page.getByRole("combobox", { name: "Select saved run" }).click();
  await page
    .getByText(/^Northstar ·/)
    .last()
    .click();
  await expect(
    page.getByRole("heading", { name: "Northstar", exact: true }),
  ).toBeVisible();
  expect(requests.filter((path) => path === "/api/providers")).toHaveLength(
    configurationRequests,
  );
  expect(requests.filter((path) => path === "/api/runs")).toHaveLength(
    historyRequests,
  );
});

test("renders repeated headings and duplicate saved results without React key errors", async ({
  page,
}) => {
  const keyErrors: string[] = [];
  page.on("console", (message) => {
    if (/same key|unique.*key|key.*unique/i.test(message.text()))
      keyErrors.push(message.text());
  });
  page.on("pageerror", (error) => keyErrors.push(error.message));
  const run = structuredClone(fixture);
  const claim = run.analysis!.claims[0];
  claim.evidence.push({ ...claim.evidence[0] });
  claim.mentions.push({ ...claim.mentions[0] });
  claim.needsUpdateUrls = [run.snapshots[0].url, run.snapshots[0].url];
  const recommendation = run.analysis!.recommendations[0];
  recommendation.evidenceUrls.push(recommendation.evidenceUrls[0]);
  run.analysis!.recommendations.push(structuredClone(recommendation), {
    ...structuredClone(recommendation),
    priority: "low",
  });
  run.responses[0].citations.push(run.responses[0].citations[0]);
  run.snapshots[0].headings.push(
    { level: 2, text: "Details" },
    { level: 2, text: "Details" },
  );
  run.snapshots[0].internalLinks = [run.snapshots[0].url, run.snapshots[0].url];
  run.snapshots.push(structuredClone(run.snapshots[0]), {
    ...structuredClone(run.snapshots[0]),
    title: "Second saved version",
    fetchedAt: "2026-12-02T18:02:00Z",
  });
  await mockApi(page, run);
  await page.goto("/");
  await expect(
    page.getByText("Clarify delivery pricing", { exact: true }),
  ).toHaveCount(2);
  await page
    .getByText("Northstar offers free delivery.", { exact: true })
    .click();
  await page.getByText("Provider mentions (1)", { exact: true }).click();
  await expect(page.getByText("Verbatim quote verified")).toHaveCount(1);
  await page.getByRole("tab", { name: "Responses (2)" }).click();
  await page
    .getByRole("tabpanel", { name: "Responses (2)" })
    .getByText("What does Northstar offer?", { exact: true })
    .filter({ visible: true })
    .first()
    .click();
  await expect(page.getByText("Cited sources", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Website evidence (1)" }).click();
  await expect(page.getByText("Shipping policy", { exact: true })).toHaveCount(
    0,
  );
  await page.getByText("Second saved version", { exact: true }).click();
  await expect(page.getByText("H2: Details", { exact: true })).toHaveCount(2);
  expect(keyErrors).toEqual([]);
});

test("new-run modal preserves drafts and guards submission until a failed request can be retried", async ({
  page,
}) => {
  await mockApi(page);
  let posts = 0;
  let releaseRequest = () => {};
  const requestReady = new Promise<void>((resolve) => {
    releaseRequest = resolve;
  });
  await page.route("**/api/runs", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    posts++;
    if (posts !== 1) return route.fallback();
    await requestReady;
    return route.fulfill({
      status: 503,
      json: { error: "The run could not be saved. Please try again." },
    });
  });
  await page.goto("/");
  await expect(page.getByLabel("Brand name", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "New run", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "New visibility run",
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Brand name", { exact: true }).fill("Draft brand");
  await dialog
    .getByLabel("Brand website", { exact: true })
    .fill("https://draft.example");
  await dialog
    .getByLabel("Prompt 1", { exact: true })
    .fill("Describe this brand.");
  await dialog.getByRole("button", { name: "ChatGPT", exact: true }).click();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await page.getByRole("button", { name: "New run", exact: true }).click();
  await expect(dialog.getByLabel("Brand name", { exact: true })).toHaveValue(
    "Draft brand",
  );
  await expect(dialog.getByLabel("Prompt 1", { exact: true })).toHaveValue(
    "Describe this brand.",
  );
  await dialog
    .getByRole("button", { name: "Run analysis", exact: true })
    .click();
  await expect.poll(() => posts).toBe(1);
  await expect(
    dialog.getByRole("button", { name: "Run analysis", exact: true }),
  ).toBeDisabled();
  await expect(
    dialog.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeDisabled();
  await expect(
    dialog.getByRole("button", { name: "Close", exact: true }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.mouse.click(10, 10);
  await dialog
    .locator("form")
    .evaluate((form: HTMLFormElement) => form.requestSubmit());
  await expect(dialog).toBeVisible();
  expect(posts).toBe(1);
  releaseRequest();
  await expect(dialog.getByRole("alert")).toContainText(
    "The run could not be saved. Please try again.",
  );
  await expect(dialog.getByLabel("Brand name", { exact: true })).toHaveValue(
    "Draft brand",
  );
  await expect(
    dialog.getByRole("button", { name: "Run analysis", exact: true }),
  ).toBeEnabled();
  await dialog
    .getByRole("button", { name: "Run analysis", exact: true })
    .click();
  await expect.poll(() => posts).toBe(2);
  await expect(dialog).not.toBeVisible();
});
