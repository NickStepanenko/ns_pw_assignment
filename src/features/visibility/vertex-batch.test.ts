import assert from "node:assert/strict";
import { test } from "node:test";
import {
  experimental_startBatch as startBatch,
  experimental_getBatchResults as getBatchResults,
} from "ai";
import { createVertexBatchProvider } from "./vertex-batch";

for (const providerId of ["gemini", "claude"] as const) {
  test(`${providerId} native Vertex batch serializes independent requests and maps successful and failed rows`, async () => {
    let inputRows: { custom_id?: string; request: unknown }[] = [];
    let jobSubmitted = false;
    const provider = createVertexBatchProvider(
      {
        provider: providerId,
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
          assert.match(
            JSON.stringify(inputRows[0]),
            providerId === "gemini" ? /googleSearch/ : /web_search_20250305/,
          );
          return Response.json({});
        }
        if (url.endsWith("/batchPredictionJobs") && init?.method === "POST") {
          const body = JSON.parse(String(init.body)) as {
            inputConfig: { gcsSource: { uris: string[] } };
            model: string;
          };
          assert.equal(body.inputConfig.gcsSource.uris.length, 1);
          assert.match(
            body.model,
            new RegExp(
              providerId === "gemini"
                ? "publishers/google/models/"
                : "publishers/anthropic/models/",
            ),
          );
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
          const response =
            providerId === "gemini"
              ? {
                  candidates: [
                    {
                      content: { parts: [{ text: "Example makes bicycles." }] },
                      groundingMetadata: {
                        groundingChunks: [
                          { web: { uri: "https://example.com/product" } },
                        ],
                      },
                    },
                  ],
                  usageMetadata: {
                    promptTokenCount: 12,
                    candidatesTokenCount: 20,
                  },
                }
              : {
                  content: [
                    {
                      type: "text",
                      text: "Example makes bicycles.",
                      citations: [{ url: "https://example.com/product" }],
                    },
                  ],
                  usage: { input_tokens: 12, output_tokens: 20 },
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
      assert.equal(successful.usage?.totalTokens, 32);
      assert.ok(
        successful.content.some(
          (part) =>
            part.type === "source" &&
            part.sourceType === "url" &&
            part.url === "https://example.com/product",
        ),
      );
    }
  });
}

test("Claude batch refuses global region and malformed bucket configuration", () => {
  assert.throws(
    () =>
      createVertexBatchProvider({
        provider: "claude",
        project: "project",
        location: "global",
        bucket: "existing-bucket",
      }),
    /regional/,
  );
  assert.throws(
    () =>
      createVertexBatchProvider({
        provider: "gemini",
        project: "project",
        location: "global",
        bucket: "gs://bucket",
      }),
    /bucket name/,
  );
});
