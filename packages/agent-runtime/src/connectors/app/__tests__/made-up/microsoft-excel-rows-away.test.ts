/** Rows that a step has added to a table at the made-up Microsoft 365, and how they go again (epic #2115): these rows and no others, once, wherever a line breaks. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { excelWorld } from './excel-world.ts'

const w = excelWorld()
const file = w.FILE
const COSTS = {
  Costs: {
    rows: [['No', 'Item', 'Plan', 'Left', 'Due'], ['007', 'Rent', 1200, '=[@Plan]*2', 46447], ['012', 'Power', 310.5, '=[@Plan]*2', 46450], ['013', 'Travel', 90, '=[@Plan]*2', 46448]],
    cells: { G2: 'beside', G5: 'beside too', A8: 'below', B8: '=SUM(Costs[Plan])' }, tables: { Costs: 'A1:E4' }, formats: { 'C2:C4': '#,##0.00', 'E2:E4': 'dd.mm.yyyy' },
  },
}
const row = (no: string, item: string, plan: string, due?: string): JsonObject => ({ cells: [{ column: 'No', text: no }, { column: 'Item', text: item }, { column: 'Plan', number: plan }, ...(due ? [{ column: 'Due', date: due }] : [])] })
const TWO = { file, table: 'Costs', rows: [row('020', 'Paper', '12.5', '2027-04-01'), row('021', '=1+1', '-3')] }
const items = async (cells = 'B2:B9') => (await w.raw('Costs', cells)).flat().filter((one) => one !== '')
const size = async () => (await w.get('tables/Costs/range')).address
const looks = async () => JSON.stringify([await size(), await w.raw('Costs', 'A1:H12'), await w.raw('Costs', 'A1:H12', 'formulas')])
const added = async (input: JsonObject = TWO): Promise<any> => (await w.done('add-rows', input)).output

describe('rows that were added', () => {
  test('go again with what the adding has answered, and everything is as it was before', async () => {
    await w.book(COSTS)
    const before = await looks()
    const output = await added()
    expect(output).toEqual({ rows: 2, table: 'Costs', sheet: 'Costs', added: [{ row: 5, state: expect.any(String) }, { row: 6, state: expect.any(String) }] })
    expect(await items()).toEqual(['Rent', 'Power', 'Travel', 'Paper', '=1+1'])
    w.asked.length = 0
    expect((await w.undone('add-rows', TWO, output)).output).toEqual({ table: 'Costs', sheet: 'Costs', rows: 2 })
    expect(await looks()).toBe(before)
    // both at once, so there is no moment with one of them
    expect(w.changes()).toHaveLength(1)
  })
  test('one row goes by itself, and the answer of the first version of the adding stays as it was', async () => {
    await w.book(COSTS)
    const before = await looks()
    const input = { ...TWO, rows: [TWO.rows[0]!] }
    await w.undone('add-rows', input, await added(input))
    expect(await looks()).toBe(before)
    const old = await w.done('add-rows', input, { operation: { app: 'microsoft-365', action: 'add-rows', version: '1' } })
    expect(old.output).toEqual({ rows: 1, table: 'Costs', sheet: 'Costs' })
  })
  test('are found where they stand now: the table was sorted, a row above is gone, and new ones came', async () => {
    await w.book(COSTS)
    const output = await added({ ...TWO, rows: [row('001', 'Apples', '5'), row('015', 'Milk', '7'), row('099', 'Zinc', '9')] })
    await w.done('sort-table', { file, table: 'Costs', by: [{ column: 'Item' }] })
    await w.theirs('DELETE', 'tables/Costs/rows/2')
    await w.done('add-rows', { ...TWO, rows: [row('100', 'Wine', '1')] })
    expect(await items('B2:B7')).toEqual(['Apples', 'Milk', 'Rent', 'Travel', 'Zinc', 'Wine'])
    await w.undone('add-rows', TWO, output)
    expect(await items('B2:B7')).toEqual(['Rent', 'Travel', 'Wine'])
    expect(await size()).toBe('Costs!A1:E4')
  })
  test('stay, all of them, when somebody has changed one or has taken one out', async () => {
    for (const [meanwhile, words] of [
      [() => w.writes('Costs', 'B6', 'Pens'), 'Somebody has changed one of these rows since, or has taken it out: row 6. So all of them stay.'],
      [() => w.theirs('DELETE', 'tables/Costs/rows/3'), 'or has taken it out: row 5. So all of them stay.'],
      [async () => { await w.writes('Costs', 'C5', 13); await w.writes('Costs', 'C6', 14) }, 'Somebody has changed 2 of these rows since, or has taken them out: rows 5, 6. So all'],
    ] as const) {
      await w.book(COSTS)
      const output = await added()
      await meanwhile()
      const there = await looks()
      w.asked.length = 0
      expect(await w.undone('add-rows', TWO, output, 'ask')).toMatchObject({ kind: 'refused', code: 'version_changed', message: expect.stringContaining(words) })
      expect([w.changes(), await looks()]).toEqual([[], there])
    }
  })
  test('a colleague who has added the same row keeps one, and only one goes for each', async () => {
    await w.book(COSTS)
    const input = { ...TWO, rows: [row('020', 'Paper', '1'), row('020', 'Paper', '1')] }
    const output = await added(input)
    await added({ ...input, rows: [row('020', 'Paper', '1')] })
    await w.undone('add-rows', input, output)
    expect(await items('B2:B7')).toEqual(['Rent', 'Power', 'Travel', 'Paper'])
    // the second time only one like them is left
    expect(await w.undone('add-rows', input, output, 'ask')).toMatchObject({ kind: 'refused', message: expect.stringContaining('one of these rows') })
    expect(await items('B2:B7')).toEqual(['Rent', 'Power', 'Travel', 'Paper'])
  })
  test('a formula that shows something else by now is no change, and the look of a cell is none either', async () => {
    await w.book({ Costs: { ...COSTS.Costs, rows: COSTS.Costs.rows.map((one, at) => (at === 0 ? one : (one as unknown[]).with(3, '=[@Plan]*$H$1'))), cells: { ...COSTS.Costs.cells, H1: 2 } } } as never)
    const output = await added()
    await w.writes('Costs', 'H1', 5)
    await w.done('format-cells', { file, range: 'Costs!A5:B6', bold: true })
    await w.undone('add-rows', TWO, output)
    expect(await items('B2:B7')).toEqual(['Rent', 'Power', 'Travel'])
  })
  test('a table that had nothing in it has nothing in it again', async () => {
    for (const rows of [[row('1', 'one', '1')], [row('1', 'one', '1'), row('2', 'two', '2'), row('3', 'three', '3')]]) {
      await w.book({ Costs: { rows: [['No', 'Item', 'Plan', 'Left', 'Due']], tables: { Costs: 'A1:E1' } } })
      const output = await added({ ...TWO, rows })
      await w.undone('add-rows', TWO, output)
      expect([await items(), await size()]).toEqual([[], 'Costs!A1:E2'])
      expect(await w.undone('add-rows', TWO, output, 'ask')).toMatchObject({ kind: 'refused', message: expect.stringContaining('taken') })
      // and it takes new ones as before
      await added({ ...TWO, rows: [row('9', 'nine', '9')] })
      expect(await items()).toEqual(['nine'])
    }
  })
  test('500 rows in a table of 20,000 go with few questions, near the end and after somebody has sorted it', async () => {
    const many = Array.from({ length: 20_000 }, (_, at) => [`R${at + 1}`, at])
    for (const isSorted of [false, true]) {
      await w.book({ Costs: { rows: [['Item', 'Plan'], ...many], tables: { Costs: 'A1:B20001' } } })
      const cells = (at: number): JsonObject[] => [{ column: 'Item', text: `N${at}` }, { column: 'Plan', number: String(100_000 + at) }]
      const input = { file, table: 'Costs', rows: Array.from({ length: 500 }, (_, at) => ({ cells: cells(at) })) }
      const output = await added(input)
      expect(output.added).toHaveLength(500)
      if (isSorted) await w.theirs('POST', 'tables/Costs/sort/apply', { fields: [{ key: 1, ascending: false }] })
      w.asked.length = 0
      await w.undone('add-rows', input, output)
      expect(await size()).toBe('Costs!A1:B20001')
      expect(w.asked.length).toBeLessThanOrEqual(isSorted ? 24 : 16)
    }
  }, 60_000)
  test('what is in the way is said, and nothing goes', async () => {
    await w.book(COSTS)
    const output = await added()
    await w.done('protect-sheet', { file, sheet: 'Costs' })
    expect(await w.undone('add-rows', TWO, output, 'ask')).toMatchObject({ message: expect.stringContaining('is protected') })
    await w.done('unprotect-sheet', { file, sheet: 'Costs' })
    await w.done('change-table', { file, table: 'Costs', name: 'Other' })
    expect(await w.undone('add-rows', TWO, output, 'ask')).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('no table "Costs"') })
    expect(await items('B2:B6')).toEqual(['Rent', 'Power', 'Travel', 'Paper', '=1+1'])
  })
  test('rows that Excel shows otherwise than they were written stay, and the answer of the adding says so', async () => {
    await w.book(COSTS)
    // a colleague writes into the new row before our program has read it
    w.onTheWay(async ([method, url], send) => {
      const answer = await send()
      if (method === 'POST' && /\/rows$/.test(String(url))) await w.writes('Costs', 'B5', 'Pens')
      return answer
    })
    const { output, notes } = await w.done('add-rows', { ...TWO, rows: [TWO.rows[0]!] })
    expect([output, notes]).toEqual([{ rows: 1, table: 'Costs', sheet: 'Costs' }, [expect.stringContaining('nothing can take them away again by itself')]])
  })
})

/** What the adding answers is the same each time, so it can stand here. */
const givenBy = async (sheets: JsonObject, input: JsonObject, then: () => Promise<unknown> = async () => {}): Promise<JsonObject> => { await w.book(sheets); const { table, added: list } = await added(input); await then(); return { file, table, added: list } }
describe('once', () => {
  const sorted = () => w.theirs('POST', 'tables/Costs/sort/apply', { fields: [{ key: 1, ascending: true }] })
  for (const [what, sheets, input, then, least] of [
    ['two rows at the end', COSTS, TWO, undefined, [7, 5]],
    ['one row', COSTS, { ...TWO, rows: [TWO.rows[0]!] }, undefined, [7, 5]],
    ['rows that no longer lie together', COSTS, { ...TWO, rows: [row('1', 'Apples', '1'), row('3', 'Zinc', '3')] }, sorted, [14, 10]],
    ['all rows of a table', { Costs: { rows: [['No', 'Item', 'Plan', 'Left', 'Due']], tables: { Costs: 'A1:E1' } } }, TWO, undefined, [12, 10]],
  ] as const) {
    test(`${what}: wherever the line breaks, and wherever the session ends`, async () => {
      const setUp = () => givenBy(sheets as never, input as never, then)
      const { output } = await w.done('take-rows-away', await setUp())
      const right = await looks()
      const check = async (its: JsonObject, where: string) => { expect({ where, output: its, looks: await looks() }).toEqual({ where, output: output as JsonObject, looks: right }) }
      const [broken, lost] = [await w.broken('take-rows-away', setUp, check), await w.inLostSessions('take-rows-away', setUp, check)]
      expect([broken >= least[0], lost >= least[1]]).toEqual([true, true])
    }, 120_000)
  }
})
