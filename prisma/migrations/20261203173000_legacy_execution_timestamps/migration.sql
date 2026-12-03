-- A run's updatedAt can include later repairs. It is not evidence of when the
-- original analysis finished, so migrated history must not present it as such.
UPDATE "AnalysisExecution"
SET "completedAt" = NULL
WHERE "request"->>'analysisVersion' = 'legacy' AND "startedAt" IS NULL;
