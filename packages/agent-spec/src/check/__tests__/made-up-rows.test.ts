/** Rows in tests (DAT-6): those with which a table begins, and those that have to come back for a question. One mistake stands in ../examples; here are the others. */
import { describe, expect, test } from 'bun:test'
import { example } from '../../files/__tests__/helpers.ts'
import { fileOfRows, linesOfTable, problemsOfRows, readTable } from '../../own-tables/index.ts'
import { type MadeUpRow, PACKAGE_LIMITS, readPart, SaidInTestSchema, startSchemaOf } from '../../schema/index.ts'
import { checkPackage } from '../index.ts'

const FILE = 'tests/target-of-each-country.yaml'
const base = example('v1/targets')
const TEXT = new TextDecoder().decode(base.get(FILE))
const said = (from: string | RegExp, to: string, name: 'targets' | 'sales' | 'refund' = 'targets', text = TEXT) => {
  const files = new Map(name === 'targets' ? base : example(`v1/${name}`))
  expect(from === '' || (typeof from === 'string' ? text.includes(from) : from.test(text))).toBe(true)
  files.set(FILE, new TextEncoder().encode(from === '' ? text : text.replace(from, to)))
  return checkPackage(files).findings.filter(({ file }) => file === FILE).map(({ code, path, message }) => `${code} ${path.join('.')}: ${message}`)
}

describe('the rows with which a table begins', () => {
  test('fit when each value is what its field says, whatever is left out', () => {
    expect(said('', '')).toEqual([])
    expect(said('amount: 50, agreed_on: 2025-12-04', 'is_final: false')).toEqual([])
    expect(said('amount: 50', 'amount: null')).toEqual([])
    expect(said(/target:\n(?: {6}.*\n)+/, 'target: []\n')).toEqual([])
  })
  test.each([
    ['a word for an amount', 'amount: 50', 'amount: "5e30"', 'TEST_ROWS start.our-files.target.2.amount: "5e30" cannot stand in the field "amount", which is a number, such as 1200.50.'],
    ['a day that no month has', 'quarter: 2026-Q2, amount: 200, agreed_on: 2025-12-04', 'quarter: 2026-Q2, agreed_on: 2025-02-30', 'TEST_ROWS start.our-files.target.1.agreed_on: "2025-02-30" cannot stand in the field "agreed_on", which is a day, such as 2026-03-14.'],
    ['a field that is not there', 'amount: 50', 'amont: 50', 'TEST_ROWS start.our-files.target.2.amont: The business object "target" has no field "amont". Did you mean "amount"?'],
    ['a row without its key', 'country: AT, ', '', 'TEST_ROWS start.our-files.target.2: This row has no "country", which is a part of the key of "target".'],
    ['a row that is there twice', 'quarter: 2026-Q2', 'quarter: 2026-Q1', 'TEST_ROWS start.our-files.target.1: This row has the same "country" and "quarter" as row 1, and this is the key of "target".'],
    ['a business object that is not there', '    target:\n', '    targets:\n', 'TEST_ROWS start.our-files.targets: Agents cannot ask about "targets" through "our-files", because there is no such business object. Did you mean "target"?'],
    ['a fault', 'input: {}', 'input: {}\nfaults: [{ connection: our-files, fault: slow }]', 'WRONG_CONNECTION faults.0.connection: The tables behind "our-files" stand in this test, so no system is asked, and nothing can go wrong there.'],
  ])('%s is said at its place', (_, from, to, message) => expect(said(from, to)).toEqual([message]))

  test('a list in a value, or no list of rows, is refused by the form', () => {
    expect(said('amount: 50', 'amount: [50]').join()).toContain('A value of a row is a text, a number, true, false or null for nothing.')
    expect(said(/target:\n(?: {6}.*\n)+/, 'target: { country: DE }\n').join()).toContain('start.our-files.target')
    expect(said(/our-files:\n(?: {4,6}.*\n)+/, 'our-files: 7\n').join()).toContain('start.our-files')
  })

  test('for a database they stand in the same way, and another start of such a system stays as free as it was', () => {
    const ofSales = (start: string) => said('', '', 'sales', `id: target-of-each-country
title: Turnover
agent: sales-figures
person: { account: mia, roles: [role:finance-lead] }
start: { warehouse: ${start} }
input: {}
expect: { state: done }
`).filter((one) => /start/.test(one))
    expect(ofSales('{ order: [{ order_no: O-1, region: DE, net_amount: "100.50" }] }')).toEqual([])
    expect(ofSales('{ order: [{ order_no: O-1, regoin: DE }] }')).toEqual(['TEST_ROWS start.warehouse.order.0.regoin: The business object "order" has no field "regoin". Did you mean "region"?'])
    expect(ofSales('{ orders: 7 }')).toEqual([])
    expect(startSchemaOf('sql', { orders: 7 })).toBeNull()
  })
})

test('a question over several sources asks all of them, so each one begins with rows or with nothing', () => {
  const rows = (start: string) => {
    const files = new Map(example('v1/one-customer'))
    files.set('tests/of-all.yaml', new TextEncoder().encode(`id: of-all\ntitle: Of all\nagent: nobody\nstart: ${start}\ninput: {}\nexpect: { state: done }\n`))
    return checkPackage(files).findings.filter(({ code }) => code === 'TEST_ROWS').map(({ path, message, fix }) => `${path.join('.')}: ${message} ${fix}`)
  }
  const one = '{ crm: { account: [{ account_no: C-004711 }] }'
  expect(rows(`${one} }`)).toEqual(['erp', 'support'].map((name) => `start: "start" holds rows for "crm" and none for "${name}", and the read "ask-company" asks both in one question. Write rows for "${name}" in line 4 of tests/of-all.yaml, or "${name}: {}" when nothing is in its tables.`))
  expect(rows(`${one}, erp: {}, support: { client: [] } }`)).toEqual([])
  // another source of the package has nothing to do with it
  expect(rows('{ freight: { depot: [] } }')).toEqual([])
  expect(rows('{}')).toEqual([])
})

describe('the rows that have to come back', () => {
  const problems = (answer: unknown): string[] => {
    const read = readPart(SaidInTestSchema, { says: 'How many?', answer })
    return read.ok ? [] : read.problems.map(({ message }) => message)
  }
  test('are lists of values, or none at all, and only rows have an order', () => {
    for (const answer of [{ rows: [['DE', 1.5, null, true]] }, { rows: [], in_order: true }, { rows: Array.from({ length: PACKAGE_LIMITS.testRows }, () => [1]) }]) expect(problems(answer)).toEqual([])
    expect(problems({ in_order: true })).toEqual(['Only rows have an order: write "rows", or take "in_order" out.'])
    expect(problems({ rows: [[]] })).toHaveLength(1)
    expect(problems({ rows: [[{}]] })).toHaveLength(1)
    expect(problems({ rows: Array.from({ length: PACKAGE_LIMITS.testRows + 1 }, () => [1]) })).toHaveLength(1)
  })
  test('need an agent who can ask', () => {
    const files = new Map(example('v1/talks'))
    const file = 'tests/second-question.yaml'
    const text = new TextDecoder().decode(files.get(file))
    files.set(file, new TextEncoder().encode(text.replace('  - And how much was it?', '  - { says: And how much was it?, answer: { rows: [["480.00"]] } }')))
    expect(checkPackage(files).findings.map(({ code, path, message }) => [code, path, message])).toEqual([['TEST_ROWS', ['talk', 1, 'answer', 'rows'], 'The agent "refunds" has no read that answers questions about tables, so no rows can come back.']])
  })
})

test('rows become the text of a table that holds exactly what they say', () => {
  const fields = { a: { type: 'string' }, b: { type: 'integer' }, c: { type: 'boolean' }, list: { type: 'array', items: { type: 'string' } } } as never
  const rows: MadeUpRow[] = [{ a: 'x, "y"\nz', b: 7, c: false }, { a: '', b: '12' }, {}, { a: 'only', b: null }]
  expect(problemsOfRows({ fields, key: [] }, rows)).toEqual([])
  const own = { a: { type: 'string' }, b: { type: 'integer' }, c: { type: 'boolean' } } as never
  const text = fileOfRows(own, rows)
  const back: unknown[] = []
  expect(readTable({ parts: new Map([[1, text]]), fields: own }, (row) => back.push(row)).problems).toEqual([])
  expect(back).toEqual([['x, "y"\nz', '7', 'false'], ['', '12', null], [null, null, null], ['only', null, null]])
  expect([...linesOfTable(text)][0]!.cells).toEqual(['a', 'b', 'c'])
  expect(problemsOfRows({ fields, key: [] }, [{ list: 'x' }])).toEqual([{ row: 0, why: 'no_field', field: 'list' }])
})
