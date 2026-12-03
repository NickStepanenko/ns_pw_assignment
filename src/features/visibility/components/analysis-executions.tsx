import { useState } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Descriptions,
  Empty,
  Flex,
  Space,
  Table,
  Tag,
  theme,
  Typography,
} from "antd";
import type { TableProps } from "antd";
import type { AnalysisExecution, AnalysisStep } from "../types";
import { AnalysisCostBreakdown } from "./analysis-cost-breakdown";
import {
  formatDuration,
  formatNumber,
  ProviderTag,
  StatusTag,
} from "./presentation";
import styles from "@/app/page.module.css";

function ExecutionDetails({ execution }: { execution: AnalysisExecution }) {
  const { token } = theme.useToken();
  return (
    <Flex
      vertical
      gap="small"
      style={{
        // The surrounding table can scroll; explanations should fit its viewport.
        width: `calc(100cqi - ${token.paddingSM * 2}px)`,
        maxWidth: "100%",
        minWidth: 0,
      }}
    >
      {execution.error && (
        <Alert type="warning" showIcon title={execution.error} />
      )}
      <Descriptions
        size="small"
        column={{ xs: 1, sm: 2 }}
        items={[
          { key: "id", label: "Execution ID", children: execution.id },
          {
            key: "model",
            label: "Analysis model",
            children: execution.model || "Unavailable",
          },
          {
            key: "started",
            label: "Started",
            children: execution.startedAt
              ? new Date(execution.startedAt).toLocaleString()
              : "Not recorded",
          },
          {
            key: "completed",
            label: "Finished",
            children: execution.completedAt
              ? new Date(execution.completedAt).toLocaleString()
              : "Not recorded",
          },
          {
            key: "fetching",
            label: "Website fetching",
            children: formatDuration(execution.fetchDurationMs),
          },
          {
            key: "analysis",
            label: "Claim analysis",
            children: formatDuration(execution.analysisDurationMs),
          },
          {
            key: "input",
            label: "Input tokens",
            children: formatNumber(execution.usage.inputTokens),
          },
          {
            key: "output",
            label: "Output tokens",
            children: formatNumber(execution.usage.outputTokens),
          },
          ...(execution.usage.textOutputTokens != null ||
          execution.usage.reasoningTokens != null
            ? [
                {
                  key: "outputText",
                  label: "Output text tokens",
                  children: formatNumber(
                    execution.usage.textOutputTokens ?? null,
                  ),
                },
                {
                  key: "reasoning",
                  label: "Reasoning tokens",
                  children: formatNumber(
                    execution.usage.reasoningTokens ?? null,
                  ),
                },
              ]
            : []),
          {
            key: "cost",
            label: "Estimated analysis cost",
            children:
              execution.usage.estimatedCost === null
                ? "Unavailable"
                : `$${execution.usage.estimatedCost.toFixed(5)}`,
          },
        ]}
      />
      {(execution.usage.textOutputTokens != null ||
        execution.usage.reasoningTokens != null) && (
        <Typography.Text type="secondary">
          Output text and reasoning tokens are included in the output total.
        </Typography.Text>
      )}
      {execution.usage.costNote && (
        <Typography.Text type="secondary">
          {execution.usage.costNote}
        </Typography.Text>
      )}
      <AnalysisCostBreakdown execution={execution} />
      <Typography.Text strong>Analysis steps</Typography.Text>
      {execution.events.length ? (
        <Table<AnalysisStep>
          dataSource={execution.events}
          rowKey={(event) =>
            JSON.stringify([
              event.stage,
              event.responseId,
              event.batchIndex,
              event.startedAt,
            ])
          }
          size="small"
          pagination={false}
          scroll={{ x: token.screenMD }}
          columns={[
            {
              title: "Step",
              key: "stage",
              render: (_, event) => (
                <Space orientation="vertical" size={0}>
                  <Typography.Text>
                    {event.stage === "claim-extraction"
                      ? "Claim extraction"
                      : "Factuality and evidence review"}
                  </Typography.Text>
                  {event.stage === "evidence-review" &&
                    event.batchIndex !== undefined &&
                    event.batchCount !== undefined && (
                      <Typography.Text type="secondary">
                        Batch {event.batchIndex} of {event.batchCount}
                        {event.claimCount !== undefined &&
                          ` · ${event.claimCount} ${event.claimCount === 1 ? "candidate" : "candidates"}`}
                      </Typography.Text>
                    )}
                  {event.provider && <ProviderTag provider={event.provider} />}
                  {event.responseId && (
                    <Typography.Text type="secondary">
                      Response: {event.responseId}
                    </Typography.Text>
                  )}
                </Space>
              ),
            },
            {
              title: "Started",
              key: "started",
              render: (_, event) =>
                new Date(event.startedAt).toLocaleTimeString(),
            },
            {
              title: "Time",
              key: "duration",
              render: (_, event) => formatDuration(event.durationMs),
            },
            {
              title: "Tokens",
              key: "tokens",
              render: (_, event) => (
                <Space orientation="vertical" size={0}>
                  <Typography.Text>
                    {formatNumber(event.usage.totalTokens)}
                  </Typography.Text>
                  <Typography.Text type="secondary">
                    Input tokens: {formatNumber(event.usage.inputTokens)}
                  </Typography.Text>
                  <Typography.Text type="secondary">
                    Output tokens: {formatNumber(event.usage.outputTokens)}
                  </Typography.Text>
                  {event.usage.cachedInputTokens != null && (
                    <Typography.Text type="secondary">
                      Cached input tokens:{" "}
                      {formatNumber(event.usage.cachedInputTokens)} (included in
                      input)
                    </Typography.Text>
                  )}
                  {(event.usage.textOutputTokens != null ||
                    event.usage.reasoningTokens != null) && (
                    <>
                      <Typography.Text type="secondary">
                        Output text tokens:{" "}
                        {formatNumber(event.usage.textOutputTokens ?? null)}
                      </Typography.Text>
                      <Typography.Text type="secondary">
                        Reasoning tokens:{" "}
                        {formatNumber(event.usage.reasoningTokens ?? null)}
                      </Typography.Text>
                      <Typography.Text type="secondary">
                        Included in output tokens.
                      </Typography.Text>
                    </>
                  )}
                </Space>
              ),
            },
            {
              title: "Estimated cost (USD)",
              key: "cost",
              render: (_, event) => (
                <Space orientation="vertical" size={0}>
                  <Typography.Text className={styles.numeric}>
                    {event.usage.estimatedCost === null
                      ? "Unavailable"
                      : `$${event.usage.estimatedCost.toFixed(5)}`}
                  </Typography.Text>
                  {event.usage.costSource && (
                    <Typography.Text type="secondary">
                      {event.usage.costSource === "catalog"
                        ? "Catalog rates"
                        : event.usage.costSource === "configured"
                          ? "Configured rates"
                          : "Provider reported"}
                    </Typography.Text>
                  )}
                  {event.usage.costNote && (
                    <Typography.Text type="secondary">
                      {event.usage.costNote}
                    </Typography.Text>
                  )}
                </Space>
              ),
            },
            {
              title: "Result",
              key: "status",
              render: (_, event) => (
                <Space orientation="vertical" size={0}>
                  <Tag
                    color={event.status === "succeeded" ? "success" : "error"}
                  >
                    {event.status}
                  </Tag>
                  {event.error && (
                    <Typography.Text type="danger">
                      {event.error}
                    </Typography.Text>
                  )}
                </Space>
              ),
            },
          ]}
        />
      ) : (
        <Typography.Text type="secondary">
          Step timings were not recorded for this execution.
        </Typography.Text>
      )}
    </Flex>
  );
}

export function AnalysisExecutions({
  executions,
  selectedExecutionId,
  submitting,
  disabled = false,
  onAnalyse,
  onSelect,
}: {
  executions: AnalysisExecution[];
  selectedExecutionId?: string | null;
  submitting: boolean;
  disabled?: boolean;
  onAnalyse: (includeInternalLinks: boolean) => Promise<void>;
  onSelect: (executionId: string) => void;
}) {
  const { token } = theme.useToken();
  const [includeInternalLinks, setIncludeInternalLinks] = useState(true);
  const active = executions.some(
    (execution) =>
      execution.status === "queued" || execution.status === "running",
  );
  const columns: TableProps<AnalysisExecution>["columns"] = [
    {
      title: "Execution",
      key: "createdAt",
      render: (_, execution) => (
        <Space orientation="vertical" size={0}>
          <Typography.Text>
            {new Date(execution.createdAt).toLocaleString()}
          </Typography.Text>
          {execution.id === selectedExecutionId && (
            <Tag color="processing">Viewing</Tag>
          )}
        </Space>
      ),
    },
    {
      title: "Website data",
      key: "links",
      render: (_, execution) =>
        execution.includeInternalLinks
          ? "Direct pages + one level of links"
          : "Direct pages only",
    },
    {
      title: "Status",
      key: "status",
      render: (_, execution) => <StatusTag status={execution.status} />,
    },
    {
      title: "Analysis time",
      key: "duration",
      render: (_, execution) => formatDuration(execution.durationMs),
    },
    {
      title: "Analysis tokens",
      key: "tokens",
      render: (_, execution) => formatNumber(execution.usage.totalTokens),
    },
    {
      title: "Estimated cost (USD)",
      key: "cost",
      render: (_, execution) =>
        execution.usage.estimatedCost === null
          ? "Unavailable"
          : `$${execution.usage.estimatedCost.toFixed(5)}`,
    },
    {
      title: "Pages",
      key: "pages",
      render: (_, execution) =>
        `${execution.successfulPageCount} / ${execution.pageCount}`,
    },
    {
      title: "Results",
      key: "results",
      render: (_, execution) => (
        <Button
          size="small"
          disabled={
            execution.status === "queued" ||
            execution.status === "running" ||
            execution.id === selectedExecutionId
          }
          onClick={() => onSelect(execution.id)}
        >
          View results
        </Button>
      ),
    },
  ];

  return (
    <Flex
      vertical
      gap={token.margin}
      style={{ containerType: "inline-size", minWidth: 0 }}
    >
      <Typography.Text type="secondary">
        Compare analyses of the same saved provider answers. Website pages are
        fetched again for each execution. Analysis time includes website
        fetching and claim analysis; provider response generation is excluded.
      </Typography.Text>
      <Flex align="center" wrap gap={token.margin}>
        <Checkbox
          checked={includeInternalLinks}
          disabled={disabled || active || submitting}
          onChange={(event) => setIncludeInternalLinks(event.target.checked)}
        >
          Include one level of internal links
        </Checkbox>
        <Button
          aria-label="Analyse saved responses"
          onClick={() => void onAnalyse(includeInternalLinks)}
          loading={submitting}
          disabled={disabled || active || submitting}
        >
          Analyse saved responses
        </Button>
      </Flex>
      <Typography.Text type="secondary">
        Only links on the brand website origin are fetched, up to 20 pages per
        analysis. Links found on those additional pages are not followed.
        Starting another analysis makes new analysis-model requests.
      </Typography.Text>
      {active && (
        <Alert
          showIcon
          type="info"
          title="Analysis is in progress. Its execution record updates automatically."
        />
      )}
      {executions.length ? (
        <Table<AnalysisExecution>
          className={styles.wrapAnywhere}
          columns={columns}
          dataSource={executions}
          rowKey="id"
          size="small"
          pagination={false}
          scroll={{ x: true }}
          expandable={{
            expandedRowRender: (execution) => (
              <ExecutionDetails execution={execution} />
            ),
          }}
        />
      ) : (
        <Empty description="No analysis executions have been recorded yet." />
      )}
    </Flex>
  );
}
