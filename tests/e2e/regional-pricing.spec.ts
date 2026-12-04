import { expect, test, type Page } from "@playwright/test";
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
      url.pathname.endsWith("/claims/pricing-claim") &&
      route.request().method() === "PATCH"
    ) {
      const { override } = route.request().postDataJSON() as {
        override: Claim["override"];
      };
      saved.analysis!.claims[0].override = override;
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({
      status: 404,
      json: { error: "Unexpected mock request" },
    });
  });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Brand claims", exact: true }),
  ).toBeVisible();
}

function providerRow(page: Page) {
  return page
    .getByRole("row")
    .filter({ has: page.getByText("Perplexity", { exact: true }) });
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
    page.getByRole("columnheader", { name: "Evidence score", exact: true }),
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
  await expect(row).toContainText("Local price unverified");
  await expect(
    row.getByRole("cell", { name: "100.0%", exact: true }),
  ).toBeVisible();
  const claim = page.getByRole("button", {
    name: /Northstar Pro costs USD 20 per month/,
  });
  await expect(claim).toContainText("Evidence: 100%");
  await expect(
    claim.getByText("Local price unverified", { exact: true }),
  ).toHaveCount(1);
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
  await expect(claim).toContainText("Evidence: 0%");
  await expect(claim).toContainText("Local price unverified");
  await expect(localPricingNotice(page)).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("verified Netherlands EUR pricing retains its evidence score and shows capture diagnostics", async ({
  page,
}) => {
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

test("a pricing request without accepted claims remains unscored and shows a local-price notice", async ({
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
  await expect(providerRow(page)).toContainText("Local price unverified");
  await expect(
    providerRow(page).getByRole("cell", { name: "Unavailable", exact: true }),
  ).toHaveCount(2);
  await expectNoRegionalAlert(page);
  await expect(
    page
      .getByRole("complementary", { name: "Run details" })
      .getByText("Completed", { exact: true }),
  ).toBeVisible();
});

test("regional badges remain provider-specific without changing shared-claim factual scores", async ({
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
  await expect(providerRow(page)).toContainText("Local price unverified");
  await expect(providerRow(page)).toContainText("100.0%");
  const localRow = page
    .getByRole("row")
    .filter({ has: page.getByText("ChatGPT", { exact: true }) });
  await expect(localRow).toContainText("100.0%");
  await expect(localRow).not.toContainText("Local price unverified");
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
  await expect(missingRow).toContainText("Local price unverified");
  await expect(missingRow).toContainText("No claims extracted");
  await expect(
    missingRow.getByRole("cell", { name: "Unavailable", exact: true }),
  ).toHaveCount(2);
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
  await expect(providerRow(page)).toContainText("Local price unverified");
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
  await expect(
    row.getByRole("cell", { name: "Unavailable", exact: true }),
  ).toHaveCount(2);
  await expect(localPricingNotice(page)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /Northstar Pro costs USD 20 per month/ }),
  ).toContainText("Evidence: 100%");
  await expect(
    page.getByRole("button", { name: /Northstar exports PDF files/ }),
  ).toContainText("Evidence: 100%");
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
