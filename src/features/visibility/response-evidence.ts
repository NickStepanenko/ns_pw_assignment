const MAX_RESPONSE_CHARACTERS = 24_000;
const MAX_EXCERPT_CHARACTERS = 4_000;
const MAX_EXCERPTS = 128;

function splitLongUnit(unit: string) {
  const excerpts: string[] = [];
  let start = 0;
  while (start < unit.length) {
    let end = Math.min(start + MAX_EXCERPT_CHARACTERS, unit.length);
    if (end < unit.length) {
      const window = unit.slice(start, end);
      const newline = window.lastIndexOf("\n");
      const sentences = [...window.matchAll(/[.!?](?=\s)/g)];
      const sentence = sentences.at(-1)?.index;
      const whitespace = [...window.matchAll(/\s/g)].at(-1)?.index;
      const boundary = [
        newline >= 0 ? newline + 1 : 0,
        sentence !== undefined ? sentence + 1 : 0,
        whitespace !== undefined ? whitespace + 1 : 0,
      ].find((candidate) => candidate && window.slice(0, candidate).trim());
      end = start + (boundary ?? window.length);
    }
    const text = unit.slice(start, end);
    if (text) excerpts.push(text);
    start = end;
  }
  return excerpts;
}

// Select source passages rather than asking the extractor to reproduce text.
// Units follow presentation boundaries only; no brand or product names control
// what the model sees. Every passage remains a literal source substring.
export function prepareResponseEvidence(source: string): {
  excerpts: { id: string; text: string }[];
  excerptsById: Map<string, string>;
  truncated: boolean;
} {
  const text = source.slice(0, MAX_RESPONSE_CHARACTERS);
  const boundaries = [
    0,
    ...[
      ...text.matchAll(
        /\n(?=[ \t]*\n|[ \t]*(?:\||#{1,6}[ \t]+|[-*+][ \t]+|\d+[.)][ \t]+))/g,
      ),
    ].map((match) => match.index + 1),
    text.length,
  ];
  const units: string[] = [];
  let leadingWhitespace = "";
  for (const [index, end] of boundaries.slice(1).entries()) {
    const unit = text.slice(boundaries[index], end);
    if (!unit.trim()) {
      if (units.length) units[units.length - 1] += unit;
      else leadingWhitespace += unit;
    } else {
      units.push(leadingWhitespace + unit);
      leadingWhitespace = "";
    }
  }
  if (!units.length && leadingWhitespace) units.push(leadingWhitespace);
  let passages = units.flatMap(splitLongUnit);
  // Pathological short-line output must not turn a bounded response into an
  // unbounded catalogue of IDs. Pack the same source text into larger passages.
  if (passages.length > MAX_EXCERPTS) passages = splitLongUnit(text);
  const excerpts = passages.map((text, index) => ({
    id: `response-excerpt-${index + 1}`,
    text,
  }));
  return {
    excerpts,
    excerptsById: new Map(excerpts.map(({ id, text }) => [id, text])),
    truncated: source.length > MAX_RESPONSE_CHARACTERS,
  };
}
