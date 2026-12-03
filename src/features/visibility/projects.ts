import { getPrisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { RequestError } from "./http";
import { regionSchema } from "./validation";
import type { Project, RunInput } from "./types";

const counts = {
  _count: { select: { runs: true } },
  schedule: { select: { timeZone: true } },
} as const;
function project(row: {
  id: string;
  brandName: string;
  brandUrl: string;
  description: string;
  prompts: string[];
  region: Prisma.JsonValue;
  schedule: { timeZone: string } | null;
  createdAt: Date;
  archivedAt: Date | null;
  _count: { runs: number };
}): Project {
  return {
    id: row.id,
    brandName: row.brandName,
    brandUrl: row.brandUrl,
    description: row.description,
    prompts: row.prompts,
    region: row.region === null ? null : regionSchema.parse(row.region),
    scheduleTimeZone: row.schedule?.timeZone ?? null,
    createdAt: row.createdAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
    runCount: row._count.runs,
  };
}
function regionData(region: Project["region"]) {
  if (region === undefined) return undefined;
  return region === null ? Prisma.DbNull : regionSchema.parse(region);
}
export async function listProjects() {
  return (
    await getPrisma().visibilityProject.findMany({
      orderBy: { createdAt: "desc" },
      include: counts,
    })
  ).map(project);
}
export async function createProject(
  input: Pick<RunInput, "brandName" | "brandUrl"> &
    Partial<Pick<Project, "description" | "prompts" | "region">>,
) {
  return project(
    await getPrisma().visibilityProject.create({
      data: { ...input, region: regionData(input.region) },
      include: counts,
    }),
  );
}
export async function updateProject(
  id: string,
  input: Pick<Project, "description" | "prompts" | "region">,
) {
  return getPrisma().$transaction(async (db) => {
    await db.$queryRaw`SELECT "id" FROM "VisibilityProject" WHERE "id" = ${id} FOR UPDATE`;
    const row = await db.visibilityProject.findUnique({ where: { id } });
    if (!row) throw new RequestError("Project not found.", 404);
    if (row.archivedAt)
      throw new RequestError("Restore this project before editing it.", 409);
    const updated = await db.visibilityProject.update({
      where: { id },
      data: { ...input, region: regionData(input.region) },
      include: counts,
    });
    if (!input.prompts.length)
      await db.runSchedule.updateMany({
        where: { projectId: id, enabled: true },
        data: {
          enabled: false,
          nextRunAt: null,
          lastSkipReason:
            "Schedule paused because the project has no default prompts.",
        },
      });
    return project(updated);
  });
}
export async function archiveProject(id: string, archived: boolean) {
  const db = getPrisma();
  return db.$transaction(async (tx) => {
    const changed = await tx.visibilityProject.updateMany({
      where: { id },
      data: { archivedAt: archived ? new Date() : null },
    });
    if (!changed.count) throw new RequestError("Project not found.", 404);
    if (archived)
      await tx.runSchedule.updateMany({
        where: { projectId: id },
        data: { enabled: false, nextRunAt: null },
      });
    return project(
      await tx.visibilityProject.findUniqueOrThrow({
        where: { id },
        include: counts,
      }),
    );
  });
}
