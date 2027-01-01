/**
 * What a document of Specs uses of the company map (USE-5, docs/specs/terms.md#words-of-the-company-map): which of its entries stand in it and in which requirements, and which numbers a requirement
 * wants to be above or below something. Read by a program, out of the text alone.
 *
 * Pure and browser-safe.
 */
import { entryOfTerm } from './map-words.ts';
import { numberTargetAt, type NumberTarget } from './number-targets.ts';
import { sourceAnchorsOf } from './source-anchors.ts';
import { termPlacesIn, type Term } from './terms.ts';

/** A requirement with a number of the map as its target. */
export interface ReadTarget extends NumberTarget {
  /** The id of the number: `returns-on-time`. */
  number: string;
  /** `1.2`, `REQ-CHK-003`. Null: it stands in no requirement. */
  requirement: string | null;
}

export interface MapRead {
  /** By the name of the entry (`number/returns-on-time`): the requirements in which it stands, in their order. None: it stands somewhere else in the document. */
  entries: Record<string, string[]>;
  targets: ReadTarget[];
}

/** So many entries, requirements of one and targets are kept of a document. */
export const MAP_READ_LIMITS = { entries: 1_000, requirements: 50, targets: 200 } as const;
const L = MAP_READ_LIMITS;
const NUMBER = 'number/';
/** A line that begins something new, and does not go on with the sentence before it. */
const NEW_BLOCK = /^\s*(?:#{1,6}\s|[-*+]\s|\d{1,9}[.)]\s|\||$)/;

/** `kind`: of the document. `terms`: `termsOfMap` together with the project's own, which go first and are not counted. */
export function readMapIn(markdown: string, kind: string, terms: readonly Term[]): MapRead {
  const found = termPlacesIn(markdown, terms);
  const read: MapRead = { entries: {}, targets: [] };
  if (!found.some(({ places }) => places.some(({ termId }) => entryOfTerm(termId) !== null))) return read;
  const anchors = sourceAnchorsOf(markdown, kind).filter((anchor) => anchor.kind !== 'heading');
  // the smallest place around the line: a criterion stands inside of its requirement
  const requirementAt = (line: number): string | null =>
    anchors.filter((anchor) => anchor.line <= line && line <= anchor.endLine).reduce<(typeof anchors)[number] | null>((least, one) => (least === null || one.endLine - one.line <= least.endLine - least.line ? one : least), null)?.id ?? null;
  const lines = markdown.replace(/^\ufeff/, '').split(/\r?\n/);
  const seen = new Set<string>();
  for (const { line, text, places } of found) {
    const requirement = requirementAt(line);
    // a sentence that goes on in the next line of its paragraph
    const next = lines[line] ?? '';
    const whole = NEW_BLOCK.test(next) ? text : `${text} ${next.trim()}`;
    for (const { termId, from, to } of places) {
      const entry = entryOfTerm(termId);
      if (entry === null) continue;
      const of = read.entries[entry] ?? (Object.keys(read.entries).length < L.entries ? (read.entries[entry] = []) : null);
      if (of && requirement !== null && !of.includes(requirement) && of.length < L.requirements) of.push(requirement);
      if (!of || !entry.startsWith(NUMBER) || read.targets.length >= L.targets) continue;
      const target = numberTargetAt(whole, from, to);
      const number = entry.slice(NUMBER.length);
      const key = target && JSON.stringify([number, requirement, target]);
      if (!target || seen.has(key!)) continue;
      seen.add(key!);
      read.targets.push({ number, requirement, ...target });
    }
  }
  return read;
}
