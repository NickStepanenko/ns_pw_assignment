import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { load } from "cheerio";
import ipaddr from "ipaddr.js";
import type { PageSnapshot } from "./types";

const MAX_PAGES = 20;
const MAX_BYTES = 1_500_000;
const MAX_TEXT = 20_000;
const FETCH_TIMEOUT = 12_000;
const MAX_REDIRECTS = 4;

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

export function extractSnapshot(
  html: string,
  requestedUrl: string,
  finalUrl = requestedUrl,
  robotsHeader?: string,
): PageSnapshot {
  const $ = load(html);
  const cleanText = (value: string) => value.replace(/\s+/g, " ").trim();
  const title = cleanText($("title").first().text()).slice(0, 1000);
  const description =
    $('meta[name="description"]').attr("content")?.slice(0, 2000) ?? "";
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
  const canonicalUrl = absoluteLink(
    $('link[rel="canonical"]').attr("href"),
    finalUrl,
  );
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
  const hostname = new URL(finalUrl).hostname;
  const internalLinks = [
    ...new Set(
      content
        .find("a[href]")
        .map((_, element) => absoluteLink($(element).attr("href"), finalUrl))
        .get()
        .filter(
          (url): url is string => !!url && new URL(url).hostname === hostname,
        ),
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
  redirects = 0,
): Promise<{ html: string; finalUrl: string; robots?: string }> {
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
          download(target, signal, redirects + 1).then(resolve, reject);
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
): Promise<PageSnapshot[]> {
  const unique = [
    ...new Set(
      urls.map((url) => {
        try {
          return normalizePageUrl(url);
        } catch {
          return url;
        }
      }),
    ),
  ];
  const snapshots: PageSnapshot[] = new Array(unique.length);
  let next = 0;
  async function worker() {
    while (next < unique.length) {
      const index = next++;
      const url = unique[index];
      if (index >= MAX_PAGES) {
        snapshots[index] = {
          ...emptySnapshot(url),
          error: `Not fetched: the ${MAX_PAGES}-page per-run limit was reached.`,
        };
        continue;
      }
      try {
        const result = await download(url, AbortSignal.timeout(FETCH_TIMEOUT));
        snapshots[index] = extractSnapshot(
          result.html,
          url,
          result.finalUrl,
          result.robots,
        );
      } catch (error) {
        const message =
          error instanceof Error &&
          /^(Private|Only |Too many|Website |The website)/.test(error.message)
            ? error.message
            : "Website could not be fetched within the time limit. Check its availability and public access.";
        snapshots[index] = { ...emptySnapshot(url), error: message };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, unique.length) }, worker));
  return snapshots;
}
