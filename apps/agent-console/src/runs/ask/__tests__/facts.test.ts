import { describe, expect, test } from 'bun:test'
import { type AnswerFact, factWords, filterOfFact, isProven, piecesOf } from '../facts.ts'

const plain = (text: string | null): string => (text ?? 'null').replaceAll(/[\u00A0\u202F]/g, ' ')
const said = (fact: Pick<AnswerFact, 'kind' | 'value'> & { name?: string }, language = 'en'): string => plain(factWords({ name: null, ...fact }, { language, timeZone: 'Europe/Berlin', askedAt: '2026-12-29T09:00:00Z' }))
const count: AnswerFact = { id: 'f1', kind: 'count', value: 38, name: null, filter: { from: '2026-12-25' } }

describe('a sentence with marks', () => {
  test('comes in its parts, with the fact in the place of its mark', () => {
    expect(piecesOf('Since then {f1} runs.', { facts: [count] })).toEqual([{ text: 'Since then ' }, { fact: count }, { text: ' runs.' }])
    expect(piecesOf('{f1}', { facts: [count] })).toEqual([{ fact: count }])
  })
  test('never shows the name of a mark that nothing stands behind', () => {
    expect(piecesOf('Only {f12} of them', { facts: [count] })).toEqual([{ text: 'Only ' }, { text: '…' }, { text: ' of them' }])
  })
  test('is proven when it has one', () => {
    expect([isProven('There were {f1} runs.'), isProven('All is well.'), isProven('{f1x} and {g1}')]).toEqual([true, false, false])
  })
})

describe('a value in the language of the answer', () => {
  test.each<[Parameters<typeof said>[0], string, string, string]>([
    [{ kind: 'count', value: 1284 }, '1,284', '1.284', '1 284'],
    [{ kind: 'share', value: 0.018 }, '1.8%', '1,8 %', '1,8 %'],
    [{ kind: 'share', value: 0.964 }, '96%', '96 %', '96 %'],
    [{ kind: 'ms', value: 14_200 }, '14.2 s', '14,2 s', '14,2 s'],
    [{ kind: 'ms', value: 270_000 }, '4 min 30 s', '4 Min. 30 s', '4 min 30 s'],
    [{ kind: 'ms', value: 100 }, '100 ms', '100 ms', '100 ms'],
    [{ kind: 'usd', value: '0.032' }, 'USD 0.032', '0,032 USD', '0,032 USD'],
    [{ kind: 'times', value: 9 }, '9', '9', '9'],
    [{ kind: 'day', value: '2026-12-25' }, '25 Dec', '25. Dez.', '25 déc.'],
    [{ kind: 'day', value: '2025-12-25' }, '25 Dec 2025', '25. Dez. 2025', '25 déc. 2025'],
    // in the time zone of the area
    [{ kind: 'moment', value: '2026-12-25T23:30:00Z' }, '26 Dec, 00:30', '26. Dez., 00:30', '26 déc., 00:30'],
    [{ kind: 'release', value: 'r-1', name: 'Refunds 1.8.0' }, 'Refunds 1.8.0', 'Refunds 1.8.0', 'Refunds 1.8.0'],
    // a run has a name of its own
    [{ kind: 'run', value: 'run-1' }, 'null', 'null', 'null'],
  ])('%o', (fact, en, de, fr) => {
    expect([said(fact), said(fact, 'de'), said(fact, 'fr').replace(/ à /, ', ')]).toEqual([en, de, fr])
  })
  test('in a language that nobody knows it is written as in English', () => {
    expect([said({ kind: 'count', value: 1284 }, 'xx'), said({ kind: 'count', value: 1284 }, 'not a language')]).toEqual(['1,284', '1,284'])
  })
})

test('a filter with a field that this Console does not know opens nothing, because it would open other runs', () => {
  expect(filterOfFact({ from: '2026-12-25', tool: 'list-invoices' })).toEqual({ from: '2026-12-25', tool: 'list-invoices' })
  expect(filterOfFact({ from: '2026-12-25', colour: 'red' })).toBeNull()
  expect(filterOfFact({})).toEqual({})
})
