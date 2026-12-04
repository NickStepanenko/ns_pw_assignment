import assert from "node:assert/strict";
import { test } from "node:test";
import {
  experimental_startBatch as startBatch,
  experimental_getBatchResults as getBatchResults,
} from "ai";
import { createVertexBatchProvider } from "./vertex-batch";

test("Gemini native Vertex batch serializes independent requests and maps successful and failed rows", async () => {
  let inputRows: { custom_id?: string; request: unknown }[] = [];
  let jobSubmitted = false;
  const provider = createVertexBatchProvider(
    {
      project: "project",
      location: "us-east5",
      bucket: "existing-bucket",
    },
    async (url, init) => {
      if (url.includes("/upload/")) {
        inputRows = String(init?.body)
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line));
        assert.equal(inputRows.length, 2);
        assert.match(JSON.stringify(inputRows[0]), /First prompt/);
        assert.doesNotMatch(JSON.stringify(inputRows[0]), /Second prompt/);
        assert.match(JSON.stringify(inputRows[0]), /googleSearch/);
        const first = inputRows[0].request as {
          systemInstruction?: { parts: { text: string }[] };
          contents: { parts: { text: string }[] }[];
        };
        assert.deepEqual(first.systemInstruction, {
          parts: [{ text: "Use the Netherlands market and EUR prices." }],
        });
        assert.equal(first.contents[0].parts[0].text, "First prompt");
        assert.equal(
          "systemInstruction" in (inputRows[1].request as object),
          false,
        );
        return Response.json({});
      }
      if (url.endsWith("/batchPredictionJobs") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as {
          inputConfig: { gcsSource: { uris: string[] } };
          model: string;
        };
        assert.equal(body.inputConfig.gcsSource.uris.length, 1);
        assert.match(body.model, /publishers\/google\/models\//);
        jobSubmitted = true;
        return Response.json({
          name: "projects/project/locations/us-east5/batchPredictionJobs/123",
          state: "JOB_STATE_SUCCEEDED",
        });
      }
      if (url.includes("/batchPredictionJobs/123"))
        return Response.json({
          name: "projects/project/locations/us-east5/batchPredictionJobs/123",
          state: "JOB_STATE_SUCCEEDED",
        });
      if (url.endsWith("?alt=media")) {
        const response = {
          candidates: [
            {
              finishReason: "STOP",
              content: { parts: [{ text: "Example makes bicycles." }] },
              groundingMetadata: {
                groundingChunks: [
                  {
                    web: {
                      uri: "https://example.com/product",
                      title: "Product details",
                    },
                  },
                ],
              },
            },
          ],
          usageMetadata: {
            promptTokenCount: 12,
            toolUsePromptTokenCount: 3,
            cachedContentTokenCount: 2,
            candidatesTokenCount: 20,
            thoughtsTokenCount: 4,
          },
        };
        return new Response(
          [
            JSON.stringify({
              ...inputRows[1],
              response: {},
              status: "Provider request failed",
            }),
            JSON.stringify({ ...inputRows[0], response, status: "" }),
          ].join("\n"),
        );
      }
      if (url.includes("/storage/v1/b/"))
        return Response.json({
          items: [{ name: "output/predictions.jsonl" }],
        });
      throw new Error(`Unexpected mock URL: ${url}`);
    },
  );
  const batch = await startBatch({
    provider,
    requests: [
      {
        id: "one",
        type: "text",
        model: "test-model",
        system: "Use the Netherlands market and EUR prices.",
        prompt: "First prompt",
      },
      {
        id: "two",
        type: "text",
        model: "test-model",
        prompt: "Second prompt",
      },
    ],
  });
  assert.equal(jobSubmitted, true);
  const results = [];
  for await (const item of getBatchResults({ provider, batch }))
    results.push(item);
  assert.equal(results.length, 2);
  assert.equal(results.find((item) => item.id === "two")?.status, "failed");
  const successful = results.find((item) => item.id === "one");
  assert.equal(successful?.status, "succeeded");
  if (successful?.status === "succeeded" && successful.type === "text") {
    assert.equal(successful.text, "Example makes bicycles.");
    assert.equal(successful.finishReason, "stop");
    assert.equal(successful.rawFinishReason, "STOP");
    assert.equal(successful.usage?.totalTokens, 39);
    assert.equal(successful.usage?.inputTokenDetails.cacheReadTokens, 2);
    assert.equal(successful.usage?.outputTokenDetails.reasoningTokens, 4);
    assert.ok(
      successful.content.some(
        (part) =>
          part.type === "source" &&
          part.sourceType === "url" &&
          part.url === "https://example.com/product" &&
          part.title === "Product details",
      ),
    );
  }
});

test("Vertex batch preserves incomplete finish reasons instead of manufacturing successful completions", async () => {
  const cases = [
    { raw: "MAX_TOKENS", expected: "length" },
    { raw: "CONTINUATION", expected: "length" },
    { raw: "SAFETY", expected: "content-filter" },
    { raw: "MALFORMED_FUNCTION_CALL", expected: "error" },
    { raw: "UNRECOGNIZED_REASON", expected: "other" },
    { raw: undefined, expected: "other" },
  ];
  let inputRows: { request: unknown }[] = [];
  const provider = createVertexBatchProvider(
    { project: "project", location: "us-east5", bucket: "existing-bucket" },
    async (url, init) => {
      if (url.includes("/upload/")) {
        inputRows = String(init?.body)
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line));
        return Response.json({});
      }
      if (url.includes("/batchPredictionJobs"))
        return Response.json({
          name: "projects/project/locations/us-east5/batchPredictionJobs/123",
          state: "JOB_STATE_SUCCEEDED",
        });
      if (url.endsWith("?alt=media"))
        return new Response(
          inputRows
            .map((row, index) =>
              JSON.stringify({
                ...row,
                status: "",
                response: {
                  candidates: [
                    {
                      finishReason: cases[index].raw,
                      content: { parts: [{ text: `Partial answer ${index}` }] },
                    },
                  ],
                  usageMetadata: {
                    promptTokenCount: 10,
                    candidatesTokenCount: 20,
                    thoughtsTokenCount: 30,
                  },
                },
              }),
            )
            .join("\n"),
        );
      if (url.includes("/storage/v1/b/"))
        return Response.json({ items: [{ name: "output/predictions.jsonl" }] });
      throw new Error(`Unexpected mock URL: ${url}`);
    },
  );
  const batch = await startBatch({
    provider,
    requests: cases.map((_, index) => ({
      id: `request-${index}`,
      type: "text" as const,
      model: "test-model",
      prompt: `Prompt ${index}`,
    })),
  });
  const results = [];
  for await (const item of getBatchResults({ provider, batch }))
    results.push(item);
  assert.equal(results.length, cases.length);
  for (const [index, item] of results.entries()) {
    assert.equal(
      item.status,
      "succeeded",
      "Transport succeeded; the completion guard checks finishReason.",
    );
    assert.equal(item.type, "text");
    if (item.status === "succeeded" && item.type === "text") {
      assert.equal(item.text, `Partial answer ${index}`);
      assert.equal(item.finishReason, cases[index].expected);
      assert.equal(item.rawFinishReason, cases[index].raw);
      assert.equal(item.usage.outputTokens, 50);
      assert.equal(item.usage.outputTokenDetails.reasoningTokens, 30);
    }
  }
});

test("Gemini batch refuses malformed bucket configuration", () => {
  assert.throws(
    () =>
      createVertexBatchProvider({
        project: "project",
        location: "global",
        bucket: "gs://bucket",
      }),
    /bucket name/,
  );
});
