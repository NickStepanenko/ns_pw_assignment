ALTER TABLE "VisibilityProject" ADD COLUMN "description" VARCHAR(2000) NOT NULL DEFAULT '',
  ADD COLUMN "prompts" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
-- Keep historic run snapshots untouched; initialize defaults from each latest run.
UPDATE "VisibilityProject" p SET "prompts" = ARRAY(
  SELECT jsonb_array_elements_text(r."input"->'prompts')
  FROM (SELECT "input" FROM "VisibilityRun" WHERE "projectId"=p."id" ORDER BY "createdAt" DESC, "id" DESC LIMIT 1) r
);
CREATE TABLE "RunSchedule" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "projectId" TEXT NOT NULL UNIQUE,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "frequency" TEXT NOT NULL,
  "time" VARCHAR(5) NOT NULL,
  "timeZone" VARCHAR(100) NOT NULL DEFAULT 'Europe/Amsterdam',
  "weekday" INTEGER,
  "monthDay" INTEGER,
  "providers" TEXT[] NOT NULL,
  "nextRunAt" TIMESTAMP(3),
  "lastRunAt" TIMESTAMP(3),
  "lastRunId" TEXT,
  "lastSkippedAt" TIMESTAMP(3),
  "lastSkipReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RunSchedule_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "VisibilityProject"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "RunSchedule_enabled_nextRunAt_idx" ON "RunSchedule"("enabled", "nextRunAt");
ALTER TABLE "VisibilityRun" ADD COLUMN "scheduleId" TEXT, ADD COLUMN "scheduledFor" TIMESTAMP(3);
ALTER TABLE "VisibilityRun" ADD CONSTRAINT "VisibilityRun_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "RunSchedule"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX "VisibilityRun_scheduleId_scheduledFor_key" ON "VisibilityRun"("scheduleId", "scheduledFor");
