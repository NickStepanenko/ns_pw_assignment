import assert from "node:assert/strict";
import dns from "node:dns/promises";
import https from "node:https";
import type { IncomingMessage, RequestOptions } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { PassThrough } from "node:stream";
import test from "node:test";
import { collectSnapshots, extractSnapshot } from "./snapshots";
import { brandUrls, isBrandUrl } from "./website-urls";

const brandUrl = "https://brand.example/";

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
