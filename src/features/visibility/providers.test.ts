import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import type { Experimental_BatchProvider } from "ai";
import {
  executeProvider,
  executeProviderPrompts,
  getAnalysisModel,
  getProviderCapabilities,
  normalizeUsage,
} from "./providers";

const envKeys = [
  "CHATGPT_ROUTE",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "VERTEX_OPENAI_ENABLED",
  "GOOGLE_VERTEX_PROJECT",
  "GOOGLE_VERTEX_LOCATION",
  "PERPLEXITY_ENABLED",
  "PERPLEXITY_API_KEY",
  "BATCH_MODE",
  "BATCH_TIMEOUT_MS",
  "TEST_INPUT_USD_PER_MILLION",
  "TEST_OUTPUT_USD_PER_MILLION",
];
const original = Object.fromEntries(
  envKeys.map((key) => [key, process.env[key]]),
);
afterEach(() => {
  for (const key of envKeys) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
});

function result(
  text = "Example makes bicycles.",
): Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>> {
  return {
    content: [
      { type: "text", text },
      {
        type: "source",
        sourceType: "url",
        id: "citation-1",
        url: "https://example.com/product#details",
        title: "Product",
      },
      {
        type: "source",
        sourceType: "url",
        id: "citation-2",
        url: "javascript:alert(1)",
        title: "Invalid",
      },
    ],
    usage: {
      inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 20, text: 20, reasoning: 0 },
    },
    finishReason: { unified: "stop", raw: "stop" },
    warnings: [],
  };
}

test("only Gemini uses Vertex; Claude and ChatGPT require their direct API credentials", () => {
  process.env.CHATGPT_ROUTE = "vertex";
  process.env.VERTEX_OPENAI_ENABLED = "true";
  process.env.GOOGLE_VERTEX_PROJECT = "configured-project";
  process.env.GOOGLE_VERTEX_LOCATION = "global";
  delete process.env.OPENAI_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  const missing = getProviderCapabilities();
  assert.equal(missing.find((item) => item.id === "claude")?.configured, false);
  assert.equal(
    missing.find((item) => item.id === "chatgpt")?.configured,
    false,
  );
  assert.equal(missing.find((item) => item.id === "gemini")?.configured, true);
  process.env.OPENAI_API_KEY = "test-key";
  process.env.ANTHROPIC_API_KEY = "test-key";
  const configured = getProviderCapabilities();
  assert.equal(
    configured.find((item) => item.id === "chatgpt")?.route,
    "OpenAI direct",
  );
  assert.equal(
    configured.find((item) => item.id === "claude")?.route,
    "Anthropic direct",
  );
  assert.equal(configured.find((item) => item.id === "claude")?.batch, true);
  assert.equal(
    configured.filter((item) => /Vertex/.test(item.route)).length,
    1,
  );
});

test("missing direct credentials fail without contacting a different route", async () => {
  delete process.env.OPENAI_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  const response = await executeProvider("claude", "Test prompt");
  assert.equal(response.status, "failed");
  assert.match(response.error ?? "", /ANTHROPIC_API_KEY/);
  assert.equal(response.usage.totalTokens, null);
  await assert.rejects(getAnalysisModel(), /OPENAI_API_KEY/);
});

test("Claude sends its credential to the direct Anthropic API and keeps web search enabled", async (context) => {
  process.env.ANTHROPIC_API_KEY = "test-anthropic-key";
  context.mock.method(
    globalThis,
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      assert.equal(String(input), "https://api.anthropic.com/v1/messages");
      assert.equal(
        new Headers(init?.headers).get("x-api-key"),
        "test-anthropic-key",
      );
      const body = JSON.parse(String(init?.body)) as {
        model: string;
        tools: { type: string }[];
        messages: unknown[];
      };
      assert.ok(body.tools.some((tool) => tool.type === "web_search_20250305"));
      assert.equal(body.messages.length, 1);
      return Response.json({
        id: "msg_test",
        type: "message",
        role: "assistant",
        model: body.model,
        content: [{ type: "text", text: "The brand sells bicycles." }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 100, output_tokens: 20 },
      });
    },
  );
  const response = await executeProvider("claude", "Describe the brand");
  assert.equal(response.status, "succeeded", response.error ?? "");
  assert.equal(response.text, "The brand sells bicycles.");
  assert.equal(response.usage.estimatedCost, 0.0004);
});

test("Perplexity Agent sources retain verified web marker IDs and reject unsafe URLs", async (context) => {
  process.env.PERPLEXITY_ENABLED = "true";
  process.env.PERPLEXITY_API_KEY = "test-perplexity-key";
  context.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    assert.equal(String(input), "https://api.perplexity.ai/v1/agent");
    return Response.json({
      id: "response_test",
      object: "response",
      created_at: 1700000000,
      model: "perplexity/sonar",
      status: "completed",
      output: [
        {
          type: "message",
          content: [
            {
              type: "output_text",
              text: "Product details [web:1][web:12]",
              annotations: [
                {
                  type: "url_citation",
                  url: "https://example.com/product#details",
                  title: "Product",
                },
              ],
            },
          ],
        },
        {
          type: "search_results",
          results: [
            {
              id: 1,
              title: "Product",
              url: "https://example.com/product#details",
            },
            {
              id: 12,
              title: "Product",
              url: "https://example.com/product#details",
            },
            {
              id: 15,
              title: "Review",
              url: "https://review.example/product",
            },
            { id: 13, title: "Unsafe", url: "javascript:alert(1)" },
            {
              id: 14,
              title: "Credentials",
              url: "https://user:password@example.com/private",
            },
          ],
        },
      ],
      usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 },
    });
  });
  const response = await executeProvider("perplexity", "Describe the brand");
  assert.equal(response.status, "succeeded", response.error ?? "");
  assert.equal(response.text, "Product details [web:1][web:12]");
  assert.deepEqual(response.sources, [
    {
      id: "1",
      url: "https://example.com/product#details",
      title: "Product",
      marker: "[web:1]",
    },
    {
      id: "15",
      url: "https://review.example/product",
      title: "Review",
      marker: "[web:15]",
    },
    {
      id: "12",
      url: "https://example.com/product#details",
      title: "Product",
      marker: "[web:12]",
    },
  ]);
  assert.deepEqual(response.citations, [
    "https://example.com/product",
    "https://review.example/product",
  ]);
});

test("source identities are preserved across repeated URLs without guessing markers", async () => {
  const first = {
    type: "source" as const,
    sourceType: "url" as const,
    id: "1",
    url: "https://example.com/product",
    title: "Product",
    providerMetadata: { perplexity: { resultId: 1 } },
  };
  const generated = result();
  generated.content = [
    { type: "text", text: "Product details [web:1][web:12]" },
    first,
    { ...first },
    {
      ...first,
      id: "12",
      providerMetadata: { perplexity: { resultId: 12 } },
    },
    { ...first, id: "99", providerMetadata: undefined },
    {
      ...first,
      id: "bad-id",
      providerMetadata: { perplexity: { resultId: -1 } },
    },
    { ...first, id: "invalid\nidentity" },
  ];
  const model = new MockLanguageModelV4({ doGenerate: async () => generated });
  const response = await executeProvider("perplexity", "Prompt", {
    resolve: async () => ({ model }),
  });
  assert.deepEqual(
    response.sources?.map(({ id, marker }) => ({ id, marker })),
    [
      { id: "1", marker: "[web:1]" },
      { id: "12", marker: "[web:12]" },
      { id: "99", marker: undefined },
      { id: "bad-id", marker: undefined },
    ],
  );
  assert.deepEqual(response.citations, ["https://example.com/product"]);
  const gemini = await executeProvider("gemini", "Prompt", {
    resolve: async () => ({ model }),
  });
  assert.ok(gemini.sources?.every((source) => source.marker === undefined));
});

test("separate prompts do not share context and a failed prompt preserves other results", async () => {
  process.env.BATCH_MODE = "off";
  let calls = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async () => {
      if (++calls === 2)
        throw new Error("Failure containing private credential test-secret");
      return result();
    },
  });
  const saved: string[] = [];
  const responses = await executeProviderPrompts(
    "gemini",
    [
      "First isolated prompt",
      "Second isolated prompt",
      "Third isolated prompt",
    ],
    async (response) => {
      saved.push(response.id);
    },
    { resolve: async () => ({ model }) },
  );
  assert.deepEqual(
    responses.map((response) => response.status),
    ["succeeded", "failed", "succeeded"],
  );
  assert.equal(saved.length, 3);
  assert.equal(new Set(saved).size, 3);
  assert.equal(responses[0].usage.totalTokens, 30);
  assert.deepEqual(responses[0].citations, ["https://example.com/product"]);
  assert.deepEqual(responses[0].sources, [
    {
      id: "citation-1",
      url: "https://example.com/product#details",
      title: "Product",
    },
  ]);
  assert.doesNotMatch(responses[1].error ?? "", /test-secret/);
  for (const [index, call] of model.doGenerateCalls.entries()) {
    const userMessages = call.prompt.filter(
      (message) => message.role === "user",
    );
    assert.equal(userMessages.length, 1);
    assert.equal(userMessages[0].content[0].type, "text");
    assert.match(
      JSON.stringify(userMessages),
      new RegExp(["First", "Second", "Third"][index]),
    );
  }
});

test("Claude batches use direct Anthropic endpoints with independent requests", async (context) => {
  process.env.ANTHROPIC_API_KEY = "test-anthropic-key";
  process.env.BATCH_MODE = "auto";
  let ids: string[] = [];
  const batch = {
    id: "msgbatch_test",
    type: "message_batch",
    processing_status: "ended",
    request_counts: {
      processing: 0,
      succeeded: 2,
      errored: 0,
      canceled: 0,
      expired: 0,
    },
    created_at: "2026-12-03T10:00:00Z",
    expires_at: "2026-12-04T10:00:00Z",
    results_url:
      "https://api.anthropic.com/v1/messages/batches/msgbatch_test/results",
  };
  context.mock.method(
    globalThis,
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      assert.equal(url.origin, "https://api.anthropic.com");
      assert.equal(
        new Headers(init?.headers).get("x-api-key"),
        "test-anthropic-key",
      );
      if (init?.method === "POST") {
        assert.equal(url.pathname, "/v1/messages/batches");
        const body = JSON.parse(String(init.body)) as {
          requests: { custom_id: string; params: { messages: unknown[] } }[];
        };
        ids = body.requests.map((request) => request.custom_id);
        assert.equal(body.requests.length, 2);
        for (const [index, request] of body.requests.entries()) {
          assert.equal(request.params.messages.length, 1);
          assert.match(
            JSON.stringify(request.params.messages),
            new RegExp(index ? "Second" : "First"),
          );
        }
        return Response.json(batch);
      }
      if (url.pathname.endsWith("/results"))
        return new Response(
          ids
            .map((id) =>
              JSON.stringify({
                custom_id: id,
                result: {
                  type: "succeeded",
                  message: {
                    id: `msg_${id}`,
                    type: "message",
                    role: "assistant",
                    model: "claude-sonnet-5-5",
                    content: [{ type: "text", text: "Brand facts." }],
                    stop_reason: "end_turn",
                    stop_sequence: null,
                    usage: { input_tokens: 100, output_tokens: 20 },
                  },
                },
              }),
            )
            .join("\n"),
          { headers: { "Content-Type": "application/x-ndjson" } },
        );
      assert.equal(url.pathname, "/v1/messages/batches/msgbatch_test");
      return Response.json(batch);
    },
  );
  const results = await executeProviderPrompts("claude", [
    "First prompt",
    "Second prompt",
  ]);
  assert.equal(results.length, 2);
  assert.ok(
    results.every((response) => response.status === "succeeded"),
    results[0].error ?? "",
  );
  assert.equal(results[0].usage.estimatedCost, 0.0002);
});

test("native batches retain successful requests when another batch request fails", async () => {
  process.env.CHATGPT_ROUTE = "openai";
  process.env.OPENAI_API_KEY = "test-key";
  process.env.BATCH_MODE = "auto";
  let requestIds: string[] = [];
  const batchProvider: Experimental_BatchProvider = {
    specificationVersion: "v4",
    provider: "mock-batch",
    supportedUrls: {},
    doStartBatch: async ({ requests }) => {
      requestIds = requests.map((request) => request.id);
      assert.equal(requests.length, 2);
      return { batchId: "batch-test", status: "completed", warnings: [] };
    },
    doGetBatchStatus: async () => ({ status: "completed" }),
    doGetBatchResults: async () =>
      new ReadableStream({
        start(controller) {
          controller.enqueue({
            type: "text",
            id: requestIds[0],
            status: "succeeded",
            result: result(),
          });
          controller.enqueue({
            type: "text",
            id: requestIds[1],
            status: "failed",
            error: { message: "private upstream detail" },
          });
          controller.close();
        },
      }),
  };
  const persisted: string[] = [];
  const responses = await executeProviderPrompts(
    "chatgpt",
    ["Prompt one", "Prompt two"],
    async (response) => {
      persisted.push(response.id);
    },
    {
      resolve: async () => ({
        model: new MockLanguageModelV4(),
        batchProvider,
      }),
    },
  );
  assert.deepEqual(
    responses.map((response) => response.status),
    ["succeeded", "failed"],
  );
  assert.equal(persisted.length, 2);
  assert.equal(responses[0].text, "Example makes bicycles.");
  assert.equal(responses[0].usage.totalTokens, 30);
  assert.deepEqual(responses[0].sources, [
    {
      id: "citation-1",
      url: "https://example.com/product#details",
      title: "Product",
    },
  ]);
  assert.doesNotMatch(responses[1].error ?? "", /private upstream detail/);
});

test("unknown tokens and prices remain null rather than appearing as zero", () => {
  delete process.env.TEST_INPUT_USD_PER_MILLION;
  delete process.env.TEST_OUTPUT_USD_PER_MILLION;
  assert.deepEqual(normalizeUsage({}, "TEST"), {
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    estimatedCost: null,
  });
  assert.equal(
    normalizeUsage({ inputTokens: 10, outputTokens: 20 }, "TEST").estimatedCost,
    null,
  );
  process.env.TEST_INPUT_USD_PER_MILLION = "2";
  process.env.TEST_OUTPUT_USD_PER_MILLION = "4";
  assert.equal(
    normalizeUsage({ inputTokens: 1000, outputTokens: 1000 }, "TEST")
      .estimatedCost,
    0.006,
  );
  process.env.TEST_INPUT_USD_PER_MILLION = "-1";
  assert.equal(
    normalizeUsage({ inputTokens: 1, outputTokens: 1 }, "TEST").estimatedCost,
    null,
  );
});

test("timed-out native batches persist references and salvage completed items", async () => {
  process.env.CHATGPT_ROUTE = "openai";
  process.env.OPENAI_API_KEY = "test-key";
  process.env.BATCH_MODE = "auto";
  process.env.BATCH_TIMEOUT_MS = "1000";
  let ids: string[] = [];
  let cancelled = false;
  let referenceSaved = false;
  const batchProvider: Experimental_BatchProvider = {
    specificationVersion: "v4",
    provider: "mock-timeout",
    supportedUrls: {},
    doStartBatch: async ({ requests }) => {
      ids = requests.map((request) => request.id);
      return { batchId: "batch-timeout", status: "pending", warnings: [] };
    },
    doGetBatchStatus: async () => {
      assert.equal(referenceSaved, true);
      return { status: "pending" };
    },
    doCancelBatch: async () => {
      cancelled = true;
      return {};
    },
    doGetBatchResults: async () =>
      new ReadableStream({
        start(controller) {
          controller.enqueue({
            type: "text",
            id: ids[0],
            status: "succeeded",
            result: result(),
          });
          controller.close();
        },
      }),
  };
  const responses = await executeProviderPrompts(
    "chatgpt",
    ["First", "Second"],
    undefined,
    {
      resolve: async () => ({
        model: new MockLanguageModelV4(),
        batchProvider,
      }),
      onBatchStarted: async (reference) => {
        assert.equal(reference.jobId, "batch-timeout");
        referenceSaved = true;
      },
    },
  );
  assert.equal(cancelled, true);
  assert.equal(referenceSaved, true);
  assert.deepEqual(
    responses.map((response) => response.status),
    ["succeeded", "failed"],
  );
  assert.match(responses[1].error ?? "", /cancellation was requested/);
});
