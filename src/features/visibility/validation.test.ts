import { test } from "node:test";
import assert from "node:assert/strict";
import {
  runInputSchema,
  overrideSchema,
  projectInputSchema,
  projectUpdateSchema,
  newRunInputSchema,
  analysisInputSchema,
  scheduleInputSchema,
  competitorBrandsSchema,
} from "./validation";
const valid = {
  brandName: "Brand",
  brandUrl: "https://example.com",
  prompts: ["What does this brand offer?"],
  providers: ["chatgpt"],
};

test("project competitor lists normalize names, enforce limits and retain omitted updates", () => {
  assert.deepEqual(
    competitorBrandsSchema.parse([" OpenAI ", "OPENAI", "Google   Gemini"]),
    ["OpenAI", "Google Gemini"],
  );
  assert.deepEqual(competitorBrandsSchema.parse([]), []);
  for (const names of [
    [""],
    ["  "],
    ["OpenAI; Google"],
    ["x".repeat(401)],
    Array.from({ length: 31 }, (_, index) => `Competitor ${index}`),
  ])
    assert.equal(competitorBrandsSchema.safeParse(names).success, false);
  assert.equal(
    competitorBrandsSchema.safeParse(Array(31).fill("Same brand")).success,
    true,
  );
  const project = { brandName: "Acme", brandUrl: "https://example.com" };
  assert.deepEqual(
    projectInputSchema.parse({ ...project, competitorBrands: [" OpenAI "] })
      .competitorBrands,
    ["OpenAI"],
  );
  assert.equal(
    projectUpdateSchema.parse({ description: "", prompts: [] })
      .competitorBrands,
    undefined,
  );
  assert.deepEqual(
    projectUpdateSchema.parse({
      description: "",
      prompts: [],
      competitorBrands: [],
    }).competitorBrands,
    [],
  );
  assert.equal(runInputSchema.parse(valid).competitorBrands, undefined);
  assert.deepEqual(
    runInputSchema.parse({ ...valid, competitorBrands: ["OpenAI"] })
      .competitorBrands,
    ["OpenAI"],
  );
  assert.equal(
    newRunInputSchema.safeParse({
      projectId: "00000000-0000-0000-0000-000000000001",
      prompts: valid.prompts,
      providers: valid.providers,
      competitorBrands: ["Override"],
    }).success,
    false,
  );
});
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
test("project prompts can start empty or be cleared while run prompts remain required", () => {
  const project = { brandName: "Acme", brandUrl: "https://example.com" };
  assert.deepEqual(projectInputSchema.parse(project), {
    ...project,
    description: "",
    prompts: [],
  });
  assert.equal(
    projectInputSchema.safeParse({ ...project, prompts: [] }).success,
    true,
  );
  assert.deepEqual(
    projectUpdateSchema.parse({
      description: "  Updated description  ",
      prompts: [],
    }),
    {
      description: "Updated description",
      prompts: [],
    },
  );
  assert.equal(
    projectInputSchema.safeParse({ ...project, prompts: ["  Describe Acme  "] })
      .data?.prompts[0],
    "Describe Acme",
  );
  for (const prompts of [
    [" "],
    Array(11).fill("Describe Acme"),
    ["x".repeat(6001)],
  ]) {
    assert.equal(
      projectInputSchema.safeParse({ ...project, prompts }).success,
      false,
    );
    assert.equal(
      projectUpdateSchema.safeParse({ description: "", prompts }).success,
      false,
    );
  }
  assert.equal(
    projectUpdateSchema.safeParse({
      description: "x".repeat(2001),
      prompts: [],
    }).success,
    false,
  );
  assert.equal(
    projectUpdateSchema.safeParse({
      description: "",
      prompts: [],
      brandName: "Changed",
    }).success,
    false,
  );
  assert.equal(
    runInputSchema.safeParse({ ...valid, prompts: [] }).success,
    false,
  );
  assert.equal(
    newRunInputSchema.safeParse({
      projectId: "e9d47cc9-8261-c67b-ddea-ef1b3179a012",
      providers: ["chatgpt"],
      prompts: [],
    }).success,
    false,
  );
});

test("schedules validate local time, timezone, recurrence days and providers before persistence", () => {
  const daily = {
    enabled: false,
    frequency: "daily",
    time: "09:00",
    timeZone: "Europe/Amsterdam",
    weekday: null,
    monthDay: null,
    providers: ["chatgpt"],
  };
  assert.equal(scheduleInputSchema.safeParse(daily).success, true);
  assert.equal(
    scheduleInputSchema.safeParse({
      ...daily,
      enabled: true,
      timeZone: "America/New_York",
    }).success,
    true,
  );
  assert.equal(
    scheduleInputSchema.safeParse({ ...daily, time: "00:00", timeZone: "UTC" })
      .success,
    true,
  );
  assert.equal(
    scheduleInputSchema.safeParse({ ...daily, frequency: "weekly", weekday: 7 })
      .success,
    true,
  );
  assert.equal(
    scheduleInputSchema.safeParse({
      ...daily,
      frequency: "monthly",
      monthDay: 31,
    }).success,
    true,
  );
  for (const change of [
    { enabled: "false" },
    { frequency: "hourly" },
    { time: "9:00" },
    { time: "24:00" },
    { time: "00:60" },
    { time: "12:00:00" },
    { timeZone: "" },
    { timeZone: "Not/A_Timezone" },
    { frequency: "weekly", weekday: null },
    { frequency: "weekly", weekday: 0 },
    { frequency: "weekly", weekday: 8 },
    { frequency: "weekly", weekday: 1.5 },
    { frequency: "monthly", monthDay: null },
    { frequency: "monthly", monthDay: 0 },
    { frequency: "monthly", monthDay: 32 },
    { frequency: "monthly", monthDay: 2.5 },
    { providers: [] },
    { providers: ["chatgpt", "chatgpt"] },
    { providers: ["unknown"] },
    { unexpected: true },
  ]) {
    assert.equal(
      scheduleInputSchema.safeParse({ ...daily, ...change }).success,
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
test("projects own brand details and new runs accept migrated project IDs, providers and prompts only", () => {
  assert.equal(
    projectInputSchema.safeParse({
      brandName: "Acme",
      brandUrl: "https://example.com",
    }).success,
    true,
  );
  const run = {
    projectId: "e9d47cc9-8261-c67b-ddea-ef1b3179a012",
    providers: ["chatgpt"],
    prompts: ["Describe Acme"],
  };
  assert.equal(newRunInputSchema.safeParse(run).success, true);
  assert.equal(
    newRunInputSchema.safeParse({ ...run, brandName: "Override" }).success,
    false,
  );
  assert.equal(
    newRunInputSchema.safeParse({ ...run, projectId: "" }).success,
    false,
  );
  assert.equal(
    newRunInputSchema.safeParse({ ...run, providers: [] }).success,
    false,
  );
  assert.equal(
    analysisInputSchema.safeParse({ includeInternalLinks: false }).success,
    true,
  );
  assert.equal(
    analysisInputSchema.safeParse({ includeInternalLinks: "false" }).success,
    false,
  );
});
