import assert from "node:assert/strict";
import dns from "node:dns/promises";
import https from "node:https";
import type { IncomingMessage, RequestOptions } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { PassThrough } from "node:stream";
import test from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { executeProvider } from "./providers";
import { scopeResponse } from "./evidence-scope";
import { collectSnapshots } from "./snapshots";

test("provider source mappings feed same-origin pages into fetching without exploring external sources", async (context) => {
  const brandUrl = "https://brand.example/store";
  const sources = [
    { id: 1, url: "https://brand.example/product#features" },
    { id: 12, url: "https://brand.example/product#pricing" },
    { id: 2, url: "https://third-party.example/review" },
    { id: 3, url: "https://www.brand.example/product" },
    { id: 4, url: "http://brand.example/product" },
  ];
  const text = "The brand offers professional tools. [web:1][web:12][web:2]";
  const model = new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [
        { type: "text", text },
        ...sources.map((source) => ({
          type: "source" as const,
          sourceType: "url" as const,
          id: String(source.id),
          url: source.url,
          title: `Source ${source.id}`,
          providerMetadata: { perplexity: { resultId: source.id } },
        })),
      ],
      usage: {
        inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 20, text: 20, reasoning: 0 },
      },
      finishReason: { unified: "stop", raw: "stop" },
      warnings: [],
    }),
  });
  const response = await executeProvider("perplexity", "Describe the brand", {
    resolve: async () => ({ model }),
  });
  assert.equal(response.status, "succeeded", response.error ?? "");
  const scoped = scopeResponse(response, brandUrl);
  assert.equal(scoped.text, text);
  assert.equal(scoped.sources?.length, 5);
  assert.deepEqual(scoped.sources, response.sources);
  assert.deepEqual(
    scoped.sources?.slice(0, 2).map((source) => source.marker),
    ["[web:1]", "[web:12]"],
  );
  assert.deepEqual(scoped.citations, ["https://brand.example/product"]);
  assert.deepEqual(scopeResponse(scoped, brandUrl), scoped);

  const hosts: string[] = [];
  const paths: string[] = [];
  context.mock.method(dns, "lookup", async (hostname: string) => {
    hosts.push(hostname);
    return [{ address: "8.8.8.8", family: 4 }];
  });
  context.mock.method(
    https,
    "request",
    (
      options: RequestOptions,
      callback: (response: IncomingMessage) => void,
    ) => {
      paths.push(String(options.path));
      const request = new PassThrough();
      request.on("finish", () => {
        const body = new PassThrough();
        const incoming = body as unknown as IncomingMessage;
        incoming.statusCode = 200;
        incoming.headers = { "content-type": "text/html" };
        callback(incoming);
        body.end("<main>The brand offers professional tools.</main>");
      });
      return request;
    },
  );
  syncBuiltinESMExports();
  try {
    const pages = await collectSnapshots(
      [brandUrl, ...scoped.citations],
      brandUrl,
    );
    assert.deepEqual(paths.sort(), ["/product", "/store"]);
    assert.deepEqual(hosts, ["brand.example", "brand.example"]);
    assert.equal(pages.length, 2);
    assert.ok(pages.every((page) => page.status === "succeeded"));
    assert.ok(pages.every((page) => page.text.includes("professional tools")));
  } finally {
    context.mock.restoreAll();
    syncBuiltinESMExports();
  }
});
