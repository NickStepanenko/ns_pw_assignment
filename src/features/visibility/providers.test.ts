import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { generateText, type Experimental_BatchProvider } from "ai";
import {
  executeProvider,
  executeProviderPrompts,
  getAnalysisModel,
  getProviderCapabilities,
  normalizeUsage,
} from "./providers";
import { regionalInstruction } from "./regional-context";
import { PROVIDERS, type RunRegion } from "./types";

const envKeys = [
  "CHATGPT_ROUTE",
  "OPENAI_API_KEY",
  "ANALYSIS_MODEL",
  "ANTHROPIC_API_KEY",
  "VERTEX_OPENAI_ENABLED",
  "GOOGLE_VERTEX_PROJECT",
  "GOOGLE_VERTEX_LOCATION",
  "GOOGLE_VERTEX_API_KEY",
  "PERPLEXITY_ENABLED",
  "PERPLEXITY_API_KEY",
  "BATCH_MODE",
  "BATCH_TIMEOUT_MS",
  "PROVIDER_TIMEOUT_MS",
  "CHATGPT_MODEL",
  "TEST_INPUT_USD_PER_MILLION",
  "TEST_OUTPUT_USD_PER_MILLION",
];
const region: RunRegion = {
  countryCode: "NL",
  language: "en-NL",
  currency: "EUR",
  timeZone: "Europe/Amsterdam",
};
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

function openAIResponse(model: string) {
  return {
    id: "resp_region_test",
    object: "response",
    created_at: 1700000000,
    status: "completed",
    model,
    output: [
      {
        id: "msg_region_test",
        type: "message",
        status: "completed",
        role: "assistant",
        content: [
          { type: "output_text", text: "Regional facts.", annotations: [] },
        ],
      },
    ],
    usage: { input_tokens: 100, output_tokens: 20, total_tokens: 120 },
  };
}

test("provider requests allow five minutes by default and record their output budgets", async (context) => {
  delete process.env.PROVIDER_TIMEOUT_MS;
  const deadlines: number[] = [];
  context.mock.method(AbortSignal, "timeout", (milliseconds: number) => {
    deadlines.push(milliseconds);
    return new AbortController().signal;
  });
  for (const provider of PROVIDERS) {
    const model = new MockLanguageModelV4({ doGenerate: async () => result() });
    const response = await executeProvider(provider, "Describe the products.", {
      resolve: async () => ({ model }),
    });
    const limit = provider === "chatgpt" ? 16_000 : 4096;
    assert.equal(model.doGenerateCalls[0].maxOutputTokens, limit);
    assert.equal(response.status, "succeeded");
    assert.deepEqual(response.completion, {
      status: "complete",
      finishReason: "stop",
      rawFinishReason: "stop",
      maxOutputTokens: limit,
    });
  }
  assert.deepEqual(
    deadlines,
    PROVIDERS.map(() => 300_000),
  );
});

test("an explicit provider timeout remains configurable", async (context) => {
  process.env.PROVIDER_TIMEOUT_MS = "240000";
  const deadlines: number[] = [];
  context.mock.method(AbortSignal, "timeout", (milliseconds: number) => {
    deadlines.push(milliseconds);
    return new AbortController().signal;
  });
  await executeProvider("chatgpt", "Describe the products.", {
    resolve: async () => ({
      model: new MockLanguageModelV4({ doGenerate: async () => result() }),
    }),
  });
  assert.deepEqual(deadlines, [240_000]);
});

test("OpenAI output-limit responses retain partial text and usage without being counted as successful answers", async (context) => {
  process.env.OPENAI_API_KEY = "fixture-not-a-real-key";
  process.env.CHATGPT_MODEL = "gpt-5-mini";
  const partial = "The available plans include:\n- The first plan provides";
  let requests = 0;
  context.mock.method(
    globalThis,
    "fetch",
    async (url: RequestInfo | URL, init?: RequestInit) => {
      requests++;
      assert.equal(String(url), "https://api.openai.com/v1/responses");
      const body = JSON.parse(String(init?.body)) as {
        model: string;
        max_output_tokens: number;
      };
      assert.equal(body.max_output_tokens, 16_000);
      const payload = openAIResponse(body.model);
      payload.status = "incomplete";
      payload.output[0].status = "incomplete";
      payload.output[0].content[0].text = partial;
      return Response.json({
        ...payload,
        incomplete_details: { reason: "max_output_tokens" },
        usage: {
          input_tokens: 100,
          output_tokens: 3757,
          total_tokens: 3857,
          output_tokens_details: { reasoning_tokens: 3200 },
        },
      });
    },
  );
  const response = await executeProvider("chatgpt", "Compare the plans.");
  assert.equal(requests, 1, "A partial answer must not cause a paid retry.");
  assert.equal(response.status, "failed");
  assert.equal(response.text, partial);
  assert.equal(response.usage.outputTokens, 3757);
  assert.equal(response.usage.reasoningTokens, 3200);
  assert.equal(response.usage.textOutputTokens, 557);
  assert.deepEqual(response.completion, {
    status: "incomplete",
    finishReason: "length",
    rawFinishReason: "max_output_tokens",
    maxOutputTokens: 16_000,
  });
  assert.match(response.error ?? "", /output limit/);
  assert.match(response.error ?? "", /excluded from claim analysis/);
});

for (const reason of [
  "content-filter",
  "tool-calls",
  "error",
  "other",
] as const)
  test(`provider ${reason} completion preserves returned content but remains failed`, async () => {
    const partial = "Some partial provider output.";
    const model = new MockLanguageModelV4({
      doGenerate: async () => ({
        ...result(partial),
        finishReason: { unified: reason, raw: reason },
      }),
    });
    const response = await executeProvider("claude", "Describe the plans.", {
      resolve: async () => ({ model }),
    });
    assert.equal(model.doGenerateCalls.length, 1);
    assert.equal(response.status, "failed");
    assert.equal(response.text, partial);
    assert.equal(response.usage.totalTokens, 30);
    assert.equal(response.completion?.status, "incomplete");
    assert.equal(response.completion?.finishReason, reason);
    assert.ok(response.error);
  });

test("a normal completion without answer text is not a successful provider response", async () => {
  const response = await executeProvider("chatgpt", "Describe the plans.", {
    resolve: async () => ({
      model: new MockLanguageModelV4({ doGenerate: async () => result("  ") }),
    }),
  });
  assert.equal(response.status, "failed");
  assert.equal(response.completion?.finishReason, "stop");
  assert.match(response.error ?? "", /no final answer text/);
});

test("regional context reaches all direct provider requests without changing the saved prompt", async (context) => {
  process.env.OPENAI_API_KEY = "test-openai-key";
  process.env.ANTHROPIC_API_KEY = "test-anthropic-key";
  process.env.GOOGLE_VERTEX_API_KEY = "test-vertex-key";
  process.env.GOOGLE_VERTEX_PROJECT = "test-project";
  process.env.GOOGLE_VERTEX_LOCATION = "global";
  process.env.PERPLEXITY_ENABLED = "true";
  process.env.PERPLEXITY_API_KEY = "test-perplexity-key";
  const instruction = regionalInstruction(region);
  const prompt = "What does the subscription cost?";
  const requested = new Set<string>();
  context.mock.method(
    globalThis,
    "fetch",
    async (url: RequestInfo | URL, init?: RequestInit) => {
      const hostname = new URL(String(url)).hostname;
      requested.add(hostname);
      const body = JSON.parse(String(init?.body)) as {
        model: string;
        input?: { role: string; content: string }[];
        messages?: unknown[];
        system?: { text: string }[];
        systemInstruction?: { parts: { text: string }[] };
        contents?: unknown[];
        tools: {
          type?: string;
          user_location?: Record<string, string>;
        }[];
        language_preference?: string;
        toolConfig?: unknown;
      };
      if (hostname === "api.openai.com" || hostname === "api.anthropic.com")
        assert.deepEqual(body.tools[0].user_location, {
          type: "approximate",
          country: "NL",
          timezone: "Europe/Amsterdam",
        });
      if (hostname === "api.openai.com") {
        assert.equal(
          body.input?.find((item) =>
            ["system", "developer"].includes(item.role),
          )?.content,
          instruction,
        );
        return Response.json(openAIResponse(body.model));
      }
      if (hostname === "api.anthropic.com") {
        assert.equal(body.system?.[0].text, instruction);
        assert.match(
          JSON.stringify(body.messages),
          new RegExp(prompt.replace("?", "\\?")),
        );
        return Response.json({
          id: "msg_test",
          type: "message",
          role: "assistant",
          model: body.model,
          content: [{ type: "text", text: "Regional facts." }],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 100, output_tokens: 20 },
        });
      }
      if (hostname === "api.perplexity.ai") {
        assert.equal(
          body.input?.find((item) => item.role === "system")?.content,
          instruction,
        );
        assert.deepEqual(body.tools[0].user_location, { country: "NL" });
        assert.equal(body.language_preference, "en");
        return Response.json({
          ...openAIResponse("perplexity/sonar"),
          output: [
            {
              type: "message",
              content: [{ type: "output_text", text: "Regional facts." }],
            },
          ],
        });
      }
      assert.equal(hostname, "aiplatform.googleapis.com");
      assert.equal(body.systemInstruction?.parts[0].text, instruction);
      assert.match(
        JSON.stringify(body.contents),
        new RegExp(prompt.replace("?", "\\?")),
      );
      assert.equal(body.toolConfig, undefined);
      return Response.json({
        candidates: [
          {
            content: { role: "model", parts: [{ text: "Regional facts." }] },
            finishReason: "STOP",
          },
        ],
        usageMetadata: {
          promptTokenCount: 100,
          candidatesTokenCount: 20,
          totalTokenCount: 120,
        },
      });
    },
  );
  for (const provider of PROVIDERS) {
    const response = await executeProvider(provider, prompt, { region });
    assert.equal(
      response.status,
      "succeeded",
      `${provider}: ${response.error}`,
    );
    assert.equal(response.prompt, prompt);
    assert.equal(response.text, "Regional facts.");
  }
  assert.equal(requested.size, 4);
});

test("missing regional context keeps legacy requests free of regional instructions", async () => {
  for (const provider of PROVIDERS) {
    const model = new MockLanguageModelV4({ doGenerate: async () => result() });
    await executeProvider(provider, "Original prompt", {
      region: null,
      resolve: async (_, resolvedRegion) => {
        assert.equal(resolvedRegion, null);
        return { model };
      },
    });
    const call = model.doGenerateCalls[0];
    assert.equal(
      call.prompt.some((message) => message.role === "system"),
      false,
    );
    if (provider === "perplexity")
      assert.deepEqual(call.providerOptions?.perplexity, {
        tools: [{ type: "web_search" }],
        max_steps: 5,
      });
  }
});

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

test("the analysis adapter maps low reasoning and preserves reasoning-token accounting", async (context) => {
  process.env.OPENAI_API_KEY = "test-openai-key";
  process.env.ANALYSIS_MODEL = "gpt-5-mini";
  let requests = 0;
  context.mock.method(
    globalThis,
    "fetch",
    async (url: RequestInfo | URL, init?: RequestInit) => {
      requests++;
      assert.equal(String(url), "https://api.openai.com/v1/responses");
      const body = JSON.parse(String(init?.body)) as {
        model: string;
        max_output_tokens: number;
        store: boolean;
        reasoning: { effort: string };
      };
      assert.equal(body.model, "gpt-5-mini");
      assert.equal(body.max_output_tokens, 16000);
      assert.equal(body.reasoning.effort, "low");
      assert.equal(body.store, false);
      return Response.json({
        id: "resp_analysis_test",
        object: "response",
        created_at: 1700000000,
        status: "completed",
        model: body.model,
        output: [
          {
            id: "msg_analysis_test",
            type: "message",
            status: "completed",
            role: "assistant",
            content: [
              {
                type: "output_text",
                text: "Extracted facts.",
                annotations: [],
              },
            ],
          },
        ],
        usage: {
          input_tokens: 100,
          output_tokens: 30,
          total_tokens: 130,
          output_tokens_details: { reasoning_tokens: 20 },
        },
      });
    },
  );
  const { model } = await getAnalysisModel();
  const result = await generateText({
    model,
    reasoning: "low",
    maxOutputTokens: 16000,
    providerOptions: { openai: { store: false } },
    prompt: "Extract saved facts.",
  });
  assert.equal(requests, 1);
  assert.equal(result.text, "Extracted facts.");
  assert.equal(result.usage.outputTokens, 30);
  assert.equal(result.usage.outputTokenDetails.reasoningTokens, 20);
  assert.equal(result.usage.outputTokenDetails.textTokens, 10);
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

test("Claude batches preserve regional context and location hints in independent requests", async (context) => {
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
          requests: {
            custom_id: string;
            params: {
              messages: unknown[];
              system: { text: string }[];
              tools: { user_location?: unknown }[];
            };
          }[];
        };
        ids = body.requests.map((request) => request.custom_id);
        assert.equal(body.requests.length, 2);
        for (const [index, request] of body.requests.entries()) {
          assert.equal(request.params.messages.length, 1);
          assert.equal(
            request.params.system[0].text,
            regionalInstruction(region),
          );
          assert.deepEqual(request.params.tools[0].user_location, {
            type: "approximate",
            country: "NL",
            timezone: "Europe/Amsterdam",
          });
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
  const results = await executeProviderPrompts(
    "claude",
    ["First prompt", "Second prompt"],
    undefined,
    { region },
  );
  assert.equal(results.length, 2);
  assert.ok(
    results.every((response) => response.status === "succeeded"),
    results[0].error ?? "",
  );
  assert.equal(results[0].usage.estimatedCost, 0.0002);
  assert.deepEqual(
    results.map((response) => response.prompt),
    ["First prompt", "Second prompt"],
  );
});

test("OpenAI native batch serializes regional instructions and search location for every prompt", async (context) => {
  process.env.OPENAI_API_KEY = "test-openai-key";
  process.env.BATCH_MODE = "auto";
  let requests: {
    custom_id: string;
    body: {
      model: string;
      input: { role: string; content: string }[];
      tools: { user_location?: unknown }[];
    };
  }[] = [];
  const batch = {
    id: "batch_region",
    status: "completed",
    output_file_id: "file_output",
  };
  context.mock.method(
    globalThis,
    "fetch",
    async (url: RequestInfo | URL, init?: RequestInit) => {
      const parsed = new URL(String(url));
      assert.equal(parsed.origin, "https://api.openai.com");
      if (parsed.pathname === "/v1/files" && init?.method === "POST") {
        assert.ok(init.body instanceof FormData);
        const file = init.body.get("file");
        assert.ok(file instanceof File);
        requests = (await file.text())
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line));
        assert.equal(requests.length, 2);
        for (const [index, request] of requests.entries()) {
          assert.equal(
            request.body.input.find((message) =>
              ["system", "developer"].includes(message.role),
            )?.content,
            regionalInstruction(region),
          );
          assert.deepEqual(request.body.tools[0].user_location, {
            type: "approximate",
            country: "NL",
            timezone: "Europe/Amsterdam",
          });
          const user = request.body.input.filter(
            (message) => message.role === "user",
          );
          assert.equal(user.length, 1);
          assert.match(
            JSON.stringify(user),
            new RegExp(index ? "Second prompt" : "First prompt"),
          );
        }
        return Response.json({ id: "file_input" });
      }
      if (parsed.pathname === "/v1/files/file_output/content")
        return new Response(
          requests
            .map((request) =>
              JSON.stringify({
                custom_id: request.custom_id,
                response: {
                  status_code: 200,
                  body: openAIResponse(request.body.model),
                },
              }),
            )
            .join("\n"),
        );
      assert.ok(
        ["/v1/batches", "/v1/batches/batch_region"].includes(parsed.pathname),
      );
      return Response.json(batch);
    },
  );
  const responses = await executeProviderPrompts(
    "chatgpt",
    ["First prompt", "Second prompt"],
    undefined,
    { region },
  );
  assert.deepEqual(
    responses.map((response) => response.status),
    ["succeeded", "succeeded"],
  );
  assert.deepEqual(
    responses.map((response) => response.prompt),
    ["First prompt", "Second prompt"],
  );
  assert.equal(requests.length, 2);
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

test("native batches apply the same completion guard and retain token-limited output", async () => {
  process.env.OPENAI_API_KEY = "fixture-not-a-real-key";
  process.env.BATCH_MODE = "auto";
  let requestIds: string[] = [];
  const partial = "The comparison stops midway through";
  const batchProvider: Experimental_BatchProvider = {
    specificationVersion: "v4",
    provider: "fixture-incomplete-batch",
    supportedUrls: {},
    doStartBatch: async ({ requests }) => {
      requestIds = requests.map((request) => request.id);
      assert.ok(
        requests.every(
          (request) =>
            request.type === "text" &&
            request.options.maxOutputTokens === 16_000,
        ),
      );
      return { batchId: "batch-incomplete", status: "completed", warnings: [] };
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
            status: "succeeded",
            result: {
              ...result(partial),
              finishReason: { unified: "length", raw: "max_output_tokens" },
            },
          });
          controller.close();
        },
      }),
  };
  const persisted: string[] = [];
  const responses = await executeProviderPrompts(
    "chatgpt",
    ["Complete prompt", "Interrupted prompt"],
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
  assert.equal(responses[0].completion?.status, "complete");
  assert.equal(responses[1].text, partial);
  assert.equal(responses[1].usage.totalTokens, 30);
  assert.equal(responses[1].sources?.[0].id, "citation-1");
  assert.deepEqual(responses[1].completion, {
    status: "incomplete",
    finishReason: "length",
    rawFinishReason: "max_output_tokens",
    maxOutputTokens: 16_000,
  });
  assert.match(responses[1].error ?? "", /output limit/);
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
