import type { CSSProperties } from "react";
import { theme, Typography } from "antd";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { ProviderSource } from "../types";
import { responseReferencesPlugin } from "../response-references";
import { SafeLink } from "./presentation";
import styles from "@/app/page.module.css";

const components: Components = {
  h1: ({ children }) => (
    <Typography.Title level={3}>{children}</Typography.Title>
  ),
  h2: ({ children }) => (
    <Typography.Title level={4}>{children}</Typography.Title>
  ),
  h3: ({ children }) => (
    <Typography.Title level={5}>{children}</Typography.Title>
  ),
  h4: ({ children }) => (
    <Typography.Title level={5}>{children}</Typography.Title>
  ),
  h5: ({ children }) => (
    <Typography.Title level={5}>{children}</Typography.Title>
  ),
  h6: ({ children }) => (
    <Typography.Title level={5}>{children}</Typography.Title>
  ),
  a: ({ href, children }) => <SafeLink url={href ?? ""}>{children}</SafeLink>,
  // Responses are untrusted: retain image descriptions without loading external
  // assets or enabling raw HTML from the provider output.
  img: ({ alt }) => <Typography.Text italic>{alt}</Typography.Text>,
  table: ({ children }) => (
    <div className={styles.markdownTable}>
      <table>{children}</table>
    </div>
  ),
};

export function ResponseMarkdown({
  text,
  sources,
  brandUrl,
}: {
  text: string;
  sources?: ProviderSource[];
  brandUrl: string;
}) {
  const { token } = theme.useToken();
  const style = {
    color: token.colorText,
    fontSize: token.fontSize,
    lineHeight: token.lineHeight,
    "--markdown-space": `${token.margin}px`,
    "--markdown-small-space": `${token.marginXS}px`,
    "--markdown-indent": `${token.paddingLG}px`,
    "--markdown-border": token.colorBorderSecondary,
    "--markdown-line-width": `${token.lineWidth}px`,
    "--markdown-strong-line-width": `${token.lineWidthBold}px`,
    "--markdown-muted": token.colorTextSecondary,
    "--markdown-background": token.colorFillAlter,
    "--markdown-radius": `${token.borderRadiusSM}px`,
    "--markdown-code-font": token.fontFamilyCode,
  } as CSSProperties;

  return (
    <article
      aria-label="Provider response"
      className={styles.markdown}
      style={style}
    >
      <Markdown
        remarkPlugins={[
          remarkGfm,
          [responseReferencesPlugin, { sources, brandUrl }],
        ]}
        skipHtml
        components={components}
      >
        {text || "No response text."}
      </Markdown>
    </article>
  );
}
