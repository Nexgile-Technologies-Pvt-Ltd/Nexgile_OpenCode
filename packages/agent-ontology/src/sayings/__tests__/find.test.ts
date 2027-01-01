import { describe, expect, test } from 'bun:test'
import { PACKAGE_PARTS, readPart } from '@nexgile/agent-spec/schema'
import { findOf, noEntryBecause, tableOfRule, textOfEntry, wordsOfEntry } from '../index.ts'
import { AT, table, word } from './made-up.ts'

const reads = (part: 'words' | 'rules', content: object) => readPart(PACKAGE_PARTS[part].schema, { ...content, owner: 'role:nobody', state: 'draft' })

describe('a sentence that becomes an entry', () => {
  test('a word keeps the whole sentence, its other words, and where it stands', () => {
    const { kind, content } = findOf(word('active  customer', ' One with a paid order in the last 90 days. ', { also: ['active buyer', 'Active Customer', 'bad\u0000word'], avoid: ['live customer', 'active buyer'], language: 'en', owner: 'person:1', source: 'sales', place: 'active customer' }), AT)
    expect(kind).toBe('word')
    expect(content).toEqual({
      id: 'active-customer', title: 'active customer', description: 'One with a paid order in the last 90 days.', also: ['active buyer'], avoid: ['live customer'], language: 'en', owner: 'person:1', valid: { from: '2026-11-03', until: null },
      source: [{ kind: 'person', ref: 'Note on the database “sales”', place: 'active customer', quote: ' One with a paid order in the last 90 days. ', read_at: AT, found_by: { method: 'person' } }, { kind: 'database', ref: 'sales' }],
    })
    expect(reads('words', content).ok).toBe(true)
  })
  test('what holds for a table is a rule that a program can ask, and its sentence stands in one place', () => {
    const { kind, content } = findOf(table('sales.orders_old', 'Never use this table.'), AT)
    expect(kind).toBe('rule')
    expect(reads('rules', content).ok).toBe(true)
    expect(tableOfRule(content)).toBe('sales.orders_old')
    expect(textOfEntry(content)).toBe('Never use this table.')
    expect(JSON.stringify(content.table)).not.toContain('Never')
    expect(content.source).toMatchObject([{ kind: 'person' }, { kind: 'database', ref: 'sales', place: 'sales.orders_old' }])
  })
  test('the words of an entry, and an entry without a sentence', () => {
    expect(wordsOfEntry({ id: 'a', title: 'turnover', also: ['sales', 3] } as never)).toEqual(['turnover', 'sales'])
    expect(textOfEntry({ description: '  ' })).toBeNull()
    expect(tableOfRule({ id: 'a', title: 'a' } as never)).toBeNull()
  })
})

describe('a sentence that does not', () => {
  for (const text of ['tbd', 'TODO', '?', '…', 'n/a', 'siehe oben', 'First order dates']) test(`"${text}" says nothing`, () => expect(noEntryBecause(word('first order date', text))).toBe('nothing'))
  for (const text of ['It has 40,000 rows.', 'Read every night.', 'Neu seit November.']) test(`"${text}" only describes a table`, () => expect(noEntryBecause(table('sales.orders', text))).toBe('about_table'))
  for (const text of ['Never use it.', 'Divide amount by 100.', 'Bitte nicht verwenden.', 'state = 9 is cancelled, leave out.', 'Ne pas utiliser.']) test(`"${text}" is something to keep to`, () => expect(noEntryBecause(table('sales.orders', text))).toBeNull())
})
