import { expect, test, type Page } from "@playwright/test";
import type {
  Claim,
  Project,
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
  projectId: "test-project",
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

const project: Project = {
  id: "test-project",
  description: "",
  prompts: [],
  brandName: fixture.brandName,
  brandUrl: fixture.brandUrl,
  createdAt: fixture.createdAt,
  archivedAt: null,
  runCount: 1,
};

async function mockApi(
  page: Page,
  initialRun: RunDetail | null = null,
  initialProjects: Project[] = [project],
) {
  let run = initialRun ? structuredClone(initialRun) : null;
  const submissions: unknown[] = [];
  let projects = structuredClone(initialProjects);
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/schedule"))
      return route.fulfill({ json: { schedule: null } });
    if (path === "/api/projects") {
      if (request.method() === "POST") {
        const created = { ...project, ...request.postDataJSON(), runCount: 0 };
        projects = [created, ...projects];
        return route.fulfill({ status: 201, json: created });
      }
      return route.fulfill({ json: { projects } });
    }
    if (
      path === "/api/projects/test-project" ||
      path === "/api/projects/test-project/restore"
    ) {
      if (request.method() === "PATCH")
        projects[0] = { ...projects[0], ...request.postDataJSON() };
      else
        projects[0].archivedAt =
          request.method() === "DELETE" ? "2026-12-03T17:00:00Z" : null;
      return route.fulfill({ json: projects[0] });
    }
    if (path === "/api/providers")
      return route.fulfill({ json: { providers: capabilities } });
    if (path === "/api/runs" && request.method() === "POST") {
      submissions.push(request.postDataJSON());
      run = {
        ...structuredClone(fixture),
        status: "queued",
        projectId: request.postDataJSON().projectId,
        prompts: request.postDataJSON().prompts,
        providers: request.postDataJSON().providers,
        responses: [],
        snapshots: [],
        analysis: null,
        providerDurationsMs: {},
      };
      return route.fulfill({ status: 202, json: { id: run.id } });
    }
    if (path === "/api/runs")
      return route.fulfill({
        json: {
          runs:
            run &&
            run.projectId ===
              new URL(request.url()).searchParams.get("projectId")
              ? [run]
              : [],
        },
      });
    if (path === "/api/claims/claim-1" && request.method() === "PATCH") {
      const body = request.postDataJSON() as { override: Claim["override"] };
      if (run?.analysis) run.analysis.claims[0].override = body.override;
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ json: run });
  });
  return submissions;
}

test("requires providers and nonempty prompts; add/remove and maximum count", async ({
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
  await page
    .getByLabel("Prompt 1", { exact: true })
    .fill("What does Northstar offer?");
  await page.getByRole("button", { name: "ChatGPT", exact: true }).click();
  await page.getByRole("button", { name: "Run analysis", exact: true }).click();
  await expect(page.getByText("Run queued", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("dialog", { name: "New visibility run", exact: true }),
  ).not.toBeVisible();
  expect(submissions).toEqual([
    {
      projectId: project.id,
      prompts: ["What does Northstar offer?"],
      providers: ["chatgpt"],
    },
  ]);
  await page.getByRole("button", { name: "New run", exact: true }).click();
  await expect(page.getByLabel("Brand name", { exact: true })).toHaveCount(0);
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
  await expect.poll(() => requests.length).toBe(before.length + 4);
  for (const path of [
    "/api/projects",
    "/api/providers",
    "/api/runs",
    "/api/runs/test-run",
  ])
    expect(requests.filter((request) => request === path)).toHaveLength(
      before.filter((request) => request === path).length + 1,
    );
});

test("active runs refresh results every second and stop polling after the final status", async ({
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
    if (path === "/api/projects")
      return route.fulfill({ json: { projects: [project] } });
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
  ).toBeVisible({ timeout: 3000 });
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
    if (path === "/api/projects")
      return route.fulfill({ json: { projects: [project] } });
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
    if (path === "/api/projects")
      return route.fulfill({ json: { projects: [project] } });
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

test("recommendations distinguish verification from website conflicts without relabelling legacy advice", async ({
  page,
}) => {
  const browserErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });
  page.on("pageerror", (error) => browserErrors.push(error.message));
  const run = structuredClone(fixture);
  run.analysis!.recommendations.push(
    {
      kind: "investigation",
      priority: "low",
      title: "Verify regional pricing and availability",
      description:
        "Check the Netherlands checkout before drawing conclusions about local prices. The captured USD prices do not establish a website error.",
      evidenceUrls: ["https://northstar.example/shipping"],
    },
    {
      kind: "website-correction",
      priority: "high",
      title: "Reconcile conflicting delivery charges",
      description:
        "The captured delivery pages state different charges for the same service.",
      evidenceUrls: ["https://northstar.example/shipping"],
    },
  );
  await mockApi(page, run);
  await page.goto("/");
  const analysis = page.getByRole("tabpanel", {
    name: "Analysis & claims",
    exact: true,
  });
  await expect(
    analysis.getByText("Verification needed", { exact: true }),
  ).toHaveCount(1);
  await expect(
    analysis.getByText("Website conflict", { exact: true }),
  ).toHaveCount(1);
  await expect(
    analysis.getByText("Verify regional pricing and availability", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    analysis.getByText("Reconcile conflicting delivery charges", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    analysis.getByText("Clarify delivery pricing", { exact: true }),
  ).toBeVisible();
  await expect(analysis.getByText("low priority", { exact: true })).toHaveCount(
    1,
  );
  await expect(
    analysis.getByText("high priority", { exact: true }),
  ).toHaveCount(2);
  await analysis.screenshot({
    path: "/private/tmp/ns-pw-recommendation-kinds-desktop.png",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await analysis.screenshot({
    path: "/private/tmp/ns-pw-recommendation-kinds-mobile.png",
  });
  expect(browserErrors).toEqual([]);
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
  await dialog
    .getByLabel("Prompt 1", { exact: true })
    .fill("Describe this brand.");
  await dialog.getByRole("button", { name: "ChatGPT", exact: true }).click();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await page.getByRole("button", { name: "New run", exact: true }).click();
  await expect(dialog.getByLabel("Brand name", { exact: true })).toHaveCount(0);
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
  await expect(dialog.getByLabel("Brand name", { exact: true })).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "Run analysis", exact: true }),
  ).toBeEnabled();
  await dialog
    .getByRole("button", { name: "Run analysis", exact: true })
    .click();
  await expect.poll(() => posts).toBe(2);
  await expect(dialog).not.toBeVisible();
});

test("creates a project with validated brand details before allowing a run", async ({
  page,
}) => {
  const submissions = await mockApi(page, null, []);
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "New run", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "New project", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New project", exact: true });
  await dialog.getByLabel("Brand name", { exact: true }).fill("Northstar");
  await dialog.getByLabel("Brand website", { exact: true }).fill("invalid-url");
  await dialog
    .getByRole("button", { name: "Create project", exact: true })
    .click();
  await expect(
    dialog.getByText(
      "Enter a complete HTTP or HTTPS website URL without credentials.",
    ),
  ).toBeVisible();
  await dialog
    .getByLabel("Brand website", { exact: true })
    .fill("https://northstar.example");
  await dialog
    .getByRole("button", { name: "Create project", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByRole("region", { name: "Projects", exact: true }),
  ).toContainText("Northstar");
  await page.getByRole("button", { name: "New run", exact: true }).click();
  const runDialog = page.getByRole("dialog", {
    name: "New visibility run",
    exact: true,
  });
  await expect(runDialog).toContainText("Project: Northstar");
  await expect(runDialog.getByLabel("Brand name", { exact: true })).toHaveCount(
    0,
  );
  await runDialog
    .getByLabel("Prompt 1", { exact: true })
    .fill("Describe the pricing.");
  await runDialog.getByRole("button", { name: "Claude", exact: true }).click();
  await runDialog
    .getByRole("button", { name: "Run analysis", exact: true })
    .click();
  await expect
    .poll(() => submissions)
    .toEqual([
      {
        projectId: project.id,
        prompts: ["Describe the pricing."],
        providers: ["claude"],
      },
    ]);
});

test("archives and restores a project while retaining its run history", async ({
  page,
}) => {
  await mockApi(page, fixture);
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Northstar", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Archive project", exact: true })
    .click();
  await expect(
    page.getByText(
      "Its runs and analysis history will remain available. You can restore it later.",
    ),
  ).toBeVisible();
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Restore project", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "New run", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByText(fixture.analysis!.summary, { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Restore project", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "New run", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Archive project", exact: true }),
  ).toBeVisible();
});

test("project prompts seed new runs while custom prompts remain a run-only draft", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const defaults = [
    "Compare Northstar features.",
    "Describe Northstar pricing.",
  ];
  const saved = {
    ...project,
    description: "Monthly competitor monitoring",
    prompts: defaults,
  };
  const submissions = await mockApi(page, fixture, [saved]);
  await page.goto("/");
  await expect(
    page.getByRole("region", { name: "Projects", exact: true }),
  ).toContainText(saved.description);
  await page.getByRole("button", { name: "New run", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "New visibility run",
    exact: true,
  });
  await expect(
    dialog.getByRole("radio", { name: "Use project prompts", exact: true }),
  ).toBeChecked();
  await expect(dialog.getByText(defaults[0], { exact: true })).toBeVisible();
  await expect(dialog.getByText(defaults[1], { exact: true })).toBeVisible();
  await dialog.screenshot({
    path: "/private/tmp/ns-pw-project-prompts-run-desktop.png",
    animations: "disabled",
  });
  await dialog
    .getByRole("radio", { name: "Customize for this run", exact: true })
    .check();
  await expect(dialog.getByLabel("Prompt 1", { exact: true })).toHaveValue(
    defaults[0],
  );
  await dialog
    .getByLabel("Prompt 1", { exact: true })
    .fill("A one-off pricing question.");
  await dialog.getByRole("button", { name: "Claude", exact: true }).click();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "New run", exact: true }).click();
  await expect(dialog.getByLabel("Prompt 1", { exact: true })).toHaveValue(
    "A one-off pricing question.",
  );
  await dialog
    .getByRole("button", { name: "Run analysis", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect
    .poll(() => submissions)
    .toEqual([
      {
        projectId: project.id,
        prompts: ["A one-off pricing question.", defaults[1]],
        providers: ["claude"],
      },
    ]);
  await page.getByRole("button", { name: "New run", exact: true }).click();
  await expect(
    dialog.getByRole("radio", { name: "Use project prompts", exact: true }),
  ).toBeChecked();
  await expect(dialog.getByText(defaults[0], { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Gemini", exact: true }).click();
  await dialog
    .getByRole("button", { name: "Run analysis", exact: true })
    .click();
  await expect.poll(() => submissions.length).toBe(2);
  expect(submissions[1]).toEqual({
    projectId: project.id,
    prompts: defaults,
    providers: ["gemini"],
  });
});

test("editing project defaults updates future runs and descriptions without changing saved run prompts", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mockApi(page, fixture, [
    { ...project, prompts: ["Old default prompt."] },
  ]);
  await page.goto("/");
  await page.getByRole("button", { name: "Edit project", exact: true }).click();
  const editor = page.getByRole("dialog", {
    name: "Edit project",
    exact: true,
  });
  await expect(editor.getByLabel("Brand name", { exact: true })).toBeDisabled();
  await editor
    .getByLabel("Description", { exact: true })
    .fill("Tracks product claims every week.");
  await editor
    .getByLabel("Prompt 1", { exact: true })
    .fill("Compare Northstar integrations.");
  await page.screenshot({
    path: "/private/tmp/ns-pw-project-edit-desktop.png",
    animations: "disabled",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() =>
      editor.evaluate((element) => element.scrollWidth <= element.clientWidth),
    )
    .toBe(true);
  await page.screenshot({
    path: "/private/tmp/ns-pw-project-edit-mobile.png",
    animations: "disabled",
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await editor
    .getByRole("button", { name: "Save project", exact: true })
    .click();
  await expect(editor).not.toBeVisible();
  await expect(
    page.getByRole("region", { name: "Projects", exact: true }),
  ).toContainText("Tracks product claims every week.");
  await expect(
    page.getByRole("complementary", { name: "Run details", exact: true }),
  ).toContainText(fixture.prompts[0]);
  await page.getByRole("button", { name: "New run", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "New visibility run",
    exact: true,
  });
  await expect(
    dialog.getByText("Compare Northstar integrations.", { exact: true }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Select project", exact: true })
    .click();
  await expect(
    page
      .locator(".ant-select-dropdown")
      .getByText("Tracks product claims every week.", { exact: true }),
  ).toBeVisible();
});

test("switching projects replaces a cancelled custom draft with that project's defaults", async ({
  page,
}) => {
  const second = {
    ...project,
    id: "second-project",
    brandName: "Second brand",
    brandUrl: "https://second.example",
    prompts: ["Question for the second brand."],
  };
  await mockApi(page, fixture, [
    { ...project, prompts: ["Question for Northstar."] },
    second,
  ]);
  await page.goto("/");
  await page.getByRole("button", { name: "New run", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "New visibility run",
    exact: true,
  });
  await dialog
    .getByRole("radio", { name: "Customize for this run", exact: true })
    .check();
  await dialog
    .getByLabel("Prompt 1", { exact: true })
    .fill("Only for Northstar.");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Select project", exact: true })
    .click();
  await page.getByRole("option", { name: /Second brand/ }).click();
  await page.getByRole("button", { name: "New run", exact: true }).click();
  await expect(
    dialog.getByRole("radio", { name: "Use project prompts", exact: true }),
  ).toBeChecked();
  await expect(
    dialog.getByText(second.prompts[0], { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByText("Only for Northstar.", { exact: true }),
  ).toHaveCount(0);
});

test("project selection scopes run requests and ignores a late previous project's history", async ({
  page,
}) => {
  const secondProject = {
    ...project,
    id: "second-project",
    brandName: "Second brand",
    brandUrl: "https://second.example",
  };
  const thirdProject = {
    ...project,
    id: "third-project",
    brandName: "Third brand",
    brandUrl: "https://third.example",
  };
  let releaseSecond = () => {};
  const pendingSecond = new Promise<void>((resolve) => {
    releaseSecond = resolve;
  });
  let secondDelivered = false;
  const historyRequests: string[] = [];
  const otherRun = (target: Project): RunDetail => ({
    ...structuredClone(fixture),
    id: `${target.id}-run`,
    projectId: target.id,
    brandName: target.brandName,
    brandUrl: target.brandUrl,
  });
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/projects")
      return route.fulfill({
        json: { projects: [project, secondProject, thirdProject] },
      });
    if (url.pathname === "/api/providers")
      return route.fulfill({ json: { providers: capabilities } });
    if (url.pathname === "/api/runs") {
      const projectId = url.searchParams.get("projectId")!;
      historyRequests.push(projectId);
      if (projectId === secondProject.id) {
        await pendingSecond;
        await route.fulfill({ json: { runs: [otherRun(secondProject)] } });
        secondDelivered = true;
        return;
      }
      return route.fulfill({
        json: {
          runs: [
            projectId === thirdProject.id ? otherRun(thirdProject) : fixture,
          ],
        },
      });
    }
    return route.fulfill({
      json: url.pathname.includes(thirdProject.id)
        ? otherRun(thirdProject)
        : fixture,
    });
  });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Northstar", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "Select project", exact: true })
    .click();
  await page
    .getByText("Second brand · second.example", { exact: true })
    .last()
    .click();
  await expect
    .poll(() => historyRequests.includes(secondProject.id))
    .toBe(true);
  await expect(
    page.getByRole("heading", { name: "Northstar", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("combobox", { name: "Select project", exact: true })
    .click();
  await page
    .getByText("Third brand · third.example", { exact: true })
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
  expect(historyRequests).toEqual([
    project.id,
    secondProject.id,
    thirdProject.id,
  ]);
});
