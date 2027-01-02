/** Where a share of all values lies: the one in the middle, or the one below which nine of ten are. Each value stands there with how often it is there. */
import { add, compare, divide, type Exact, multiply, parseExact, subtract, wholeNumber } from '../expr/number.ts'
import type { Share } from '../expr/tree.ts'

export const MIDDLE: Share = { at: '0.5', isOne: false }

/** The place lies among values that the source has put together, so nobody knows what stands there. It would happen if somebody put two groups together afterwards, and no number is better than one of the two ends. */
class NotAmongThem extends Error {
  override readonly name = 'NotAmongThem'
  constructor() { super('The value at this place did not come from the source.') }
}

/**
 * As `percentile_cont` and `percentile_disc` of the standard say it. Between two values it lies as far from the one to the other as the share does: the middle of 2 and 4 is 3. With `isOne` it is the
 * first value that has the share with all that are below it, so nine of ten orders are shipped within so many days, and these are days that there were. A line can stand for several values, from `value`
 * up to `last`, and between two lines no value lies in both. Throws `NotAmongThem` when the place is in such a one.
 */
export function valueAt(values: ReadonlyArray<{ value: Exact; many: bigint; last?: Exact | null }>, { at, isOne }: Share): Exact | null {
  const there = values.filter(({ many }) => many > 0n).sort((a, b) => compare(a.value, b.value))
  const all = there.reduce((sum, { many }) => sum + many, 0n)
  if (all === 0n) return null
  /** `place`: 0 for the smallest one. */
  const valueOf = (place: bigint): Exact => {
    let before = 0n
    for (const { value, many, last = null } of there) {
      before += many
      if (place >= before) continue
      if (last !== null && compare(last, value) !== 0) throw new NotAmongThem()
      return value
    }
    throw new Error('There is no such place.')
  }
  const share = parseExact(at)!
  const upTo = multiply(wholeNumber(isOne ? all : all - 1n), share)
  const whole = upTo.num / upTo.den
  const isBetween = upTo.num % upTo.den !== 0n
  if (isOne) return valueOf(isBetween ? whole : whole - 1n)
  const low = valueOf(whole)
  return isBetween ? add(low, multiply(subtract(valueOf(whole + 1n), low), subtract(upTo, divide(wholeNumber(whole), wholeNumber(1))))) : low
}
