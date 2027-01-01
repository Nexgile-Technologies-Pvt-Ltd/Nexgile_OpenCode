/** Rows in a test (DAT-6): which package runs when a test makes up what a table holds, and when the rows of an answer are those that have to come back. */
import { describe, expect, test } from 'bun:test'
import { readPackage } from '@nexgile/agent-spec/files'
import { isWanted } from '@nexgile/agent-spec/own-tables'
import { type AgentPackage, objectsAsked, type PackageTest, type RowsBack } from '@nexgile/agent-spec/schema'
import { exampleFiles } from '../../releases/testing/index.ts'
import { recordedConnections, RecordedSystems, withRecordedSystems } from '../recorded.ts'
import { differenceOfRows, rowsGiven, withMadeUpRows } from '../rows.ts'

const read = (name: string): AgentPackage => { const files = readPackage(exampleFiles(name)); if (!files.ok) throw new Error(name); return files.package.model }
const targets = read('targets')
const sales = read('figures')
const start = (rows: object): Pick<PackageTest, 'start'> => ({ start: rows as PackageTest['start'] })

describe('the package that such a test runs', () => {
  test('is the same one without rows, and with a start of another system', () => {
    expect(withMadeUpRows(targets, {})).toBe(targets)
    expect(withMadeUpRows(sales, start({ warehouse: { orders: 7 } }))).toBe(sales)
    expect(withRecordedSystems(targets, {})).toBe(targets)
  })

  test('has these rows in the place of a table that came as a file, and the other tables as they are', () => {
    const made = withMadeUpRows(targets, start({ 'our-files': { target: [{ country: 'DE', quarter: '2026-Q1', amount: 5 }] } }))
    const { table, fields } = made.objects.target!
    expect(made.tables[table!]).toBe('country,quarter,amount,new_customers,agreed_on,is_final\nDE,2026-Q1,5,,,\n')
    expect(Object.values(fields).some((field) => 'column' in field)).toBe(false)
    expect([made.objects.office, made.connections, made.reads['ask-targets']]).toEqual([targets.objects.office, targets.connections, targets.reads['ask-targets']])
    // the package itself is as before
    expect([targets.objects.target!.table, Object.keys(targets.tables)]).toEqual(['targets-2026', ['offices', 'targets-2026']])
  })

  test('has no database: every table of it that agents may ask is there, empty when the test does not name it, and what else is read there has to be recorded', () => {
    const own = start({ warehouse: { order: [{ order_no: 'O-1', net_amount: '10.50' }] } })
    const made = withMadeUpRows(sales, own)
    const connection = made.connections!.connections['warehouse-rows']!
    expect(connection).toMatchObject({ kind: 'tables', access: 'itself' })
    for (const { questions, table } of Object.values(made.objects)) {
      if (questions === undefined) continue
      expect(questions.connection).toBe('warehouse-rows')
      expect(made.tables[table!]!.split('\n').length).toBe(table === 'rows-of-order' ? 3 : 2)
    }
    const asks = Object.values(made.reads).filter(({ call }) => 'question' in call)
    expect(asks.length).toBeGreaterThan(0)
    expect(asks.map((one) => one.connection)).toEqual(asks.map(() => 'warehouse-rows'))
    expect(recordedConnections(sales, own)).toEqual(['warehouse'])
    expect(recordedConnections(sales, {})).toEqual([])
    const runs = withRecordedSystems(made, own)
    expect(runs.connections!.connections.warehouse!.kind).toBe('http')
    expect(runs.connections!.connections['warehouse-rows']).toEqual(connection)
    expect(new RecordedSystems(sales, own, () => new Date()).isForAll).toBe(false)
    expect(new RecordedSystems(sales, own, () => new Date()).look(asks[0]!.id, { query: 'SELECT 1' })).toBeNull()
  })

  test('of a question over several sources has each source with rows of its own, and the things of the map lie there too', () => {
    const one = read('one-customer')
    const made = withMadeUpRows(one, start({ crm: { account: [{ account_no: 'C-004711' }] }, erp: {}, support: {} }))
    const asks = made.reads['ask-company']!
    expect([asks.connection, 'question' in asks.call && asks.call.across]).toEqual(['crm-rows', ['erp-rows', 'support-rows']])
    expect(objectsAsked(asks, made)).toEqual([{ id: 'invoice', connection: 'erp-rows' }, { id: 'account', connection: 'crm-rows' }, { id: 'kna1', connection: 'erp-rows' }, { id: 'client', connection: 'support-rows' }])
    // the names of the parts stay, because fields count by them
    expect(Object.entries(made.things.customer!.in).map(([part, { source }]) => [part, source])).toEqual([['crm', 'crm-rows'], ['erp', 'erp-rows'], ['support', 'support-rows']])
    expect(made.things.plant!.in.freight).toEqual(one.things.plant!.in.freight!)
    expect(made.tables['rows-of-account']!.split('\n').length).toBe(3)
    expect(made.tables['rows-of-invoice']!.split('\n').length).toBe(2)
    // the package itself is as before
    expect([one.reads['ask-company']!.connection, one.things.customer!.in.crm!.source]).toEqual(['crm', undefined])
  })

  test('a name that is taken already gets a number', () => {
    const own = start({ 'our-files': { target: [] } })
    const once = withMadeUpRows(targets, own)
    expect(withMadeUpRows({ ...targets, tables: once.tables }, own).objects.target!.table).toBe('rows-of-target-2')
  })
})

describe('a value', () => {
  test.each([
    ['1200.5', '1200.50', true], [1200.5, '1200.500', true], [50, '50.00', true], ['33.33', '33.3333333333', true], ['33.34', '33.3333333333', false], [0, '0.004', true], ['0.00', '0.004', true], ['0.000', '0.004', false],
    ['-2.5', '-2.50', true], ['2.5', '-2.50', false], ['0.1', '0.10000000000000000001', true], ['99999999999999999999.01', '99999999999999999999.02', false],
    ['007', '7', false], ['007', '007', true], ['Bonn', 'Bonn', true], ['bonn', 'Bonn', false], [null, null, true], [null, '', false], ['', '', true], ['0', null, false], [true, 'true', true], ['2026-03-14', '2026-03-14', true],
  ] as const)('%p and %p: %p', (wanted, found, same) => expect(isWanted(wanted, found)).toBe(same))
})

describe('the rows that have to come back', () => {
  const found: (string | null)[][] = [['DE', '300.50', '41'], ['AT', '50', '12']]
  const difference = (rows: RowsBack, inOrder?: true, of = found) => differenceOfRows({ rows, in_order: inOrder }, of)

  test('are there in any order, and a row may hold more', () => {
    expect(difference([['AT', 50], ['DE', '300.5']])).toBeNull()
    expect(difference([['300.50', 'DE', 41], ['12', '50', 'AT']])).toBeNull()
    expect(difference([], undefined, [])).toBeNull()
  })
  test('only in the order of the test when it says so', () => {
    expect(difference([['DE', '300.50'], ['AT', 50]], true)).toBeNull()
    expect(difference([['AT', 50], ['DE', '300.50']], true)).toBe('gave the rows in another order: (DE, 300.50, 41), (AT, 50, 12).')
  })
  test('neither more nor less of them', () => {
    expect(difference([['DE', '300.50']])).toBe('gave 2 rows, and one row should come back. Not expected: (AT, 50, 12).')
    expect(difference([['DE', '300.50'], ['AT', 51]])).toBe('gave 2 rows, and 2 rows should come back. Missing: (AT, 51). Not expected: (AT, 50, 12).')
    expect(difference([['DE'], ['AT'], ['CH']], true)).toBe('gave 2 rows, and 3 rows should come back. Missing: (CH).')
    expect(difference([], undefined, [[null]])).toBe('gave one row, and nothing should come back. Not expected: (nothing).')
    expect(difference([['DE']], undefined, [])).toBe('gave no row, and one row should come back. Missing: (DE).')
    // the same row twice is two rows
    expect(difference([['DE'], ['DE']])).toContain('Missing: (DE).')
  })
  test('each has a row of its own, also when a short one fits several, and each value a value of its own', () => {
    expect(difference([['1'], ['1', '2']], undefined, [['1', '2'], ['1', '3']])).toBeNull()
    expect(difference([['1', '1']], undefined, [['1', '2']])).toContain('Missing: (1, 1).')
    expect(difference([['0', '0.00']], undefined, [['0.004', '0']])).toBeNull()
  })
  test('1,000 of them are compared in a moment, and only some are named', () => {
    const rows = Array.from({ length: 1_000 }, (_, at) => [`C-${at}`, `${at}.5`])
    const from = performance.now()
    expect(difference(rows, undefined, rows.toReversed())).toBeNull()
    expect(difference(rows.map(([id]) => [id!, 'x']), undefined, rows)).toMatch(/^gave 1000 rows, and 1000 rows should come back\. Missing: (\(C-\d, x\)(, )?){5} and 995 more\. Not expected: .* and 995 more\.$/)
    expect(performance.now() - from).toBeLessThan(5_000)
  })
})

test('what other tools give are no rows, and a question that was refused gave none', () => {
  const output = { columns: [], rows: [['1']] }
  const of = (read: string, given: unknown) => ({ read, output: given as never })
  expect(rowsGiven(targets, [of('ask-targets', output), of('other', output), of('ask-targets', null), of('ask-targets', { rows: 7 })])).toEqual([[['1']]])
})
