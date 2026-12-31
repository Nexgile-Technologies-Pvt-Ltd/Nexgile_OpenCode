import { describe, expect, test } from 'bun:test'
import { basisOf, compareSources, settle, standingOf, type Settled, type Told, type ToldSource } from '../source-trust.ts'

const file = (o: Partial<ToldSource> = {}): ToldSource => ({ kind: 'file', ...o })
const ticket = (o: Partial<ToldSource> = {}): ToldSource => ({ kind: 'ticket', ticket: 'done', ...o })
const said = (o: Partial<ToldSource> = {}): ToldSource => ({ kind: 'person', ...o })

/** Which of two is believed first: the left one, the right one, or neither. */
const PAIRS: Array<[string, ToldSource, ToldSource, 'left' | 'right' | 'neither']> = [
  ['the handbook of 2025 before the one of 2019', file({ date: '2025-03-01' }), file({ date: '2019-03-01' }), 'left'],
  ['the older one first in the list changes nothing', file({ date: '2019-03-01' }), file({ date: '2025-03-01' }), 'right'],
  ['an approved file of 2019 before working material of 2025', file({ level: 'approved', date: '2019-01-01' }), file({ level: 'working', date: '2025-01-01' }), 'left'],
  ['working material before a conversation that is newer', file({ level: 'working', date: '2024-01-01' }), file({ level: 'conversation', date: '2025-06-01' }), 'left'],
  ['two approved files: the newer one', file({ level: 'approved', date: '2023-01-01' }), file({ level: 'approved', date: '2024-01-01' }), 'right'],
  ['two files of one day: a person decides', file({ date: '2024-05-05' }), file({ date: '2024-05-05' }), 'neither'],
  ['two files without a day: a person decides', file(), file({ date: null }), 'neither'],
  ['a file with a day before one without', file(), file({ date: '2011-01-01' }), 'right'],
  ['a day and a time of the same day', file({ date: '2024-05-05' }), file({ date: '2024-05-05T18:00:00.000Z' }), 'neither'],
  ['a replaced file after the older one that counts', file({ replaced: true, date: '2025-01-01' }), file({ date: '2015-01-01' }), 'right'],
  ['a withdrawn approved file after a conversation', file({ withdrawn: true, level: 'approved' }), file({ level: 'conversation' }), 'right'],
  ['a rule that is over after one that holds', file({ holds: 'ended', date: '2025-01-01' }), file({ holds: 'now', date: '2020-01-01' }), 'right'],
  ['a rule that has not begun after one that holds', file({ holds: 'not_yet', level: 'approved' }), file({ holds: 'now' }), 'right'],
  ['a draft after a file that is older', file({ draft: true, date: '2026-01-01' }), file({ date: '2018-01-01' }), 'right'],
  ['a draft that is approved is still a draft', file({ draft: true, level: 'approved' }), file({ level: 'conversation' }), 'right'],
  ['a draft before a withdrawn file', file({ draft: true }), file({ withdrawn: true }), 'left'],
  ['a file and a ticket that was built, of one level: the newer one', file({ date: '2023-01-01' }), ticket({ date: '2024-01-01' }), 'right'],
  ['an open ticket after a file, also a newer one', ticket({ ticket: 'open', date: '2025-01-01' }), file({ date: '2020-01-01' }), 'right'],
  ['an open ticket and a draft: the newer one', ticket({ ticket: 'open', date: '2025-01-01' }), file({ draft: true, date: '2024-01-01' }), 'left'],
  ['a dropped ticket after an open one', ticket({ ticket: 'dropped', date: '2025-01-01' }), ticket({ ticket: 'open', date: '2020-01-01' }), 'right'],
  ['a dropped ticket and a replaced file: neither says anything about now', ticket({ ticket: 'dropped' }), file({ replaced: true }), 'neither'],
  ['what a person says after working material', said({ date: '2025-01-01' }), file({ date: '2020-01-01' }), 'right'],
  ['what a person says and an interview: the newer one', said({ date: '2025-01-02' }), file({ level: 'conversation', date: '2025-01-01' }), 'left'],
  ['what a person says before a draft', said({ date: '2020-01-01' }), file({ draft: true, date: '2025-01-01' }), 'left'],
  ['what a person says before an open ticket', said(), ticket({ ticket: 'open', date: '2025-01-01' }), 'left'],
  ['two people on two days: the later one', said({ date: '2025-01-01' }), said({ date: '2025-01-09' }), 'right'],
  ['two people on one day: a third decides', said({ date: '2025-01-01' }), said({ date: '2025-01-01' }), 'neither'],
  ['an approved ticket before a working file', ticket({ level: 'approved', date: '2019-01-01' }), file({ date: '2025-01-01' }), 'left'],
  ['an approved file that was replaced after its working successor', file({ level: 'approved', replaced: true, date: '2025-01-01' }), file({ level: 'working', date: '2024-01-01' }), 'right'],
  ['two that are over: the later one is named first', file({ holds: 'ended', date: '2020-01-01' }), file({ holds: 'ended', date: '2022-01-01' }), 'right'],
  ['a file that says nothing about days holds as one that does', file({ date: '2024-01-01' }), file({ holds: 'now', date: '2024-01-01' }), 'neither'],
  ['a file and nothing known of it but its level', file({ level: 'conversation' }), file(), 'right'],
]

describe('which of two sources is believed first', () => {
  test('there are at least 30 pairs', () => expect(PAIRS.length).toBeGreaterThanOrEqual(30))
  for (const [name, left, right, first] of PAIRS) {
    test(name, () => {
      const by = Math.sign(compareSources(left, right))
      expect(by < 0 ? 'left' : by > 0 ? 'right' : 'neither').toBe(first)
      // the other way round it is the same one
      expect(Math.sign(compareSources(right, left)) + by).toBe(0)
    })
  }

  test('the order of many is the same however they are given', () => {
    const all = PAIRS.flatMap(([, a, b]) => [a, b])
    const key = (list: ToldSource[]) => list.toSorted(compareSources).map((s) => `${standingOf(s)}.${s.level ?? (s.kind === 'person' ? 'conversation' : 'working')}.${s.date?.slice(0, 10) ?? ''}`)
    expect(key(all.toReversed())).toEqual(key(all))
  })
})

describe('what a page says about one point', () => {
  const told = (says: string, source: ToldSource = file()): Told => ({ says, source })
  const cases: Array<[string, string | null, Told[], Partial<Settled>]> = [
    ['the code and the handbook agree', '30 days', [told('30 days')], { verdict: 'agree', page: '30 days', should: '30 days', others: [], disputed: false }],
    ['the handbook says something else: the page keeps the code', 'until packed', [told('until shipped')], { verdict: 'differs', page: 'until packed', should: 'until shipped', by: 0, disputed: false }],
    ['the handbook and an interview against the code: one difference', 'until packed', [told('until shipped'), told('until shipped', said())], { verdict: 'differs', by: 0, others: [] }],
    ['only the code', '5 tries', [], { verdict: 'code_only', page: '5 tries', should: null, by: -1 }],
    ['only the handbook: no criterion', null, [told('gift cards')], { verdict: 'only_on_paper', page: null, should: 'gift cards' }],
    ['nobody says anything', null, [], { verdict: 'nothing', page: null, should: null }],
    ['2019 and 2025: the newer one counts, the older one is named', null, [told('14 days', file({ date: '2019-01-01' })), told('30 days', file({ date: '2025-01-01' }))], { verdict: 'only_on_paper', should: '30 days', by: 1, others: [0], disputed: true }],
    ['a replaced handbook is no other side', '30 days', [told('14 days', file({ replaced: true }))], { verdict: 'code_only', should: null, others: [] }],
    ['a replaced handbook beside the one that counts is named, and no dispute', '30 days', [told('14 days', file({ replaced: true })), told('30 days')], { verdict: 'agree', others: [0], disputed: false }],
    ['the approved file decides', '30 days', [told('14 days', file({ date: '2025-01-01' })), told('30 days', file({ level: 'approved', date: '2020-01-01' }))], { verdict: 'agree', by: 1, others: [0], disputed: false }],
    ['two files contradict each other and the code is silent', null, [told('a'), told('b')], { verdict: 'only_on_paper', should: 'a', others: [1], disputed: true }],
    ['two files of one day against the code: both are the other side', 'c', [told('a'), told('b')], { verdict: 'differs', page: 'c', others: [1], disputed: true }],
    ['an open ticket asks for something else: that is work, no difference', '5 tries', [told('3 tries', ticket({ ticket: 'open' }))], { verdict: 'code_only', should: null, by: -1 }],
    ['an open ticket for what the code does already', '5 tries', [told('5 tries', ticket({ ticket: 'open' }))], { verdict: 'agree' }],
    ['an open ticket alone is on paper', null, [told('wishlist', ticket({ ticket: 'open' }))], { verdict: 'only_on_paper', should: 'wishlist' }],
    ['a ticket that was built says something else than the code', '10 USD', [told('8 USD', ticket())], { verdict: 'differs', should: '8 USD' }],
  ]
  for (const [name, code, sources, expected] of cases) test(name, () => expect(settle(code, sources)).toMatchObject(expected))
})

test('what a criterion rests on', () => {
  expect(basisOf({ code: true, told: false, concluded: false })).toBe('code')
  expect(basisOf({ code: true, told: true, concluded: true })).toBe('code_and_told')
  expect(basisOf({ code: false, told: true, concluded: true })).toBe('told')
  expect(basisOf({ code: false, told: false, concluded: true })).toBe('concluded')
  expect(basisOf({ code: false, told: false, concluded: false })).toBe('nothing')
})
