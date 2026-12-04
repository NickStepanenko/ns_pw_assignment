import { InfoCircleOutlined } from "@ant-design/icons";
import { Collapse, Flex, Space, Tag, theme, Typography } from "antd";
import type { RunDetail } from "../types";
import { ProviderTag } from "./presentation";
import { getProviderCoverage } from "../response-coverage";
import {
  getRegionalPricingSummary,
  isPricingText,
  refreshRegionalPricingNotice,
} from "../regional-pricing";
import styles from "@/app/page.module.css";

export function RunNotices({ run }: { run: RunDetail }) {
  const { token } = theme.useToken();
  const messages = [
    ...new Set(
      [run.error, run.analysis?.error]
        .map((value) => refreshRegionalPricingNotice(value, null))
        .filter((value): value is string => Boolean(value)),
    ),
  ];
  const ignored = [
    ...new Map(
      (run.analysis?.ignoredReferences ?? []).map((reference) => [
        JSON.stringify(reference),
        reference,
      ]),
    ).entries(),
  ];
  const incomplete = (run.analysis?.responseCoverage ?? []).filter(
    (coverage) => coverage.status === "incomplete",
  );
  const providerCoverage = [
    ...new Set(incomplete.map((item) => item.provider)),
  ].map((provider) => ({
    provider,
    ...getProviderCoverage(run.analysis, provider),
  }));
  const regionalPricing = getRegionalPricingSummary(
    run.analysis?.claims ?? [],
    run.region,
    run.prompts.some(isPricingText),
    run.providers,
  );
  const regionalWarning =
    Boolean(run.analysis) && regionalPricing.status === "incomplete";
  if (
    !messages.length &&
    !ignored.length &&
    !incomplete.length &&
    !regionalWarning
  )
    return null;
  return (
    <Collapse
      size="small"
      items={[
        {
          key: "notices",
          label: (
            <Space wrap size="small">
              <InfoCircleOutlined style={{ color: token.colorWarningText }} />
              <Typography.Text>Run notices</Typography.Text>
              {regionalWarning && (
                <Tag color="warning">Local pricing unverified</Tag>
              )}
              {ignored.length > 0 && (
                <Tag>{ignored.length} ignored references</Tag>
              )}
              {incomplete.length > 0 && (
                <Tag color="warning">
                  {incomplete.length}{" "}
                  {incomplete.length === 1 ? "response" : "responses"} with
                  coverage gaps
                </Tag>
              )}
            </Space>
          ),
          children: (
            <Flex vertical gap={token.margin}>
              {regionalWarning && (
                <Typography.Paragraph style={{ margin: 0 }}>
                  {regionalPricing.reason} Factual scores are unchanged.
                </Typography.Paragraph>
              )}
              {messages.map((message) => (
                <Typography.Paragraph key={message} style={{ margin: 0 }}>
                  {message}
                </Typography.Paragraph>
              ))}
              {providerCoverage.map((coverage) => (
                <Flex key={coverage.provider} vertical gap={token.marginXXS}>
                  <div>
                    <ProviderTag provider={coverage.provider} />
                  </div>
                  <Typography.Text>{coverage.explanation}</Typography.Text>
                  {coverage.reasons.map((reason) => (
                    <Typography.Text key={reason} type="secondary">
                      {reason}
                    </Typography.Text>
                  ))}
                </Flex>
              ))}
              {ignored.length > 0 ? (
                <>
                  <Typography.Text strong>Ignored references</Typography.Text>
                  <Typography.Text type="secondary">
                    These references were excluded from evidence or claim
                    scoring. The original provider responses remain available.
                  </Typography.Text>
                  {ignored.map(([key, reference]) => (
                    <Flex
                      key={key}
                      vertical
                      gap={token.marginXS}
                      style={{
                        borderInlineStart: `${token.lineWidthBold}px solid ${token.colorBorder}`,
                        paddingInlineStart: token.paddingSM,
                      }}
                    >
                      <Space wrap>
                        {reference.provider && (
                          <ProviderTag provider={reference.provider} />
                        )}
                        <Tag>{reference.kind}</Tag>
                      </Space>
                      <Typography.Text>{reference.reason}</Typography.Text>
                      {reference.claim && (
                        <Typography.Text strong>
                          {reference.claim}
                        </Typography.Text>
                      )}
                      {reference.url && (
                        <Typography.Text
                          className={styles.wrapAnywhere}
                          type="secondary"
                        >
                          {reference.url}
                        </Typography.Text>
                      )}
                      {reference.quote && (
                        <blockquote className={styles.quote}>
                          “{reference.quote}”
                        </blockquote>
                      )}
                    </Flex>
                  ))}
                </>
              ) : (
                messages.some((message) =>
                  /discarded|unverified|references/i.test(message),
                ) && (
                  <Typography.Text type="secondary">
                    This saved analysis did not include individual
                    ignored-reference details.
                  </Typography.Text>
                )
              )}
            </Flex>
          ),
        },
      ]}
    />
  );
}
