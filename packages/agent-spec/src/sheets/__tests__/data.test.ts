/** The numbers of a chart are those of the source, to the last digit (TLK-1). */
import { describe, expect, test } from 'bun:test'
import { fieldsOf, listsIn, SHEET_LIMITS, takeData, together, typedData } from '../index.ts'
import { amountsOf, textOfNumber } from '../numbers.ts'

const BERLIN = { timeZone: 'Europe/Berlin' }
const rows = (made: ReturnType<typeof takeData>): Array<Array<string | null>> => { if (!made.ok) throw new Error(made.message); return made.data.rows }
const why = (made: ReturnType<typeof takeData>): string => { if (made.ok) throw new Error('it was taken'); return made.message }

const TURNOVER = {
  turnover: [
    { day: '2026-01-03', product: 'Lamps', amount: '42000.10', shop: { city: 'Köln' } },
    { day: '2026-01-31', product: 'Lamps', amount: '100.20', shop: { city: 'Bonn' } },
    { day: '2026-02-01', product: 'Lamps', amount: '48300.00', shop: { city: 'Köln' } },
    { day: '2026-01-15', product: 'Bulbs', amount: '31050.00', shop: { city: 'Köln' } },
    { day: '2026-03-15', product: 'Bulbs', amount: '38400.00', shop: { city: 'Bonn' } },
  ],
}

describe('taking numbers out of a source', () => {
  test('sums by month, with a column for each product; a month without one has a gap and no zero', () => {
    const made = takeData(TURNOVER, { columns: [{ title: 'Month', field: 'day', by: 'month' }, { title: 'Turnover', field: 'amount', how: 'sum', unit: 'EUR' }], split: 'product' }, BERLIN)
    expect(made).toEqual({ ok: true, data: {
      columns: [{ title: 'Month', kind: 'month' }, { title: 'Lamps', kind: 'number', unit: 'EUR', how: 'sum' }, { title: 'Bulbs', kind: 'number', unit: 'EUR', how: 'sum' }],
      rows: [['2026-01', '42100.30', '31050.00'], ['2026-02', '48300.00', null], ['2026-03', null, '38400.00']],
    } })
  })

  test('rows of Excel and Google Sheets are entries with the names of their first row', () => {
    const order = { columns: [{ title: 'Month', field: 'Day', by: 'month' as const }, { title: 'Back', field: 'Pieces', how: 'sum' as const }], split: 'Lamp' }
    const taken = { ok: true, data: { columns: [{ title: 'Month', kind: 'month' }, { title: 'Reading lamp', kind: 'number', how: 'sum' }, { title: 'Desk lamp', kind: 'number', how: 'sum' }], rows: [['2026-01', '3', '1.5'], ['2026-02', '4', null]] } }
    const head = ['Day', 'Lamp', 'Pieces', 'Why']
    const lines = [['2026-01-03', 'Reading lamp', '3', 'broken'], ['2026-01-31', 'Desk lamp', '1.5'], ['2026-02-02', 'Reading lamp', '4', '']]
    // read-rows
    expect(takeData([head, ...lines].map((values, at) => ({ row: at + 4, values })), order, BERLIN)).toMatchObject(taken)
    // read-cells: empty cells are left out, and each says what it is
    const cells = [head, ...lines].map((values, at) => ({ sheet: 'Returns', row: at + 4, cells: values.flatMap((value, column) => (value === '' ? [] : [{ cell: `${'CDEF'[column]}${at + 4}`, [at > 0 && column === 0 ? 'date' : at > 0 && column === 2 ? 'number' : 'text']: value }])) }))
    expect(takeData(cells, order, BERLIN)).toMatchObject(taken)
    // find-row: each cell says its column, and there is no first row with names
    const found = lines.map((values, at) => ({ table: 'Returns', sheet: 'Returns', row: at + 5, cells: values.map((value, column) => ({ column: head[column], cell: `${'CDEF'[column]}${at + 5}`, text: value })) }))
    expect(takeData(found, order, BERLIN)).toMatchObject(taken)
    expect(fieldsOf(listsIn(cells)[0]!.entries)).toEqual(['row', ...head])
    // years beside words are names, too
    expect(rows(takeData([{ row: 1, values: ['Lamp', '2025', '2026'] }, { row: 2, values: ['Desk lamp', '12', '9'] }], { columns: [{ title: 'Lamp', field: 'Lamp' }, { title: 'Now', field: '2026' }] }, BERLIN))).toEqual([['Desk lamp', '9']])
  })

  test('rows without a first row with names say how their columns are called', () => {
    const order = (field: string) => ({ columns: [{ title: 'Sum', field, how: 'sum' as const }] })
    // from the middle of a table
    const middle = [{ row: 200, values: ['Desk lamp', '4', '2026-01-03'] }, { row: 201, values: ['Desk lamp', '5', '2026-01-04'] }]
    expect(why(takeData(middle, order('Pieces'), BERLIN))).toBe('No entry has a field "Pieces". The fields are: "row", "Column 1", "Column 2", "Column 3".')
    expect(rows(takeData(middle, order('Column 2'), BERLIN))).toEqual([['9']])
    const letters = [{ sheet: 'Returns', row: 7, cells: [{ cell: 'AB7', number: '4' }] }, { sheet: 'Returns', row: 8, cells: [{ cell: 'AB8', number: '5' }] }]
    expect(rows(takeData(letters, order('AB'), BERLIN))).toEqual([['9']])
    // two columns with one name, and a gap in the names: nobody guesses
    expect(why(takeData([{ row: 1, values: ['Price', 'Price'] }, { row: 2, values: ['1', '2'] }], order('Price'), BERLIN))).toContain('"Column 1", "Column 2"')
    expect(rows(takeData([{ row: 1, values: ['Lamp', '', 'Price'] }, { row: 2, values: ['Desk lamp', '7', '2'] }], order('Column 2'), BERLIN))).toEqual([['7']])
    // a single row has nothing below its names
    expect(why(takeData([{ row: 1, values: ['Lamp', 'Price'] }], order('Price'), BERLIN))).toContain('"Column 1", "Column 2"')
    // an entry of another source that is only alike stays as it is
    expect(fieldsOf(listsIn([{ row: 1, values: ['Lamp'], shop: 'Bonn' }])[0]!.entries)).toEqual(['row', 'shop'])
  })

  test('100 numbers of a source, taken as they are and as sums, are the same to the last digit', () => {
    const entries = Array.from({ length: 100 }, (_, at) => ({ id: `R-${at}`, part: at % 7, amount: `${at % 3 === 0 ? '-' : ''}${at * 7919}.${String((at * 37) % 100).padStart(2, '0')}` }))
    const same = rows(takeData(entries, { columns: [{ title: 'Id', field: 'id' }, { title: 'Amount', field: 'amount' }] }, BERLIN))
    expect(same.map(([id, amount]) => ({ id, amount }))).toEqual(entries.map(({ id, amount }) => ({ id, amount: amount.replace(/^-0\.00$/, '-0.00') })))
    const cents = (text: string): bigint => BigInt(text.replace('.', ''))
    for (const [part, sum] of rows(takeData(entries, { columns: [{ title: 'Part', field: 'part' }, { title: 'Sum', field: 'amount', how: 'sum' }] }, BERLIN))) {
      expect(cents(sum!)).toBe(entries.filter((one) => String(one.part) === part).reduce((all, one) => all + cents(one.amount), 0n))
    }
  })

  test('0.1 and 0.2 are 0.3, and an average has no made-up digits', () => {
    const answer = [{ a: 0.1 }, { a: 0.2 }]
    expect(rows(takeData(answer, { columns: [{ title: 'Sum', field: 'a', how: 'sum' }, { title: 'Mean', field: 'a', how: 'average' }, { title: 'n', how: 'count' }, { title: 'Least', field: 'a', how: 'least' }, { title: 'Most', field: 'a', how: 'most' }] }, BERLIN))).toEqual([['0.3', '0.15', '2', '0.1', '0.2']])
    expect(rows(takeData([{ a: '10.00' }, { a: '0.00' }, { a: '0.00' }], { columns: [{ title: 'Mean', field: 'a', how: 'average' }] }, BERLIN))).toEqual([['3.3333']])
  })

  test('a moment belongs to the month of the clock in the area, also on New Year', () => {
    const answer = [{ at: '2025-12-31T23:30:00Z', n: 1 }, { at: '2026-01-31T22:59:59Z', n: 2 }, { at: '2026-01-31T23:00:00Z', n: 4 }]
    expect(rows(takeData(answer, { columns: [{ title: 'Month', field: 'at', by: 'month' }, { title: 'n', field: 'n', how: 'sum' }] }, BERLIN))).toEqual([['2026-01', '3'], ['2026-02', '4']])
    expect(rows(takeData(answer, { columns: [{ title: 'Month', field: 'at', by: 'month' }, { title: 'n', field: 'n', how: 'sum' }] }, { timeZone: 'UTC' }))).toEqual([['2025-12', '1'], ['2026-01', '6']])
  })

  test('quarters, weeks and years, also where a week belongs to the year before', () => {
    const days = ['2026-01-01', '2026-01-04', '2026-01-05', '2027-01-03', '2024-12-30'].map((day) => ({ day }))
    const by = (period: 'week' | 'quarter' | 'year') => rows(takeData(days, { columns: [{ title: 'P', field: 'day', by: period }, { title: 'n', how: 'count' }] }, BERLIN))
    expect(by('week')).toEqual([['2025-W01', '1'], ['2026-W01', '2'], ['2026-W02', '1'], ['2026-W53', '1']])
    expect(by('quarter')).toEqual([['2024-Q4', '1'], ['2026-Q1', '3'], ['2027-Q1', '1']])
    expect(by('year')).toEqual([['2024', '1'], ['2026', '3'], ['2027', '1']])
  })

  test('amounts with a currency keep it, and two currencies are never added', () => {
    const money = (currency: string) => [{ total: { value: '12.50', currency: 'EUR' } }, { total: { value: '7.50', currency } }]
    expect(takeData(money('EUR'), { columns: [{ title: 'Total', field: 'total', how: 'sum' }] }, BERLIN)).toMatchObject({ ok: true, data: { columns: [{ unit: 'EUR' }], rows: [['20.00']] } })
    expect(why(takeData(money('USD'), { columns: [{ title: 'Total', field: 'total', how: 'sum' }] }, BERLIN))).toContain('EUR and USD')
  })

  test('the answer to a question about tables, a printed list and a file with commas are sources too', () => {
    const table = { columns: [{ title: 'month', kind: 'month' }, { title: 'open_amount', kind: 'number', unit: 'EUR' }], rows: [['2026-01', '5.00'], ['2026-02', null]] }
    expect(takeData(table, { columns: [{ title: 'Month', field: 'month' }, { title: 'Open', field: 'open_amount' }] }, BERLIN)).toEqual({ ok: true, data: { columns: [{ title: 'Month', kind: 'month' }, { title: 'Open', kind: 'number', unit: 'EUR' }], rows: [['2026-01', '5.00'], ['2026-02', null]] } })
    expect(rows(takeData({ output: 'month;sum\n2026-01;1.200,50\n2026-02;80,00\n', exit: 0 }, { columns: [{ title: 'M', field: 'month' }, { title: 'S', field: 'sum' }] }, BERLIN))).toEqual([['2026-01', '1200.50'], ['2026-02', '80.00']])
    expect(rows(takeData({ output: '[{"m":"a","s":3}]' }, { columns: [{ title: 'M', field: 'm' }, { title: 'S', field: 's' }] }, BERLIN))).toEqual([['a', '3']])
  })

  test('sorting, the first ones, and only some of them', () => {
    const answer = Array.from({ length: 30 }, (_, at) => ({ name: `Item ${at}`, n: at, kind: at % 2 === 0 ? 'even' : 'odd' }))
    const made = takeData(answer, { columns: [{ title: 'Name', field: 'name' }, { title: 'N', field: 'n' }], only: [{ field: 'kind', is: ['odd'] }], sort: { column: 'N', down: true }, first: 2 }, BERLIN)
    expect(made).toMatchObject({ ok: true, data: { rows: [['Item 29', '29'], ['Item 27', '27']], leftOut: 13 } })
  })

  test('what cannot be taken is said with the names that are there', () => {
    expect(why(takeData(TURNOVER, { columns: [{ title: 'A', field: 'amonut' }] }, BERLIN))).toContain('"amount"')
    expect(why(takeData({ a: [{ x: 1 }], b: [{ y: 1 }] }, { columns: [{ title: 'A', field: 'x' }] }, BERLIN))).toContain('"a", "b"')
    expect(why(takeData({ a: 1 }, { columns: [{ title: 'A', field: 'x' }] }, BERLIN))).toContain('no list')
    expect(why(takeData(TURNOVER, { columns: [{ title: 'A', field: 'product', how: 'sum' }] }, BERLIN))).toContain('no numbers')
    expect(why(takeData(TURNOVER, { columns: [{ title: 'A', field: 'product' }, { title: 'A', field: 'amount' }] }, BERLIN))).toContain('Two columns')
    expect(why(takeData(TURNOVER, { columns: [{ title: 'A', field: 'product', by: 'month' }] }, BERLIN))).toContain('has no month')
    expect(why(takeData(TURNOVER, { columns: [{ title: 'A', field: 'product' }], only: [{ field: 'product', is: ['Chairs'] }] }, BERLIN))).toContain('"Lamps", "Bulbs"')
    expect(why(takeData(TURNOVER, { columns: [{ title: 'A', field: 'shop' }] }, BERLIN))).toContain('"shop.city"')
    expect(why(takeData(TURNOVER, { columns: [{ title: 'A', field: 'product' }], split: 'shop.city' }, BERLIN))).toContain('"how"')
  })

  test('exactly the most lines are taken, and one more is not', () => {
    const many = (length: number) => takeData(Array.from({ length }, (_, at) => ({ at })), { columns: [{ title: 'At', field: 'at' }] }, BERLIN)
    expect(rows(many(SHEET_LIMITS.rows))).toHaveLength(SHEET_LIMITS.rows)
    expect(why(many(SHEET_LIMITS.rows + 1))).toContain('10001 lines')
  })

  test('the fields of a source with groups in it', () => {
    expect(fieldsOf(listsIn(TURNOVER)[0]!.entries)).toEqual(['day', 'product', 'amount', 'shop.city'])
  })
})

describe('numbers as people write them', () => {
  test.each([
    [['1.200,50', '80', '-3,00'], ['1200.50', '80', '-3.00'], null],
    [['1,200.50 EUR', '80.00 EUR'], ['1200.50', '80.00'], 'EUR'],
    [['€1,200', '€2.50'], ['1200', '2.50'], 'EUR'],
    [['1.234', '1.234,00'], ['1234', '1234.00'], null],
    [['1.234', '1.235'], ['1.234', '1.235'], null],
    [["1'234.50", '7.00'], ['1234.50', '7.00'], null],
    [['1 234 567', '−12'], ['1234567', '-12'], null],
    [['12 %', '3,5 %'], ['12', '3.5'], '%'],
    [['1.234.567', '5'], ['1234567', '5'], null],
  ] as const)('%p', (written, cells, unit) => expect(amountsOf(written)).toEqual({ kind: 'amounts', cells: [...cells], unit }))

  test('what nobody can know is not guessed', () => {
    expect(amountsOf(['1,234', '5'])).toMatchObject({ kind: 'unclear' })
    for (const other of [['1.2.3'], ['12 EUR', '12 USD'], ['R-12'], ['1,2', '1.2'], ['12.5.2026'], ['12-13']]) expect(amountsOf(other)).toEqual({ kind: 'other' })
  })

  test('a number of JSON keeps its value', () => {
    expect([1e21, 1.5e-7, -0, 0.1, 123456789012].map(textOfNumber)).toEqual(['1000000000000000000000', '0.00000015', '0', '0.1', '123456789012'])
    expect([Number.NaN, Infinity, 1e300].map(textOfNumber)).toEqual([null, null, null])
  })
})

describe('typed lines, and two tables together', () => {
  test('April comes to the other months, and a month that is there gets its new number', () => {
    const [before, after] = [typedData({ columns: [{ title: 'Month' }, { title: 'Lamps', unit: 'EUR' }], rows: [['2026-01', 5], ['2026-03', '7.50']] }), typedData({ columns: [{ title: 'Month' }, { title: 'Lamps', unit: 'EUR' }], rows: [['2026-04', '9'], ['2026-03', '8'], ['2026-02', '1']] })]
    if (!before.ok || !after.ok) throw new Error()
    expect(rows(together(before.data, after.data))).toEqual([['2026-01', '5'], ['2026-02', '1'], ['2026-03', '8'], ['2026-04', '9']])
  })
  test('another column stands beside, in the lines with the same names', () => {
    const [before, after] = [typedData({ columns: [{ title: 'Shop' }, { title: 'Turnover' }], rows: [['Köln', 5], ['Bonn', 6]] }), typedData({ columns: [{ title: 'Shop' }, { title: 'Cost' }], rows: [['Bonn', 2], ['Ulm', 3]] })]
    if (!before.ok || !after.ok) throw new Error()
    expect(rows(together(before.data, after.data))).toEqual([['Köln', '5', null], ['Bonn', '6', '2'], ['Ulm', null, '3']])
  })
  test('another unit or other names do not fit', () => {
    const made = (title: string, unit: string) => { const one = typedData({ columns: [{ title }, { title: 'T', unit }], rows: [['a', 1]] }); if (!one.ok) throw new Error(); return one.data }
    expect(why(together(made('Shop', 'EUR'), made('Shop', 'USD')))).toContain('another unit')
    expect(why(together(made('Shop', 'EUR'), made('City', 'EUR')))).toContain('do not fit together')
    expect(why(typedData({ columns: [{ title: 'a' }], rows: [['1', '2']] }))).toContain('Line 1 has 2 cells')
  })
})
