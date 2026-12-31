/**
 * Whether a document holds text of its own (ACC-3's project home): text beyond what it started with. A product or
 * steering document starts with headings and italic hints (`project-docs.ts`), a design document with headings and
 * `<…>` hints (`buildDesignTemplate`, `buildBugfixDesignTemplate`) or headings alone; none of that is the team's own
 * text. `findTemplatePlaceholders` does not answer this: it finds the EARS placeholders (`<system>`, `<trigger>`…),
 * which these starters do not hold.
 *
 * A line is not text of its own when, trimmed, it is blank, a heading, a lone `<…>` hint, a lone italic line
 * (`_…_`), an HTML comment, a table rule (`| --- |`), a table's header row, a table row of hints or empty cells, front
 * matter, or a line of one of the `starters` given (the starter text the document began with, such as a bug fix
 * design's test plan bullets). Every other line is. Pure and browser-safe.
 */

const HEADING = /^#{1,6}(\s|$)/;
const HINT = /^<[^<>]+>$/;
const ITALIC = /^_(?!_)[^\n]*[^_\s]_$/;
const TABLE_RULE = /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?$/;

function normal(line: string): string {
  return line.trim().replace(/\s+/g, ' ');
}

export function withoutFrontMatter(markdown: string): string {
  const text = markdown.replace(/^\uFEFF/, '');
  if (!/^---\r?\n/.test(text)) return text;
  const end = text.slice(4).search(/\r?\n---\s*(\r?\n|$)/);
  return end === -1 ? text : text.slice(4 + end).replace(/^\r?\n---\s*/, '');
}

function isHintCell(cell: string): boolean {
  const c = cell.trim();
  return c === '' || HINT.test(c) || ITALIC.test(c);
}

/** The lines of `starters`, as compared (trimmed, inner white space as one space), blank lines left out. */
export function starterLines(starters: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const text of starters) for (const line of withoutFrontMatter(text).split(/\r?\n/)) if (line.trim()) out.add(normal(line));
  return out;
}

/** Whether `markdown` holds a line of its own (see the module's comment). `starters` may be given as `starterLines`. */
export function hasOwnText(markdown: string, starters: readonly string[] | ReadonlySet<string> = []): boolean {
  const known = starters instanceof Set ? starters : starterLines(starters as readonly string[]);
  let comment = false;
  const lines = withoutFrontMatter(markdown).split(/\r?\n/).map(normal);
  for (const [index, line] of lines.entries()) {
    if (comment) {
      if (line.includes('-->')) comment = false;
      continue;
    }
    if (line === '' || HEADING.test(line) || HINT.test(line) || ITALIC.test(line) || TABLE_RULE.test(line) || known.has(line)) continue;
    if (line.startsWith('<!--')) {
      if (!line.includes('-->')) comment = true;
      continue;
    }
    if (line.startsWith('|')) {
      // a table's header row (a rule follows it) names columns; a row of hints or empty cells holds nothing yet
      if (TABLE_RULE.test(lines[index + 1] ?? '')) continue;
      if (line.slice(1, line.endsWith('|') ? -1 : undefined).split('|').every(isHintCell)) continue;
    }
    return true;
  }
  return false;
}
