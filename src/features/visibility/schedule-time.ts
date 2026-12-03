import { Temporal } from "@js-temporal/polyfill";
import type { ScheduleInput } from "./types";

// Compute calendar occurrences in the schedule's timezone, not elapsed 24-hour
// periods. Enabling/pausing and missed-run handling belong to the scheduler.
export function nextScheduleAt(schedule: ScheduleInput, after: Date): Date {
  const afterMs = after.getTime();
  if (!Number.isFinite(afterMs))
    throw new RangeError("Invalid schedule cursor.");
  const [hour, minute] = schedule.time.split(":").map(Number);
  let date = Temporal.Instant.fromEpochMilliseconds(afterMs)
    .toZonedDateTimeISO(schedule.timeZone)
    .toPlainDate();

  const monthDate = (value: Temporal.PlainDate) => {
    if (schedule.monthDay === null)
      throw new RangeError("A monthly schedule requires a day of the month.");
    return value.with({ day: Math.min(schedule.monthDay, value.daysInMonth) });
  };
  if (schedule.frequency === "weekly") {
    if (schedule.weekday === null)
      throw new RangeError("A weekly schedule requires a weekday.");
    date = date.add({ days: (schedule.weekday - date.dayOfWeek + 7) % 7 });
  } else if (schedule.frequency === "monthly") {
    date = monthDate(date);
  }

  for (;;) {
    const candidate = Temporal.ZonedDateTime.from(
      {
        timeZone: schedule.timeZone,
        year: date.year,
        month: date.month,
        day: date.day,
        hour,
        minute,
      },
      {
        // Spring gaps move forward by the gap. Autumn folds choose the first
        // occurrence; advancing the calendar date avoids a second run that day.
        disambiguation: "compatible",
        overflow: "reject",
      },
    );
    if (candidate.epochMilliseconds > afterMs)
      return new Date(candidate.epochMilliseconds);

    date =
      schedule.frequency === "monthly"
        ? monthDate(date.with({ day: 1 }).add({ months: 1 }))
        : date.add({ days: schedule.frequency === "weekly" ? 7 : 1 });
  }
}
