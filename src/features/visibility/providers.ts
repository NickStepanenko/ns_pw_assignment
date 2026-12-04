import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createGoogleVertex } from "@ai-sdk/google-vertex";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createPerplexity } from "@ai-sdk/perplexity";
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
  type ProviderSource,
  type RunRegion,
  type Usage,
} from "./types";

import { createVertexBatchProvider } from "./vertex-batch";
import { estimateStoredUsage } from "./pricing";
import { regionalInstruction } from "./regional-context";

type Source = Awaited<ReturnType<typeof generateText>>["sources"][number];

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
  usage: {
    inputTokens?: number;
    outputTokens?: number;
    outputTokenDetails?: { textTokens?: number; reasoningTokens?: number };
    totalTokens?: number;
    inputTokenDetails?: { cacheReadTokens?: number; cacheWriteTokens?: number };
  },
  prefix: string,
  model = process.env[`${prefix.replace(/_BATCH$/, "")}_MODEL`] ?? "",
): Usage {
  const inputTokens = usage.inputTokens ?? null;
  const outputTokens = usage.outputTokens ?? null;
  return estimateStoredUsage(
    {
      inputTokens,
      outputTokens,
      ...(usage.outputTokenDetails
        ? {
            textOutputTokens: usage.outputTokenDetails.textTokens ?? null,
            reasoningTokens: usage.outputTokenDetails.reasoningTokens ?? null,
          }
        : {}),
      totalTokens:
        usage.totalTokens ??
        (inputTokens !== null && outputTokens !== null
          ? inputTokens + outputTokens
          : null),
      ...(usage.inputTokenDetails
        ? {
            cachedInputTokens: usage.inputTokenDetails.cacheReadTokens ?? null,
            cacheWriteInputTokens:
              usage.inputTokenDetails.cacheWriteTokens ?? null,
          }
        : {}),
      estimatedCost: null,
    },
    prefix,
    model,
    {
      location:
        prefix === "GEMINI_BATCH"
          ? process.env.VERTEX_BATCH_LOCATION ||
            process.env.GOOGLE_VERTEX_LOCATION
          : process.env.GOOGLE_VERTEX_LOCATION,
    },
  );
}

function modelId(provider: ProviderId) {
  const defaults: Record<ProviderId, string> = {
    chatgpt: "gpt-6-luna",
    claude: "claude-sonnet-5-5",
    gemini: "gemini-3.8-flash",
    perplexity: "low",
  };
  return (
    process.env[`${provider.toUpperCase()}_MODEL`]?.trim() || defaults[provider]
  );
}

export function getProviderCapabilities(): ProviderCapability[] {
  const vertexConfigured = Boolean(
    process.env.GOOGLE_VERTEX_PROJECT?.trim() &&
    process.env.GOOGLE_VERTEX_LOCATION?.trim(),
  );
  return PROVIDERS.map((id) => {
    const base = { id, model: modelId(id) };
    switch (id) {
      case "chatgpt":
        return {
          ...base,
          configured: Boolean(process.env.OPENAI_API_KEY?.trim()),
          route: "OpenAI direct",
          search: true,
          batch: true,
          note: "Uses OPENAI_API_KEY. Native web search and asynchronous batches are supported.",
        };
      case "claude":
        return {
          ...base,
          configured: Boolean(process.env.ANTHROPIC_API_KEY?.trim()),
          route: "Anthropic direct",
          search: true,
          batch: true,
          note: "Uses ANTHROPIC_API_KEY. Native web search and Anthropic Message Batches are supported.",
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
  region?: RunRegion | null;
  resolve?: (
    provider: ProviderId,
    region?: RunRegion | null,
  ) => Promise<ResolvedProvider>;
  onBatchStarted?: (reference: {
    provider: ProviderId;
    jobId: string;
    route: string;
  }) => Promise<void>;
};

function openAIProvider() {
  if (!process.env.OPENAI_API_KEY?.trim())
    throw new ConfigurationError(
      "Set OPENAI_API_KEY for ChatGPT and final analysis.",
    );
  return createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
}

export async function getAnalysisModel(): Promise<{
  model: LanguageModel;
  modelId: string;
}> {
  const provider = openAIProvider();
  const id = process.env.ANALYSIS_MODEL?.trim() || modelId("chatgpt");
  return { model: provider(id), modelId: id };
}

function vertexBatch() {
  const bucket = process.env.VERTEX_BATCH_BUCKET?.trim();
  if (!bucket || process.env.BATCH_MODE === "off") return undefined;
  const location =
    process.env.VERTEX_BATCH_LOCATION?.trim() ||
    process.env.GOOGLE_VERTEX_LOCATION ||
    "global";
  return createVertexBatchProvider({
    bucket,
    project: process.env.GOOGLE_VERTEX_PROJECT!,
    location,
  });
}

async function resolveProvider(
  provider: ProviderId,
  region?: RunRegion | null,
): Promise<ResolvedProvider> {
  const capability = getProviderCapabilities().find(
    (item) => item.id === provider,
  )!;
  if (!capability.configured)
    throw new ConfigurationError(
      `${capability.route} is not configured. ${capability.note}`,
    );
  const id = modelId(provider);
  const userLocation = region
    ? {
        type: "approximate" as const,
        country: region.countryCode,
        timezone: region.timeZone,
      }
    : undefined;
  if (provider === "chatgpt") {
    const openai = openAIProvider();
    return {
      model: openai(id),
      tools: { web_search: openai.tools.webSearch({ userLocation }) },
      batchProvider: openai,
    };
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
      batchProvider: vertexBatch(),
    };
  }
  if (provider === "claude") {
    const anthropic = createAnthropic({
      apiKey: process.env.ANTHROPIC_API_KEY,
    });
    return {
      model: anthropic(id),
      tools: {
        web_search: anthropic.tools.webSearch_20250305({
          maxUses: 5,
          userLocation,
        }),
      },
      batchProvider: anthropic,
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

function validatedSourceUrl(candidate: string | undefined) {
  if (!candidate || candidate.length > 2048) return;
  try {
    const url = new URL(candidate);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password
    )
      return;
    return url;
  } catch {
    /* Invalid citations cannot become links or fetch targets. */
  }
}

function sourcesFrom(sources: readonly Source[], provider: ProviderId) {
  const references = new Map<string, ProviderSource>();
  for (const source of sources) {
    if (source.sourceType !== "url") continue;
    const url = validatedSourceUrl(source.url);
    if (
      !url ||
      !source.id ||
      source.id.length > 512 ||
      /\p{Cc}/u.test(source.id)
    )
      continue;
    const resultId = source.providerMetadata?.perplexity?.resultId;
    const reference: ProviderSource = {
      id: source.id,
      url: url.href,
      ...(source.title &&
      source.title.length <= 1024 &&
      !/\p{Cc}/u.test(source.title)
        ? { title: source.title }
        : {}),
      // Only Perplexity's explicit result ID establishes a [web:n] mapping.
      // Other providers' generated source IDs are not inline reference IDs.
      ...(provider === "perplexity" &&
      typeof resultId === "number" &&
      Number.isSafeInteger(resultId) &&
      resultId >= 0
        ? { marker: `[web:${resultId}]` }
        : {}),
    };
    references.set(JSON.stringify(reference), reference);
  }
  return [...references.values()];
}

function perplexitySearchSources(body: unknown): Source[] {
  if (
    !body ||
    typeof body !== "object" ||
    !("output" in body) ||
    !Array.isArray(body.output)
  )
    return [];
  const sources: Source[] = [];
  const output: unknown[] = body.output;
  for (const item of output) {
    if (
      !item ||
      typeof item !== "object" ||
      !("type" in item) ||
      item.type !== "search_results" ||
      !("results" in item) ||
      !Array.isArray(item.results)
    )
      continue;
    const results: unknown[] = item.results;
    for (const result of results) {
      if (
        !result ||
        typeof result !== "object" ||
        !("id" in result) ||
        typeof result.id !== "number" ||
        !Number.isSafeInteger(result.id) ||
        result.id < 0 ||
        !("url" in result) ||
        typeof result.url !== "string"
      )
        continue;
      sources.push({
        type: "source",
        sourceType: "url",
        id: String(result.id),
        url: result.url,
        ...("title" in result && typeof result.title === "string"
          ? { title: result.title }
          : {}),
        providerMetadata: { perplexity: { resultId: result.id } },
      });
    }
  }
  return sources;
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
    const url = validatedSourceUrl(candidate);
    if (!url) continue;
    url.hash = "";
    urls.add(url.href);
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
    sources: [],
    durationMs: 0,
    usage: emptyUsage(),
    error: null,
    searchEnabled: getProviderCapabilities().find(
      (item) => item.id === provider,
    )!.search,
  };
}

function outputTokenLimit(provider: ProviderId) {
  // Reasoning and visible answer tokens share the OpenAI output budget.
  return provider === "chatgpt" ? 16_000 : 4096;
}

function responseCompletion(
  result: { text: string; finishReason: string; rawFinishReason?: string },
  maxOutputTokens: number,
): Pick<ProviderResponse, "status" | "error" | "completion"> {
  let error: string | null = null;
  if (result.finishReason === "length")
    error = `The provider reached the ${maxOutputTokens}-token output limit before completing its answer.`;
  else if (result.finishReason === "content-filter")
    error =
      "The provider's content filter stopped the answer before completion.";
  else if (result.finishReason === "tool-calls")
    error =
      "The provider stopped at a tool request without completing a final answer.";
  else if (result.finishReason !== "stop")
    error = "The provider did not report a completed answer.";
  else if (!result.text.trim())
    error = "The provider returned no final answer text.";
  return {
    status: error ? "failed" : "succeeded",
    error: error
      ? `${error} Available output and token usage were retained. This response is excluded from claim analysis.`
      : null,
    completion: {
      status: error ? "incomplete" : "complete",
      finishReason: result.finishReason,
      ...(result.rawFinishReason !== undefined
        ? { rawFinishReason: result.rawFinishReason }
        : {}),
      maxOutputTokens,
    },
  };
}

export async function executeProvider(
  provider: ProviderId,
  prompt: string,
  options: ExecutionOptions = {},
): Promise<ProviderResponse> {
  const started = Date.now();
  const response = responseBase(provider, prompt);
  const language = options.region?.language.split("-")[0].toLowerCase();
  try {
    const resolved = await (options.resolve ?? resolveProvider)(
      provider,
      options.region,
    );
    const result = await generateText({
      model: resolved.model,
      prompt,
      system: regionalInstruction(options.region),
      tools: resolved.tools,
      include: provider === "perplexity" ? { responseBody: true } : undefined,
      maxOutputTokens: outputTokenLimit(provider),
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(
        timeoutMs("PROVIDER_TIMEOUT_MS", 300_000),
      ),
      providerOptions:
        provider === "chatgpt"
          ? { openai: { store: false } }
          : provider === "perplexity"
            ? {
                perplexity: {
                  tools: [
                    {
                      type: "web_search",
                      ...(options.region
                        ? {
                            user_location: {
                              country: options.region.countryCode,
                            },
                          }
                        : {}),
                    },
                  ],
                  max_steps: 5,
                  ...(language && /^[a-z]{2}$/.test(language)
                    ? {
                        language_preference: language,
                      }
                    : {}),
                },
              }
            : undefined,
    });
    const usage = normalizeUsage(
      result.usage,
      provider.toUpperCase(),
      response.model,
    );
    const reportedCost = result.providerMetadata?.perplexity?.cost;
    if (
      reportedCost &&
      typeof reportedCost === "object" &&
      "totalCost" in reportedCost &&
      "currency" in reportedCost &&
      typeof reportedCost.totalCost === "number" &&
      Number.isFinite(reportedCost.totalCost) &&
      reportedCost.totalCost >= 0 &&
      reportedCost.currency === "USD"
    ) {
      usage.estimatedCost = reportedCost.totalCost;
      usage.costSource = "provider";
      usage.costNote = "Cost reported by Perplexity in USD.";
    }
    // The Perplexity SDK deduplicates search results by URL. Retain any other
    // explicit result IDs for that URL so their [web:n] markers still resolve.
    // Only the narrow source fields leave this boundary; raw bodies are not saved.
    const sources = sourcesFrom(
      [
        ...result.sources,
        ...(provider === "perplexity"
          ? result.steps.flatMap((step) =>
              perplexitySearchSources(step.response.body),
            )
          : []),
      ],
      provider,
    );
    return {
      ...response,
      ...responseCompletion(result, outputTokenLimit(provider)),
      text: result.text,
      citations: citationsFrom(result.sources, result.text),
      sources,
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
        const sources = item.content.filter((part) => part.type === "source");
        response = {
          ...response,
          ...responseCompletion(item, outputTokenLimit(provider)),
          text: item.text,
          citations: citationsFrom(sources, item.text),
          sources: sourcesFrom(sources, provider),
          usage: normalizeUsage(
            item.usage ?? {},
            `${provider.toUpperCase()}_BATCH`,
            request.model,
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
    const resolved = await (options.resolve ?? resolveProvider)(
      provider,
      options.region,
    );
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
        system: regionalInstruction(options.region),
        maxOutputTokens: outputTokenLimit(provider),
        tools: resolved.tools,
        providerOptions:
          provider === "chatgpt" ? { openai: { store: false } } : undefined,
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
