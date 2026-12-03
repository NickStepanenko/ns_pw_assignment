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
import { ProjectForm } from "./components/project-form";
import { ProjectSelector } from "./components/project-selector";
import { ProjectRegionSummary } from "./components/project-region-summary";
import { ProjectSchedule } from "./components/project-schedule";

export function Dashboard() {
  const { token } = theme.useToken();
  const screens = Grid.useBreakpoint();
  const state = useRuns();
  const [creating, setCreating] = useState(false);
  const [creatingProject, setCreatingProject] = useState(false);
  const [editingProject, setEditingProject] = useState(false);
  const [projectFormVersion, setProjectFormVersion] = useState(0);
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
              disabled={
                !state.selectedProject ||
                Boolean(state.selectedProject.archivedAt) ||
                state.projectSubmitting
              }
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
              <Flex vertical gap={token.margin}>
                <ProjectSelector
                  projects={state.projects}
                  selected={state.selectedProject}
                  loading={state.projectsLoading}
                  submitting={state.projectSubmitting || state.submitting}
                  onSelect={(id) => {
                    state.selectProject(id);
                    setCreating(false);
                  }}
                  onCreate={() => {
                    state.clearProjectCreationError();
                    setEditingProject(false);
                    setCreatingProject(true);
                  }}
                  onEdit={() => {
                    state.clearProjectCreationError();
                    setEditingProject(true);
                    setProjectFormVersion((value) => value + 1);
                    setCreatingProject(true);
                  }}
                  onArchive={state.archiveProject}
                  onRestore={state.restoreProject}
                />
                {state.selectedProject && (
                  <ProjectSchedule
                    key={state.selectedProject.id}
                    project={state.selectedProject}
                    capabilities={state.capabilities}
                    onRunQueued={state.refreshHistory}
                    onSaved={state.refreshProjects}
                  />
                )}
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
              </Flex>
            </Col>
            <Col xs={24} lg={17} xl={18}>
              <section aria-label="Run results" className={styles.results}>
                {selectedRun ? (
                  <RunResults
                    run={selectedRun}
                    savingClaims={state.savingClaims}
                    onOverride={state.updateClaim}
                    analysing={state.analysing}
                    onAnalyse={state.enqueueAnalysis}
                    onSelectExecution={state.selectExecution}
                    analysisDisabled={Boolean(
                      state.selectedProject?.archivedAt,
                    )}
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
                    <Empty
                      description={
                        state.selectedProject?.archivedAt
                          ? "This project is archived. Restore it to start a new run."
                          : state.selectedProject
                            ? "Create a run to see provider responses, brand claims, and supporting evidence."
                            : "Create a project to start comparing AI responses about your brand."
                      }
                    />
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
            // Contain the form grid's half-gutters within the scrollable body.
            paddingInline: token.marginLG / 2,
          },
        }}
      >
        <Flex vertical gap={token.margin}>
          <Typography.Text type="secondary">
            Project: {state.selectedProject?.brandName}
          </Typography.Text>
          {state.selectedProject && (
            <ProjectRegionSummary project={state.selectedProject} />
          )}
          <Typography.Text className={styles.wrapAnywhere}>
            Competitor brands:{" "}
            {state.selectedProject?.competitorBrands?.join("; ") ||
              "None configured"}
          </Typography.Text>
          <RunForm
            key={`${state.selectedProjectId}:${formVersion}`}
            capabilities={state.capabilities}
            projectPrompts={state.selectedProject?.prompts ?? []}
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
      <Modal
        title={editingProject ? "Edit project" : "New project"}
        open={creatingProject}
        width={token.screenMD}
        styles={{
          body: {
            maxHeight: "75dvh",
            overflowY: "auto",
            paddingBlockStart: token.paddingSM,
          },
        }}
        onCancel={() => {
          if (!state.projectSubmitting) setCreatingProject(false);
        }}
        footer={null}
        centered
        closable={{ disabled: state.projectSubmitting }}
        mask={{ closable: !state.projectSubmitting }}
        keyboard={!state.projectSubmitting}
      >
        <Typography.Paragraph type="secondary">
          {editingProject
            ? "Update the description, competitors, region and default prompts for future runs. Saved runs keep their original settings."
            : "Set the brand details, competitor brands, regional context and optional default prompts. All runs in this project use this brand name and website."}
        </Typography.Paragraph>
        <ProjectForm
          key={`${editingProject ? state.selectedProjectId : "new"}:${projectFormVersion}`}
          project={
            editingProject ? (state.selectedProject ?? undefined) : undefined
          }
          submitting={state.projectSubmitting}
          error={state.projectCreationError}
          onCancel={() => setCreatingProject(false)}
          onSubmit={async (values) => {
            const saved = editingProject
              ? await state.updateProject({
                  description: values.description,
                  prompts: values.prompts,
                  region: values.region,
                  competitorBrands: values.competitorBrands,
                })
              : await state.createProject(values);
            if (saved) {
              if (editingProject) {
                setFormVersion((value) => value + 1);
                resetDraftOnOpenRef.current = false;
              }
              setCreatingProject(false);
              setProjectFormVersion((value) => value + 1);
            }
          }}
        />
      </Modal>
    </div>
  );
}
