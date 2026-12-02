import {
  PROVIDERS,
  type Claim,
  type ProviderResponse,
  type ProviderId,
  type Verdict,
} from "./types";

const verdictScores: Record<Verdict, number> = {
  Supports: 100,
  Contradicts: 60,
  Mixed: 30,
  "Nothing relevant": 0,
};

export function getClaimScore(claim: Claim): number {
  if (claim.override === "accurate") return 100;
  if (claim.override === "inaccurate") return 0;
  return verdictScores[claim.verdict];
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
      totalScore += getClaimScore(claim) * count;
      const confirmed =
        claim.override === "accurate" ||
        (claim.override === null && claim.outcome === "Confirmed");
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
