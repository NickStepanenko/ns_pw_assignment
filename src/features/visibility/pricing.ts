import type { Usage } from "./types";

type PricingOptions = { at?: Date; location?: string; batch?: boolean };
type Rates = {
  input: number;
  output: number;
  cachedInput: number;
  cacheWrite?: number;
  note?: string;
};

// Published USD / million text tokens, checked 2026-12-03. Only explicitly
// supported models use this catalog; custom models require configured rates.
// https://developers.openai.com/api/docs/models/gpt-5-mini
// https://developers.openai.com/api/docs/models/gpt-6-luna
// https://cloud.google.com/model-garden/pricing
// https://platform.claude.com/docs/en/about-claude/pricing
function catalogRates(
  provider: string,
  model: string,
  inputTokens: number,
  options: PricingOptions,
): Rates | undefined {
  let rates: Rates | undefined;
  if (["CHATGPT", "ANALYSIS"].includes(provider)) {
    if (["gpt-5-mini", "gpt-5-mini-2025-08-07"].includes(model))
      rates = { input: 0.25, output: 2, cachedInput: 0.025 };
    if (model === "gpt-6-luna") {
      const longContext = inputTokens > 272_000;
      rates = {
        input: longContext ? 0.2 : 0.1,
        output: longContext ? 0.75 : 0.5,
        cachedInput: longContext ? 0.02 : 0.01,
        // The adapter does not request extended retention; default is 30m.
        cacheWrite: longContext ? 0.25 : 0.125,
      };
    }
  }
  if (provider === "CLAUDE" && model === "claude-sonnet-5-5")
    rates = { input: 2, output: 10, cachedInput: 0.1 };
  if (provider === "GEMINI" && model === "gemini-3.8-flash") {
    // The advertised introductory discount is issued as credits against net
    // spend. Request usage cannot confirm those credits, so use gross list prices.
    const input = 1.5;
    const regionMultiplier = options.location === "global" ? 1 : 1.1;
    rates = {
      input: input * regionMultiplier,
      output: input * 5 * regionMultiplier,
      cachedInput: input * 0.1 * regionMultiplier,
      note: [
        "Gemini list prices before promotional or account credits.",
        !options.location
          ? "Saved location unavailable; using the 10% non-global premium."
          : "",
      ]
        .filter(Boolean)
        .join(" "),
    };
  }
  if (!rates || !options.batch) return rates;
  return {
    ...rates,
    input: rates.input / 2,
    output: rates.output / 2,
    cachedInput: rates.cachedInput / 2,
    cacheWrite:
      rates.cacheWrite === undefined ? undefined : rates.cacheWrite / 2,
  };
}

function configuredRate(name: string): number | null | undefined {
  const raw = process.env[name]?.trim();
  if (!raw) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

const validCount = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

/** Enrich unknown saved costs without rewriting known historical estimates. */
export function estimateStoredUsage(
  usage: Usage,
  prefix: string,
  model: string,
  options: PricingOptions = {},
): Usage {
  if (usage.estimatedCost !== null) return usage;
  if (!validCount(usage.inputTokens) || !validCount(usage.outputTokens))
    return usage;
  const inputTokens = usage.inputTokens;
  const outputTokens = usage.outputTokens;
  const cachedInput = usage.cachedInputTokens ?? 0;
  const cacheWrite = usage.cacheWriteInputTokens ?? 0;
  if (
    !validCount(cachedInput) ||
    !validCount(cacheWrite) ||
    cachedInput + cacheWrite > inputTokens
  )
    return {
      ...usage,
      costNote: "Cost unavailable: inconsistent input-token breakdown.",
    };
  const batch = options.batch ?? prefix.endsWith("_BATCH");
  const basePrefix = prefix.replace(/_BATCH$/, "");
  const ratePrefix = batch ? `${basePrefix}_BATCH` : basePrefix;
  const rates = catalogRates(basePrefix, model, inputTokens, {
    ...options,
    batch,
  });
  const overrides = {
    input: configuredRate(`${ratePrefix}_INPUT_USD_PER_MILLION`),
    output: configuredRate(`${ratePrefix}_OUTPUT_USD_PER_MILLION`),
    cachedInput: configuredRate(`${ratePrefix}_CACHED_INPUT_USD_PER_MILLION`),
    cacheWrite: configuredRate(
      `${ratePrefix}_CACHE_WRITE_INPUT_USD_PER_MILLION`,
    ),
  };
  if (Object.values(overrides).includes(null))
    return {
      ...usage,
      costNote:
        "Cost unavailable: configured token prices must be nonnegative numbers.",
    };
  const inputRate = overrides.input ?? rates?.input;
  const outputRate = overrides.output ?? rates?.output;
  const cachedRate =
    overrides.cachedInput ??
    (overrides.input === undefined ? rates?.cachedInput : inputRate) ??
    inputRate;
  const writeRate =
    overrides.cacheWrite ??
    (overrides.input === undefined ? rates?.cacheWrite : undefined);
  if (inputRate === undefined || outputRate === undefined)
    return {
      ...usage,
      costNote: "Cost unavailable: configure token prices for this model.",
    };
  if (cacheWrite > 0 && writeRate === undefined)
    return {
      ...usage,
      costNote:
        "Cost unavailable: cache-write duration/rate is unknown; configure its token price.",
    };
  const configured = Object.values(overrides).some(
    (value) => value !== undefined,
  );
  const estimatedCost =
    ((inputTokens - cachedInput - cacheWrite) * inputRate +
      cachedInput * (cachedRate ?? inputRate) +
      cacheWrite * (writeRate ?? 0) +
      outputTokens * outputRate) /
    1_000_000;
  return {
    ...usage,
    estimatedCost,
    costSource: configured ? "configured" : "catalog",
    costNote: [
      "Token estimate; excludes search/tool fees and hosting.",
      usage.cachedInputTokens == null
        ? "Cache breakdown unavailable; assumes uncached inputs."
        : "",
      cachedInput > 0 &&
      overrides.input !== undefined &&
      overrides.cachedInput === undefined
        ? "Configured input price also applies to cached reads; set a cached-input price to account for discounts."
        : "",
      !configured ? rates?.note : "",
    ]
      .filter(Boolean)
      .join(" "),
  };
}
