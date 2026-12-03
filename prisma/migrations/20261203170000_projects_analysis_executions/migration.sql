CREATE TABLE "VisibilityProject" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "brandName" VARCHAR(400) NOT NULL,
  "brandUrl" VARCHAR(400) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "archivedAt" TIMESTAMP(3)
);
ALTER TABLE "VisibilityRun" ADD COLUMN "projectId" TEXT,
  ADD COLUMN "analysisStatus" TEXT,
  ADD COLUMN "currentAnalysisExecutionId" TEXT;

-- Preserve every existing run. Exact saved brand/website pairs become projects.
INSERT INTO "VisibilityProject" ("id", "brandName", "brandUrl", "createdAt")
SELECT md5(jsonb_build_array("brandName", "brandUrl")::text)::uuid::text,
  "brandName", "brandUrl", min("createdAt")
FROM "VisibilityRun" GROUP BY "brandName", "brandUrl";
UPDATE "VisibilityRun" SET "projectId" = md5(jsonb_build_array("brandName", "brandUrl")::text)::uuid::text;
ALTER TABLE "VisibilityRun" ALTER COLUMN "projectId" SET NOT NULL;
ALTER TABLE "VisibilityRun" ADD CONSTRAINT "VisibilityRun_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "VisibilityProject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "VisibilityProject_archivedAt_createdAt_idx" ON "VisibilityProject"("archivedAt", "createdAt" DESC);
CREATE INDEX "VisibilityRun_projectId_createdAt_idx" ON "VisibilityRun"("projectId", "createdAt" DESC);

CREATE TABLE "AnalysisExecution" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "runId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'queued',
  "includeInternalLinks" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "startedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "durationMs" INTEGER,
  "fetchDurationMs" INTEGER,
  "analysisDurationMs" INTEGER,
  "model" TEXT,
  "usage" JSONB NOT NULL,
  "request" JSONB NOT NULL,
  "snapshots" JSONB NOT NULL DEFAULT '[]',
  "analysis" JSONB,
  "events" JSONB NOT NULL DEFAULT '[]',
  "error" TEXT,
  "pageCount" INTEGER NOT NULL DEFAULT 0,
  "successfulPageCount" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "AnalysisExecution_runId_fkey" FOREIGN KEY ("runId") REFERENCES "VisibilityRun"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "AnalysisExecution_runId_createdAt_idx" ON "AnalysisExecution"("runId", "createdAt" DESC);
CREATE INDEX "AnalysisExecution_status_createdAt_idx" ON "AnalysisExecution"("status", "createdAt");
-- Database-level protection against duplicate queued/billable analyses per run.
CREATE UNIQUE INDEX "AnalysisExecution_one_active_per_run" ON "AnalysisExecution"("runId") WHERE "status" IN ('queued', 'running');
ALTER TABLE "VisibilityClaim" ADD COLUMN "executionId" TEXT;
ALTER TABLE "VisibilityClaim" ADD CONSTRAINT "VisibilityClaim_executionId_fkey"
  FOREIGN KEY ("executionId") REFERENCES "AnalysisExecution"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "VisibilityClaim_executionId_idx" ON "VisibilityClaim"("executionId");

-- Historical runtimes were not recorded: keep them NULL, never invent timings.
INSERT INTO "AnalysisExecution" ("id", "runId", "status", "includeInternalLinks", "createdAt", "completedAt", "updatedAt", "model", "usage", "request", "snapshots", "analysis", "error", "pageCount", "successfulPageCount")
SELECT md5('legacy-analysis:' || r."id")::uuid::text, r."id",
  CASE WHEN r."analysis" IS NULL THEN 'failed' WHEN r."analysis"->>'error' IS NULL THEN 'completed' ELSE 'partial' END,
  false, r."createdAt", r."updatedAt", r."updatedAt", r."analysis"->>'model',
  COALESCE(r."analysis"->'usage', '{"inputTokens":null,"outputTokens":null,"totalTokens":null,"estimatedCost":null}'::jsonb),
  jsonb_build_object('analysisVersion', 'legacy', 'brandName', r."brandName", 'brandUrl', r."brandUrl"),
  COALESCE((SELECT jsonb_agg(s."data" ORDER BY s."fetchedAt") FROM "WebsiteSnapshot" s WHERE s."runId"=r."id"), '[]'::jsonb),
  r."analysis", r."analysis"->>'error',
  (SELECT count(*)::integer FROM "WebsiteSnapshot" s WHERE s."runId"=r."id"),
  (SELECT count(*)::integer FROM "WebsiteSnapshot" s WHERE s."runId"=r."id" AND s."data"->>'status'='succeeded')
FROM "VisibilityRun" r WHERE r."analysis" IS NOT NULL;
UPDATE "VisibilityRun" r SET "currentAnalysisExecutionId" = e."id" FROM "AnalysisExecution" e WHERE e."runId"=r."id";
UPDATE "VisibilityClaim" c SET "executionId" = r."currentAnalysisExecutionId" FROM "VisibilityRun" r WHERE c."runId"=r."id";
