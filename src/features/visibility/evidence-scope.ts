import type { Analysis, Claim, PageSnapshot, ProviderResponse } from "./types";
import { brandUrls, isBrandUrl, normalizePageUrl } from "./website-urls";

export function scopeResponse(response: ProviderResponse, brandUrl: string) {
  return {
    ...response,
    // Keep source identities for display and marker resolution. Only URLs on
    // the configured origin are eligible for fetching or analysis citations.
    citations: brandUrls(
      [
        ...response.citations,
        ...(response.sources ?? []).map((source) => source.url),
      ],
      brandUrl,
    ),
  };
}

export function scopeSnapshot(page: PageSnapshot, brandUrl: string) {
  return {
    ...page,
    canonicalUrl:
      page.canonicalUrl && isBrandUrl(page.canonicalUrl, brandUrl)
        ? normalizePageUrl(page.canonicalUrl)
        : null,
    internalLinks: brandUrls(page.internalLinks, brandUrl),
    localizedLinks: page.localizedLinks?.filter((link) =>
      isBrandUrl(link.url, brandUrl),
    ),
    capture:
      page.capture && isBrandUrl(page.capture.finalUrl, brandUrl)
        ? page.capture
        : undefined,
  };
}

export function resolveClaimEvidence(claim: Claim, brandUrl: string): Claim {
  const evidence = claim.evidence.filter((item) =>
    isBrandUrl(item.url, brandUrl),
  );
  const supports = evidence.some((item) => item.verdict === "Supports");
  const contradicts = evidence.some((item) => item.verdict === "Contradicts");
  const verdict =
    (supports && contradicts) ||
    evidence.some((item) => item.verdict === "Mixed")
      ? "Mixed"
      : supports
        ? "Supports"
        : contradicts
          ? "Contradicts"
          : "Nothing relevant";
  return {
    ...claim,
    regionalPricing: claim.regionalPricing && {
      ...claim.regionalPricing,
      evidence: claim.regionalPricing.evidence.filter((item) =>
        isBrandUrl(item.url, brandUrl),
      ),
    },
    providerAssessments: claim.providerAssessments
      ?.filter((assessment) =>
        claim.mentions.some(
          (mention) => mention.provider === assessment.provider,
        ),
      )
      .map((assessment) => {
        const scoped = resolveClaimEvidence(
          {
            ...claim,
            providerAssessments: undefined,
            evidence: assessment.evidence,
          },
          brandUrl,
        );
        return {
          ...assessment,
          evidence: scoped.evidence,
          verdict: scoped.verdict,
          outcome: scoped.outcome,
          regionalPricing: assessment.regionalPricing && {
            ...assessment.regionalPricing,
            evidence: assessment.regionalPricing.evidence.filter((item) =>
              isBrandUrl(item.url, brandUrl),
            ),
          },
        };
      }),
    mentions: claim.mentions.map((mention) => ({
      ...mention,
      citedUrl:
        mention.citedUrl && isBrandUrl(mention.citedUrl, brandUrl)
          ? normalizePageUrl(mention.citedUrl)
          : null,
    })),
    evidence,
    verdict,
    outcome:
      verdict === "Supports"
        ? "Confirmed"
        : verdict === "Contradicts" || verdict === "Mixed"
          ? "Conflicting"
          : "Inconclusive",
    // An AI assertion alone does not establish that the brand website is wrong.
    // Flag inconsistent brand pages for review only when another captured page
    // on that exact origin provides a supporting quotation.
    needsUpdateUrls: brandUrls(claim.needsUpdateUrls, brandUrl).filter(
      (url) =>
        evidence.some(
          (item) =>
            normalizePageUrl(item.url) === url &&
            item.verdict === "Contradicts",
        ) &&
        evidence.some(
          (item) =>
            normalizePageUrl(item.url) !== url && item.verdict === "Supports",
        ),
    ),
  };
}

export function scopeStoredAnalysis(
  analysis: Analysis,
  brandUrl: string,
  hadExternalSnapshots: boolean,
): Analysis {
  const hadExternalEvidence =
    hadExternalSnapshots ||
    analysis.claims.some((claim) =>
      [
        ...claim.evidence,
        ...(claim.regionalPricing?.evidence ?? []),
        ...(claim.providerAssessments ?? []).flatMap((assessment) => [
          ...assessment.evidence,
          ...(assessment.regionalPricing?.evidence ?? []),
        ]),
      ].some((item) => !isBrandUrl(item.url, brandUrl)),
    ) ||
    analysis.recommendations.some((recommendation) =>
      recommendation.evidenceUrls.some((url) => !isBrandUrl(url, brandUrl)),
    );
  const notice =
    "This saved analysis included third-party evidence. Its summary and recommendations are hidden, and claim verdicts now use only brand-origin evidence. Run the prompts again for a new analysis.";
  return {
    ...analysis,
    claims: analysis.claims.map((claim) =>
      resolveClaimEvidence(claim, brandUrl),
    ),
    summary: hadExternalEvidence ? "" : analysis.summary,
    recommendations: hadExternalEvidence ? [] : analysis.recommendations,
    error: hadExternalEvidence
      ? [analysis.error, notice].filter(Boolean).join(" ")
      : analysis.error,
  };
}
