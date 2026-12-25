/** `bun:test` for Node.js, as far as the tests of this package use it. `scripts/test-in-node.ts` puts it in the place of `bun:test`. */
import assert from 'node:assert/strict'
import { after as afterAll, afterEach, before as beforeAll, beforeEach, describe as group, test as single } from 'node:test'
import { format } from 'node:util'

type Body = (...values: never[]) => unknown

const each =
  (run: (name: string, body: () => unknown, timeout?: number) => void) =>
  (rows: readonly unknown[]) =>
  (name: string, body: Body, timeout?: number) => {
    for (const row of rows) {
      const values = Array.isArray(row) ? row : [row]
      const wanted = (name.match(/%[a-z]/g) ?? []).length
      run(format(name, ...values.slice(0, wanted)), () => body(...(values as never[])), timeout)
    }
  }
const run = (name: string, body: () => unknown, timeout?: number) => void single(name, { timeout: timeout ?? 20_000 }, async () => void (await body()))
const skipped = (name: string) => void single(name, { skip: true }, () => {})
export const test = Object.assign(run, { each: each(run), skipIf: (skip: boolean) => (skip ? skipped : run) })
const open = (name: string, body: () => unknown) => void group(name, () => void body())
export const describe = Object.assign(open, { each: each(open) })
export { afterAll, afterEach, beforeAll, beforeEach }

/** A place in an expected value that takes more than one value. */
class Matching {
  constructor(readonly fits: (value: unknown) => boolean, readonly words: string) {}
}

function same(value: unknown, wanted: unknown, partly: boolean, at = 'the value'): void {
  if (wanted instanceof Matching) return assert.ok(wanted.fits(value), `${at}: ${format('%o', value)} is not ${wanted.words}`)
  const plain = (one: unknown): one is Record<string, unknown> => typeof one === 'object' && one !== null && [Object.prototype, null].includes(Object.getPrototypeOf(one) as null)
  if (Array.isArray(wanted) && Array.isArray(value)) {
    assert.equal(value.length, wanted.length, `${at} has ${value.length} items and not ${wanted.length}: ${format('%o', value)}`)
    return wanted.forEach((item, index) => same(value[index], item, partly, `${at}[${index}]`))
  }
  if (!plain(wanted) || !plain(value)) return assert.deepEqual(value, wanted, `${at}: ${format('%o is not %o', value, wanted)}`)
  // As in Bun, a field with nothing in it is the same as no field
  const names = (one: Record<string, unknown>) => Object.keys(one).filter((name) => one[name] !== undefined)
  for (const name of new Set([...names(wanted), ...(partly ? [] : names(value))])) same(value[name], wanted[name], partly, `${at}.${name}`)
}

function matchers(value: unknown, not: boolean) {
  const check = (holds: () => void) => {
    if (!not) return holds()
    assert.throws(holds, assert.AssertionError, 'This holds, but it must not.')
  }
  const has = (whole: unknown, part: unknown) => (typeof whole === 'string' ? whole.includes(part as string) : [...(whole as Iterable<unknown>)].includes(part))
  return {
    toBe: (wanted: unknown) => check(() => assert.ok(Object.is(value, wanted), format('%o is not %o', value, wanted))),
    toEqual: (wanted: unknown) => check(() => same(value, wanted, false)),
    toMatchObject: (wanted: unknown) => check(() => same(value, wanted, true)),
    toMatch: (wanted: RegExp) => check(() => assert.match(value as string, wanted)),
    toStartWith: (wanted: string) => check(() => assert.ok((value as string).startsWith(wanted), format('%o does not begin with %o', value, wanted))),
    toContain: (wanted: unknown) => check(() => assert.ok(has(value, wanted), format('%o does not hold %o', value, wanted))),
    toHaveLength: (wanted: number) => check(() => assert.equal((value as { length: number }).length, wanted, format('%o', value))),
    toBeNull: () => check(() => assert.equal(value, null)),
    toBeUndefined: () => check(() => assert.equal(value, undefined)),
    toBeInstanceOf: (wanted: new (...values: never[]) => unknown) => check(() => assert.ok(value instanceof wanted)),
    toBeLessThan: (wanted: number) => check(() => assert.ok((value as number) < wanted, `${value as number} is not less than ${wanted}`)),
    toBeLessThanOrEqual: (wanted: number) => check(() => assert.ok((value as number) <= wanted, `${value as number} is not at most ${wanted}`)),
    toBeGreaterThan: (wanted: number) => check(() => assert.ok((value as number) > wanted, `${value as number} is not more than ${wanted}`)),
    toBeGreaterThanOrEqual: (wanted: number) => check(() => assert.ok((value as number) >= wanted, `${value as number} is not at least ${wanted}`)),
  }
}

export const expect = Object.assign(
  (value: unknown) => ({
    ...matchers(value, false),
    not: matchers(value, true),
    rejects: { toThrow: (part: string) => assert.rejects(value as Promise<unknown>, (error: Error) => error.message.includes(part)) },
  }),
  { stringContaining: (part: string) => new Matching((value) => typeof value === 'string' && value.includes(part), `a text with ${JSON.stringify(part)}`) },
)
