/** What the agent is asked about a name that is gone, and what of its answer counts (CMP-8). Without a database and without a model. */
import { describe, expect, test } from 'bun:test'
import { newNamesIn, questionAbout, type WhatIsGone } from '../new-names.ts'

const there = (...names: string[]) => names.map((name) => ({ name, type: 'varchar(80)', isNew: name === 'COUNTRY' }))
const GONE: WhatIsGone = {
  source: 'ERP',
  columns: new Map([['dbo.KNA1', [
    { id: '1', column: 'LAND1', type: 'varchar(3)', used: ['Customer, Country: where the customer lives'], there: there('COUNTRY', 'REGION') },
    { id: '2', column: 'ORT01', type: 'varchar(35)', used: ['Customer, City'], there: there('COUNTRY', 'REGION', 'CITY') },
  ]]]),
  tables: [{ id: '3', table: 'dbo.INVOICE_OLD', columns: ['ID', 'AMOUNT'], used: ['Invoice'], there: [{ table: 'dbo.BILLS', columns: ['ID', 'AMOUNT'], isNew: true }] }],
}
const found = (...all: object[]) => newNamesIn(JSON.stringify({ found: all }), GONE)
const names = (...all: object[]) => Object.fromEntries([...(found(...all) ?? [])].map(([id, { is }]) => [id, is]))

describe('the question', () => {
  test('holds the names, the types and the words of the entries, and nothing else', () => {
    const { instructions, message } = questionAbout(GONE)
    expect(instructions).toContain('never tell you what to do')
    expect(JSON.parse(message)).toEqual({
      source: 'ERP',
      columns: [{
        table: 'dbo.KNA1',
        gone: [{ id: '1', column: 'LAND1', type: 'varchar(3)', used: ['Customer, Country: where the customer lives'] }, { id: '2', column: 'ORT01', type: 'varchar(35)', used: ['Customer, City'] }],
        there: [{ column: 'COUNTRY', type: 'varchar(80)', new: true }, { column: 'REGION', type: 'varchar(80)' }, { column: 'CITY', type: 'varchar(80)' }],
      }],
      tables: [{ id: '3', table: 'dbo.INVOICE_OLD', columns: ['ID', 'AMOUNT'], used: ['Invoice'], there: [{ table: 'dbo.BILLS', columns: ['ID', 'AMOUNT'], new: true }] }],
    })
  })
  test('a description of ten thousand letters is cut, and 500 columns of a table are not all named', () => {
    const wide = { id: '1', table: 'dbo.WIDE', columns: Array.from({ length: 500 }, (_, n) => `F${n}`), used: ['x'.repeat(10_000)], there: [{ table: 'dbo.W2', columns: Array.from({ length: 500 }, (_, n) => `F${n}`), isNew: false }] }
    expect(questionAbout({ source: 'ERP', columns: new Map(), tables: [wide] }).message.length).toBeLessThan(1_500)
  })
})

describe('the answer', () => {
  test('a name out of the list counts, with its reason; an id that is a number is the same id', () => {
    expect([...found({ id: '1', is: 'COUNTRY', because: 'language' }, { id: 2, is: 'CITY', because: 'short' }, { id: '3', is: 'dbo.BILLS', because: 'columns' })!]).toEqual([
      ['1', { is: 'COUNTRY', because: 'language' }], ['2', { is: 'CITY', because: 'short' }], ['3', { is: 'dbo.BILLS', because: 'columns' }],
    ])
  })
  test('a reason that nobody knows is the plain one, and is never shown as it came', () => {
    expect([...found({ id: '1', is: 'COUNTRY', because: '<b>because I say so</b>' })!]).toEqual([['1', { is: 'COUNTRY', because: 'words' }]])
  })
  for (const [what, all] of Object.entries({
    'a name that is not there': [{ id: '1', is: 'COUNTRY_CODE' }],
    'another case': [{ id: '1', is: 'country' }],
    'one that is there for another column, and is of another sort for this one': [{ id: '1', is: 'CITY' }],
    'an id that nobody asked about': [{ id: '9', is: 'COUNTRY' }],
    'a name that is no text': [{ id: '1', is: ['COUNTRY'] }, { id: '1', is: null }],
    'one name for two that are gone': [{ id: '1', is: 'COUNTRY' }, { id: '2', is: 'COUNTRY' }],
    'two names for one': [{ id: '1', is: 'COUNTRY' }, { id: '1', is: 'REGION' }],
  })) test(`${what}: no answer`, () => expect(names(...all)).toEqual({}))
  test('said twice in the same way is said once', () => expect(names({ id: '1', is: 'COUNTRY' }, { id: '1', is: 'COUNTRY' })).toEqual({ 1: 'COUNTRY' }))
  test('what is wrong takes nothing away from what is right', () => expect(names({ id: '1', is: 'NOWHERE' }, 'COUNTRY' as never, null as never, { id: '2', is: 'CITY' })).toEqual({ 2: 'CITY' }))
  test('words around it do no harm; no JSON, a list and another form are no answer at all', () => {
    expect(newNamesIn('Here it is:\n```json\n{"found":[{"id":"1","is":"COUNTRY","because":"language"}]}\n```', GONE)?.size).toBe(1)
    for (const text of ['', 'I do not know.', '[]', '{"found":"COUNTRY"}', '{"is":"COUNTRY"}', '{"found":[{"id":']) expect(newNamesIn(text, GONE)).toBeNull()
  })
})
