import {
  Alert,
  Card,
  Checkbox,
  Col,
  Collapse,
  Descriptions,
  Empty,
  Flex,
  Row,
  Space,
  Spin,
  Statistic,
  Table,
  Tabs,
  Tag,
  theme,
  Typography,
  Tooltip,
} from "antd";
import type { TableProps } from "antd";
import {
  getClaimMentionCount,
  getClaimScore,
  getProviderAssessments,
  getProviderScores,
} from "../scoring";
import type {
  Claim,
  PageSnapshot,
  ProviderId,
  ProviderAssessment,
  RunDetail,
  RunRegion,
  Verdict,
} from "../types";
import { PROVIDER_LABELS } from "../types";
import styles from "@/app/page.module.css";
import {
  formatDuration,
  formatNumber,
  ProviderTag,
  SafeLink,
  StatusTag,
  sumKnown,
} from "./presentation";

import { RunNotices } from "./run-notices";
import { getProviderCoverage } from "../response-coverage";
import { ResponseMarkdown } from "./response-markdown";
import { ResponseSources } from "./response-sources";
import { AnalysisExecutions } from "./analysis-executions";
import { HelpPopover } from "./help-popover";
import {
  detectBrandMentions,
  detectCompetitorMentions,
} from "../brand-mentions";
import {
  getClaimRegionalPricing,
  getRegionalPricingSummary,
  isPricingText,
} from "../regional-pricing";

type ProviderMetric = {
  provider: ProviderId;
  duration: number | null;
  tokens: number | null;
  cost: number | null;
  successful: number;
  failed: number;
  expected: number;
  score: number | null;
  confirmed: number | null;
  mentions: number;
  claimStatus: string;
  coverageReason: string;
  costNote: string;
  assessment: ProviderAssessment;
  regionalIncomplete: boolean;
  regionalReason: string;
};
const verdictLabels: Record<Verdict, string> = {
  Supports: "Supports · 100%",
  Contradicts: "Contradicts · 60%",
  Mixed: "Mixed · 30%",
  "Nothing relevant": "Nothing relevant · 0%",
};

// Persisted outputs may contain exact duplicates. Set-like lists display each
// item once, and JSON tuple keys cannot collide through separator characters.
function uniqueEntries<T>(items: readonly T[], keyFor: (item: T) => string) {
  return [...new Map(items.map((item) => [keyFor(item), item])).entries()];
}

function headingEntries(headings: PageSnapshot["headings"]) {
  const occurrences = new Map<string, number>();
  return headings.map((heading) => {
    const identity = JSON.stringify([heading.level, heading.text]);
    const occurrence = occurrences.get(identity) ?? 0;
    occurrences.set(identity, occurrence + 1);
    // Repeated headings are real page content and retain their document order.
    return { ...heading, key: JSON.stringify([identity, occurrence]) };
  });
}

function ClaimDetails({
  claim,
  region,
  saving,
  onOverride,
}: {
  claim: Claim;
  region?: RunRegion | null;
  saving: boolean;
  onOverride: (id: string, override: Claim["override"]) => Promise<void>;
}) {
  const { token } = theme.useToken();
  const regionalPricing = getClaimRegionalPricing(claim, region);
  return (
    <Flex vertical gap={token.margin}>
      <Flex wrap gap={token.marginXS}>
        <Tag
          color={
            claim.outcome === "Confirmed"
              ? "success"
              : claim.outcome === "Conflicting"
                ? "error"
                : "default"
          }
        >
          {claim.outcome}
        </Tag>
        <Tag>{verdictLabels[claim.verdict]}</Tag>
        <Tag>
          {getClaimMentionCount(claim)} claim mention
          {getClaimMentionCount(claim) === 1 ? "" : "s"}
        </Tag>
        {claim.override && (
          <Tag color="processing">Reviewed: {claim.override}</Tag>
        )}
      </Flex>
      {regionalPricing.status === "verified" && (
        <Tag color="success" style={{ alignSelf: "flex-start" }}>
          Regional pricing verified
        </Tag>
      )}
      <Space wrap>
        <Typography.Text strong>Your review</Typography.Text>
        <HelpPopover label="Review help" title="Manual review">
          Accurate sets this claim to 100%; inaccurate sets it to 0%. Provider
          totals update after saving. Clear the checkbox to restore the
          evidence-based score. Evidence verdicts stay unchanged.
        </HelpPopover>
        <Checkbox
          checked={claim.override === "accurate"}
          disabled={saving}
          onChange={(event) =>
            void onOverride(claim.id, event.target.checked ? "accurate" : null)
          }
        >
          Accurate
        </Checkbox>
        <Checkbox
          checked={claim.override === "inaccurate"}
          disabled={saving}
          onChange={(event) =>
            void onOverride(
              claim.id,
              event.target.checked ? "inaccurate" : null,
            )
          }
        >
          Inaccurate
        </Checkbox>
        {saving && <Spin size="small" aria-label="Saving claim review" />}
      </Space>
      {claim.needsUpdateUrls.length > 0 && (
        <Alert
          type="warning"
          showIcon
          title="Needs Update"
          description={
            <Space orientation="vertical">
              <Typography.Text>
                These brand pages contain conflicting evidence and need review.
              </Typography.Text>
              {[...new Set(claim.needsUpdateUrls)].map((url) => (
                <SafeLink key={url} url={url} />
              ))}
            </Space>
          }
        />
      )}
      <Typography.Title level={5} style={{ margin: 0 }}>
        Website evidence
      </Typography.Title>
      {claim.evidence.length === 0 ? (
        <Typography.Text type="secondary">
          No verified, relevant website quote was found. Missing evidence does
          not establish that a claim is false.
        </Typography.Text>
      ) : (
        uniqueEntries(claim.evidence, (evidence) =>
          JSON.stringify([
            evidence.url,
            evidence.verdict,
            evidence.quote,
            evidence.verified,
            evidence.reason,
          ]),
        ).map(([key, evidence]) => (
          <Flex
            vertical
            gap={token.marginXS}
            key={key}
            style={{
              borderInlineStart: `${token.lineWidthBold}px solid ${token.colorBorder}`,
              paddingInlineStart: token.padding,
            }}
          >
            <Flex wrap gap={token.marginXS}>
              <Tag>{verdictLabels[evidence.verdict]}</Tag>
              <Tag color={evidence.verified ? "success" : "warning"}>
                {evidence.verified ? "Verbatim quote verified" : "Unverified"}
              </Tag>
            </Flex>
            {evidence.reason && (
              <Typography.Paragraph style={{ margin: 0 }}>
                {evidence.reason}
              </Typography.Paragraph>
            )}
            <blockquote className={styles.quote}>“{evidence.quote}”</blockquote>
            <SafeLink url={evidence.url} />
          </Flex>
        ))
      )}
      <Collapse
        size="small"
        items={[
          {
            key: "mentions",
            label: `Provider mentions (${getClaimMentionCount(claim)})`,
            children: (
              <Flex vertical gap={token.margin}>
                {uniqueEntries(claim.mentions, (mention) =>
                  JSON.stringify([
                    mention.responseId,
                    mention.quote,
                    mention.citedUrl,
                  ]),
                ).map(([key, mention]) => {
                  const assessment =
                    claim.providerAssessments?.find(
                      (item) => item.provider === mention.provider,
                    ) ?? claim;
                  const sourceRegion = getClaimRegionalPricing(
                    {
                      ...claim,
                      evidence: assessment.evidence,
                      regionalPricing: assessment.regionalPricing,
                    },
                    region,
                  );
                  return (
                    <Flex vertical key={key} gap={token.marginXS}>
                      <Space wrap>
                        <ProviderTag provider={mention.provider} />
                        <Tag>{assessment.outcome}</Tag>
                        <Tag>{assessment.verdict}</Tag>
                        {sourceRegion.status === "incomplete" && (
                          <Tooltip
                            title={`${sourceRegion.reason} Factual scores are unchanged.`}
                          >
                            <Tag color="warning">Local price unverified</Tag>
                          </Tooltip>
                        )}
                        <Typography.Text type="secondary">
                          {mention.prompt}
                        </Typography.Text>
                      </Space>
                      <Typography.Paragraph className={styles.quote}>
                        “{mention.quote}”
                      </Typography.Paragraph>
                      {mention.citedUrl && <SafeLink url={mention.citedUrl} />}
                    </Flex>
                  );
                })}
              </Flex>
            ),
          },
        ]}
      />
    </Flex>
  );
}

export function RunResults({
  run,
  savingClaims,
  onOverride,
  analysing = false,
  onAnalyse,
  onSelectExecution,
  analysisDisabled = false,
}: {
  run: RunDetail;
  savingClaims: Set<string>;
  onOverride: (id: string, override: Claim["override"]) => Promise<void>;
  analysing?: boolean;
  onAnalyse?: (includeInternalLinks: boolean) => Promise<void>;
  onSelectExecution?: (id: string) => void;
  analysisDisabled?: boolean;
}) {
  const { token } = theme.useToken();
  const claims = run.analysis?.claims ?? [];
  const pricingRequested = run.prompts.some(isPricingText);
  const pageSnapshots = uniqueEntries(
    run.snapshots,
    (snapshot) => snapshot.url,
  );
  const scores = getProviderScores(claims, run.responses);
  const assessments = getProviderAssessments(
    run.analysis,
    run.responses,
    run.providers,
    run.prompts.length,
  );
  const responsesWithMentions = run.responses.map((response) => ({
    ...response,
    brandMentions:
      response.brandMentions ??
      detectBrandMentions(
        response.status === "succeeded" ? response.text : "",
        run.brandName,
        run.brandUrl,
      ),
    competitorMentions:
      response.competitorMentions ??
      detectCompetitorMentions(
        response.status === "succeeded" ? response.text : "",
        run.competitorBrands ?? [],
      ),
  }));
  const active = run.status === "running" || run.status === "queued";
  const analysisExecution =
    run.analysisExecutions?.find(
      (execution) => execution.id === run.selectedExecutionId,
    ) ??
    (!run.selectedExecutionId && !run.analysis
      ? run.analysisExecutions?.[0]
      : undefined);
  const analysisUsage = run.analysis?.usage ?? analysisExecution?.usage;
  const analysisCost = analysisUsage?.estimatedCost ?? null;
  const usage = [
    ...run.responses.map((response) => response.usage),
    ...(analysisUsage ? [analysisUsage] : []),
  ];
  const totalTokens = sumKnown(usage.map((usage) => usage.totalTokens));
  const totalCost = sumKnown(usage.map((usage) => usage.estimatedCost));
  const providerMetrics: ProviderMetric[] = run.providers.map((provider) => {
    const responses = run.responses.filter(
      (response) => response.provider === provider,
    );
    const score = scores.find((score) => score.provider === provider);
    const assessment = assessments.find(
      (assessment) => assessment.provider === provider,
    )!;
    const coverage = getProviderCoverage(run.analysis, provider);
    const sourcePricing = getRegionalPricingSummary(
      claims
        .filter((claim) =>
          claim.mentions.some((mention) => mention.provider === provider),
        )
        .map((claim) => {
          const source = claim.providerAssessments?.find(
            (item) => item.provider === provider,
          );
          return {
            ...claim,
            evidence: source ? source.evidence : claim.evidence,
            regionalPricing: source
              ? source.regionalPricing
              : claim.regionalPricing,
          };
        }),
      run.region,
      pricingRequested,
    );
    const regionalIncomplete =
      Boolean(run.analysis) && sourcePricing.status === "incomplete";
    const claimStatus = !run.analysis
      ? "Not analysed"
      : coverage.incomplete
        ? "Coverage incomplete"
        : assessment.status === "incomplete"
          ? "Analysis incomplete"
          : "No claims extracted";
    return {
      provider,
      duration: run.providerDurationsMs?.[provider] ?? null,
      tokens: sumKnown(responses.map((response) => response.usage.totalTokens)),
      cost: sumKnown(responses.map((response) => response.usage.estimatedCost)),
      successful: responses.filter(
        (response) => response.status === "succeeded",
      ).length,
      failed: responses.filter((response) => response.status === "failed")
        .length,
      expected: run.prompts.length,
      score: score?.score ?? null,
      confirmed: score?.confirmedPercentage ?? null,
      mentions: score?.mentions ?? 0,
      claimStatus,
      coverageReason: [coverage.explanation, ...coverage.reasons]
        .filter(Boolean)
        .join(" "),
      assessment,
      regionalIncomplete,
      regionalReason: sourcePricing.reason,
      costNote:
        [
          ...new Set(
            responses
              .map((response) => response.usage.costNote)
              .filter(Boolean),
          ),
        ].join(" ") ||
        "Token estimate; provider search and tool charges may be additional.",
    };
  });
  const columns: TableProps<ProviderMetric>["columns"] = [
    {
      title: "Provider",
      key: "provider",
      render: (_, row) => (
        <Space size={0}>
          <ProviderTag provider={row.provider} />
          {row.regionalIncomplete && (
            <HelpPopover
              warning
              label={`${PROVIDER_LABELS[row.provider]}: Local price unverified`}
              title="Local price unverified"
            >
              {row.regionalReason} Factual scores are unchanged.
            </HelpPopover>
          )}
        </Space>
      ),
    },
    {
      title: "Responses",
      key: "responses",
      render: (_, row) => (
        <Space orientation="vertical" size={0}>
          <Typography.Text>
            {row.successful}/{row.expected} succeeded
          </Typography.Text>
          {row.failed > 0 && (
            <Typography.Text type="danger">{row.failed} failed</Typography.Text>
          )}
        </Space>
      ),
    },
    {
      title: "Execution time",
      key: "duration",
      render: (_, row) => formatDuration(row.duration),
    },
    {
      title: "Tokens",
      key: "tokens",
      render: (_, row) => formatNumber(row.tokens),
    },
    {
      title: "Est. cost (USD)",
      key: "cost",
      render: (_, row) => (
        <Tooltip title={row.costNote}>
          <Typography.Text>
            {row.cost === null ? "Unavailable" : `$${row.cost.toFixed(5)}`}
          </Typography.Text>
        </Tooltip>
      ),
    },
    {
      title: "Outcome / verdict",
      key: "assessment",
      render: (_, row) => (
        <Tooltip
          title={[
            "Confirmed requires all claims to be confirmed. Any conflict gives Conflicting; otherwise missing evidence gives Inconclusive. Mixed means the claim verdicts differ.",
            ...(row.coverageReason ? [row.coverageReason] : []),
            ...Object.entries(row.assessment.outcomeCounts).map(
              ([outcome, count]) => `${outcome}: ${count}`,
            ),
            ...Object.entries(row.assessment.verdictCounts).map(
              ([verdict, count]) => `${verdict}: ${count}`,
            ),
          ].join(" · ")}
        >
          <Space orientation="vertical" size={0}>
            <Typography.Text>
              {row.assessment.outcome ?? row.claimStatus}
            </Typography.Text>
            {row.assessment.verdict && (
              <Typography.Text type="secondary">
                {row.assessment.verdict}
              </Typography.Text>
            )}
          </Space>
        </Tooltip>
      ),
    },
    {
      title: "Final score",
      key: "score",
      render: (_, row) => (
        <Space orientation="vertical" size={0}>
          <Typography.Text>
            {row.score === null ? "0%" : `${row.score.toFixed(1)}%`}
          </Typography.Text>
          {row.score === null ? (
            <Tooltip title={row.coverageReason || row.claimStatus}>
              <Typography.Text type="secondary">
                No evaluated claims
              </Typography.Text>
            </Tooltip>
          ) : row.assessment.status === "incomplete" ? (
            <Tooltip
              title={`Based on evaluated claims only. ${row.coverageReason || row.claimStatus}`}
            >
              <Tag color="warning">Partial</Tag>
            </Tooltip>
          ) : null}
        </Space>
      ),
    },
    {
      title: "Accurate mentions",
      key: "confirmed",
      render: (_, row) =>
        `${row.confirmed === null ? "0" : row.confirmed.toFixed(1)}% of ${row.mentions}`,
    },
  ];

  const findings = (
    <Flex vertical gap={token.marginLG}>
      {!run.analysis ? (
        active ? (
          <Flex align="center" gap={token.margin}>
            <Spin />
            <Typography.Text>
              Collecting responses and brand website evidence. Results update
              automatically while this run is active.
            </Typography.Text>
          </Flex>
        ) : (
          <Empty description="No final analysis is available. Provider responses are preserved in the Responses tab." />
        )
      ) : (
        <>
          {run.analysis.summary && (
            <Typography.Paragraph
              ellipsis={{
                rows: 3,
                expandable: "collapsible",
                symbol: (expanded) => (expanded ? "Show less" : "Read more"),
              }}
            >
              {run.analysis.summary}
            </Typography.Paragraph>
          )}
          <Flex
            justify="space-between"
            align="center"
            wrap
            gap={token.marginSM}
          >
            <Space wrap>
              <Typography.Title level={4} style={{ margin: 0 }}>
                Brand claims
              </Typography.Title>
              <HelpPopover label="How scoring works">
                Scores use Supports 100%, Contradicts 60%, Mixed 30%, and
                Nothing relevant 0%. Manual reviews replace claim scores with
                100% or 0%. Provider totals are weighted by evaluated claim
                mentions. Partial means coverage is incomplete; 0% with no
                evaluated claims means no score yet. Local pricing tags do not
                affect scores.
              </HelpPopover>
            </Space>
            <Tag>{claims.length} distinct claims</Tag>
          </Flex>
          {claims.length === 0 ? (
            <Empty description="No verified claim mentions were extracted. Review the responses and run notices for extraction details." />
          ) : (
            <Collapse
              items={claims.map((claim) => ({
                key: claim.id,
                label: claim.text,
                extra: (
                  <Flex
                    vertical
                    align="flex-end"
                    gap={token.marginXS}
                    style={{ marginInlineStart: token.marginSM }}
                  >
                    <Tag
                      color={claim.override ? "processing" : "default"}
                      style={{ marginInlineEnd: 0 }}
                    >
                      Score: {getClaimScore(claim)}%
                    </Tag>
                    {getClaimRegionalPricing(claim, run.region).status ===
                      "incomplete" && (
                      <Tooltip
                        title={`${getClaimRegionalPricing(claim, run.region).reason} Factual scores are unchanged.`}
                      >
                        <Tag
                          color="warning"
                          style={{
                            marginInlineEnd: 0,
                            width: "fit-content",
                            whiteSpace: "nowrap",
                            textAlign: "end",
                          }}
                        >
                          Local price unverified
                        </Tag>
                      </Tooltip>
                    )}
                  </Flex>
                ),
                children: (
                  <ClaimDetails
                    claim={claim}
                    region={run.region}
                    saving={savingClaims.has(claim.id)}
                    onOverride={onOverride}
                  />
                ),
              }))}
            />
          )}
          <Typography.Title level={4} style={{ margin: 0 }}>
            Prioritised recommendations
          </Typography.Title>
          {run.analysis.recommendations.length === 0 ? (
            <Typography.Text type="secondary">
              No evidence-supported recommendations are available.
            </Typography.Text>
          ) : (
            <Flex vertical gap={token.marginLG}>
              {uniqueEntries(run.analysis.recommendations, (recommendation) =>
                JSON.stringify(recommendation),
              ).map(([key, recommendation]) => (
                <Flex vertical gap={token.marginXS} key={key}>
                  <Space wrap>
                    <Tag
                      color={
                        recommendation.priority === "high"
                          ? "error"
                          : recommendation.priority === "medium"
                            ? "warning"
                            : "default"
                      }
                    >
                      {recommendation.priority} priority
                    </Tag>
                    {recommendation.kind && (
                      <Tag
                        color={
                          recommendation.kind === "website-correction"
                            ? "warning"
                            : "processing"
                        }
                      >
                        {recommendation.kind === "website-correction"
                          ? "Website conflict"
                          : "Verification needed"}
                      </Tag>
                    )}
                    <Typography.Text strong>
                      {recommendation.title}
                    </Typography.Text>
                  </Space>
                  <Typography.Paragraph
                    style={{ margin: 0 }}
                    ellipsis={{
                      rows: 3,
                      expandable: "collapsible",
                      symbol: (expanded) =>
                        expanded ? "Show less" : "Read more",
                    }}
                  >
                    {recommendation.description}
                  </Typography.Paragraph>
                  <Space orientation="vertical" size={0}>
                    {[...new Set(recommendation.evidenceUrls)].map((url) => (
                      <SafeLink key={url} url={url} />
                    ))}
                  </Space>
                </Flex>
              ))}
            </Flex>
          )}
        </>
      )}
    </Flex>
  );

  const responses =
    run.responses.length === 0 ? (
      <Empty
        description={
          active
            ? "Waiting for the first provider response."
            : "No provider responses were recorded."
        }
      />
    ) : (
      <Collapse
        items={responsesWithMentions.map((response) => ({
          key: response.id,
          label: (
            <Flex vertical gap={token.marginXS} className={styles.wrapAnywhere}>
              <Flex align="center" gap={token.marginXS}>
                <ProviderTag provider={response.provider} />
                <Tag
                  color={response.status === "succeeded" ? "success" : "error"}
                >
                  {response.status}
                </Tag>
              </Flex>
              <Typography.Text>{response.prompt}</Typography.Text>
            </Flex>
          ),
          children: (
            <Flex vertical gap={token.margin}>
              <Descriptions
                size="small"
                column={{ xs: 1, sm: 2 }}
                items={[
                  { key: "model", label: "Model", children: response.model },
                  {
                    key: "duration",
                    label: "Request time",
                    children: formatDuration(response.durationMs),
                  },
                  {
                    key: "tokens",
                    label: "Tokens",
                    children: formatNumber(response.usage.totalTokens),
                  },
                  {
                    key: "cost",
                    label: "Estimated cost",
                    children: (
                      <Tooltip
                        title={
                          response.usage.costNote ||
                          "Token estimate; provider search and tool charges may be additional."
                        }
                      >
                        <Typography.Text>
                          {response.usage.estimatedCost === null
                            ? "Unavailable"
                            : `$${response.usage.estimatedCost.toFixed(5)}`}
                        </Typography.Text>
                      </Tooltip>
                    ),
                  },
                  {
                    key: "brandMentions",
                    label: "Brand mentions in answer",
                    children:
                      response.status === "succeeded"
                        ? `${response.brandMentions.total} (${response.brandMentions.nameCount} name, ${response.brandMentions.websiteCount} website)`
                        : "Unavailable",
                  },
                  {
                    key: "competitorMentions",
                    children: (
                      <Flex
                        vertical
                        gap={token.marginXXS}
                        style={{ width: "100%" }}
                      >
                        <Typography.Text type="secondary">
                          Competitor mentions in answer
                        </Typography.Text>
                        {!run.competitorBrands?.length ? (
                          <Typography.Text>
                            No competitors tracked for this run
                          </Typography.Text>
                        ) : response.status !== "succeeded" ? (
                          <Typography.Text>Unavailable</Typography.Text>
                        ) : (
                          <Flex wrap align="center" gap={token.marginXS}>
                            <Typography.Text>
                              {response.competitorMentions.total} total
                            </Typography.Text>
                            {response.competitorMentions.brands.map((brand) => (
                              <Tag
                                key={brand.brandName}
                                className={styles.wrapAnywhere}
                                style={{ whiteSpace: "normal" }}
                              >
                                {brand.brandName}: {brand.total}
                              </Tag>
                            ))}
                          </Flex>
                        )}
                      </Flex>
                    ),
                  },
                  {
                    key: "search",
                    label: "Web search",
                    children: response.searchEnabled
                      ? "Enabled"
                      : "Unavailable / disabled",
                  },
                ]}
              />
              {response.status === "succeeded" &&
                response.brandMentions.total > 0 && (
                  <Collapse
                    size="small"
                    items={[
                      {
                        key: "brand-mentions",
                        label: `Detected brand mentions (${response.brandMentions.total})`,
                        children: (
                          <Flex vertical gap={token.marginSM}>
                            <Typography.Text type="secondary">
                              Exact brand-name and website occurrences in this
                              answer, independent of factual claims. Website
                              URLs use the configured origin; search metadata
                              and the prompt are excluded.
                            </Typography.Text>
                            {response.brandMentions.matches.map((mention) => (
                              <Flex
                                key={`${mention.kind}-${mention.start}-${mention.end}`}
                                vertical
                                gap={token.marginXS}
                              >
                                <Space wrap>
                                  <Tag>
                                    {mention.kind === "name"
                                      ? "Brand name"
                                      : "Brand website"}
                                  </Tag>
                                  <Typography.Text type="secondary">
                                    Characters {mention.start + 1}–{mention.end}
                                  </Typography.Text>
                                </Space>
                                <Typography.Text
                                  className={styles.wrapAnywhere}
                                >
                                  {mention.text}
                                </Typography.Text>
                              </Flex>
                            ))}
                          </Flex>
                        ),
                      },
                    ]}
                  />
                )}
              {response.status === "succeeded" &&
                Boolean(run.competitorBrands?.length) &&
                response.competitorMentions.total > 0 && (
                  <Collapse
                    size="small"
                    items={[
                      {
                        key: "competitor-mentions",
                        label: `Detected competitor mentions (${response.competitorMentions.total})`,
                        children: (
                          <Flex vertical gap={token.marginSM}>
                            <Typography.Text type="secondary">
                              Literal competitor-name occurrences in this
                              answer, matched without regard to case. Prompts,
                              source metadata, URLs and email addresses are
                              excluded.
                            </Typography.Text>
                            {response.competitorMentions.brands.flatMap(
                              (brand) =>
                                brand.matches.map((mention) => (
                                  <Flex
                                    key={`${brand.brandName}-${mention.start}-${mention.end}`}
                                    vertical
                                    gap={token.marginXS}
                                  >
                                    <Space wrap>
                                      <Tag
                                        className={styles.wrapAnywhere}
                                        style={{ whiteSpace: "normal" }}
                                      >
                                        {brand.brandName}
                                      </Tag>
                                      <Typography.Text type="secondary">
                                        Characters {mention.start + 1}–
                                        {mention.end}
                                      </Typography.Text>
                                    </Space>
                                    <Typography.Text
                                      className={styles.wrapAnywhere}
                                    >
                                      {mention.text}
                                    </Typography.Text>
                                  </Flex>
                                )),
                            )}
                          </Flex>
                        ),
                      },
                    ]}
                  />
                )}
              {response.error && (
                <Alert
                  type="error"
                  showIcon
                  title="Provider request failed"
                  description={response.error}
                />
              )}
              <ResponseMarkdown
                text={response.text}
                sources={response.sources}
                brandUrl={run.brandUrl}
              />
              <ResponseSources response={response} brandUrl={run.brandUrl} />
            </Flex>
          ),
        }))}
      />
    );

  const snapshots =
    pageSnapshots.length === 0 ? (
      <Empty description="No website snapshots have been collected yet." />
    ) : (
      <Collapse
        items={pageSnapshots.map(([key, snapshot]) => ({
          key,
          label: (
            <Space wrap>
              <Typography.Text>
                {snapshot.title || snapshot.url}
              </Typography.Text>
              <Tag
                color={snapshot.status === "succeeded" ? "success" : "error"}
              >
                {snapshot.status}
              </Tag>
            </Space>
          ),
          children: (
            <Flex vertical gap={token.margin}>
              <SafeLink url={snapshot.url} />
              <Typography.Text type="secondary">
                Fetched {new Date(snapshot.fetchedAt).toLocaleString()}
              </Typography.Text>
              {snapshot.error && (
                <Alert
                  type="warning"
                  showIcon
                  title="Page could not be collected"
                  description={snapshot.error}
                />
              )}
              <Descriptions
                size="small"
                column={1}
                items={[
                  {
                    key: "discovery",
                    label: "Page source",
                    children:
                      snapshot.depth === 1
                        ? "Internal link, one level"
                        : "Brand or cited page",
                  },
                  ...(snapshot.capture
                    ? [
                        {
                          key: "captureMethod",
                          label: "Capture method",
                          children:
                            "Server HTML; JavaScript and checkout are not rendered",
                        },
                        {
                          key: "requestedLanguage",
                          label: "Requested language",
                          children:
                            snapshot.capture.requestedLanguage ||
                            "Not specified",
                        },
                        {
                          key: "contentLanguage",
                          label: "Response language header",
                          children:
                            snapshot.capture.contentLanguage || "Not provided",
                        },
                        {
                          key: "htmlLanguage",
                          label: "HTML language",
                          children:
                            snapshot.capture.htmlLanguage || "Not provided",
                        },
                        {
                          key: "finalUrl",
                          label: "Final URL",
                          children: (
                            <SafeLink url={snapshot.capture.finalUrl} />
                          ),
                        },
                      ]
                    : [
                        {
                          key: "captureMetadata",
                          label: "Capture metadata",
                          children: "Not recorded for this saved page",
                        },
                      ]),
                  ...(snapshot.localizedLinks?.length
                    ? [
                        {
                          key: "localizedLinks",
                          label: "Advertised language pages",
                          children: (
                            <Flex vertical gap={token.marginXS}>
                              {uniqueEntries(snapshot.localizedLinks, (link) =>
                                JSON.stringify([link.language, link.url]),
                              ).map(([key, link]) => (
                                <Space key={key} wrap>
                                  <Tag>{link.language}</Tag>
                                  <SafeLink url={link.url} />
                                </Space>
                              ))}
                              <Typography.Text type="secondary">
                                Language metadata does not verify a country,
                                billing currency or local checkout price.
                              </Typography.Text>
                            </Flex>
                          ),
                        },
                      ]
                    : []),
                  ...(snapshot.discoveredFrom?.length
                    ? [
                        {
                          key: "discoveredFrom",
                          label: "Linked from",
                          children: (
                            <Space orientation="vertical" size={0}>
                              {snapshot.discoveredFrom.map((url) => (
                                <SafeLink key={url} url={url} />
                              ))}
                            </Space>
                          ),
                        },
                      ]
                    : []),
                  {
                    key: "description",
                    label: "Meta description",
                    children: snapshot.description || "Not provided",
                  },
                  {
                    key: "canonical",
                    label: "Canonical URL",
                    children: snapshot.canonicalUrl ? (
                      <SafeLink url={snapshot.canonicalUrl} />
                    ) : (
                      "Not provided"
                    ),
                  },
                  {
                    key: "robots",
                    label: "Robots directives",
                    children: snapshot.robots.join(", ") || "Not provided",
                  },
                  {
                    key: "headings",
                    label: "Headings",
                    children: (
                      <Space orientation="vertical" size={0}>
                        {headingEntries(snapshot.headings).map((heading) => (
                          <Typography.Text key={heading.key}>
                            H{heading.level}: {heading.text}
                          </Typography.Text>
                        ))}
                      </Space>
                    ),
                  },
                  {
                    key: "descriptions",
                    label: "Products and services",
                    children:
                      snapshot.descriptions.join("\n") || "Not identified",
                  },
                  {
                    key: "openGraph",
                    label: "Open Graph metadata",
                    children: (
                      <Typography.Paragraph className={styles.response}>
                        {JSON.stringify(snapshot.openGraph, null, 2)}
                      </Typography.Paragraph>
                    ),
                  },
                  {
                    key: "schema",
                    label: "Schema.org data",
                    children: (
                      <Typography.Paragraph className={styles.response}>
                        {JSON.stringify(snapshot.structuredData, null, 2)}
                      </Typography.Paragraph>
                    ),
                  },
                  {
                    key: "links",
                    label: "Internal links",
                    children: (
                      <Space orientation="vertical" size={0}>
                        {[...new Set(snapshot.internalLinks)].map((url) => (
                          <SafeLink key={url} url={url} />
                        ))}
                      </Space>
                    ),
                  },
                ]}
              />
              <Collapse
                size="small"
                items={[
                  {
                    key: "text",
                    label: "Extracted page text",
                    children: (
                      <Typography.Paragraph className={styles.response}>
                        {snapshot.text || "No readable text was extracted."}
                      </Typography.Paragraph>
                    ),
                  },
                ]}
              />
            </Flex>
          ),
        }))}
      />
    );

  return (
    <Card title="Results">
      <Flex vertical gap={token.marginLG}>
        <RunNotices run={run} />
        <Row gutter={[token.marginLG, token.margin]} className={styles.numeric}>
          <Col xs={12} xl={6}>
            <Statistic
              title="Total tokens"
              value={totalTokens === null ? "Unavailable" : totalTokens}
            />
          </Col>
          <Col xs={12} xl={6}>
            <Statistic
              title="Estimated cost (USD)"
              value={
                totalCost === null ? "Unavailable" : `$${totalCost.toFixed(5)}`
              }
            />
          </Col>
          <Col xs={12} xl={6}>
            <Statistic
              title="Distinct claims"
              value={run.analysis ? claims.length : "Pending"}
            />
          </Col>
          <Col xs={12} xl={6}>
            <Statistic
              title="Page snapshots"
              value={
                pageSnapshots.filter(
                  ([, snapshot]) => snapshot.status === "succeeded",
                ).length
              }
              suffix={`/ ${pageSnapshots.length}`}
            />
          </Col>
        </Row>
        <Space wrap>
          <Typography.Text type="secondary">
            Totals include the analysis shown below.
          </Typography.Text>
          <HelpPopover label="Usage details">
            Totals combine provider responses with the selected analysis
            execution once. Other analysis executions are listed in Analysis
            history. Missing usage or pricing is shown as unavailable. Estimates
            may exclude provider search charges.
          </HelpPopover>
        </Space>
        <Table<ProviderMetric>
          columns={columns}
          dataSource={providerMetrics}
          rowKey="provider"
          pagination={false}
          size="small"
          scroll={{ x: true }}
          summary={() => (
            <Table.Summary.Row>
              <Table.Summary.Cell index={0} colSpan={2}>
                <Space wrap size="small">
                  <Typography.Text strong>Analysis</Typography.Text>
                  {analysisExecution && (
                    <StatusTag status={analysisExecution.status} />
                  )}
                  <HelpPopover label="Analysis usage details">
                    <Flex vertical gap="small">
                      <Typography.Text>
                        Model:{" "}
                        {run.analysis?.model ||
                          analysisExecution?.model ||
                          "Unavailable"}
                      </Typography.Text>
                      <Typography.Text>
                        Execution time includes website fetching, claim
                        extraction and evidence review. Tokens and cost cover
                        recorded model requests for this execution.
                      </Typography.Text>
                      <Typography.Text type="secondary">
                        Running or failed executions show only recorded usage;
                        unreported usage is unavailable.
                      </Typography.Text>
                    </Flex>
                  </HelpPopover>
                </Space>
              </Table.Summary.Cell>
              <Table.Summary.Cell index={2} className={styles.numeric}>
                <Typography.Text style={{ whiteSpace: "nowrap" }}>
                  {formatDuration(analysisExecution?.durationMs ?? null)}
                </Typography.Text>
              </Table.Summary.Cell>
              <Table.Summary.Cell index={3} className={styles.numeric}>
                <Typography.Text style={{ whiteSpace: "nowrap" }}>
                  {formatNumber(analysisUsage?.totalTokens ?? null)}
                </Typography.Text>
              </Table.Summary.Cell>
              <Table.Summary.Cell index={4} className={styles.numeric}>
                <Tooltip
                  title={
                    analysisUsage?.costNote ||
                    "Estimated from recorded analysis usage and available pricing."
                  }
                >
                  <Typography.Text style={{ whiteSpace: "nowrap" }}>
                    {analysisCost === null
                      ? "Unavailable"
                      : `$${analysisCost.toFixed(5)}`}
                  </Typography.Text>
                </Tooltip>
              </Table.Summary.Cell>
              <Table.Summary.Cell index={5} colSpan={3}>
                <Typography.Text type="secondary">—</Typography.Text>
              </Table.Summary.Cell>
            </Table.Summary.Row>
          )}
        />
        <Space wrap>
          <Typography.Text type="secondary">
            Provider times exclude the final analysis.
          </Typography.Text>
          <HelpPopover label="Provider metrics">
            Outcomes and verdicts summarize the factual claims from each
            provider; hover for the breakdown. Final scores and accurate
            mentions include your reviews. Accurate mentions count confirmed
            claims unless you override them. Partial scores cover evaluated
            claims only; evidence verdicts stay unchanged.
          </HelpPopover>
        </Space>
        <Tabs
          items={[
            { key: "findings", label: "Analysis & claims", children: findings },
            {
              key: "responses",
              label: `Responses (${run.responses.length})`,
              children: responses,
            },
            {
              key: "snapshots",
              label: `Website evidence (${pageSnapshots.length})`,
              children: snapshots,
            },
            {
              key: "executions",
              label: `Analysis history (${run.analysisExecutions?.length ?? 0})`,
              children: (
                <AnalysisExecutions
                  executions={run.analysisExecutions ?? []}
                  selectedExecutionId={run.selectedExecutionId}
                  submitting={analysing}
                  disabled={
                    analysisDisabled ||
                    active ||
                    !run.responses.some(
                      (response) => response.status === "succeeded",
                    ) ||
                    !onAnalyse
                  }
                  onAnalyse={onAnalyse ?? (async () => undefined)}
                  onSelect={onSelectExecution ?? (() => undefined)}
                />
              ),
            },
          ]}
        />
      </Flex>
    </Card>
  );
}
