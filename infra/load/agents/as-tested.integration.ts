/** The tests of the example `refund`, many at once on a bad day and with a system that takes only so many calls: each ends as it ends alone. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { type Difference, type Ended, ManyAtOnce } from './as-tested.ts'

const EXAMPLE = join(import.meta.dir, '../../../packages/agent-runtime/examples/refund')
/** How often each test runs beside all the others. A person who looks for more than this test does sets a larger number. */
const COPIES = Number(process.env.COPIES ?? 8)
const MINUTE = 60_000

const files = new Map(readdirSync(EXAMPLE, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(EXAMPLE, path)).isFile()).map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(EXAMPLE, path)))]))
/** Nothing that goes wrong here needs an attempt of `retry`. So the read and the booking have only one, and a case that lives on the others is found. */
const WORKFLOW = 'workflows/refund.yaml'
const withTries = readFileSync(join(EXAMPLE, WORKFLOW), 'utf8')
const withoutTries = withTries.replaceAll(/^ +retry: \{ attempts: 6, .*\n/gm, '')
files.set(WORKFLOW, new TextEncoder().encode(withoutTries))

/** Each of them happens so often, at the first bookings. */
const often = Math.ceil(COPIES / 2)
const faults = [
  { fault: 'lost_answer' as const, times: often }, { fault: 'late' as const, after_ms: 300, times: often }, { fault: 'error_500' as const, times: often }, { fault: 'slow' as const, ms: 500, times: often },
  { fault: 'limit_429' as const, retry_after: 1, times: often },
  // longer than a call waits: the step waits
  { fault: 'limit_429' as const, retry_after: 7, times: 2 },
]
/** So many calls does the finance system take in a window. Whoever comes later is told to come after it: longer than a call waits, so the case waits. */
const WINDOW = { ms: 8_000, takes: 60 }
let taken: number[] = []

/**
 * Two letters of a day want the money for one invoice, and there is one refund. The second letter hears of that refund, or it looks at the invoice so
 * late that the money is back already, and the rule says so. Both are right, alone and among all others, so what it heard is left out.
 */
function withoutSecondLetter(test: string, { inner, ...rest }: Ended) {
  if (test !== 'two-letters-at-once') return { inner, ...rest }
  const others = inner.filter(({ rules }) => !rules.some(({ row }) => row === 'refunded-before')).map((run) => JSON.stringify(run))
  return { ...rest, letters: inner.length, inner: [...new Set(others)] }
}
const really = (different: Difference[]): Difference[] => different.filter(({ test, end, alone }) => !Bun.deepEquals(withoutSecondLetter(test, end), withoutSecondLetter(test, alone), true))

let kind: 'bad' | 'full' = 'bad'
let many: ManyAtOnce
beforeAll(async () => {
  expect(withTries.split('\n')).toHaveLength(withoutTries.split('\n').length + 2)
  many = await ManyAtOnce.open({
    files,
    copies: COPIES,
    rounds: 2,
    faultOf({ method }) {
      if (kind === 'bad') {
        if (method !== 'POST') return null
        const next = faults.find(({ times }) => times > 0)
        if (!next) return null
        next.times--
        return next
      }
      const now = Date.now()
      taken = taken.filter((at) => now - at < WINDOW.ms)
      if (taken.length < WINDOW.takes) {
        taken.push(now)
        return null
      }
      return { fault: 'limit_429', retry_after: Math.ceil((taken[0]! + WINDOW.ms - now) / 1000) }
    },
  })
  await many.playAlone()
}, 3 * MINUTE)
afterAll(() => many?.close(), MINUTE)

test(`${COPIES} copies of each test at once end as the test alone, on a bad day too`, async () => {
  const different = await many.playMany(async () => {
    const [{ running }] = (await many.all.owner`select count(*)::int as running from runs where state = 'running'`) as [{ running: number }]
    expect(running).toBeGreaterThan(5)
    await many.all.kill(0)
    await many.all.addProgram()
  })
  expect(really(different)).toEqual([])
  // it was a bad day: each fault was met, calls were sent again, and a booking that the system did not take was asked for once more
  expect(faults.map(({ times }) => times)).toEqual(faults.map(() => 0))
  const { again, waited, open } = await many.counts()
  expect(again).toBeGreaterThan(0)
  expect(waited).toBeGreaterThan(0)
  expect(open).toBe(0)
}, 10 * MINUTE)

test('more cases than the finance system takes: each waits for its turn, and none ends otherwise', async () => {
  kind = 'full'
  const before = await many.counts()
  expect(really(await many.playMany())).toEqual([])
  const { waited, open } = await many.counts()
  expect(waited - before.waited).toBeGreaterThan(5)
  expect(open).toBe(0)
}, 10 * MINUTE)
