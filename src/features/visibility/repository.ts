import { createHash } from "node:crypto";
import { getPrisma } from "@/lib/prisma";
import {
  scopeResponse,
  scopeSnapshot,
  scopeStoredAnalysis,
} from "./evidence-scope";
import { isBrandUrl, normalizePageUrl } from "./website-urls";
import { estimateStoredUsage } from "./pricing";
import {
  detectBrandMentions,
  detectCompetitorMentions,
} from "./brand-mentions";
import { getProviderAssessments } from "./scoring";
import { isRegionalOnlyPartial } from "./analysis-status";
import {
  getClaimRegionalPricing,
  refreshRegionalPricingNotice,
} from "./regional-pricing";
import { RequestError } from "./http";
import { regionDefaults } from "./regional-context";
import { competitorBrandsSchema, regionSchema } from "./validation";
import type { Prisma } from "@/generated/prisma/client";
import type {
  Analysis,
  AnalysisExecution,
  AnalysisStep,
  NewRunInput,
  Claim,
  PageSnapshot,
  ProviderResponse,
  RunDetail,
  RunInput,
  RunSummary,
  Usage,
} from "./types";

type RunRow = Awaited<
  ReturnType<ReturnType<typeof getPrisma>["visibilityRun"]["findFirstOrThrow"]>
>;
export const toJson = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
function summary(
  row: RunRow,
  execution?: Pick<
    AnalysisExecution,
    "error" | "pageCount" | "successfulPageCount"
  > & { status: string },
): RunSummary {
  const input = row.input as RunInput;
  const analysis = row.analysis as Analysis | null;
  const region = input.region == null ? null : regionSchema.parse(input.region);
  const completed =
    !row.analysisStatus &&
    execution &&
    ["completed", "partial"].includes(execution.status) &&
    !refreshRegionalPricingNotice(execution.error, null) &&
    isRegionalOnlyPartial({
      status: row.status,
      error: row.error,
      analysis,
      pageCount: execution.pageCount,
      successfulPageCount: execution.successfulPageCount,
      input,
    });
  return {
    id: row.id,
    projectId: row.projectId,
    scheduleId: row.scheduleId,
    scheduledFor: row.scheduledFor?.toISOString() ?? null,
    analysisStatus: row.analysisStatus as RunSummary["analysisStatus"],
    brandName: row.brandName,
    brandUrl: row.brandUrl,
    createdAt: row.createdAt.toISOString(),
    status: completed ? "completed" : (row.status as RunSummary["status"]),
    prompts: input.prompts,
    providers: input.providers,
    competitorBrands: competitorBrandsSchema.parse(
      input.competitorBrands ?? [],
    ),
    region,
  };
}
export async function listRuns(projectId?: string) {
  const db = getPrisma();
  const rows = await db.visibilityRun.findMany({
    where: projectId ? { projectId } : undefined,
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  const executionIds = rows.flatMap((row) =>
    row.currentAnalysisExecutionId ? [row.currentAnalysisExecutionId] : [],
  );
  const executions = executionIds.length
    ? await db.analysisExecution.findMany({
        where: { id: { in: executionIds } },
        select: {
          id: true,
          status: true,
          error: true,
          pageCount: true,
          successfulPageCount: true,
        },
      })
    : [];
  const byId = new Map(
    executions.map((execution) => [
      execution.id,
      {
        ...execution,
        status: execution.status as AnalysisExecution["status"],
      },
    ]),
  );
  return rows.map((row) =>
    summary(row, byId.get(row.currentAnalysisExecutionId ?? "")),
  );
}
export async function createRun(request: NewRunInput) {
  return getPrisma().$transaction(async (db) => {
    // Serialize project archival and run creation so archived projects cannot
    // accidentally accept a new run during a concurrent request.
    await db.$queryRaw`SELECT "id" FROM "VisibilityProject" WHERE "id" = ${request.projectId} FOR UPDATE`;
    const project = await db.visibilityProject.findUnique({
      where: { id: request.projectId },
      include: { schedule: { select: { timeZone: true } } },
    });
    if (!project) throw new RequestError("Project not found.", 404);
    if (project.archivedAt)
      throw new RequestError(
        "Restore this project before creating a run.",
        409,
      );
    const input: RunInput = {
      brandName: project.brandName,
      brandUrl: project.brandUrl,
      prompts: request.prompts,
      providers: request.providers,
      competitorBrands: competitorBrandsSchema.parse(project.competitorBrands),
      region:
        project.region !== null
          ? regionSchema.parse(project.region)
          : project.schedule
            ? regionDefaults(project.schedule.timeZone)
            : null,
    };
    return db.visibilityRun.create({
      data: {
        projectId: project.id,
        brandName: input.brandName,
        brandUrl: input.brandUrl,
        input: toJson(input),
      },
    });
  });
}
export async function getRun(
  id: string,
  executionId?: string,
): Promise<RunDetail | null> {
  const db = getPrisma();
  const row = await db.visibilityRun.findUnique({
    where: { id },
    include: { responses: true, snapshots: true },
  });
  if (!row) return null;
  const competitorBrands = competitorBrandsSchema.parse(
    (row.input as RunInput).competitorBrands ?? [],
  );
  const selectedExecutionId = executionId ?? row.currentAnalysisExecutionId;
  const execution = selectedExecutionId
    ? await db.analysisExecution.findFirst({
        where: { id: selectedExecutionId, runId: id },
      })
    : null;
  if (executionId && !execution)
    throw new RequestError("Analysis execution not found for this run.", 404);
  const executions = await db.analysisExecution.findMany({
    where: { runId: id },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      status: true,
      includeInternalLinks: true,
      createdAt: true,
      startedAt: true,
      completedAt: true,
      durationMs: true,
      fetchDurationMs: true,
      analysisDurationMs: true,
      usage: true,
      model: true,
      error: true,
      pageCount: true,
      successfulPageCount: true,
      events: true,
    },
  });
  const claimRows = await db.visibilityClaim.findMany({
    where: { runId: id, executionId: execution?.id ?? null },
    orderBy: { id: "asc" },
  });
  const analysis = (
    execution ? execution.analysis : row.analysis
  ) as Analysis | null;
  const snapshots = execution
    ? (execution.snapshots as PageSnapshot[])
    : row.snapshots.map((value) => value.data as PageSnapshot);
  const hadExternalSnapshots = snapshots.some(
    (page) => !isBrandUrl(page.url, row.brandUrl),
  );
  const detail: RunDetail = {
    ...summary(
      row,
      executions.find((item) => item.id === row.currentAnalysisExecutionId),
    ),
    selectedExecutionId: execution?.id ?? null,
    analysisExecutions: executions.map((value) => ({
      ...value,
      status: isRegionalOnlyPartial({
        status: value.status,
        error: value.error,
        analysis:
          value.id === execution?.id
            ? analysis
            : value.id === row.currentAnalysisExecutionId
              ? (row.analysis as Analysis | null)
              : undefined,
        pageCount: value.pageCount,
        successfulPageCount: value.successfulPageCount,
        events: value.events as AnalysisStep[],
      })
        ? "completed"
        : (value.status as AnalysisExecution["status"]),
      error: refreshRegionalPricingNotice(value.error, null),
      createdAt: value.createdAt.toISOString(),
      startedAt: value.startedAt?.toISOString() ?? null,
      completedAt: value.completedAt?.toISOString() ?? null,
      usage: value.usage as Usage,
      events: value.events as AnalysisExecution["events"],
    })),
    batchJobs: row.batchJobs as RunDetail["batchJobs"],
    providerDurationsMs:
      row.providerDurations as RunDetail["providerDurationsMs"],
    responses: row.responses.map((value) => {
      const response = scopeResponse(
        value.data as ProviderResponse,
        row.brandUrl,
      );
      return {
        ...response,
        brandMentions: detectBrandMentions(
          response.text,
          row.brandName,
          row.brandUrl,
        ),
        competitorMentions:
          response.status === "succeeded"
            ? detectCompetitorMentions(response.text, competitorBrands)
            : undefined,
        usage: estimateStoredUsage(
          response.usage,
          response.provider.toUpperCase(),
          response.model,
          {
            at: row.createdAt,
            batch: (row.batchJobs as RunDetail["batchJobs"])?.some(
              (job) => job.provider === response.provider,
            ),
          },
        ),
      };
    }),
    snapshots: [
      ...new Map(
        snapshots
          .filter((page) => isBrandUrl(page.url, row.brandUrl))
          .map((page) => [
            normalizePageUrl(page.url),
            scopeSnapshot(page, row.brandUrl),
          ]),
      ).values(),
    ],
    analysis: analysis
      ? scopeStoredAnalysis(
          {
            ...analysis,
            usage: estimateStoredUsage(
              analysis.usage,
              "ANALYSIS",
              analysis.model,
              { at: execution?.createdAt ?? row.createdAt },
            ),
            claims: claimRows.map((value) => ({
              ...(value.data as Claim),
              id: value.id,
              override: value.override as Claim["override"],
            })),
          },
          row.brandUrl,
          hadExternalSnapshots,
        )
      : null,
    error: refreshRegionalPricingNotice(
      execution ? execution.error : row.error,
      null,
    ),
  };
  if (detail.analysis) {
    // Re-evaluate derived regional flags on read without rewriting the saved
    // model result. Historical classifications must not keep obsolete warnings.
    detail.analysis.claims = detail.analysis.claims.map((claim) => ({
      ...claim,
      regionalPricing: getClaimRegionalPricing(claim, detail.region),
      providerAssessments: claim.providerAssessments?.map((assessment) => ({
        ...assessment,
        regionalPricing: getClaimRegionalPricing(
          {
            ...claim,
            evidence: assessment.evidence,
            regionalPricing: assessment.regionalPricing,
          },
          detail.region,
        ),
      })),
    }));
    detail.analysis.error = refreshRegionalPricingNotice(
      detail.analysis.error,
      null,
    );
    detail.analysis.providerAssessments = getProviderAssessments(
      detail.analysis,
      detail.responses,
      detail.providers,
      detail.prompts.length,
    );
  }
  return detail;
}
export async function saveResponse(
  runId: string,
  response: ProviderResponse,
  brand?: Pick<RunInput, "brandName" | "brandUrl" | "competitorBrands">,
) {
  const savedRun =
    !brand || brand.competitorBrands === undefined
      ? await getPrisma().visibilityRun.findUniqueOrThrow({
          where: { id: runId },
          select: { brandName: true, brandUrl: true, input: true },
        })
      : null;
  const context = brand ?? savedRun!;
  const competitorBrands = competitorBrandsSchema.parse(
    brand?.competitorBrands ??
      (savedRun?.input as RunInput | undefined)?.competitorBrands ??
      [],
  );
  response = {
    ...response,
    brandMentions: detectBrandMentions(
      response.text,
      context.brandName,
      context.brandUrl,
    ),
    competitorMentions:
      response.status === "succeeded"
        ? detectCompetitorMentions(response.text, competitorBrands)
        : undefined,
  };
  await getPrisma().providerResult.upsert({
    where: { id: response.id },
    create: {
      id: response.id,
      runId,
      provider: response.provider,
      prompt: response.prompt,
      data: toJson(response),
    },
    update: { data: toJson(response) },
  });
}
export async function saveAnalysis(
  runId: string,
  input: RunInput,
  analysis: Analysis,
  options?: {
    executionId: string;
    snapshots: PageSnapshot[];
    completion: {
      status: "completed" | "partial";
      runStatus: "completed" | "partial";
      completedAt: Date;
      durationMs: number;
      analysisDurationMs: number;
      events: AnalysisStep[];
    };
  },
) {
  return getPrisma().$transaction(async (db) => {
    // Queueing, recovery and publication take this lock in the same order.
    // A recovered worker cannot publish stale results or clear a newer queue.
    await db.$queryRaw`SELECT "id" FROM "VisibilityRun" WHERE "id" = ${runId} FOR UPDATE`;
    if (options) {
      const { completion } = options;
      const finished = await db.analysisExecution.updateMany({
        where: { id: options.executionId, runId, status: "running" },
        data: {
          status: completion.status,
          completedAt: completion.completedAt,
          durationMs: completion.durationMs,
          analysisDurationMs: completion.analysisDurationMs,
          events: toJson(completion.events),
          error: analysis.error,
          analysis: toJson(analysis),
          snapshots: toJson(options.snapshots),
          usage: toJson(analysis.usage),
          model: analysis.model,
        },
      });
      if (!finished.count) return false;
    }
    for (const claim of analysis.claims) {
      const created = await db.visibilityClaim.create({
        data: {
          runId,
          executionId: options?.executionId,
          text: claim.text,
          data: toJson(claim),
        },
      });
      await db.claimMention.createMany({
        data: claim.mentions.map((mention) => ({
          claimId: created.id,
          responseId: mention.responseId,
          brandName: input.brandName,
          brandUrl: input.brandUrl,
          citedUrl: mention.citedUrl ?? "",
          provider: mention.provider,
          prompt: mention.prompt,
          quote: mention.quote,
          fingerprint: createHash("sha256")
            .update(
              [mention.responseId, mention.citedUrl ?? "", mention.quote].join(
                "\n",
              ),
            )
            .digest("hex"),
        })),
        skipDuplicates: true,
      });
    }
    await db.visibilityRun.update({
      where: { id: runId },
      data: {
        analysis: toJson(analysis),
        ...(options
          ? {
              currentAnalysisExecutionId: options.executionId,
              analysisStatus: null,
              status: options.completion.runStatus,
              error: analysis.error,
            }
          : {}),
      },
    });
    return true;
  });
}
