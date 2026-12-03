export const PROVIDERS = ["chatgpt", "claude", "gemini", "perplexity"] as const;
export type ProviderId = (typeof PROVIDERS)[number];
export const PROVIDER_LABELS: Record<ProviderId, string> = {
  chatgpt: "ChatGPT",
  claude: "Claude",
  gemini: "Gemini",
  perplexity: "Perplexity",
};
export type RunInput = {
  brandName: string;
  brandUrl: string;
  prompts: string[];
  providers: ProviderId[];
};
export type Usage = {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  estimatedCost: number | null;
  cachedInputTokens?: number | null;
  cacheWriteInputTokens?: number | null;
  costSource?: "provider" | "configured" | "catalog";
  costNote?: string;
};
export type ProviderSource = {
  id: string;
  url: string;
  title?: string;
  // Present only when the provider exposes a known inline reference format.
  marker?: string;
};
export type ProviderResponse = {
  id: string;
  provider: ProviderId;
  prompt: string;
  model: string;
  status: "succeeded" | "failed";
  text: string;
  citations: string[];
  // Keep the original source identities, including external reference metadata.
  // Only same-origin URLs enter citations, page fetching and evidence analysis.
  sources?: ProviderSource[];
  durationMs: number;
  usage: Usage;
  error: string | null;
  searchEnabled: boolean;
};
export type PageSnapshot = {
  url: string;
  fetchedAt: string;
  status: "succeeded" | "failed";
  error: string | null;
  title: string;
  description: string;
  headings: { level: number; text: string }[];
  text: string;
  structuredData: unknown[];
  canonicalUrl: string | null;
  openGraph: Record<string, string>;
  descriptions: string[];
  internalLinks: string[];
  robots: string[];
};
export type Verdict = "Supports" | "Contradicts" | "Mixed" | "Nothing relevant";
type ClaimEvidence = {
  url: string;
  quote: string;
  verdict: Verdict;
  verified: boolean;
};
type ClaimMention = {
  responseId: string;
  provider: ProviderId;
  prompt: string;
  quote: string;
  citedUrl: string | null;
};
export type Claim = {
  id: string;
  text: string;
  mentions: ClaimMention[];
  evidence: ClaimEvidence[];
  outcome: "Confirmed" | "Conflicting" | "Inconclusive";
  verdict: Verdict;
  override: "accurate" | "inaccurate" | null;
  needsUpdateUrls: string[];
};
type Recommendation = {
  priority: "high" | "medium" | "low";
  title: string;
  description: string;
  evidenceUrls: string[];
};
export type IgnoredReference = {
  kind:
    | "claim"
    | "mention"
    | "citation"
    | "evidence"
    | "recommendation"
    | "needs-update";
  reason: string;
  responseId?: string;
  provider?: ProviderId;
  url?: string;
  quote?: string;
  claim?: string;
};
export type ResponseCoverage = {
  responseId: string;
  provider: ProviderId;
  status: "extracted" | "no-claims" | "incomplete";
  claimCount: number;
  reason?: string;
};
export type Analysis = {
  summary: string;
  recommendations: Recommendation[];
  claims: Claim[];
  usage: Usage;
  model: string;
  error: string | null;
  ignoredReferences?: IgnoredReference[];
  responseCoverage?: ResponseCoverage[];
};
export type RunSummary = {
  id: string;
  brandName: string;
  brandUrl: string;
  createdAt: string;
  status: "queued" | "running" | "completed" | "partial" | "failed";
  providers: ProviderId[];
  prompts: string[];
};
export type RunDetail = RunSummary & {
  batchJobs?: { provider: ProviderId; jobId: string; route: string }[];
  providerDurationsMs: Partial<Record<ProviderId, number>>;
  responses: ProviderResponse[];
  snapshots: PageSnapshot[];
  analysis: Analysis | null;
  error: string | null;
};
export type ProviderCapability = {
  id: ProviderId;
  configured: boolean;
  route: string;
  model: string;
  search: boolean;
  batch: boolean;
  note: string;
};
