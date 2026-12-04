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
import type { AnalysisExecution, AnalysisStep, Usage } from "../types";
import { AnalysisCostBreakdown } from "./analysis-cost-breakdown";
import { HelpPopover } from "./help-popover";
import {
  formatDuration,
  formatNumber,
  ProviderTag,
  StatusTag,
} from "./presentation";
import styles from "@/app/page.module.css";

function TokenUsage({ usage, label }: { usage: Usage; label: string }) {
  const hasOutputBreakdown =
    usage.textOutputTokens != null || usage.reasoningTokens != null;
  return (
    <Space size={0}>
      <Typography.Text
        className={styles.numeric}
        style={{ whiteSpace: "nowrap" }}
      >
        {formatNumber(usage.totalTokens)}
      </Typography.Text>
      <HelpPopover label={label} title="Token breakdown">
        <Flex vertical gap="small">
          <Descriptions
            size="small"
            column={1}
            className={styles.numeric}
            items={[
              {
                key: "input",
                label: "Input tokens",
                children: formatNumber(usage.inputTokens),
              },
              {
                key: "output",
                label: "Output tokens",
                children: formatNumber(usage.outputTokens),
              },
              ...(usage.cachedInputTokens != null
                ? [
                    {
                      key: "cached",
                      label: "Cached input tokens",
                      children: formatNumber(usage.cachedInputTokens),
                    },
                  ]
                : []),
              ...(hasOutputBreakdown
                ? [
                    {
                      key: "text",
                      label: "Output text tokens",
                      children: formatNumber(usage.textOutputTokens ?? null),
                    },
                    {
                      key: "reasoning",
                      label: "Reasoning tokens",
                      children: formatNumber(usage.reasoningTokens ?? null),
                    },
                  ]
                : []),
            ]}
          />
          <Typography.Text type="secondary">
            Total = input + output. Cached tokens are part of input; text and
            reasoning are part of output.
          </Typography.Text>
        </Flex>
      </HelpPopover>
    </Space>
  );
}

function CostEstimate({ usage, label }: { usage: Usage; label: string }) {
  return (
    <Space size={0}>
      <Typography.Text
        className={styles.numeric}
        style={{ whiteSpace: "nowrap" }}
      >
        {usage.estimatedCost === null
          ? "Unavailable"
          : `$${usage.estimatedCost.toFixed(5)}`}
      </Typography.Text>
      <HelpPopover label={label} title="Estimated cost (USD)">
        <Flex vertical gap="small">
          {usage.costSource && (
            <Typography.Text>
              {usage.costSource === "catalog"
                ? "Catalog rates"
                : usage.costSource === "configured"
                  ? "Configured rates"
                  : "Provider reported"}
            </Typography.Text>
          )}
          <Typography.Text>
            {usage.costNote ||
              (usage.estimatedCost === null
                ? "No estimate was recorded. Missing costs are not zero."
                : "Based on recorded usage and available pricing.")}
          </Typography.Text>
        </Flex>
      </HelpPopover>
    </Space>
  );
}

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
        <Alert
          type="warning"
          showIcon
          title={
            <Space size="small">
              Execution has notices
              <HelpPopover label="Execution notices">
                {execution.error}
              </HelpPopover>
            </Space>
          }
        />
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
            key: "tokens",
            label: "Tokens",
            children: (
              <TokenUsage
                usage={execution.usage}
                label="Execution token breakdown"
              />
            ),
          },
          {
            key: "cost",
            label: "Estimated analysis cost",
            children: (
              <CostEstimate
                usage={execution.usage}
                label="Execution cost details"
              />
            ),
          },
        ]}
      />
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
                  <Space size={0}>
                    <Typography.Text>
                      {event.stage === "claim-extraction"
                        ? "Claim extraction"
                        : "Factuality and evidence review"}
                    </Typography.Text>
                    {event.responseId && (
                      <HelpPopover
                        label="Request details"
                        title="Source response"
                      >
                        {event.responseId}
                      </HelpPopover>
                    )}
                  </Space>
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
                <TokenUsage
                  usage={event.usage}
                  label="Request token breakdown"
                />
              ),
            },
            {
              title: "Est. cost (USD)",
              key: "cost",
              render: (_, event) => (
                <CostEstimate
                  usage={event.usage}
                  label="Request cost details"
                />
              ),
            },
            {
              title: "Result",
              key: "status",
              render: (_, event) => (
                <Space size={0}>
                  <Tag
                    color={event.status === "succeeded" ? "success" : "error"}
                  >
                    {event.status}
                  </Tag>
                  {event.error && (
                    <HelpPopover label="Request error" title="Request failed">
                      {event.error}
                    </HelpPopover>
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
        execution.includeInternalLinks ? "Direct + one level" : "Direct only",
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
      render: (_, execution) => (
        <TokenUsage usage={execution.usage} label="Analysis token breakdown" />
      ),
    },
    {
      title: "Est. cost (USD)",
      key: "cost",
      render: (_, execution) => (
        <CostEstimate usage={execution.usage} label="Analysis cost details" />
      ),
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
      <Flex align="center" wrap gap={token.margin}>
        <Checkbox
          checked={includeInternalLinks}
          disabled={disabled || active || submitting}
          onChange={(event) => setIncludeInternalLinks(event.target.checked)}
        >
          Include one level of internal links
        </Checkbox>
        <HelpPopover label="About website data" title="Website data">
          Fetches the brand website and one level of internal links, up to 20
          pages. Links on those additional pages are not followed.
        </HelpPopover>
        <Button
          aria-label="Analyse saved responses"
          onClick={() => void onAnalyse(includeInternalLinks)}
          loading={submitting}
          disabled={disabled || active || submitting}
        >
          Analyse saved responses
        </Button>
        <HelpPopover
          label="About analysis executions"
          title="Analysis executions"
        >
          Reuses saved answers and fetches fresh website pages. Each analysis
          makes new billable AI requests. Time includes fetching and analysis,
          but excludes generating the original answers.
        </HelpPopover>
      </Flex>
      {active && (
        <Alert
          showIcon
          type="info"
          title="Analysis in progress · updates automatically"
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
        <Empty description="No analysis executions yet." />
      )}
    </Flex>
  );
}
