/** CWK-8 (#1922): which item is the next one, in prepared situations, and what is said when there is none. */
import { describe, expect, test } from 'bun:test'
import type { WorkItemNext } from '@nexgile/platform-client'
import { nextAmong, nextOf, phasesOfNow, type NextInput, type NextPhase, type NextRow, type NextVerdict } from '../next-rule.ts'
import { whyNext, whyNone } from '../next.ts'

const ME = 'me'
const MIA = 'mia'
const TODAY = '2026-12-28'

const FOUNDATION: NextPhase = { id: 'foundation', startDate: '2026-11-01', targetDate: '2026-12-12' }
const BASKETS: NextPhase = { id: 'baskets', startDate: '2026-12-13', targetDate: '2027-01-16' }
const PAYMENTS: NextPhase = { id: 'payments', startDate: '2027-01-17', targetDate: '2027-02-06' }
const PHASES = [FOUNDATION, BASKETS, PAYMENTS]

const row = (n: number, over: Partial<NextRow> = {}): NextRow => ({
  id: `i${n}`, key: `SHOP-${n}`, title: `Item ${n}`, status: 'ready', priority: 'none', phaseId: 'baskets', assigneeId: null, isRunning: false, before: [], elsewhere: [], ...over,
})
/** Answers with the rule, and what an item says of its end from `silent`: those that say nothing. */
function ask(rows: NextRow[], { silent = [], ...over }: Partial<NextInput> & { silent?: string[] } = {}): Exclude<NextVerdict, { kind: 'look' }> {
  const said = new Map<string, boolean>()
  const input = { rows, phases: PHASES, today: TODAY, me: ME, saysWhenDone: said, ...over }
  const again = nextAmong(input)
  for (let i = 0; i <= rows.length; i++) {
    const verdict = nextOf(input)
    expect(again(input.phaseId)).toEqual(verdict) // asked again of the same items, it answers as if it was asked for the first time
    if (verdict.kind !== 'look') return verdict
    if (said.has(verdict.id)) throw new Error('asked twice')
    said.set(verdict.id, !silent.includes(verdict.id))
  }
  throw new Error('asks for ever')
}
const said = (verdict: Exclude<NextVerdict, { kind: 'look' }>): string =>
  verdict.kind === 'next'
    ? `${verdict.row.key} ${verdict.place}`
    : verdict.way
      ? `none: ${verdict.way.heldBy} ${verdict.way.row.key} holds ${verdict.way.holds}${verdict.way.isAll ? ', all' : ''}`
      : 'none: nothing left'

describe('the next one', () => {
  const situations: Array<[string, NextRow[], string, (Partial<NextInput> & { silent?: string[] })?]> = [
    ['the first of the phase of today', [row(9, { phaseId: 'payments', priority: 'urgent' }), row(1), row(2)], 'SHOP-1 first'],
    ['the more urgent one goes before the first one', [row(1), row(2, { priority: 'high' }), row(3, { priority: 'high' })], 'SHOP-2 priority'],
    ['one that waits for something that is not done is passed over', [row(1, { before: ['i3'] }), row(2), row(3, { assigneeId: MIA })], 'SHOP-2 free'],
    ['what it waited for is done (it is not among the open ones any more)', [row(3, { before: ['i2'] }), row(4)], 'SHOP-3 first'],
    ['somebody else’s is passed over, mine is taken', [row(1, { assigneeId: MIA }), row(2, { assigneeId: ME })], 'SHOP-2 free'],
    ['one that runs, one in progress, one in review and one that is blocked are passed over', [row(1, { isRunning: true }), row(2, { status: 'in_progress', assigneeId: ME }), row(3, { status: 'in_review' }), row(4, { status: 'blocked' }), row(5, { status: 'backlog' })], 'SHOP-5 free'],
    ['one that does not say when it is done is passed over', [row(1, { priority: 'urgent' }), row(2)], 'SHOP-2 free', { silent: ['i1'] }],
    ['its sub-items come before an item', [row(1, { before: ['i2', 'i3'] }), row(2), row(3)], 'SHOP-2 free'],
    ['no phase at all: the first of the list', [row(1, { phaseId: null }), row(2, { phaseId: null })], 'SHOP-1 first', { phases: [] }],
    ['no phase is of today: the first one with something left', [row(1, { phaseId: 'payments' }), row(2, { phaseId: null })], 'SHOP-1 first', { today: '2026-12-01' }],
    ['two phases of today: the more urgent one of both', [row(1), row(2, { phaseId: 'payments', priority: 'high' })], 'SHOP-2 first', { phases: [BASKETS, { ...PAYMENTS, startDate: '2026-12-20' }] }],
    ['two phases of today, the same priority: the earlier phase', [row(2, { phaseId: 'payments' }), row(1)], 'SHOP-1 first', { phases: [BASKETS, { ...PAYMENTS, startDate: '2026-12-20' }] }],
    ['a phase that is over does not come before the one of today, even with something left', [row(1, { phaseId: 'foundation', priority: 'urgent' }), row(2)], 'SHOP-2 first'],
    ['a phase with only one date is not of today', [row(1), row(2, { phaseId: 'payments' })], 'SHOP-1 first', { phases: [{ ...BASKETS, startDate: '2027-01-02' }, { ...PAYMENTS, startDate: '2026-12-20', targetDate: null }] }],
    ['the phase that is asked for, and no other', [row(1), row(2, { phaseId: 'payments' })], 'SHOP-2 first', { phaseId: 'payments' }],
    ['what waits for another project is passed over', [row(1, { elsewhere: ['PAY-R1'] }), row(2)], 'SHOP-2 free'],
  ]
  for (const [name, rows, expected, over] of situations) test(name, () => expect(said(ask(rows, over))).toBe(expected))

  test('everybody gets the same answer for the same items, and it changes nothing of them', () => {
    const rows = Object.freeze([row(3), row(1, { priority: 'low' }), row(2, { priority: 'low' })]) as NextRow[]
    const answers = new Set(Array.from({ length: 20 }, () => said(ask(rows))))
    expect([...answers]).toEqual(['SHOP-1 priority'])
  })
})

describe('nothing can start', () => {
  const situations: Array<[string, NextRow[], string, (Partial<NextInput> & { silent?: string[] })?]> = [
    ['nothing is left', [], 'none: nothing left'],
    ['nothing is left in the phase that is asked for', [row(1)], 'none: nothing left', { phaseId: 'payments' }],
    ['everything waits for a review, also behind another one', [row(2, { status: 'in_review' }), row(3, { before: ['i2'] }), row(4, { before: ['i3'] })], 'none: review SHOP-2 holds 2, all'],
    ['a review helps sooner than an item that is being built', [row(1, { isRunning: true }), row(2, { status: 'in_review' }), row(3, { before: ['i1'] }), row(4, { before: ['i1'] })], 'none: review SHOP-2 holds 0'],
    ['only a line is missing', [row(1, { assigneeId: MIA }), row(2)], 'none: criteria SHOP-2 holds 0', { silent: ['i2'] }],
    ['what it waits for stands in a later phase and can start', [row(1, { before: ['i9'] }), row(9, { phaseId: 'payments' })], 'none: free SHOP-9 holds 1, all'],
    ['the one that holds up most', [row(1, { assigneeId: MIA }), row(2, { assigneeId: MIA }), row(3, { before: ['i2'] })], 'none: person SHOP-2 holds 1'],
    ['two that hold up as many: the first of the list', [row(1, { before: ['i3'] }), row(2, { assigneeId: MIA }), row(3, { assigneeId: MIA }), row(4, { before: ['i2'] })], 'none: person SHOP-2 holds 1'],
    ['blocked', [row(1, { status: 'blocked' }), row(2, { before: ['i1'] })], 'none: blocked SHOP-1 holds 1, all'],
    ['built now', [row(1, { status: 'in_progress', isRunning: true }), row(2, { before: ['i1'] })], 'none: running SHOP-1 holds 1, all'],
    ['somebody works on it', [row(1, { status: 'in_progress', assigneeId: MIA })], 'none: started SHOP-1 holds 0'],
    ['another project', [row(1, { elsewhere: ['PAY-R1'] })], 'none: elsewhere SHOP-1 holds 0'],
    ['a circle: two wait for each other', [row(1, { before: ['i2'] }), row(2, { before: ['i1'] })], 'none: circle SHOP-1 holds 1, all'],
    ['a circle of an item and its sub-item, and one behind it', [row(1, { before: ['i2'] }), row(2, { before: ['i1'] }), row(3, { before: ['i2'] })], 'none: circle SHOP-1 holds 2, all'],
  ]
  for (const [name, rows, expected, over] of situations) test(name, () => expect(said(ask(rows, over))).toBe(expected))

  test('a chain of a thousand items has an end, and so has a net of links', () => {
    const chain = Array.from({ length: 1000 }, (_, n) => row(n + 1, { before: n < 999 ? [`i${n + 2}`] : [], assigneeId: n < 999 ? null : MIA }))
    expect(said(ask(chain))).toBe('none: person SHOP-1000 holds 999, all')
    const net = Array.from({ length: 60 }, (_, n) => row(n + 1, { before: Array.from({ length: 59 - n }, (_unused, k) => `i${n + k + 2}`), assigneeId: n < 59 ? null : MIA }))
    expect(said(ask(net))).toBe('none: person SHOP-60 holds 59, all')
  })
})

test('the phases that work goes on in: a phase of today without anything left is passed over', () => {
  expect(phasesOfNow({ rows: [row(1, { phaseId: 'payments' })], phases: PHASES, today: TODAY })).toEqual(['payments'])
  expect(phasesOfNow({ rows: [row(1, { phaseId: null })], phases: PHASES, today: TODAY })).toEqual([null])
  expect(phasesOfNow({ rows: [], phases: PHASES, today: TODAY })).toEqual([])
  expect(phasesOfNow({ rows: [row(1, { phaseId: 'foundation' })], phases: PHASES, today: '2026-12-12' })).toEqual(['foundation'])
})

test('with 5,000 items their order is worked out once, not at every look', () => {
  let reads = 0
  const rows = Array.from({ length: 5_000 }, (_, i) => {
    const item = row(i + 1)
    return Object.defineProperty(item, 'priority', { get: () => { reads += 1; return i % 2 === 0 ? 'none' : 'high' } })
  })
  const said = new Map<string, boolean>()
  const ask = nextAmong({ rows, phases: PHASES, today: TODAY, me: ME, saysWhenDone: said })
  for (let look = 0; look < 100; look++) {
    const verdict = ask()
    expect(verdict).toEqual({ kind: 'look', id: `i${2 * look + 2}` }) // the urgent ones first, each once
    said.set(verdict.kind === 'look' ? verdict.id : '', false)
  }
  expect(reads).toBe(5_000)
})

describe('in words', () => {
  const phase = { id: '00000000-0000-4000-8000-000000000001', name: 'Saved baskets' }
  const item = { id: phase.id, key: 'SHOP-3', title: 'Say when a price has changed', phase, priority: 'none', isMine: false, place: 'first', after: ['SHOP-2'] } as const
  test('why this one', () => {
    expect(whyNext({ ...item, after: ['SHOP-2'] })).toBe('SHOP-2 is done, and it is the first of Saved baskets')
    expect(whyNext({ ...item, after: ['SHOP-2', 'SHOP-1'], place: 'priority' })).toBe('SHOP-2 and SHOP-1 are done, and it is the most urgent one of Saved baskets that can start')
    expect(whyNext({ ...item, after: [], place: 'free', isMine: true })).toBe('it is the first one of Saved baskets that can start; it is assigned to them')
    expect(whyNext({ ...item, after: [], phase: null })).toBe('it is the first in the list')
  })
  test('why none', () => {
    const way = { id: phase.id, key: 'SHOP-2', title: 'Merge', phase, heldBy: 'review', person: null, reason: null, elsewhere: [], holds: 3, isAll: true } as const
    const none = (over: Partial<NonNullable<WorkItemNext['way']>>) => whyNone({ item: null, way: { ...way, elsewhere: [], ...over } })
    expect(none({})).toBe('Everything else waits for SHOP-2, which is in review')
    expect(none({ isAll: false, holds: 1, heldBy: 'person', person: { name: 'Mia Member', isMe: false } })).toBe('1 item waits for SHOP-2, which is assigned to Mia Member and not begun')
    expect(none({ holds: 0, isAll: false, heldBy: 'criteria' })).toBe('SHOP-2 does not say when it is done: it needs at least one "Done when" line')
    expect(none({ holds: 2, isAll: false, heldBy: 'blocked', reason: 'No access\nto the bank' })).toBe('2 items wait for SHOP-2, which is blocked: No access to the bank')
    expect(none({ holds: 0, isAll: false, heldBy: 'elsewhere', elsewhere: ['PAY-R1', 'PAY-R2'] })).toBe('SHOP-2 waits for PAY-R1 and PAY-R2 of another project')
    expect(whyNone({ item: null, way: null })).toBe('Nothing is left to do here')
  })
})
