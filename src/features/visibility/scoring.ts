import {
  PROVIDERS,
  type Claim,
  type ProviderResponse,
  type ProviderId,
  type Verdict,
  type Analysis,
  type ProviderAssessment,
} from "./types";
import { refreshRegionalPricingNotice } from "./regional-pricing";

const verdictScores: Record<Verdict, number> = {
  Supports: 100,
  Contradicts: 60,
  Mixed: 30,
  "Nothing relevant": 0,
};

export function getClaimScore(claim: Claim, provider?: ProviderId): number {
  if (claim.override === "accurate") return 100;
  if (claim.override === "inaccurate") return 0;
  const assessment = claim.providerAssessments?.find(
    (assessment) => assessment.provider === provider,
  );
  return verdictScores[assessment?.verdict ?? claim.verdict];
}

export function getClaimMentionCount(
  claim: Claim,
  provider?: ProviderId,
): number {
  return new Set(
    claim.mentions
      .filter((mention) => !provider || mention.provider === provider)
      .map((mention) => `${mention.responseId}\u0000${mention.quote}`),
  ).size;
}

export function getProviderScores(
  claims: Claim[],
  responses: ProviderResponse[] = [],
) {
  return PROVIDERS.filter(
    (provider) =>
      responses.some((response) => response.provider === provider) ||
      claims.some((claim) =>
        claim.mentions.some((mention) => mention.provider === provider),
      ),
  ).map((provider) => {
    let mentions = 0;
    let confirmedMentions = 0;
    let totalScore = 0;
    for (const claim of claims) {
      // A quote linked to several cited pages is still one claim mention.
      const count = getClaimMentionCount(claim, provider);
      mentions += count;
      totalScore += getClaimScore(claim, provider) * count;
      const assessment = claim.providerAssessments?.find(
        (assessment) => assessment.provider === provider,
      );
      const confirmed =
        claim.override === "accurate" ||
        (claim.override === null &&
          (assessment?.outcome ?? claim.outcome) === "Confirmed");
      if (confirmed) confirmedMentions += count;
    }
    return {
      provider,
      mentions,
      confirmedMentions,
      score: mentions ? Math.round((totalScore / mentions) * 100) / 100 : null,
      confirmedPercentage: mentions
        ? Math.round((confirmedMentions / mentions) * 10000) / 100
        : null,
    };
  });
}

export function getProviderAssessments(
  analysis: Analysis | null,
  responses: ProviderResponse[],
  providers?: ProviderId[],
  expectedResponseCount?: number,
): ProviderAssessment[] {
  const included =
    providers ??
    PROVIDERS.filter(
      (provider) =>
        responses.some((response) => response.provider === provider) ||
        analysis?.claims.some((claim) =>
          claim.mentions.some((mention) => mention.provider === provider),
        ),
    );
  return included.map((provider) => {
    const claims =
      analysis?.claims.filter((claim) =>
        claim.mentions.some((mention) => mention.provider === provider),
      ) ?? [];
    const outcomeCounts: ProviderAssessment["outcomeCounts"] = {
      Confirmed: 0,
      Conflicting: 0,
      Inconclusive: 0,
    };
    const verdictCounts: ProviderAssessment["verdictCounts"] = {
      Supports: 0,
      Contradicts: 0,
      Mixed: 0,
      "Nothing relevant": 0,
    };
    for (const claim of claims) {
      const source =
        claim.providerAssessments?.find(
          (assessment) => assessment.provider === provider,
        ) ?? claim;
      outcomeCounts[source.outcome] += 1;
      verdictCounts[source.verdict] += 1;
    }
    const providerResponses = responses.filter(
      (response) => response.provider === provider,
    );
    const coverage = analysis?.responseCoverage?.filter(
      (item) => item.provider === provider,
    );
    const incomplete =
      providerResponses.length === 0 ||
      (expectedResponseCount !== undefined &&
        new Set(providerResponses.map((response) => response.id)).size !==
          expectedResponseCount) ||
      providerResponses.some((response) => response.status === "failed") ||
      coverage?.some((item) => item.status === "incomplete") ||
      (Boolean(refreshRegionalPricingNotice(analysis?.error, null)) &&
        analysis?.responseCoverage === undefined) ||
      (analysis?.responseCoverage !== undefined &&
        providerResponses.some(
          (response) =>
            response.status === "succeeded" &&
            !coverage?.some((item) => item.responseId === response.id),
        ));
    const status = !analysis
      ? "not-analysed"
      : incomplete
        ? "incomplete"
        : claims.length
          ? "analysed"
          : "no-claims";
    const verdicts = Object.entries(verdictCounts).filter(
      ([, count]) => count > 0,
    );
    return {
      provider,
      claimCount: claims.length,
      status,
      outcome:
        status !== "analysed"
          ? null
          : outcomeCounts.Conflicting
            ? "Conflicting"
            : outcomeCounts.Inconclusive
              ? "Inconclusive"
              : "Confirmed",
      verdict:
        status !== "analysed"
          ? null
          : verdicts.length === 1
            ? (verdicts[0][0] as Verdict)
            : "Mixed",
      outcomeCounts,
      verdictCounts,
    };
  });
}
