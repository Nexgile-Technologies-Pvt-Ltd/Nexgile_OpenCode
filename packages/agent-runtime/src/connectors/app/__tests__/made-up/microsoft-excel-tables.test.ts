/** Tables of a workbook at the made-up Microsoft 365 (ACT-1): rows, columns, order, filters and the table itself, with what is in the way of each. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { excelWorld } from './excel-world.ts'

const w = excelWorld()
const file = w.FILE
/** Eight rows, a column that calculates, a day, a text that looks like a number, and something beside and below the table. */
const COSTS = {
  Costs: {
    rows: [
      ['No', 'Item', 'Plan', 'Real', 'Left', 'Due'], ['007', 'Rent', 1200, 1200, '=[@Plan]-[@Real]', 46447], ['012', 'Power', 310.5, 280, '=[@Plan]-[@Real]', 46450], ['013', 'Travel', 90, 140.25, '=[@Plan]-[@Real]', 46448],
      ['014', 'rent of cars', 400, 0, '=[@Plan]-[@Real]', 46449],
    ],
    cells: { H2: 'beside', A8: 'below', B8: '=SUM(Costs[Plan])' }, tables: { Costs: 'A1:F5' }, formats: { 'C2:E5': '#,##0.00', 'F2:F5': 'dd.mm.yyyy' },
  },
}
const TOTALS = { Costs: { ...COSTS.Costs, rows: [...COSTS.Costs.rows, ['All', null, null, '=SUBTOTAL(109,[Real])', null, null]], tables: { Costs: 'A1:F6' }, totals: ['Costs'] } }
const LIST = { April: { rows: [['Item', 'Plan', 2027], ['Rent', 1200, 1], ['Power', 310.5, 2]] } }
const table = async (name = 'Costs') => w.get(`tables/${name}`)
const ITEMS = async (cells = 'B2:B5') => (await w.raw('Costs', cells)).flat()

describe('find-row', () => {
  test('finds texts, numbers and days, however Excel shows them', async () => {
    await w.book(COSTS)
    const rows = async (column: string, value: string, how?: string) => (await w.out('find-row', { file, table: 'Costs', column, value, ...(how && { how }) })).map(({ row }: any) => row)
    expect(await rows('Item', 'rent')).toEqual([2])
    expect(await rows('Item', 'RENT', 'begins')).toEqual([2, 5])
    expect(await rows('Item', 'r', 'contains')).toEqual([2, 3, 4, 5])
    expect(await rows('Plan', '1200')).toEqual([2])
    expect(await rows('Plan', '1,200.00')).toEqual([2])
    expect(await rows('C', '1200.0')).toEqual([2])
    expect(await rows('No', '007')).toEqual([2])
    expect(await rows('No', '7')).toEqual([])
    expect(await rows('Due', '2027-03-01')).toEqual([2])
    expect(await rows('Left', '-50.25')).toEqual([4])
    expect(await rows('Item', '')).toEqual([])
  })
  test('gives the cells of a row with their kinds, and leaves out the empty ones', async () => {
    await w.book({ Costs: { ...COSTS.Costs, cells: { ...COSTS.Costs.cells, D3: '' } } })
    expect(await w.out('find-row', { file, column: 'Item', value: 'Power' })).toEqual([{ table: 'Costs', sheet: 'Costs', row: 3, cells: [
      { column: 'No', cell: 'A3', text: '012' }, { column: 'Item', cell: 'B3', text: 'Power' }, { column: 'Plan', cell: 'C3', number: '310.5' }, { column: 'Left', cell: 'E3', number: '310.5', formula: '=[@Plan]-[@Real]' }, { column: 'Due', cell: 'F3', date: '2027-03-04' },
    ] }])
    expect(await w.out('find-row', { file, column: 'Real', value: '' })).toMatchObject([{ row: 3 }])
  })
  test('looks through a long table in few questions, and names what it did not look at', async () => {
    await w.book({ Long: { rows: [['Id', 'Of'], ...Array.from({ length: 21_000 }, (_, at) => [`R${at + 1}`, at % 1_000])], tables: { Long: 'A1:B21001' } } })
    w.asked.length = 0
    expect((await w.out('find-row', { file, column: 'Id', value: 'r20999' })).map(({ row }: any) => row)).toEqual([21_000])
    expect(w.asked.length).toBeLessThanOrEqual(6)
    const many = await w.done('find-row', { file, column: 'Of', value: '7' }, { operation: { app: 'microsoft-365', action: 'find-row', version: '1', limit: 10 } })
    expect([(many.output as unknown[]).length, many.more]).toEqual([10, true])
  }, 20_000)
  test('says what is wrong', async () => {
    await w.book({ ...COSTS, Two: { rows: [['Item'], ['x']], tables: { Two: 'A1:A2' } } })
    await w.says('find-row', { column: 'Item', value: 'x' }, 'several tables, so say which one is meant: "Costs", "Two"', 'refused')
    await w.says('find-row', { table: 'Three', column: 'Item', value: 'x' }, 'no table "Three"', 'refused')
    await w.says('find-row', { table: 'Costs', column: 'Price', value: 'x' }, 'no column "Price"', 'refused')
    await w.book(LIST)
    await w.says('find-row', { column: 'Item', value: 'x' }, 'This workbook has no table', 'refused')
  })
})

describe('change-row', () => {
  test('writes the listed columns of one row, and can be taken back', async () => {
    await w.book(COSTS)
    const input: JsonObject = { file, column: 'Item', value: 'power', cells: [{ column: 'Real', number: '300', was: '280' }, { column: 'No', text: '012a' }] }
    const { output } = await w.done('change-row', input)
    expect(output).toEqual({ table: 'Costs', sheet: 'Costs', row: 3, cells: [{ cell: 'D3', before: '280', beforeKind: 'number', now: '300', nowKind: 'number' }, { cell: 'A3', before: '012', beforeKind: 'text', now: '012a', nowKind: 'text' }] })
    expect((await w.raw('Costs', 'A3:E3'))[0]).toEqual(['012a', 'Power', 310.5, 300, 10.5])
    await w.undone('change-row', input, output)
    expect((await w.raw('Costs', 'A3:E3'))[0]).toEqual(['012', 'Power', 310.5, 280, 30.5])
  })
  test('goes by the number of the row, and with a value beside it only when it is still that row', async () => {
    await w.book(COSTS)
    await w.done('change-row', { file, row: 4, cells: [{ column: 'Plan', number: '95' }] })
    expect(await w.cells('Costs!C4')).toEqual(['C4: number 95'])
    await w.done('change-row', { file, row: 4, column: 'Item', value: 'Travel', cells: [{ column: 'Plan', number: '96' }] })
    await w.says('change-row', { row: 4, column: 'Item', value: 'Rent', cells: [{ column: 'Plan', number: '97' }] }, 'Row 4 does not have "Rent" in "Item" now', 'refused')
    expect(await w.cells('Costs!C4')).toEqual(['C4: number 96'])
  })
  test('refuses what nobody meant', async () => {
    await w.book({ Costs: { ...COSTS.Costs, rows: COSTS.Costs.rows.with(4, ['014', 'Rent', 1, 1, '=[@Plan]-[@Real]', null] as never) } })
    const cells = [{ column: 'Plan', number: '1' }]
    await w.says('change-row', { cells }, 'Say which row is meant')
    await w.says('change-row', { column: 'Item', value: 'Rent', cells }, '2 rows have "Rent" in "Item": 2, 5')
    await w.says('change-row', { column: 'Item', value: 'Water', cells }, 'No row has "Water" in "Item"')
    await w.says('change-row', { row: 1, cells }, 'Row 1 is not in the table "Costs". Its rows are 2 to 5')
    await w.says('change-row', { row: 6, cells }, 'Row 6 is not in the table')
    await w.says('change-row', { row: 2, cells: [...cells, { column: 'C', number: '2' }] }, 'Column "C" is there twice')
    await w.says('change-row', { row: 2, cells: [{ column: 'Left', number: '2' }] }, 'Column "Left" calculates its value there')
    await w.says('change-row', { row: 2, cells: [{ column: 'Plan', formula: '=1+1' }] }, 'Say "formulas": true')
    await w.says('change-row', { row: 2, cells: [{ column: 'Plan', number: '1', was: '1100' }] }, 'C2 does not hold what "was" says', 'refused')
    expect(w.changes()).toEqual([])
  })
  test('the row of the totals is no row of the table', async () => {
    await w.book(TOTALS)
    await w.says('change-row', { row: 6, cells: [{ column: 'Plan', number: '1' }] }, 'Its rows are 2 to 5')
    await w.done('change-row', { file, row: 5, cells: [{ column: 'Real', number: '10' }] })
    expect((await w.raw('Costs', 'D6'))[0]).toEqual([1630.25])
  })
})

describe('delete-row', () => {
  test('takes out one row, and what stands beside the table stays', async () => {
    await w.book(COSTS)
    expect(await w.out('delete-row', { file, column: 'Item', value: 'Power' })).toEqual({ table: 'Costs', sheet: 'Costs', row: 3 })
    expect(await ITEMS()).toEqual(['Rent', 'Travel', 'rent of cars', ''])
    expect((await w.raw('Costs', 'H2'))[0]).toEqual(['beside'])
    expect((await table()).name).toBe('Costs')
    await w.says('delete-row', { row: 5 }, 'Its rows are 2 to 4')
  })
  test('the last one leaves an empty table, and nothing more can go', async () => {
    await w.book({ One: { rows: [['Item'], ['only']], tables: { One: 'A1:A2' } } })
    await w.done('delete-row', { file, row: 2 })
    expect(await w.raw('One', 'A1:A2')).toEqual([['Item'], ['']])
    await w.says('delete-row', { row: 2 }, 'The table "One" has no rows')
  })
  test('shows the row before anybody agrees', async () => {
    await w.book(COSTS)
    const shown = await w.shown('delete-row', { file, row: 3 })
    expect(shown).toMatchObject({ parts: [{ title: 'Costs, 3', text: 'No: 012\nItem: Power\nPlan: 310.5\nReal: 280\nLeft: 30.5\nDue: 2027-03-04' }], records: 1, facts: [{ kind: 'stands_in', value: file }] })
    await w.writes('Costs', 'D3', 281)
    expect(await w.ask('delete-row', { file, row: 3 }, { agreed: shown } as never)).toMatchObject({ kind: 'refused', message: expect.stringContaining('so the row stays') })
    expect(await ITEMS()).toEqual(['Rent', 'Power', 'Travel', 'rent of cars'])
  })
  test('a row that is named by its value is the same one after rows above it went, and only as long as it says the same', async () => {
    await w.book(COSTS)
    const input = { file, column: 'Item', value: 'Travel' }
    const shown = await w.shown('delete-row', input)
    expect(shown.parts).toEqual([{ title: 'Costs', text: expect.stringContaining('Item: Travel'), raw: { state: expect.any(String) } }])
    await w.theirs('DELETE', 'tables/Costs/rows/itemAt(index=0)')
    expect(await w.shown('delete-row', input)).toEqual(shown)
    expect(await w.ask('delete-row', input, { agreed: shown } as never)).toMatchObject({ kind: 'done', output: { row: 3 } })
    expect(await ITEMS()).toEqual(['Power', 'rent of cars', '', ''])
    await w.book(COSTS)
    await w.writes('Costs', 'D4', 1)
    expect(await w.ask('delete-row', input, { agreed: shown } as never)).toMatchObject({ kind: 'refused', message: expect.stringContaining('so the row stays') })
    expect(await ITEMS()).toEqual(['Rent', 'Power', 'Travel', 'rent of cars'])
  })
})

describe('add-column and delete-column', () => {
  test('an empty one at the end, one with values, and one that calculates', async () => {
    await w.book(COSTS)
    expect(await w.out('add-column', { file, name: 'Paid by' })).toMatchObject({ table: 'Costs', sheet: 'Costs', column: 'Paid by', range: 'Costs!G2:G5' })
    expect((await w.raw('Costs', 'G1:I2'))).toEqual([['Paid by', '', 'beside'], ['', '', '']].map((row, at) => (at === 0 ? ['Paid by', '', ''] : ['', '', 'beside'])))
    await w.done('add-column', { file, name: 'Since', position: 3, cells: [{ date: '2027-01-31' }, { text: '=A1' }, {}, { number: '1.5' }] })
    expect(await w.cells('Costs!C1:C5')).toEqual(['C1: text Since', 'C2: date 2027-01-31', 'C3: text =A1', 'C5: number 1.5'])
    await w.done('add-column', { file, name: 'Twice', formula: '=[@Plan]*2', formulas: true })
    expect((await w.raw('Costs', 'I1:I5')).flat()).toEqual(['Twice', 2400, 621, 180, 800])
    // a place of a cell goes down with the rows, as if somebody had filled it down
    await w.done('add-column', { file, name: 'Half', formula: '=D2/2', formulas: true })
    expect((await w.raw('Costs', 'J1:J5')).flat()).toEqual(['Half', 600, 155.25, 45, 200])
    expect((await w.raw('Costs', 'J5', 'formulas')).flat()).toEqual(['=D5/2'])
  })
  test('is taken back while nobody has written into it', async () => {
    await w.book(COSTS)
    const input = { file, name: 'Twice', formula: '=[@Plan]*2', formulas: true }
    const { output } = await w.done('add-column', input)
    await w.undone('add-column', input, output)
    expect((await w.get('tables/Costs/columns')).value.map((one: any) => one.name)).toEqual(['No', 'Item', 'Plan', 'Real', 'Left', 'Due'])
    const again = await w.done('add-column', input)
    await w.writes('Costs', 'G3', 'mine')
    expect(await w.undone('add-column', input, again.output, 'ask')).toMatchObject({ kind: 'refused', message: expect.stringContaining('Somebody has written into the column "Twice"') })
  })
  test('keeps the row of the totals free', async () => {
    await w.book(TOTALS)
    await w.done('add-column', { file, name: 'New', cells: [{ number: '1' }, { number: '2' }, { number: '3' }, { number: '4' }] })
    expect((await w.raw('Costs', 'G1:G6')).flat()).toEqual(['New', 1, 2, 3, 4, ''])
  })
  test('refuses a name that is there, a place that is not, and a formula nobody asked for', async () => {
    await w.book(COSTS)
    await w.says('add-column', { name: 'item' }, 'has a column "item" already')
    await w.says('add-column', { name: ' ' }, 'needs a name')
    await w.says('add-column', { name: 'New', position: 8 }, 'There is no place 8')
    await w.says('add-column', { name: 'New', formula: '=1' }, 'Say "formulas": true')
    await w.says('add-column', { name: 'New', formula: '=1', formulas: true, cells: [{ number: '1' }] }, 'not both')
    await w.says('add-column', { name: 'New', formula: '=WEBSERVICE("https://x.test")', formulas: true }, 'fetches something')
    await w.says('add-column', { name: 'New', cells: Array.from({ length: 5 }, () => ({ number: '1' })) }, 'There are 5 values, and the table "Costs" has 4 rows')
    expect(w.changes()).toEqual([])
    const { notes } = await w.done('add-column', { file, name: 'Wrong', formula: '=1/0', formulas: true })
    expect(notes.join()).toContain('comes to an error in G2 (#DIV/0!), G3 (#DIV/0!)')
  })
  test('shows the column before it goes, and formulas that need it say so then', async () => {
    await w.book(COSTS)
    const shown = await w.shown('delete-column', { file, column: 'Left' })
    expect(shown).toMatchObject({ parts: [{ title: 'Left', text: '0  =[@Plan]-[@Real]\n30.5  =[@Plan]-[@Real]\n-50.25  =[@Plan]-[@Real]\n400  =[@Plan]-[@Real]' }], records: 4 })
    expect(await w.out('delete-column', { file, column: 'Plan' })).toEqual({ table: 'Costs', column: 'Plan' })
    expect((await w.raw('Costs', 'D2')).flat()).toEqual(['#REF!'])
    await w.book({ One: { rows: [['Item'], ['only']], tables: { One: 'A1:A2' } } })
    await w.says('delete-column', { column: 'Item' }, 'is the only column')
  })
})

describe('sort-table', () => {
  test('sorts rows with their formulas, leaves the totals, and puts them back', async () => {
    await w.book(TOTALS)
    const input = { file, by: [{ column: 'Plan', down: true }] }
    const { output } = await w.done('sort-table', input)
    expect(await ITEMS('B1:B6')).toEqual(['Item', 'Rent', 'rent of cars', 'Power', 'Travel', ''])
    expect((await w.raw('Costs', 'E2:E6')).flat()).toEqual([0, 400, 30.5, -50.25, ''])
    expect((await w.raw('Costs', 'A6:D6')).flat()).toEqual(['All', '', '', 1620.25])
    await w.undone('sort-table', input, output)
    expect(await ITEMS()).toEqual(['Rent', 'Power', 'Travel', 'rent of cars'])
    expect((await w.done('sort-table', { file, by: [{ column: 'No' }] })).notes.join()).toContain('in this order before')
  })
  test('by several columns', async () => {
    await w.book({ T: { rows: [['Kind', 'N'], ['b', 1], ['a', 1], ['b', 3], ['a', 2]], tables: { T: 'A1:B5' } } })
    await w.done('sort-table', { file, by: [{ column: 'Kind' }, { column: 'N', down: true }] })
    expect(await w.raw('T', 'A2:B5')).toEqual([['a', 2], ['a', 1], ['b', 3], ['b', 1]])
  })
  test('refuses more than can be put back', async () => {
    await w.book({ Long: { rows: [['Id'], ...Array.from({ length: 10_001 }, (_, at) => [at])], tables: { Long: 'A1:A10002' } } })
    await w.says('sort-table', { by: [{ column: 'Id', down: true }] }, 'has 10,001 cells, and at most 10,000 are sorted')
  })
})

describe('filter-table', () => {
  test('shows the rows that have one of the values, compared as what they are', async () => {
    await w.book(COSTS)
    const input = { file, column: 'Plan', values: ['1200', '90'] }
    const { output } = await w.done('filter-table', input)
    expect(output).toEqual({ table: 'Costs', sheet: 'Costs', column: 'Plan', shown: 2, rows: 4 })
    // Excel compares with what a person sees in the cells
    expect((await w.get('tables/Costs/columns/Plan/filter')).criteria).toMatchObject({ filterOn: 'Values' })
    expect(await w.out('filter-table', { file, column: 'Item', values: ['rent'] })).toMatchObject({ shown: 1 })
    expect((await w.undone('filter-table', input, output)).output).toEqual({ table: 'Costs', sheet: 'Costs', shown: 1, rows: 4 })
    expect(await w.out('clear-table-filter', { file })).toEqual({ table: 'Costs', sheet: 'Costs', shown: 4, rows: 4 })
  })
  test('by one or two conditions, also for days and parts of a text', async () => {
    await w.book(TOTALS)
    const shown = async (column: string, conditions: string[], either?: boolean) => {
      await w.done('clear-table-filter', { file })
      return (await w.out('filter-table', { file, column, conditions, ...(either !== undefined && { either }) })).shown
    }
    expect(await shown('Plan', ['>=310.5'])).toBe(3)
    expect(await shown('Plan', ['>=310.5', '<1000'])).toBe(2)
    expect(await shown('Plan', ['<100', '>1000'], true)).toBe(2)
    expect(await shown('Due', ['>2027-03-02'])).toBe(2)
    expect(await shown('Item', ['*rent*'])).toBe(2)
    expect(await shown('Item', ['<>Rent'])).toBe(3)
    expect(await shown('Plan', ['>5000'])).toBe(0)
  })
  test('says when another filter goes, and what cannot be filtered', async () => {
    await w.book(COSTS)
    await w.done('filter-table', { file, column: 'Plan', conditions: ['>100'] })
    expect((await w.done('filter-table', { file, column: 'Plan', conditions: ['>200'] })).notes.join()).toContain('another filter before')
    await w.says('filter-table', { column: 'Item', values: ['Water'] }, 'No row has "Water" in "Item". It has "Rent", "Power", "Travel", "rent of cars"')
    await w.says('filter-table', { column: 'Item' }, 'Say which rows to show')
    await w.says('filter-table', { column: 'Item', values: ['Rent'], conditions: ['>1'] }, 'Say which rows to show')
    await w.says('filter-table', { column: 'Item', conditions: ['>'] }, 'Condition 1 compares with nothing')
  })
  test('a protected sheet takes a filter only when that is allowed there', async () => {
    await w.book({ Costs: { ...COSTS.Costs, protected: true } })
    await w.says('filter-table', { column: 'Item', values: ['Rent'] }, 'The sheet "Costs" is protected')
    await w.book({ Costs: { ...COSTS.Costs, protected: true, allows: ['autoFilter'] } })
    expect(await w.out('filter-table', { file, column: 'Item', values: ['Rent'] })).toMatchObject({ shown: 1 })
  })
})

describe('make-table, change-table and delete-table-keep-cells', () => {
  test('makes a table of a list, with a name and a look, and takes it back', async () => {
    await w.book(LIST)
    const input = { file, range: 'April', name: 'Costs_2027', style: 'light 9', stripes: false }
    const { output } = await w.done('make-table', input)
    expect(output).toEqual({ table: 'Costs_2027', sheet: 'April', range: 'April!A1:C3', columns: ['Item', 'Plan', '2027'] })
    expect(await table('Costs_2027')).toMatchObject({ name: 'Costs_2027', style: 'TableStyleLight9', showBandedRows: false, showHeaders: true, showTotals: false })
    await w.undone('make-table', input, output)
    expect((await w.get('tables')).value).toEqual([])
    expect(await w.raw('April', 'A1:B3')).toEqual([['Item', 'Plan'], ['Rent', 1200], ['Power', 310.5]])
  })
  test('refuses a first row that names nothing, a name that is taken, and cells of another table', async () => {
    await w.book({ ...LIST, ...COSTS }, { names: { Rate: '=0.19' } })
    await w.says('make-table', { range: 'April!A1:D3' }, 'there is nothing in D1')
    await w.says('make-table', { range: 'April!A1:C3', name: 'My table' }, '"My table" is no name for a table')
    await w.says('make-table', { range: 'April!A1:C3', name: 'Q1' }, 'is no name for a table')
    await w.says('make-table', { range: 'April!A1:C3', name: 'costs' }, 'has a table or a name "costs" already')
    await w.says('make-table', { range: 'April!A1:C3', name: 'rate' }, 'has a table or a name "rate" already')
    await w.says('make-table', { range: 'April!A1:C3', style: 'medium 29' }, 'no look "medium 29"')
    await w.says('make-table', { range: 'April!A1:C3', style: 'pink' }, 'no look "pink"')
    await w.says('make-table', { range: 'Costs!E1:H3' }, 'partly in the table "Costs" already, which goes over Costs!A1:F5')
    await w.writes('April', 'B1', 'item')
    await w.says('make-table', { range: 'April!A1:C3' }, 'Two columns have the name "item"')
    expect(w.changes()).toEqual([])
  })
  test('changes the name, the look and the totals, and gives all of it back', async () => {
    await w.book(COSTS)
    const input = { file, name: 'Budget', sums: [{ column: 'Plan', as: 'sum' }, { column: 'Item', as: 'count' }], style: 'dark 3' }
    const { output } = await w.done('change-table', input)
    expect(output).toEqual({ table: 'Budget', sheet: 'Costs', range: 'Costs!A1:F6', before: { name: 'Costs', totals: false, style: 'medium 2', stripes: true } })
    expect((await w.raw('Costs', 'A6:F6'))[0]).toEqual(['Total', 4, 2000.5, '', '', ''])
    // the formula below names the table, and Excel has changed it
    expect((await w.raw('Costs', 'B9', 'formulas'))[0]).toEqual(['=SUM(Budget[Plan])'])
    await w.undone('change-table', input, output)
    expect(await table()).toMatchObject({ name: 'Costs', style: 'TableStyleMedium2', showTotals: false })
  })
  test('keeps what stood in the row of the totals', async () => {
    await w.book(TOTALS)
    const { output } = await w.done('change-table', { file, totals: false })
    expect((output as any).before).toEqual({ name: 'Costs', totals: true, style: 'medium 2', stripes: true, row: [{ column: 'No', kind: 'text', text: 'All' }, { column: 'Real', kind: 'formula', text: '=SUBTOTAL(109,[Real])' }] })
    expect((await table()).showTotals).toBe(false)
    await w.undone('change-table', { file, totals: false }, output)
    expect((await w.raw('Costs', 'A6:F6', 'formulas'))[0]).toEqual(['All', '', '', '=SUBTOTAL(109,[Real])', '', ''])
    await w.done('change-table', { file, sums: [{ column: 'Plan', as: 'largest' }] })
    expect((await w.raw('Costs', 'A6:F6'))[0]).toEqual(['All', '', 1200, 1620.25, '', ''])
  })
  test('says what is wrong with a change, and when somebody took the old name', async () => {
    await w.book({ ...COSTS, Two: { rows: [['Item'], ['x']], tables: { Two: 'A1:A2' } } })
    await w.says('change-table', { table: 'Costs' }, 'Say what is to change')
    await w.says('change-table', { table: 'Costs', name: 'two' }, 'has a table or a name "two" already')
    await w.says('change-table', { table: 'Costs', totals: false, sums: [{ column: 'Plan', as: 'sum' }] }, 'Take one of them out')
    await w.says('change-table', { table: 'Costs', sums: [{ column: 'Plan', as: 'sum' }, { column: 'C', as: 'count' }] }, 'is there twice in "sums"')
    const input = { file, table: 'Costs', name: 'Three' }
    const { output } = await w.done('change-table', input)
    await w.theirs('PATCH', 'tables/Two', { name: 'Costs' })
    expect(await w.undone('change-table', input, output, 'ask')).toMatchObject({ kind: 'refused', message: expect.stringContaining('another table the name "Costs"') })
  })
  test('names of columns with signs that Excel keeps for itself get their sum too', async () => {
    await w.book({ T: { rows: [["It's [EUR] #1", 'N'], [5, 1], [6, 2]], tables: { T: 'A1:B3' } } })
    await w.done('change-table', { file, sums: [{ column: "It's [EUR] #1", as: 'sum' }] })
    expect((await w.raw('T', 'A4:B4'))[0]).toEqual([11, ''])
  })
  test('gives a table back its cells, and makes it again', async () => {
    await w.book(TOTALS)
    const { output, notes } = await w.done('delete-table-keep-cells', { file })
    expect(output).toEqual({ name: 'Costs', sheet: 'Costs', range: 'Costs!A1:F5', style: 'medium 2' })
    expect(notes.join()).toContain('Row 6 with the totals stays below')
    expect((await w.get('tables')).value).toEqual([])
    expect((await w.raw('Costs', 'B8')).flat()).toEqual([2000.5])
    await w.undone('delete-table-keep-cells', { file }, output)
    expect(await table()).toMatchObject({ name: 'Costs', showTotals: false })
  })
})

describe('a colleague works in the table between two tries', () => {
  test('a row that they changed is not deleted, and a row that is gone is not deleted twice', async () => {
    await w.book(COSTS)
    const outcome = await w.lost('delete-row', { file, row: 3 }, () => w.writes('Costs', 'B4', 'mine'))
    expect(outcome).toMatchObject({ kind: 'not_known', message: expect.stringContaining('nobody can say whether the row is deleted already') })
    expect(await ITEMS()).toEqual(['Rent', 'Travel', 'mine', ''])
  })
  test('a row that is named by its value goes once, whatever else they do in the table', async () => {
    const input = { file, column: 'Item', value: 'Travel' }
    const above = () => w.theirs('DELETE', 'tables/Costs/rows/itemAt(index=0)')
    for (const when of [undefined, 'never arrives'] as const) {
      await w.book(COSTS)
      expect(await w.lost('delete-row', input, above, when)).toMatchObject({ kind: 'done' })
      expect({ when, items: await ITEMS() }).toEqual({ when, items: ['Power', 'rent of cars', '', ''] })
    }
    // it has another value now, or it is there again: nobody can say which of the two it was
    await w.book(COSTS)
    expect(await w.lost('delete-row', input, () => w.writes('Costs', 'B4', 'Travels'), 'never arrives')).toMatchObject({ kind: 'not_known' })
    expect(await ITEMS()).toEqual(['Rent', 'Power', 'Travels', 'rent of cars'])
    await w.book(COSTS)
    expect(await w.lost('delete-row', input, async () => { await w.theirs('POST', 'tables/Costs/rows', { index: null, values: [['013', 'Travel', 90, 140.25, '=[@Plan]-[@Real]', 46448]] }); await above() })).toMatchObject({ kind: 'not_known' })
    expect(await ITEMS()).toEqual(['Power', 'rent of cars', 'Travel', ''])
  })
  test('a row that is named by its value is changed where it is now', async () => {
    for (const when of [undefined, 'never arrives'] as const) {
      await w.book(COSTS)
      const outcome = await w.lost('change-row', { file, column: 'Item', value: 'Travel', cells: [{ column: 'Plan', number: '95' }] }, () => w.theirs('DELETE', 'tables/Costs/rows/itemAt(index=0)'), when)
      expect({ when, ...outcome }).toMatchObject({ when, kind: 'done', output: { row: 3, cells: [{ cell: 'C3', before: '90', now: '95' }] } })
      expect((await w.raw('Costs', 'B2:C4'))).toEqual([['Power', 310.5], ['Travel', 95], ['rent of cars', 400]])
    }
  })
  test('what they wrote into the new column stays', async () => {
    await w.book(COSTS)
    const outcome = await w.lost('add-column', { file, name: 'Since', cells: [{ number: '1' }, { number: '2' }] }, () => w.writes('Costs', 'G3', 'mine'))
    expect(outcome).toMatchObject({ kind: 'not_known', message: expect.stringContaining('Somebody has written into the new column in the meantime: G3') })
    expect((await w.raw('Costs', 'G1:G5')).flat()).toEqual(['Since', '', 'mine', '', ''])
  })
  test('a row that was found by a value is still the same one after that value was changed', async () => {
    await w.book(COSTS)
    const outcome = await w.lost('change-row', { file, column: 'Item', value: 'Power', cells: [{ column: 'Item', text: 'Heat' }] }, () => w.writes('Costs', 'C3', 1))
    expect(outcome).toMatchObject({ kind: 'done', output: { row: 3, cells: [{ cell: 'B3', before: 'Power', now: 'Heat' }] } })
    expect((await w.raw('Costs', 'B3:C3'))[0]).toEqual(['Heat', 1])
  })
})
