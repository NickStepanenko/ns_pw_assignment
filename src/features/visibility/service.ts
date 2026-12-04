import { getPrisma } from "@/lib/prisma";
import { scopeResponse } from "./evidence-scope";
import {
  executeAnalysis,
  processNextAnalysis,
  queueAnalysis,
  recoverInterruptedAnalyses,
} from "./analysis-execution";
import { executeProviderPrompts } from "./providers";
import { saveResponse } from "./repository";
import { runInputSchema } from "./validation";
import type { ProviderId, ProviderResponse } from "./types";

// A claimed run is never replayed automatically: replaying paid requests could double-charge.
export async function processNextRun(): Promise<boolean> {
  const db = getPrisma();
  await recoverInterruptedAnalyses();
  const staleBefore = new Date(Date.now() - 2 * 60_000);
  await db.visibilityRun.updateMany({
    where: {
      status: "running",
      analysisStatus: null,
      updatedAt: { lt: staleBefore },
    },
    data: {
      status: "partial",
      error:
        "Worker was interrupted. Saved responses remain available; submit a new run to retry.",
    },
  });
  const candidate = await db.visibilityRun.findFirst({
    where: { status: "queued" },
    orderBy: { createdAt: "asc" },
    select: { id: true, projectId: true },
  });
  if (!candidate) return processNextAnalysis();
  const run = await db.$transaction(async (tx) => {
    // Serialize the claim with archival and scheduling, then re-read the run:
    // a candidate selected before archival must not start paid requests later.
    await tx.$queryRaw`SELECT "id" FROM "VisibilityProject" WHERE "id" = ${candidate.projectId} FOR UPDATE`;
    const current = await tx.visibilityRun.findUnique({
      where: { id: candidate.id },
      include: { project: { select: { archivedAt: true } } },
    });
    if (!current || current.status !== "queued") return null;
    if (
      current.project.archivedAt &&
      (current.scheduledFor || current.scheduleId)
    ) {
      await tx.visibilityRun.update({
        where: { id: current.id },
        data: {
          status: "failed",
          error:
            "Scheduled run skipped because the project was archived before execution started.",
        },
      });
      return null;
    }
    const claimed = await tx.visibilityRun.updateMany({
      where: { id: current.id, status: "queued" },
      data: { status: "running" },
    });
    return claimed.count ? current : null;
  });
  if (!run) return true;
  const heartbeat = setInterval(() => {
    void db.visibilityRun
      .updateMany({
        where: { id: run.id, status: "running" },
        data: { updatedAt: new Date() },
      })
      .catch(() => undefined);
  }, 15_000);
  try {
    const input = runInputSchema.parse(run.input);
    const durations: Partial<Record<ProviderId, number>> = {};
    // Providers run concurrently; each adapter isolates the prompt context.
    const providerOutcomes = await Promise.allSettled(
      input.providers.map(async (provider) => {
        const started = Date.now();
        const results = await executeProviderPrompts(
          provider,
          input.prompts,
          async (response) => {
            await saveResponse(
              run.id,
              scopeResponse(response, input.brandUrl),
              input,
            );
          },
          {
            region: input.region,
            onBatchStarted: async (reference) => {
              await db.$executeRaw`UPDATE "VisibilityRun" SET "batchJobs" = "batchJobs" || ${JSON.stringify([reference])}::jsonb WHERE "id" = ${run.id}`;
            },
          },
        );
        for (const response of results)
          await saveResponse(
            run.id,
            scopeResponse(response, input.brandUrl),
            input,
          );
        durations[provider] = Date.now() - started;
        // PostgreSQL merges individual keys atomically when providers finish together.
        await db.$executeRaw`UPDATE "VisibilityRun" SET "providerDurations" = "providerDurations" || ${JSON.stringify({ [provider]: durations[provider] })}::jsonb WHERE "id" = ${run.id}`;
      }),
    );
    const responses = (
      await db.providerResult.findMany({ where: { runId: run.id } })
    ).map((row) => scopeResponse(row.data as ProviderResponse, input.brandUrl));
    const successful = responses.filter(
      (response) => response.status === "succeeded",
    );
    if (!successful.length) {
      await db.visibilityRun.update({
        where: { id: run.id },
        data: {
          status: "failed",
          error:
            "All provider requests failed. Review their errors and provider configuration.",
        },
      });
      return true;
    }
    const queued = await queueAnalysis(run.id, true, true);
    const execution = await executeAnalysis(queued.id);
    if (
      providerOutcomes.some((outcome) => outcome.status === "rejected") &&
      execution
    ) {
      await db.visibilityRun.updateMany({
        where: {
          id: run.id,
          currentAnalysisExecutionId: execution.id,
          analysisStatus: null,
        },
        data: { status: "partial" },
      });
    }
  } catch {
    const count = await db.providerResult.count({ where: { runId: run.id } });
    await db.visibilityRun.updateMany({
      where: { id: run.id, status: "running", analysisStatus: null },
      data: {
        status: count ? "partial" : "failed",
        error:
          "Run processing failed. Saved provider responses are preserved. Check server configuration and worker logs.",
      },
    });
  } finally {
    clearInterval(heartbeat);
  }
  return true;
}
