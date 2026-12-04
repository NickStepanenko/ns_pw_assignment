import "dotenv/config";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { getPrisma } from "../../src/lib/prisma";
import {
  archiveProject,
  createProject,
  listProjects,
  updateProject,
} from "../../src/features/visibility/projects";
import { createRun } from "../../src/features/visibility/repository";
import { processNextRun } from "../../src/features/visibility/service";
import {
  getProjectSchedule,
  processDueSchedules,
  saveProjectSchedule,
} from "../../src/features/visibility/schedules";
import type {
  Project,
  RunInput,
  ScheduleInput,
} from "../../src/features/visibility/types";

const db = getPrisma();
after(() => db.$disconnect());
const config: ScheduleInput = {
  enabled: true,
  frequency: "daily",
  time: "09:00",
  timeZone: "Europe/Amsterdam",
  weekday: null,
  monthDay: null,
  providers: ["chatgpt", "gemini"],
};
async function withProject(
  action: (project: Project) => Promise<void>,
  prompts = ["Describe Acme features"],
) {
  const project = await createProject({
    brandName: "Scheduling fixture",
    brandUrl: "https://example.com",
    description: "Test only",
    prompts,
  });
  try {
    await action(project);
  } finally {
    await db.visibilityRun.deleteMany({ where: { projectId: project.id } });
    await db.visibilityProject.delete({ where: { id: project.id } });
  }
}

test("project prompt changes and per-run overrides preserve each other's snapshots", () =>
  withProject(async (project) => {
    const run = await createRun({
      projectId: project.id,
      prompts: ["Only this run"],
      providers: ["chatgpt"],
    });
    assert.deepEqual(
      (await listProjects()).find((value) => value.id === project.id)?.prompts,
      project.prompts,
    );
    const updated = await updateProject(project.id, {
      description: "New description",
      prompts: ["Future default"],
    });
    assert.equal(updated.description, "New description");
    assert.deepEqual(updated.prompts, ["Future default"]);
    const stored = await db.visibilityRun.findUniqueOrThrow({
      where: { id: run.id },
    });
    assert.deepEqual((stored.input as RunInput).prompts, ["Only this run"]);
  }));

test("concurrent scheduler ticks enqueue one durable occurrence using current project prompts", () =>
  withProject(async (project) => {
    const saved = await saveProjectSchedule(
      project.id,
      config,
      new Date("2027-01-01T07:00:00Z"),
    );
    assert.equal(saved.nextRunAt, "2027-01-01T08:00:00.000Z");
    await updateProject(project.id, {
      description: "Updated before dispatch",
      prompts: ["New scheduled question", "Pricing"],
    });
    const now = new Date("2027-01-01T08:00:00Z");
    const counts = await Promise.all([
      processDueSchedules(now),
      processDueSchedules(now),
    ]);
    assert.equal(
      counts.reduce((sum, value) => sum + value, 0),
      1,
    );
    const rows = await db.visibilityRun.findMany({
      where: { projectId: project.id },
    });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].scheduleId, saved.id);
    assert.equal(rows[0].scheduledFor?.toISOString(), saved.nextRunAt);
    assert.deepEqual((rows[0].input as RunInput).prompts, [
      "New scheduled question",
      "Pricing",
    ]);
    assert.deepEqual((rows[0].input as RunInput).providers, config.providers);
    const schedule = await getProjectSchedule(project.id);
    assert.equal(schedule?.lastRunId, rows[0].id);
    assert.equal(schedule?.nextRunAt, "2027-01-02T08:00:00.000Z");
    assert.equal(await processDueSchedules(now), 0);
  }));

test("downtime coalesces missed slots and active runs or analyses skip overlapping occurrences", () =>
  withProject(async (project) => {
    await saveProjectSchedule(
      project.id,
      config,
      new Date("2027-01-01T07:00:00Z"),
    );
    assert.equal(
      await processDueSchedules(new Date("2027-01-10T12:00:00Z")),
      1,
    );
    assert.equal(
      await db.visibilityRun.count({ where: { projectId: project.id } }),
      1,
    );
    assert.equal(
      (await getProjectSchedule(project.id))?.nextRunAt,
      "2027-01-11T08:00:00.000Z",
    );
    assert.equal(
      await processDueSchedules(new Date("2027-01-11T08:00:00Z")),
      0,
    );
    assert.match(
      (await getProjectSchedule(project.id))?.lastSkipReason ?? "",
      /active run or analysis/,
    );
    await db.visibilityRun.updateMany({
      where: { projectId: project.id },
      data: { status: "completed", analysisStatus: "queued" },
    });
    assert.equal(
      await processDueSchedules(new Date("2027-01-12T08:00:00Z")),
      0,
    );
    await db.visibilityRun.updateMany({
      where: { projectId: project.id },
      data: { analysisStatus: null },
    });
    assert.equal(
      await processDueSchedules(new Date("2027-01-13T08:00:00Z")),
      1,
    );
    assert.equal((await getProjectSchedule(project.id))?.lastSkipReason, null);
  }));

test("archival and empty defaults pause schedules and restoration never silently reenables them", () =>
  withProject(async (project) => {
    await assert.rejects(
      () => saveProjectSchedule(project.id, config),
      /at least one project prompt/,
    );
    await updateProject(project.id, {
      description: "Ready",
      prompts: ["A saved question"],
    });
    await saveProjectSchedule(
      project.id,
      config,
      new Date("2027-01-01T07:00:00Z"),
    );
    await archiveProject(project.id, true);
    assert.equal((await getProjectSchedule(project.id))?.enabled, false);
    assert.equal(
      await processDueSchedules(new Date("2027-01-02T12:00:00Z")),
      0,
    );
    await assert.rejects(
      () => saveProjectSchedule(project.id, config),
      /Restore/,
    );
    await archiveProject(project.id, false);
    assert.equal((await getProjectSchedule(project.id))?.nextRunAt, null);
    await saveProjectSchedule(
      project.id,
      config,
      new Date("2027-01-03T07:00:00Z"),
    );
    await updateProject(project.id, {
      description: "No defaults",
      prompts: [],
    });
    assert.equal((await getProjectSchedule(project.id))?.enabled, false);
    assert.equal((await getProjectSchedule(project.id))?.nextRunAt, null);
    assert.equal(
      await processDueSchedules(new Date("2027-01-04T12:00:00Z")),
      0,
    );
  }, []));

test(
  "archival skips queued scheduled runs while retaining manual, active and completed runs",
  { skip: process.env.ISOLATED_INTEGRATION_TESTS !== "1" },
  () =>
    withProject(async (project) => {
      const saved = await saveProjectSchedule(
        project.id,
        config,
        new Date("2027-01-01T07:00:00Z"),
      );
      assert.equal(
        await processDueSchedules(new Date("2027-01-01T08:00:00Z")),
        1,
      );
      const scheduled = await db.visibilityRun.findFirstOrThrow({
        where: { projectId: project.id, scheduleId: saved.id },
      });
      const input = {
        projectId: project.id,
        prompts: ["Describe Acme"],
        providers: ["chatgpt"] as RunInput["providers"],
      };
      const manual = await createRun(input);
      const active = await createRun(input);
      const completed = await createRun(input);
      await db.visibilityRun.update({
        where: { id: active.id },
        data: {
          status: "running",
          scheduleId: saved.id,
          scheduledFor: new Date("2026-12-31T08:00:00Z"),
        },
      });
      await db.visibilityRun.update({
        where: { id: completed.id },
        data: {
          status: "completed",
          scheduleId: saved.id,
          scheduledFor: new Date("2026-12-30T08:00:00Z"),
        },
      });
      await archiveProject(project.id, true);
      const rows = await db.visibilityRun.findMany({
        where: { projectId: project.id },
      });
      assert.equal(rows.length, 4);
      const skipped = rows.find((row) => row.id === scheduled.id)!;
      assert.equal(skipped.status, "failed");
      assert.match(skipped.error ?? "", /skipped.*archived/i);
      assert.equal(skipped.scheduleId, saved.id);
      assert.equal(rows.find((row) => row.id === manual.id)?.status, "queued");
      assert.equal(rows.find((row) => row.id === active.id)?.status, "running");
      assert.equal(
        rows.find((row) => row.id === completed.id)?.status,
        "completed",
      );
      await archiveProject(project.id, false);
      assert.equal((await getProjectSchedule(project.id))?.enabled, false);
      assert.equal((await getProjectSchedule(project.id))?.nextRunAt, null);
      assert.equal(
        (
          await db.visibilityRun.findUniqueOrThrow({
            where: { id: scheduled.id },
          })
        ).status,
        "failed",
      );
      assert.equal(
        await processDueSchedules(new Date("2027-01-02T08:00:00Z")),
        0,
      );
    }),
);

test(
  "the worker skips legacy queued scheduled runs in archived projects without provider calls",
  { skip: process.env.ISOLATED_INTEGRATION_TESTS !== "1" },
  async (context) => {
    const fetch = context.mock.method(globalThis, "fetch", async () => {
      throw new Error("Provider networking is forbidden in this test.");
    });
    const originalKey = process.env.OPENAI_API_KEY;
    const originalBatchMode = process.env.BATCH_MODE;
    process.env.OPENAI_API_KEY = "test-archived-schedule";
    process.env.BATCH_MODE = "off";
    try {
      // Both markers identify scheduled history, including records whose
      // schedule relation was removed but scheduledFor remains available.
      for (const marker of ["scheduledFor", "scheduleId"]) {
        await withProject(async (project) => {
          const schedule = await saveProjectSchedule(project.id, {
            ...config,
            enabled: false,
          });
          const queued = await createRun({
            projectId: project.id,
            prompts: ["Describe Acme"],
            providers: ["chatgpt"],
          });
          await db.visibilityRun.update({
            where: { id: queued.id },
            data:
              marker === "scheduledFor"
                ? { scheduledFor: new Date("2027-01-01T08:00:00Z") }
                : { scheduleId: schedule.id },
          });
          // Simulate a project archived before queued-run cancellation existed.
          await db.visibilityProject.update({
            where: { id: project.id },
            data: { archivedAt: new Date() },
          });
          assert.equal(await processNextRun(), true);
          const skipped = await db.visibilityRun.findUniqueOrThrow({
            where: { id: queued.id },
          });
          assert.equal(skipped.status, "failed", marker);
          assert.match(skipped.error ?? "", /skipped.*archived/i);
          assert.equal(
            await db.providerResult.count({ where: { runId: queued.id } }),
            0,
          );
          assert.equal(
            await db.analysisExecution.count({ where: { runId: queued.id } }),
            0,
          );
        });
      }
      assert.equal(fetch.mock.callCount(), 0);
    } finally {
      if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = originalKey;
      if (originalBatchMode === undefined) delete process.env.BATCH_MODE;
      else process.env.BATCH_MODE = originalBatchMode;
    }
  },
);

test("malformed stored schedules are paused without blocking valid due schedules", () =>
  withProject(async (broken) => {
    await saveProjectSchedule(
      broken.id,
      config,
      new Date("2027-01-01T07:00:00Z"),
    );
    await db.runSchedule.update({
      where: { projectId: broken.id },
      data: { timeZone: "Invalid/Zone" },
    });
    await withProject(async (valid) => {
      await saveProjectSchedule(
        valid.id,
        config,
        new Date("2027-01-01T07:00:00Z"),
      );
      assert.equal(
        await processDueSchedules(new Date("2027-01-01T08:00:00Z")),
        1,
      );
      assert.equal((await getProjectSchedule(broken.id))?.enabled, false);
      assert.match(
        (await getProjectSchedule(broken.id))?.lastSkipReason ?? "",
        /invalid/,
      );
      assert.equal(
        await db.visibilityRun.count({ where: { projectId: valid.id } }),
        1,
      );
    });
  }));
