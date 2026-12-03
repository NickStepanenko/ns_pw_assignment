import { expect, test, type Page } from "@playwright/test";
import type { Project, RunDetail } from "../../src/features/visibility/types";

const project: Project = {
  id: "competitor-project",
  brandName: "Northstar",
  brandUrl: "https://northstar.example/",
  description: "Track competitor visibility.",
  prompts: ["Compare coding options."],
  competitorBrands: ["Google"],
  createdAt: "2026-12-03T10:00:00Z",
  archivedAt: null,
  runCount: 1,
};
const run: RunDetail = {
  id: "competitor-run",
  projectId: project.id,
  brandName: project.brandName,
  brandUrl: project.brandUrl,
  competitorBrands: ["OpenAI", "C++ Studio", "GitHub"],
  prompts: project.prompts,
  providers: ["chatgpt", "gemini"],
  providerDurationsMs: {},
  createdAt: "2026-12-03T10:01:00Z",
  status: "partial",
  responses: [
    {
      id: "successful-answer",
      provider: "chatgpt",
      prompt: "Compare coding options.",
      model: "mock-model",
      status: "succeeded",
      text: "Northstar compares OpenAI and C++ Studio. OPENAI offers tools. [OpenAI](https://openai.example/) is linked. OpenAICompatible is unrelated. https://other.example/OpenAI and user@openai.example are addresses.",
      citations: [],
      sources: [
        { id: "source-1", url: "https://github.example/", title: "GitHub" },
      ],
      durationMs: 1200,
      usage: {
        inputTokens: 10,
        outputTokens: 20,
        totalTokens: 30,
        estimatedCost: null,
      },
      error: null,
      searchEnabled: true,
    },
    {
      id: "failed-answer",
      provider: "gemini",
      prompt: "Failed answer prompt.",
      model: "mock-model",
      status: "failed",
      text: "OpenAI",
      citations: [],
      durationMs: 1000,
      usage: {
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        estimatedCost: null,
      },
      error: "Provider failed before returning a usable answer.",
      searchEnabled: true,
    },
  ],
  snapshots: [],
  analysis: null,
  error: null,
};

async function mockCompetitors(page: Page, historical: RunDetail = run) {
  let savedProject = structuredClone(project);
  const updates: Partial<Project>[] = [];
  const creates: Partial<Project>[] = [];
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (url.pathname === "/api/providers")
      return route.fulfill({
        json: {
          providers: ["chatgpt", "gemini"].map((id) => ({
            id,
            configured: true,
            model: "mock-model",
            route: "Mock provider",
            search: true,
            batch: false,
            note: "No external calls",
          })),
        },
      });
    if (url.pathname === "/api/projects") {
      if (method === "POST") {
        const input = route.request().postDataJSON() as Partial<Project>;
        creates.push(input);
        return route.fulfill({
          status: 201,
          json: { ...savedProject, ...input, id: "new-competitor-project" },
        });
      }
      return route.fulfill({ json: { projects: [savedProject] } });
    }
    if (url.pathname.endsWith("/schedule"))
      return route.fulfill({ json: { schedule: null } });
    if (url.pathname === `/api/projects/${project.id}` && method === "PATCH") {
      const input = route.request().postDataJSON() as Partial<Project>;
      updates.push(input);
      savedProject = { ...savedProject, ...input };
      return route.fulfill({ json: savedProject });
    }
    if (url.pathname === "/api/runs")
      return route.fulfill({ json: { runs: [historical] } });
    if (url.pathname === `/api/runs/${historical.id}`)
      return route.fulfill({ json: historical });
    return route.fulfill({
      status: 404,
      json: { error: "Unexpected request" },
    });
  });
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Edit project", exact: true }),
  ).toBeVisible();
  return { updates, creates };
}

test("project competitor strings normalize, validate, clear and preserve the saved run list", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const { updates } = await mockCompetitors(page);
  await page.getByRole("button", { name: "Edit project", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "Edit project",
    exact: true,
  });
  const field = dialog.getByLabel("Competitor brands", { exact: true });
  await expect(field).toHaveValue("Google");
  await field.fill(
    Array.from({ length: 31 }, (_, index) => `Brand ${index}`).join("; "),
  );
  await dialog
    .getByRole("button", { name: "Save project", exact: true })
    .click();
  await expect(
    dialog.getByText("Enter no more than 30 competitor brands.", {
      exact: true,
    }),
  ).toBeVisible();
  expect(updates).toHaveLength(0);
  await field.fill("X".repeat(401));
  await dialog
    .getByRole("button", { name: "Save project", exact: true })
    .click();
  await expect(
    dialog.getByText("Each competitor brand must be 400 characters or fewer.", {
      exact: true,
    }),
  ).toBeVisible();
  expect(updates).toHaveLength(0);
  await field.fill("  Google; OpenAI ; google;; C++   Studio; OPENAI; ");
  await expect(
    dialog.getByText("Each competitor brand must be 400 characters or fewer.", {
      exact: true,
    }),
  ).not.toBeVisible();
  await field.evaluate((element) =>
    element.scrollIntoView({ block: "center" }),
  );
  await dialog.screenshot({
    path: "/private/tmp/ns-pw-competitor-project-desktop.png",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await dialog
      .locator(".ant-modal-body")
      .evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  await dialog.screenshot({
    path: "/private/tmp/ns-pw-competitor-project-mobile.png",
  });
  await dialog
    .getByRole("button", { name: "Save project", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  expect(updates[0].competitorBrands).toEqual([
    "Google",
    "OpenAI",
    "C++ Studio",
  ]);
  const projects = page.getByRole("region", { name: "Projects", exact: true });
  await expect(projects).toContainText(
    "Competitor brands: Google; OpenAI; C++ Studio",
  );
  const details = page.getByRole("complementary", {
    name: "Run details",
    exact: true,
  });
  await expect(details).toContainText(
    "Competitor brands: OpenAI; C++ Studio; GitHub",
  );
  await page.getByRole("button", { name: "New run", exact: true }).click();
  const newRun = page.getByRole("dialog", {
    name: "New visibility run",
    exact: true,
  });
  await expect(newRun).toContainText(
    "Competitor brands: Google; OpenAI; C++ Studio",
  );
  await newRun.getByRole("button", { name: "Cancel", exact: true }).click();
  await projects
    .getByRole("button", { name: "Edit project", exact: true })
    .click();
  await field.fill(" ; ; ");
  await dialog
    .getByRole("button", { name: "Save project", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  expect(updates[1].competitorBrands).toEqual([]);
  await expect(projects).toContainText("Competitor brands: None configured");
  await expect(details).toContainText(
    "Competitor brands: OpenAI; C++ Studio; GitHub",
  );
});

test("new projects submit a normalized semicolon competitor list", async ({
  page,
}) => {
  const { creates } = await mockCompetitors(page);
  await page.getByRole("button", { name: "New project", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New project", exact: true });
  await dialog.getByLabel("Brand name", { exact: true }).fill("Fresh Brand");
  await dialog
    .getByLabel("Brand website", { exact: true })
    .fill("https://fresh.example/");
  await dialog
    .getByLabel("Competitor brands", { exact: true })
    .fill(" OpenAI ; Google; openai ; ");
  await dialog
    .getByRole("button", { name: "Create project", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  expect(creates[0].competitorBrands).toEqual(["OpenAI", "Google"]);
});

test("responses show literal competitor counts beside brand counts, with failed requests unavailable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await mockCompetitors(page);
  await page.getByRole("tab", { name: "Responses (2)", exact: true }).click();
  const responses = page.getByRole("tabpanel", {
    name: "Responses (2)",
    exact: true,
  });
  await responses
    .getByRole("button", { name: /ChatGPT succeeded Compare coding options/ })
    .click();
  await expect(
    responses.getByText("1 (1 name, 0 website)", { exact: true }),
  ).toBeVisible();
  await expect(responses.getByText("4 total", { exact: true })).toBeVisible();
  await expect(responses.getByText("OpenAI: 3", { exact: true })).toBeVisible();
  await expect(
    responses.getByText("C++ Studio: 1", { exact: true }),
  ).toBeVisible();
  await expect(responses.getByText("GitHub: 0", { exact: true })).toBeVisible();
  await responses
    .getByRole("button", { name: /Detected competitor mentions \(4\)/ })
    .click();
  await expect(responses.getByText(/Characters \d+–\d+/)).toHaveCount(4);
  await responses.screenshot({
    path: "/private/tmp/ns-pw-competitor-responses-desktop.png",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await responses.screenshot({
    path: "/private/tmp/ns-pw-competitor-responses-mobile.png",
  });
  await responses
    .getByRole("button", { name: /Gemini failed Failed answer prompt/ })
    .click();
  const failed = responses
    .locator(".ant-collapse-item")
    .filter({ has: page.getByText("Provider request failed", { exact: true }) })
    .last();
  await expect(failed).toContainText("Competitor mentions in answer");
  await expect(failed.getByText("Unavailable", { exact: true })).toHaveCount(4);
  await expect(failed.getByText("OpenAI: 1", { exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("legacy runs do not inherit the project's current competitor list", async ({
  page,
}) => {
  const legacy = { ...run, competitorBrands: undefined };
  await mockCompetitors(page, legacy);
  await page.getByRole("tab", { name: "Responses (2)", exact: true }).click();
  const responses = page.getByRole("tabpanel", {
    name: "Responses (2)",
    exact: true,
  });
  await responses
    .getByRole("button", { name: /ChatGPT succeeded Compare coding options/ })
    .click();
  await expect(
    responses.getByText("No competitors tracked for this run", { exact: true }),
  ).toBeVisible();
  await expect(responses.getByText("Google: 0", { exact: true })).toHaveCount(
    0,
  );
  await expect(
    responses.getByRole("button", { name: /Detected competitor mentions/ }),
  ).toHaveCount(0);
});

test("long competitor names fit response counts and matched occurrences on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const brandName = "Competitor".repeat(40);
  await mockCompetitors(page, {
    ...run,
    competitorBrands: [brandName],
    responses: [{ ...run.responses[0], text: `${brandName} offers a plan.` }],
  });
  await page.getByRole("tab", { name: "Responses (1)", exact: true }).click();
  const responses = page.getByRole("tabpanel", {
    name: "Responses (1)",
    exact: true,
  });
  await responses
    .getByRole("button", { name: /ChatGPT succeeded Compare coding options/ })
    .click();
  await expect(
    responses.getByText(`${brandName}: 1`, { exact: true }),
  ).toBeVisible();
  await responses
    .getByRole("button", { name: /Detected competitor mentions \(1\)/ })
    .click();
  await expect(
    responses.getByText("Characters 1–400", { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});
