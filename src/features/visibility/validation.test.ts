import { test } from "node:test";
import assert from "node:assert/strict";
import { runInputSchema, overrideSchema } from "./validation";
const valid = {
  brandName: "Brand",
  brandUrl: "https://example.com",
  prompts: ["What does this brand offer?"],
  providers: ["chatgpt"],
};
test("requires brand, HTTP URL, one through ten nonempty prompts and providers", () => {
  assert.equal(runInputSchema.safeParse(valid).success, true);
  for (const change of [
    { brandName: " " },
    { brandName: "x".repeat(401) },
    { brandUrl: "" },
    { brandUrl: "not a URL" },
    { brandUrl: "https://example.com/" + "x".repeat(400) },
    { brandUrl: "ftp://example.com" },
    { brandUrl: "https://user:pass@example.com" },
    { prompts: [] },
    { prompts: [" "] },
    { prompts: Array(11).fill("test") },
    { providers: [] },
    { providers: ["chatgpt", "chatgpt"] },
    { providers: ["unknown"] },
  ]) {
    assert.equal(
      runInputSchema.safeParse({ ...valid, ...change }).success,
      false,
      JSON.stringify(change),
    );
  }
});
test("claim overrides are a mutually exclusive enum and can be cleared", () => {
  for (const override of ["accurate", "inaccurate", null])
    assert.equal(overrideSchema.safeParse({ override }).success, true);
  assert.equal(
    overrideSchema.safeParse({ override: ["accurate", "inaccurate"] }).success,
    false,
  );
});
