import assert from "node:assert/strict";
import test from "node:test";
import { prepareReviewEvidence } from "./review-evidence";
import type { PageSnapshot } from "./types";

function page(text: string, url = "https://example.com/"): PageSnapshot {
  return {
    url,
    text,
    fetchedAt: "2026-12-04T00:00:00Z",
    status: "succeeded",
    error: null,
    title: "Pricing",
    description: "",
    headings: [],
    structuredData: [],
    canonicalUrl: null,
    openGraph: {},
    descriptions: [],
    internalLinks: [],
    robots: [],
  };
}

function countText(result: ReturnType<typeof prepareReviewEvidence>) {
  return result.pages.reduce(
    (total, item) =>
      total +
      item.excerpts.reduce((sum, excerpt) => sum + excerpt.text.length, 0),
    0,
  );
}

test("review evidence has stable unique IDs and maps exact contiguous source passages", () => {
  const text = Array.from({ length: 600 }, (_, index) => `word-${index} `).join(
    "",
  );
  const pages = [page(text), page(text.slice(0, 1000)), page("")];
  const result = prepareReviewEvidence(pages);
  assert.deepEqual(result, prepareReviewEvidence(pages));
  assert.equal(result.pages.length, pages.length);
  const ids = result.pages.flatMap(({ excerpts }) =>
    excerpts.map(({ id }) => id),
  );
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(result.excerptsById.size, ids.length);
  for (const [index, item] of result.pages.entries()) {
    assert.equal(
      item.page,
      pages[index],
      "Original full snapshots remain available.",
    );
    let expectedStart = 0;
    for (const excerpt of item.excerpts) {
      assert.equal(
        excerpt.text,
        item.page.text.slice(
          expectedStart,
          expectedStart + excerpt.text.length,
        ),
      );
      assert.ok(excerpt.text.length <= 1400);
      assert.deepEqual(result.excerptsById.get(excerpt.id), {
        url: item.page.url,
        quote: excerpt.text,
      });
      expectedStart += excerpt.text.length - 200;
    }
  }
  assert.equal(result.truncated, false);
});

test("overlapping excerpts retain an offer that crosses a chunk boundary", () => {
  const offer = "Acme Pro includes advanced coding tools. EUR 21.99 per month.";
  const text = `${"a".repeat(1370)}${offer}${"b".repeat(1800)}`;
  const result = prepareReviewEvidence([page(text)]);
  assert.equal(result.pages[0].excerpts[0].text.includes(offer), false);
  assert.ok(result.pages[0].excerpts.some(({ text }) => text.includes(offer)));
  const excerpts = result.pages[0].excerpts;
  for (let index = 1; index < excerpts.length; index++) {
    assert.equal(
      excerpts[index - 1].text.slice(-200),
      excerpts[index].text.slice(0, 200),
    );
  }
  assert.equal(result.truncated, false);
});

test("review text budgets include overlap and remain fair across long pages", () => {
  const pages = Array.from({ length: 20 }, (_, index) =>
    page("x".repeat(20000), `https://example.com/page-${index}`),
  );
  const result = prepareReviewEvidence(pages);
  const costs = result.pages.map(({ excerpts }) =>
    excerpts.reduce((sum, { text }) => sum + text.length, 0),
  );
  assert.ok(countText(result) <= 50000);
  assert.ok(costs.every((cost) => cost <= 12000));
  assert.ok(costs.every((cost) => cost === costs[0]));
  assert.equal(result.truncated, true);
  const single = prepareReviewEvidence([page("x".repeat(20000))]);
  assert.equal(countText(single), 12000);
  assert.equal(single.truncated, true);
});

test("short pages release their unused shares to longer pages", () => {
  const pages = [
    page("s".repeat(100)),
    ...Array.from({ length: 6 }, (_, index) =>
      page("x".repeat(20000), `https://example.com/page-${index}`),
    ),
    page("t".repeat(100)),
  ];
  const result = prepareReviewEvidence(pages);
  const costs = result.pages.map(({ excerpts }) =>
    excerpts.reduce((sum, { text }) => sum + text.length, 0),
  );
  assert.equal(costs[0], 100);
  assert.equal(costs.at(-1), 100);
  assert.ok(costs.slice(1, -1).every((cost) => cost === 8300));
  assert.equal(countText(result), 50000);
  assert.equal(result.truncated, true);
});

test("truncation reports omitted source text rather than the presence of multiple excerpts", () => {
  for (const length of [0, 1, 200, 1400, 1401, 2600, 10000, 10400]) {
    const text = "x".repeat(length);
    const result = prepareReviewEvidence([page(text)]);
    assert.equal(
      result.truncated,
      false,
      `All ${length} source characters fit.`,
    );
    const excerpts = result.pages[0].excerpts;
    const restored = excerpts
      .map(({ text }, index) => (index ? text.slice(200) : text))
      .join("");
    assert.equal(restored, text);
  }
  assert.equal(
    prepareReviewEvidence([page("x".repeat(10401))]).truncated,
    true,
  );
  assert.deepEqual(prepareReviewEvidence([]), {
    pages: [],
    excerptsById: new Map(),
    truncated: false,
  });
});
