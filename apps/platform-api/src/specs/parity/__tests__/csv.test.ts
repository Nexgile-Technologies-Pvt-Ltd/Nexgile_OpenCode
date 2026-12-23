/** RPL-1: the CSV of a parity plan (csv.ts): columns, words, dates, several pairs, umlauts, and cells that start like a formula. */
import { describe, expect, test } from 'bun:test'
import type { ParityEntity, ParityItem } from '@nexgile/platform-client'
import { PARITY_EXPORT_COLUMNS, parityCsv, parityExportValue } from '../csv.ts'

const entity = (over: Partial<ParityEntity> = {}): ParityEntity => ({ featureId: 'f', ruleId: null, name: 'Zahlung', ref: null, text: null, gone: null, ...over })
const base: ParityItem = {
  id: 'i',
  level: 'rule',
  parentId: 'p',
  depth: 1,
  old: entity({ ruleId: 'r', ref: 'REQ-PAY-001', text: 'Karten bis 100 € annehmen' }),
  new: [entity({ name: 'Warenkorb', ruleId: 'n', ref: 'REQ-CART-002', text: 'Karten bis 500 € annehmen' })],
  state: 'changed',
  decision: {
    state: 'changed',
    reason: 'Größere Beträge',
    by: { id: 'u', name: 'Eddie Editor' },
    at: '2026-12-19T23:59:00.000Z',
    second: null,
    agreedBy: null,
    agreedAt: null,
    oldText: null,
    newTexts: [],
  },
  lookAgain: null,
  waiting: false,
  withFeature: false,
  proved: false,
  proof: { testCase: null, old: null, new: null },
  since: '2026-12-01T08:00:00.000Z',
  late: false,
  rules: null,
  proposal: null,
  compared: null,
  numbers: null,
  mayAgree: false,
  version: 3,
}

/** The rows of a CSV without its byte order mark (enough where no cell holds CRLF). */
const rows = (csv: string) => csv.slice(1, -2).split('\r\n')
const value = (column: (typeof PARITY_EXPORT_COLUMNS)[number], over: Partial<ParityItem> = {}) => parityExportValue(column, { ...base, ...over })

describe('parityCsv', () => {
  test('a byte order mark, the header row and one row for each item in the order given', () => {
    const csv = parityCsv([{ ...base, level: 'feature', old: entity() }, base])
    expect([...Buffer.from(csv, 'utf8').subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    expect(csv.endsWith('\r\n')).toBe(true)
    const [header, first, second, ...rest] = rows(csv)
    expect(rest).toEqual([])
    expect(header!.split(',')).toHaveLength(PARITY_EXPORT_COLUMNS.length)
    expect(new Set(header!.split(',')).size).toBe(PARITY_EXPORT_COLUMNS.length)
    expect(first).toStartWith('Feature,Zahlung,,,Warenkorb,')
    expect(second).toStartWith('Rule,Zahlung,REQ-PAY-001,Karten bis 100 € annehmen,Warenkorb,REQ-CART-002,Karten bis 500 € annehmen,Changed,,Größere Beträge,Eddie Editor,2026-12-19,')
    expect(parityCsv([]).split('\r\n')).toHaveLength(2)
  })

  test('umlauts, other scripts and emoji stay as they are', () => {
    const csv = parityCsv([{ ...base, old: entity({ name: 'Überprüfung – ß 日本語 😀', ref: null, text: 'Zeile eins' }) }])
    expect(rows(csv)[1]).toStartWith('Rule,Überprüfung – ß 日本語 😀,,Zeile eins,')
  })

  test('no cell can start a formula, whatever a person or a document wrote', () => {
    for (const start of ['=', '+', '-', '@', '\t', '\r', '\n', '＝', '＋', '－', '＠', ' =', '\u00a0@']) {
      const evil = `${start}HYPERLINK("https://evil.test","x")`
      const csv = parityCsv([
        {
          ...base,
          old: entity({ name: evil, ref: evil, text: evil }),
          new: [entity({ name: evil, ref: evil, text: evil })],
          decision: { ...base.decision!, reason: evil, by: { id: 'u', name: evil }, agreedBy: { id: 'v', name: evil }, agreedAt: '2026-12-20T00:00:00.000Z' },
        },
      ])
      // nine cells hold it, each quoted, with the apostrophe in front
      expect([start, csv.split(`"'${evil.replaceAll('"', '""')}"`).length - 1]).toEqual([start, 9])
      expect([start, csv.split('evil.test').length - 1]).toEqual([start, 9])
    }
  })

  test('several pairs are lines of one cell; a feature with two rules of the same new feature is named once', () => {
    const several = [entity({ name: 'Warenkorb', ref: 'REQ-A-001', text: 'Eins' }), entity({ name: 'Warenkorb', ref: 'REQ-A-002', text: 'Zwei' }), entity({ name: 'Kasse', ref: null, text: null })]
    expect(value('newFeature', { new: several })).toBe('Warenkorb\nKasse')
    expect(value('newRule', { new: several })).toBe('REQ-A-001\nREQ-A-002')
    expect(value('newText', { new: several })).toBe('Eins\nZwei')
    expect(value('newFeature', { new: [] })).toBeNull()
  })

  test('an item that is open again says what it was, a drop that waits says so', () => {
    expect(value('lookAgain')).toBeNull()
    expect(value('state', { state: 'open' })).toBe('Open')
    expect(value('lookAgain', { state: 'open', lookAgain: { why: ['old_wording'], at: base.since } })).toBe('Changed')
    expect(value('lookAgain', { state: 'open', waiting: true })).toBe('Waits for a second person')
  })

  test('people who left, days, proof, late and gone', () => {
    expect(value('decidedBy', { decision: { ...base.decision!, by: null } })).toBe('Former member')
    expect(value('decidedBy', { decision: null })).toBeNull()
    expect(value('decidedOn', { decision: null })).toBeNull()
    expect(value('agreedBy')).toBeNull()
    expect(value('agreedBy', { decision: { ...base.decision!, agreedAt: '2026-12-20T00:00:00.000Z' } })).toBe('Former member')
    expect(value('proved')).toBeNull()
    expect(value('proved', { proved: true })).toBe('Yes')
    expect(value('testCase', { proof: { testCase: { id: 't', key: 'TC-7', title: 'Pay' }, old: null, new: null } })).toBe('TC-7')
    expect(value('late')).toBeNull()
    expect(value('late', { late: true })).toBe('2026-12-01')
    expect(value('gone', { old: entity({ gone: { why: 'deleted', at: '2026-12-22T01:00:00.000Z' } }) })).toBe('2026-12-22')
    // on the new side only: the old columns are empty
    for (const column of ['feature', 'rule', 'oldText', 'gone'] as const) expect(value(column, { old: null, state: 'added' })).toBeNull()
    expect(value('state', { state: 'added' })).toBe('Added')
  })
})
