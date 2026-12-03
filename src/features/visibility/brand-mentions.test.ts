import assert from "node:assert/strict";
import test from "node:test";
import {
  detectBrandMentions,
  detectCompetitorMentions,
} from "./brand-mentions";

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

test("competitor mentions count answer text and Markdown labels with exact original offsets", () => {
  const text =
    "Compare OPENAI with [Google](https://google.example/). OpenAI works too.";
  const result = detectCompetitorMentions(text, [
    " OpenAI ",
    "Google",
    "openai",
    "Missing",
  ]);
  assert.equal(result.total, 3);
  assert.deepEqual(
    result.brands.map(({ brandName, total }) => ({ brandName, total })),
    [
      { brandName: "OpenAI", total: 2 },
      { brandName: "Google", total: 1 },
      { brandName: "Missing", total: 0 },
    ],
  );
  for (const brand of result.brands)
    for (const match of brand.matches)
      assert.equal(text.slice(match.start, match.end), match.text);
  assert.deepEqual(result.brands[2].matches, []);
});

test("competitor name matching ignores URLs, bare domains, email addresses and longer words", () => {
  const text = [
    "OpenAICorp SuperOpenAI OpenAI_company",
    "https://openai.example/ https://other.example/OpenAI?source=Google",
    "openai.example sub.openai.example sales@openai.example",
    "https://other.example/?url=https://google.example/ google.example",
    "[source](https://google.example/docs)",
  ].join("\n");
  const result = detectCompetitorMentions(text, ["OpenAI", "Google"]);
  assert.equal(result.total, 0);
  assert.ok(
    result.brands.every(
      (brand) => brand.total === 0 && brand.matches.length === 0,
    ),
  );
});

test("competitor names retain literal regex punctuation, Unicode boundaries and whitespace variation", () => {
  const text =
    "C++ Studio and C++\nSTUDIO; Élan, ÉLAN and Élanique. A&B + A+B.";
  const result = detectCompetitorMentions(text, [
    "C++ Studio",
    "Élan",
    "A&B",
    "A+B",
  ]);
  assert.deepEqual(
    result.brands.map((brand) => brand.total),
    [2, 2, 1, 1],
  );
  assert.equal(result.total, 6);
  for (const brand of result.brands)
    for (const match of brand.matches)
      assert.equal(text.slice(match.start, match.end), match.text);
});

test("overlapping configured names count independently, while empty input has explicit zeroes", () => {
  const overlapping = detectCompetitorMentions("OpenAI Codex", [
    "OpenAI",
    "OpenAI Codex",
  ]);
  assert.equal(overlapping.total, 2);
  assert.deepEqual(
    overlapping.brands.map((brand) => brand.total),
    [1, 1],
  );
  assert.deepEqual(detectCompetitorMentions("", ["Google"]), {
    total: 0,
    brands: [{ brandName: "Google", total: 0, matches: [] }],
  });
  assert.deepEqual(detectCompetitorMentions("Google appears here", []), {
    total: 0,
    brands: [],
  });
  const nameOnly = detectBrandMentions(
    "Google https://google.example",
    "Google",
  );
  assert.equal(nameOnly.nameCount, 1);
  assert.equal(nameOnly.websiteCount, 0);
});
