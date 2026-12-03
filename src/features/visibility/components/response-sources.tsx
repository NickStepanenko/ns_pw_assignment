import { Collapse, Flex, Space, Tag, theme, Typography } from "antd";
import type { ProviderResponse } from "../types";
import { isBrandUrl } from "../website-urls";
import { SafeLink } from "./presentation";
import styles from "@/app/page.module.css";

export function ResponseSources({
  response,
  brandUrl,
}: {
  response: ProviderResponse;
  brandUrl: string;
}) {
  const { token } = theme.useToken();
  const sources = [
    ...new Map(
      (response.sources ?? []).map((source) => [
        JSON.stringify([source.id, source.url, source.title, source.marker]),
        source,
      ]),
    ),
  ];
  const legacyUrls = [...new Set(response.citations)].filter((url) =>
    isBrandUrl(url, brandUrl),
  );

  return (
    <Flex vertical gap={token.marginSM}>
      {sources.length === 0 ? (
        <>
          <Typography.Text type="secondary">
            {response.sources === undefined
              ? "Source mappings were not recorded for this saved response. Inline reference markers cannot be resolved."
              : "No source mappings were returned for this response. Unknown reference markers remain plain text."}
          </Typography.Text>
          {legacyUrls.length > 0 && (
            <Space orientation="vertical">
              <Typography.Text strong>Cited sources</Typography.Text>
              {legacyUrls.map((url) => (
                <SafeLink key={url} url={url} />
              ))}
            </Space>
          )}
        </>
      ) : (
        <Collapse
          size="small"
          items={[
            {
              key: "sources",
              label: `Reported sources (${sources.length})`,
              children: (
                <Flex vertical gap={token.margin}>
                  <Typography.Paragraph type="secondary" style={{ margin: 0 }}>
                    Provider sources may include retrieved pages that were not
                    cited in the response. Only references to the brand’s
                    website are eligible for analysis. Unknown, ambiguous, and
                    outside-origin markers remain plain text.
                  </Typography.Paragraph>
                  {sources.map(([key, source]) => {
                    const eligible = isBrandUrl(source.url, brandUrl);
                    return (
                      <Flex key={key} vertical gap={token.marginXXS}>
                        <Space wrap size={token.marginXS}>
                          <Typography.Text code>ID {source.id}</Typography.Text>
                          {source.marker && (
                            <Typography.Text code>
                              {source.marker}
                            </Typography.Text>
                          )}
                          <Tag color={eligible ? "success" : "default"}>
                            {eligible
                              ? "Brand website"
                              : "Ignored: outside brand origin"}
                          </Tag>
                        </Space>
                        {source.title && (
                          <Typography.Text strong>
                            {source.title}
                          </Typography.Text>
                        )}
                        <div className={styles.wrapAnywhere}>
                          {eligible ? (
                            <SafeLink url={source.url} />
                          ) : (
                            <Typography.Text type="secondary">
                              {source.url}
                            </Typography.Text>
                          )}
                        </div>
                      </Flex>
                    );
                  })}
                </Flex>
              ),
            },
          ]}
        />
      )}
    </Flex>
  );
}
