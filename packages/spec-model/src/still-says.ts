/**
 * QAL-2: which other sentences still say a value that a rule no longer has. A meeting turns "more than 14 days" into "more
 * than 21 days" in one rule; two lines below, another rule of the same page still says 14, and so does the design. Each of
 * them was right a minute ago, and nothing about them changed, so nothing told anybody.
 *
 * What is one value, however it is written, `value-places.ts` says (SOU-3), for this as for the search of a whole project. Here only
 * what is certain counts: the value with its unit ("two weeks" is 14 days; in a list the unit stands once, behind the last one), or a
 * number of two digits at least with the same thing behind it. Pure and browser-safe.
 */
import { placesOfValue, swappedValues, textPieces, type ValueSwap } from './value-places.ts';

/** A value that was exchanged for another, as both are written; `now` is null when none took its place. */
export interface ValueChange {
  was: string;
  now: string | null;
}

/** A number that is worth looking for: with a unit, or of two digits at least. */
const telling = (was: string, now: string): ValueSwap[] => swappedValues(was, now).filter(({ was: v }) => v.unit !== '' || v.written.replace(/\D/g, '').length >= 2);
const asWritten = ({ was, now }: ValueSwap): ValueChange => ({ was: was.written, now: now?.written ?? null });

/** The values that the words `now` have in place of those in `was`; empty when no number changed. */
export const valueChanges = (was: string, now: string): ValueChange[] => telling(was, now).map(asWritten);

/** Which of the values that a rule had and has no more another text still says. */
export function stillSays(was: string, now: string, other: string): ValueChange[] {
  const gone = telling(was, now);
  if (gone.length === 0) return [];
  const pieces = textPieces(other);
  return gone.filter((g) => placesOfValue(pieces, g.was).some((p) => p.fit === 'same')).map(asWritten);
}
