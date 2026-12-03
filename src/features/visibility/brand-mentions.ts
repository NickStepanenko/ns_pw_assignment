import type { BrandMention, BrandMentions, CompetitorMentions } from "./types";
import { normalizeCompetitorBrands } from "./competitor-brands";
import { isBrandUrl, normalizePageUrl } from "./website-urls";

const escapePattern = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Matches are literal occurrences in the saved answer, never inferred from its
// prompt, extracted claims, search-result metadata, or the brand's website.
export function detectBrandMentions(
  text: string,
  brandName: string,
  brandUrl?: string,
): BrandMentions {
  const matches: BrandMention[] = [];
  const urlSpans: { start: number; end: number }[] = [];
  for (const match of text.matchAll(/https?:\/\/[^\s<>"`]+/giu)) {
    let value = match[0].replace(/[.,;:!?]+$/, "");
    while (
      (value.endsWith(")") &&
        (value.match(/\)/g)?.length ?? 0) >
          (value.match(/\(/g)?.length ?? 0)) ||
      value.endsWith("]")
    )
      value = value.slice(0, -1);
    const start = match.index;
    const end = start + value.length;
    urlSpans.push({ start, end });
    if (brandUrl && isBrandUrl(value, brandUrl))
      matches.push({
        kind: "website",
        text: value,
        start,
        end,
        url: normalizePageUrl(value),
      });
  }
  const insideUrl = (start: number, end: number) =>
    urlSpans.some((span) => start < span.end && end > span.start);
  // Bare domains and email addresses are address text, not prose brand names.
  // Keep these ranges separate so an exact configured bare host can still be
  // counted below as a website occurrence.
  const addressSpans = [
    ...text.matchAll(
      /(?:[\p{L}\p{N}_.+-]+@)?(?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,}(?::\d+)?(?:\/[^\s<>"`]*)?/gu,
    ),
  ].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));

  if (brandUrl) {
    try {
      const website = new URL(brandUrl);
      // A bare configured hostname also identifies the website. Do not match a
      // subdomain, lookalike suffix, email address, or a hostname inside another URL.
      const pattern = new RegExp(
        `(?<![\\p{L}\\p{N}_.@/:-])${escapePattern(website.host)}(?![\\p{L}\\p{N}_@:-]|\\.[\\p{L}\\p{N}_-])`,
        "giu",
      );
      for (const match of text.matchAll(pattern)) {
        const start = match.index;
        const end = start + match[0].length;
        if (!insideUrl(start, end))
          matches.push({
            kind: "website",
            text: match[0],
            start,
            end,
            url: website.origin,
          });
      }
    } catch {
      // The boundary validates project URLs; malformed legacy URLs have no match.
    }
  }
  const name = brandName.trim();
  if (name) {
    const pattern = new RegExp(
      `(?<![\\p{L}\\p{N}_])${name.split(/\s+/).map(escapePattern).join("\\s+")}(?![\\p{L}\\p{N}_])`,
      "giu",
    );
    for (const match of text.matchAll(pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      if (
        !insideUrl(start, end) &&
        !addressSpans.some((span) => start < span.end && end > span.start) &&
        !matches.some((item) => start < item.end && end > item.start)
      )
        matches.push({ kind: "name", text: match[0], start, end });
    }
  }
  matches.sort((a, b) => a.start - b.start || a.end - b.end);
  return {
    nameCount: matches.filter((match) => match.kind === "name").length,
    websiteCount: matches.filter((match) => match.kind === "website").length,
    total: matches.length,
    matches,
  };
}

export function detectCompetitorMentions(
  text: string,
  competitorBrands: string[],
): CompetitorMentions {
  // Names are counted independently. If both "OpenAI" and "OpenAI Codex" are
  // configured, one phrase can match both; the total sums per-brand counts.
  const brands = normalizeCompetitorBrands(competitorBrands).map(
    (brandName) => {
      const detected = detectBrandMentions(text, brandName);
      return {
        brandName,
        total: detected.nameCount,
        matches: detected.matches.map(({ text, start, end }) => ({
          text,
          start,
          end,
        })),
      };
    },
  );
  return {
    total: brands.reduce((total, brand) => total + brand.total, 0),
    brands,
  };
}
