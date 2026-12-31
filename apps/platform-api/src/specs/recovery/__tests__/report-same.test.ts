/** WHL-5: lines of the report that ask the same stand in it once (report-same.ts). */
import { describe, expect, test } from 'bun:test'
import type { ReportLine } from '../report.ts'
import { apart, standing, stateOf, together } from '../report-same.ts'

type Line = Parameters<typeof together>[0][number]
const AT = '2026-12-31T10:00:00.000Z'
const decided = (at: string | null = AT) => ({ choice: 'code', text: '30 days', why: null, by: 'kim', at, where: 'here' }) as ReportLine['decided']
const asked = (at = AT) => ({ id: 'kim', at: new Date(at) })
/** `is`: the key of another line that the agent, or a person, said to be the same. */
const line = (same: string, { is = null, score = 50, reason = null, isMoved = false, ...over }: Partial<Line> & { is?: string | null; score?: number; reason?: string | null; isMoved?: boolean } = {}): Line =>
  ({ same, does: 'decide', documents: [], row: { sameAs: is, isMoved }, weight: { score, costs: [], reason }, decided: null, asked: null, isNew: false, ...over }) as unknown as Line
/** The lines of the list, each with those that ask the same. */
const said = (lines: readonly Line[]) => standing(together(lines)).map((l) => [l.same, ...l.others.map((o) => o.same)])
const of = (lines: readonly ReportLine[], same: string) => lines.find((l) => l.same === same)!

describe('which lines are one', () => {
  test('none of them, as long as nobody said so', () => {
    const lines = together([line('a'), line('b'), { ...line('c'), row: undefined }])
    expect(lines.map((l) => [l.same, l.main, l.others.length, l.isDerived])).toEqual([['a', null, 0, false], ['b', null, 0, false], ['c', null, 0, false]])
  })

  test('two, a row of them, and a ring; one that is gone, not to be seen, or the line itself joins nothing', () => {
    expect(said([line('a'), line('b', { is: 'a' }), line('c')])).toEqual([['a', 'b'], ['c']])
    expect(said([line('a'), line('b', { is: 'a' }), line('c', { is: 'b' }), line('d', { is: 'a' })])).toEqual([['a', 'b', 'c', 'd']])
    expect(said([line('a', { is: 'c' }), line('b', { is: 'a' }), line('c', { is: 'b' })])).toEqual([['a', 'b', 'c']])
    expect(said([line('a', { is: 'gone' }), line('b', { is: 'b' })])).toEqual([['a'], ['b']])
  })

  test('no line is lost or comes twice, whatever they point at', () => {
    for (let seed = 1; seed < 60; seed++) {
      const keys = Array.from({ length: 12 }, (_, i) => `k${i}`)
      const all = together(keys.map((k, i) => line(k, { is: (i * seed) % 3 === 0 ? null : keys[(i * seed + 5) % 12]!, score: (i * seed) % 100 })))
      expect(all.map((l) => l.same).toSorted()).toEqual(keys.toSorted())
      for (const l of all) expect(l.main ? l.main.others.includes(l) && l.main.main === null : true).toBe(true)
    }
  })
})

describe('which of them stands in the list', () => {
  test('one that waits before one that was asked, and that before a decided one', () => {
    expect(said([line('a', { decided: decided(), does: 'flag' }), line('b', { is: 'a', asked: asked(), does: 'flag' }), line('c', { is: 'a', does: 'flag' })])).toEqual([['c', 'b', 'a']])
  })

  test('one that is decided at its sentence before one of the tree, however costly that is; else the most costly', () => {
    expect(said([line('tree', { score: 90 }), line('flag', { is: 'tree', does: 'flag', score: 10 })])).toEqual([['flag', 'tree']])
    expect(said([line('a', { score: 10 }), line('b', { is: 'a', score: 60 })])).toEqual([['b', 'a']])
  })

  test('it has the place of the most costly of them and its words, but not where a person put it or gave it words', () => {
    const tree = line('tree', { score: 90, reason: 'Too much is paid back.' })
    expect(of(together([tree, line('flag', { is: 'tree', does: 'flag', score: 10 })]), 'flag').weight).toEqual({ score: 90, costs: [], reason: 'Too much is paid back.' })
    expect(of(together([tree, line('flag', { is: 'tree', does: 'flag', score: 10, reason: 'My words.' })]), 'flag').weight).toEqual({ score: 90, costs: [], reason: 'My words.' })
    expect(of(together([tree, line('flag', { is: 'tree', does: 'flag', score: 10, isMoved: true })]), 'flag').weight.score).toBe(10)
  })

  test('it is new only when all of them are, and a decision about it is about the pages of all', () => {
    const [main] = standing(together([line('a', { isNew: true, documents: ['p1', 'p2'] }), line('b', { is: 'a', documents: ['p2', 'p3'] })]))
    expect(main!.isNew).toBe(false)
    expect(main!.documents.toSorted()).toEqual(['p1', 'p2', 'p3'])
    expect(standing(together([line('a', { isNew: true }), line('b', { is: 'a', isNew: true })]))[0]!.isNew).toBe(true)
    // one that is decided at its sentence is about that page only
    expect(standing(together([line('a', { does: 'flag', documents: ['p1'] }), line('b', { is: 'a', does: 'flag', documents: ['p2'] })]))[0]!.documents).toEqual(['p1'])
  })
})

describe('one answer for all of them', () => {
  test('what is decided of one holds for those that are decided in the report', () => {
    const all = together([line('a', { decided: decided() }), line('b', { is: 'a' })])
    expect(said([line('a', { decided: decided() }), line('b', { is: 'a' })])).toEqual([['a', 'b']])
    expect(of(all, 'a')).toMatchObject({ isDerived: false })
    expect(of(all, 'b')).toMatchObject({ isDerived: true, decided: { choice: 'code' } })
    expect(all.map(stateOf)).toEqual(['decided', 'decided'])
  })

  test('the sentence of another page waits until somebody looked at it', () => {
    const all = together([line('a', { does: 'flag', decided: decided() }), line('b', { is: 'a', does: 'flag' }), line('tree', { is: 'a' })])
    expect(standing(all).map((l) => [l.same, stateOf(l)])).toEqual([['b', 'open']])
    expect(of(all, 'tree')).toMatchObject({ isDerived: true })
  })

  test('the last decision counts, and a person who was asked is asked for all of them, unless one is decided', () => {
    const later = { ...decided('2026-12-31T11:00:00.000Z')!, text: '14 days' }
    expect(of(together([line('a', { decided: decided() }), line('b', { is: 'a', decided: later }), line('c', { is: 'a' })]), 'c').decided).toMatchObject({ text: '14 days' })
    const both = together([line('a', { asked: asked() }), line('b', { is: 'a' })])
    expect(of(both, 'b')).toMatchObject({ isDerived: true, asked: { id: 'kim' }, decided: null })
    expect(of(together([line('a', { asked: asked() }), line('b', { is: 'a', decided: decided() })]), 'a')).toMatchObject({ isDerived: true, asked: null, decided: { choice: 'code' } })
  })
})

describe('a line that asks something else after all', () => {
  /** What the rows say afterwards. */
  const after = (lines: readonly Line[], same: string) => {
    const kept = new Map(apart(of(together(lines), same)).map((a) => [a.line.same, a.sameAs]))
    return lines.map((l) => ({ ...l, row: { ...l.row!, sameAs: kept.has(l.same) ? kept.get(l.same)! : l.row!.sameAs } }))
  }

  test('stands alone, and the others stay together, whichever of them it was', () => {
    const lines = [line('a', { score: 90 }), line('b', { is: 'a' }), line('c', { is: 'a' }), line('d', { is: 'c' })]
    for (const same of ['a', 'b', 'c', 'd']) {
      const left = said(after(lines, same)).map((g) => g.toSorted()).toSorted((x, y) => x.length - y.length)
      expect(left, same).toEqual([[same], ['a', 'b', 'c', 'd'].filter((k) => k !== same)])
    }
  })

  test('of two, both stand alone', () => {
    const lines = [line('a'), line('b', { is: 'a' })]
    for (const same of ['a', 'b']) expect(said(after(lines, same)), same).toHaveLength(2)
  })

  test('the rows say that a person took them apart, so that the agent does not join them again', () => {
    const pair = together([line('a'), line('b', { is: 'a' })])
    for (const same of ['a', 'b']) expect(apart(of(pair, same)).map((l) => [l.line.same, l.sameAs]).toSorted(), same).toEqual([['a', 'a'], ['b', 'b']])
  })

  test('of any row of them, one is out and the rest is one, in a ring as well', () => {
    const keys = ['a', 'b', 'c', 'd', 'e']
    for (const lines of [keys.map((k, i) => line(k, { is: keys[(i + 1) % 5]! })), keys.map((k, i) => line(k, { is: keys[i - 1] ?? null })), keys.map((k, i) => line(k, { is: keys[Math.floor((i - 1) / 2)] ?? null })), keys.map((k, i) => line(k, { is: ['b', 'c', 'b', 'a', 'd'][i]! }))]) {
      for (const same of keys) expect(said(after(lines, same)).map((g) => g.length).toSorted(), same).toEqual([1, 4])
    }
  })
})
