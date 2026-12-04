import { expect, test, type Locator, type Page } from "@playwright/test";
import type {
  Claim,
  Project,
  RunDetail,
} from "../../src/features/visibility/types";

const project: Project = {
  id: "pricing-project",
  brandName: "Northstar",
  brandUrl: "https://northstar.example/",
  description: "Check regional prices.",
  prompts: ["What are the best price-wise coding tools?"],
  createdAt: "2026-12-03T10:00:00Z",
  archivedAt: null,
  runCount: 1,
  region: {
    countryCode: "NL",
    currency: "EUR",
    language: "en-GB",
    timeZone: "Europe/Amsterdam",
  },
};
const quotedPrice = "Northstar Pro costs USD 20 per month.";
const run: RunDetail = {
  id: "pricing-run",
  projectId: project.id,
  brandName: project.brandName,
  brandUrl: project.brandUrl,
  createdAt: "2026-12-03T10:01:00Z",
  status: "completed",
  region: project.region,
  prompts: project.prompts,
  providers: ["perplexity"],
  providerDurationsMs: { perplexity: 1000 },
  responses: [
    {
      id: "pricing-response",
      provider: "perplexity",
      prompt: project.prompts[0],
      model: "mock-model",
      status: "succeeded",
      text: `${quotedPrice} The Netherlands checkout price and VAT are unverified.`,
      citations: ["https://northstar.example/pricing"],
      durationMs: 1000,
      usage: {
        inputTokens: 10,
        outputTokens: 20,
        totalTokens: 30,
        estimatedCost: 0.001,
      },
      error: null,
      searchEnabled: true,
    },
  ],
  snapshots: [
    {
      url: "https://northstar.example/pricing",
      fetchedAt: "2026-12-03T10:02:00Z",
      status: "succeeded",
      error: null,
      title: "Northstar pricing",
      description: "Public pricing page",
      headings: [],
      text: quotedPrice,
      structuredData: [],
      canonicalUrl: "https://northstar.example/pricing",
      openGraph: {},
      descriptions: [],
      internalLinks: [],
      robots: [],
    },
  ],
  analysis: {
    summary: "The captured public page displays a USD price.",
    recommendations: [],
    model: "mock-analysis",
    error: null,
    usage: {
      inputTokens: 10,
      outputTokens: 20,
      totalTokens: 30,
      estimatedCost: 0.001,
    },
    responseCoverage: [
      {
        responseId: "pricing-response",
        provider: "perplexity",
        status: "extracted",
        claimCount: 1,
      },
    ],
    claims: [
      {
        id: "pricing-claim",
        text: "Northstar Pro costs USD 20 per month.",
        mentions: [
          {
            responseId: "pricing-response",
            provider: "perplexity",
            prompt: project.prompts[0],
            quote: quotedPrice,
            citedUrl: "https://northstar.example/pricing",
          },
        ],
        evidence: [
          {
            url: "https://northstar.example/pricing",
            quote: quotedPrice,
            verdict: "Supports",
            verified: true,
          },
        ],
        outcome: "Confirmed",
        verdict: "Supports",
        override: null,
        needsUpdateUrls: [],
      },
    ],
  },
  error: null,
};

async function mockPricing(page: Page, initial: RunDetail = run) {
  const saved = structuredClone(initial);
  const overrides: Claim["override"][] = [];
  let overrideError: string | null = null;
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/providers")
      return route.fulfill({
        json: {
          providers: [
            {
              id: "perplexity",
              configured: true,
              model: "mock-model",
              route: "Mock provider",
              search: true,
              batch: false,
              note: "No external calls",
            },
          ],
        },
      });
    if (url.pathname === "/api/projects")
      return route.fulfill({ json: { projects: [project] } });
    if (url.pathname.endsWith("/schedule"))
      return route.fulfill({ json: { schedule: null } });
    if (url.pathname === "/api/runs")
      return route.fulfill({ json: { runs: [saved] } });
    if (url.pathname === `/api/runs/${saved.id}`)
      return route.fulfill({ json: saved });
    if (
      url.pathname.startsWith("/api/claims/") &&
      route.request().method() === "PATCH"
    ) {
      const { override } = route.request().postDataJSON() as {
        override: Claim["override"];
      };
      overrides.push(override);
      if (overrideError) {
        const error = overrideError;
        overrideError = null;
        return route.fulfill({ status: 500, json: { error } });
      }
      const claim = saved.analysis?.claims.find(
        (claim) =>
          claim.id === decodeURIComponent(url.pathname.split("/").at(-1)!),
      );
      if (!claim)
        return route.fulfill({
          status: 404,
          json: { error: "Claim not found" },
        });
      claim.override = override;
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({
      status: 404,
      json: { error: "Unexpected mock request" },
    });
  });
  await page.goto("/");
  if (saved.analysis) {
    await expect(
      page.getByRole("heading", { name: "Brand claims", exact: true }),
    ).toBeVisible();
  } else {
    await expect(
      page.getByText(
        "No final analysis is available. Provider responses are preserved in the Responses tab.",
      ),
    ).toBeVisible();
  }
  return {
    saved,
    overrides,
    failNextOverride: (message: string) => {
      overrideError = message;
    },
  };
}

function providerRow(page: Page) {
  return page
    .getByRole("row")
    .filter({ has: page.getByText("Perplexity", { exact: true }) });
}

function regionalWarningButton(page: Page, provider = "Perplexity") {
  return page.getByRole("button", {
    name: `${provider}: Local price unverified`,
    exact: true,
  });
}

async function warningContent(page: Page, button: Locator) {
  await expect(button).toHaveAttribute("aria-expanded", "true");
  const contentId = await button.getAttribute("aria-controls");
  expect(contentId).toBeTruthy();
  const content = page.locator(`[id="${contentId}"]`);
  await expect(content).toBeVisible();
  await expect(content).toContainText("Factual scores are unchanged.");
  return content;
}

async function expectInlineProviderWarning(page: Page) {
  const provider = await providerRow(page)
    .getByText("Perplexity", { exact: true })
    .boundingBox();
  const button = await regionalWarningButton(page).boundingBox();
  expect(provider).not.toBeNull();
  expect(button).not.toBeNull();
  expect(button!.x).toBeGreaterThanOrEqual(provider!.x + provider!.width);
  expect(
    Math.abs(
      provider!.y + provider!.height / 2 - button!.y - button!.height / 2,
    ),
  ).toBeLessThan(2);
}

async function expectTagFitsText(tag: Locator) {
  const { actual, intrinsic } = await tag.evaluate((element) => {
    const text = document.createRange();
    text.selectNodeContents(element);
    const style = getComputedStyle(element);
    return {
      actual: element.getBoundingClientRect().width,
      intrinsic:
        text.getBoundingClientRect().width +
        parseFloat(style.paddingLeft) +
        parseFloat(style.paddingRight) +
        parseFloat(style.borderLeftWidth) +
        parseFloat(style.borderRightWidth),
    };
  });
  expect(Math.abs(actual - intrinsic)).toBeLessThan(2);
}

function localPricingNotice(page: Page) {
  return page.getByText("Local pricing unverified", { exact: true });
}

function noticesPanel(page: Page) {
  return page.getByRole("button", { name: /Run notices/ }).locator("..");
}

async function openNotices(page: Page) {
  await page.getByRole("button", { name: /Run notices/ }).click();
}

async function expectNoRegionalAlert(page: Page) {
  await expect(
    page.getByRole("alert").filter({ hasText: /local pric|regional pric/i }),
  ).toHaveCount(0);
  await expect(
    page.getByText("Overall result incomplete: regional pricing coverage", {
      exact: true,
    }),
  ).toHaveCount(0);
}

test("unverified local prices keep factual scores and a single compact notice on desktop and mobile", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.setViewportSize({ width: 1440, height: 1100 });
  await mockPricing(page);
  await expect(
    page.getByRole("columnheader", { name: "Final score", exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("complementary", { name: "Run details" })
      .getByText("Completed", { exact: true }),
  ).toBeVisible();
  await expect(localPricingNotice(page)).toHaveCount(1);
  const row = providerRow(page);
  await expect(row).toContainText("Confirmed");
  await expect(row).toContainText("Supports");
  await expect(regionalWarningButton(page)).toBeVisible();
  await expect(
    row.getByText("Local price unverified", { exact: true }),
  ).toHaveCount(0);
  await expectInlineProviderWarning(page);
  const warningButton = regionalWarningButton(page);
  for (const method of ["keyboard", "click", "hover"]) {
    await page.mouse.move(0, 0);
    if (method === "keyboard") {
      await warningButton.focus();
      await warningButton.press("Enter");
    } else if (method === "hover") {
      await warningButton.hover();
    } else {
      await warningButton.click();
    }
    const content = await warningContent(page, warningButton);
    await expect(content).toContainText("Netherlands");
    await expect(content).toContainText("EUR");
    if (method !== "hover") await warningButton.press("Escape");
    await page.mouse.move(0, 0);
    await expect(content).not.toBeVisible();
    await expect(warningButton).toHaveAttribute("aria-expanded", "false");
  }
  await expect(
    row.getByRole("cell", { name: "100.0%", exact: true }),
  ).toBeVisible();
  const claim = page.getByRole("button", {
    name: /Northstar Pro costs USD 20 per month/,
  });
  await expect(claim).toContainText("Score: 100%");
  await expect(
    claim.getByText("Local price unverified", { exact: true }),
  ).toHaveCount(1);
  await expectTagFitsText(
    claim.getByText("Local price unverified", { exact: true }),
  );
  await claim.click();
  await expect(
    page.getByText("Supports · 100%", { exact: true }).first(),
  ).toBeVisible();
  await expectNoRegionalAlert(page);
  await openNotices(page);
  await expect(noticesPanel(page)).toContainText(
    "Factual scores are unchanged.",
  );
  await expect(localPricingNotice(page)).toHaveCount(1);
  await page.screenshot({
    path: "/private/tmp/ns-pw-regional-informational-desktop.png",
    fullPage: true,
    animations: "disabled",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expectInlineProviderWarning(page);
  await expectTagFitsText(
    claim.getByText("Local price unverified", { exact: true }),
  );
  await expect(localPricingNotice(page)).toBeVisible();
  await expectNoRegionalAlert(page);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "/private/tmp/ns-pw-regional-informational-mobile.png",
    fullPage: true,
    animations: "disabled",
  });
  await page.getByRole("checkbox", { name: "Inaccurate", exact: true }).click();
  await expect(
    page.getByText("Reviewed: inaccurate", { exact: true }),
  ).toBeVisible();
  await expect(
    row.getByRole("cell", { name: "0.0%", exact: true }),
  ).toBeVisible();
  await expect(claim).toContainText("Score: 0%");
  await expect(claim).toContainText("Local price unverified");
  await expect(localPricingNotice(page)).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("verified Netherlands EUR pricing retains its evidence score and shows capture diagnostics", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  const local = structuredClone(run);
  const quote =
    "In the Netherlands, Northstar Pro costs EUR 20 per month including VAT.";
  const claim = local.analysis!.claims[0];
  claim.text = quote;
  claim.mentions[0].quote = quote;
  claim.evidence[0].quote = quote;
  claim.regionalPricing = {
    status: "verified",
    reason: "The page explicitly confirms the Netherlands EUR offer.",
    evidence: claim.evidence,
  };
  local.responses[0].text = quote;
  local.analysis!.summary = "The captured page confirms the Netherlands offer.";
  local.snapshots[0].text = quote;
  local.snapshots[0].capture = {
    method: "server-html",
    requestedLanguage: "en-GB",
    contentLanguage: "en",
    htmlLanguage: "en-NL",
    finalUrl: "https://northstar.example/nl/pricing",
  };
  local.snapshots[0].localizedLinks = [
    { language: "en-NL", url: "https://northstar.example/nl/pricing" },
  ];
  await mockPricing(page, local);
  await expect(providerRow(page)).toContainText("100.0%");
  await expect(localPricingNotice(page)).toHaveCount(0);
  await page
    .getByRole("button", {
      name: /In the Netherlands, Northstar Pro costs EUR/,
    })
    .click();
  await expect(
    page.getByText("Regional pricing verified", { exact: true }),
  ).toBeVisible();
  const regionalTag = page.getByText("Regional pricing verified", {
    exact: true,
  });
  await expectTagFitsText(regionalTag);
  await expect(regionalWarningButton(page)).toHaveCount(0);
  await page.screenshot({
    path: "/private/tmp/ns-pw-regional-tag-desktop.png",
    fullPage: true,
    animations: "disabled",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expectTagFitsText(regionalTag);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "/private/tmp/ns-pw-regional-tag-mobile.png",
    fullPage: true,
    animations: "disabled",
  });
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page
    .getByRole("tab", { name: "Website evidence (1)", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Northstar pricing succeeded", exact: true })
    .click();
  await expect(
    page.getByText("Server HTML; JavaScript and checkout are not rendered", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Requested language", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("en-GB", { exact: true })).toBeVisible();
  await expect(page.getByText("HTML language", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Advertised language pages", { exact: true }),
  ).toBeVisible();
});

test("regionless historical facts retain evidence scores without fabricated capture metadata", async ({
  page,
}) => {
  const historical = structuredClone(run);
  historical.region = null;
  await mockPricing(page, historical);
  await expect(providerRow(page)).toContainText("100.0%");
  await expect(localPricingNotice(page)).toHaveCount(0);
  await page
    .getByRole("tab", { name: "Website evidence (1)", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Northstar pricing succeeded", exact: true })
    .click();
  await expect(
    page.getByText("Not recorded for this saved page", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Requested language", { exact: true }),
  ).toHaveCount(0);
});

test("saved regional evidence can use a country heading above the price", async ({
  page,
}) => {
  const local = structuredClone(run);
  const claim = local.analysis!.claims[0];
  const price = "Northstar Pro costs €21.99/month.";
  const captured = "Nederland\n\nNorthstar Pro\n\n€ 21,99 EUR/maand";
  claim.text = price;
  claim.mentions[0].quote = price;
  claim.evidence[0].quote = "€ 21,99 EUR/maand";
  claim.regionalPricing = {
    status: "verified",
    reason:
      "The captured Netherlands pricing section lists the monthly EUR offer.",
    evidence: [{ ...claim.evidence[0], quote: captured }],
  };
  local.responses[0].text = price;
  local.analysis!.summary =
    "The captured Netherlands section confirms the monthly EUR price; VAT inclusion is unspecified.";
  local.snapshots[0].text = captured;
  local.snapshots[0].capture = {
    method: "server-html",
    requestedLanguage: "en-GB",
    contentLanguage: null,
    htmlLanguage: "nl-NL",
    finalUrl: "https://northstar.example/nl/pricing",
  };
  await mockPricing(page, local);
  await expect(providerRow(page)).toContainText("100.0%");
  await expect(localPricingNotice(page)).toHaveCount(0);
  await page
    .getByRole("button", { name: /Northstar Pro costs €21.99/ })
    .click();
  await expect(
    page.getByText("Regional pricing verified", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Local price unverified", { exact: true }),
  ).toHaveCount(0);
});

test("a pricing request without accepted claims shows zero with no evaluated claims and a local-price notice", async ({
  page,
}) => {
  const missing = structuredClone(run);
  missing.analysis!.claims = [];
  missing.analysis!.responseCoverage = [
    {
      responseId: "pricing-response",
      provider: "perplexity",
      status: "no-claims",
      claimCount: 0,
    },
  ];
  await mockPricing(page, missing);
  await expect(localPricingNotice(page)).toHaveCount(1);
  await expect(providerRow(page)).toContainText("No claims extracted");
  await expect(regionalWarningButton(page)).toBeVisible();
  await expect(providerRow(page)).toContainText("No evaluated claims");
  await expect(
    providerRow(page).getByText("0%", { exact: true }),
  ).toBeVisible();
  await expect(providerRow(page)).toContainText("0% of 0");
  await expect(providerRow(page)).not.toContainText("Unavailable");
  await expectNoRegionalAlert(page);
  await expect(
    page
      .getByRole("complementary", { name: "Run details" })
      .getByText("Completed", { exact: true }),
  ).toBeVisible();
});

test("regional warnings remain provider-specific without changing shared-claim factual scores", async ({
  page,
}) => {
  const mixed = structuredClone(run);
  const claim = mixed.analysis!.claims[0];
  const localQuote =
    "In the Netherlands, Northstar Pro costs EUR 20 per month including VAT.";
  claim.text = "Northstar Pro is a paid subscription.";
  const localEvidence = [{ ...claim.evidence[0], quote: localQuote }];
  const incomplete: NonNullable<Claim["regionalPricing"]> = {
    status: "incomplete",
    reason: "The Netherlands EUR price was not verified for this source.",
    evidence: [],
  };
  const verified: NonNullable<Claim["regionalPricing"]> = {
    status: "verified",
    reason: "The captured quotation identifies the Netherlands EUR price.",
    evidence: localEvidence,
  };
  claim.regionalPricing = incomplete;
  claim.mentions.push({
    ...claim.mentions[0],
    provider: "chatgpt",
    responseId: "local-response",
    quote: localQuote,
  });
  claim.providerAssessments = [
    {
      provider: "perplexity",
      outcome: "Confirmed",
      verdict: "Supports",
      evidence: claim.evidence,
      regionalPricing: incomplete,
    },
    {
      provider: "chatgpt",
      outcome: "Confirmed",
      verdict: "Supports",
      evidence: localEvidence,
      regionalPricing: verified,
    },
  ];
  mixed.providers.push("chatgpt");
  mixed.responses.push({
    ...mixed.responses[0],
    id: "local-response",
    provider: "chatgpt",
    text: localQuote,
  });
  mixed.analysis!.responseCoverage!.push({
    responseId: "local-response",
    provider: "chatgpt",
    status: "extracted",
    claimCount: 1,
  });
  await mockPricing(page, mixed);
  await expect(regionalWarningButton(page)).toBeVisible();
  await expect(providerRow(page)).toContainText("100.0%");
  const localRow = page
    .getByRole("row")
    .filter({ has: page.getByText("ChatGPT", { exact: true }) });
  await expect(localRow).toContainText("100.0%");
  await expect(regionalWarningButton(page, "ChatGPT")).toHaveCount(0);
  await expect(localPricingNotice(page)).toHaveCount(1);
  await expectNoRegionalAlert(page);
});

test("one provider's verified prices do not hide another provider's missing prices", async ({
  page,
}) => {
  const missingSource = structuredClone(run);
  const claim = missingSource.analysis!.claims[0];
  const localQuote =
    "In the Netherlands, Northstar Pro costs EUR 20 per month including VAT.";
  claim.text = localQuote;
  claim.mentions[0].quote = localQuote;
  claim.evidence[0].quote = localQuote;
  claim.regionalPricing = {
    status: "verified",
    reason: "The Netherlands EUR offer is identified in the captured page.",
    evidence: claim.evidence,
  };
  missingSource.responses[0].text = localQuote;
  missingSource.analysis!.summary =
    "The captured page confirms the Netherlands EUR offer.";
  missingSource.snapshots[0].text = localQuote;
  missingSource.providers.push("chatgpt");
  missingSource.providerDurationsMs = {
    ...missingSource.providerDurationsMs,
    chatgpt: 1000,
  };
  missingSource.responses.push({
    ...missingSource.responses[0],
    id: "missing-price-response",
    provider: "chatgpt",
    text: "Northstar helps with coding.",
  });
  missingSource.analysis!.responseCoverage!.push({
    responseId: "missing-price-response",
    provider: "chatgpt",
    status: "no-claims",
    claimCount: 0,
  });
  await mockPricing(page, missingSource);
  await expect(providerRow(page)).toContainText("100.0%");
  const missingRow = page
    .getByRole("row")
    .filter({ has: page.getByText("ChatGPT", { exact: true }) });
  await expect(regionalWarningButton(page, "ChatGPT")).toBeVisible();
  await expect(missingRow).toContainText("No claims extracted");
  await expect(missingRow).toContainText("No evaluated claims");
  await expect(missingRow.getByText("0%", { exact: true })).toBeVisible();
  await expect(missingRow).toContainText("0% of 0");
  await expect(missingRow).not.toContainText("Unavailable");
  await expect(localPricingNotice(page)).toHaveCount(1);
  await openNotices(page);
  await expect(noticesPanel(page)).toContainText(/1 pricing claim.*verified/);
  await expect(noticesPanel(page)).toContainText("ChatGPT");
  await expect(noticesPanel(page)).toContainText(
    "Factual scores are unchanged.",
  );
  await expectNoRegionalAlert(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(localPricingNotice(page)).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "/private/tmp/ns-pw-regional-mixed-coverage-mobile.png",
    fullPage: true,
    animations: "disabled",
  });
});

test("legacy source assessments retain factual scores without borrowing merged regional verification", async ({
  page,
}) => {
  const legacySource = structuredClone(run);
  const claim = legacySource.analysis!.claims[0];
  claim.text = "Northstar Pro is a paid subscription.";
  claim.regionalPricing = {
    status: "verified",
    reason: "The merged claim has regional evidence.",
    evidence: [
      {
        ...claim.evidence[0],
        quote:
          "In the Netherlands, Northstar Pro costs EUR 20 per month including VAT.",
      },
    ],
  };
  claim.providerAssessments = [
    {
      provider: "perplexity",
      outcome: "Confirmed",
      verdict: "Supports",
      evidence: claim.evidence,
    },
  ];
  await mockPricing(page, legacySource);
  await expect(regionalWarningButton(page)).toBeVisible();
  await expect(providerRow(page)).toContainText("100.0%");
  await page
    .getByRole("button", { name: /Northstar Pro is a paid subscription/ })
    .click();
  await page
    .getByRole("button", { name: "Provider mentions (1)", exact: true })
    .click();
  await expect(
    page.getByText("Local price unverified", { exact: true }).last(),
  ).toBeVisible();
  await expectNoRegionalAlert(page);
});

test("supported accepted claims remain visible when an evidence-review timeout leaves overall coverage incomplete", async ({
  page,
}) => {
  const partial = structuredClone(run);
  partial.status = "partial";
  partial.region = null;
  const second = structuredClone(partial.analysis!.claims[0]);
  second.id = "second-confirmed-claim";
  second.text = "Northstar exports PDF files.";
  second.mentions[0].quote = second.text;
  second.evidence[0].quote = second.text;
  partial.analysis!.claims.push(second);
  partial.responses[0].text += ` ${second.text}`;
  partial.snapshots[0].text += ` ${second.text}`;
  const reason =
    "Evidence review batch 1 timed out after 180 seconds; 10 candidate claims remain unreviewed.";
  partial.analysis!.error = reason;
  partial.analysis!.responseCoverage = [
    {
      responseId: "pricing-response",
      provider: "perplexity",
      status: "incomplete",
      claimCount: 2,
      reason,
    },
  ];
  await mockPricing(page, partial);
  const row = providerRow(page);
  await expect(row).toContainText("Coverage incomplete");
  await expect(row).not.toContainText("Extraction incomplete");
  await expect(row.getByText("100.0%", { exact: true })).toBeVisible();
  await expect(row).toContainText("100.0% of 2");
  await expect(row.getByText("Partial", { exact: true })).toBeVisible();
  await expect(row).not.toContainText("Unavailable");
  await expect(localPricingNotice(page)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /Northstar Pro costs USD 20 per month/ }),
  ).toContainText("Score: 100%");
  await expect(
    page.getByRole("button", { name: /Northstar exports PDF files/ }),
  ).toContainText("Score: 100%");
  await openNotices(page);
  await expect(noticesPanel(page)).toContainText(
    "Evidence review batch 1 timed out",
  );
  await expect(noticesPanel(page)).toContainText(
    "10 candidate claims remain unreviewed",
  );
  await expect(noticesPanel(page)).toContainText(/2 accepted claims/);
  await page.screenshot({
    path: "/private/tmp/ns-pw-coverage-incomplete-desktop.png",
    fullPage: true,
    animations: "disabled",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(noticesPanel(page)).toContainText(
    "10 candidate claims remain unreviewed",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "/private/tmp/ns-pw-coverage-incomplete-mobile.png",
    fullPage: true,
    animations: "disabled",
  });
});

test("conflicting evidence explains both comparable prices beside the captured quotations", async ({
  page,
}) => {
  const conflicting = structuredClone(run);
  conflicting.region = null;
  const claim = conflicting.analysis!.claims[0];
  const alternativeUrl = "https://northstar.example/subscription-terms";
  const alternative = "Northstar Pro costs USD 25 per month.";
  const supportingReason =
    "The pricing page lists USD 20 per month for Northstar Pro, matching this assertion.";
  const conflictingReason =
    "The assertion says USD 20 per month, but the terms page explicitly lists USD 25 per month for the same Northstar Pro plan and billing period.";
  claim.outcome = "Conflicting";
  claim.verdict = "Mixed";
  claim.evidence[0].reason = supportingReason;
  claim.evidence.push({
    ...claim.evidence[0],
    url: alternativeUrl,
    quote: alternative,
    verdict: "Contradicts",
    reason: conflictingReason,
  });
  claim.needsUpdateUrls = [alternativeUrl];
  conflicting.snapshots.push({
    ...conflicting.snapshots[0],
    url: alternativeUrl,
    text: alternative,
    title: "Northstar subscription terms",
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.setViewportSize({ width: 1440, height: 1100 });
  await mockPricing(page, conflicting);
  await expect(providerRow(page)).toContainText("Conflicting");
  const header = page.getByRole("button", {
    name: /Northstar Pro costs USD 20 per month/,
  });
  await expect(header).toContainText("Score: 30%");
  await header.click();
  await expect(page.getByText(supportingReason, { exact: true })).toBeVisible();
  await expect(
    page.getByText(conflictingReason, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(`“${alternative}”`, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Contradicts · 60%", { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: "/private/tmp/ns-pw-evidence-rationale-desktop.png",
    fullPage: true,
    animations: "disabled",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByText(conflictingReason, { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "/private/tmp/ns-pw-evidence-rationale-mobile.png",
    fullPage: true,
    animations: "disabled",
  });
  expect(errors).toEqual([]);
});

test("an unsupported VAT qualifier remains inconclusive beside a confirmed monthly price", async ({
  page,
}) => {
  const separated = structuredClone(run);
  separated.region = null;
  const price = separated.analysis!.claims[0];
  const tax = structuredClone(price);
  price.evidence[0].reason =
    "The captured page explicitly lists the same USD 20 monthly price.";
  tax.id = "vat-claim";
  tax.text = "Northstar Pro's USD 20 monthly price includes VAT.";
  tax.mentions[0].quote = tax.text;
  tax.outcome = "Inconclusive";
  tax.verdict = "Nothing relevant";
  tax.evidence[0].verdict = "Nothing relevant";
  const taxReason =
    "The page states the monthly amount but does not state whether VAT is included. Missing tax information does not contradict the provider's assertion.";
  tax.evidence[0].reason = taxReason;
  separated.analysis!.claims.push(tax);
  separated.analysis!.responseCoverage![0].claimCount = 2;
  separated.responses[0].text = `${price.text} ${tax.text}`;
  await mockPricing(page, separated);
  await expect(providerRow(page)).toContainText("Inconclusive");
  await expect(providerRow(page)).not.toContainText("Conflicting");
  await expect(
    page.getByRole("button", { name: /Northstar Pro costs USD 20 per month/ }),
  ).toContainText("Score: 100%");
  const taxHeader = page.getByRole("button", {
    name: /Northstar Pro's USD 20 monthly price includes VAT/,
  });
  await expect(taxHeader).toContainText("Score: 0%");
  await taxHeader.click();
  await expect(page.getByText(taxReason, { exact: true })).toBeVisible();
  await expect(
    page.getByText("Nothing relevant · 0%", { exact: true }),
  ).toHaveCount(2);
  await expect(page.getByText("Conflicting", { exact: true })).toHaveCount(0);
});

test("manual reviews update partial provider scores, persist after refresh and leave evidence assessments intact", async ({
  page,
}) => {
  const partial = structuredClone(run);
  partial.status = "partial";
  partial.region = null;
  const reviewed = partial.analysis!.claims[0];
  reviewed.outcome = "Conflicting";
  reviewed.verdict = "Contradicts";
  reviewed.evidence[0].verdict = "Contradicts";
  reviewed.evidence[0].quote = "Northstar Pro costs USD 25 per month.";
  reviewed.providerAssessments = [
    {
      provider: "perplexity",
      outcome: "Conflicting",
      verdict: "Contradicts",
      evidence: reviewed.evidence,
    },
  ];
  const supported = structuredClone(run.analysis!.claims[0]);
  supported.id = "supported-export-claim";
  supported.text = "Northstar exports PDF files.";
  supported.mentions[0].quote = supported.text;
  supported.evidence[0].quote = supported.text;
  partial.analysis!.claims.push(supported);
  partial.responses[0].text += ` ${supported.text}`;
  partial.snapshots[0].text = `${reviewed.evidence[0].quote} ${supported.text}`;
  const coverageReason =
    "Evidence review timed out; additional candidate claims remain unreviewed.";
  partial.analysis!.error = coverageReason;
  partial.analysis!.responseCoverage![0] = {
    responseId: "pricing-response",
    provider: "perplexity",
    status: "incomplete",
    claimCount: 2,
    reason: coverageReason,
  };
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1100 });
  const mocked = await mockPricing(page, partial);
  const row = providerRow(page);
  const claim = page.getByRole("button", {
    name: /Northstar Pro costs USD 20 per month/,
  });
  const accurate = page.getByRole("checkbox", {
    name: "Accurate",
    exact: true,
  });
  const inaccurate = page.getByRole("checkbox", {
    name: "Inaccurate",
    exact: true,
  });
  await expect(
    page.getByRole("columnheader", { name: "Final score", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("columnheader", { name: "Accurate mentions", exact: true }),
  ).toBeVisible();
  await expect(row.getByText("80.0%", { exact: true })).toBeVisible();
  await expect(row).toContainText("50.0% of 2");
  await expect(row.getByText("Partial", { exact: true })).toBeVisible();
  await expect(row).not.toContainText("Unavailable");
  await claim.click();
  await expect(claim).toContainText("Score: 60%");
  await expect(
    page.getByText("Contradicts · 60%", { exact: true }).first(),
  ).toBeVisible();

  await accurate.click();
  await expect(row.getByText("100.0%", { exact: true })).toBeVisible();
  await expect(claim).toContainText("Score: 100%");
  await expect(
    page.getByText("Reviewed: accurate", { exact: true }),
  ).toBeVisible();
  await expect(inaccurate).not.toBeChecked();
  await expect(row).toContainText("100.0% of 2");
  await expect(
    page.getByText("Contradicts · 60%", { exact: true }).first(),
  ).toBeVisible();
  await expect(row.getByText("Partial", { exact: true })).toBeVisible();
  await page.reload();
  await expect(row.getByText("100.0%", { exact: true })).toBeVisible();
  await claim.click();
  await expect(accurate).toBeChecked();
  await expect(
    page.getByText("Reviewed: accurate", { exact: true }),
  ).toBeVisible();

  await inaccurate.click();
  await expect(row.getByText("50.0%", { exact: true })).toBeVisible();
  await expect(claim).toContainText("Score: 0%");
  await expect(
    page.getByText("Reviewed: inaccurate", { exact: true }),
  ).toBeVisible();
  await expect(accurate).not.toBeChecked();
  await expect(row).toContainText("50.0% of 2");
  await expect(
    page.getByText("Contradicts · 60%", { exact: true }).first(),
  ).toBeVisible();
  await page.screenshot({
    path: "/private/tmp/ns-pw-manual-score-partial-desktop.png",
    fullPage: true,
    animations: "disabled",
  });
  await inaccurate.click();
  await expect(row.getByText("80.0%", { exact: true })).toBeVisible();
  await expect(claim).toContainText("Score: 60%");
  await expect(page.getByText(/^Reviewed:/)).toHaveCount(0);
  await expect(accurate).not.toBeChecked();
  await expect(inaccurate).not.toBeChecked();
  expect(mocked.overrides).toEqual(["accurate", "inaccurate", null]);
  expect(mocked.saved.analysis!.claims[0].override).toBeNull();

  mocked.failNextOverride("The review could not be saved. Try again.");
  await accurate.click();
  await expect(
    page.getByText("The review could not be saved. Try again."),
  ).toBeVisible();
  await expect(row.getByText("80.0%", { exact: true })).toBeVisible();
  await expect(accurate).not.toBeChecked();
  await expect(page.getByText(/^Reviewed:/)).toHaveCount(0);
  expect(mocked.saved.analysis!.claims[0].override).toBeNull();
  await page.reload();
  await expect(row.getByText("80.0%", { exact: true })).toBeVisible();
  await expect(row).toContainText("50.0% of 2");
  await page.setViewportSize({ width: 390, height: 844 });
  await claim.click();
  await expect(accurate).not.toBeChecked();
  await expect(inaccurate).not.toBeChecked();
  await row.getByText("80.0%", { exact: true }).scrollIntoViewIfNeeded();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "/private/tmp/ns-pw-manual-score-partial-mobile.png",
    fullPage: true,
    animations: "disabled",
  });
  expect(errors).toEqual([]);
});

test("providers without a final analysis show zero and no evaluated claims while missing usage stays unavailable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  const failed = structuredClone(run);
  failed.status = "failed";
  failed.analysis = null;
  failed.responses[0].status = "failed";
  failed.responses[0].text = "";
  failed.responses[0].error = "The provider request failed.";
  failed.responses[0].usage = {
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    estimatedCost: null,
  };
  const mocked = await mockPricing(page, failed);
  const row = providerRow(page);
  await expect(row).toContainText("Not analysed");
  await expect(row).toContainText("No evaluated claims");
  await expect(row.getByText("0%", { exact: true })).toBeVisible();
  await expect(row).toContainText("0% of 0");
  await expect(
    row.getByRole("cell", { name: "Unavailable", exact: true }),
  ).toHaveCount(2);
  await expect(
    page.getByText(
      "No final analysis is available. Provider responses are preserved in the Responses tab.",
    ),
  ).toBeVisible();
  await page.screenshot({
    path: "/private/tmp/ns-pw-no-evaluated-claims-desktop.png",
    fullPage: true,
    animations: "disabled",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await row
    .getByText("No evaluated claims", { exact: true })
    .scrollIntoViewIfNeeded();
  await expect(row.getByText("0%", { exact: true })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "/private/tmp/ns-pw-no-evaluated-claims-mobile.png",
    fullPage: true,
    animations: "disabled",
  });
  expect(mocked.overrides).toEqual([]);
});

test.describe("touch-friendly provider pricing warning", () => {
  test.use({ hasTouch: true });

  test("the inline warning opens on tap and fits the mobile viewport", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const mocked = await mockPricing(page);
    await expectInlineProviderWarning(page);
    const button = regionalWarningButton(page);
    await button.tap();
    const content = await warningContent(page, button);
    await expect(content).toContainText("Netherlands");
    await expect(content).toContainText("EUR");
    const bounds = await content.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
    await page.screenshot({
      path: "/private/tmp/ns-pw-provider-pricing-popup-mobile.png",
      animations: "disabled",
    });
    await button.tap();
    await expect(content).not.toBeVisible();
    await expect(button).toHaveAttribute("aria-expanded", "false");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    expect(mocked.overrides).toEqual([]);
  });
});
