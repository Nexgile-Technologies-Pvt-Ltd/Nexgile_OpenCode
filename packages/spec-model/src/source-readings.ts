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
  /** The other value of the same file that they said it of (`meantLike`). */
  like?: string;
}

/** What a person's word about a value is kept by: `03/04/2027`, `1.500 EUR`. */
export const sourceValueKey = ({ kind, written, values }: Pick<TwoWays, 'kind' | 'written' | 'values'>): string =>
  kind === 'day' ? written : `${written} ${values[0].slice(values[0].indexOf(' ') + 1)}`;

/** What is written first in a day, or the sign between the thousands, when `written` means this one of its two. */
const wayOf = (written: string, which: 0 | 1): string => {
  const sign = /[/.,]/.exec(written)?.[0];
  if (sign === '/') return which === 0 ? 'day' : 'month';
  return (sign === '.') === (which === 0) ? '.' : ',';
};

/**
 * What people said of other values of the same file, for one that nobody was asked about: one letter writes its days in one way, and its amounts.
 * Nothing where two answers contradict each other.
 */
export function meantLike({ kind, written }: Pick<TwoWays, 'kind' | 'written'>, said: ReadonlyArray<Pick<TwoWays, 'kind' | 'written'> & { meant: 0 | 1 }>): { meant: 0 | 1; like: string } | null {
  const own = said.filter((one) => one.kind === kind);
  const [way, other] = new Set(own.map((one) => wayOf(one.written, one.meant)));
  return way === undefined || other !== undefined ? null : { meant: wayOf(written, 0) === way ? 0 : 1, like: own[0]!.written };
}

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

/** The lines of the place that each of them stands at; one whose place is gone is left out. */
function placesOf<S extends { anchor: string }>(markdown: string, kind: string, sources: readonly S[]): Array<{ source: S; from: number; to: number }> {
  const anchors = sourceAnchorsOf(markdown, kind);
  return sources.flatMap((source) => {
    const at = anchors.findIndex(({ id }) => id === source.anchor);
    const place = anchors[at];
    // a heading stands for its section
    return place ? [{ source, from: place.line, to: place.kind === 'heading' ? (anchors[at + 1]?.line ?? Number.POSITIVE_INFINITY) - 1 : place.endLine }] : [];
  });
}

/**
 * The sources that a value was copied from as it is, where nobody has said yet which of its two is meant: whoever says it of the page says it of them.
 * Asked with the value's line and both things that it can be.
 */
export function copiedFrom(markdown: string, kind: string, sources: readonly SourceWithValues[]): (value: Pick<TwoWays, 'line' | 'written' | 'values'>) => string[] {
  const open = sources.filter(({ values }) => values.some(({ meant }) => meant === undefined));
  const places = open.length === 0 ? [] : placesOf(markdown, kind, open);
  return ({ line, written, values }) => places.flatMap(({ source, from, to }) =>
    line >= from && line <= to && source.values.some((one) => one.meant === undefined && one.written === written && one.values.join() === values.join()) ? [source.sourceId] : []);
}

/** The places of a document that say one of two things that their source can mean, and nobody has said that it is this one. */
export function valuesTaken(markdown: string, kind: string, sources: readonly SourceWithValues[], project: TextLanguage = 'en'): TakenValue[] {
  if (sources.length === 0) return [];
  const lines = proseLines(markdown, false);
  const language = shownLanguage(markdown) ?? project;
  const saidOf = saidReader();
  const found: TakenValue[] = [];
  for (const { source: { sourceId, anchor, name, values }, from, to } of placesOf(markdown, kind, sources)) {
    const own = lines.filter(({ number }) => number >= from && number <= to);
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
