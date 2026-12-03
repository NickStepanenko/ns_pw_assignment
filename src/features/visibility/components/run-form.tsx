import {
  CheckOutlined,
  DeleteOutlined,
  PlusOutlined,
  PlayCircleOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Button,
  Col,
  Flex,
  Form,
  Input,
  Row,
  Space,
  theme,
  Tooltip,
  Typography,
} from "antd";
import type { ProviderCapability, ProviderId, RunInput } from "../types";
import { PROVIDERS, PROVIDER_LABELS } from "../types";

type FormValues = {
  brandName: string;
  brandUrl: string;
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
  submitting,
  onSubmit,
  onCancel,
  submissionError,
}: {
  capabilities: ProviderCapability[];
  submitting: boolean;
  onSubmit: (input: RunInput) => Promise<void>;
  onCancel: () => void;
  submissionError: string | null;
}) {
  const { token } = theme.useToken();
  const [form] = Form.useForm<FormValues>();
  const values = Form.useWatch([], form) as FormValues | undefined;
  const selectedProviders = values?.providers ?? [];
  const prompts = values?.prompts ?? [];
  const missingConfiguration = selectedProviders.some((id) =>
    capabilities.some((provider) => provider.id === id && !provider.configured),
  );
  const complete = Boolean(
    values?.brandName?.trim() &&
    values?.brandUrl?.trim() &&
    selectedProviders.length &&
    prompts.length &&
    prompts.every((prompt) => prompt?.text?.trim()),
  );

  const submit = (values: FormValues) =>
    onSubmit({
      brandName: values.brandName.trim(),
      brandUrl: values.brandUrl.trim(),
      prompts: values.prompts.map((prompt) => prompt.text.trim()),
      providers: values.providers,
    });

  return (
    <Form
      id="new-run-form"
      form={form}
      layout="vertical"
      initialValues={{
        brandName: "",
        brandUrl: "",
        providers: [],
        prompts: [{ text: "" }],
      }}
      onFinish={submit}
      disabled={submitting}
      requiredMark="optional"
    >
      <Row gutter={token.marginLG}>
        <Col xs={24} md={12}>
          <Form.Item
            name="brandName"
            label="Brand name"
            rules={[
              {
                required: true,
                whitespace: true,
                message: "Enter a brand name.",
              },
              { max: 400 },
            ]}
          >
            <Input
              maxLength={400}
              showCount
              placeholder="e.g. Northstar"
              autoComplete="organization"
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item
            name="brandUrl"
            label="Brand website"
            rules={[
              { required: true, message: "Enter the brand website." },
              { max: 400 },
              {
                validator: async (_, value: string) => {
                  if (!value) return;
                  try {
                    const url = new URL(value.trim());
                    if (!["http:", "https:"].includes(url.protocol))
                      throw new Error();
                  } catch {
                    throw new Error(
                      "Enter a complete HTTP or HTTPS website URL.",
                    );
                  }
                },
              },
            ]}
          >
            <Input
              maxLength={400}
              showCount
              placeholder="https://example.com"
              autoComplete="url"
            />
          </Form.Item>
        </Col>
      </Row>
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
      <Form.List
        name="prompts"
        rules={[
          {
            validator: async (_, prompts: { text: string }[] | undefined) => {
              if (!prompts?.length || prompts.length > 10)
                throw new Error("Add between 1 and 10 prompts.");
            },
          },
        ]}
      >
        {(fields, { add, remove }, { errors }) => (
          <>
            <Typography.Paragraph type="secondary">
              Each prompt runs in its own conversation for every selected
              provider.
            </Typography.Paragraph>
            {fields.map((field, index) => (
              <Flex key={field.key} align="start" gap={token.marginSM}>
                <Form.Item
                  name={[field.name, "text"]}
                  label={`Prompt ${index + 1}`}
                  rules={[
                    {
                      required: true,
                      whitespace: true,
                      message: "Enter a nonempty prompt or remove it.",
                    },
                  ]}
                  style={{ flex: 1 }}
                >
                  <Input.TextArea
                    autoSize={{ minRows: 2, maxRows: 6 }}
                    placeholder="Ask a question your customers would ask an AI assistant…"
                  />
                </Form.Item>
                <Button
                  aria-label={`Remove prompt ${index + 1}`}
                  icon={<DeleteOutlined />}
                  onClick={() => remove(field.name)}
                  style={{ marginTop: token.controlHeight }}
                />
              </Flex>
            ))}
            <Form.ErrorList errors={errors} />
            {submissionError && (
              <Alert
                type="error"
                showIcon
                title="Run could not be created"
                description={submissionError}
                style={{ marginBottom: token.margin }}
              />
            )}
            <Flex
              justify="space-between"
              align="center"
              wrap
              gap={token.margin}
            >
              <Button
                icon={<PlusOutlined />}
                disabled={fields.length >= 10 || submitting}
                onClick={() => add({ text: "" })}
              >
                Add prompt ({fields.length}/10)
              </Button>
              <Space wrap>
                <Typography.Text type="secondary">
                  {fields.length * selectedProviders.length} provider requests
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
          </>
        )}
      </Form.List>
    </Form>
  );
}
