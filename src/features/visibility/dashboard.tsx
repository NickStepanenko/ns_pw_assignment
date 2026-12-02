"use client";

import { BarChartOutlined, ReloadOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  Col,
  Empty,
  Flex,
  Grid,
  Row,
  Skeleton,
  Space,
  theme,
  Typography,
} from "antd";
import styles from "@/app/page.module.css";
import { RunForm } from "./components/run-form";
import { RunResults } from "./components/run-results";
import { StatusTag } from "./components/presentation";
import { useRuns } from "./components/use-runs";

export function Dashboard() {
  const { token } = theme.useToken();
  const screens = Grid.useBreakpoint();
  const state = useRuns();
  return (
    <div
      className={styles.page}
      style={{ background: token.colorBgLayout, color: token.colorText }}
    >
      <main
        className={styles.container}
        style={{
          maxWidth: token.screenXXL,
          padding: screens.md ? token.paddingLG : token.padding,
        }}
      >
        <Flex vertical gap={token.marginLG}>
          <Flex align="center" justify="space-between" wrap gap={token.margin}>
            <Flex vertical gap={token.marginXS}>
              <Space>
                <BarChartOutlined style={{ color: token.colorPrimary }} />
                <Typography.Text strong type="secondary">
                  BRAND INTELLIGENCE
                </Typography.Text>
              </Space>
              <Typography.Title level={1} style={{ margin: 0 }}>
                AI visibility
              </Typography.Title>
              <Typography.Paragraph type="secondary" style={{ margin: 0 }}>
                Compare what AI says about your brand with evidence from the
                web.
              </Typography.Paragraph>
            </Flex>
          </Flex>
          {state.error && (
            <Alert
              type="error"
              showIcon
              title="Unable to complete the request"
              description={state.error}
              action={
                <Button onClick={state.refresh} icon={<ReloadOutlined />}>
                  Retry
                </Button>
              }
            />
          )}
          <RunForm
            capabilities={state.capabilities}
            submitting={state.submitting}
            onSubmit={state.createRun}
          />
          <Row gutter={[token.marginLG, token.marginLG]} align="top">
            <Col xs={24} lg={7} xl={6}>
              <Card
                title="Run history"
                extra={
                  <Button
                    type="text"
                    icon={<ReloadOutlined />}
                    aria-label="Refresh run history"
                    onClick={state.refresh}
                  />
                }
              >
                {state.loading ? (
                  <Skeleton active paragraph={{ rows: 4 }} />
                ) : state.runs.length === 0 ? (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description="Your saved runs will appear here."
                  />
                ) : (
                  <Flex
                    vertical
                    gap={token.marginSM}
                    className={styles.history}
                  >
                    {state.runs.map((run) => (
                      <Button
                        key={run.id}
                        className={styles.historyButton}
                        type={
                          state.selectedId === run.id ? "primary" : "default"
                        }
                        aria-pressed={state.selectedId === run.id}
                        onClick={() => state.setSelectedId(run.id)}
                        style={{ padding: token.paddingSM, height: "auto" }}
                      >
                        <Flex vertical gap={token.marginXS} align="start">
                          <Typography.Text strong style={{ color: "inherit" }}>
                            {run.brandName}
                          </Typography.Text>
                          <Typography.Text style={{ color: "inherit" }}>
                            {new Date(run.createdAt).toLocaleString()}
                          </Typography.Text>
                          <StatusTag status={run.status} />
                        </Flex>
                      </Button>
                    ))}
                  </Flex>
                )}
              </Card>
            </Col>
            <Col xs={24} lg={17} xl={18}>
              {state.detail && state.detail.id === state.selectedId ? (
                <RunResults
                  run={state.detail}
                  savingClaims={state.savingClaims}
                  onOverride={state.updateClaim}
                />
              ) : state.selectedId ? (
                <Card aria-label="Loading selected run">
                  <Skeleton active paragraph={{ rows: 8 }} />
                </Card>
              ) : (
                <Card>
                  <Empty description="Create a run to see provider responses, brand claims, and supporting evidence." />
                </Card>
              )}
            </Col>
          </Row>
        </Flex>
      </main>
    </div>
  );
}
