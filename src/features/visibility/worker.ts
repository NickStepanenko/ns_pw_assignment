import "dotenv/config";
import { setTimeout as delay } from "node:timers/promises";
import { processNextRun } from "./service";
import { processDueSchedules } from "./schedules";

let stopping = false;
process.on("SIGINT", () => {
  stopping = true;
});
process.on("SIGTERM", () => {
  stopping = true;
});
console.log("Visibility worker started.");
let scheduling: Promise<void> | null = null;
function scheduleDueRuns() {
  if (stopping || scheduling) return;
  scheduling = processDueSchedules()
    .then(() => undefined)
    .catch(() =>
      console.error(
        "Scheduled runs could not be queued. Check the database connection and schedule configuration.",
      ),
    )
    .finally(() => {
      scheduling = null;
    });
}
// Scheduling continues while the execution loop awaits a slow AI provider.
scheduleDueRuns();
const scheduleTimer = setInterval(scheduleDueRuns, 15_000);
while (!stopping) {
  try {
    const processed = await processNextRun();
    if (!processed) await delay(1500);
  } catch {
    console.error(
      "Worker could not access the database. Check DATABASE_URL and apply migrations.",
    );
    await delay(5000);
  }
}
clearInterval(scheduleTimer);
await scheduling;
process.exit(0);
