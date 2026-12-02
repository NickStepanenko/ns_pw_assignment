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

test("provider metadata distinguishes Vertex preview from explicit direct routes", () => {
  process.env.CHATGPT_ROUTE = "vertex";
  process.env.VERTEX_OPENAI_ENABLED = "false";
  process.env.GOOGLE_VERTEX_PROJECT = "configured-project";
  process.env.GOOGLE_VERTEX_LOCATION = "global";
  process.env.PERPLEXITY_API_KEY = "test-key";
  process.env.PERPLEXITY_ENABLED = "false";
  const vertex = getProviderCapabilities();
  assert.equal(vertex.find((item) => item.id === "chatgpt")?.configured, false);
  assert.equal(vertex.find((item) => item.id === "chatgpt")?.search, false);
  assert.equal(
    vertex.find((item) => item.id === "perplexity")?.configured,
    false,
  );
  assert.equal(vertex.find((item) => item.id === "gemini")?.search, true);
  process.env.CHATGPT_ROUTE = "openai";
  process.env.OPENAI_API_KEY = "test-key";
  const direct = getProviderCapabilities().find(
    (item) => item.id === "chatgpt",
  );
  assert.equal(direct?.configured, true);
  assert.equal(direct?.search, true);
  assert.equal(direct?.batch, true);
});

test("missing model access produces an actionable failure without a paid request", async () => {
  process.env.CHATGPT_ROUTE = "vertex";
  process.env.VERTEX_OPENAI_ENABLED = "false";
  const response = await executeProvider("chatgpt", "Test prompt");
  assert.equal(response.status, "failed");
  assert.match(response.error ?? "", /not configured/);
  assert.equal(response.usage.totalTokens, null);
  await assert.rejects(getAnalysisModel(), /preview access/);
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

test("auto route prefers approved Vertex and otherwise uses authorized direct APIs", () => {
  process.env.CHATGPT_ROUTE = "auto";
  process.env.GOOGLE_VERTEX_PROJECT = "project";
  process.env.GOOGLE_VERTEX_LOCATION = "global";
  process.env.VERTEX_OPENAI_ENABLED = "true";
  process.env.OPENAI_API_KEY = "test-key";
  assert.match(
    getProviderCapabilities().find((item) => item.id === "chatgpt")!.route,
    /Vertex/,
  );
  process.env.VERTEX_OPENAI_ENABLED = "false";
  assert.equal(
    getProviderCapabilities().find((item) => item.id === "chatgpt")!.route,
    "OpenAI direct",
  );
  delete process.env.PERPLEXITY_ENABLED;
  process.env.PERPLEXITY_API_KEY = "test-key";
  assert.equal(
    getProviderCapabilities().find((item) => item.id === "perplexity")!
      .configured,
    true,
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
