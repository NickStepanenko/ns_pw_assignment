import { getPrisma } from "@/lib/prisma";
import { analyseRun } from "./analysis";
import { collectSnapshots } from "./snapshots";
import { scopeResponse } from "./evidence-scope";
import { saveAnalysis, toJson } from "./repository";
import { RequestError } from "./http";
import { runInputSchema } from "./validation";
import type {
  AnalysisStep,
  PageSnapshot,
  ProviderResponse,
  Usage,
} from "./types";

const unknownUsage: Usage = {
  inputTokens: null,
  outputTokens: null,
  totalTokens: null,
  estimatedCost: null,
};

export async function queueAnalysis(
  runId: string,
  includeInternalLinks: boolean,
  initial = false,
) {
  return getPrisma().$transaction(async (db) => {
    const owner = await db.visibilityRun.findUnique({
      where: { id: runId },
      select: { projectId: true },
    });
    if (!owner) throw new RequestError("Run not found.", 404);
    // Serialize manual reanalysis with scheduled-run overlap checks and archival.
    await db.$queryRaw`SELECT "id" FROM "VisibilityProject" WHERE "id" = ${owner.projectId} FOR UPDATE`;
    await db.$queryRaw`SELECT "id" FROM "VisibilityRun" WHERE "id" = ${runId} FOR UPDATE`;
    const run = await db.visibilityRun.findUnique({
      where: { id: runId },
      include: { project: true, responses: true },
    });
    if (!run) throw new RequestError("Run not found.", 404);
    if (!initial && run.project.archivedAt)
      throw new RequestError(
        "Restore this project before running another analysis.",
        409,
      );
    if (!initial && ["queued", "running"].includes(run.status))
      throw new RequestError(
        "Wait for this run to finish before starting another analysis.",
        409,
      );
    if (
      await db.analysisExecution.count({
        where: { runId, status: { in: ["queued", "running"] } },
      })
    )
      throw new RequestError("An analysis is already queued or running.", 409);
    const responses = run.responses
      .map((row) => row.data as ProviderResponse)
      .filter((response) => response.status === "succeeded");
    if (!responses.length)
      throw new RequestError(
        "This run has no successful responses to analyse.",
        409,
      );
    const execution = await db.analysisExecution.create({
      data: {
        runId,
        includeInternalLinks,
        usage: toJson(unknownUsage),
        request: toJson({
          analysisVersion: "projects-informational-pricing-v14",
          brandName: run.brandName,
          brandUrl: run.brandUrl,
          region: runInputSchema.parse(run.input).region ?? null,
          responseIds: responses.map((response) => response.id),
          includeInternalLinks,
        }),
      },
    });
    await db.visibilityRun.update({
      where: { id: runId },
      data: { analysisStatus: "queued" },
    });
    return execution;
  });
}

function recordedUsage(events: AnalysisStep[]): Usage {
  const sum = (
    field:
      | "inputTokens"
      | "outputTokens"
      | "textOutputTokens"
      | "reasoningTokens"
      | "totalTokens"
      | "estimatedCost",
  ) =>
    events.length &&
    events.every((event) => typeof event.usage[field] === "number")
      ? events.reduce((total, event) => total + event.usage[field]!, 0)
      : null;
  return {
    inputTokens: sum("inputTokens"),
    outputTokens: sum("outputTokens"),
    textOutputTokens: sum("textOutputTokens"),
    reasoningTokens: sum("reasoningTokens"),
    totalTokens: sum("totalTokens"),
    estimatedCost: sum("estimatedCost"),
    costNote:
      "Recorded analysis steps only; usage from an interrupted in-flight request may be unavailable.",
  };
}

async function failExecution(
  id: string,
  runId: string,
  error: string,
  options: {
    staleBefore?: Date;
    events?: AnalysisStep[];
    snapshots?: PageSnapshot[];
    durationMs?: number;
    analysisDurationMs?: number | null;
  } = {},
) {
  return getPrisma().$transaction(async (db) => {
    await db.$queryRaw`SELECT "id" FROM "VisibilityRun" WHERE "id" = ${runId} FOR UPDATE`;
    const where = {
      id,
      runId,
      status: "running",
      ...(options.staleBefore
        ? { updatedAt: { lt: options.staleBefore } }
        : {}),
    };
    const execution = await db.analysisExecution.findFirst({ where });
    if (!execution) return null;
    const events = options.events ?? (execution.events as AnalysisStep[]);
    const changed = await db.analysisExecution.updateMany({
      where,
      data: {
        status: "failed",
        completedAt: new Date(),
        error,
        usage: toJson(recordedUsage(events)),
        ...(options.events ? { events: toJson(events) } : {}),
        ...(options.snapshots
          ? {
              snapshots: toJson(options.snapshots),
              pageCount: options.snapshots.length,
              successfulPageCount: options.snapshots.filter(
                (page) => page.status === "succeeded",
              ).length,
            }
          : {}),
        ...(options.durationMs === undefined
          ? {}
          : { durationMs: options.durationMs }),
        ...(options.analysisDurationMs === undefined
          ? {}
          : { analysisDurationMs: options.analysisDurationMs }),
      },
    });
    if (!changed.count) return null;
    await db.visibilityRun.update({
      where: { id: runId },
      data: { analysisStatus: null, status: "partial", error },
    });
    return db.analysisExecution.findUniqueOrThrow({ where: { id } });
  });
}

export async function recoverInterruptedAnalyses() {
  const staleBefore = new Date(Date.now() - 120_000);
  const stale = await getPrisma().analysisExecution.findMany({
    where: { status: "running", updatedAt: { lt: staleBefore } },
    select: { id: true, runId: true },
  });
  for (const execution of stale)
    await failExecution(
      execution.id,
      execution.runId,
      "Analysis worker was interrupted. Saved diagnostics remain available; this paid analysis was not retried automatically.",
      { staleBefore },
    );
}

export async function executeAnalysis(
  id: string,
  dependencies: {
    collectSnapshots?: typeof collectSnapshots;
    analyseRun?: typeof analyseRun;
  } = {},
) {
  const db = getPrisma();
  const started = Date.now();
  const pending = await db.analysisExecution.findUnique({
    where: { id },
    select: { runId: true },
  });
  if (!pending) return null;
  const execution = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "VisibilityRun" WHERE "id" = ${pending.runId} FOR UPDATE`;
    const claimed = await tx.analysisExecution.updateMany({
      where: { id, status: "queued" },
      data: { status: "running", startedAt: new Date(started) },
    });
    if (!claimed.count) return null;
    await tx.visibilityRun.update({
      where: { id: pending.runId },
      data: { analysisStatus: "running" },
    });
    return tx.analysisExecution.findUniqueOrThrow({
      where: { id },
      include: { run: { include: { responses: true } } },
    });
  });
  if (!execution) return null;
  const events: AnalysisStep[] = [];
  const heartbeat = setInterval(() => {
    void db.analysisExecution
      .updateMany({
        where: { id, status: "running" },
        data: {
          updatedAt: new Date(),
          events: toJson(events),
          usage: toJson(recordedUsage(events)),
        },
      })
      .catch(() => undefined);
  }, 15_000);
  let snapshots: PageSnapshot[] = [];
  let analysisStarted: number | null = null;
  try {
    const input = runInputSchema.parse(execution.run.input);
    const responses = execution.run.responses.map((row) =>
      scopeResponse(row.data as ProviderResponse, input.brandUrl),
    );
    const successful = responses.filter(
      (response) => response.status === "succeeded",
    );
    const fetchStarted = Date.now();
    snapshots = await (dependencies.collectSnapshots ?? collectSnapshots)(
      [input.brandUrl, ...successful.flatMap((response) => response.citations)],
      input.brandUrl,
      {
        includeInternalLinks: execution.includeInternalLinks,
        language: input.region?.language,
        region: input.region,
      },
    );
    analysisStarted = Date.now();
    const fetched = await db.analysisExecution.updateMany({
      where: { id, status: "running" },
      data: {
        snapshots: toJson(snapshots),
        fetchDurationMs: analysisStarted - fetchStarted,
        pageCount: snapshots.length,
        successfulPageCount: snapshots.filter(
          (page) => page.status === "succeeded",
        ).length,
      },
    });
    // Recovery can happen during a slow fetch. Do not start a paid analysis if
    // this worker no longer owns the execution.
    if (!fetched.count)
      return db.analysisExecution.findUnique({ where: { id } });
    const analysis = await (dependencies.analyseRun ?? analyseRun)(
      input,
      responses,
      snapshots,
      undefined,
      (step) => events.push(step),
    );
    const status =
      analysis.error || snapshots.some((page) => page.status === "failed")
        ? "partial"
        : "completed";
    const incompleteResponses = input.providers.some(
      (provider) =>
        responses.filter((response) => response.provider === provider).length <
        input.prompts.length,
    );
    await saveAnalysis(execution.runId, input, analysis, {
      executionId: id,
      snapshots,
      completion: {
        status,
        runStatus:
          status === "partial" ||
          incompleteResponses ||
          responses.some((response) => response.status === "failed")
            ? "partial"
            : "completed",
        completedAt: new Date(),
        durationMs: Date.now() - started,
        analysisDurationMs: Date.now() - analysisStarted,
        events,
      },
    });
    return db.analysisExecution.findUniqueOrThrow({ where: { id } });
  } catch {
    const result = await failExecution(
      id,
      execution.runId,
      "Analysis execution failed. Saved responses, website data and execution diagnostics are preserved. Check worker logs and database configuration.",
      {
        durationMs: Date.now() - started,
        analysisDurationMs:
          analysisStarted === null ? null : Date.now() - analysisStarted,
        events,
        snapshots,
      },
    );
    return result ?? db.analysisExecution.findUnique({ where: { id } });
  } finally {
    clearInterval(heartbeat);
  }
}

export async function processNextAnalysis(): Promise<boolean> {
  const next = await getPrisma().analysisExecution.findFirst({
    where: { status: "queued" },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  if (!next) return false;
  await executeAnalysis(next.id);
  return true;
}
