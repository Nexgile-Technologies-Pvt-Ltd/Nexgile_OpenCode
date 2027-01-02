/** What the pages say about a list, a line and a value that a run would get. */
import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { formFields } from '../table.ts'
import { problemText, reasonKey, refusedKey, valueText } from '../reasons.ts'
import { isState, progressText, seenOf, STATES, type StartList, throughOf } from '../words.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const NONE = Object.fromEntries(STATES.map((state) => [state, 0])) as StartList['counts']
const list = (lines: number, counts: Partial<StartList['counts']>, hidden = 0) => ({ lines, hidden, counts: { ...NONE, ...counts } }) as StartList

describe('how far a list is', () => {
  test('a line is through when nobody has to do anything about it, and nothing more comes by itself', () => {
    const half = list(3_000, { done: 1_000, failed: 200, refused: 10, canceled: 1, left_out: 1, waits: 5, working: 20, not_begun: 1_763 })
    expect([throughOf(half), seenOf(half)]).toEqual([1_212, 3_000])
    expect([progressText(en, half), progressText(de, half)]).toEqual(['1,212 of 3,000 lines are through', '1.212 von 3.000 Zeilen sind erledigt'])
  })
  test('lines whose runs this person may not see are not counted', () => {
    expect(progressText(en, list(3, { done: 1 }, 2))).toBe('1 of 1 line is through')
  })
  test('an address with another word shows all lines', () => {
    expect(['waits', 'left_out', 'begun', '', null].map(isState)).toEqual([true, true, false, false, false])
  })
})

describe('what a run would get, as people write it', () => {
  const fields = formFields({
    type: 'object', required: [],
    properties: { day: { type: 'string', format: 'date' }, amount: { type: 'string', format: 'decimal', currency: 'EUR' }, sure: { type: 'boolean' }, size: { type: 'string', enum: ['s', 'l'] }, order: { type: 'string' }, pieces: { type: 'integer' } } as never,
  })
  const said = (texts: typeof en, id: string, value: unknown): string => valueText(texts, value, fields.get(id))

  test('a day has its month in letters, so that nobody takes it for another one', () => {
    expect([said(en, 'day', '2027-02-01'), said(de, 'day', '2027-02-01')]).toEqual(['1 February 2027', '1. Februar 2027'])
  })
  test('an amount has its digits and its currency, and the number of an order has no separator', () => {
    expect([said(en, 'amount', '1234.50'), said(de, 'amount', '-1234.50'), said(de, 'order', '1234567'), said(en, 'pieces', 1200)]).toEqual(['1,234.50 EUR', '-1.234,50 EUR', '1234567', '1200'])
  })
  test('nothing, a yes, a list and a word of a choice', () => {
    expect([said(en, 'order', null), said(de, 'sure', true), said(en, 'order', ['a', 'b']), said(en, 'size', 's')]).toEqual(['', 'Ja', 'a, b', 's'])
  })
  test('signs that nobody sees are shown', () => {
    expect(said(en, 'order', 'R-1\u202e2')).not.toContain('\u202e')
  })
})

describe('why not', () => {
  test('every reason that the Runtime can give for a cell has words of its own in both languages', () => {
    const codes = ['missing', 'hidden', 'formula', 'not_a_number', 'not_whole', 'not_yes_no', 'not_a_day', 'not_a_moment', 'not_a_list', 'other_currency', 'digits_lost', 'too_many_cells', 'not_an_option']
    for (const texts of [en, de]) {
      const all = codes.map((code) => problemText(texts, code))
      expect(new Set(all).size).toBe(codes.length)
      for (const text of all) expect(text).not.toContain('lists.')
    }
  })
  test('one that a newer Runtime gives says at least that it is one', () => {
    expect([reasonKey('no_case_key'), reasonKey('of_tomorrow'), reasonKey('constructor')]).toEqual(['lists.reason.no_case_key', 'lists.reason.other', 'lists.reason.other'])
    expect([refusedKey({ code: 'too_large', reason: null }), refusedKey({ code: 'conflict', reason: 'over' }), refusedKey({ code: 'conflict', reason: 'constructor' })]).toEqual(['lists.error.too_much', 'lists.error.over', null])
  })
})
