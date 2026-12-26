/**
 * What Bun 1.4.5 passes over when it compares two values, so that a test proves nothing. When `scripts/__tests__/test-matchers.test.ts` says
 * that Bun does it by itself, this file can go.
 *
 * `toMatchObject` compares times, maps, sets, patterns and the message of an error too. Bun passes over them: `expect({ at: new Date(1) }).toMatchObject({ at: new Date(2) })` is no failure there, so a test that looks at a
 * time in this way proves nothing. `toEqual` and `expect.objectContaining` do compare them. Here each such value of the expected object is
 * replaced by a matcher that does, and everything else stays with Bun.
 *
 * `toEqual` compares how many entries a list has. For Bun, entries that are `undefined` at the end of a list are as good as none:
 * `expect([1, undefined]).toEqual([1])` is no failure there. `rows.map((row) => names.get(row.id))` gives such a list when there are rows
 * too many, which is just what the test wants to see.
 */
import { expect } from 'bun:test'

interface Matchers {
  toMatchObject(expected: unknown, ...more: unknown[]): unknown
  toEqual(expected: unknown, ...more: unknown[]): unknown
  toStrictEqual(expected: unknown, ...more: unknown[]): unknown
  toBeKeptIn(kept: { received?: unknown }): unknown
}

/** What Bun does not look into. */
const isPassedOver = (value: unknown): boolean =>
  value instanceof Date || value instanceof Map || value instanceof Set || value instanceof RegExp || value instanceof Error || value instanceof Headers || value instanceof URLSearchParams

function isSame(received: unknown, expected: unknown): boolean {
  if (expected instanceof Error) return received instanceof Error && received.message === expected.message
  if (expected instanceof Headers || expected instanceof URLSearchParams) return received?.constructor === expected.constructor && Bun.deepEquals([...(received as typeof expected)], [...expected])
  return Bun.deepEquals(received, expected)
}

const isPlain = (value: object): boolean => [Object.prototype, null].includes(Object.getPrototypeOf(value))

/** The same object when nothing in it is passed over. */
function comparingAll(value: unknown, above: readonly unknown[] = []): unknown {
  if (isPassedOver(value)) return (expect as unknown as { toBeTheSame(expected: unknown): unknown }).toBeTheSame(value)
  if (typeof value !== 'object' || value === null || above.includes(value)) return value
  const inside = (one: unknown): unknown => comparingAll(one, [...above, value])
  if (Array.isArray(value)) {
    const made = value.map(inside)
    return made.some((one, at) => one !== value[at]) ? made : value
  }
  // A matcher such as `expect.any(Date)`, and what has a class of its own, is Bun's to compare
  if (!isPlain(value)) return value
  const made = Object.entries(value).map(([key, one]) => [key, inside(one)] as const)
  const changed = made.filter(([key, one]) => one !== (value as Record<string, unknown>)[key])
  return changed.length > 0 ? { ...value, ...Object.fromEntries(changed) } : value
}

export function compareTimesInToMatchObject(): void {
  expect.extend({
    toBeTheSame: (received: unknown, expected: unknown) => ({ pass: isSame(received, expected), message: () => `expected ${Bun.inspect(received)} to be the same as ${Bun.inspect(expected)}` }),
  })
  const matchers = Object.getPrototypeOf(expect(null)) as Matchers
  const { toMatchObject } = matchers
  matchers.toMatchObject = function (this: Matchers, expected, ...more) {
    return toMatchObject.call(this, comparingAll(expected), ...more)
  }
}

/** Whether two lists at the same place of both values have a different number of entries. A matcher such as `expect.arrayContaining` is Bun's to compare. */
function hasOtherLengths(received: unknown, expected: unknown, above: readonly unknown[] = []): boolean {
  if (typeof received !== 'object' || received === null || typeof expected !== 'object' || expected === null || received === expected || above.includes(expected)) return false
  const inside = (one: unknown, other: unknown): boolean => hasOtherLengths(one, other, [...above, expected])
  if (Array.isArray(expected)) return Array.isArray(received) && (received.length !== expected.length || expected.some((one, at) => inside(received[at], one)))
  if (expected instanceof Map) return received instanceof Map && [...expected].some(([key, one]) => inside(received.get(key), one))
  return isPlain(expected) && isPlain(received) && Object.entries(expected).some(([key, one]) => inside((received as Record<string, unknown>)[key], one))
}

export function compareLengthsInToEqual(): void {
  expect.extend({
    // Only a matcher is told what was received. It says yes, with and without `not`.
    toBeKeptIn(this: { isNot?: boolean }, received: unknown, kept: { received?: unknown }) {
      kept.received = received
      return { pass: !this.isNot, message: () => 'expected to be kept' }
    },
  } as Parameters<typeof expect.extend>[0])
  const matchers = Object.getPrototypeOf(expect(null)) as Matchers
  const { toEqual, toStrictEqual } = matchers
  matchers.toEqual = function (this: Matchers, expected, ...more) {
    const kept: { received?: unknown } = {}
    this.toBeKeptIn(kept)
    // Lists of other lengths are never the same for `toStrictEqual`, and it shows the entries that are `undefined`
    return (hasOtherLengths(kept.received, expected) ? toStrictEqual : toEqual).call(this, expected, ...more)
  }
}
