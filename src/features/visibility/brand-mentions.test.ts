import assert from "node:assert/strict";
import test from "node:test";
import { detectBrandMentions } from "./brand-mentions";

test("answer mentions retain exact offsets and distinguish names from same-origin website links", () => {
  const text =
    "ACME offers tools. [Acme](https://acme.example/plans) lists prices. Visit acme.example.";
  const result = detectBrandMentions(
    text,
    "Acme",
    "https://acme.example/product",
  );
  assert.equal(result.nameCount, 2);
  assert.equal(result.websiteCount, 2);
  assert.equal(result.total, 4);
  for (const match of result.matches)
    assert.equal(text.slice(match.start, match.end), match.text);
  assert.deepEqual(
    result.matches
      .filter((match) => match.kind === "website")
      .map((match) => match.url),
    ["https://acme.example/plans", "https://acme.example"],
  );
});

test("mention detection rejects name substrings, website lookalikes and third-party URL metadata", () => {
  const result = detectBrandMentions(
    [
      "AcmeCorp acme_company SuperAcme",
      "https://competitor.example/acme?url=https://acme.example",
      "https://acme.example.evil.test/ https://sub.acme.example/",
      "http://acme.example/ https://acme.example:444/",
      "https://user:password@acme.example/",
      "acme.example.evil.test sub.acme.example user@acme.example",
    ].join("\n"),
    "Acme",
    "https://acme.example",
  );
  assert.deepEqual(result, {
    nameCount: 0,
    websiteCount: 0,
    total: 0,
    matches: [],
  });
});

test("brand names support literal punctuation, Unicode boundaries, and variable whitespace", () => {
  const text = "C++ Studio, C++\nSTUDIO and Élan. Élanique is unrelated.";
  assert.equal(
    detectBrandMentions(text, "C++ Studio", "https://cpp.example").nameCount,
    2,
  );
  assert.equal(
    detectBrandMentions(text, "Élan", "https://elan.example").nameCount,
    1,
  );
  assert.equal(detectBrandMentions("A useful answer", "", "bad url").total, 0);
});
