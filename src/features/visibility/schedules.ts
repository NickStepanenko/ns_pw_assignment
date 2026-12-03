import { getPrisma } from "@/lib/prisma";
import type { RunSchedule } from "@/generated/prisma/client";
import { RequestError } from "./http";
import { nextScheduleAt } from "./schedule-time";
import {
  regionSchema,
  runInputSchema,
  scheduleInputSchema,
} from "./validation";
import { regionDefaults } from "./regional-context";
import { toJson } from "./repository";
import type { ProjectSchedule, ProviderId, ScheduleInput } from "./types";

function schedule(row: RunSchedule): ProjectSchedule {
  return {
    id: row.id,
    projectId: row.projectId,
    enabled: row.enabled,
    frequency: row.frequency as ScheduleInput["frequency"],
    time: row.time,
    timeZone: row.timeZone,
    weekday: row.weekday,
    monthDay: row.monthDay,
    providers: row.providers as ProviderId[],
    nextRunAt: row.nextRunAt?.toISOString() ?? null,
    lastRunAt: row.lastRunAt?.toISOString() ?? null,
    lastRunId: row.lastRunId,
    lastSkippedAt: row.lastSkippedAt?.toISOString() ?? null,
    lastSkipReason: row.lastSkipReason,
  };
}

export async function getProjectSchedule(projectId: string) {
  const db = getPrisma();
  if (
    !(await db.visibilityProject.findUnique({
      where: { id: projectId },
      select: { id: true },
    }))
  )
    throw new RequestError("Project not found.", 404);
  const row = await db.runSchedule.findUnique({ where: { projectId } });
  return row ? schedule(row) : null;
}

export async function saveProjectSchedule(
  projectId: string,
  input: ScheduleInput,
  now = new Date(),
) {
  const parsed = scheduleInputSchema.parse(input);
  return getPrisma().$transaction(async (db) => {
    // Every project mutation and scheduler tick takes the same lock first.
    await db.$queryRaw`SELECT "id" FROM "VisibilityProject" WHERE "id" = ${projectId} FOR UPDATE`;
    const project = await db.visibilityProject.findUnique({
      where: { id: projectId },
    });
    if (!project) throw new RequestError("Project not found.", 404);
    if (project.archivedAt)
      throw new RequestError(
        "Restore this project before configuring its schedule.",
        409,
      );
    if (parsed.enabled && !project.prompts.length)
      throw new RequestError(
        "Save at least one project prompt before enabling a schedule.",
        409,
      );
    const data = {
      ...parsed,
      weekday: parsed.frequency === "weekly" ? parsed.weekday : null,
      monthDay: parsed.frequency === "monthly" ? parsed.monthDay : null,
      nextRunAt: parsed.enabled ? nextScheduleAt(parsed, now) : null,
    };
    return schedule(
      await db.runSchedule.upsert({
        where: { projectId },
        create: { projectId, ...data },
        update: data,
      }),
    );
  });
}

export async function processDueSchedules(now = new Date()): Promise<number> {
  const db = getPrisma();
  const due = await db.runSchedule.findMany({
    where: { enabled: true, nextRunAt: { lte: now } },
    orderBy: { nextRunAt: "asc" },
    take: 50,
    select: { id: true, projectId: true },
  });
  let queued = 0;
  for (const candidate of due) {
    const created = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "VisibilityProject" WHERE "id" = ${candidate.projectId} FOR UPDATE`;
      const current = await tx.runSchedule.findUnique({
        where: { id: candidate.id },
        include: { project: true },
      });
      if (!current?.enabled || !current.nextRunAt || current.nextRunAt > now)
        return false;
      const { project } = current;
      if (project.archivedAt || !project.prompts.length) {
        await tx.runSchedule.update({
          where: { id: current.id },
          data: {
            enabled: false,
            nextRunAt: null,
            lastSkippedAt: now,
            lastSkipReason: project.archivedAt
              ? "Project is archived."
              : "Project has no default prompts.",
          },
        });
        return false;
      }
      const parsed = scheduleInputSchema.safeParse({
        enabled: current.enabled,
        frequency: current.frequency,
        time: current.time,
        timeZone: current.timeZone,
        weekday: current.weekday,
        monthDay: current.monthDay,
        providers: current.providers,
      });
      if (!parsed.success) {
        await tx.runSchedule.update({
          where: { id: current.id },
          data: {
            enabled: false,
            nextRunAt: null,
            lastSkippedAt: now,
            lastSkipReason:
              "Schedule paused because its stored configuration is invalid. Edit and save it again.",
          },
        });
        return false;
      }
      const config = parsed.data;
      // Collapse missed slots to one catch-up; never create a backlog of paid runs.
      const nextRunAt = nextScheduleAt(config, now);
      const overlapping = await tx.visibilityRun.count({
        where: {
          projectId: project.id,
          OR: [
            { status: { in: ["queued", "running"] } },
            { analysisStatus: { in: ["queued", "running"] } },
          ],
        },
      });
      if (overlapping) {
        await tx.runSchedule.update({
          where: { id: current.id },
          data: {
            nextRunAt,
            lastSkippedAt: now,
            lastSkipReason:
              "Scheduled occurrence skipped because this project already has an active run or analysis.",
          },
        });
        return false;
      }
      const input = runInputSchema.parse({
        brandName: project.brandName,
        brandUrl: project.brandUrl,
        prompts: project.prompts,
        competitorBrands: project.competitorBrands,
        providers: current.providers,
        region:
          project.region === null
            ? regionDefaults(current.timeZone)
            : regionSchema.parse(project.region),
      });
      const run = await tx.visibilityRun.create({
        data: {
          projectId: project.id,
          scheduleId: current.id,
          scheduledFor: current.nextRunAt,
          brandName: project.brandName,
          brandUrl: project.brandUrl,
          input: toJson(input),
        },
      });
      await tx.runSchedule.update({
        where: { id: current.id },
        data: {
          nextRunAt,
          lastRunAt: now,
          lastRunId: run.id,
          lastSkippedAt: null,
          lastSkipReason: null,
        },
      });
      return true;
    });
    if (created) queued++;
  }
  return queued;
}
