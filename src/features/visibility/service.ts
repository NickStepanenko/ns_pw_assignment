import { createHash } from "node:crypto";
import { getPrisma } from "@/lib/prisma";
import { collectSnapshots } from "./snapshots";
import { scopeResponse } from "./evidence-scope";
import { analyseRun } from "./analysis";
import { executeProviderPrompts } from "./providers";
import { saveAnalysis, saveResponse, toJson } from "./repository";
import { runInputSchema } from "./validation";
import type { ProviderId, ProviderResponse } from "./types";

// A claimed run is never replayed automatically: replaying paid requests could double-charge.
export async function processNextRun(): Promise<boolean> {
  const db = getPrisma();
  const staleBefore = new Date(Date.now() - 2 * 60_000);
  await db.visibilityRun.updateMany({
    where: { status: "running", updatedAt: { lt: staleBefore } },
    data: {
      status: "partial",
      error:
        "Worker was interrupted. Saved responses remain available; submit a new run to retry.",
    },
  });
  const run = await db.visibilityRun.findFirst({
    where: { status: "queued" },
    orderBy: { createdAt: "asc" },
  });
  if (!run) return false;
  const claimed = await db.visibilityRun.updateMany({
    where: { id: run.id, status: "queued" },
    data: { status: "running" },
  });
  if (!claimed.count) return true;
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
            await saveResponse(run.id, scopeResponse(response, input.brandUrl));
          },
          {
            onBatchStarted: async (reference) => {
              await db.$executeRaw`UPDATE "VisibilityRun" SET "batchJobs" = "batchJobs" || ${JSON.stringify([reference])}::jsonb WHERE "id" = ${run.id}`;
            },
          },
        );
        for (const response of results)
          await saveResponse(run.id, scopeResponse(response, input.brandUrl));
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
    const snapshots = await collectSnapshots(
      [input.brandUrl, ...successful.flatMap((response) => response.citations)],
      input.brandUrl,
    );
    for (const snapshot of snapshots) {
      const urlHash = createHash("sha256").update(snapshot.url).digest("hex");
      await db.websiteSnapshot.upsert({
        where: { runId_urlHash: { runId: run.id, urlHash } },
        create: {
          runId: run.id,
          url: snapshot.url,
          urlHash,
          data: toJson(snapshot),
        },
        update: { data: toJson(snapshot) },
      });
    }
    const analysis = await analyseRun(input, responses, snapshots);
    await saveAnalysis(run.id, input, analysis);
    await db.visibilityRun.update({
      where: { id: run.id },
      data: {
        status:
          providerOutcomes.some((outcome) => outcome.status === "rejected") ||
          responses.some((response) => response.status === "failed") ||
          analysis.error ||
          snapshots.some((snapshot) => snapshot.status === "failed")
            ? "partial"
            : "completed",
        error: analysis.error,
      },
    });
  } catch {
    const count = await db.providerResult.count({ where: { runId: run.id } });
    await db.visibilityRun.update({
      where: { id: run.id },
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
