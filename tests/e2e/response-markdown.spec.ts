import { expect, test, type Page } from "@playwright/test";
import type {
  ProviderResponse,
  RunDetail,
} from "../../src/features/visibility/types";

const markdown = [
  "# Premiere Pro overview",
  "",
  "**Professional editing** with *Creative Cloud* integration and ~~legacy pricing~~.",
  "",
  "## Strengths",
  "",
  "- Multicam editing",
  "- Audio tools",
  "  - Speech enhancement",
  "",
  "1. Import footage",
  "2. Export the timeline",
  "",
  "| Plan | Price | Platforms |",
  "| --- | ---: | --- |",
  "| Premiere Pro | $23.99/month | Windows and macOS |",
  "",
  "> Prices depend on the selected plan.",
  "",
  "Use `sequence.export()` to export.",
  "",
  "```javascript",
  'const exportOptions = { format: "QuickTime", resolution: "3840x2160", codec: "Apple ProRes 422 HQ", audio: "PCM 48kHz" };',
  "```",
  "",
  "[Official plans](https://www.adobe.com/products/premiere/plans.html)",
  "",
  "- [x] Review platform support",
  "- [ ] Choose a plan",
  "",
  "[Unsafe link](javascript:alert%281%29)",
  "",
  "![Provider illustration](https://tracking.example/pixel.png)",
  "",
  '<iframe src="https://tracking.example/frame"></iframe>',
  "",
  "<script>window.markdownExecuted = true</script>",
].join("\n");

async function openResponse(
  page: Page,
  overrides: Partial<ProviderResponse> = {},
) {
  const run: RunDetail = {
    id: "markdown-run",
    projectId: "markdown-project",
    brandName: "Adobe",
    brandUrl: "https://www.adobe.com/products/premiere/plans.html",
    createdAt: "2026-12-03T10:00:00Z",
    status: "completed",
    providers: ["gemini"],
    prompts: ["Compare professional editing options."],
    error: null,
    providerDurationsMs: { gemini: 1000 },
    analysis: null,
    snapshots: [],
    responses: [
      {
        id: "markdown-response",
        provider: "gemini",
        model: "test-model",
        prompt: "Compare professional editing options.",
        status: "succeeded",
        text: markdown,
        citations: [],
        durationMs: 1000,
        usage: {
          inputTokens: 100,
          outputTokens: 200,
          totalTokens: 300,
          estimatedCost: 0.001,
        },
        error: null,
        searchEnabled: true,
        ...overrides,
      },
    ],
  };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/providers")
      return route.fulfill({ json: { providers: [] } });
    if (path === "/api/projects")
      return route.fulfill({
        json: {
          projects: [
            {
              id: "markdown-project",
              brandName: run.brandName,
              brandUrl: run.brandUrl,
              createdAt: run.createdAt,
              archivedAt: null,
              runCount: 1,
            },
          ],
        },
      });
    if (path === "/api/runs") return route.fulfill({ json: { runs: [run] } });
    return route.fulfill({ json: run });
  });
  await page.goto("/");
  await page.getByRole("tab", { name: "Responses (1)" }).click();
  await page
    .getByRole("tabpanel", { name: "Responses (1)" })
    .getByRole("button", { name: /Gemini/ })
    .click();
  return page.getByRole("article", { name: "Provider response" });
}

test("answer brand mentions expose literal names and website occurrences independently of claims", async ({
  page,
}) => {
  await openResponse(page, {
    text: "Adobe sells creative software. Details: https://www.adobe.com/products/premiere.html. AdobeExtra is unrelated.",
    sources: [
      {
        id: "metadata-only",
        url: "https://www.adobe.com/another-page",
        title: "Adobe search metadata",
      },
    ],
  });
  await expect(
    page.getByText("2 (1 name, 1 website)", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Detected brand mentions (2)" })
    .click();
  await expect(page.getByText("Characters 1–5", { exact: true })).toBeVisible();
  await expect(page.getByText("Brand website", { exact: true })).toBeVisible();
});

test("provider Markdown renders rich content with safe links and no remote assets or HTML", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const remoteRequests: string[] = [];
  await page.route("https://tracking.example/**", async (route) => {
    remoteRequests.push(route.request().url());
    await route.abort();
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const response = await openResponse(page);
  await expect(
    response.getByRole("heading", { name: "Premiere Pro overview" }),
  ).toBeVisible();
  await expect(response.locator("strong")).toHaveText("Professional editing");
  await expect(response.locator("em").first()).toHaveText("Creative Cloud");
  await expect(response.locator("del")).toHaveText("legacy pricing");
  await expect(response.locator("ul ul li")).toHaveText("Speech enhancement");
  await expect(response.locator("ol li")).toHaveText([
    "Import footage",
    "Export the timeline",
  ]);
  await expect(
    response.getByRole("columnheader", { name: "Price" }),
  ).toBeVisible();
  await expect(
    response.getByRole("cell", { name: "$23.99/month" }),
  ).toBeVisible();
  await expect(response.locator("pre code")).toContainText(
    'format: "QuickTime"',
  );
  await expect(response.locator("blockquote")).toContainText("Prices depend");
  const link = response.getByRole("link", { name: "Official plans" });
  await expect(link).toHaveAttribute("href", /https:\/\/www.adobe.com\//);
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  await expect(response.getByRole("checkbox").first()).toBeChecked();
  await expect(response.getByRole("checkbox").first()).toBeDisabled();
  await expect(response.getByRole("link", { name: "Unsafe link" })).toHaveCount(
    0,
  );
  await expect(
    response.getByText("Unsafe link", { exact: true }),
  ).toBeVisible();
  await expect(response.getByText("Provider illustration")).toBeVisible();
  await expect(response.locator("script, iframe, img")).toHaveCount(0);
  expect(remoteRequests).toEqual([]);
  expect(errors).toEqual([]);
  await response.screenshot({
    path: "/private/tmp/ns-pw-markdown-desktop.png",
    animations: "disabled",
  });
});

const sourceResponse: Partial<ProviderResponse> = {
  text: [
    "## Source references",
    "",
    "The official plan [web:1] and another official page [web:9].",
    "",
    "External coverage [web:2], unknown source [web:3], and conflicting mappings [web:4].",
    "",
    "A different subdomain [web:7], a different scheme [web:8], and an ID without a recorded marker [web:6].",
    "",
    "Inline code: `[web:1]`.",
    "",
    "```text",
    "[web:1] [web:2]",
    "```",
    "",
    "[Existing reference [web:1]](https://www.adobe.com/existing)",
    "",
    "[Existing citation [web:1]][original]",
    "",
    "[original]: https://www.adobe.com/reference",
  ].join("\n"),
  sources: [
    {
      id: "1",
      marker: "[web:1]",
      title: "Premiere Pro plans",
      url: "https://www.adobe.com/products/premiere/plans.html#pricing",
    },
    {
      id: "2",
      marker: "[web:2]",
      title: "Third-party review",
      url: "https://reviews.example/premiere",
    },
    {
      id: "4",
      marker: "[web:4]",
      title: "First conflicting source",
      url: "https://www.adobe.com/first",
    },
    {
      id: "4",
      marker: "[web:4]",
      title: "Second conflicting source",
      url: "https://www.adobe.com/second",
    },
    {
      id: "6",
      title: "Retrieved page without an inline mapping",
      url: "https://www.adobe.com/retrieved",
    },
    {
      id: "7",
      marker: "[web:7]",
      title: "Different subdomain",
      url: "https://help.adobe.com/premiere",
    },
    {
      id: "8",
      marker: "[web:8]",
      title: "Different scheme",
      url: "http://www.adobe.com/premiere",
    },
    {
      id: "9",
      marker: "[web:9]",
      title: "Repeated identical source",
      url: "https://www.adobe.com/repeated",
    },
    {
      id: "9",
      marker: "[web:9]",
      title: "Repeated identical source",
      url: "https://www.adobe.com/repeated",
    },
  ],
};

test("recorded source markers resolve only unambiguous brand-origin mappings in prose", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const externalRequests: string[] = [];
  await page.route(/https?:\/\/(?!127\.0\.0\.1|localhost)/, async (route) => {
    externalRequests.push(route.request().url());
    await route.abort();
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const response = await openResponse(page, sourceResponse);
  const known = response.getByRole("link", { name: "[web:1]", exact: true });
  await expect(known).toHaveCount(1);
  await expect(known).toHaveAttribute(
    "href",
    "https://www.adobe.com/products/premiere/plans.html#pricing",
  );
  await expect(known).toHaveAttribute("target", "_blank");
  await expect(known).toHaveAttribute("rel", "noopener noreferrer");
  await expect(
    response.getByRole("link", { name: "[web:9]", exact: true }),
  ).toHaveAttribute("href", "https://www.adobe.com/repeated");
  for (const id of [2, 3, 4, 6, 7, 8]) {
    await expect(
      response.getByRole("link", { name: `[web:${id}]`, exact: true }),
    ).toHaveCount(0);
  }
  await expect(
    response.locator('[data-reference-status="outside-brand"]'),
  ).toHaveText(["[web:2]", "[web:7]", "[web:8]"]);
  await expect(
    response.locator('[data-reference-status="unknown"]').first(),
  ).toHaveAttribute("title", "No recorded source matches [web:3].");
  await expect(
    response.locator('[data-reference-status="ambiguous"]'),
  ).toHaveAttribute("title", /destination is ambiguous/);
  await expect(response.locator("p code")).toHaveText("[web:1]");
  await expect(response.locator("pre code")).toHaveText("[web:1] [web:2]\n");
  await expect(
    response.locator("code a, code span, a a, a span[title]"),
  ).toHaveCount(0);
  await expect(
    response.getByRole("link", { name: "Existing reference [web:1]" }),
  ).toHaveAttribute("href", "https://www.adobe.com/existing");
  await expect(
    response.getByRole("link", { name: "Existing citation [web:1]" }),
  ).toHaveAttribute("href", "https://www.adobe.com/reference");

  await expect(
    page.getByText("Premiere Pro plans", { exact: true }),
  ).not.toBeVisible();
  await page.getByRole("button", { name: "Reported sources (8)" }).click();
  await expect(
    page.getByText("Premiere Pro plans", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("ID 1", { exact: true })).toBeVisible();
  await expect(page.getByText("ID 4", { exact: true })).toHaveCount(2);
  await expect(
    page.getByText(/retrieved pages that were not cited/),
  ).toBeVisible();
  await expect(
    page.getByText("Ignored: outside brand origin", { exact: true }),
  ).toHaveCount(3);
  const panel = page.getByRole("tabpanel", { name: "Responses (1)" });
  await expect(
    panel.getByRole("link", { name: "https://reviews.example/premiere" }),
  ).toHaveCount(0);
  await expect(
    panel.getByText("https://reviews.example/premiere", { exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByRole("link", {
      name: "https://www.adobe.com/retrieved",
      exact: true,
    }),
  ).toBeVisible();
  expect(externalRequests).toEqual([]);
  expect(errors).toEqual([]);
  await panel.screenshot({
    path: "/private/tmp/ns-pw-response-sources-desktop.png",
    animations: "disabled",
  });
});

test("legacy missing mappings and newly returned empty mappings have distinct explanations", async ({
  page,
}) => {
  let response = await openResponse(page, {
    text: "A saved response [web:1].",
  });
  await expect(response.getByRole("link", { name: "[web:1]" })).toHaveCount(0);
  await expect(
    response.locator('[data-reference-status="unrecorded"]'),
  ).toHaveAttribute(
    "title",
    "Source mappings were not recorded for this saved response.",
  );
  await expect(
    page.getByText(/Source mappings were not recorded for this saved response/),
  ).toBeVisible();
  response = await openResponse(page, {
    text: "A new response [web:1].",
    sources: [],
  });
  await expect(
    response.locator('[data-reference-status="unknown"]'),
  ).toHaveAttribute("title", "No recorded source matches [web:1].");
  await expect(
    page.getByText(/No source mappings were returned for this response/),
  ).toBeVisible();
});

test("source details fit a mobile viewport without loading or linking outside origins", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openResponse(page, sourceResponse);
  await page.getByRole("button", { name: "Reported sources (8)" }).click();
  await expect(
    page.getByText("Third-party review", { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  const panel = page.getByRole("tabpanel", { name: "Responses (1)" });
  await panel.screenshot({
    path: "/private/tmp/ns-pw-response-sources-mobile.png",
    animations: "disabled",
  });
});

test("Markdown stays readable on mobile and long code scrolls within the response", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const response = await openResponse(page);
  await expect(response.getByRole("table")).toBeVisible();
  const dimensions = await response.locator("pre").evaluate((element) => ({
    width: element.clientWidth,
    contentWidth: element.scrollWidth,
  }));
  expect(dimensions.contentWidth).toBeGreaterThan(dimensions.width);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await response.screenshot({
    path: "/private/tmp/ns-pw-markdown-mobile.png",
    animations: "disabled",
  });
});
