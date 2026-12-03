import { formatRegion } from "./regional-context";
import { isBrandUrl, normalizePageUrl } from "./website-urls";
import type {
  Analysis,
  Claim,
  IgnoredReference,
  PageSnapshot,
  RunInput,
} from "./types";

export type RecommendationProposal = {
  priority: "high" | "medium" | "low";
  title: string;
  description: string;
  evidenceUrls: string[];
  kind?:
    "website-correction" | "regional-verification" | "evidence-verification";
  claimTexts?: string[];
};

const assertionKey = (text: string) =>
  text.trim().toLocaleLowerCase().replace(/\s+/g, " ");

function normalizedUrl(value: string) {
  try {
    return normalizePageUrl(value);
  } catch {
    return null;
  }
}

/** Apply only to newly generated proposals, after claim/evidence verification. */
export function groundRecommendations(
  proposals: RecommendationProposal[],
  claims: Claim[],
  snapshots: PageSnapshot[],
  input: RunInput,
): {
  recommendations: Analysis["recommendations"];
  ignoredReferences: IgnoredReference[];
} {
  const capturedUrls = new Set(
    snapshots
      .filter(
        (page) =>
          page.status === "succeeded" && isBrandUrl(page.url, input.brandUrl),
      )
      .map((page) => normalizePageUrl(page.url)),
  );
  const byAssertion = new Map(
    claims.map((claim) => [assertionKey(claim.text), claim]),
  );
  const recommendations: Analysis["recommendations"] = [];
  const ignoredReferences: IgnoredReference[] = [];
  for (const proposal of proposals) {
    const reject = (reason: string) => {
      ignoredReferences.push({
        kind: "recommendation",
        reason,
        claim: proposal.title,
      });
    };
    if (!proposal.kind || !proposal.claimTexts?.length) {
      reject(
        "The recommendation lacks an explicit evidence basis and references to verified claims.",
      );
      continue;
    }
    const keys = [...new Set(proposal.claimTexts.map(assertionKey))];
    if (keys.some((key) => !key || !byAssertion.has(key))) {
      reject("The recommendation references an unknown or unverified claim.");
      continue;
    }
    const referenced = keys.map((key) => byAssertion.get(key)!);
    const requestedUrls = proposal.evidenceUrls.map(normalizedUrl);
    if (
      !requestedUrls.length ||
      requestedUrls.some((url) => !url || !capturedUrls.has(url))
    ) {
      reject(
        "Every recommendation reference must identify a successfully captured brand-origin page.",
      );
      continue;
    }
    const evidenceUrls = [
      ...new Set(requestedUrls.filter((url): url is string => url !== null)),
    ];
    if (proposal.kind === "website-correction") {
      const verifiedEvidence = referenced.flatMap((claim) =>
        claim.evidence.filter(
          (item) =>
            item.verified && capturedUrls.has(normalizedUrl(item.url) ?? ""),
        ),
      );
      const allowedUrls = new Set(
        verifiedEvidence.map((item) => normalizePageUrl(item.url)),
      );
      if (evidenceUrls.some((url) => !allowedUrls.has(url))) {
        reject(
          "A website correction references a page outside the verified evidence for its claims.",
        );
        continue;
      }
      const corroboratingUrls = new Set<string>();
      for (const claim of referenced) {
        for (const target of claim.needsUpdateUrls) {
          const targetUrl = normalizedUrl(target);
          if (!targetUrl || !evidenceUrls.includes(targetUrl)) continue;
          const hasContradiction = claim.evidence.some(
            (item) =>
              item.verified &&
              item.verdict === "Contradicts" &&
              normalizedUrl(item.url) === targetUrl,
          );
          if (!hasContradiction) continue;
          for (const item of claim.evidence) {
            const supportUrl = normalizedUrl(item.url);
            if (
              item.verified &&
              item.verdict === "Supports" &&
              supportUrl &&
              supportUrl !== targetUrl &&
              capturedUrls.has(supportUrl)
            )
              corroboratingUrls.add(supportUrl);
          }
        }
      }
      if (!corroboratingUrls.size) {
        reject(
          "A website correction requires a verified contradiction corroborated by another brand-origin page. Regional preferences alone do not establish a website error.",
        );
        continue;
      }
      recommendations.push({
        kind: "website-correction",
        priority: proposal.priority,
        title: proposal.title,
        description: proposal.description,
        evidenceUrls: [...new Set([...evidenceUrls, ...corroboratingUrls])],
      });
    } else if (proposal.kind === "regional-verification") {
      if (!input.region) {
        reject(
          "Regional verification requires a saved target region for this run.",
        );
        continue;
      }
      recommendations.push({
        kind: "investigation",
        priority: "low",
        title: "Verify the actual regional offer",
        description: `For the saved target context (${formatRegion(input.region)}), verify actual local pricing, availability, currency, tax treatment and billing terms on regional pages or at checkout. A requested region or a different displayed currency does not by itself establish the local offer or a website error. Confirm comparable terms before recommending any website changes; do not infer a need to convert or replace prices from the preferred currency alone.`,
        evidenceUrls,
      });
    } else if (proposal.kind === "evidence-verification") {
      recommendations.push({
        kind: "investigation",
        priority: "low",
        title: "Verify the source evidence before making changes",
        description:
          "Check the referenced facts against the actual source and captured excerpts before recommending website changes. A limited excerpt does not establish that information is missing from the website or that the website is incorrect. Confirm the relevant scope and comparable terms first.",
        evidenceUrls,
      });
    } else {
      reject("The recommendation has an unsupported evidence basis.");
    }
  }
  return {
    recommendations: [
      ...new Map(
        recommendations.map((recommendation) => [
          JSON.stringify({
            ...recommendation,
            evidenceUrls: [...recommendation.evidenceUrls].sort(),
          }),
          recommendation,
        ]),
      ).values(),
    ],
    ignoredReferences,
  };
}
