export const PROVIDERS = ["chatgpt", "claude", "gemini", "perplexity"] as const;
export type ProviderId = (typeof PROVIDERS)[number];
export const PROVIDER_LABELS: Record<ProviderId, string> = {
  chatgpt: "ChatGPT",
  claude: "Claude",
  gemini: "Gemini",
  perplexity: "Perplexity",
};
export type RunRegion = {
  countryCode: string;
  language: string;
  currency: string;
  timeZone: string;
};
export type RunInput = {
  brandName: string;
  brandUrl: string;
  prompts: string[];
  providers: ProviderId[];
  region?: RunRegion | null;
  competitorBrands?: string[];
};
export type NewRunInput = Pick<RunInput, "prompts" | "providers"> & {
  projectId: string;
};
export type Project = {
  id: string;
  brandName: string;
  brandUrl: string;
  description: string;
  prompts: string[];
  createdAt: string;
  archivedAt: string | null;
  runCount: number;
  region?: RunRegion | null;
  scheduleTimeZone?: string | null;
  competitorBrands?: string[];
};
export type ScheduleInput = {
  enabled: boolean;
  frequency: "daily" | "weekly" | "monthly";
  time: string;
  timeZone: string;
  weekday: number | null;
  monthDay: number | null;
  providers: ProviderId[];
};
export type ProjectSchedule = ScheduleInput & {
  id: string;
  projectId: string;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastRunId: string | null;
  lastSkippedAt: string | null;
  lastSkipReason: string | null;
};
export type BrandMention = {
  kind: "name" | "website";
  text: string;
  start: number;
  end: number;
  url?: string;
};
export type BrandMentions = {
  nameCount: number;
  websiteCount: number;
  total: number;
  matches: BrandMention[];
};
export type CompetitorMentions = {
  total: number;
  brands: {
    brandName: string;
    total: number;
    matches: Pick<BrandMention, "text" | "start" | "end">[];
  }[];
};
export type Usage = {
  inputTokens: number | null;
  outputTokens: number | null;
  // Both are components of outputTokens, not additional billable tokens.
  textOutputTokens?: number | null;
  reasoningTokens?: number | null;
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
  // Absent on historical responses whose provider completion reason was not saved.
  completion?: {
    status: "complete" | "incomplete";
    finishReason: string;
    rawFinishReason?: string;
    maxOutputTokens: number;
  };
  searchEnabled: boolean;
  brandMentions?: BrandMentions;
  competitorMentions?: CompetitorMentions;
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
  depth?: 0 | 1;
  discoveredFrom?: string[];
  capture?: {
    method: "server-html";
    requestedLanguage: string | null;
    contentLanguage: string | null;
    htmlLanguage: string | null;
    finalUrl: string;
  };
  localizedLinks?: { language: string; url: string }[];
};
export type Verdict = "Supports" | "Contradicts" | "Mixed" | "Nothing relevant";
type ClaimEvidence = {
  url: string;
  quote: string;
  verdict: Verdict;
  verified: boolean;
  reason?: string;
};
type ClaimMention = {
  responseId: string;
  provider: ProviderId;
  prompt: string;
  quote: string;
  citedUrl: string | null;
};
export type RegionalPricingAssessment = {
  status: "verified" | "incomplete" | "not-applicable";
  reason: string;
  evidence: ClaimEvidence[];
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
  regionalPricing?: RegionalPricingAssessment;
  providerAssessments?: {
    provider: ProviderId;
    outcome: Claim["outcome"];
    verdict: Verdict;
    evidence: Claim["evidence"];
    regionalPricing?: RegionalPricingAssessment;
  }[];
};
export type ProviderAssessment = {
  provider: ProviderId;
  outcome: Claim["outcome"] | null;
  verdict: Verdict | null;
  claimCount: number;
  status: "analysed" | "no-claims" | "incomplete" | "not-analysed";
  outcomeCounts: Record<Claim["outcome"], number>;
  verdictCounts: Record<Verdict, number>;
};
type Recommendation = {
  kind?: "website-correction" | "investigation";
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
  disposition?: "out-of-scope";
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
  providerAssessments?: ProviderAssessment[];
};
export type AnalysisStep = {
  stage: "claim-extraction" | "evidence-review";
  responseId?: string;
  provider?: ProviderId;
  batchIndex?: number;
  batchCount?: number;
  claimCount?: number;
  startedAt: string;
  durationMs: number;
  status: "succeeded" | "failed";
  usage: Usage;
  error?: string;
};
export type AnalysisExecution = {
  id: string;
  status: "queued" | "running" | "completed" | "partial" | "failed";
  includeInternalLinks: boolean;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  durationMs: number | null;
  fetchDurationMs: number | null;
  analysisDurationMs: number | null;
  usage: Usage;
  model: string | null;
  error: string | null;
  pageCount: number;
  successfulPageCount: number;
  events: AnalysisStep[];
};
export type RunSummary = {
  id: string;
  projectId?: string;
  scheduleId?: string | null;
  scheduledFor?: string | null;
  analysisStatus?: "queued" | "running" | null;
  brandName: string;
  brandUrl: string;
  region?: RunRegion | null;
  competitorBrands?: string[];
  createdAt: string;
  status: "queued" | "running" | "completed" | "partial" | "failed";
  providers: ProviderId[];
  prompts: string[];
};
export type RunDetail = RunSummary & {
  analysisExecutions?: AnalysisExecution[];
  selectedExecutionId?: string | null;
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
