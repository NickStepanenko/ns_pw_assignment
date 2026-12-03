import "dotenv/config";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { getPrisma } from "../../src/lib/prisma";
import {
  createProject,
  listProjects,
  updateProject,
} from "../../src/features/visibility/projects";
import {
  createRun,
  getRun,
  listRuns,
  toJson,
} from "../../src/features/visibility/repository";
import {
  processDueSchedules,
  saveProjectSchedule,
} from "../../src/features/visibility/schedules";
import { regionDefaults } from "../../src/features/visibility/regional-context";
import type {
  Project,
  RunInput,
  RunRegion,
  ScheduleInput,
} from "../../src/features/visibility/types";

// Scheduler dispatch examines every due project. Never run these fixtures against
// an application's database with live schedules or an active worker.
const isolated = { skip: process.env.ISOLATED_INTEGRATION_TESTS !== "1" };
const db = getPrisma();
after(() => db.$disconnect());
const us: RunRegion = {
  countryCode: "US",
  language: "en-US",
  currency: "USD",
  timeZone: "America/New_York",
};
const config: ScheduleInput = {
  enabled: true,
  frequency: "daily",
  time: "09:00",
  timeZone: "Europe/Amsterdam",
  weekday: null,
  monthDay: null,
  providers: ["chatgpt"],
};
async function withProject(action: (project: Project) => Promise<void>) {
  const project = await createProject({
    brandName: "Regional fixture",
    brandUrl: "https://example.com/",
    description: "Isolated regional context test",
    prompts: ["What does the subscription cost?"],
  });
  try {
    await action(project);
  } finally {
    await db.visibilityRun.deleteMany({ where: { projectId: project.id } });
    await db.visibilityProject.delete({ where: { id: project.id } });
  }
}
function manual(project: Project) {
  return createRun({
    projectId: project.id,
    prompts: project.prompts,
    providers: ["chatgpt"],
  });
}
async function storedRegion(runId: string) {
  const row = await db.visibilityRun.findUniqueOrThrow({
    where: { id: runId },
  });
  return (row.input as RunInput).region;
}

test(
  "manual runs snapshot timezone defaults and explicit project regions without rewriting history",
  isolated,
  () =>
    withProject(async (project) => {
      await saveProjectSchedule(project.id, { ...config, enabled: false });
      const listed = (await listProjects()).find(
        (value) => value.id === project.id,
      );
      assert.equal(listed?.region, null);
      assert.equal(listed?.scheduleTimeZone, "Europe/Amsterdam");
      const initial = await manual(project);
      assert.deepEqual(
        await storedRegion(initial.id),
        regionDefaults("Europe/Amsterdam"),
      );
      await updateProject(project.id, {
        description: project.description,
        prompts: project.prompts,
        region: us,
      });
      const explicit = await manual(project);
      assert.deepEqual(await storedRegion(explicit.id), us);
      await saveProjectSchedule(project.id, {
        ...config,
        enabled: false,
        timeZone: "Asia/Tokyo",
      });
      const preserved = await updateProject(project.id, {
        description: "Only description changed",
        prompts: project.prompts,
      });
      assert.deepEqual(preserved.region, us);
      assert.equal(preserved.scheduleTimeZone, "Asia/Tokyo");
      assert.deepEqual(await storedRegion((await manual(project)).id), us);
      const cleared = await updateProject(project.id, {
        description: project.description,
        prompts: project.prompts,
        region: null,
      });
      assert.equal(cleared.region, null);
      const inferred = await manual(project);
      assert.deepEqual(
        await storedRegion(inferred.id),
        regionDefaults("Asia/Tokyo"),
      );
      assert.deepEqual((await getRun(explicit.id))?.region, us);
      assert.deepEqual(
        (await listRuns(project.id)).find((run) => run.id === initial.id)
          ?.region,
        regionDefaults("Europe/Amsterdam"),
      );
    }),
);

test(
  "scheduled occurrences use project region overrides while later timezone defaults affect only new runs",
  isolated,
  () =>
    withProject(async (project) => {
      const firstSchedule = await saveProjectSchedule(
        project.id,
        config,
        new Date("2027-01-01T07:00:00Z"),
      );
      assert.ok(firstSchedule.nextRunAt);
      assert.equal(
        await processDueSchedules(new Date(firstSchedule.nextRunAt)),
        1,
      );
      const first = await db.visibilityRun.findFirstOrThrow({
        where: { projectId: project.id },
      });
      assert.deepEqual(
        (first.input as RunInput).region,
        regionDefaults("Europe/Amsterdam"),
      );
      await db.visibilityRun.update({
        where: { id: first.id },
        data: { status: "completed" },
      });
      await updateProject(project.id, {
        description: project.description,
        prompts: project.prompts,
        region: us,
      });
      const next = await saveProjectSchedule(
        project.id,
        { ...config, timeZone: "Asia/Tokyo" },
        new Date("2027-01-02T00:00:00Z"),
      );
      assert.ok(next.nextRunAt);
      const due = new Date(next.nextRunAt);
      assert.equal(await processDueSchedules(due), 1);
      assert.equal(await processDueSchedules(due), 0);
      const second = await db.visibilityRun.findFirstOrThrow({
        where: { projectId: project.id, status: "queued" },
      });
      assert.deepEqual((second.input as RunInput).region, us);
      assert.equal(second.scheduleId, firstSchedule.id);
      assert.equal(second.scheduledFor?.toISOString(), next.nextRunAt);
      assert.deepEqual(
        await storedRegion(first.id),
        regionDefaults("Europe/Amsterdam"),
      );
    }),
);

test(
  "ambiguous timezone defaults and historical runs do not acquire an invented region",
  isolated,
  () =>
    withProject(async (project) => {
      assert.equal(await storedRegion((await manual(project)).id), null);
      await saveProjectSchedule(project.id, {
        ...config,
        enabled: false,
        timeZone: "UTC",
      });
      assert.equal(await storedRegion((await manual(project)).id), null);
      const legacy = await db.visibilityRun.create({
        data: {
          projectId: project.id,
          brandName: project.brandName,
          brandUrl: project.brandUrl,
          input: toJson({
            brandName: project.brandName,
            brandUrl: project.brandUrl,
            prompts: project.prompts,
            providers: ["chatgpt"],
          }),
        },
      });
      await updateProject(project.id, {
        description: project.description,
        prompts: project.prompts,
        region: us,
      });
      assert.equal((await getRun(legacy.id))?.region, null);
      assert.deepEqual(await storedRegion((await manual(project)).id), us);
    }),
);
