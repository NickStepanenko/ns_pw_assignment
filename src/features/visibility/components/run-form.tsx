import { useState } from "react";
import { CheckOutlined, PlayCircleOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Col,
  Flex,
  Form,
  Row,
  Radio,
  Space,
  theme,
  Tooltip,
  Typography,
} from "antd";
import type { ProviderCapability, ProviderId, RunInput } from "../types";
import { PROVIDERS, PROVIDER_LABELS } from "../types";
import { PromptFields } from "./prompt-fields";
import styles from "@/app/page.module.css";

type FormValues = {
  prompts: { text: string }[];
  providers: ProviderId[];
};

function ProviderPicker({
  value = [],
  onChange,
  capabilities,
}: {
  value?: ProviderId[];
  onChange?: (providers: ProviderId[]) => void;
  capabilities: ProviderCapability[];
}) {
  const { token } = theme.useToken();
  return (
    <Row gutter={[token.marginSM, token.marginSM]}>
      {PROVIDERS.map((provider) => {
        const capability = capabilities.find((item) => item.id === provider);
        const selected = value.includes(provider);
        return (
          <Col key={provider} xs={24} sm={12} lg={6}>
            <Flex vertical gap={token.marginXS}>
              <Button
                block
                size="large"
                type={selected ? "primary" : "default"}
                aria-label={PROVIDER_LABELS[provider]}
                icon={selected ? <CheckOutlined /> : undefined}
                aria-pressed={selected}
                onClick={() =>
                  onChange?.(
                    selected
                      ? value.filter((id) => id !== provider)
                      : [...value, provider],
                  )
                }
              >
                {PROVIDER_LABELS[provider]}
              </Button>
              <Tooltip title={capability?.note}>
                <Typography.Text type="secondary">
                  {capability
                    ? capability.configured
                      ? `${capability.route} · ${capability.search ? "Web search" : "No web search"}`
                      : "Credentials required"
                    : "Checking configuration…"}
                </Typography.Text>
              </Tooltip>
            </Flex>
          </Col>
        );
      })}
    </Row>
  );
}

export function RunForm({
  capabilities,
  projectPrompts = [],
  submitting,
  onSubmit,
  onCancel,
  submissionError,
}: {
  capabilities: ProviderCapability[];
  projectPrompts?: string[];
  submitting: boolean;
  onSubmit: (input: Pick<RunInput, "prompts" | "providers">) => Promise<void>;
  onCancel: () => void;
  submissionError: string | null;
}) {
  const { token } = theme.useToken();
  const [form] = Form.useForm<FormValues>();
  const [promptMode, setPromptMode] = useState(
    projectPrompts.length ? "project" : "custom",
  );
  const values = Form.useWatch([], form) as FormValues | undefined;
  const selectedProviders = values?.providers ?? [];
  const occurrences = new Map<string, number>();
  const projectPromptEntries = projectPrompts.map((text) => {
    const occurrence = occurrences.get(text) ?? 0;
    occurrences.set(text, occurrence + 1);
    return { text, key: JSON.stringify([text, occurrence]) };
  });
  const prompts =
    promptMode === "project"
      ? projectPrompts.map((text) => ({ text }))
      : (values?.prompts ?? []);
  const missingConfiguration = selectedProviders.some((id) =>
    capabilities.some((provider) => provider.id === id && !provider.configured),
  );
  const complete = Boolean(
    selectedProviders.length &&
    prompts.length &&
    prompts.every((prompt) => prompt?.text?.trim()),
  );

  const submit = (values: FormValues) =>
    onSubmit({
      prompts:
        promptMode === "project"
          ? [...projectPrompts]
          : values.prompts.map((prompt) => prompt.text.trim()),
      providers: values.providers,
    });

  return (
    <Form
      id="new-run-form"
      form={form}
      layout="vertical"
      initialValues={{
        providers: [],
        prompts: projectPrompts.length
          ? projectPrompts.map((text) => ({ text }))
          : [{ text: "" }],
      }}
      onFinish={submit}
      disabled={submitting}
      requiredMark="optional"
    >
      <Form.Item
        name="providers"
        label="AI providers"
        rules={[
          {
            type: "array",
            required: true,
            min: 1,
            message: "Choose at least one provider.",
          },
        ]}
      >
        <ProviderPicker capabilities={capabilities} />
      </Form.Item>
      {missingConfiguration && (
        <Alert
          type="warning"
          showIcon
          title="Some selected providers need credentials"
          description="Configure the provider credentials before running. A provider failure will not discard other responses."
          style={{ marginBottom: token.marginLG }}
        />
      )}
      <Flex vertical gap={token.margin}>
        <Radio.Group
          aria-label="Prompt selection"
          value={promptMode}
          disabled={submitting}
          onChange={(event) => {
            const mode = event.target.value as string;
            if (mode === "project")
              form.setFieldValue(
                "prompts",
                projectPrompts.map((text) => ({ text })),
              );
            setPromptMode(mode);
          }}
          options={[
            {
              label: "Use project prompts",
              value: "project",
              disabled: !projectPrompts.length,
            },
            { label: "Customize for this run", value: "custom" },
          ]}
        />
        <Typography.Text type="secondary">
          {projectPrompts.length
            ? "Project prompts are the default. Changes made here apply only to this run."
            : "No project prompts are saved yet. Add prompts for this run, or save defaults in Edit project."}{" "}
          Each prompt runs in its own conversation for every selected provider.
        </Typography.Text>
        {promptMode === "project" ? (
          <ol
            className={styles.wrapAnywhere}
            style={{ margin: 0, paddingInlineStart: token.paddingLG }}
          >
            {projectPromptEntries.map(({ text, key }) => (
              <li key={key} style={{ marginBottom: token.marginXS }}>
                {text}
              </li>
            ))}
          </ol>
        ) : (
          <PromptFields disabled={submitting} />
        )}
        {submissionError && (
          <Alert
            type="error"
            showIcon
            title="Run could not be created"
            description={submissionError}
          />
        )}
        <Flex justify="end" align="center" wrap gap={token.margin}>
          <Space wrap>
            <Typography.Text type="secondary">
              {prompts.length * selectedProviders.length} provider requests
            </Typography.Text>
            <Button onClick={onCancel} disabled={submitting}>
              Cancel
            </Button>
            <Button
              type="primary"
              htmlType="submit"
              aria-label="Run analysis"
              size="large"
              icon={<PlayCircleOutlined />}
              loading={submitting}
              disabled={!complete || submitting}
            >
              Run analysis
            </Button>
          </Space>
        </Flex>
      </Flex>
    </Form>
  );
}
