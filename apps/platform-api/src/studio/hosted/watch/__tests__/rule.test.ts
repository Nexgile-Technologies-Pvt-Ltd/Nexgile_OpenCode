/** RDY-8: the rule by which the uptime of a hosted Runtime is counted, against thirty made-up months, the calculator that customers get, and each corner by hand. */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { monthFile } from '../month.ts'
import { breaksOf, count, DAY, dayOf, HOUR, kindAt, knownUntil, LATE_MS, type LooksOfHour, MINUTE, minutesIn, monthAfter, monthOf, type Span, startOfMonth, uptimeOf, verdictOf } from '../rule.ts'

const CALCULATOR = join(import.meta.dir, '../../../../../../../scripts/hosted-uptime.py')
const folder = mkdtempSync(join(tmpdir(), 'uptime-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

type Row = LooksOfHour & { ms: number[] }
const MS = Array<number>(60).fill(100)
/** Each place's letters from a full hour on. */
const rowsOf = (from: number, letters: Record<string, string>): Row[] =>
  Object.entries(letters).flatMap(([place, all]) => Array.from({ length: Math.ceil(all.length / 60) }, (_, i) => ({ hour: from + i * HOUR, place, results: all.slice(i * 60, i * 60 + 60).padEnd(60, '.'), ms: MS })))

/** What the customer gets from the calculator, a program that shares nothing with the platform. */
async function calculated(name: string, month: string, file: string): Promise<{ up: number; down: number; partly: number; uptime: string | null }> {
  const path = join(folder, `${name}-${month}.csv`)
  writeFileSync(path, file)
  const program = Bun.spawn(['python3', '-I', CALCULATOR, path, '--json'], { stdout: 'pipe', stderr: 'pipe' })
  const [out, err] = await Promise.all([new Response(program.stdout).text(), new Response(program.stderr).text()])
  expect([await program.exited, err]).toEqual([0, ''])
  return JSON.parse(out)
}
const inWords = (hundredths: number | null): string | null => (hundredths === null ? null : `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')}`)

const T = Date.parse('2026-12-12T10:00:00Z')

describe('a minute', () => {
  const cases: Array<[string, ReturnType<typeof verdictOf>, string]> = [
    ['uu', 'up', 'both places got everything'], ['nn', 'up', 'the customer has no check package'], ['up', 'up', 'one place alone did not reach it'], ['pp', 'down', 'nobody got the page'], ['hc', 'down', 'each place missed something else'],
    ['px', 'down', 'one of the two places is broken itself, and the other one got nothing'], ['ux', 'up', 'one of them is broken, and the other one got everything'], ['p.', 'down', 'one of them did not look'],
    ['xx', 'silent', 'both are broken'], ['..', 'silent', 'nobody looked'], ['x.', 'silent', 'one is broken, and one did not look'],
  ]
  for (const [looks, verdict, why] of cases) test(`${looks} is ${verdict}: ${why}`, () => expect(verdictOf([...looks])).toBe(verdict))
})

describe('a window', () => {
  const planned: Span = { kind: 'planned', from: T + 90_000, until: T + 5 * MINUTE }
  test('takes each minute that it touches, and no other', () => {
    expect([0, 1, 2, 3, 4, 5].map((m) => kindAt([planned], T + m * MINUTE))).toEqual([null, 'planned', 'planned', 'planned', 'planned', null])
  })
  test('a stop comes before a planned one, and that before a change of size', () => {
    const stopped: Span = { kind: 'stopped', from: T + 3 * MINUTE, until: null }
    const asked: Span = { kind: 'asked', from: T, until: T + 2 * MINUTE }
    expect([0, 1, 2, 3, 99].map((m) => kindAt([planned, asked, stopped], T + m * MINUTE))).toEqual(['asked', 'planned', 'planned', 'stopped', 'stopped'])
    expect(minutesIn([planned, asked, stopped], T, T + 10 * MINUTE)).toEqual({ asked: 1, planned: 2, stopped: 7 })
  })
  test('what is measured in it counts neither way, and what lasts longer than it does', () => {
    const rows = rowsOf(T, { fra: 'uuppppppuuuuu', par: 'uuppppppuuuuu' })
    expect(count(rows, [], T, T + HOUR)).toEqual({ up: 7, down: 6, partly: 0 })
    // planned until minute 5: the minutes 5, 6 and 7 are a break
    expect(count(rows, [planned], T, T + HOUR)).toEqual({ up: 6, down: 3, partly: 0 })
    expect(breaksOf(rows, [planned], T, T + HOUR)).toEqual([{ began: T + 5 * MINUTE, ended: T + 8 * MINUTE, minutes: 3, what: 'p', places: ['fra', 'par'], isStopped: false }])
  })
})

describe('a break', () => {
  const at = (m: number) => T + m * MINUTE
  test('begins with the first minute that is down and ends with the first of three good ones', () => {
    expect(breaksOf(rowsOf(T, { fra: 'uuhhhuuu', par: 'uuchhuuu' }), [], T, at(8))).toEqual([{ began: at(2), ended: at(5), minutes: 3, what: 'h', places: ['fra', 'par'], isStopped: false }])
    expect(breaksOf(rowsOf(T, { fra: 'uuhhhuu', par: 'uuchhuu' }), [], T, at(7))).toEqual([{ began: at(2), ended: null, minutes: 3, what: 'h', places: ['fra', 'par'], isStopped: false }])
  })
  test('one that comes back within three minutes is the same one', () => {
    expect(breaksOf(rowsOf(T, { fra: 'pupuupuuuu', par: 'pupuupuuuu' }), [], T, at(10))).toEqual([{ began: at(0), ended: at(6), minutes: 3, what: 'p', places: ['fra', 'par'], isStopped: false }])
    expect(breaksOf(rowsOf(T, { fra: 'puuupuuu', par: 'puuupuuu' }), [], T, at(8)).map(({ began, minutes }) => [began, minutes])).toEqual([[at(0), 1], [at(4), 1]])
  })
  test('a minute that nobody measured neither ends it nor makes it longer', () => {
    expect(breaksOf(rowsOf(T, { fra: 'pp..xxuu.u', par: 'pp......xx' }), [], T, at(10))).toEqual([{ began: at(0), ended: at(6), minutes: 2, what: 'p', places: ['fra', 'par'], isStopped: false }])
  })
  test('one place alone makes none', () => expect(breaksOf(rowsOf(T, { fra: 'uupppuuu', par: 'uuuuuuuu' }), [], T, at(8))).toEqual([]))
  test('over the end of a month: one break, and each month has its own minutes', () => {
    const start = Date.parse('2026-11-30T23:00:00Z')
    const letters = `${'u'.repeat(50)}${'p'.repeat(25)}${'u'.repeat(45)}`
    const rows = rowsOf(start, { fra: letters, par: letters })
    const [december, january] = [startOfMonth('2026-12'), startOfMonth('2027-01')]
    expect(breaksOf(rows, [], start, start + 2 * HOUR)).toEqual([{ began: start + 50 * MINUTE, ended: start + 75 * MINUTE, minutes: 25, what: 'p', places: ['fra', 'par'], isStopped: false }])
    expect(count(rows, [], startOfMonth('2026-11'), december)).toEqual({ up: 50, down: 10, partly: 0 })
    expect(count(rows, [], december, january)).toEqual({ up: 45, down: 15, partly: 0 })
  })
  test('when the customer stops the Runtime, its break is over, and another one begins after that', () => {
    const rows = rowsOf(T, { fra: 'uppppppppuuu', par: 'uppppppppuuu' })
    expect(breaksOf(rows, [{ kind: 'stopped', from: at(3) + 20_000, until: at(6) + 20_000 }], T, at(12))).toEqual([
      { began: at(1), ended: at(3), minutes: 2, what: 'p', places: ['fra', 'par'], isStopped: true }, { began: at(7), ended: at(9), minutes: 2, what: 'p', places: ['fra', 'par'], isStopped: false },
    ])
  })
  test('hours without a row are passed over', () => {
    const rows = [...rowsOf(T, { fra: `${'u'.repeat(59)}p` }), ...rowsOf(T + 5 * DAY, { fra: 'puuu' })]
    expect(breaksOf(rows, [], T, T + 6 * DAY)).toEqual([{ began: at(59), ended: T + 5 * DAY + MINUTE, minutes: 2, what: 'p', places: ['fra'], isStopped: false }])
  })
})

describe('until when it is known', () => {
  const places = ['fra', 'par']
  const known = (letters: Record<string, string>, now: number, from = T + 10 * MINUTE) => (knownUntil(rowsOf(T, letters), places, from, T, now) - T) / MINUTE
  const good = 'u'.repeat(10)
  test('as soon as each place has said something', () => {
    expect(known({ fra: `${good}p`, par: `${good}p` }, T + 10 * MINUTE + 30_000)).toBe(11)
    expect(known({ fra: `${good}p`, par: good }, T + 10 * MINUTE + 30_000)).toBe(10)
    expect(known({ fra: good, par: good }, T + 10 * MINUTE + 30_000)).toBe(10)
  })
  test('nobody waits longer than it takes', () => {
    expect(known({ fra: `${good}p`, par: good }, T + 10 * MINUTE + LATE_MS)).toBe(11)
    expect(known({ fra: `${good}p`, par: good }, T + 10 * MINUTE + LATE_MS - 1)).toBe(10)
    expect(known({}, T + 5 * HOUR)).toBe(5 * 60 - 1)
  })
  test('nobody waits for a place that said nothing for three minutes', () => {
    expect(known({ fra: `${good}p`, par: `${good.slice(0, 6)}` }, T + 10 * MINUTE + 30_000)).toBe(11)
    expect(known({ fra: `${good}p`, par: `${good.slice(0, 8)}` }, T + 10 * MINUTE + 30_000)).toBe(10)
  })
  test('in the first minutes of a Runtime each place is waited for', () => {
    expect((knownUntil(rowsOf(T, { fra: 'p' }), places, T, T, T + 30_000) - T) / MINUTE).toBe(0)
  })
})

test('the uptime is cut after two decimals and never made nicer', () => {
  expect([uptimeOf({ up: 0, down: 0 }), uptimeOf({ up: 1, down: 0 }), uptimeOf({ up: 0, down: 1 })]).toEqual([null, 10_000, 0])
  // 14 minutes of December: 99.968… %
  expect(uptimeOf({ up: 44_640 - 14, down: 14 })).toBe(9996)
  // one minute of a year is never a hundred percent
  expect(uptimeOf({ up: 525_599, down: 1 })).toBe(9999)
})

test('the months follow each other over the end of a year', () => {
  expect([monthAfter('2026-12'), monthAfter('2027-01', -1), monthAfter('2026-03', -13), monthOf(startOfMonth('2028-02') + 28 * DAY), dayOf(startOfMonth('2028-02') + 28 * DAY)]).toEqual(['2027-01', '2026-12', '2025-02', '2028-02', '2028-02-29'])
})

// ── thirty made-up months ────────────────────────────────────────────────────

/** Always the same numbers for the same seed. */
function dice(seed: number): (below: number) => number {
  let state = (seed * 2_654_435_761) >>> 0
  return (below) => {
    state = (Math.imul(state ^ (state >>> 15), 2_246_822_519) + 1) >>> 0
    return ((state ^ (state >>> 13)) >>> 0) % below
  }
}

/** One month as it could have been: places that break, breaks of all lengths, windows that lie over each other, a beginning in the middle, and minutes that nobody measured. */
function madeUp(n: number) {
  const roll = dice(n + 1)
  const month = monthAfter('2025-01', n)
  const [first, last] = [startOfMonth(month), startOfMonth(monthAfter(month))]
  const minutes = (last - first) / MINUTE
  const places = ['fra', 'par', 'ams'].slice(0, n % 5 === 0 ? 3 : 2)
  const letters = places.map(() => Array.from({ length: minutes }, (): string => (n % 7 === 3 ? 'n' : 'u')))
  const put = (whom: number[], what: string, times: number, longest: number) => {
    for (let i = 0; i < times; i++) {
      const from = roll(minutes)
      const length = 1 + roll(longest)
      for (let m = from; m < Math.min(minutes, from + length); m++) for (const p of whom) letters[p]![m] = what === '?' ? 'phc'[roll(3)]! : what
    }
  }
  const all = places.map((_, p) => p)
  put(all, '?', roll(9), 90)
  put([roll(places.length)], '?', roll(12), 60)
  put([roll(places.length)], 'x', roll(6), 400)
  put([roll(places.length)], '.', roll(6), 1_500)
  if (n % 4 === 1) put(all, '.', 1 + roll(3), 600)
  // over the beginning and the end of the month
  if (n % 3 === 0) for (const p of all) for (let m = 0; m < 7; m++) [letters[p]![m], letters[p]![minutes - 1 - m]] = ['p', 'h']
  const spans: Span[] = []
  for (let i = roll(5); i > 0; i--) {
    const from = first + roll(minutes) * MINUTE + roll(60_000)
    spans.push({ kind: (['planned', 'asked', 'stopped'] as const)[roll(3)]!, from, until: from + 1 + roll(5 * HOUR) })
  }
  if (n % 6 === 5) spans.push({ kind: 'stopped', from: last - 5 * HOUR - 1234, until: null })
  const from = n % 8 === 2 ? first + roll(minutes / 2) * MINUTE + 34_567 : first - 3 * DAY
  const until = n % 9 === 4 ? last - roll(minutes / 3) * MINUTE - 4_321 : null
  const rows = rowsOf(first, Object.fromEntries(places.map((place, p) => [place, letters[p]!.join('')])))
  return { month, first, last, from, until, spans, rows, letters, minutes }
}

describe('thirty made-up months', () => {
  test('the platform, the calculator of the customer and a third way with paper and pencil have the same number', async () => {
    const seen = new Set<string | null>()
    await Promise.all(
      Array.from({ length: 30 }, async (_, n) => {
        const { month, first, last, from, until, spans, rows, letters, minutes } = madeUp(n)
        const mine = count(rows, spans, Math.max(first, from), Math.min(last, until ?? last))
        // minute by minute, as the guide says it
        const slowly = { up: 0, down: 0, partly: 0 }
        for (let m = 0; m < minutes; m++) {
          const at = first + m * MINUTE
          if (at < from || (until !== null && at >= until) || spans.some((one) => at + MINUTE > one.from && (one.until === null || at < one.until))) continue
          const said = letters.map((one) => one[m]!).filter((one) => one !== '.' && one !== 'x')
          const good = said.filter((one) => 'un'.includes(one)).length
          if (good > 0) slowly.up++
          else if (said.length > 0) slowly.down++
          if (good > 0 && good < said.length) slowly.partly++
        }
        expect([month, mine]).toEqual([month, slowly])
        const theirs = await calculated(String(n), month, monthFile({ from, until, spans, rows }))
        expect([month, theirs.up, theirs.down, theirs.partly, theirs.uptime]).toEqual([month, mine.up, mine.down, mine.partly, inWords(uptimeOf(mine))])
        seen.add(theirs.uptime)
        // no minute of a break is lost between the two ways to count
        const breaks = breaksOf(rows, spans, Math.max(first, from), Math.min(last, until ?? last))
        expect([month, breaks.reduce((sum, one) => sum + one.minutes, 0)]).toEqual([month, mine.down])
      }),
    )
    // they were no thirty times the same month
    expect(seen.size).toBeGreaterThan(20)
  }, 60_000)
})
