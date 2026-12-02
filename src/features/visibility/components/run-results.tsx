import {
  Alert,
  Card,
  Checkbox,
  Col,
  Collapse,
  Descriptions,
  Empty,
  Flex,
  Progress,
  Row,
  Space,
  Spin,
  Statistic,
  Table,
  Tabs,
  Tag,
  theme,
  Typography,
} from "antd";
import type { TableProps } from "antd";
import {
  getClaimMentionCount,
  getClaimScore,
  getProviderScores,
} from "../scoring";
import type { Claim, ProviderId, RunDetail, Verdict } from "../types";
import styles from "@/app/page.module.css";
import {
  formatDuration,
  formatNumber,
  ProviderTag,
  SafeLink,
  StatusTag,
  sumKnown,
} from "./presentation";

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
};
const verdictLabels: Record<Verdict, string> = {
  Supports: "Supports · 100%",
  Contradicts: "Contradicts · 60%",
  Mixed: "Mixed · 30%",
  "Nothing relevant": "Nothing relevant · 0%",
};

function ClaimDetails({
  claim,
  saving,
  onOverride,
}: {
  claim: Claim;
  saving: boolean;
  onOverride: (id: string, override: Claim["override"]) => Promise<void>;
}) {
  const { token } = theme.useToken();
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
      <Space wrap>
        <Typography.Text strong>Your review</Typography.Text>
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
      <Typography.Text type="secondary">
        Your review changes the score to 100% or 0%. Clear the checkbox to
        restore the evidence-based score.
      </Typography.Text>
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
              {claim.needsUpdateUrls.map((url) => (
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
        claim.evidence.map((evidence) => (
          <Flex
            vertical
            gap={token.marginXS}
            key={`${evidence.url}-${evidence.verdict}-${evidence.quote}`}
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
                {claim.mentions.map((mention) => (
                  <Flex
                    vertical
                    key={`${mention.responseId}-${mention.quote}-${mention.citedUrl}`}
                    gap={token.marginXS}
                  >
                    <Space wrap>
                      <ProviderTag provider={mention.provider} />
                      <Typography.Text type="secondary">
                        {mention.prompt}
                      </Typography.Text>
                    </Space>
                    <Typography.Paragraph className={styles.quote}>
                      “{mention.quote}”
                    </Typography.Paragraph>
                    {mention.citedUrl && <SafeLink url={mention.citedUrl} />}
                  </Flex>
                ))}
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
}: {
  run: RunDetail;
  savingClaims: Set<string>;
  onOverride: (id: string, override: Claim["override"]) => Promise<void>;
}) {
  const { token } = theme.useToken();
  const claims = run.analysis?.claims ?? [];
  const scores = getProviderScores(claims, run.responses);
  const active = run.status === "running" || run.status === "queued";
  const expectedRequests = run.prompts.length * run.providers.length;
  const usage = [
    ...run.responses.map((response) => response.usage),
    ...(run.analysis ? [run.analysis.usage] : []),
  ];
  const totalTokens = sumKnown(usage.map((usage) => usage.totalTokens));
  const totalCost = sumKnown(usage.map((usage) => usage.estimatedCost));
  const providerMetrics: ProviderMetric[] = run.providers.map((provider) => {
    const responses = run.responses.filter(
      (response) => response.provider === provider,
    );
    const score = scores.find((score) => score.provider === provider);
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
    };
  });
  const columns: TableProps<ProviderMetric>["columns"] = [
    {
      title: "Provider",
      key: "provider",
      render: (_, row) => <ProviderTag provider={row.provider} />,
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
      render: (_, row) =>
        row.cost === null ? "Unavailable" : `$${row.cost.toFixed(5)}`,
    },
    {
      title: "Accuracy score",
      key: "score",
      render: (_, row) =>
        row.score === null ? "No claims" : `${row.score.toFixed(1)}%`,
    },
    {
      title: "Confirmed mentions",
      key: "confirmed",
      render: (_, row) =>
        row.confirmed === null
          ? "No claims"
          : `${row.confirmed.toFixed(1)}% of ${row.mentions}`,
    },
  ];

  const findings = (
    <Flex vertical gap={token.marginLG}>
      {run.analysis?.error && (
        <Alert
          type="warning"
          showIcon
          title="Analysis notice"
          description={run.analysis.error}
        />
      )}
      {!run.analysis ? (
        active ? (
          <Flex align="center" gap={token.margin}>
            <Spin />
            <Typography.Text>
              Collecting provider responses and website evidence. Analysis will
              appear here.
            </Typography.Text>
          </Flex>
        ) : (
          <Empty description="No final analysis is available. Provider responses are preserved in the Responses tab." />
        )
      ) : (
        <>
          {run.analysis.summary && (
            <Typography.Paragraph>{run.analysis.summary}</Typography.Paragraph>
          )}
          <Flex
            justify="space-between"
            align="center"
            wrap
            gap={token.marginSM}
          >
            <Typography.Title level={4} style={{ margin: 0 }}>
              Brand claims
            </Typography.Title>
            <Tag>{claims.length} distinct claims</Tag>
          </Flex>
          <Typography.Text type="secondary">
            Scores use Supports 100%, Contradicts 60%, Mixed 30%, and Nothing
            relevant 0%. Provider scores are weighted by claim mentions;
            confirmed mentions are shown separately.
          </Typography.Text>
          {claims.length === 0 ? (
            <Empty description="No checkable claims about this brand were identified." />
          ) : (
            <Collapse
              items={claims.map((claim) => ({
                key: claim.id,
                label: claim.text,
                extra: (
                  <Tag color={claim.override ? "processing" : "default"}>
                    {getClaimScore(claim)}%
                  </Tag>
                ),
                children: (
                  <ClaimDetails
                    claim={claim}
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
              {run.analysis.recommendations.map((recommendation) => (
                <Flex
                  vertical
                  gap={token.marginXS}
                  key={`${recommendation.title}-${recommendation.description}`}
                >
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
                    <Typography.Text strong>
                      {recommendation.title}
                    </Typography.Text>
                  </Space>
                  <Typography.Paragraph style={{ margin: 0 }}>
                    {recommendation.description}
                  </Typography.Paragraph>
                  <Space orientation="vertical" size={0}>
                    {recommendation.evidenceUrls.map((url) => (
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
        items={run.responses.map((response) => ({
          key: response.id,
          label: (
            <Space wrap>
              <ProviderTag provider={response.provider} />
              <Typography.Text>{response.prompt}</Typography.Text>
              <Tag
                color={response.status === "succeeded" ? "success" : "error"}
              >
                {response.status}
              </Tag>
            </Space>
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
                    key: "search",
                    label: "Web search",
                    children: response.searchEnabled
                      ? "Enabled"
                      : "Unavailable / disabled",
                  },
                ]}
              />
              {response.error && (
                <Alert
                  type="error"
                  showIcon
                  title="Provider request failed"
                  description={response.error}
                />
              )}
              <Typography.Paragraph className={styles.response}>
                {response.text || "No response text."}
              </Typography.Paragraph>
              {response.citations.length > 0 && (
                <Space orientation="vertical">
                  <Typography.Text strong>Cited sources</Typography.Text>
                  {response.citations.map((url) => (
                    <SafeLink key={url} url={url} />
                  ))}
                </Space>
              )}
            </Flex>
          ),
        }))}
      />
    );

  const snapshots =
    run.snapshots.length === 0 ? (
      <Empty description="No website snapshots have been collected yet." />
    ) : (
      <Collapse
        items={run.snapshots.map((snapshot) => ({
          key: snapshot.url,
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
                        {snapshot.headings.map((heading) => (
                          <Typography.Text
                            key={`${heading.level}-${heading.text}`}
                          >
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
                        {snapshot.internalLinks.map((url) => (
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
    <Card
      title={
        <Flex vertical gap={token.marginXXS}>
          <Typography.Title level={4} style={{ margin: 0 }}>
            {run.brandName}
          </Typography.Title>
          <SafeLink url={run.brandUrl} />
        </Flex>
      }
      extra={<StatusTag status={run.status} />}
    >
      <Flex vertical gap={token.marginLG}>
        <Typography.Text type="secondary">
          {new Date(run.createdAt).toLocaleString()} · {run.prompts.length}{" "}
          prompts · {run.providers.length} providers
        </Typography.Text>
        {run.error && (
          <Alert
            type="error"
            showIcon
            title="Run notice"
            description={run.error}
          />
        )}
        {active && (
          <Alert
            type="info"
            showIcon
            title={run.status === "queued" ? "Run queued" : "Run in progress"}
            description={
              <>
                <Typography.Text>
                  {run.responses.length}/{expectedRequests} provider responses
                  saved. You can switch runs while this continues.
                </Typography.Text>
                <Progress
                  percent={
                    expectedRequests
                      ? Math.round(
                          (run.responses.length / expectedRequests) * 100,
                        )
                      : 0
                  }
                  status="active"
                />
              </>
            }
          />
        )}
        {Boolean(run.batchJobs?.length) && (
          <Collapse
            size="small"
            items={[
              {
                key: "batch-jobs",
                label: `Submitted batch jobs (${run.batchJobs?.length})`,
                children: (
                  <Flex vertical gap={token.margin}>
                    {run.batchJobs?.map((job) => (
                      <Flex
                        key={`${job.provider}-${job.jobId}`}
                        vertical
                        gap={token.marginXS}
                      >
                        <Space wrap>
                          <ProviderTag provider={job.provider} />
                          <Typography.Text type="secondary">
                            {job.route}
                          </Typography.Text>
                        </Space>
                        <Typography.Text code copyable>
                          {job.jobId}
                        </Typography.Text>
                      </Flex>
                    ))}
                  </Flex>
                ),
              },
            ]}
          />
        )}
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
                run.snapshots.filter(
                  (snapshot) => snapshot.status === "succeeded",
                ).length
              }
              suffix={`/ ${run.snapshots.length}`}
            />
          </Col>
        </Row>
        <Typography.Text type="secondary">
          Token and cost totals include the final analysis when available.
          Missing usage or pricing is shown as unavailable. Estimates may
          exclude provider search charges.
        </Typography.Text>
        <Table<ProviderMetric>
          columns={columns}
          dataSource={providerMetrics}
          rowKey="provider"
          pagination={false}
          size="small"
          scroll={{ x: true }}
        />
        <Typography.Text type="secondary">
          Provider execution times exclude the final ChatGPT analysis.
        </Typography.Text>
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
              label: `Website evidence (${run.snapshots.length})`,
              children: snapshots,
            },
          ]}
        />
      </Flex>
    </Card>
  );
}
