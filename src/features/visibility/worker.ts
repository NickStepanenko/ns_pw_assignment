import "dotenv/config";
import { setTimeout as delay } from "node:timers/promises";
import { processNextRun } from "./service";

let stopping = false;
process.on("SIGINT", () => {
  stopping = true;
});
process.on("SIGTERM", () => {
  stopping = true;
});
console.log("Visibility worker started.");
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
process.exit(0);
