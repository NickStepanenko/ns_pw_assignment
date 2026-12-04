import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { load } from "cheerio";
import ipaddr from "ipaddr.js";
import type { PageSnapshot, RunRegion } from "./types";
import { brandUrls, isBrandUrl, normalizePageUrl } from "./website-urls";

const MAX_PAGES = 20;
const MAX_BYTES = 1_500_000;
const MAX_TEXT = 20_000;
const FETCH_TIMEOUT = 12_000;
const MAX_REDIRECTS = 4;

export function isPublicAddress(address: string): boolean {
  try {
    return ipaddr.process(address).range() === "unicast";
  } catch {
    return false;
  }
}

function emptySnapshot(url: string): PageSnapshot {
  return {
    url,
    fetchedAt: new Date().toISOString(),
    status: "failed",
    error: null,
    title: "",
    description: "",
    headings: [],
    text: "",
    structuredData: [],
    canonicalUrl: null,
    openGraph: {},
    descriptions: [],
    internalLinks: [],
    robots: [],
  };
}

function absoluteLink(value: string | undefined, base: string): string | null {
  if (!value) return null;
  try {
    return normalizePageUrl(new URL(value, base).href);
  } catch {
    return null;
  }
}

function canonicalLanguage(value: string | undefined): string | null {
  if (!value || value.length > 100) return null;
  try {
    return Intl.getCanonicalLocales(value.trim())[0] ?? null;
  } catch {
    return null;
  }
}

function preferredLocalizedLink(
  snapshot: PageSnapshot,
  language: string | undefined,
  countryCode: string | undefined,
): string | undefined {
  if (!language) return undefined;
  const preferred = new Intl.Locale(language);
  const country = countryCode?.toUpperCase() ?? preferred.region;
  let best: { url: string; rank: number } | undefined;
  for (const link of snapshot.localizedLinks ?? []) {
    if (link.language === "x-default") continue;
    const locale = new Intl.Locale(link.language);
    // A language preference may contain a different country from the selected
    // market. Never prefer that country's page over the requested market.
    if (locale.region && locale.region !== country) continue;
    const sameLanguage =
      locale.language === preferred.language &&
      (!preferred.script ||
        !locale.script ||
        locale.script === preferred.script);
    const rank = locale.region ? (sameLanguage ? 3 : 2) : sameLanguage ? 1 : 0;
    if (rank > (best?.rank ?? 0)) best = { url: link.url, rank };
  }
  return best?.url;
}

export function extractSnapshot(
  html: string,
  requestedUrl: string,
  finalUrl = requestedUrl,
  robotsHeader?: string,
): PageSnapshot {
  if (!isBrandUrl(finalUrl, requestedUrl))
    return {
      ...emptySnapshot(requestedUrl),
      error: "Website redirect outside the brand URL origin was blocked.",
    };
  const $ = load(html);
  const cleanText = (value: string) => value.replace(/\s+/g, " ").trim();
  const title = cleanText($("title").first().text()).slice(0, 1000);
  const description =
    $('meta[name="description"]').attr("content")?.slice(0, 2000) ?? "";
  const localized = new Map<string, { language: string; url: string }>();
  $("head link[rel][hreflang][href]").each((_, element) => {
    const link = $(element);
    if (!link.attr("rel")?.toLowerCase().split(/\s+/).includes("alternate"))
      return;
    const declared = link.attr("hreflang")?.trim();
    const language =
      declared?.toLowerCase() === "x-default"
        ? "x-default"
        : canonicalLanguage(declared);
    const url = absoluteLink(link.attr("href"), finalUrl);
    if (language && url && isBrandUrl(url, requestedUrl))
      localized.set(JSON.stringify([language, url]), { language, url });
  });
  const structuredData: unknown[] = [];
  $('script[type="application/ld+json"]').each((_, element) => {
    try {
      structuredData.push(JSON.parse($(element).text()) as unknown);
    } catch {
      /* Invalid JSON-LD is not evidence. */
    }
  });
  const openGraph: Record<string, string> = {};
  $('meta[property^="og:"]').each((_, element) => {
    const key = $(element).attr("property");
    const value = $(element).attr("content");
    if (key && value) openGraph[key] = value.slice(0, 2000);
  });
  const robots = $('meta[name="robots"],meta[name="googlebot"]')
    .map((_, element) => $(element).attr("content") ?? "")
    .get();
  if (robotsHeader) robots.push(robotsHeader);
  const canonical = absoluteLink(
    $('link[rel="canonical"]').attr("href"),
    finalUrl,
  );
  const canonicalUrl =
    canonical && isBrandUrl(canonical, requestedUrl) ? canonical : null;
  $(
    'script,style,svg,noscript,iframe,canvas,nav,footer,header,[role="navigation"],[hidden],[aria-hidden="true"],form,[data-cookie-banner],#onetrust-banner-sdk,[id*="cookie-banner"],[class*="cookie-banner"],[id*="cookie-consent"],[class*="cookie-consent"],[id*="consent-banner"],[class*="consent-banner"]',
  ).remove();
  const main = $('main,[role="main"],article').first();
  const content = main.length ? main : $("body");
  const headings = content
    .find("h1,h2,h3")
    .map((_, element) => ({
      level: Number(element.tagName.slice(1)),
      text: cleanText($(element).text()).slice(0, 1000),
    }))
    .get()
    .filter((heading) => heading.text)
    .slice(0, 100);
  const descriptions = content
    .find(
      '[itemprop="description"],[itemtype*="schema.org/Product"],[itemtype*="schema.org/Service"]',
    )
    .map((_, element) => cleanText($(element).text()).slice(0, 2000))
    .get()
    .filter(Boolean)
    .slice(0, 30);
  const internalLinks = [
    ...new Set(
      content
        .find("a[href]")
        .map((_, element) => absoluteLink($(element).attr("href"), finalUrl))
        .get()
        .filter((url): url is string => !!url && isBrandUrl(url, requestedUrl)),
    ),
  ].slice(0, 50);
  // Insert separators before normalizing so adjacent block elements stay readable.
  content.find("p,div,section,article,li,br,h1,h2,h3,h4,tr").prepend(" ");
  const allText = cleanText(content.text());
  return {
    ...emptySnapshot(requestedUrl),
    status: allText ? "succeeded" : "failed",
    error: !allText
      ? "No readable HTML text was found. JavaScript-only pages are not rendered."
      : allText.length > MAX_TEXT
        ? "Page text was truncated to the snapshot size limit."
        : null,
    title,
    description,
    headings,
    text: allText.slice(0, MAX_TEXT),
    structuredData: structuredData.slice(0, 20),
    canonicalUrl,
    openGraph,
    descriptions,
    internalLinks,
    robots: robots.filter(Boolean),
    localizedLinks: [...localized.values()].slice(0, 100),
    capture: {
      method: "server-html",
      requestedLanguage: null,
      contentLanguage: null,
      htmlLanguage: canonicalLanguage($("html").attr("lang")),
      finalUrl: normalizePageUrl(finalUrl),
    },
  };
}

async function publicAddresses(url: URL, signal: AbortSignal) {
  signal.throwIfAborted();
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local")
  )
    throw new Error("Private or local destinations are blocked.");
  const addresses = isIP(hostname)
    ? [{ address: hostname, family: isIP(hostname) }]
    : await new Promise<{ address: string; family: number }[]>(
        (resolve, reject) => {
          const abort = () => reject(new Error("Website lookup timed out."));
          signal.addEventListener("abort", abort, { once: true });
          lookup(hostname, { all: true, verbatim: true })
            .then(resolve, reject)
            .finally(() => signal.removeEventListener("abort", abort));
        },
      );
  signal.throwIfAborted();
  if (
    !addresses.length ||
    addresses.some((address) => !isPublicAddress(address.address))
  )
    throw new Error(
      "Private, reserved, or non-public destinations are blocked.",
    );
  return addresses;
}

async function download(
  urlValue: string,
  signal: AbortSignal,
  brandUrl: string,
  language?: string,
  redirects = 0,
): Promise<{
  html: string;
  finalUrl: string;
  robots?: string;
  contentLanguage?: string;
}> {
  if (!isBrandUrl(urlValue, brandUrl))
    throw new Error(
      "Website redirect outside the brand URL origin was blocked.",
    );
  const url = new URL(normalizePageUrl(urlValue));
  const addresses = await publicAddresses(url, signal);
  const destination =
    addresses.find((address) => address.family === 4) ?? addresses[0];
  return new Promise((resolve, reject) => {
    // Connect to the checked IP, preserving Host and TLS SNI. No second DNS lookup
    // is possible, so a DNS rebinding cannot redirect the connection internally.
    const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(
      {
        protocol: url.protocol,
        hostname: destination.address,
        family: destination.family,
        port: url.port || undefined,
        servername: isIP(url.hostname.replace(/^\[|\]$/g, ""))
          ? undefined
          : url.hostname,
        path: url.pathname + url.search,
        method: "GET",
        agent: false,
        signal,
        headers: {
          Host: url.host,
          "User-Agent": "BrandVisibilityResearch/1.0",
          Accept: "text/html,application/xhtml+xml",
          "Accept-Encoding": "identity",
          ...(language ? { "Accept-Language": language } : {}),
        },
      },
      (response) => {
        const status = response.statusCode ?? 0;
        if (
          [301, 302, 303, 307, 308].includes(status) &&
          response.headers.location
        ) {
          response.destroy();
          if (redirects >= MAX_REDIRECTS) {
            reject(new Error("Too many website redirects."));
            return;
          }
          const target = new URL(response.headers.location, url).href;
          download(target, signal, brandUrl, language, redirects + 1).then(
            resolve,
            reject,
          );
          return;
        }
        if (status < 200 || status >= 300) {
          response.destroy();
          reject(new Error(`Website returned HTTP ${status}.`));
          return;
        }
        const contentType = response.headers["content-type"] ?? "";
        if (!/^(text\/html|application\/xhtml\+xml)(;|$)/i.test(contentType)) {
          response.destroy();
          reject(new Error("Only HTML website content can be analysed."));
          return;
        }
        if (
          response.headers["content-encoding"] &&
          response.headers["content-encoding"] !== "identity"
        ) {
          response.destroy();
          reject(new Error("The website did not provide uncompressed HTML."));
          return;
        }
        if (Number(response.headers["content-length"] ?? 0) > MAX_BYTES) {
          response.destroy();
          reject(new Error("Website exceeds the HTML size limit."));
          return;
        }
        let bytes = 0;
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > MAX_BYTES) {
            response.destroy(new Error("Website exceeds the HTML size limit."));
            return;
          }
          chunks.push(chunk);
        });
        response.on("error", reject);
        response.on("end", () =>
          resolve({
            html: Buffer.concat(chunks).toString("utf8"),
            finalUrl: url.href,
            robots: String(response.headers["x-robots-tag"] ?? ""),
            contentLanguage: String(response.headers["content-language"] ?? "")
              .trim()
              .slice(0, 200),
          }),
        );
      },
    );
    request.on("error", reject);
    request.end();
  });
}

export async function collectSnapshots(
  urls: string[],
  brandUrl: string,
  options: {
    includeInternalLinks?: boolean;
    language?: string;
    region?: RunRegion | null;
  } = {},
): Promise<PageSnapshot[]> {
  const requestedLanguage = options.language ?? options.region?.language;
  const language = requestedLanguage
    ? Intl.getCanonicalLocales(requestedLanguage)[0]
    : undefined;
  const seeds = brandUrls(urls, brandUrl);
  type Target = { url: string; depth: 0 | 1; discoveredFrom?: string[] };
  async function fetchPages(targets: Target[], offset: number) {
    const snapshots: PageSnapshot[] = new Array(targets.length);
    let next = 0;
    async function worker() {
      while (next < targets.length) {
        const index = next++;
        const target = targets[index];
        const { url } = target;
        if (offset + index >= MAX_PAGES) {
          snapshots[index] = {
            ...emptySnapshot(url),
            ...target,
            error: `Not fetched: the ${MAX_PAGES}-page per-analysis limit was reached.`,
          };
          continue;
        }
        try {
          const result = await download(
            url,
            AbortSignal.timeout(FETCH_TIMEOUT),
            brandUrl,
            language,
          );
          const extracted = extractSnapshot(
            result.html,
            url,
            result.finalUrl,
            result.robots,
          );
          snapshots[index] = {
            ...extracted,
            capture: extracted.capture && {
              ...extracted.capture,
              requestedLanguage: language ?? null,
              contentLanguage: result.contentLanguage || null,
            },
            ...target,
          };
        } catch (error) {
          const message =
            error instanceof Error &&
            /^(Private|Only |Too many|Website |The website)/.test(error.message)
              ? error.message
              : "Website could not be fetched within the time limit. Check its availability and public access.";
          snapshots[index] = {
            ...emptySnapshot(url),
            ...target,
            error: message,
          };
        }
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(4, targets.length) }, worker),
    );
    return snapshots;
  }
  // Complete the seed set first so cited pages always have priority over links.
  const snapshots = await fetchPages(
    seeds.map((url) => ({ url, depth: 0 })),
    0,
  );
  if (!options.includeInternalLinks) return snapshots;
  const known = new Set(seeds);
  for (const snapshot of snapshots)
    if (snapshot.capture) known.add(snapshot.capture.finalUrl);
  const children = new Map<string, Target>();
  function addChild(url: string, parent: string) {
    if (known.has(url)) return;
    const target = children.get(url);
    if (target) {
      if (!target.discoveredFrom!.includes(parent))
        target.discoveredFrom!.push(parent);
    } else children.set(url, { url, depth: 1, discoveredFrom: [parent] });
  }
  // Advertised locale variants share the one-level budget. Put the best match
  // from each seed ahead of ordinary internal links, without guessing URLs or
  // treating hreflang as proof of the prices or billing market on that page.
  for (const snapshot of snapshots) {
    if (snapshot.status !== "succeeded") continue;
    const localized = preferredLocalizedLink(
      snapshot,
      language,
      options.region?.countryCode,
    );
    if (localized && isBrandUrl(localized, brandUrl))
      addChild(localized, snapshot.url);
  }
  for (const snapshot of snapshots) {
    if (snapshot.status !== "succeeded") continue;
    for (const url of brandUrls(snapshot.internalLinks, brandUrl))
      addChild(url, snapshot.url);
  }
  // This is deliberately one extra pass: links found in children are retained
  // as page metadata but never added to the fetch queue.
  return [
    ...snapshots,
    ...(await fetchPages([...children.values()], seeds.length)),
  ];
}
