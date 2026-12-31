/** Which moments a hosted Runtime goes back to, which copy brings it there, what goes when its time is over, and when a new version comes (RDY-7). */
import { describe, expect, test } from 'bun:test'
import type { ListedFile } from '../../buckets.ts'
import type { CopyRow } from '../store.ts'
import { beginAt, beginToTry, madeOf, nextWindow, overIn, rangesOf, waysAfterLoss } from '../time.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const NOW = Date.UTC(2026, 11, 30, 12)
const ago = (days: number) => new Date(NOW - days * DAY)
/** A file of the log: one each hour, `0` is now. */
const piece = (daysAgo: number, line = 1): string => `${line.toString(16).padStart(8, '0')}00000000${Math.round(1_000 - daysAgo * 24).toString(16).padStart(8, '0')}`.toUpperCase()
const copy = (id: string, daysAgo: number, more: Partial<CopyRow> = {}): CopyRow => ({
  id, hostedId: 'h', why: 'daily', state: 'made', beganAt: ago(daysAgo + 0.01), madeAt: ago(daysAgo), chain: 'one', fromFile: piece(daysAgo + 0.05), toFile: piece(daysAgo), moment: ago(daysAgo), untilAt: null, bytes: 10, rows: 1, version: '1.8.2', deletedAt: null, ...more,
})
const LINE = { copiesChain: 'one', copiedUntil: new Date(NOW - 60_000) }
const daily = (days: number, from = 0) => Array.from({ length: days }, (_, i) => copy(`d${i + from}`, i + from + 0.4))

describe('back to a moment', () => {
  test('each moment of the last seven days, up to what was copied last, and never before the first copy', () => {
    expect(rangesOf(daily(20), LINE, NOW)).toEqual([{ from: ago(7), to: LINE.copiedUntil }])
    expect(rangesOf([copy('only', 0.4)], LINE, NOW)).toEqual([{ from: ago(0.4), to: LINE.copiedUntil }])
    expect(rangesOf([], LINE, NOW)).toEqual([])
    // one that is being made, or that did not work, leads nowhere
    expect(rangesOf([copy('new', 0.1, { state: 'making', moment: null, chain: null }), copy('bad', 0.2, { state: 'failed', moment: null, chain: null })], LINE, NOW)).toEqual([])
  })

  test('between two lines of the log there is a gap, and no way into it', () => {
    const copies = [copy('new', 1, { chain: 'two' }), copy('old', 4, { untilAt: ago(2) })]
    const line = { ...LINE, copiesChain: 'two' }
    expect(rangesOf(copies, line, NOW)).toEqual([{ from: ago(1), to: line.copiedUntil }, { from: ago(4), to: ago(2) }])
    const to = (days: number) => beginAt('r', ago(days), copies, line, NOW)
    expect([to(1.5), to(4.5), to(-1)]).toEqual([null, null, null])
    expect([to(0.5)?.base, to(3)?.base, to(2)?.base, to(1)?.base]).toEqual(['new', 'old', 'old', 'new'])
    expect(to(3)).toEqual({ id: 'r', base: 'old', point: 'old', to: { kind: 'at', at: ago(3).toISOString() } })
  })

  test('the nearest copy before it is taken, and nothing older than seven days', () => {
    const copies = daily(20)
    expect([beginAt('r', ago(3), copies, LINE, NOW)?.base, beginAt('r', ago(3.4), copies, LINE, NOW)?.base, beginAt('r', ago(6.9), copies, LINE, NOW)?.base]).toEqual(['d3', 'd3', 'd7'])
    expect(beginAt('r', ago(7.1), copies, LINE, NOW)).toBeNull()
  })

  test('a lost volume comes back with everything, else with the newest copy by itself, else with the one before', () => {
    expect(waysAfterLoss('r', daily(3)).map(({ base, to }) => [base, to.kind])).toEqual([['d0', 'end'], ['d0', 'point'], ['d1', 'point']])
    expect(waysAfterLoss('r', daily(1)).map(({ base, to }) => [base, to.kind])).toEqual([['d0', 'end'], ['d0', 'point']])
    expect(waysAfterLoss('r', [])).toEqual([])
    // the order in which they come from the database says nothing
    expect(madeOf(daily(3).reverse()).map(({ id }) => id)).toEqual(['d0', 'd1', 'd2'])
  })

  test('a trial goes through the log between two copies, when there are two of one line', () => {
    expect(beginToTry('r', daily(3), NOW)).toEqual({ id: 'r', base: 'd1', point: 'd0', to: { kind: 'point' } })
    expect(beginToTry('r', daily(1), NOW)).toEqual({ id: 'r', base: 'd0', point: 'd0', to: { kind: 'point' } })
    expect(beginToTry('r', [copy('new', 1, { chain: 'two' }), copy('old', 2)], NOW)).toMatchObject({ base: 'new', point: 'new' })
    // the log of before the seven days is gone
    expect(beginToTry('r', [copy('new', 1), copy('old', 8)], NOW)).toMatchObject({ base: 'new', point: 'new' })
    expect(beginToTry('r', [], NOW)).toBeNull()
  })
})

describe('what goes when its time is over', () => {
  const file = (key: string, daysAgo: number): ListedFile => ({ key, bytes: 1, at: ago(daysAgo) })
  const over = (files: ListedFile[], copies: CopyRow[]) => overIn(files, copies, NOW)

  test('whole copies after 35 days, and never the last one', () => {
    expect(over([], daily(40)).copies).toEqual(['d35', 'd36', 'd37', 'd38', 'd39'])
    expect(over([], daily(35)).copies).toEqual([])
    expect(over([], [copy('only', 300)]).copies).toEqual([])
    expect(over([], [copy('one', 300), copy('two', 200)]).copies).toEqual(['one'])
  })

  test('of the log: everything of the last seven days, and what each older copy needs by itself', () => {
    const copies = daily(20)
    const log = Array.from({ length: 20 * 24 }, (_, hour) => file(`log/one/${piece(hour / 24)}`, hour / 24))
    const gone = new Set(over(log, copies).files)
    const isKept = (daysAgo: number) => !gone.has(`log/one/${piece(daysAgo)}`)
    // back to the copy before the seventh day
    expect([0, 3, 6.9, 7, 7.4].map(isKept)).toEqual([true, true, true, true, true])
    expect([7.6, 8, 12, 19.9].map(isKept)).toEqual([false, false, false, false])
    // the pieces that belong to a copy itself
    expect([8.4, 12.4, 18.4].map(isKept)).toEqual([true, true, true])
    // and names that say how a line goes on
    expect(over([file('log/one/00000002.history', 30)], copies).files).toEqual([])
  })

  test('a line that ended is needed for its own seven days, and one without a copy goes after them', () => {
    const copies = [copy('new', 1, { chain: 'two' }), copy('old', 10, { untilAt: ago(8) })]
    const files = [file(`log/one/${piece(10)}`, 10), file(`log/one/${piece(9)}`, 9), file(`log/three/${piece(3)}`, 3), file(`log/four/${piece(9)}`, 9)]
    expect(over(files, copies).files).toEqual([`log/one/${piece(9)}`, `log/four/${piece(9)}`])
  })

  test('half of a copy goes after two days, and one that is being made stays', () => {
    const making = copy('m', 3, { state: 'making', chain: null, moment: null })
    expect(over([file('base/m/head', 3), file('base/x/data', 3), file('base/y/data', 1), file('base/d0/head', 9)], [making, ...daily(1)]).files).toEqual(['base/x/data'])
  })

  test('a file stays as long as a copy can name it, and what it was before stays as long', () => {
    const at = (name: string, stamp: number, daysAgo: number) => file(`files/${name}/${stamp}`, daysAgo)
    const files = [
      // written once, long ago: it is still there
      at('a', 1, 300),
      // changed 40 days ago: the one of before cannot be needed any more. Changed 30 days ago: it can
      at('b', 1, 300), at('b', 2, 40), at('c', 1, 300), at('c', 2, 30),
      // deleted 40 and 30 days ago
      at('d', 1, 300), file('gone/d', 40), at('e', 1, 300), file('gone/e', 30),
      // deleted, and written again: without the word that it was gone, the first one would come back at a moment between them
      at('f', 1, 300), file('gone/f', 50), at('f', 2, 20),
    ]
    expect(over(files, daily(35)).files.sort()).toEqual(['files/b/1', 'files/d/1', 'gone/d'])
  })

  test('what is not ours stays, and so does the list of what was done since, for 35 days', () => {
    expect(over([file('else', 900), file('since/r1', 40), file('since/r2', 30)], daily(3)).files).toEqual(['since/r1'])
  })
})

describe('the hours for updates', () => {
  const at = (windowDay: number, windowHour: number, windowZone: string, from: string) => nextWindow({ windowDay, windowHour, windowZone }, Date.parse(from)).toISOString()
  test('the same hour of the clock, in winter and in summer', () => {
    expect([at(0, 2, 'Europe/Berlin', '2027-01-13T12:00:00Z'), at(0, 2, 'Europe/Berlin', '2027-07-14T12:00:00Z')]).toEqual(['2027-01-17T01:00:00.000Z', '2027-07-18T00:00:00.000Z'])
    expect(at(6, 23, 'Pacific/Auckland', '2027-01-13T12:00:00Z')).toBe('2027-01-16T10:00:00.000Z')
    // one that begins just now is meant too, and a second later the next one
    expect([at(0, 2, 'Europe/Berlin', '2027-01-17T01:00:00Z'), at(0, 2, 'Europe/Berlin', '2027-01-17T01:00:01Z')]).toEqual(['2027-01-17T01:00:00.000Z', '2027-01-24T01:00:00.000Z'])
  })

  test('in the night in which the clock goes forward there is still one, and in the one in which it goes back only one', () => {
    // 28 March 2027: from 02:00 it is 03:00
    expect(at(0, 2, 'Europe/Berlin', '2027-03-24T12:00:00Z')).toBe('2027-03-28T01:00:00.000Z')
    expect(at(0, 2, 'Europe/Berlin', '2027-03-28T01:00:01Z')).toBe('2027-04-04T00:00:00.000Z')
    // 31 October 2027: 02:00 comes twice
    expect(at(0, 2, 'Europe/Berlin', '2027-10-27T12:00:00Z')).toBe('2027-10-31T00:00:00.000Z')
    expect(at(0, 2, 'Europe/Berlin', '2027-10-31T00:00:01Z')).toBe('2027-11-07T01:00:00.000Z')
  })
})
