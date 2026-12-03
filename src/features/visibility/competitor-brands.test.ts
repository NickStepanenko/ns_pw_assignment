import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeCompetitorBrands,
  parseCompetitorBrands,
} from "./competitor-brands";

test("semicolon input trims empty entries and deduplicates brand names while preserving first spelling", () => {
  assert.deepEqual(
    parseCompetitorBrands(
      " OpenAI; Google ; ; OPENAI; C++  Studio; c++\nSTUDIO; Élan; ÉLAN; ",
    ),
    ["OpenAI", "Google", "C++ Studio", "Élan"],
  );
  assert.deepEqual(parseCompetitorBrands(" ; \n ; "), []);
  assert.deepEqual(parseCompetitorBrands(""), []);
});

test("array normalization preserves literal punctuation and does not invent separators", () => {
  const names = [" A&B ", " Brand, Inc. ", "A;B", "A&B", "", "  "];
  assert.deepEqual(normalizeCompetitorBrands(names), [
    "A&B",
    "Brand, Inc.",
    "A;B",
  ]);
  assert.deepEqual(names, [" A&B ", " Brand, Inc. ", "A;B", "A&B", "", "  "]);
});
