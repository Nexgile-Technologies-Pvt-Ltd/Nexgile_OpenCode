/** Reports and dashboards of Salesforce against its made-up copy: the same sums as over there, own filters, large ones, and what stands in the way. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { salesforceWorld } from './salesforce-world.ts'

const world = salesforceWorld()
const report = async (input: JsonObject): Promise<string> => (await world.apps.do('salesforce', 'report', input) as { id: string }).id
type Row = Record<string, string | number | boolean | null>
const rowsOf = async (id: string): Promise<Row[]> => (await world.apps.do('salesforce', 'report_rows', { report: id }) as { rows: Row[] }).rows
/** Amounts are added in cents, so that nothing is rounded on the way. */
const cents = (rows: readonly Row[], field: string): number => rows.reduce((sum, row) => sum + Math.round(Number(row[field] ?? 0) * 100), 0)
const inCents = (value: string): number => Math.round(Number(value) * 100)

describe('the sums are those of Salesforce', () => {
  type Case = { made: JsonObject; asked?: JsonObject; keeps?: (row: Row) => boolean; by?: (row: Row) => string }
  const month = (field: string) => (row: Row) => new Date(`${String(row[field]).slice(0, 7)}-01`).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const CASES: Case[] = [
    { made: { rows: 20_000 }, by: (row) => String(row.StageName) },
    { made: { rows: 20_000, shape: 'TABULAR' } },
    { made: { rows: 20_000, shape: 'MATRIX' }, by: (row) => `${row.StageName}/${month('CloseDate')(row)}` },
    { made: { rows: 5_000, down: ['Opportunity.Region__c'] }, by: (row) => String(row.Region__c) },
    { made: { rows: 5_000, down: ['STAGE_NAME', 'Opportunity.Region__c'] }, by: (row) => `${row.StageName}/${row.Region__c}` },
    { made: { rows: 3_000, down: ['CLOSE_DATE:Month'] }, by: month('CloseDate') },
    { made: { rows: 3_000 }, asked: { filters: [{ column: 'STAGE_NAME', is: 'same', values: ['Closed Won'] }] }, keeps: (row) => row.StageName === 'Closed Won' },
    { made: { rows: 3_000 }, asked: { filters: [{ column: 'STAGE_NAME', is: 'same', values: ['Closed Won', 'Closed Lost'] }] }, keeps: (row) => String(row.StageName).startsWith('Closed') },
    { made: { rows: 3_000 }, asked: { filters: [{ column: 'Opportunity.Region__c', is: 'same', values: ['South, coast'] }] }, keeps: (row) => row.Region__c === 'South, coast' },
    { made: { rows: 3_000 }, asked: { filters: [{ column: 'AMOUNT', is: 'more', values: ['25000.50'] }] }, keeps: (row) => Number(row.Amount ?? 0) > 25_000.5 },
    { made: { rows: 3_000 }, asked: { filters: [{ column: 'AMOUNT', is: 'at_most', values: ['100'] }] }, keeps: (row) => row.Amount !== null && Number(row.Amount) <= 100 },
    { made: { rows: 3_000 }, asked: { from: '2027-04-01', to: '2027-06-30' }, keeps: (row) => String(row.CloseDate) >= '2027-04-01' && String(row.CloseDate) <= '2027-06-30' },
    { made: { rows: 3_000 }, asked: { range: 'LAST_MONTH' }, keeps: (row) => String(row.CloseDate).startsWith('2027-02') },
    { made: { rows: 3_000 }, asked: { range: 'THIS_FISCAL_QUARTER' }, keeps: (row) => String(row.CloseDate) < '2027-04' },
    { made: { rows: 3_000, filters: [{ column: 'STAGE_NAME', operator: 'equals', value: 'Prospecting' }] }, keeps: (row) => row.StageName === 'Prospecting' },
    { made: { rows: 3_000, filters: [{ column: 'STAGE_NAME', operator: 'equals', value: 'Prospecting' }] }, asked: { withoutItsFilters: true } },
    {
      // the rule of the report stays, and a filter of ours comes on top of it
      made: { rows: 3_000, filters: [{ column: 'STAGE_NAME', operator: 'equals', value: 'Prospecting' }, { column: 'AMOUNT', operator: 'greaterThan', value: '40000' }], rule: '1 OR 2' },
      asked: { filters: [{ column: 'Opportunity.Region__c', is: 'other', values: ['North'] }] }, keeps: (row) => (row.StageName === 'Prospecting' || Number(row.Amount ?? 0) > 40_000) && row.Region__c !== 'North',
    },
    { made: { rows: 3_000 }, asked: { filters: [{ column: 'OPPORTUNITY_NAME', is: 'contains', values: ['name 1'] }] }, keeps: (row) => String(row.Name).toLowerCase().includes('name 1') },
    { made: { rows: 3_000 }, asked: { filters: [{ column: 'AMOUNT', is: 'empty' }] }, keeps: (row) => row.Amount === null },
    { made: { rows: 1 } },
  ]
  test('20 of 20 reports', async () => {
    const good: number[] = []
    for (const [index, { made, asked = {}, keeps = () => true, by }] of CASES.entries()) {
      const id = await report({ name: `Report ${index + 1}`, sums: ['s!AMOUNT', 'RowCount', 'x!AMOUNT'], ...made })
      const all = (await rowsOf(id)).filter(keeps)
      const { total, groups, allRows, isReady, rows, isCut } = await world.read('run-report', { report: id, rows: 5, ...asked })
      expect({ index, isReady, allRows, isCut, rows: rows.length }).toEqual({ index, isReady: true, allRows: all.length, isCut: all.length > 5, rows: Math.min(all.length, 5) })
      expect({ index, sum: inCents(total[0].value), currency: total[0].currency }).toEqual({ index, sum: cents(all, 'Amount'), currency: 'EUR' })
      if (by) {
        const wanted = Map.groupBy(all, by)
        const found = new Map(groups.filter((one: any) => [...one.names, ...one.across].length === by(all[0]!).split('/').length).map((one: any) => [[...one.names, ...one.across].join('/'), one]))
        expect({ index, names: [...found.keys()].toSorted() }).toEqual({ index, names: [...wanted.keys()].toSorted() } as never)
        for (const [name, some] of wanted) expect({ index, name, rows: (found.get(name) as any).rows, sum: inCents((found.get(name) as any).sums[0].value) }).toEqual({ index, name, rows: some.length, sum: cents(some, 'Amount') })
      }
      good.push(index)
    }
    expect(good).toHaveLength(20)
  }, 60_000)

  test('of 20,000 rows at most 2,000 come, the answer says so, and it costs four calls', async () => {
    const id = await report({ name: 'Large', rows: 20_000, columns: ['OPPORTUNITY_NAME', 'ACCOUNT_NAME', 'AMOUNT', 'CLOSE_DATE', 'FULL_NAME'] })
    world.calls()
    const outcome = await world.ask('run-report', { report: id, rows: 2_000 })
    expect(world.calls()).toBe(4)
    if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
    const { rows, allRows, isCut, columns } = outcome.output as any
    expect({ rows: rows.length, allRows, isCut }).toEqual({ rows: 2_000, allRows: 20_000, isCut: true })
    expect(JSON.stringify(outcome)).toContain('2000 rows of 20000 are here')
    expect(columns.map(({ title }: any) => title)).toEqual(['Opportunity Name', 'Account Name', 'Amount', 'Close Date', 'Opportunity Owner'])
    // a cell that names a record says which one, so that the next step can take it
    const [first] = rows
    expect(first.records.map(({ column }: any) => column)).toEqual(['OPPORTUNITY_NAME', 'ACCOUNT_NAME', 'FULL_NAME'])
    expect(first.cells[2]).toMatch(/^\d+(\.\d+)? EUR$|^null$/)
    expect(first.cells[3]).toMatch(/^2027-\d\d-\d\d$/)
  }, 30_000)

  test('without the rows only the sums come, and nothing is missing', async () => {
    const { rows, isCut, groups, allRows } = await world.read('run-report', { report: await report({ name: 'Large', rows: 20_000 }), withoutRows: true })
    expect({ rows: rows.length, isCut, groups: groups.length, allRows }).toEqual({ rows: 0, isCut: false, groups: 4, allRows: 20_000 })
  })
})

test('a report that takes a while says so, and is asked for again by its number', async () => {
  const id = await report({ name: 'Slow', asks: 9 })
  const first = await world.read('run-report', { report: id })
  expect(first).toMatchObject({ isReady: false, rows: [], total: [], name: null })
  const runs = world.state().report_runs.async
  const { isReady, name, total } = await world.read('run-report', { report: id, run: first.run })
  expect({ isReady, name, total: total.length }).toEqual({ isReady: true, name: 'Slow', total: 0 })
  // it was not begun a second time
  expect(world.state().report_runs.async).toBe(runs)
  // "Asynchronous report run results are available within a 24-hour rolling period."
  world.later(25 * 3_600_000)
  expect(await world.ask('run-report', { report: id, run: first.run })).toMatchObject({ kind: 'refused', code: 'not_found' })
}, 30_000)

test('leads with a high score are found with their numbers', async () => {
  for (const [last, score] of [['Eins', 90], ['Zwei', 20], ['Drei', 70]] as const) await world.apps.do('salesforce', 'make', { kind: 'Lead', fields: { LastName: last, Company: 'X', Score__c: score } })
  const id = await report({ name: 'Leads', about: 'Lead', shape: 'TABULAR', columns: ['LAST_NAME', 'Lead.Score__c'] })
  const { rows } = await world.read('run-report', { report: id, filters: [{ column: 'Lead.Score__c', is: 'at_least', values: ['50'] }] })
  expect(rows.map(({ cells }: any) => cells)).toEqual([['Eins', '90'], ['Drei', '70']])
  const numbers = new Set(world.state().leads.map((one: any) => one.Id))
  expect(rows.every(({ records }: any) => numbers.has(records[0].record))).toBe(true)
})

describe('what stands in the way is said', () => {
  const refused = async (input: JsonObject, made: JsonObject = {}): Promise<any> => world.ask('run-report', { report: await report({ name: 'One', ...made }), ...input })
  test('a filter that cannot be one is refused before a report runs', async () => {
    const wrong: Array<[JsonObject, string]> = [
      [{ filters: [{ column: 'NOPE', is: 'same', values: ['x'] }] }, 'cannot be filtered by "NOPE"'],
      [{ filters: [{ column: 'STAGE_NAME', is: 'same', values: ['Won'] }] }, 'has no choice "Won". There is "Prospecting"'],
      [{ filters: [{ column: 'AMOUNT', is: 'more', values: ['a lot'] }] }, 'is a number'],
      [{ filters: [{ column: 'AMOUNT', is: 'contains', values: ['1'] }] }, 'is no text'],
      [{ filters: [{ column: 'AMOUNT', is: 'more', values: ['1', '2'] }] }, 'there are 2'],
      [{ filters: [{ column: 'CLOSE_DATE', is: 'same', values: ['31.02.2027'] }] }, 'is a day'],
      [{ filters: [{ column: 'OPPORTUNITY_NAME', is: 'same', values: ['17" screen'] }] }, 'quotation mark'],
      [{ filters: [{ column: 'OPPORTUNITY_NAME', is: 'same' }] }, 'has no value'],
      [{ from: '2027-02-31' }, '"from" has to be a date'], [{ range: 'THIS_WEEK', from: '2027-01-01' }, 'not both'], [{ range: 'this week' }, '"range" is one of Salesforce'],
      [{ filters: Array.from({ length: 20 }, () => ({ column: 'AMOUNT', is: 'more', values: ['1'] })) }, 'takes 20 filters'],
    ]
    for (const [input, words] of wrong) expect({ input, outcome: await refused(input, { filters: [{ column: 'STAGE_NAME', operator: 'equals', value: 'Prospecting' }] }) }).toMatchObject({ input, outcome: { code: 'bad_input', message: expect.stringContaining(words) } })
    expect(world.state().report_runs).toEqual({ sync: 0, async: 0 })
  })
  test('a range or a day that Salesforce does not know is its no', async () => {
    expect(await refused({ range: 'NEXT_CENTURY' })).toMatchObject({ kind: 'refused', message: expect.stringContaining('NEXT_CENTURY') })
    expect(await refused({ from: '2027-01-01', dateColumn: 'STAGE_NAME' })).toMatchObject({ kind: 'refused', message: expect.stringContaining('not a date column') })
  })
  test('a deleted one, one that fails, one that joins others, and the limit of an hour', async () => {
    const gone = await report({ name: 'Gone' })
    await world.apps.do('salesforce', 'delete_report', { report: gone })
    for (const action of ['run-report', 'read-report-setup']) expect(await world.ask(action, { report: gone })).toMatchObject({ kind: 'refused', code: 'not_found' })
    expect(await refused({}, { fails: true })).toMatchObject({ kind: 'refused', message: expect.stringContaining('could not run this report') })
    expect(await refused({}, { shape: 'MULTI_BLOCK' })).toMatchObject({ kind: 'refused', code: 'bad_input', message: expect.stringContaining('joins several') })
    await world.apps.do('salesforce', 'reports_left', { runs: 0 })
    expect(await world.ask('run-report', { report: await report({ name: 'Too many' }) }, { timeoutMs: 1_500 })).toMatchObject({ code: 'too_many_calls' })
  }, 20_000)
  test('a column that the account may not see is in no answer', async () => {
    const id = await report({ name: 'Cases', about: 'Case', shape: 'TABULAR', columns: ['CASE_NUMBER', 'Case.Margin__c'], sums: ['s!Case.Margin__c'] })
    const setup = await world.read('read-report-setup', { report: id })
    expect(JSON.stringify(setup)).not.toContain('Margin')
    expect(JSON.stringify(await world.read('run-report', { report: id }))).not.toContain('Margin')
    expect(await world.ask('run-report', { report: id, filters: [{ column: 'Case.Margin__c', is: 'more', values: ['1'] }] })).toMatchObject({ code: 'bad_input' })
    world.as('olivia')
    expect((await world.read('read-report-setup', { report: id })).columns.map(({ title }: any) => title)).toEqual(['Case Number', 'Margin'])
  })
})

test('with two currencies each cell has its own, and the sums that of the report', async () => {
  await world.apps.do('salesforce', 'currency', { code: 'USD', rate: 1.25 })
  await world.apps.do('salesforce', 'make', { kind: 'Opportunity', fields: { Name: 'In dollars', StageName: 'Negotiation', CloseDate: '2027-05-01', Amount: 1_250, CurrencyIsoCode: 'USD' } })
  const { rows, total, currency } = await world.read('run-report', { report: await report({ name: 'Both', shape: 'TABULAR', columns: ['OPPORTUNITY_NAME', 'AMOUNT'], sums: ['s!AMOUNT'] }) })
  expect(rows.map(({ cells }: any) => cells)).toEqual([['Zehn Drucker', '12000.5 EUR'], ['In dollars', '1250 USD']])
  expect({ currency, total: total[0] }).toMatchObject({ currency: 'EUR', total: { value: '13000.5', currency: 'EUR' } })
})

test('reports and dashboards are found by words, folder and shape, whatever signs are in a name', async () => {
  const id = await report({ name: "Kim's 100% <b>best</b> 🚀 'deals'", folder: 'O\'Hara', shape: 'TABULAR' })
  const found = await world.read('list-reports', { words: "kim's 100%", folder: "O'Hara", shape: 'rows' })
  expect(found).toMatchObject([{ report: id, name: "Kim's 100% <b>best</b> 🚀 'deals'", folder: "O'Hara", shape: 'rows' }])
  expect(await world.read('list-reports', { words: '%' , folder: 'Sales' })).toEqual([])
  expect(await world.read('list-reports', { words: "' OR Name LIKE '%" })).toEqual([])
  expect((await world.read('list-dashboards', {})).map(({ name }: any) => name)).toEqual(['Sales at a glance'])
})

test('a dashboard gives every part with its numbers, and says which one has none', async () => {
  const [won, lost] = [await report({ name: 'Won', rows: 40, sums: ['s!AMOUNT'] }), await report({ name: 'Lost', rows: 40 })]
  const { id } = await world.apps.do('salesforce', 'dashboard', { name: 'Quarter', reports: [won, lost], problem: 'The report was deleted.' }) as { id: string }
  const all = await rowsOf(won)
  const { name, tiles, seenAs } = await world.read('read-dashboard', { dashboard: id })
  expect({ name, seenAs, titles: tiles.map(({ title }: any) => title), problems: tiles.map(({ problem }: any) => problem) }).toEqual({ name: 'Quarter', seenAs: 'Adam Admin', titles: ['Won', 'Part 2', 'Broken'], problems: [null, null, 'The report was deleted.'] })
  expect({ sum: inCents(tiles[0].total[0].value), currency: tiles[0].total[0].currency, at: tiles[0].refreshedAt }).toEqual({ sum: cents(all, 'Amount'), currency: 'EUR', at: '2027-03-31T09:00:00Z' })
  expect(tiles[2]).toMatchObject({ total: [], groups: [] })
})
