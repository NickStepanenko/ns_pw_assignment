export const MAX_COMPETITOR_BRANDS = 30;
export const MAX_COMPETITOR_BRAND_LENGTH = 400;

export function normalizeCompetitorBrands(names: string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const value of names) {
    const name = value.trim().replace(/\s+/gu, " ");
    if (!name) continue;
    const key = name.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(name);
  }
  return normalized;
}

export function parseCompetitorBrands(input: string): string[] {
  return normalizeCompetitorBrands(input.split(";"));
}
