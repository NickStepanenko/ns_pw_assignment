import {
  Alert,
  Button,
  Checkbox,
  Flex,
  Form,
  Input,
  Select,
  theme,
  Typography,
} from "antd";
import type { Project } from "../types";
import {
  MAX_COMPETITOR_BRANDS,
  MAX_COMPETITOR_BRAND_LENGTH,
  parseCompetitorBrands,
} from "../competitor-brands";
import {
  countryOptions,
  currencyCodes,
  regionDefaults,
} from "../regional-context";

import { PromptFields } from "./prompt-fields";

type ProjectValues = Pick<
  Project,
  | "brandName"
  | "brandUrl"
  | "description"
  | "prompts"
  | "region"
  | "competitorBrands"
>;
type FormValues = Omit<ProjectValues, "prompts" | "competitorBrands"> & {
  prompts: { text: string }[];
  customRegion: boolean;
  competitorBrands: string;
};

const timeZones = [
  ...new Set([
    "UTC",
    "Europe/Amsterdam",
    ...Intl.supportedValuesOf("timeZone"),
  ]),
];

export function ProjectForm({
  project,
  submitting,
  error,
  onSubmit,
  onCancel,
}: {
  project?: Project;
  submitting: boolean;
  error: string | null;
  onSubmit: (values: ProjectValues) => Promise<void>;
  onCancel: () => void;
}) {
  const { token } = theme.useToken();
  const [form] = Form.useForm<FormValues>();
  const customRegion = Form.useWatch("customRegion", form);
  const timeZone = Form.useWatch(["region", "timeZone"], form) as
    string | undefined;
  const defaultTimeZone =
    project?.region?.timeZone ??
    project?.scheduleTimeZone ??
    Intl.DateTimeFormat().resolvedOptions().timeZone;
  const defaultRegion = project
    ? (project.region ??
      (project.scheduleTimeZone
        ? regionDefaults(project.scheduleTimeZone)
        : null))
    : regionDefaults(defaultTimeZone);
  const suggested = timeZone ? regionDefaults(timeZone) : null;
  return (
    <Form<FormValues>
      form={form}
      layout="vertical"
      initialValues={{
        brandName: project?.brandName ?? "",
        brandUrl: project?.brandUrl ?? "",
        description: project?.description ?? "",
        competitorBrands: (project?.competitorBrands ?? []).join("; "),
        prompts: (project?.prompts ?? []).map((text) => ({ text })),
        customRegion: Boolean(project?.region),
        region: defaultRegion ?? {
          countryCode: undefined,
          language: "",
          currency: undefined,
          timeZone: defaultTimeZone,
        },
      }}
      onFinish={(values) =>
        onSubmit({
          brandName: values.brandName,
          brandUrl: values.brandUrl,
          description: values.description?.trim() ?? "",
          competitorBrands: parseCompetitorBrands(
            values.competitorBrands ?? "",
          ),
          prompts: (values.prompts ?? []).map((prompt) => prompt.text.trim()),
          region: values.customRegion ? values.region : null,
        })
      }
      disabled={submitting}
      requiredMark="optional"
    >
      <Form.Item
        name="brandName"
        label="Brand name"
        rules={[
          { required: true, whitespace: true, message: "Enter a brand name." },
          { max: 400 },
        ]}
      >
        <Input
          maxLength={400}
          showCount
          autoComplete="organization"
          disabled={Boolean(project) || submitting}
        />
      </Form.Item>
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
                if (
                  !["http:", "https:"].includes(url.protocol) ||
                  url.username ||
                  url.password
                )
                  throw new Error();
              } catch {
                throw new Error(
                  "Enter a complete HTTP or HTTPS website URL without credentials.",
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
          disabled={Boolean(project) || submitting}
        />
      </Form.Item>
      <Form.Item name="description" label="Description" rules={[{ max: 2000 }]}>
        <Input.TextArea
          aria-label="Description"
          maxLength={2000}
          showCount
          autoSize={{ minRows: 2, maxRows: 5 }}
          placeholder="Describe what this project tracks."
        />
      </Form.Item>
      <Form.Item
        name="competitorBrands"
        label="Competitor brands"
        extra="Separate brands with semicolons, e.g. OpenAI; Google; Perplexity. Up to 30 names; later edits apply to new runs."
        rules={[
          {
            validator: async (_, value: string) => {
              const names = parseCompetitorBrands(value ?? "");
              if (names.length > MAX_COMPETITOR_BRANDS)
                throw new Error(
                  `Enter no more than ${MAX_COMPETITOR_BRANDS} competitor brands.`,
                );
              if (
                names.some((name) => name.length > MAX_COMPETITOR_BRAND_LENGTH)
              )
                throw new Error(
                  `Each competitor brand must be ${MAX_COMPETITOR_BRAND_LENGTH} characters or fewer.`,
                );
            },
          },
        ]}
      >
        <Input.TextArea
          aria-label="Competitor brands"
          maxLength={MAX_COMPETITOR_BRANDS * (MAX_COMPETITOR_BRAND_LENGTH + 2)}
          autoSize={{ minRows: 2, maxRows: 4 }}
          placeholder="OpenAI; Google; Perplexity"
        />
      </Form.Item>
      <Typography.Title level={5}>Regional context</Typography.Title>
      <Typography.Paragraph type="secondary">
        Guide prices, availability and response language for future runs. These
        preferences do not change the server location or guarantee local prices.
        Saved runs keep their original regional context.
      </Typography.Paragraph>
      <Form.Item name="customRegion" valuePropName="checked">
        <Checkbox>Set explicit project region</Checkbox>
      </Form.Item>
      {!customRegion && (
        <Typography.Paragraph type="secondary">
          Future runs use defaults from the schedule timezone when available.
          For UTC or an unmapped timezone, set an explicit region.
        </Typography.Paragraph>
      )}
      <Form.Item
        name={["region", "timeZone"]}
        label="Regional timezone"
        rules={[
          { required: Boolean(customRegion), message: "Choose a timezone." },
        ]}
      >
        <Select
          disabled={!customRegion || submitting}
          showSearch={{ optionFilterProp: "label" }}
          options={[
            ...new Set([
              ...timeZones,
              defaultTimeZone,
              ...(timeZone ? [timeZone] : []),
            ]),
          ].map((value) => ({ value, label: value }))}
        />
      </Form.Item>
      <Flex
        vertical
        gap={token.marginXS}
        style={{ marginBottom: token.margin }}
      >
        <div>
          <Button
            disabled={!customRegion || !suggested || submitting}
            onClick={() => {
              if (suggested) form.setFieldValue("region", suggested);
            }}
          >
            Use timezone defaults
          </Button>
        </div>
        <Typography.Text type="secondary">
          {suggested
            ? "Timezone defaults are suggestions. Review the market, language and currency before saving. Changing timezone alone keeps your choices."
            : "No market defaults are available for this timezone. Choose the market, language and currency explicitly."}
        </Typography.Text>
      </Flex>
      <Form.Item
        name={["region", "countryCode"]}
        label="Target market"
        rules={[
          {
            required: Boolean(customRegion),
            message: "Choose a target market.",
          },
        ]}
      >
        <Select
          disabled={!customRegion || submitting}
          placeholder="Choose a country"
          showSearch={{ optionFilterProp: "label" }}
          options={countryOptions}
        />
      </Form.Item>
      <Form.Item
        name={["region", "language"]}
        label="Response language"
        extra="Use a language tag such as en-GB, nl-NL or de-DE."
        rules={[
          {
            required: Boolean(customRegion),
            whitespace: true,
            message: "Enter a response language.",
          },
          {
            validator: async (_, value: string) => {
              if (!customRegion || !value) return;
              try {
                const locale = new Intl.Locale(value.trim());
                if (locale.language === "und") throw new Error();
              } catch {
                throw new Error("Enter a valid language tag, such as en-GB.");
              }
            },
          },
        ]}
      >
        <Input
          aria-label="Response language"
          disabled={!customRegion || submitting}
          maxLength={40}
          placeholder="en-GB"
        />
      </Form.Item>
      <Form.Item
        name={["region", "currency"]}
        label="Preferred currency"
        rules={[
          { required: Boolean(customRegion), message: "Choose a currency." },
        ]}
      >
        <Select
          disabled={!customRegion || submitting}
          placeholder="Choose a currency"
          showSearch={{ optionFilterProp: "label" }}
          options={currencyCodes.map((value) => ({ value, label: value }))}
        />
      </Form.Item>
      <Typography.Title level={5}>Project prompts</Typography.Title>
      <Typography.Paragraph type="secondary">
        Save up to 10 prompts for new runs and scheduled runs. Individual runs
        can use a separate list.
      </Typography.Paragraph>
      <PromptFields optional disabled={submitting} />
      {error && (
        <Alert
          type="error"
          showIcon
          title={
            project
              ? "Project could not be saved"
              : "Project could not be created"
          }
          description={error}
          style={{ marginBottom: token.margin }}
        />
      )}
      <Flex
        justify="end"
        gap={token.marginSM}
        style={{ marginTop: token.marginLG }}
      >
        <Button onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
        <Button
          type="primary"
          htmlType="submit"
          loading={submitting}
          aria-label={project ? "Save project" : "Create project"}
        >
          {project ? "Save project" : "Create project"}
        </Button>
      </Flex>
    </Form>
  );
}
