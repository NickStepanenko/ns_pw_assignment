import { useEffect, useRef, useState } from "react";
import {
  CalendarOutlined,
  EditOutlined,
  PauseOutlined,
  PlayCircleOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Flex,
  Form,
  Input,
  Modal,
  Select,
  Skeleton,
  Space,
  Switch,
  Tag,
  theme,
  Typography,
} from "antd";
import type {
  Project,
  ProjectSchedule as SavedSchedule,
  ProviderCapability,
  ScheduleInput,
} from "../types";
import { PROVIDERS, PROVIDER_LABELS } from "../types";
import { ProviderTag } from "./presentation";
import styles from "@/app/page.module.css";

const weekdays = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
const timeZones = [
  ...new Set([
    "Europe/Amsterdam",
    "UTC",
    ...Intl.supportedValuesOf("timeZone"),
  ]),
];

function scheduleInput(schedule: SavedSchedule): ScheduleInput {
  return {
    enabled: schedule.enabled,
    frequency: schedule.frequency,
    time: schedule.time,
    timeZone: schedule.timeZone,
    weekday: schedule.weekday,
    monthDay: schedule.monthDay,
    providers: schedule.providers,
  };
}

function when(value: string, timeZone: string) {
  return new Date(value).toLocaleString(undefined, {
    timeZone,
    dateStyle: "medium",
    timeStyle: "short",
  });
}

async function scheduleRequest(
  projectId: string,
  init?: RequestInit,
): Promise<SavedSchedule | null> {
  const response = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/schedule`,
    { cache: "no-store", ...init },
  );
  const data = (await response.json()) as {
    schedule?: SavedSchedule | null;
    error?: string;
  };
  if (!response.ok)
    throw new Error(data.error ?? "The schedule could not be saved or loaded.");
  return data.schedule ?? null;
}

function ScheduleForm({
  project,
  schedule,
  capabilities,
  submitting,
  error,
  onSubmit,
  onCancel,
}: {
  project: Project;
  schedule: SavedSchedule | null;
  capabilities: ProviderCapability[];
  submitting: boolean;
  error: string | null;
  onSubmit: (input: ScheduleInput) => Promise<void>;
  onCancel: () => void;
}) {
  const { token } = theme.useToken();
  const [form] = Form.useForm<ScheduleInput>();
  const frequency = Form.useWatch("frequency", form) as
    ScheduleInput["frequency"] | undefined;
  const selectedProviders =
    (Form.useWatch("providers", form) as
      ScheduleInput["providers"] | undefined) ?? [];
  const prompts = project.prompts ?? [];
  return (
    <Form<ScheduleInput>
      form={form}
      layout="vertical"
      disabled={submitting || Boolean(project.archivedAt)}
      requiredMark="optional"
      initialValues={
        schedule
          ? scheduleInput(schedule)
          : {
              enabled: false,
              frequency: "daily",
              time: "09:00",
              timeZone: "Europe/Amsterdam",
              weekday: 1,
              monthDay: 1,
              providers: [],
            }
      }
      onFinish={(values) =>
        void onSubmit({
          ...values,
          weekday: values.frequency === "weekly" ? values.weekday : null,
          monthDay: values.frequency === "monthly" ? values.monthDay : null,
        })
      }
    >
      <Form.Item
        name="enabled"
        label="Schedule enabled"
        valuePropName="checked"
      >
        <Switch
          aria-label="Schedule enabled"
          disabled={
            !prompts.length || submitting || Boolean(project.archivedAt)
          }
        />
      </Form.Item>
      <Flex gap={token.margin} wrap>
        <Form.Item
          name="frequency"
          label="Repeat"
          rules={[{ required: true }]}
          style={{ flex: 1 }}
        >
          <Select
            aria-label="Repeat"
            options={[
              { value: "daily", label: "Every day" },
              { value: "weekly", label: "Every week" },
              { value: "monthly", label: "Every month" },
            ]}
          />
        </Form.Item>
        <Form.Item
          name="time"
          label="Run time"
          rules={[
            { required: true, message: "Choose a time." },
            {
              pattern: /^([01]\d|2[0-3]):[0-5]\d$/,
              message: "Use a valid 24-hour time.",
            },
          ]}
          style={{ flex: 1 }}
        >
          <Input type="time" aria-label="Run time" />
        </Form.Item>
      </Flex>
      {frequency === "weekly" && (
        <Form.Item
          name="weekday"
          label="Day of week"
          rules={[{ required: true, message: "Choose a weekday." }]}
        >
          <Select
            aria-label="Day of week"
            options={weekdays.map((label, index) => ({
              value: index + 1,
              label,
            }))}
          />
        </Form.Item>
      )}
      {frequency === "monthly" && (
        <Form.Item
          name="monthDay"
          label="Day of month"
          rules={[{ required: true, message: "Choose a day of the month." }]}
          extra="If the month is shorter, the run uses its last day."
        >
          <Select
            aria-label="Day of month"
            showSearch={{ optionFilterProp: "label" }}
            options={Array.from({ length: 31 }, (_, index) => ({
              value: index + 1,
              label: String(index + 1),
            }))}
          />
        </Form.Item>
      )}
      <Form.Item
        name="timeZone"
        label="Time zone"
        rules={[{ required: true, message: "Choose a time zone." }]}
        extra="Times follow this zone's daylight-saving changes. A skipped time shifts forward; a repeated time runs once."
      >
        <Select
          aria-label="Time zone"
          showSearch={{ optionFilterProp: "label" }}
          options={timeZones.map((value) => ({ value, label: value }))}
        />
      </Form.Item>
      <Form.Item
        name="providers"
        label="Scheduled AI providers"
        rules={[
          {
            type: "array",
            required: true,
            min: 1,
            message: "Choose at least one provider.",
          },
        ]}
      >
        <Checkbox.Group
          aria-label="Scheduled AI providers"
          options={PROVIDERS.map((provider) => ({
            value: provider,
            label: `${PROVIDER_LABELS[provider]}${capabilities.find((item) => item.id === provider)?.configured ? "" : " (credentials required)"}`,
          }))}
        />
      </Form.Item>
      <Typography.Paragraph type="secondary">
        Each run uses the project&apos;s latest saved prompts. Your current
        selection makes {prompts.length * selectedProviders.length} provider
        requests per run, followed by analysis. Enabled schedules make paid AI
        requests automatically.
      </Typography.Paragraph>
      {!prompts.length && (
        <Alert
          type="warning"
          showIcon
          title="Save project prompts before enabling a schedule."
          style={{ marginBottom: token.margin }}
        />
      )}
      {error && (
        <Alert
          type="error"
          showIcon
          title="Schedule could not be saved"
          description={error}
          style={{ marginBottom: token.margin }}
        />
      )}
      <Flex justify="end" gap={token.marginSM}>
        <Button onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
        <Button
          type="primary"
          htmlType="submit"
          loading={submitting}
          aria-label="Save schedule"
        >
          Save schedule
        </Button>
      </Flex>
    </Form>
  );
}

export function ProjectSchedule({
  project,
  capabilities,
  onRunQueued,
  onSaved,
}: {
  project: Project;
  capabilities: ProviderCapability[];
  onRunQueued: () => void;
  onSaved: () => void;
}) {
  const { token } = theme.useToken();
  const [schedule, setSchedule] = useState<SavedSchedule | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [formVersion, setFormVersion] = useState(0);
  const [revision, setRevision] = useState(0);
  const savingRef = useRef(false);
  const mountedRef = useRef(true);
  const requestGenerationRef = useRef(0);
  const lastRunIdRef = useRef<string | null | undefined>(undefined);
  const onRunQueuedRef = useRef(onRunQueued);
  const projectPromptsKey = JSON.stringify(project.prompts ?? []);
  useEffect(() => {
    onRunQueuedRef.current = onRunQueued;
  }, [onRunQueued]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (saving) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let inFlight = false;
    const planRefresh = (value: SavedSchedule | null) => {
      clearTimeout(timer);
      if (!value?.enabled || !value.nextRunAt || project.archivedAt) return;
      // Wait until the known due time without repeatedly fetching idle history.
      // Long waits are chunked locally to stay within the browser timer limit.
      const delay = Math.max(
        5000,
        Date.parse(value.nextRunAt) - Date.now() + 1500,
      );
      const chunk = Math.min(delay, 2_147_000_000);
      timer = setTimeout(() => {
        if (delay > chunk) planRefresh(value);
        else void load();
      }, chunk);
    };
    const load = async () => {
      if (inFlight || controller.signal.aborted) return;
      inFlight = true;
      clearTimeout(timer);
      const generation = requestGenerationRef.current;
      try {
        const value = await scheduleRequest(project.id, {
          signal: controller.signal,
        });
        if (
          controller.signal.aborted ||
          generation !== requestGenerationRef.current
        )
          return;
        setSchedule(value);
        setError(null);
        // The schedule may queue a run while initial project history is loading.
        // Refresh once even when the first schedule response already has a run.
        if (value?.lastRunId && value.lastRunId !== lastRunIdRef.current)
          onRunQueuedRef.current();
        lastRunIdRef.current = value?.lastRunId ?? null;
        planRefresh(value);
      } catch (failure) {
        if (!controller.signal.aborted) {
          setError(
            failure instanceof Error
              ? failure.message
              : "The schedule could not be loaded.",
          );
          timer = setTimeout(() => void load(), 30_000);
        }
      } finally {
        inFlight = false;
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    const onFocus = () => {
      if (document.visibilityState === "visible") void load();
    };
    void load();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [project.id, project.archivedAt, projectPromptsKey, revision, saving]);

  const save = async (input: ScheduleInput) => {
    if (savingRef.current || project.archivedAt) return;
    savingRef.current = true;
    requestGenerationRef.current++;
    setSaving(true);
    setSaveError(null);
    try {
      const value = await scheduleRequest(project.id, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      if (!mountedRef.current) return;
      setSchedule(value);
      setError(null);
      setEditing(false);
      onSaved();
    } catch (failure) {
      if (mountedRef.current)
        setSaveError(
          failure instanceof Error
            ? failure.message
            : "The schedule could not be saved.",
        );
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  };
  const active = Boolean(schedule?.enabled && !project.archivedAt);
  const openEditor = () => {
    setSaveError(null);
    setFormVersion((value) => value + 1);
    setEditing(true);
  };
  return (
    <section aria-label="Project schedule" className={styles.wrapAnywhere}>
      <Card
        size="small"
        title={
          <Space>
            <CalendarOutlined />
            Schedule
          </Space>
        }
        extra={
          <Tag color={active ? "processing" : "default"}>
            {active ? "Enabled" : schedule ? "Paused" : "Not set"}
          </Tag>
        }
      >
        <Flex vertical gap={token.marginSM}>
          {loading ? (
            <Skeleton active paragraph={{ rows: 2 }} title={false} />
          ) : (
            <>
              {schedule ? (
                <>
                  <Typography.Text>
                    {schedule.frequency === "daily"
                      ? "Every day"
                      : schedule.frequency === "weekly"
                        ? `Every ${weekdays[(schedule.weekday ?? 1) - 1]}`
                        : `Monthly on day ${schedule.monthDay}`}{" "}
                    at {schedule.time}
                  </Typography.Text>
                  <Typography.Text type="secondary">
                    {schedule.timeZone}
                  </Typography.Text>
                  <Space wrap>
                    {schedule.providers.map((provider) => (
                      <ProviderTag key={provider} provider={provider} />
                    ))}
                  </Space>
                  <Typography.Text>
                    {active && schedule.nextRunAt
                      ? `Next run: ${when(schedule.nextRunAt, schedule.timeZone)}`
                      : "No automatic run is scheduled."}
                  </Typography.Text>
                  {schedule.lastRunAt && (
                    <Typography.Text type="secondary">
                      Last queued: {when(schedule.lastRunAt, schedule.timeZone)}
                    </Typography.Text>
                  )}
                  {schedule.lastSkipReason && (
                    <Typography.Text type="secondary">
                      Last skipped run: {schedule.lastSkipReason}
                    </Typography.Text>
                  )}
                </>
              ) : (
                <Typography.Text type="secondary">
                  Run this project automatically each day, week, or month.
                </Typography.Text>
              )}
              {error && (
                <Alert
                  type="error"
                  showIcon
                  title={error}
                  action={
                    <Button
                      size="small"
                      onClick={() => setRevision((value) => value + 1)}
                    >
                      Retry
                    </Button>
                  }
                />
              )}
              {saveError && !editing && (
                <Alert type="error" showIcon title={saveError} />
              )}
              <Flex wrap gap={token.marginXS}>
                <Button
                  size="small"
                  icon={<EditOutlined />}
                  aria-label={schedule ? "Edit schedule" : "Set schedule"}
                  onClick={openEditor}
                  disabled={
                    Boolean(project.archivedAt) || saving || Boolean(error)
                  }
                >
                  {schedule ? "Edit schedule" : "Set schedule"}
                </Button>
                {schedule && (
                  <Button
                    size="small"
                    icon={active ? <PauseOutlined /> : <PlayCircleOutlined />}
                    loading={saving}
                    aria-label={active ? "Pause schedule" : "Resume schedule"}
                    disabled={
                      Boolean(project.archivedAt) ||
                      (!active && !(project.prompts ?? []).length)
                    }
                    onClick={() =>
                      void save({
                        ...scheduleInput(schedule),
                        enabled: !active,
                      })
                    }
                  >
                    {active ? "Pause" : "Resume"}
                  </Button>
                )}
              </Flex>
              <Typography.Text type="secondary">
                The app and worker must stay running. After downtime, at most
                one overdue run is queued. A slot is skipped if this project is
                already running.
              </Typography.Text>
            </>
          )}
        </Flex>
      </Card>
      <Modal
        title="Run schedule"
        open={editing}
        onCancel={() => {
          if (!saving) setEditing(false);
        }}
        footer={null}
        width={token.screenSM}
        centered
        closable={{ disabled: saving }}
        mask={{ closable: !saving }}
        keyboard={!saving}
        styles={{
          body: {
            maxHeight: "75dvh",
            overflowY: "auto",
            paddingBlockStart: token.paddingSM,
          },
        }}
      >
        <ScheduleForm
          key={formVersion}
          project={project}
          schedule={schedule}
          capabilities={capabilities}
          submitting={saving}
          error={saveError}
          onSubmit={save}
          onCancel={() => setEditing(false)}
        />
      </Modal>
    </section>
  );
}
