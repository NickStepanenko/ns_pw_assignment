import assert from "node:assert/strict";
import test from "node:test";
import { prepareResponseEvidence } from "./response-evidence";

test("response passages preserve exact Markdown, casing, source markers and table rows", () => {
  const row =
    "| Google AI Pro (Gemini) | Free access | The Dutch subscription page lists **Google AI Pro at €21.99/month**. Coding features are included. [web:18] |";
  const source = [
    "Options depend on the requested market.",
    "",
    "| Plan | Tier | Notes |",
    "|---|---|---|",
    "| Rival Pro | Paid | US$20/month; EUR checkout unknown. |",
    row,
    "",
    "Check tax terms before subscribing.",
  ].join("\n");
  const result = prepareResponseEvidence(source);
  const price = result.excerpts.find((item) => item.text.includes("€21.99"));
  assert.ok(price);
  assert.equal(price.text.trim(), row);
  assert.equal(result.excerptsById.get(price.id), price.text);
  assert.equal(result.excerpts.map((item) => item.text).join(""), source);
  assert.ok(result.excerpts.every((item) => source.includes(item.text)));
  assert.ok(result.excerpts.some((item) => item.text.includes("Rival Pro")));
  assert.equal(result.truncated, false);
});

test("source fragments retain negation, opinion and qualifiers instead of synthesizing a claim", () => {
  const source = [
    "## Northstar",
    "It's often recommended, but it does not have a free plan.",
    "",
    "- Maker Pro: EUR 20/month, excluding VAT and billed annually.",
    "- Rival Pro: EUR 10/month, available only in France.",
  ].join("\n");
  const { excerpts, excerptsById } = prepareResponseEvidence(source);
  assert.ok(
    excerpts.some((item) =>
      item.text.includes(
        "It's often recommended, but it does not have a free plan.",
      ),
    ),
  );
  assert.ok(
    excerpts.some((item) =>
      item.text.includes("excluding VAT and billed annually"),
    ),
  );
  assert.ok(
    excerpts.some((item) => item.text.includes("available only in France")),
  );
  assert.equal(excerptsById.get("invented-excerpt"), undefined);
  assert.ok(excerpts.every((item) => source.includes(item.text)));
  assert.equal(excerptsById.size, excerpts.length);
});

test("response segmentation preserves complete source context without duplicated input text", () => {
  const source = [
    "## Example plans",
    "A paragraph that wraps\nonto the next line without changing its meaning.",
    "",
    "- Plan A costs EUR 10.",
    "  The amount excludes VAT.",
    "- Plan B costs EUR 20.",
    "",
    "1. Read the terms.",
    "2. Check the billing period.",
  ].join("\n");
  const first = prepareResponseEvidence(source);
  const second = prepareResponseEvidence(source);
  assert.equal(first.excerpts.map((item) => item.text).join(""), source);
  assert.ok(
    first.excerpts.reduce((total, item) => total + item.text.length, 0) <=
      source.length,
  );
  assert.deepEqual(first.excerpts, second.excerpts);
});

test("long responses and tiny-line output have bounded excerpts and report only real truncation", () => {
  for (const source of [
    "A factual sentence with preserved qualifiers. ".repeat(900),
    "- x\n".repeat(6000),
    "z".repeat(24_001),
  ]) {
    const result = prepareResponseEvidence(source);
    const transmitted = result.excerpts.reduce(
      (total, item) => total + item.text.length,
      0,
    );
    assert.ok(transmitted <= 24_000);
    assert.ok(result.excerpts.length <= 128);
    assert.ok(
      result.excerpts.every(
        (item) =>
          item.text.length <= 4000 &&
          source.slice(0, 24_000).includes(item.text),
      ),
    );
    assert.equal(result.truncated, source.length > 24_000);
    assert.equal(
      result.excerpts.map((item) => item.text).join(""),
      source.slice(0, 24_000),
    );
  }
  assert.equal(
    prepareResponseEvidence(" \n\t")
      .excerpts.map((item) => item.text)
      .join(""),
    " \n\t",
  );
  assert.deepEqual(prepareResponseEvidence("").excerpts, []);
  assert.equal(prepareResponseEvidence("short response").truncated, false);
});
