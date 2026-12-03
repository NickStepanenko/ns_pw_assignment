import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { estimateStoredUsage } from "./pricing";
import { normalizeUsage } from "./providers";
import type { Usage } from "./types";

const settings = [
  "TEST_INPUT_USD_PER_MILLION",
  "TEST_OUTPUT_USD_PER_MILLION",
  "CHATGPT_INPUT_USD_PER_MILLION",
  "CHATGPT_OUTPUT_USD_PER_MILLION",
  "CHATGPT_BATCH_INPUT_USD_PER_MILLION",
  "CHATGPT_BATCH_OUTPUT_USD_PER_MILLION",
];
const original = new Map(settings.map((key) => [key, process.env[key]]));
afterEach(() => {
  for (const [key, value] of original) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const usage: Usage = {
  inputTokens: 1000,
  outputTokens: 1000,
  totalTokens: 2000,
  estimatedCost: null,
};

test("known GPT and Gemini models estimate token costs without configured rates", () => {
  const openai = estimateStoredUsage(usage, "CHATGPT", "gpt-5-mini");
  assert.equal(openai.estimatedCost, 0.00225);
  assert.equal(openai.costSource, "catalog");
  assert.match(openai.costNote ?? "", /Cache breakdown unavailable/);
  const google = estimateStoredUsage(usage, "GEMINI", "gemini-3.8-flash", {
    at: new Date("2026-12-03"),
    location: "global",
  });
  assert.equal(google.estimatedCost, 0.009);
  assert.match(google.costNote ?? "", /before promotional or account credits/);
  const later = estimateStoredUsage(usage, "GEMINI", "gemini-3.8-flash", {
    at: new Date("2027-01-02"),
    location: "global",
  });
  assert.equal(later.estimatedCost, 0.009);
});

test("cached inputs are discounted and total output includes reasoning tokens exactly once", () => {
  const result = normalizeUsage(
    {
      inputTokens: 1000,
      outputTokens: 500,
      outputTokenDetails: { textTokens: 350, reasoningTokens: 150 },
      inputTokenDetails: { cacheReadTokens: 800, cacheWriteTokens: 0 },
    },
    "CHATGPT",
    "gpt-5-mini",
  );
  assert.equal(
    result.estimatedCost,
    (200 * 0.25 + 800 * 0.025 + 500 * 2) / 1_000_000,
  );
  assert.equal(result.cachedInputTokens, 800);
  assert.equal(result.outputTokens, 500);
  assert.equal(result.textOutputTokens, 350);
  assert.equal(result.reasoningTokens, 150);
  assert.equal(result.totalTokens, 1500);
});

test("output-token diagnostics preserve missing and zero counts without changing totals or cost", () => {
  const counts = { inputTokens: 1000, outputTokens: 500, totalTokens: 1500 };
  const legacy = normalizeUsage(counts, "ANALYSIS", "gpt-5-mini");
  assert.equal(legacy.textOutputTokens, undefined);
  assert.equal(legacy.reasoningTokens, undefined);
  const partial = normalizeUsage(
    { ...counts, outputTokenDetails: { reasoningTokens: 0 } },
    "ANALYSIS",
    "gpt-5-mini",
  );
  assert.equal(partial.reasoningTokens, 0);
  assert.equal(partial.textOutputTokens, null);
  assert.equal(partial.outputTokens, legacy.outputTokens);
  assert.equal(partial.totalTokens, legacy.totalTokens);
  assert.equal(partial.estimatedCost, legacy.estimatedCost);
});

test("batch, long-context and unknown historical region rates are explicit", () => {
  const batch = estimateStoredUsage(usage, "CHATGPT", "gpt-5-mini", {
    batch: true,
  });
  assert.equal(batch.estimatedCost, 0.001125);
  const long = estimateStoredUsage(
    { ...usage, inputTokens: 300_000 },
    "CHATGPT",
    "gpt-6-luna",
  );
  assert.equal(long.estimatedCost, (300_000 * 0.2 + 1000 * 0.75) / 1_000_000);
  const unknownLocation = estimateStoredUsage(
    usage,
    "GEMINI",
    "gemini-3.8-flash",
    { at: new Date("2026-12-03") },
  );
  assert.ok(Math.abs(unknownLocation.estimatedCost! - 0.0099) < 1e-10);
  assert.match(unknownLocation.costNote ?? "", /location unavailable/);
});

test("unknown models and missing token counts remain unavailable; known saved costs stay unchanged", () => {
  assert.equal(
    estimateStoredUsage(usage, "GEMINI", "custom-model").estimatedCost,
    null,
  );
  assert.equal(
    estimateStoredUsage(
      { ...usage, inputTokens: null },
      "GEMINI",
      "gemini-3.8-flash",
    ).estimatedCost,
    null,
  );
  const saved = { ...usage, estimatedCost: 0.123 };
  assert.equal(estimateStoredUsage(saved, "CHATGPT", "gpt-5-mini"), saved);
  assert.equal(
    estimateStoredUsage(
      { ...usage, cacheWriteInputTokens: 100 },
      "CLAUDE",
      "claude-sonnet-5-5",
    ).estimatedCost,
    null,
  );
});

test("configured rates override catalog rates and batches use their own overrides", () => {
  process.env.CHATGPT_INPUT_USD_PER_MILLION = "2";
  process.env.CHATGPT_OUTPUT_USD_PER_MILLION = "4";
  process.env.CHATGPT_BATCH_INPUT_USD_PER_MILLION = "1";
  process.env.CHATGPT_BATCH_OUTPUT_USD_PER_MILLION = "3";
  const configured = estimateStoredUsage(usage, "CHATGPT", "gpt-5-mini");
  assert.equal(configured.estimatedCost, 0.006);
  assert.equal(configured.costSource, "configured");
  const customCached = estimateStoredUsage(
    { ...usage, cachedInputTokens: 800 },
    "CHATGPT",
    "gpt-5-mini",
  );
  assert.equal(customCached.estimatedCost, 0.006);
  assert.match(
    customCached.costNote ?? "",
    /Configured input price also applies to cached reads/,
  );
  assert.equal(
    estimateStoredUsage(usage, "CHATGPT", "gpt-5-mini", { batch: true })
      .estimatedCost,
    0.004,
  );
  process.env.CHATGPT_INPUT_USD_PER_MILLION = "invalid";
  assert.equal(
    estimateStoredUsage(usage, "CHATGPT", "gpt-5-mini").estimatedCost,
    null,
  );
});
