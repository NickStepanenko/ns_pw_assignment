import type { PageSnapshot } from "./types";

const MAX_EXCERPT_CHARACTERS = 1400;
const EXCERPT_OVERLAP_CHARACTERS = 200;
const MAX_PAGE_CHARACTERS = 12000;
const MAX_TOTAL_CHARACTERS = 50000;

function fullCoverageCost(length: number) {
  const additionalExcerpts = Math.ceil(
    Math.max(0, length - MAX_EXCERPT_CHARACTERS) /
      (MAX_EXCERPT_CHARACTERS - EXCERPT_OVERLAP_CHARACTERS),
  );
  return length + additionalExcerpts * EXCERPT_OVERLAP_CHARACTERS;
}

function allocatePageBudgets(pages: PageSnapshot[]) {
  const demand = pages.map((page) =>
    Math.min(MAX_PAGE_CHARACTERS, fullCoverageCost(page.text.length)),
  );
  const budgets = pages.map(() => 0);
  let remaining = MAX_TOTAL_CHARACTERS;
  let pending = demand.flatMap((amount, index) => (amount ? [index] : []));
  // Redistribute the unused share of a short page before dividing the rest
  // equally among longer pages. Page order only breaks single-character ties.
  while (remaining && pending.length) {
    const share = Math.floor(remaining / pending.length);
    for (const index of pending) {
      const grant = Math.min(demand[index] - budgets[index], share || 1);
      budgets[index] += grant;
      remaining -= grant;
      if (!remaining) break;
    }
    pending = pending.filter((index) => budgets[index] < demand[index]);
  }
  return budgets;
}

export function prepareReviewEvidence(pages: PageSnapshot[]): {
  pages: {
    page: PageSnapshot;
    excerpts: { id: string; text: string }[];
  }[];
  excerptsById: Map<string, { url: string; quote: string }>;
  truncated: boolean;
} {
  const budgets = allocatePageBudgets(pages);
  const excerptsById = new Map<string, { url: string; quote: string }>();
  let truncated = false;
  const prepared = pages.map((page, pageIndex) => {
    const excerpts: { id: string; text: string }[] = [];
    let remaining = budgets[pageIndex];
    let start = 0;
    let coveredUntil = 0;
    while (remaining && coveredUntil < page.text.length) {
      const length = Math.min(
        MAX_EXCERPT_CHARACTERS,
        remaining,
        page.text.length - start,
      );
      // Do not spend the last few budget characters repeating a previous
      // excerpt without adding any new source text.
      if (excerpts.length && length <= EXCERPT_OVERLAP_CHARACTERS) break;
      const text = page.text.slice(start, start + length);
      const id = `page-${pageIndex + 1}-excerpt-${excerpts.length + 1}`;
      excerpts.push({ id, text });
      excerptsById.set(id, { url: page.url, quote: text });
      remaining -= length;
      coveredUntil = start + length;
      start = coveredUntil - EXCERPT_OVERLAP_CHARACTERS;
    }
    if (coveredUntil < page.text.length) truncated = true;
    return { page, excerpts };
  });
  return { pages: prepared, excerptsById, truncated };
}
