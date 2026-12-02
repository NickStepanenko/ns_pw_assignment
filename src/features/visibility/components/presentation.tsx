import { Tag, theme, Typography } from "antd";
import type { ProviderId, RunSummary } from "../types";
import { PROVIDER_LABELS } from "../types";

export function ProviderTag({ provider }: { provider: ProviderId }) {
  const { token } = theme.useToken();
  const colors: Record<ProviderId, string> = {
    chatgpt: token.colorSuccessText,
    claude: token.colorWarningText,
    gemini: token.colorPrimaryText,
    perplexity: token.colorInfoText,
  };
  return <Tag color={colors[provider]}>{PROVIDER_LABELS[provider]}</Tag>;
}

export function StatusTag({ status }: { status: RunSummary["status"] }) {
  const colors = {
    queued: "default",
    running: "processing",
    completed: "success",
    partial: "warning",
    failed: "error",
  } as const;
  return (
    <Tag color={colors[status]}>
      {status.charAt(0).toUpperCase() + status.slice(1)}
    </Tag>
  );
}

export function SafeLink({
  url,
  children,
}: {
  url: string;
  children?: React.ReactNode;
}) {
  let valid = false;
  try {
    const parsed = new URL(url);
    valid = parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    valid = false;
  }
  if (!valid) {
    return <Typography.Text>{children ?? url}</Typography.Text>;
  }
  return (
    <Typography.Link href={url} target="_blank" rel="noopener noreferrer">
      {children ?? url}
    </Typography.Link>
  );
}

export function formatDuration(milliseconds: number | null) {
  if (milliseconds === null) return "Unavailable";
  const seconds = milliseconds / 1000;
  return seconds < 60
    ? `${seconds.toFixed(1)}s`
    : `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
}

export function formatNumber(value: number | null) {
  return value === null ? "Unavailable" : value.toLocaleString();
}

export function sumKnown(values: (number | null)[]) {
  return values.length && values.every((value) => value !== null)
    ? values.reduce<number>((sum, value) => sum + (value ?? 0), 0)
    : null;
}
