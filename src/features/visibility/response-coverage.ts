import type { Analysis, ProviderId } from "./types";

export function getProviderCoverage(
  analysis: Analysis | null | undefined,
  provider: ProviderId,
): {
  incomplete: boolean;
  acceptedClaimCount: number;
  incompleteResponseCount: number;
  reasons: string[];
  explanation: string;
} {
  const acceptedClaimCount =
    analysis?.claims.filter((claim) =>
      claim.mentions.some((mention) => mention.provider === provider),
    ).length ?? 0;
  const incompleteCoverage =
    analysis?.responseCoverage?.filter(
      (coverage) =>
        coverage.provider === provider && coverage.status === "incomplete",
    ) ?? [];
  const incompleteResponseCount = new Set(
    incompleteCoverage.map((coverage) => coverage.responseId),
  ).size;
  const reasons = [
    ...new Set(
      incompleteCoverage
        .map((coverage) => coverage.reason?.trim())
        .filter((reason): reason is string => Boolean(reason)),
    ),
  ];
  return {
    incomplete: incompleteResponseCount > 0,
    acceptedClaimCount,
    incompleteResponseCount,
    reasons,
    explanation: incompleteResponseCount
      ? `${acceptedClaimCount} accepted ${acceptedClaimCount === 1 ? "claim is" : "claims are"} shown. Analysis coverage is incomplete for ${incompleteResponseCount} ${incompleteResponseCount === 1 ? "response" : "responses"}. Accepted claims can all be Confirmed while other candidate statements remain unresolved or unreviewed. Inconclusive describes an accepted claim with insufficient website evidence.`
      : "",
  };
}
