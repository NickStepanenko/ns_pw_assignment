export function normalizePageUrl(value: string): string {
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error(
      "Only public HTTP(S) URLs without credentials are supported.",
    );
  if (url.port && !["80", "443"].includes(url.port))
    throw new Error("Only standard website ports are supported.");
  url.hash = "";
  return url.href;
}

export function isBrandUrl(value: string, brandUrl: string): boolean {
  try {
    return (
      new URL(normalizePageUrl(value)).origin ===
      new URL(normalizePageUrl(brandUrl)).origin
    );
  } catch {
    return false;
  }
}

export function brandUrls(values: readonly string[], brandUrl: string) {
  return [
    ...new Set(
      values
        .filter((value) => isBrandUrl(value, brandUrl))
        .map(normalizePageUrl),
    ),
  ];
}
