import type { ProviderSource } from "./types";
import { isBrandUrl } from "./website-urls";

type ReferenceResolution =
  | { status: "linked"; source: ProviderSource }
  | {
      status: "unrecorded" | "unknown" | "ambiguous" | "outside-brand";
      reason: string;
    };

function resolveResponseReference(
  marker: string,
  sources: ProviderSource[] | undefined,
  brandUrl: string,
): ReferenceResolution {
  if (sources === undefined) {
    return {
      status: "unrecorded",
      reason: "Source mappings were not recorded for this saved response.",
    };
  }
  const matches = sources.filter((source) => source.marker === marker);
  if (matches.length === 0) {
    return {
      status: "unknown",
      reason: `No recorded source matches ${marker}.`,
    };
  }
  if (new Set(matches.map((source) => source.url)).size > 1) {
    return {
      status: "ambiguous",
      reason: `Multiple source URLs match ${marker}; the destination is ambiguous.`,
    };
  }
  const source = matches[0];
  if (!isBrandUrl(source.url, brandUrl)) {
    return {
      status: "outside-brand",
      reason: "Ignored: this source is outside the brand website’s origin.",
    };
  }
  return { status: "linked", source };
}

// Only the structural fields used by this remark transform are needed. Keeping
// the traversal here avoids bringing a separate AST traversal package into the
// client bundle.
type MarkdownNode = {
  type: string;
  value?: string;
  url?: string;
  title?: string;
  children?: MarkdownNode[];
  data?: {
    hName: string;
    hProperties: Record<string, string>;
  };
};

export function responseReferencesPlugin({
  sources,
  brandUrl,
}: {
  sources?: ProviderSource[];
  brandUrl: string;
}) {
  function referenceNodes(value: string): MarkdownNode[] {
    const nodes: MarkdownNode[] = [];
    let offset = 0;
    for (const match of value.matchAll(/\[web:\d+\]/g)) {
      if (match.index > offset) {
        nodes.push({ type: "text", value: value.slice(offset, match.index) });
      }
      const marker = match[0];
      const reference = resolveResponseReference(marker, sources, brandUrl);
      if (reference.status === "linked") {
        nodes.push({
          type: "link",
          url: reference.source.url,
          title: reference.source.title,
          children: [{ type: "text", value: marker }],
        });
      } else {
        nodes.push({
          type: "text",
          value: marker,
          data: {
            hName: "span",
            hProperties: {
              title: reference.reason,
              "data-reference-status": reference.status,
            },
          },
        });
      }
      offset = match.index + marker.length;
    }
    if (offset < value.length) {
      nodes.push({ type: "text", value: value.slice(offset) });
    }
    return nodes;
  }

  function transform(node: MarkdownNode): void {
    if (
      [
        "code",
        "inlineCode",
        "link",
        "linkReference",
        "definition",
        "image",
        "imageReference",
        "html",
      ].includes(node.type)
    )
      return;
    if (node.children) {
      node.children = node.children.flatMap((child) => {
        if (child.type === "text" && child.value) {
          return referenceNodes(child.value);
        }
        transform(child);
        return [child];
      });
    }
  }

  return transform;
}
