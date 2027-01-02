/**
 * What a document took from a source whose passage can be read in two ways (#2547, docs/specs/sources.md): the letter says `03/04/2027`, and the
 * requirement that names it says "3 April 2027". The page is clear, and nobody sees that somebody, or a program, has chosen. So the place says
 * it, until a person has said which one is meant; and when that is the other one, until the place says that one.
 *
 * Pure and browser-safe. The passages are the caller's: which values of them can be two was asked with the whole file beside them (`twoWaysIn`).
 */
import { sourceAnchorsOf } from './source-anchors.ts';
import { proseLines } from './terms.ts';
import type { TextLanguage } from './text-language.ts';
import { readingsIn, saidReader, shownLanguage, type TwoWays } from './two-ways.ts';

export const SPEC_SOURCE_TWO_WAYS = 'SPEC_SOURCE_TWO_WAYS';

/** A value of a quoted passage that can be two. */
export interface SourceValue extends Pick<TwoWays, 'kind' | 'written' | 'readings' | 'values'> {
  /** Which one is meant, as a person said; absent until somebody did. */
  meant?: 0 | 1;
}

/** What a person's word about a value is kept by: `03/04/2027`, `1.500 EUR`. */
export const sourceValueKey = ({ kind, written, values }: Pick<TwoWays, 'kind' | 'written' | 'values'>): string =>
  kind === 'day' ? written : `${written} ${values[0].slice(values[0].indexOf(' ') + 1)}`;

/** A source with such values, and the place that names it. */
export interface SourceWithValues {
  sourceId: string;
  /** As in `SourceAnchor.id`. */
  anchor: string;
  /** The file, the ticket or the page; empty for what somebody said. */
  name: string;
  values: readonly SourceValue[];
}

export interface TakenValue {
  sourceId: string;
  anchor: string;
  name: string;
  value: SourceValue;
  /** Which of the two the place says. */
  says: 0 | 1;
  /** Both, as the page with the place writes them. */
  readings: [string, string];
  /** 1-based; `written` is how the place says it. */
  line: number;
  column: number;
  written: string;
}

/** The places of a document that say one of two things that their source can mean, and nobody has said that it is this one. */
export function valuesTaken(markdown: string, kind: string, sources: readonly SourceWithValues[], project: TextLanguage = 'en'): TakenValue[] {
  if (sources.length === 0) return [];
  const anchors = sourceAnchorsOf(markdown, kind);
  const lines = proseLines(markdown, false);
  const language = shownLanguage(markdown) ?? project;
  const saidOf = saidReader();
  const found: TakenValue[] = [];
  for (const { sourceId, anchor, name, values } of sources) {
    const at = anchors.findIndex(({ id }) => id === anchor);
    const place = anchors[at];
    if (!place) continue;
    // a heading stands for its section
    const end = place.kind === 'heading' ? (anchors[at + 1]?.line ?? Number.POSITIVE_INFINITY) - 1 : place.endLine;
    const own = lines.filter(({ number }) => number >= place.line && number <= end);
    for (const value of values) {
      const said = own.flatMap(({ number, text }) => {
        const one = saidOf(value, text);
        return one ? [{ line: number, ...one }] : [];
      });
      const [first] = said;
      if (!first || said.some(({ reading }) => reading !== first.reading) || value.meant === first.reading) continue;
      found.push({ sourceId, anchor, name, value, says: first.reading, readings: readingsIn(value, language), line: first.line, column: first.at + 1, written: first.written });
    }
  }
  // one letter that two sources quote asks once
  const first = new Map(found.map((one) => [`${one.line}:${one.column}:${one.value.values.join()}`, one] as const).toReversed());
  return found.filter((one) => [...first.values()].includes(one)).sort((a, b) => a.line - b.line || a.column - b.column);
}
