// Limit clearly structured comparison answers to the target's sections before
// extraction. Unstructured or implicit single-subject answers stay intact: their
// subject can legitimately come from the user's prompt and brand URL.
export function claimScope(text: string, brandName: string) {
  const mentions = (value: string, names: string[]) =>
    names.some((name) =>
      value.toLocaleLowerCase().includes(name.toLocaleLowerCase()),
    );
  const headings = [...text.matchAll(/^\s*(#{1,6})\s+([^\n]+)$/gm)].map(
    (match) => ({
      start: match.index,
      level: match[1].length,
      title: match[2].replace(/[*_`]/g, ""),
    }),
  );
  const aliases = [brandName];
  const genericHeading = (title: string) =>
    /^(?:\d+[.)]\s*)?(?:key\s+)?(?:pricing|prices|costs?|plans?|features?|strengths?|weaknesses?|limitations?|overview|products?|services?|platforms?|support|benefits?|drawbacks?|summary|recommendations?|integrations?|faqs?|questions?|how to|comparison|compare|conclusion|next steps|practical next steps)(?:\b|\s|$)/i.test(
      title,
    );
  for (const heading of headings.filter((heading) =>
    mentions(heading.title, aliases),
  )) {
    const start = heading.title
      .toLocaleLowerCase()
      .indexOf(brandName.toLocaleLowerCase());
    const product = heading.title
      .slice(start + brandName.length)
      .split(/\s[—–]|\s-\s|[:(]/)[0]
      .trim();
    if (
      product.length >= 4 &&
      product.split(/\s+/).length <= 6 &&
      !/^(pricing|prices|costs?|plans?|features?|strengths?|limitations?|overview|products?|services?|platforms?|support|benefits?|drawbacks?|summary|recommendations?|integrations?)$/i.test(
        product,
      )
    )
      aliases.push(product);
  }
  const selected = headings.filter((heading) =>
    mentions(heading.title, aliases),
  );
  const mixedHeadings = selected.some((target) =>
    headings.some(
      (heading) =>
        heading.level === target.level &&
        !genericHeading(heading.title) &&
        !mentions(heading.title, aliases),
    ),
  );
  // A table alone is not evidence of competing products: price and platform
  // rows often inherit one product from its heading or another table row.
  if (!mixedHeadings)
    return { text, aliases, excerpts: [text], filtered: false };
  const ranges: { start: number; end: number }[] = [];
  for (const heading of selected) {
    const end =
      headings.find(
        (next) =>
          next.start > heading.start &&
          next.level <= heading.level &&
          !genericHeading(next.title),
      )?.start ?? text.length;
    ranges.push({ start: heading.start, end });
  }
  const paragraphs = [...text.matchAll(/\S[\s\S]*?(?=\n\s*\n|$)/g)];

  for (const paragraph of paragraphs) {
    // Keep comparison rows independently, so a target row cannot admit every
    // competitor's pricing/features from the same Markdown table.
    if (/^\s*\|/m.test(paragraph[0])) {
      let offset = paragraph.index;
      for (const line of paragraph[0].split("\n")) {
        if (mentions(line, aliases))
          ranges.push({ start: offset, end: offset + line.length });
        offset += line.length + 1;
      }
    } else if (mentions(paragraph[0], aliases)) {
      ranges.push({
        start: paragraph.index,
        end: paragraph.index + paragraph[0].length,
      });
    }
  }
  ranges.sort((left, right) => left.start - right.start);
  const merged: typeof ranges = [];
  for (const range of ranges) {
    const previous = merged.at(-1);
    if (previous && range.start <= previous.end)
      previous.end = Math.max(previous.end, range.end);
    else merged.push({ ...range });
  }
  const excerpts = merged
    .map((range) => text.slice(range.start, range.end).trim())
    .filter(Boolean);
  return {
    text: excerpts.join("\n\n[Unrelated comparison content omitted]\n\n"),
    aliases,
    excerpts,
    filtered: true,
  };
}
