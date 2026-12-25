/**
 * Counting with chance: how likely a result is when nothing has changed, and how many cases a claim needs.
 *
 * Only +, -, *, / and whole numbers: these give the same bits in every browser and program. `Math.log` and `Math.pow` do not.
 */

/** Where nothing else is said: a claim is wrong in at most one of 20 cases. */
export const CONFIDENCE = 0.95

function wholeNumber(name: string, value: number, least = 0): void {
  if (!Number.isSafeInteger(value) || value < least) throw new RangeError(`${name} is a whole number of at least ${least}, not ${value}`)
}

function share(name: string, value: number): void {
  if (!(value > 0 && value < 1)) throw new RangeError(`${name} lies between 0 and 1, not at ${value}`)
}

/** `count` / 2^`power` as a number; exact up to its last bits, also where 2^`power` is too large for a number. */
function overPowerOfTwo(count: bigint, power: number): number {
  const bits = count.toString(2).length
  const cut = Math.max(0, bits - 60)
  let result = Number(count >> BigInt(cut))
  for (let left = power - cut; left > 0; left--) result /= 2
  return result
}

/**
 * McNemar's exact test for two versions with one run of each case. `onlyBefore`: the cases that only the old version solved,
 * `onlyAfter`: those that only the new one solved. The result says how likely a split at least this uneven is when both are
 * equally good. Cases that both solved, or none, say nothing about the difference and are not asked for.
 */
export function mcnemarExact(onlyBefore: number, onlyAfter: number): number {
  wholeNumber('onlyBefore', onlyBefore)
  wholeNumber('onlyAfter', onlyAfter)
  const all = onlyBefore + onlyAfter
  if (all === 0) return 1
  const fewer = Math.min(onlyBefore, onlyAfter)
  let ways = 1n
  let sum = 1n
  for (let i = 0; i < fewer; i++) {
    ways = (ways * BigInt(all - i)) / BigInt(i + 1)
    sum += ways
  }
  return Math.min(1, overPowerOfTwo(sum, all - 1))
}

/** How likely `failures` or fewer are in `cases`, when each fails with the chance `rate`. */
export function atMost(failures: number, cases: number, rate: number): number {
  wholeNumber('failures', failures)
  wholeNumber('cases', cases)
  if (failures >= cases || rate <= 0) return 1
  if (rate >= 1) return 0
  // the likelihood of exactly `failures`, with the factors in an order that keeps the product near 1
  let term = 1
  let good = cases - failures
  for (let i = 1; i <= failures; i++) {
    term *= ((cases - failures + i) / i) * rate
    while (term > 1 && good > 0) {
      term *= 1 - rate
      good--
    }
  }
  while (good-- > 0) term *= 1 - rate
  let sum = term
  for (let i = failures; i > 0; i--) {
    term *= ((i / (cases - i + 1)) * (1 - rate)) / rate
    sum += term
  }
  return Math.min(1, sum)
}

export interface CasesNeeded {
  /** The error rate that the result shall rule out, such as 0.01. */
  errorRate: number
  /** How many cases may fail. 0 when nothing is said. */
  failures?: number
  confidence?: number
}

/** How many cases are needed to say "the error rate is below ..." when at most `failures` of them fail: 299 for 1% with none. */
export function casesNeeded({ errorRate, failures = 0, confidence = CONFIDENCE }: CasesNeeded): number {
  share('errorRate', errorRate)
  share('confidence', confidence)
  wholeNumber('failures', failures)
  const enough = (cases: number) => atMost(failures, cases, errorRate) <= 1 - confidence + 1e-12
  let high = failures + 1
  while (!enough(high)) high *= 2
  let low = failures
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2)
    if (enough(middle)) high = middle
    else low = middle
  }
  return high
}

/** The other way round: the error rate that this result rules out. With 0 failures in 299 cases it is 1%. */
export function errorRateBelow({ failures, cases, confidence = CONFIDENCE }: { failures: number; cases: number; confidence?: number }): number {
  share('confidence', confidence)
  if (failures > cases) throw new RangeError(`${failures} of ${cases} cases cannot have failed`)
  if (atMost(failures, cases, 1) > 0) return 1
  let low = 0
  let high = 1
  for (let i = 0; i < 60; i++) {
    const middle = (low + high) / 2
    if (atMost(failures, cases, middle) <= 1 - confidence) high = middle
    else low = middle
  }
  return high
}
