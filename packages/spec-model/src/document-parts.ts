/**
 * PGE-4: the parts of a document that the tree beside it shows: its requirements (of a feature the rules that have an ID too), or, in a
 * text without any, its headings of the highest level under the title. Each is named by its anchor (`source-anchors.ts`), so that an
 * address, a source, a difference and a comment can all say which part they mean. Pure and browser-safe.
 */
import { headingOf, plainText, specLines } from './grammar/spec/lines.ts';
import { parseStableCriterionId, parseStableRequirementId } from './requirement-ids.ts';
import { sourceAnchorsOf, writtenAnchorId, type SourceAnchor } from './source-anchors.ts';

/** The parts that one document shows at most; `more` says how many there are besides. */
export const DOCUMENT_PARTS_MAX = 500;
export const PART_TITLE_CHARS = 300;
/** A quote with as many words as this is still at its place when most of them are there. */
const LONG_QUOTE_WORDS = 4;
const MOST_WORDS = 0.6;

export interface DocumentPart {
  /** Its anchor: `REQ-SAV-001`, `3`, `3~2`, `#words-we-use`. */
  id: string;
  /** The number that stands before its name: `001` of `REQ-SAV-001`; null for a heading. */
  number: string | null;
  title: string;
}

/** The words that a comment is on, with what stood before and after them. */
export interface QuotedPlace {
  exact: string;
  prefix?: string | null;
  suffix?: string | null;
}

export interface DocumentParts {
  parts: DocumentPart[];
  /** Parts that are not in the list. */
  more: number;
  /**
   * The index of the part that has this anchor in it; null for a place outside of the parts. A criterion that is no longer there
   * is in its requirement.
   */
  withAnchor(anchor: string): number | null;
  /** The index of the part that has these words in it; null when none has, or more than one. */
  withQuote(quote: QuotedPlace): number | null;
  /** The indexes of the parts whose name or text has all of the words of `text`. */
  withWords(text: string): number[];
  /** Characters kept of the text, for whoever keeps many of these. */
  size: number;
}

/** The letters and numbers of a text, in lower case, without accents and marks, a space between two words. */
export function searchWords(text: string): string {
  return (text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');
}

const nameOf = (text: string) => Array.from(plainText(text).trim()).slice(0, PART_TITLE_CHARS).join('');

interface Range {
  part: DocumentPart;
  /** The lines of the text that it has, both included. */
  line: number;
  endLine: number;
}

function numberOf(id: string): string {
  const written = writtenAnchorId(id).id;
  return parseStableRequirementId(written) ? written.slice(written.lastIndexOf('-') + 1) : written;
}

/** `REQ-SAV-002` of `AC-SAV-002.4`, `2` of `2.4`; null for the anchor of anything but a criterion. */
const requirementOf = (anchor: string): string | null => parseStableCriterionId(anchor)?.requirementId ?? /^(\d+)\.\d+$/.exec(anchor)?.[1] ?? null;

/** The headings of the highest level under the title, each with the lines down to the next one. */
function sectionsOf(markdown: string, anchors: readonly SourceAnchor[]): Range[] {
  const byLine = new Map(anchors.flatMap((a) => (a.kind === 'heading' ? [[a.line, a] as const] : [])));
  const headings = specLines(markdown).flatMap((line) => {
    const heading = headingOf(line);
    const anchor = byLine.get(line.number);
    return heading && anchor ? [{ level: heading.level, anchor }] : [];
  });
  // the first heading is the title when nothing stands beside it on its level
  const [first] = headings;
  const below = first && headings.slice(1).every((h) => h.level > first.level) ? headings.slice(1) : headings;
  const level = Math.min(...below.map((h) => h.level));
  const top = below.filter((h) => h.level === level);
  return top.map(({ anchor }, i) => ({
    part: { id: anchor.id, number: null, title: nameOf(anchor.text) },
    line: anchor.line,
    endLine: (top[i + 1]?.anchor.line ?? Number.POSITIVE_INFINITY) - 1,
  }));
}

export function documentPartsOf(markdown: string, kind: string): DocumentParts {
  const anchors = sourceAnchorsOf(markdown, kind);
  const requirements = anchors.filter((a) => a.kind === 'requirement' && !a.of);
  const ranges: Range[] =
    requirements.length > 0
      ? requirements.map((a) => ({ part: { id: a.id, number: numberOf(a.id), title: nameOf(a.text) }, line: a.line, endLine: a.endLine }))
      : sectionsOf(markdown, anchors);
  const shown = ranges.slice(0, DOCUMENT_PARTS_MAX);
  const lines = shown.length > 0 ? markdown.split('\n') : [];
  const words = shown.map((r) => searchWords(lines.slice(r.line - 1, r.endLine === Number.POSITIVE_INFINITY ? undefined : r.endLine).join('\n')));
  const lineOf = new Map(anchors.map((a) => [a.id, a.line]));
  const at = (line: number) => {
    // the last one that begins above it: a rule of one line can stand below the criteria of a requirement
    const i = shown.findLastIndex((r) => line >= r.line && line <= r.endLine);
    return i < 0 ? null : i;
  };
  return {
    parts: shown.map((r) => r.part),
    more: ranges.length - shown.length,
    size: words.reduce((n, w) => n + w.length, 0),
    withAnchor(anchor) {
      const line = lineOf.get(anchor) ?? lineOf.get(requirementOf(anchor) ?? '');
      return line === undefined ? null : at(line);
    },
    withQuote: (quote) => placeOf(words, quote),
    withWords(text) {
      const wanted = searchWords(text).split(' ').filter(Boolean);
      return wanted.length === 0 ? [] : words.flatMap((w, i) => (wanted.every((one) => w.includes(one)) ? [i] : []));
    },
  };
}

function placeOf(texts: readonly string[], { exact, prefix, suffix }: QuotedPlace): number | null {
  const quote = searchWords(exact);
  if (quote === '') return null;
  const having = (words: string, among: readonly number[]) => among.filter((i) => texts[i]!.includes(words));
  const found = having(quote, [...texts.keys()]);
  if (found.length === 1) return found[0]!;
  if (found.length > 1) {
    // the same words stand in several parts: what stood around them says which one is meant
    for (const around of [`${prefix ?? ''}${exact}${suffix ?? ''}`, `${prefix ?? ''}${exact}`, `${exact}${suffix ?? ''}`]) {
      const one = having(searchWords(around), found);
      if (one.length === 1) return one[0]!;
    }
    return null;
  }
  // the text was changed since
  const wanted = quote.split(' ');
  if (wanted.length < LONG_QUOTE_WORDS) return null;
  const shares = texts.map((text) => {
    const has = new Set(text.split(' '));
    return wanted.filter((w) => has.has(w)).length / wanted.length;
  });
  const most = Math.max(...shares);
  return most >= MOST_WORDS && shares.filter((s) => s === most).length === 1 ? shares.indexOf(most) : null;
}
