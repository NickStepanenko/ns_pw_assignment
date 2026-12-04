import { Collapse, Descriptions, Flex, Typography } from "antd";
import { summarizeAnalysisStages } from "../execution-metrics";
import type { AnalysisExecution, AnalysisStep } from "../types";
import { HelpPopover } from "./help-popover";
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
      "Extracts factual claims and exact quotations from each saved answer. Local checks validate quotations and filter opinions, unclear claims and duplicates. Website content is not used yet.",
    costDriver:
      "One request per successful answer, with up to two in parallel. More or longer answers use more tokens.",
  },
  "evidence-review": {
    title: "3. Factuality and evidence review",
    label: "Evidence review costs",
    description:
      "Checks claims against captured website excerpts and returns evidence and verdicts. Local checks validate references and calculate outcomes.",
    costDriver:
      "Up to 10 candidates per request, with up to two in parallel. Website excerpts repeat in each batch, so more claims or website content increase token usage. Recorded batch sizes appear in the request list.",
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
    <Collapse
      size="small"
      items={[
        {
          key: "cost-breakdown",
          label: "Cost breakdown",
          children: (
            <Flex vertical gap="middle">
              <Flex align="center" gap="small">
                <Typography.Text strong>
                  Analysis cost breakdown
                </Typography.Text>
                <HelpPopover
                  label="About analysis costs"
                  title="Analysis costs"
                >
                  <Flex vertical gap="small">
                    <Typography.Text>
                      Extraction and review use the analysis model shown above.
                      Provider labels identify the original answers. These costs
                      are separate from generating those answers.
                    </Typography.Text>
                    <Typography.Text>
                      Estimates apply input and output token rates, with cache
                      pricing when recorded. Failed requests may incur charges;
                      retries and interruptions may leave usage unreported.
                      Historical estimates are preserved.
                    </Typography.Text>
                    <Typography.Text>
                      Website fetching and local checks make no AI requests.
                      Hosting and network costs are excluded.
                    </Typography.Text>
                  </Flex>
                </HelpPopover>
              </Flex>
              {active && (
                <Typography.Text type="secondary">
                  Figures include finished requests only. In-flight usage and
                  cost are not available yet.
                </Typography.Text>
              )}
              {stages.map((stage) => {
                const description = stageDescriptions[stage.stage];
                return (
                  <section key={stage.stage} aria-label={description.label}>
                    <Flex vertical gap="small">
                      <Flex align="center" gap="small">
                        <Typography.Text strong>
                          {description.title}
                        </Typography.Text>
                        <HelpPopover
                          label={
                            stage.stage === "claim-extraction"
                              ? "About claim extraction"
                              : "About evidence review"
                          }
                          title={description.title}
                        >
                          <Flex vertical gap="small">
                            <Typography.Text>
                              {description.description}
                            </Typography.Text>
                            <Typography.Text>
                              {description.costDriver}
                            </Typography.Text>
                          </Flex>
                        </HelpPopover>
                      </Flex>
                      {stage.requestCount ? (
                        <>
                          <Descriptions
                            size="small"
                            column={{ xs: 1, sm: 2 }}
                            className={styles.numeric}
                            items={[
                              {
                                key: "requests",
                                label: "Requests",
                                children: formatNumber(stage.requestCount),
                              },
                              {
                                key: "results",
                                label: "Results",
                                children: `${stage.succeededCount} succeeded · ${stage.failedCount} failed`,
                              },
                              {
                                key: "duration",
                                label: (
                                  <Flex align="center" gap="small">
                                    Elapsed time
                                    <HelpPopover
                                      label={`About ${description.label.toLowerCase()} elapsed time`}
                                    >
                                      Time from the first request start to the
                                      last recorded finish. Overlapping requests
                                      are not added together.
                                    </HelpPopover>
                                  </Flex>
                                ),
                                children: formatDuration(stage.elapsedMs),
                              },
                              {
                                key: "cost",
                                label: (
                                  <Flex align="center" gap="small">
                                    Estimated cost (USD)
                                    <HelpPopover
                                      label={`About ${description.label.toLowerCase()} estimates`}
                                    >
                                      Includes failed requests when usage was
                                      reported. Missing costs are unavailable,
                                      never zero; a known subtotal is shown
                                      separately.
                                    </HelpPopover>
                                  </Flex>
                                ),
                                children:
                                  stage.estimatedCost === null
                                    ? "Unavailable"
                                    : `$${stage.estimatedCost.toFixed(5)}`,
                              },
                              {
                                key: "input",
                                label: (
                                  <Flex align="center" gap="small">
                                    Input tokens
                                    <HelpPopover
                                      label={`About ${description.label.toLowerCase()} input tokens`}
                                    >
                                      Tokens sent to the analysis model across
                                      recorded requests, including cached input
                                      when reported.
                                    </HelpPopover>
                                  </Flex>
                                ),
                                children: formatNumber(stage.inputTokens),
                              },
                              {
                                key: "output",
                                label: (
                                  <Flex align="center" gap="small">
                                    Output tokens
                                    <HelpPopover
                                      label={`About ${description.label.toLowerCase()} output tokens`}
                                    >
                                      Tokens generated by the analysis model.
                                      Reasoning tokens are already included when
                                      reported.
                                    </HelpPopover>
                                  </Flex>
                                ),
                                children: formatNumber(stage.outputTokens),
                              },
                              {
                                key: "total",
                                label: (
                                  <Flex align="center" gap="small">
                                    Total tokens
                                    <HelpPopover
                                      label={`About ${description.label.toLowerCase()} total tokens`}
                                    >
                                      Provider-reported token totals across
                                      recorded requests. Unavailable if any
                                      request has no reported total.
                                    </HelpPopover>
                                  </Flex>
                                ),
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
                                Cost unavailable for {stage.missingCostCount}{" "}
                                recorded{" "}
                                {stage.missingCostCount === 1
                                  ? "request"
                                  : "requests"}
                                .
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
            </Flex>
          ),
        },
      ]}
    />
  );
}
