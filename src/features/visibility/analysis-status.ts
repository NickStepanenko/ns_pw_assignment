import { refreshRegionalPricingNotice } from "./regional-pricing";
import type { Analysis, AnalysisStep, RunInput } from "./types";

export function isRegionalOnlyPartial(options: {
  status: string;
  error: string | null;
  analysis?: Pick<Analysis, "error" | "responseCoverage"> | null;
  pageCount: number;
  successfulPageCount: number;
  events?: AnalysisStep[];
  input?: Pick<RunInput, "providers" | "prompts">;
}): boolean {
  if (
    options.status !== "partial" ||
    options.pageCount === 0 ||
    options.pageCount !== options.successfulPageCount ||
    options.events?.some((event) => event.status !== "succeeded")
  )
    return false;
  const errors = [options.error, options.analysis?.error];
  const cleaned = errors.map((error) =>
    refreshRegionalPricingNotice(error, null),
  );
  if (
    cleaned.some(Boolean) ||
    !errors.some(
      (error, index) =>
        Boolean(error?.trim()) && cleaned[index] !== error?.trim(),
    )
  )
    return false;
  const coverage = options.analysis?.responseCoverage;
  if (coverage) {
    if (coverage.some((item) => item.status === "incomplete")) return false;
    if (
      options.input &&
      options.input.providers.some(
        (provider) =>
          new Set(
            coverage
              .filter((item) => item.provider === provider)
              .map((item) => item.responseId),
          ).size !== options.input!.prompts.length,
      )
    )
      return false;
    return true;
  }
  // Historical execution-list rows omit the full saved analysis. A regional-only
  // error and successful recorded steps can establish their execution status;
  // run status additionally needs complete coverage of the expected responses.
  return !options.input && Boolean(options.events?.length);
}
