import type { AnalysisStep } from "./types";

const stages: AnalysisStep["stage"][] = ["claim-extraction", "evidence-review"];

function validMetric(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function completeTotal(values: (number | null | undefined)[]): number | null {
  if (!values.length || !values.every(validMetric)) return null;
  const total = values.reduce((sum, value) => sum + value, 0);
  return validMetric(total) ? total : null;
}

function elapsedTime(events: AnalysisStep[]): number | null {
  if (!events.length) return null;
  const intervals = events.map((event) => ({
    start: Date.parse(event.startedAt),
    duration: event.durationMs,
  }));
  if (
    intervals.some(
      ({ start, duration }) =>
        !Number.isFinite(start) ||
        !validMetric(duration) ||
        !Number.isFinite(start + duration),
    )
  )
    return null;
  const elapsed =
    Math.max(...intervals.map(({ start, duration }) => start + duration)) -
    Math.min(...intervals.map(({ start }) => start));
  return validMetric(elapsed) ? elapsed : null;
}

/** Summarize recorded requests only; in-flight requests do not emit events yet. */
export function summarizeAnalysisStages(events: AnalysisStep[]) {
  return stages.map((stage) => {
    const recorded = events.filter((event) => event.stage === stage);
    const costs = recorded.map((event) => event.usage.estimatedCost);
    const knownCosts = costs.filter(validMetric);
    return {
      stage,
      requestCount: recorded.length,
      succeededCount: recorded.filter((event) => event.status === "succeeded")
        .length,
      failedCount: recorded.filter((event) => event.status === "failed").length,
      inputTokens: completeTotal(
        recorded.map((event) => event.usage.inputTokens),
      ),
      outputTokens: completeTotal(
        recorded.map((event) => event.usage.outputTokens),
      ),
      totalTokens: completeTotal(
        recorded.map((event) => event.usage.totalTokens),
      ),
      estimatedCost: completeTotal(costs),
      knownCostSubtotal: completeTotal(knownCosts),
      missingCostCount: costs.length - knownCosts.length,
      elapsedMs: elapsedTime(recorded),
    };
  });
}
