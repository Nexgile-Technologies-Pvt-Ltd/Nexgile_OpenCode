/** CMP-8: what a question says when a name that it needs is not there any more. The databases that answer so are in company-map/watch/__tests__/real-source.integration.ts. */
import { describe, expect, test } from 'bun:test'
import { wasThere, whatChanged } from '../gone.ts'
import type { TableRow } from '../store.ts'

const table = (name: string, columns: Record<string, string>, more: Partial<TableRow> = {}): TableRow => ({
  schema: 'dbo', name, kind: 'table', about: null, rows: null, columns: Object.entries(columns).map(([column, type]) => ({ name: column, type, about: null, madeOf: null })), primaryKey: null, references: null, state: 'seen', hidden: {}, lost: [], others: [], definition: null, uses: [], ...more,
} as unknown as TableRow)
const INVOICE = table('INVOICE', { ID: 'int', 'Gross amount': 'decimal(12,2)', 'PAID$': 'datetime2', Größe: 'int' })

describe('whether a name was there when the database was read last', () => {
  test('as each database writes it', () => {
    const shop = [table('orders', { id: 'int', total: 'numeric(12,2)' })]
    for (const said of [
      'The database has no such column: column "total" does not exist.', 'The database has no such column: column o.total does not exist.', "The database has no such column: Unknown column 'o.total' in 'field list'.",
      "The database has no such column: Invalid column name 'total'.", 'The database has no such column: "O"."TOTAL": invalid identifier.', 'The database has no such table: relation "sales.orders" does not exist.',
    ]) expect([said, wasThere(said, shop)]).toEqual([said, true])
  })
  test('a name that only holds it is another one, and so is one that only the words around it have', () => {
    const shop = [table('such', { column: 'int', total: 'int' })]
    for (const said of ['The database has no such column: "subtotal" is unknown.', 'The database has no such column: "total_2026" is unknown.', 'The database has no such column: "totall" is unknown.', 'The database has no such column: nothing.']) expect([said, wasThere(said, shop)]).toEqual([said, false])
  })
  test('names with spaces, letters of every kind, and signs that mean something to a pattern', () => {
    for (const name of ['Gross amount', 'PAID$', 'Größe', 'grösse'.replace('ss', 'ß')]) expect([name, wasThere(`no: '${name}'.`, [INVOICE])]).toEqual([name, true])
    expect(wasThere('no: (a+)+$', [table('(a+)+$', {})])).toBe(true)
    expect(wasThere('no: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!', [table('(a+)+$', {})])).toBe(false)
  })
})

describe('what has changed', () => {
  const SUM = 'select sum(t."Gross amount") from dbo.INVOICE t'
  const now = (columns: Record<string, string>, more: Partial<TableRow> = {}) => [table('INVOICE', columns, more)]

  test('the column that the statement names, with the one that stands in its place now', () => {
    expect(whatChanged('sqlserver', SUM, [INVOICE], now({ ID: 'int', Gross: 'decimal(12,2)', 'PAID$': 'datetime2', Größe: 'int' }))).toBe('The column "Gross amount" of the table "dbo.INVOICE" is gone. It is probably called "Gross" now.')
  })
  test('nothing, when what is gone stands in no word of the statement, or when the list is as it was', () => {
    expect(whatChanged('sqlserver', SUM, [INVOICE], now({ ID: 'int', 'Gross amount': 'decimal(12,2)' }))).toBeNull()
    expect(whatChanged('sqlserver', SUM, [INVOICE], [INVOICE])).toBeNull()
  })
  test('a new name that is hidden, that can be the one of a hidden column, or that nobody chose is not said', () => {
    const gone = 'The column "Gross amount" of the table "dbo.INVOICE" is gone.'
    const renamed = { ID: 'int', Secret: 'decimal(12,2)', 'PAID$': 'datetime2', Größe: 'int' }
    expect(whatChanged('sqlserver', SUM, [INVOICE], now(renamed, { hidden: { Secret: 'nothing' } }))).toBe(gone)
    expect(whatChanged('sqlserver', SUM, [INVOICE], now(renamed, { state: 'lost_rule' }))).toBe(gone)
    const other = (state: TableRow['state']) => whatChanged('sqlserver', SUM, [INVOICE], [{ ...INVOICE, name: 'PAYROLL', state }])!
    expect(other('not_chosen')).toBe('The table "dbo.INVOICE" is gone, or the account of the connection may not see it any more.')
    expect(other('seen')).toContain('"dbo.PAYROLL"')
  })
  test('several at once are one sentence each, and never longer than a message may be', () => {
    const many = Object.fromEntries(Array.from({ length: 200 }, (_, n) => [`column_number_${n}`, 'int']))
    const said = whatChanged('mysql', Object.keys(many).join(', '), [table('wide', many)], [table('wide', { one: 'int' })])!
    expect(said.length).toBeLessThanOrEqual(1_900)
    expect(said).toStartWith('The column "column_number_0" of the table "dbo.wide" is gone.')
  })
})
