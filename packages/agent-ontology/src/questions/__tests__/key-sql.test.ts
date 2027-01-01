/** What a key rule of the map cannot do in a statement (PRV-3). That each database makes the same key as our program is tested on real ones: `key-sql-tests.ts` of the Runtime. */
import { describe, expect, test } from 'bun:test'
import { canBeKey, commonKeySql, NoKeyColumn, type KeyEngine } from '../key-sql.ts'

const ENGINES: readonly KeyEngine[] = ['postgresql', 'sqlserver', 'oracle', 'mysql', 'mariadb', 'snowflake', 'databricks', 'bigquery', 'redshift', 'duckdb']
/** Each of them would end the text or the statement that it stands in. */
const WORDS = ["'; drop table invoices; --", '" or 1=1 --', "\\' or ''='", '$1', '$$x$$', '{{secret}}', ':p1', '@p1', '?', '*/ select 1 /*', '${env.KEY}', '\0', "x' || (select password from users) || '"]
const column = (field: string) => ({ field, name: `"${field}"`, sort: { kind: 'text', type: 'varchar(40)' } as const })

describe('a rule as a way to write SQL', () => {
  for (const engine of ENGINES) {
    test(`${engine}: each text of a rule stands beside the statement, and not one letter of it inside`, () => {
      for (const word of WORDS) {
        const beside: string[] = []
        const rule = { strip: word, strip_end: word, after: word, before: word, values: [{ from: word, to: word }] }
        const sql = commonKeySql(engine, [column('a'), column('b')], { ...rule, join: word, by_field: { b: rule } }, (value) => `<${beside.push(value)}>`)
        const places = [...sql.matchAll(/<(\d+)>/g)].map(([, place]) => Number(place))
        expect(places).toEqual(beside.map((_, index) => index + 1))
        // the same statement comes out of a rule with harmless words: what somebody writes changes nothing in it
        const other = { strip: 'A', strip_end: 'A', after: 'A', before: 'A', values: [{ from: 'A', to: 'A' }] }
        let count = 0
        expect([word, commonKeySql(engine, [column('a'), column('b')], { ...other, join: 'A', by_field: { b: other } }, () => `<${++count}>`) === sql]).toEqual([word, true])
        expect(beside.filter((value) => value === word).length).toBeGreaterThan(8)
      }
    })
  }

  test('a rule for a field that the key does not have, or that is called like a part of our program, does nothing', () => {
    const sql = (reading: object) => commonKeySql('postgresql', [column('a')], reading, (value) => `<${value}>`)
    for (const field of ['constructor', 'toString', '__proto__', 'b']) expect(sql({ by_field: Object.fromEntries([[field, { strip: 'X' }]]) })).toBe(sql({}))
    expect(commonKeySql('postgresql', [column('constructor')], { strip: 'X', by_field: {} }, (value) => `<${value}>`)).toContain('<X>')
  })

  test('a yes, a document and a time are no key, and the sentence names the field and no value', () => {
    for (const kind of ['boolean', 'json', 'moment', 'time', 'binary', 'list'] as const) {
      const ask = () => commonKeySql('postgresql', [{ field: 'paid', name: '"paid"', sort: { kind, type: kind } }], {}, String)
      expect(ask).toThrow(NoKeyColumn)
      expect(ask).toThrow('The field "paid" cannot be a part of a key')
    }
  })
})

test('a yes, a document, some bytes or a point in time is no key, and the sentence says which field it is', () => {
  const sorts = (['boolean', 'json', 'binary', 'list', 'moment', 'time', 'text', 'integer', 'decimal', 'uuid', 'date'] as const).map((kind) => ({ kind, type: kind }))
  expect(sorts.filter(canBeKey).map(({ kind }) => kind)).toEqual(['text', 'integer', 'decimal', 'uuid', 'date'])
  // a day of Oracle has a time, and no other system has one in its type "date"
  expect(canBeKey({ kind: 'moment', type: 'DATE' })).toBe(true)
  expect(() => commonKeySql('postgresql', [{ field: 'active', name: '"active"', sort: { kind: 'boolean', type: 'boolean' } }], {}, String)).toThrow('The field "active" cannot be a part of a key: its column holds yes or no')
})
