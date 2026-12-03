"use client";

import { useRef, useState } from "react";
import {
  BarChartOutlined,
  PlusOutlined,
  ReloadOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  Col,
  Empty,
  Flex,
  Grid,
  Modal,
  Row,
  Skeleton,
  Space,
  theme,
  Typography,
} from "antd";
import styles from "@/app/page.module.css";
import { RunForm } from "./components/run-form";
import { RunResults } from "./components/run-results";
import { RunSidebar } from "./components/run-sidebar";
import { useRuns } from "./components/use-runs";

export function Dashboard() {
  const { token } = theme.useToken();
  const screens = Grid.useBreakpoint();
  const state = useRuns();
  const [creating, setCreating] = useState(false);
  const [formVersion, setFormVersion] = useState(0);
  const resetDraftOnOpenRef = useRef(false);
  const openRunModal = () => {
    if (resetDraftOnOpenRef.current) {
      setFormVersion((value) => value + 1);
      resetDraftOnOpenRef.current = false;
    }
    state.clearCreationError();
    setCreating(true);
  };
  const closeRunModal = () => {
    if (!state.submitting) setCreating(false);
  };
  const selectedRun =
    state.detail?.id === state.selectedId ? state.detail : null;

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
                Compare what AI says about your brand with evidence from your
                brand website.
              </Typography.Paragraph>
            </Flex>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={openRunModal}
              aria-haspopup="dialog"
              aria-expanded={creating}
              aria-controls="new-run-form"
              aria-label="New run"
            >
              New run
            </Button>
          </Flex>
          {state.error && (
            <Alert
              type="error"
              showIcon
              title={state.error}
              action={
                <Button
                  size="small"
                  onClick={state.refresh}
                  icon={<ReloadOutlined />}
                >
                  Retry
                </Button>
              }
            />
          )}
          <Row gutter={[token.marginLG, token.marginLG]} align="top">
            <Col xs={24} lg={7} xl={6}>
              <RunSidebar
                runs={state.runs}
                run={selectedRun}
                selectedId={state.selectedId}
                capabilities={state.capabilities}
                loading={state.loading}
                onSelect={(id) => {
                  state.setSelectedId(id);
                  setCreating(false);
                }}
                onRefresh={state.refresh}
              />
            </Col>
            <Col xs={24} lg={17} xl={18}>
              <section aria-label="Run results" className={styles.results}>
                {selectedRun ? (
                  <RunResults
                    run={selectedRun}
                    savingClaims={state.savingClaims}
                    onOverride={state.updateClaim}
                  />
                ) : state.detailError ? (
                  <Card>
                    <Empty description="This run could not be loaded. Use Retry to try again." />
                  </Card>
                ) : state.selectedId || state.loading ? (
                  <Card aria-label="Loading selected run">
                    <Skeleton active paragraph={{ rows: 8 }} />
                  </Card>
                ) : (
                  <Card>
                    <Empty description="Create a run to see provider responses, brand claims, and supporting evidence." />
                  </Card>
                )}
              </section>
            </Col>
          </Row>
        </Flex>
      </main>
      <Modal
        title="New visibility run"
        open={creating}
        onCancel={closeRunModal}
        footer={null}
        width={token.screenLG}
        centered
        closable={{ disabled: state.submitting }}
        mask={{ closable: !state.submitting }}
        keyboard={!state.submitting}
        styles={{
          body: {
            maxHeight: "75dvh",
            overflowY: "auto",
            paddingBlockStart: token.paddingSM,
          },
        }}
      >
        <Flex vertical gap={token.margin}>
          <RunForm
            key={formVersion}
            capabilities={state.capabilities}
            submitting={state.submitting}
            onCancel={closeRunModal}
            submissionError={state.creationError}
            onSubmit={async (input) => {
              if (await state.createRun(input)) {
                resetDraftOnOpenRef.current = true;
                setCreating(false);
              }
            }}
          />
        </Flex>
      </Modal>
    </div>
  );
}
