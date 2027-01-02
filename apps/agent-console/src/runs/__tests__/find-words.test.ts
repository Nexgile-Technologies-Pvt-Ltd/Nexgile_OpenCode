import { expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import type { Filter } from '../filter.ts'
import { type Choices, edgeIn, filterWords, isUnchanged, linesOfCount, linesOfTime, timeWords } from '../find-words.ts'
import { spanIn } from '../times.ts'
import { amountIn, lengthIn } from '../lengths.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
/** The spaces of the browser are of several kinds. */
const plain = (text: string): string => text.replace(/[\u00A0\u2009\u202F]/g, ' ')

const CHOICES: Choices = {
  packages: [{ id: 'bookings', title: 'Bookings', workflows: [{ id: 'pay', title: 'Pay once' }], agents: [], tools: [{ id: 'get-invoice', title: 'Read an invoice' }], releases: [{ id: 'r1', version: '1.2.0' }] }],
  who: [{ id: 'p1', kind: 'person', name: 'Ada Example' }], startedBy: ['person'], models: ['own/made-up'], errors: ['unavailable'], costCentres: [{ id: '4711', title: 'Service' }, { id: '99', title: null }, { id: '-', title: null }], channels: [], languages: [], rules: ['rule/promises-return', 'value/iban', 'own/Discounts, large ones'], tags: ['x'],
  choices: [{ package: 'bookings', name: 'supplier', nameTitle: 'Supplier', key: 'south', title: 'South' }, { package: 'bookings', name: 'ledger', nameTitle: null, key: 'de', title: null }],
}

test('a length has the two largest parts, and no more than a person reads', () => {
  const lengths: Array<[number, string, string]> = [
    [0, '0 s', '0 s'], [250, '250 ms', '250 ms'], [3100, '3.1 s', '3,1 s'], [3000, '3 s', '3 s'], [59_960, '60 s', '60 s'], [61_000, '1 min 1 s', '1 Min. 1 s'], [240_000, '4 min', '4 Min.'],
    [3_600_000, '1 h', '1 Std.'], [5_430_000, '1 h 30 min', '1 Std. 30 Min.'], [90_000_000, '1 d 1 h', '1 T. 1 Std.'],
  ]
  for (const [ms, english, german] of lengths) expect([plain(lengthIn('en', ms)), plain(lengthIn('de', ms))]).toEqual([english, german])
})

test('the lines of a chart are round and reach over the highest value', () => {
  for (const most of [0, 1, 250, 900, 4999, 5000, 61_000, 7_200_000, 200_000_000]) {
    const lines = linesOfTime(most)
    expect(lines[0]).toBe(0)
    expect(lines.at(-1)!).toBeGreaterThanOrEqual(most)
    expect(lines).toEqual([...lines].sort((one, other) => one - other))
    expect(lines.length).toBeLessThan(8)
  }
  expect([linesOfCount(0), linesOfCount(1), linesOfCount(3)]).toEqual([[0], [0, 1], [0, 1, 2, 3]])
  for (const most of [4, 5, 6, 7, 8, 33, 1234]) expect(linesOfCount(most).every(Number.isInteger) && linesOfCount(most).at(-1)! >= most).toBe(true)
})

test('times are said in the time zone of the area', () => {
  expect(plain(spanIn('en', 'Asia/Tokyo', '2026-12-24', '2026-12-24'))).toBe('24 Dec 2026')
  expect(plain(spanIn('en', 'Asia/Tokyo', '2026-12-21', '2026-12-27'))).toBe('21 – 27 Dec 2026')
  expect(plain(spanIn('en', 'Asia/Tokyo', '2026-12-24T00:00:00.000Z', '2026-12-24T01:00:00.000Z'))).toMatch(/^24 Dec 2026, 09:00 ?– ?10:00$/)
  expect([plain(edgeIn('en', 'Asia/Tokyo', '2026-12-24')), plain(edgeIn('en', 'Asia/Tokyo', '2026-12-24T00:00:00.000Z'))]).toEqual(['24 Dec 2026', '24 Dec, 09:00'])
  const said = (filter: Filter): string => plain(timeWords(en, filter, 'Asia/Tokyo'))
  expect([said({}), said({ last: '7d' }), said({ from: '2026-12-24' }), said({ to: '2026-12-24' })]).toEqual(['At any time', 'Last 7 days', 'Since 24 Dec 2026', 'Until 24 Dec 2026'])
  // a day and a moment together
  expect(said({ from: '2026-12-24', to: '2026-12-25T00:30:00.000Z' })).toMatch(/^24 Dec 2026 – 25 Dec 2026, 09:30$/)
})

test('a small amount is not said to be nothing', () => {
  expect([plain(amountIn('en', '0')), plain(amountIn('en', '0.000012')), plain(amountIn('en', '0.0495')), plain(amountIn('de', '1234.5'))]).toEqual(['USD 0.00', 'USD 0.000012', 'USD 0.0495', '1.234,50 USD'])
})

test('a filter is one line with the names of what has an id, and what nobody knows any more is still said', () => {
  const said = (filter: Filter, texts = en, choices: Choices | undefined = CHOICES): string => plain(filterWords(texts, filter, choices, 'UTC'))
  const filter: Filter = { last: '7d', package: 'bookings', tool: 'get-invoice', release: 'r1', who: 'p1', state: 'failed,overdue', longerThanMs: '10000', dearerThanUsd: '0.05', model: 'own/made-up' }
  expect(said(filter)).toBe('Last 7 days · Read an invoice · Failed or overdue · Bookings 1.2.0 · Ada Example · made-up · Slower than 10 s · More than USD 0.05')
  expect(said(filter, de)).toContain('Letzte 7 Tage · Read an invoice')
  expect(said({ package: 'gone', tool: 'old-tool', who: 'p9', release: 'r9', startedBy: 'schedule' }, en, undefined)).toBe('At any time · old-tool · r9 · Somebody who is not known any more · A schedule')
  expect(said({ package: 'bookings' })).toBe('At any time · Bookings')
  // questions over several sources (#2471)
  expect(said({ has: 'sources_refused' })).toBe('At any time · Several sources, without an answer')
  expect(said({ has: 'answers_untrue' })).toBe('At any time · Work said to be done that nothing shows')
  expect(said({ has: 'answers_incomplete' })).toBe('At any time · Answers that leave out something that was asked')
  expect(said({ has: 'sources,-sources_unmatched' }, de)).toBe('Jederzeit · Läufe mit: Mehreren Quellen und ohne vieles, das keinen Partner fand')
  // what a rule for texts has found: how bad it was, and which rule
  expect(said({ severity: 'high,critical', rule: 'rule/promises-return\nown/Discounts, large ones' })).toBe('At any time · Severity of a find: high or critical · Found by the rule: Promises a return or Discounts, large ones')
  expect(said({ severity: 'low', not: 'severity', rule: 'value/iban' }, de)).toContain('IBAN')
  // finance knows the number of a cost centre, and others its name
  expect(['4711', '99', '7', '-'].map((costCentre) => said({ costCentre, model: '*' }))).toEqual(['Service (4711)', '99', '7', 'No cost centre'].map((name) => `At any time · At least one model · ${name}`))
  expect([said({ proof: 'texts' }), said({ proof: 'faults' }, de)]).toEqual(['At any time · A text in which something was found', 'Jederzeit · Eine Störung, und was danach kam'])
  // which runs have read a document, in which versions, and what rests on them
  const prices = { document: 'knowledge/price-lists/prices' }
  expect(said(prices)).toBe('At any time · Document read: price-lists/prices')
  expect(said({ ...prices, documentVersion: '3,5', documentBy: 'touched' })).toBe('At any time · Document read: price-lists/prices, version 3 or 5, and what rests on it')
  expect(said({ ...prices, documentVersion: '3', not: 'document' }, de)).toBe('Jederzeit · Gelesenes Dokument: alle außer price-lists/prices, Version 3')
  // a field that was taken away
  expect(said({ last: '7d', search: undefined } as Filter)).toBe('Last 7 days')
  expect(said({ state: 'done,canceled', tag: 'a\u202Eb' })).toBe('At any time · Done or Broken off · a[U+202E]b')
})

test('a view is unchanged while the filter asks for the same, whatever somebody searches for', () => {
  const view = { filter: { last: '7d', state: 'done' } }
  expect([isUnchanged(view, { last: '7d', state: 'done', search: 'x' }), isUnchanged(view, { last: '30d', state: 'done' }), isUnchanged(view, { last: '7d', state: 'done', tag: 'x' })]).toEqual([true, false, false])
})
