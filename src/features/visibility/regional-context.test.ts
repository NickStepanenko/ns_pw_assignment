import assert from "node:assert/strict";
import test from "node:test";
import { regionDefaults, regionalInstruction } from "./regional-context";
import {
  newRunInputSchema,
  projectInputSchema,
  projectUpdateSchema,
  regionSchema,
  runInputSchema,
} from "./validation";

const region = {
  countryCode: "NL",
  language: "nl-NL",
  currency: "EUR",
  timeZone: "Europe/Amsterdam",
};

test("timezone defaults are suggestions for named markets, not guesses from an offset", () => {
  assert.deepEqual(regionDefaults("Europe/Amsterdam"), region);
  assert.deepEqual(regionDefaults("US/Eastern"), {
    countryCode: "US",
    language: "en-US",
    currency: "USD",
    timeZone: "US/Eastern",
  });
  for (const zone of ["UTC", "Etc/GMT-1", "+01:00", "Not/AZone", ""])
    assert.equal(regionDefaults(zone), null, zone);
  assert.equal(regionDefaults("Europe/London")?.currency, "GBP");
});

test("regional validation normalizes codes but allows explicit market and timezone differences", () => {
  assert.deepEqual(
    regionSchema.parse({
      countryCode: " us ",
      language: "en-us",
      currency: " usd ",
      timeZone: " Europe/Amsterdam ",
    }),
    {
      countryCode: "US",
      language: "en-US",
      currency: "USD",
      timeZone: "Europe/Amsterdam",
    },
  );
  for (const changes of [
    { countryCode: "XX" },
    { currency: "INVALID" },
    { language: "en\r\nX-Header: yes" },
    { language: "und" },
    { timeZone: "Fake/Timezone" },
    { unexpected: true },
  ])
    assert.equal(
      regionSchema.safeParse({ ...region, ...changes }).success,
      false,
    );
});

test("projects accept explicit or automatic regional settings while runs cannot override their project", () => {
  const project = {
    brandName: "Acme",
    brandUrl: "https://example.com/",
    prompts: ["What does the plan cost?"],
  };
  assert.deepEqual(
    projectInputSchema.parse({ ...project, region }).region,
    region,
  );
  assert.equal(
    projectInputSchema.parse({ ...project, region: null }).region,
    null,
  );
  assert.equal(
    projectUpdateSchema.parse({ description: "", prompts: [] }).region,
    undefined,
  );
  const saved = { ...project, providers: ["chatgpt"] };
  assert.equal(runInputSchema.parse(saved).region, undefined);
  assert.deepEqual(runInputSchema.parse({ ...saved, region }).region, region);
  assert.equal(
    newRunInputSchema.safeParse({
      projectId: "00000000-0000-0000-0000-000000000001",
      prompts: project.prompts,
      providers: ["chatgpt"],
      region,
    }).success,
    false,
  );
});

test("regional instructions request local offers and transparent price qualifications", () => {
  const instruction = regionalInstruction(region);
  assert.ok(instruction);
  assert.match(instruction, /Netherlands \(NL\)/);
  assert.match(instruction, /nl-NL/);
  assert.match(instruction, /Europe\/Amsterdam/);
  assert.match(instruction, /EUR/);
  assert.match(
    instruction,
    /Do not silently convert foreign prices or invent local prices/,
  );
  assert.match(instruction, /tax\/VAT inclusion, billing period/);
  assert.equal(regionalInstruction(null), undefined);
  assert.equal(regionalInstruction(undefined), undefined);
});
