BEGIN;

LOCK TABLE "WebsiteSnapshot" IN ACCESS EXCLUSIVE MODE;

-- Older installations may still have rows that predate analysis history.
-- Refuse to discard any page that is not already preserved by an execution.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "WebsiteSnapshot" AS snapshot
    WHERE NOT EXISTS (
      SELECT 1
      FROM "AnalysisExecution" AS execution
      WHERE execution."runId" = snapshot."runId"
        AND execution."snapshots" @> jsonb_build_array(snapshot."data")
    )
  ) THEN
    RAISE EXCEPTION 'Cannot remove WebsiteSnapshot: preserve all legacy pages in AnalysisExecution.snapshots first.';
  END IF;
END $$;

DROP TABLE "WebsiteSnapshot";

COMMIT;
