import assert from "node:assert/strict";
import { test } from "node:test";
import { nextScheduleAt } from "./schedule-time";
import type { ScheduleInput } from "./types";

const daily: ScheduleInput = {
  enabled: true,
  frequency: "daily",
  time: "09:30",
  timeZone: "Europe/Amsterdam",
  weekday: null,
  monthDay: null,
  providers: ["chatgpt"],
};

function next(after: string, changes: Partial<ScheduleInput> = {}) {
  return nextScheduleAt(
    { ...daily, ...changes },
    new Date(after),
  ).toISOString();
}

test("daily schedules use local clock time and always return an instant strictly after the cursor", () => {
  assert.equal(next("2026-12-03T08:29:59.999Z"), "2026-12-03T08:30:00.000Z");
  assert.equal(next("2026-12-03T08:30:00.000Z"), "2026-12-04T08:30:00.000Z");
  assert.equal(next("2026-12-03T08:30:00.001Z"), "2026-12-04T08:30:00.000Z");
  assert.equal(next("2026-12-31T12:00:00.000Z"), "2027-01-01T08:30:00.000Z");
});

test("weekly schedules use ISO weekdays and keep the configured weekday after the cursor", () => {
  const monday = { frequency: "weekly" as const, weekday: 1 };
  assert.equal(
    next("2026-12-04T12:00:00Z", monday),
    "2026-12-07T08:30:00.000Z",
  );
  assert.equal(
    next("2026-12-07T08:29:00Z", monday),
    "2026-12-07T08:30:00.000Z",
  );
  assert.equal(
    next("2026-12-07T08:30:00Z", monday),
    "2026-12-14T08:30:00.000Z",
  );
  assert.equal(
    next("2026-12-04T12:00:00Z", { frequency: "weekly", weekday: 7 }),
    "2026-12-06T08:30:00.000Z",
  );
});

test("monthly schedules clamp short months without losing the requested day in subsequent months", () => {
  const endOfMonth = { frequency: "monthly" as const, monthDay: 31 };
  assert.equal(
    next("2027-01-01T00:00:00Z", endOfMonth),
    "2027-01-31T08:30:00.000Z",
  );
  assert.equal(
    next("2027-01-31T08:30:00Z", endOfMonth),
    "2027-02-28T08:30:00.000Z",
  );
  assert.equal(
    next("2027-02-28T08:30:00Z", endOfMonth),
    "2027-03-31T07:30:00.000Z",
  );
  assert.equal(
    next("2028-02-01T00:00:00Z", endOfMonth),
    "2028-02-29T08:30:00.000Z",
  );
  assert.equal(
    next("2026-12-31T08:30:00Z", endOfMonth),
    "2027-01-31T08:30:00.000Z",
  );
  assert.equal(
    next("2027-04-15T07:29:59Z", { frequency: "monthly", monthDay: 15 }),
    "2027-04-15T07:30:00.000Z",
  );
});

test("spring clock gaps shift the selected local time forward by the gap", () => {
  assert.equal(
    next("2026-03-28T12:00:00Z", { time: "02:30" }),
    "2026-03-29T01:30:00.000Z",
  );
  assert.equal(
    next("2026-03-29T01:15:00Z", { time: "02:30" }),
    "2026-03-29T01:30:00.000Z",
  );
  assert.equal(
    next("2026-03-29T01:30:00Z", { time: "02:30" }),
    "2026-03-30T00:30:00.000Z",
  );
  assert.equal(
    next("2026-03-22T01:30:00Z", {
      frequency: "weekly",
      weekday: 7,
      time: "02:30",
    }),
    "2026-03-29T01:30:00.000Z",
  );
});

test("autumn clock folds select the earlier occurrence and never run twice that day", () => {
  assert.equal(
    next("2026-10-24T12:00:00Z", { time: "02:30" }),
    "2026-10-25T00:30:00.000Z",
  );
  assert.equal(
    next("2026-10-25T00:30:00Z", { time: "02:30" }),
    "2026-10-26T01:30:00.000Z",
  );
  assert.equal(
    next("2026-10-25T00:45:00Z", { time: "02:30" }),
    "2026-10-26T01:30:00.000Z",
  );
  assert.equal(
    next("2026-10-25T01:15:00Z", { time: "02:30" }),
    "2026-10-26T01:30:00.000Z",
  );
});

test("timezones are independent of the host timezone and support midnight boundaries", () => {
  assert.equal(
    next("2026-12-03T00:20:00Z", { timeZone: "Asia/Tokyo" }),
    "2026-12-03T00:30:00.000Z",
  );
  assert.equal(
    next("2026-12-03T15:00:00Z", { timeZone: "Asia/Tokyo", time: "00:00" }),
    "2026-12-04T15:00:00.000Z",
  );
  assert.equal(
    next("2026-12-03T09:29:59Z", { timeZone: "UTC" }),
    "2026-12-03T09:30:00.000Z",
  );
  assert.equal(
    next("2026-03-07T12:00:00Z", {
      timeZone: "America/New_York",
      time: "02:30",
    }),
    "2026-03-08T07:30:00.000Z",
  );
});

test("invalid cursors and nonexistent timezone identifiers do not silently produce a date", () => {
  assert.throws(() => nextScheduleAt(daily, new Date("invalid")), RangeError);
  assert.throws(
    () => next("2026-12-03T00:00:00Z", { timeZone: "Not/A_Timezone" }),
    RangeError,
  );
});
