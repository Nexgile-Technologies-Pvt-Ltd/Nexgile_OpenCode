/**
 * QAL-2: which other sentences still say a value that a rule no longer has. A meeting turns "more than 14 days" into "more
 * than 21 days" in one rule; two lines below, another rule of the same page still says 14, and so does the design. Each of
 * them was right a minute ago, and nothing about them changed, so nothing told anybody.
 *
 * Only numbers count, as `rule-numbers.ts` reads them: with their unit, however they are written ("two weeks" is 14 days).
 * In a list the unit stands once, behind the last one: "at exactly 14, 28 or 60 days". A number that has no unit at all counts
 * from two digits on: a 5 is in too many sentences. Pure and browser-safe.
 */
import { ruleNumbers, type RuleNumber } from './rule-numbers.ts';

/** A value that was exchanged for another, as both are written; `now` is null when none took its place. */
export interface ValueChange {
  was: string;
  now: string | null;
}

const unitOf = (n: RuleNumber): string => n.key.split(' ')[1] ?? '';
const amounts = (text: string): RuleNumber[] => ruleNumbers(text).filter((n) => !n.article && (!n.word || unitOf(n) !== ''));

const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
/** A number that is worth looking for: with a unit, or of two digits at least. */
const isTelling = (n: RuleNumber): boolean => unitOf(n) !== '' || n.written.replace(/\D/g, '').length >= 2;

interface Exchanged extends ValueChange {
  key: string;
  /** The number in a list whose unit stands behind the last one; null for a number without a unit. */
  listed: RegExp | null;
}

function exchanged(was: string, now: string): Exchanged[] {
  const [before, after] = [amounts(was), amounts(now)];
  const [had, has] = [new Set(before.map((n) => n.key)), new Set(after.map((n) => n.key))];
  const added = after.filter((n) => !had.has(n.key));
  return before
    .filter((n) => !has.has(n.key))
    .map((n) => {
      // the new one of the same unit, else the next one
      const at = Math.max(0, added.findIndex((a) => unitOf(a) === unitOf(n)));
      const [next] = added.splice(at, 1);
      const [, digits, unit] = /^(\d[\d.,]*)[\s\u00a0\u202f-]?(\D+)$/u.exec(n.written) ?? [];
      const listed = digits && unit ? new RegExp(`(?<![\\p{L}\\p{N}_.,-])${escaped(digits)}(?:\\s?(?:,|[-–/]|\\p{L}{1,4})\\s?\\d[\\d.,]*\\d|\\s?(?:,|[-–/]|\\p{L}{1,4})\\s?\\d){1,6}[\\s\\u00a0\\u202f-]?${escaped(unit)}(?![\\p{L}\\p{N}])`, 'iu') : null;
      return { was: n.written, now: next?.written ?? null, key: n.key, listed };
    });
}

/** The values that the words `now` have in place of those in `was`; empty when no number changed. */
export const valueChanges = (was: string, now: string): ValueChange[] => exchanged(was, now).map(({ was: before, now: after }) => ({ was: before, now: after }));

/** Which of the values that a rule had and has no more another text still says. */
export function stillSays(was: string, now: string, other: string): ValueChange[] {
  const gone = exchanged(was, now);
  if (gone.length === 0) return [];
  const there = new Set(amounts(other).filter(isTelling).map((n) => n.key));
  return gone.filter((g) => there.has(g.key) || g.listed?.test(other) === true).map(({ was: before, now: after }) => ({ was: before, now: after }));
}
