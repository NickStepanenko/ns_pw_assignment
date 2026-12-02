import { createHash } from "node:crypto";
import { getPrisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type {
  Analysis,
  Claim,
  PageSnapshot,
  ProviderResponse,
  RunDetail,
  RunInput,
  RunSummary,
} from "./types";

type RunRow = Awaited<
  ReturnType<ReturnType<typeof getPrisma>["visibilityRun"]["findFirstOrThrow"]>
>;
export const toJson = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
function summary(row: RunRow): RunSummary {
  const input = row.input as RunInput;
  return {
    id: row.id,
    brandName: row.brandName,
    brandUrl: row.brandUrl,
    createdAt: row.createdAt.toISOString(),
    status: row.status as RunSummary["status"],
    prompts: input.prompts,
    providers: input.providers,
  };
}
export async function listRuns() {
  return (
    await getPrisma().visibilityRun.findMany({
      orderBy: { createdAt: "desc" },
      take: 100,
    })
  ).map(summary);
}
export async function createRun(input: RunInput) {
  return getPrisma().visibilityRun.create({
    data: {
      brandName: input.brandName,
      brandUrl: input.brandUrl,
      input: toJson(input),
    },
  });
}
export async function getRun(id: string): Promise<RunDetail | null> {
  const row = await getPrisma().visibilityRun.findUnique({
    where: { id },
    include: { responses: true, snapshots: true, claims: true },
  });
  if (!row) return null;
  const analysis = row.analysis as Analysis | null;
  return {
    ...summary(row),
    batchJobs: row.batchJobs as RunDetail["batchJobs"],
    providerDurationsMs:
      row.providerDurations as RunDetail["providerDurationsMs"],
    responses: row.responses.map((value) => value.data as ProviderResponse),
    snapshots: row.snapshots.map((value) => value.data as PageSnapshot),
    analysis: analysis
      ? {
          ...analysis,
          claims: row.claims.map((value) => ({
            ...(value.data as Claim),
            id: value.id,
            override: value.override as Claim["override"],
          })),
        }
      : null,
    error: row.error,
  };
}
export async function saveResponse(runId: string, response: ProviderResponse) {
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
) {
  await getPrisma().$transaction(async (db) => {
    for (const claim of analysis.claims) {
      const created = await db.visibilityClaim.create({
        data: { runId, text: claim.text, data: toJson(claim) },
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
      data: { analysis: toJson(analysis) },
    });
  });
}
