import { Descriptions, Flex, Typography } from "antd";
import { summarizeAnalysisStages } from "../execution-metrics";
import type { AnalysisExecution, AnalysisStep } from "../types";
import { formatDuration, formatNumber } from "./presentation";
import styles from "@/app/page.module.css";

const stageDescriptions: Record<
  AnalysisStep["stage"],
  { title: string; label: string; description: string; costDriver: string }
> = {
  "claim-extraction": {
    title: "2. Claim extraction",
    label: "Claim extraction costs",
    description:
      "The analysis model receives one saved provider answer, its prompt, brand details and source references. It returns candidate claims with exact quotations and a factuality assessment. Website page content is not included. Local checks then validate quotations and filter opinions, unclear claims and duplicates.",
    costDriver:
      "One AI request per successful provider answer, with up to two running at once. More or longer answers increase token usage. Both extraction and evidence review use the analysis model shown above; the provider label identifies the original answer, not the model charging for extraction.",
  },
  "evidence-review": {
    title: "3. Factuality and evidence review",
    label: "Evidence review costs",
    description:
      "The analysis model receives batches of candidate claims, their provider quotations and surrounding context, plus captured brand website excerpts. It checks factual eligibility again and returns supporting or contradicting evidence and verdicts. Local checks then validate the references and calculate the final outcomes.",
    costDriver:
      "New analyses use up to 10 candidates per request, with up to two requests running at once. Each batch receives the website excerpts again: more candidates increase the number of requests, and more website content can increase input tokens for every batch. Saved batch sizes are shown in the request list below.",
  },
};

export function AnalysisCostBreakdown({
  execution,
}: {
  execution: AnalysisExecution;
}) {
  const stages = summarizeAnalysisStages(execution.events);
  const active = ["queued", "running"].includes(execution.status);
  return (
    <Flex vertical gap="middle">
      <Typography.Text strong>Analysis cost breakdown</Typography.Text>
      <Typography.Text type="secondary">
        These USD estimates cover extraction and review, separately from the
        original provider answers. Token cost is input tokens at their input
        rate plus output tokens at their output rate, with cache pricing when
        recorded. Reasoning tokens are already included in output tokens.
        Website fetching and local checks make no AI requests; hosting and
        network costs are excluded.
      </Typography.Text>
      {active && (
        <Typography.Text type="secondary">
          Figures include finished requests only. In-flight usage and cost are
          not available yet.
        </Typography.Text>
      )}
      {stages.map((stage) => {
        const description = stageDescriptions[stage.stage];
        return (
          <section key={stage.stage} aria-label={description.label}>
            <Flex vertical gap="small">
              <Typography.Text strong>{description.title}</Typography.Text>
              <Typography.Text>{description.description}</Typography.Text>
              <Typography.Text type="secondary">
                {description.costDriver}
              </Typography.Text>
              {stage.requestCount ? (
                <>
                  <Descriptions
                    size="small"
                    column={{ xs: 1, sm: 2 }}
                    className={styles.numeric}
                    items={[
                      {
                        key: "requests",
                        label: "Recorded requests",
                        children: formatNumber(stage.requestCount),
                      },
                      {
                        key: "results",
                        label: "Request results",
                        children: `${stage.succeededCount} succeeded · ${stage.failedCount} failed`,
                      },
                      {
                        key: "duration",
                        label: "Recorded elapsed time",
                        children: formatDuration(stage.elapsedMs),
                      },
                      {
                        key: "cost",
                        label: "Recorded estimated cost (USD)",
                        children:
                          stage.estimatedCost === null
                            ? "Unavailable"
                            : `$${stage.estimatedCost.toFixed(5)}`,
                      },
                      {
                        key: "input",
                        label: "Input tokens",
                        children: formatNumber(stage.inputTokens),
                      },
                      {
                        key: "output",
                        label: "Output tokens",
                        children: formatNumber(stage.outputTokens),
                      },
                      {
                        key: "total",
                        label: "Total tokens",
                        children: formatNumber(stage.totalTokens),
                      },
                    ]}
                  />
                  {stage.missingCostCount > 0 && (
                    <Flex vertical gap="small">
                      {stage.knownCostSubtotal !== null && (
                        <Typography.Text>
                          {`Known subtotal: $${stage.knownCostSubtotal.toFixed(5)}`}
                        </Typography.Text>
                      )}
                      <Typography.Text type="secondary">
                        Cost unavailable for {stage.missingCostCount} recorded{" "}
                        {stage.missingCostCount === 1 ? "request" : "requests"}.
                      </Typography.Text>
                    </Flex>
                  )}
                </>
              ) : (
                <Typography.Text type="secondary">
                  No recorded requests. Usage and cost are unavailable.
                </Typography.Text>
              )}
            </Flex>
          </section>
        );
      })}
      <Typography.Text type="secondary">
        Failed requests can still incur charges and are included when usage was
        reported. Missing costs are not treated as zero. Recorded elapsed time
        spans the first request start to the last recorded finish in each stage;
        overlapping request times are not added together. Counts represent
        recorded operations; provider retries and interrupted requests may have
        unreported usage. Historical estimates are preserved.
      </Typography.Text>
    </Flex>
  );
}
