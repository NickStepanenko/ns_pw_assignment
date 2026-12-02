import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createGoogleVertex } from "@ai-sdk/google-vertex";
import { createGoogleVertexAnthropic } from "@ai-sdk/google-vertex/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createPerplexity } from "@ai-sdk/perplexity";
import { GoogleAuth } from "google-auth-library";
import {
  APICallError,
  experimental_cancelBatch as cancelBatch,
  experimental_getBatchResults as getBatchResults,
  experimental_getBatchStatus as getBatchStatus,
  experimental_startBatch as startBatch,
  generateText,
  type Experimental_BatchProvider,
  type Experimental_BatchReference,
  type LanguageModel,
  type ToolSet,
} from "ai";
import {
  PROVIDERS,
  type ProviderCapability,
  type ProviderId,
  type ProviderResponse,
  type Usage,
} from "./types";

import { createVertexBatchProvider } from "./vertex-batch";

class ConfigurationError extends Error {}

const emptyUsage = (): Usage => ({
  inputTokens: null,
  outputTokens: null,
  totalTokens: null,
  estimatedCost: null,
});

function configuredNumber(name: string): number | null {
  const value = process.env[name]?.trim();
  if (!value) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function timeoutMs(name: string, fallback: number) {
  return Math.min(
    Math.max(configuredNumber(name) ?? fallback, 1_000),
    3_600_000,
  );
}

export function normalizeUsage(
  usage: { inputTokens?: number; outputTokens?: number; totalTokens?: number },
  prefix: string,
): Usage {
  const inputTokens = usage.inputTokens ?? null;
  const outputTokens = usage.outputTokens ?? null;
  const inputRate = configuredNumber(`${prefix}_INPUT_USD_PER_MILLION`);
  const outputRate = configuredNumber(`${prefix}_OUTPUT_USD_PER_MILLION`);
  return {
    inputTokens,
    outputTokens,
    totalTokens:
      usage.totalTokens ??
      (inputTokens !== null && outputTokens !== null
        ? inputTokens + outputTokens
        : null),
    estimatedCost:
      inputTokens !== null &&
      outputTokens !== null &&
      inputRate !== null &&
      outputRate !== null
        ? (inputTokens * inputRate + outputTokens * outputRate) / 1_000_000
        : null,
  };
}

function modelId(provider: ProviderId) {
  const defaults: Record<ProviderId, string> = {
    chatgpt: "gpt-6-luna",
    claude: "claude-sonnet-4-5@20250929",
    gemini: "gemini-2.5-flash",
    perplexity: "low",
  };
  return (
    process.env[`${provider.toUpperCase()}_MODEL`]?.trim() || defaults[provider]
  );
}

function usesDirectOpenAI() {
  const route = process.env.CHATGPT_ROUTE || "auto";
  return (
    route === "openai" ||
    (route === "auto" &&
      !(
        process.env.VERTEX_OPENAI_ENABLED === "true" &&
        process.env.GOOGLE_VERTEX_PROJECT?.trim()
      ))
  );
}

export function getProviderCapabilities(): ProviderCapability[] {
  const vertexConfigured = Boolean(
    process.env.GOOGLE_VERTEX_PROJECT?.trim() &&
    process.env.GOOGLE_VERTEX_LOCATION?.trim(),
  );
  const directOpenAI = usesDirectOpenAI();
  return PROVIDERS.map((id) => {
    const base = { id, model: modelId(id) };
    switch (id) {
      case "chatgpt":
        return {
          ...base,
          configured: directOpenAI
            ? Boolean(process.env.OPENAI_API_KEY?.trim())
            : vertexConfigured && process.env.VERTEX_OPENAI_ENABLED === "true",
          route: directOpenAI
            ? "OpenAI direct"
            : "Vertex AI · OpenAI private preview",
          search: directOpenAI,
          batch: directOpenAI,
          note: directOpenAI
            ? "Native web search; asynchronous native batches when BATCH_MODE=auto."
            : "Requires approved Google Cloud OpenAI access and ADC. Hosted search and batch are unavailable on this route.",
        };
      case "claude":
        return {
          ...base,
          configured: vertexConfigured,
          route: "Vertex AI · Anthropic",
          search: true,
          batch: Boolean(process.env.VERTEX_BATCH_BUCKET?.trim()),
          note: "Web search enabled. Native Vertex batches require VERTEX_BATCH_BUCKET and a regional VERTEX_BATCH_LOCATION; otherwise independent online requests.",
        };
      case "gemini":
        return {
          ...base,
          configured: vertexConfigured,
          route: "Vertex AI · Google",
          search: true,
          batch: Boolean(process.env.VERTEX_BATCH_BUCKET?.trim()),
          note: "Google Search grounding enabled. Native Vertex batches use VERTEX_BATCH_BUCKET when configured; otherwise independent online requests.",
        };
      case "perplexity":
        return {
          ...base,
          configured:
            process.env.PERPLEXITY_ENABLED !== "false" &&
            Boolean(process.env.PERPLEXITY_API_KEY?.trim()),
          route: "Perplexity Agent API · direct opt-in",
          search: true,
          batch: false,
          note: "Direct Agent API with native web search; no Vertex route is configured. Set PERPLEXITY_ENABLED=false to disable.",
        };
    }
  });
}

type ResolvedProvider = {
  model: LanguageModel;
  tools?: ToolSet;
  batchProvider?: Experimental_BatchProvider;
};
type ExecutionOptions = {
  resolve?: (provider: ProviderId) => Promise<ResolvedProvider>;
  onBatchStarted?: (reference: {
    provider: ProviderId;
    jobId: string;
    route: string;
  }) => Promise<void>;
};

async function openAIProvider() {
  if (usesDirectOpenAI()) {
    if (!process.env.OPENAI_API_KEY?.trim())
      throw new ConfigurationError(
        "Set OPENAI_API_KEY for the selected direct OpenAI route.",
      );
    return createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }
  if (
    process.env.CHATGPT_ROUTE &&
    !["vertex", "auto"].includes(process.env.CHATGPT_ROUTE)
  )
    throw new ConfigurationError(
      "CHATGPT_ROUTE must be auto, vertex, or openai.",
    );
  if (
    process.env.VERTEX_OPENAI_ENABLED !== "true" ||
    !process.env.GOOGLE_VERTEX_PROJECT?.trim()
  ) {
    throw new ConfigurationError(
      "Configure GOOGLE_VERTEX_PROJECT and set VERTEX_OPENAI_ENABLED=true after obtaining Google Cloud OpenAI preview access, or explicitly select CHATGPT_ROUTE=openai.",
    );
  }
  const project = process.env.GOOGLE_VERTEX_PROJECT;
  const auth = new GoogleAuth({
    scopes: ["https://www.googleapis.com/auth/cloud-platform"],
  });
  return createOpenAI({
    baseURL: `https://aiplatform.googleapis.com/v1/projects/${encodeURIComponent(project)}/locations/global/publishers/openai/v1`,
    apiKey: async () => {
      const token = await auth.getAccessToken();
      if (!token)
        throw new ConfigurationError(
          "Google Application Default Credentials could not supply an access token.",
        );
      return token;
    },
  });
}

export async function getAnalysisModel(): Promise<{
  model: LanguageModel;
  modelId: string;
}> {
  const provider = await openAIProvider();
  const id = process.env.ANALYSIS_MODEL?.trim() || modelId("chatgpt");
  return { model: provider(id), modelId: id };
}

function vertexBatch(provider: "gemini" | "claude") {
  const bucket = process.env.VERTEX_BATCH_BUCKET?.trim();
  if (!bucket || process.env.BATCH_MODE === "off") return undefined;
  const location =
    process.env.VERTEX_BATCH_LOCATION?.trim() ||
    process.env.GOOGLE_VERTEX_LOCATION ||
    "global";
  if (provider === "claude" && location === "global")
    throw new ConfigurationError(
      "Claude batches require a regional VERTEX_BATCH_LOCATION, such as an enabled Claude region.",
    );
  return createVertexBatchProvider({
    provider,
    bucket,
    project: process.env.GOOGLE_VERTEX_PROJECT!,
    location,
  });
}

async function resolveProvider(
  provider: ProviderId,
): Promise<ResolvedProvider> {
  const capability = getProviderCapabilities().find(
    (item) => item.id === provider,
  )!;
  if (!capability.configured)
    throw new ConfigurationError(
      `${capability.route} is not configured. ${capability.note}`,
    );
  const id = modelId(provider);
  if (provider === "chatgpt") {
    const openai = await openAIProvider();
    return usesDirectOpenAI()
      ? {
          model: openai(id),
          tools: { web_search: openai.tools.webSearch({}) },
          batchProvider: openai,
        }
      : { model: openai(id) };
  }
  const settings = {
    project: process.env.GOOGLE_VERTEX_PROJECT,
    location: process.env.GOOGLE_VERTEX_LOCATION,
  };
  if (provider === "gemini") {
    const vertex = createGoogleVertex(settings);
    return {
      model: vertex(id),
      tools: { google_search: vertex.tools.googleSearch({}) },
      batchProvider: vertexBatch(provider),
    };
  }
  if (provider === "claude") {
    const vertex = createGoogleVertexAnthropic(settings);
    return {
      model: vertex(id),
      tools: { web_search: vertex.tools.webSearch_20250305({ maxUses: 5 }) },
      batchProvider: vertexBatch(provider),
    };
  }
  const perplexity = createPerplexity({
    apiKey: process.env.PERPLEXITY_API_KEY,
  });
  return { model: perplexity(id) };
}

function safeError(error: unknown): string {
  if (error instanceof ConfigurationError) return error.message;
  if (
    error instanceof Error &&
    (error.name === "AbortError" || error.name === "TimeoutError")
  )
    return "The provider request timed out. Check the provider status and configured timeout.";
  if (APICallError.isInstance(error)) {
    if (error.statusCode === 401 || error.statusCode === 403)
      return "Provider access was denied. Check credentials, project permissions, and model access.";
    if (error.statusCode === 429)
      return "The provider rate limit or quota was reached. Retry after checking your account quota.";
    return `The provider rejected the request${error.statusCode ? ` (HTTP ${error.statusCode})` : ""}. Check model, region, and tool support.`;
  }
  return "The provider request failed. Check credentials, model availability, and network access. Other provider responses are retained.";
}

function citationsFrom(
  sources: ReadonlyArray<{ sourceType?: string; url?: string }>,
  text: string,
) {
  const candidates = [
    ...sources
      .filter((source) => source.sourceType === "url")
      .map((source) => source.url),
    ...Array.from(
      text.matchAll(/\]\((https?:\/\/[^\s)]+)\)/g),
      (match) => match[1],
    ),
  ];
  const urls = new Set<string>();
  for (const candidate of candidates) {
    if (!candidate || candidate.length > 2048) continue;
    try {
      const url = new URL(candidate);
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password
      )
        continue;
      url.hash = "";
      urls.add(url.href);
    } catch {
      /* Invalid citations cannot become fetch targets. */
    }
  }
  return [...urls];
}

function responseBase(
  provider: ProviderId,
  prompt: string,
  id = randomUUID(),
): ProviderResponse {
  return {
    id,
    provider,
    prompt,
    model: modelId(provider),
    status: "failed",
    text: "",
    citations: [],
    durationMs: 0,
    usage: emptyUsage(),
    error: null,
    searchEnabled: getProviderCapabilities().find(
      (item) => item.id === provider,
    )!.search,
  };
}

export async function executeProvider(
  provider: ProviderId,
  prompt: string,
  options: ExecutionOptions = {},
): Promise<ProviderResponse> {
  const started = Date.now();
  const response = responseBase(provider, prompt);
  try {
    const resolved = await (options.resolve ?? resolveProvider)(provider);
    const result = await generateText({
      model: resolved.model,
      prompt,
      tools: resolved.tools,
      maxOutputTokens: 4096,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(
        timeoutMs("PROVIDER_TIMEOUT_MS", 120_000),
      ),
      providerOptions:
        provider === "chatgpt"
          ? { openai: { store: false } }
          : provider === "perplexity"
            ? { perplexity: { tools: [{ type: "web_search" }], max_steps: 5 } }
            : undefined,
    });
    const usage = normalizeUsage(result.totalUsage, provider.toUpperCase());
    const reportedCost = result.providerMetadata?.perplexity?.cost;
    if (
      reportedCost &&
      typeof reportedCost === "object" &&
      "totalCost" in reportedCost &&
      "currency" in reportedCost &&
      typeof reportedCost.totalCost === "number" &&
      reportedCost.currency === "USD"
    )
      usage.estimatedCost = reportedCost.totalCost;
    return {
      ...response,
      status: "succeeded",
      text: result.text,
      citations: citationsFrom(result.sources, result.text),
      usage,
      durationMs: Date.now() - started,
    };
  } catch (error) {
    return {
      ...response,
      error: safeError(error),
      durationMs: Date.now() - started,
    };
  }
}

export async function executeProviderPrompts(
  provider: ProviderId,
  prompts: string[],
  onResponse?: (response: ProviderResponse) => Promise<void>,
  options: ExecutionOptions = {},
): Promise<ProviderResponse[]> {
  if (!prompts.length) return [];
  const capability = getProviderCapabilities().find(
    (item) => item.id === provider,
  )!;
  if (
    capability.batch &&
    capability.configured &&
    prompts.length > 1 &&
    process.env.BATCH_MODE !== "off"
  ) {
    return executeNativeBatch(provider, prompts, onResponse, options);
  }
  // Sequential requests within each provider bound concurrent API work to the selected provider count.
  const responses: ProviderResponse[] = [];
  for (const prompt of prompts) {
    const response = await executeProvider(provider, prompt, options);
    responses.push(response);
    await onResponse?.(response);
  }
  return responses;
}

async function executeNativeBatch(
  provider: ProviderId,
  prompts: string[],
  onResponse: ((response: ProviderResponse) => Promise<void>) | undefined,
  options: ExecutionOptions,
) {
  const started = Date.now();
  const requests = prompts.map((prompt) => responseBase(provider, prompt));
  const received = new Map<string, ProviderResponse>();
  const deadlineMs = timeoutMs("BATCH_TIMEOUT_MS", 600_000);
  let reference: Experimental_BatchReference | undefined;
  let batchProvider: Experimental_BatchProvider | undefined;
  async function collectAvailable() {
    if (!reference || !batchProvider) return;
    for await (const item of getBatchResults({
      provider: batchProvider,
      batch: reference,
      abortSignal: AbortSignal.timeout(30_000),
    })) {
      const request = requests.find((entry) => entry.id === item.id);
      if (!request || received.has(item.id)) continue;
      let response = { ...request, durationMs: Date.now() - started };
      if (item.type === "text" && item.status === "succeeded") {
        response = {
          ...response,
          status: "succeeded",
          text: item.text,
          citations: citationsFrom(
            item.content.filter((part) => part.type === "source"),
            item.text,
          ),
          usage: normalizeUsage(
            item.usage ?? {},
            `${provider.toUpperCase()}_BATCH`,
          ),
        };
      } else {
        response.error =
          "This request failed or expired within the native batch. Other batch responses are retained.";
      }
      received.set(response.id, response);
      await onResponse?.(response);
    }
  }
  let failure: string | null = null;
  try {
    const resolved = await (options.resolve ?? resolveProvider)(provider);
    batchProvider = resolved.batchProvider;
    if (!batchProvider)
      throw new ConfigurationError(
        "The selected route does not expose a native batch API.",
      );
    const batch = await startBatch({
      provider: batchProvider,
      requests: requests.map((request) => ({
        id: request.id,
        type: "text" as const,
        model: request.model,
        prompt: request.prompt,
        maxOutputTokens: 4096,
        tools: resolved.tools,
        providerOptions: { openai: { store: false } },
      })),
      abortSignal: AbortSignal.timeout(30_000),
    });
    reference = batch;
    await options.onBatchStarted?.({
      provider,
      jobId: batch.id,
      route: getProviderCapabilities().find((item) => item.id === provider)!
        .route,
    });
    let status = batch.status;
    while (status === "pending") {
      if (Date.now() - started >= deadlineMs) {
        await cancelBatch({
          provider: batchProvider,
          batch,
          abortSignal: AbortSignal.timeout(10_000),
        }).catch(() => undefined);
        throw new ConfigurationError(
          `Native batch ${batch.id} exceeded BATCH_TIMEOUT_MS; cancellation was requested. Available completed responses are retained. No online retry was submitted; check the provider console for remaining billable work.`,
        );
      }
      await delay(
        Math.min(5_000, Math.max(100, deadlineMs - (Date.now() - started))),
      );
      status = (
        await getBatchStatus({
          provider: batchProvider,
          batch,
          abortSignal: AbortSignal.timeout(30_000),
        })
      ).status;
    }
    await collectAvailable();
  } catch (error) {
    failure = safeError(error);
    // Vertex exports completed rows even for cancelled jobs. Other providers may
    // expose partial output files; salvage them without resubmitting any request.
    await collectAvailable().catch(() => undefined);
  }
  for (const request of requests) {
    if (received.has(request.id)) continue;
    const response = {
      ...request,
      durationMs: Date.now() - started,
      error:
        failure ??
        `Native batch ${reference?.id ?? ""} returned no result for this prompt.`,
    };
    received.set(response.id, response);
    await onResponse?.(response);
  }
  return requests.map((request) => received.get(request.id)!);
}
