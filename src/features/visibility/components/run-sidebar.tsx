import { ReloadOutlined } from "@ant-design/icons";
import {
  Button,
  Card,
  Collapse,
  Divider,
  Empty,
  Flex,
  Progress,
  Select,
  Skeleton,
  Space,
  theme,
  Typography,
} from "antd";
import type { ProviderCapability, RunDetail, RunSummary } from "../types";
import { formatRegion } from "../regional-context";
import { ProviderTag, SafeLink, StatusTag } from "./presentation";
import styles from "@/app/page.module.css";

export function RunSidebar({
  runs,
  run,
  selectedId,
  capabilities,
  loading,
  onSelect,
  onRefresh,
}: {
  runs: RunSummary[];
  run: RunDetail | null;
  selectedId: string | null;
  capabilities: ProviderCapability[];
  loading: boolean;
  onSelect: (id: string) => void;
  onRefresh: () => void;
}) {
  const { token } = theme.useToken();
  const active = run?.status === "running" || run?.status === "queued";
  const analysing = Boolean(run?.analysisStatus);
  const expected = run ? run.prompts.length * run.providers.length : 0;
  return (
    <aside aria-label="Run details" className={styles.sidebar}>
      <Card
        size="small"
        title="Run details"
        extra={
          <Button
            type="text"
            size="small"
            icon={<ReloadOutlined />}
            aria-label="Refresh run history"
            onClick={onRefresh}
            loading={loading}
          >
            Refresh
          </Button>
        }
      >
        <Flex vertical gap={token.margin}>
          <Flex vertical gap={token.marginXS}>
            <Typography.Text type="secondary">Run history</Typography.Text>
            <Select
              aria-label="Select saved run"
              value={selectedId ?? undefined}
              placeholder="Select a run"
              onChange={onSelect}
              loading={loading}
              showSearch={{ optionFilterProp: "label" }}
              options={runs.map((item) => ({
                value: item.id,
                label: `${item.brandName} · ${new Date(item.createdAt).toLocaleString()} · ${item.status}`,
              }))}
              style={{ width: "100%" }}
            />
          </Flex>
          {!run ? (
            loading || selectedId ? (
              <Skeleton active paragraph={{ rows: 6 }} />
            ) : (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="Run details will appear here."
              />
            )
          ) : (
            <>
              <Divider style={{ margin: 0 }} />
              <Flex vertical gap={token.marginSM}>
                <Typography.Title level={3} style={{ margin: 0 }}>
                  {run.brandName}
                </Typography.Title>
                <div className={styles.wrapAnywhere}>
                  <SafeLink url={run.brandUrl} />
                </div>
                <Space wrap>
                  <StatusTag status={run.status} />
                  <Typography.Text type="secondary">
                    {new Date(run.createdAt).toLocaleString()}
                  </Typography.Text>
                </Space>
                <Typography.Text className={styles.wrapAnywhere}>
                  Regional context:{" "}
                  {run.region ? formatRegion(run.region) : "Not recorded"}
                </Typography.Text>
                <Typography.Text className={styles.wrapAnywhere}>
                  Competitor brands:{" "}
                  {run.competitorBrands?.join("; ") ||
                    "None tracked in this run"}
                </Typography.Text>
              </Flex>
              {(active || analysing) && (
                <Flex vertical gap={token.marginXXS} role="status">
                  <Typography.Text strong>
                    {active
                      ? run.status === "queued"
                        ? "Run queued"
                        : "Run in progress"
                      : run.analysisStatus === "queued"
                        ? "Analysis queued"
                        : "Analysis in progress"}
                  </Typography.Text>
                  <Typography.Text type="secondary">
                    {run.responses.length}/{expected} responses saved · updates
                    automatically
                  </Typography.Text>
                  <Progress
                    size="small"
                    percent={
                      expected
                        ? Math.round((run.responses.length / expected) * 100)
                        : 0
                    }
                    status="active"
                  />
                </Flex>
              )}
              <Divider style={{ margin: 0 }} />
              <Flex vertical gap={token.marginSM}>
                <Typography.Text strong>Selected models</Typography.Text>
                {run.providers.map((provider) => {
                  const models = [
                    ...new Set(
                      run.responses
                        .filter((response) => response.provider === provider)
                        .map((response) => response.model),
                    ),
                  ];
                  const configured = capabilities.find(
                    (item) => item.id === provider,
                  )?.model;
                  return (
                    <Flex key={provider} vertical gap={token.marginXXS}>
                      <div>
                        <ProviderTag provider={provider} />
                      </div>
                      <Typography.Text
                        type="secondary"
                        className={styles.wrapAnywhere}
                      >
                        {models.length
                          ? models.join(", ")
                          : active && configured
                            ? configured
                            : "Model not recorded"}
                      </Typography.Text>
                    </Flex>
                  );
                })}
              </Flex>
              <Divider style={{ margin: 0 }} />
              <Flex vertical gap={token.marginSM}>
                <Typography.Text strong>
                  Prompts ({run.prompts.length})
                </Typography.Text>
                <ol
                  className={styles.promptList}
                  style={{ paddingInlineStart: token.paddingLG, margin: 0 }}
                >
                  {run.prompts.map((prompt, index) => (
                    <li
                      key={JSON.stringify([index, prompt])}
                      style={{
                        paddingInlineStart: token.paddingXXS,
                        marginBlockEnd: token.marginSM,
                      }}
                    >
                      <Typography.Paragraph
                        className={styles.wrapAnywhere}
                        style={{ margin: 0 }}
                        ellipsis={{
                          rows: 4,
                          expandable: "collapsible",
                          symbol: (expanded) =>
                            expanded ? "Show less" : "Show more",
                        }}
                      >
                        {prompt}
                      </Typography.Paragraph>
                    </li>
                  ))}
                </ol>
              </Flex>
              {Boolean(run.batchJobs?.length) && (
                <Collapse
                  size="small"
                  items={[
                    {
                      key: "batch-jobs",
                      label: `Batch jobs (${run.batchJobs?.length})`,
                      children: (
                        <Flex vertical gap={token.marginSM}>
                          {[
                            ...new Map(
                              (run.batchJobs ?? []).map((job) => [
                                JSON.stringify([job.provider, job.jobId]),
                                job,
                              ]),
                            ).entries(),
                          ].map(([key, job]) => (
                            <Flex key={key} vertical gap={token.marginXXS}>
                              <div>
                                <ProviderTag provider={job.provider} />
                              </div>
                              <Typography.Text type="secondary">
                                {job.route}
                              </Typography.Text>
                              <Typography.Text
                                code
                                copyable
                                className={styles.wrapAnywhere}
                              >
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
            </>
          )}
        </Flex>
      </Card>
    </aside>
  );
}
