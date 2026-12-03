import assert from "node:assert/strict";
import dns from "node:dns/promises";
import https from "node:https";
import type { IncomingMessage, RequestOptions } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { PassThrough } from "node:stream";
import test, { type TestContext } from "node:test";
import { collectSnapshots, extractSnapshot } from "./snapshots";
import { brandUrls, isBrandUrl } from "./website-urls";

const brandUrl = "https://brand.example/";

function mockPages(context: TestContext, pages: Record<string, string>) {
  const requests: string[] = [];
  context.mock.method(dns, "lookup", async () => [
    { address: "8.8.8.8", family: 4 },
  ]);
  context.mock.method(
    https,
    "request",
    (
      options: RequestOptions,
      callback: (response: IncomingMessage) => void,
    ) => {
      const path = String(options.path);
      requests.push(path);
      const request = new PassThrough();
      request.on("finish", () => {
        const body = new PassThrough();
        const response = body as unknown as IncomingMessage;
        response.statusCode = pages[path] === undefined ? 404 : 200;
        response.headers = { "content-type": "text/html" };
        callback(response);
        body.end(pages[path] ?? "");
      });
      return request;
    },
  );
  syncBuiltinESMExports();
  return requests;
}

test("brand URLs use exact origins, normalize default ports and deduplicate fragments", () => {
  assert.deepEqual(
    brandUrls(
      [
        "https://brand.example/products#one",
        "https://brand.example:443/products#two",
        "https://third-party.example/products",
        "https://www.brand.example/products",
        "https://sub.brand.example/products",
        "http://brand.example/products",
        "https://brand.example:80/products",
        "https://brand.example:8443/products",
        "https://brand.example.evil.example/products",
        "javascript:alert(1)",
        "https://user:password@brand.example/products",
      ],
      brandUrl,
    ),
    ["https://brand.example/products"],
  );
  assert.equal(isBrandUrl("https://brand.example/products", brandUrl), true);
});

test("snapshot metadata never classifies a different origin as an internal link", () => {
  const page = extractSnapshot(
    `<head><link rel="canonical" href="https://other.example/"></head><main><p>Brand content</p><a href="/products">Products</a><a href="http://brand.example/insecure">HTTP</a><a href="https://brand.example:80/port">Port</a><a href="https://sub.brand.example/">Subdomain</a></main>`,
    brandUrl,
  );
  assert.deepEqual(page.internalLinks, ["https://brand.example/products"]);
  assert.equal(page.canonicalUrl, null);
  const redirected = extractSnapshot(
    "<main>External content</main>",
    brandUrl,
    "https://other.example/",
  );
  assert.equal(redirected.status, "failed");
  assert.equal(redirected.text, "");
});

test("snapshot collection excludes third parties before DNS and blocks every cross-origin redirect", async (context) => {
  const lookedUp: string[] = [];
  const requests: string[] = [];
  let redirectTo = "/products";
  context.mock.method(dns, "lookup", async (hostname: string) => {
    lookedUp.push(hostname);
    return [{ address: "8.8.8.8", family: 4 }];
  });
  context.mock.method(
    https,
    "request",
    (
      options: RequestOptions,
      callback: (response: IncomingMessage) => void,
    ) => {
      requests.push(String(options.path));
      const request = new PassThrough();
      request.on("finish", () => {
        const body = new PassThrough();
        const response = body as unknown as IncomingMessage;
        const redirect = options.path === "/";
        response.statusCode = redirect ? 302 : 200;
        response.headers = redirect
          ? { location: redirectTo }
          : { "content-type": "text/html" };
        callback(response);
        if (!redirect) body.end("<main>Brand products.</main>");
      });
      return request;
    },
  );
  syncBuiltinESMExports();
  try {
    const pages = await collectSnapshots(
      [
        brandUrl,
        `${brandUrl}#duplicate`,
        "https://third-party.example/",
        "http://brand.example/",
        "https://sub.brand.example/",
      ],
      brandUrl,
    );
    assert.equal(pages.length, 1);
    assert.equal(pages[0].status, "succeeded");
    assert.deepEqual(requests, ["/", "/products"]);
    assert.deepEqual(lookedUp, ["brand.example", "brand.example"]);

    for (const destination of [
      "https://other.example/",
      "https://sub.brand.example/",
      "http://brand.example/",
      "https://brand.example:80/",
    ]) {
      redirectTo = destination;
      requests.length = 0;
      lookedUp.length = 0;
      const redirected = await collectSnapshots([brandUrl], brandUrl);
      assert.equal(redirected[0].status, "failed", destination);
      assert.match(redirected[0].error ?? "", /outside the brand URL origin/);
      assert.deepEqual(requests, ["/"]);
      assert.deepEqual(lookedUp, ["brand.example"]);
    }
  } finally {
    context.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test("internal links add exactly one deduplicated same-origin level with seed priority", async (context) => {
  const requests = mockPages(context, {
    "/": '<main>Home<a href="/product#features">Product</a><a href="/product#pricing">Again</a><a href="/cited">Already cited</a><a href="https://third-party.example/review">External</a></main>',
    "/cited":
      '<main>Cited<a href="/product">Shared product</a><a href="/">Home</a><a href="/missing">Missing</a></main>',
    "/product":
      '<main>Product evidence<a href="/grandchild">Do not fetch this</a><a href="/">Cycle</a></main>',
    "/grandchild": "<main>Too deep</main>",
  });
  try {
    const seeds = [brandUrl, `${brandUrl}cited`];
    const direct = await collectSnapshots(seeds, brandUrl);
    assert.deepEqual(requests.sort(), ["/", "/cited"]);
    assert.ok(direct.every((page) => page.depth === 0));
    requests.length = 0;
    const pages = await collectSnapshots(seeds, brandUrl, {
      includeInternalLinks: true,
    });
    assert.deepEqual(requests.slice(0, 2).sort(), ["/", "/cited"]);
    assert.deepEqual(requests.slice(2).sort(), ["/missing", "/product"]);
    assert.equal(pages.length, 4);
    const product = pages.find((page) => page.url === `${brandUrl}product`)!;
    assert.equal(product.depth, 1);
    assert.equal(product.text, "Product evidenceDo not fetch thisCycle");
    assert.deepEqual(product.discoveredFrom, seeds);
    assert.ok(product.internalLinks.includes(`${brandUrl}grandchild`));
    assert.equal(
      pages.find((page) => page.url.endsWith("/missing"))?.status,
      "failed",
    );
    assert.ok(!requests.includes("/grandchild"));
  } finally {
    context.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test("language preference follows same-origin redirects and internal pages without enabling external fetching", async (context) => {
  const requests: { path: string; language?: string | number | string[] }[] =
    [];
  context.mock.method(dns, "lookup", async () => [
    { address: "8.8.8.8", family: 4 },
  ]);
  context.mock.method(
    https,
    "request",
    (
      options: RequestOptions,
      callback: (response: IncomingMessage) => void,
    ) => {
      const headers = options.headers as Record<string, string>;
      requests.push({
        path: String(options.path),
        language: headers["Accept-Language"],
      });
      const request = new PassThrough();
      request.on("finish", () => {
        const body = new PassThrough();
        const response = body as unknown as IncomingMessage;
        response.statusCode = options.path === "/" ? 302 : 200;
        response.headers =
          options.path === "/"
            ? { location: "/nl" }
            : { "content-type": "text/html" };
        callback(response);
        body.end(
          '<main>Lokale prijzen <a href="/prices">Prices</a><a href="https://third-party.example/">Other</a></main>',
        );
      });
      return request;
    },
  );
  syncBuiltinESMExports();
  try {
    const pages = await collectSnapshots([brandUrl], brandUrl, {
      includeInternalLinks: true,
      language: "nl-nl",
    });
    assert.deepEqual(requests, [
      { path: "/", language: "nl-NL" },
      { path: "/nl", language: "nl-NL" },
      { path: "/prices", language: "nl-NL" },
    ]);
    assert.ok(pages.every((page) => page.status === "succeeded"));
    await assert.rejects(() =>
      collectSnapshots([brandUrl], brandUrl, {
        language: "en\r\nX-Header: injected",
      }),
    );
    assert.equal(requests.length, 3);
  } finally {
    context.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test("seed and internal-link fetching share a single twenty-page budget", async (context) => {
  const links = Array.from({ length: 25 }, (_, index) => `/linked-${index}`);
  const requests = mockPages(context, {
    "/": `<main>Home${links.map((path) => `<a href="${path}">${path}</a>`).join("")}</main>`,
    "/cited": "<main>Cited evidence</main>",
    ...Object.fromEntries(
      links.map((path) => [path, "<main>Linked evidence</main>"]),
    ),
  });
  try {
    const pages = await collectSnapshots(
      [brandUrl, `${brandUrl}cited`],
      brandUrl,
      {
        includeInternalLinks: true,
      },
    );
    assert.equal(requests.length, 20);
    assert.deepEqual(requests.slice(0, 2).sort(), ["/", "/cited"]);
    assert.equal(
      pages.filter((page) => page.status === "succeeded").length,
      20,
    );
    const skipped = pages.filter((page) => page.status === "failed");
    assert.equal(skipped.length, 7);
    assert.ok(skipped.every((page) => page.depth === 1));
    assert.ok(
      skipped.every((page) =>
        page.error?.includes("20-page per-analysis limit"),
      ),
    );
  } finally {
    context.mock.restoreAll();
    syncBuiltinESMExports();
  }
});
