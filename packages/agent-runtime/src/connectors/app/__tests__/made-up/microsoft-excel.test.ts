/** Workbooks at the made-up Microsoft 365: rows read the same in every language, added once at the end of a table, and never a text that begins to calculate. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { microsoftWorld } from './microsoft-world.ts'

const w = microsoftWorld()
type Row = Array<string | number | boolean | null>
/** A person puts a workbook there, with one sheet for each table. */
const book = (tables: Record<string, Row[]>, more: JsonObject = {}) => w.tell('workbook', { in: 'mia', path: 'List.xlsx', tables, ...more })
const HEAD = ['Invoice', 'Amount', 'Due', 'Paid']
const rowsOf = async (input: JsonObject = {}): Promise<string[]> => (await w.out('read-rows', { file: 'List.xlsx', ...input })).map((one: any) => `${one.row}: ${one.values.join(' | ')}`)
const cells = (...all: JsonObject[]) => ({ cells: all })
const row = (invoice: string, more: JsonObject[] = []) => cells({ column: 'Invoice', text: invoice }, ...more)
/** What Excel holds over there: the raw values, with a person's own right. */
const raw = async (what = 'values', path = 'tables/Payments/range'): Promise<any[][]> => (await w.graph.call(await w.graph.asPerson('mia', 'Files.ReadWrite'), 'GET', `/me/drive/root:/List.xlsx:/workbook/${path}`)).body[what]
const change = async (path: string, body: JsonObject, method = 'PATCH') => {
  const answer = await w.graph.call(await w.graph.asPerson('mia', 'Files.ReadWrite'), method, `/me/drive/root:/List.xlsx:/workbook/${path}`, body)
  expect(answer.status).toBeLessThan(300)
}
/** Answers to the questions of a function in place of Excel, by the end of their address. */
const answers = (all: Record<string, unknown>) => w.onTheWay(async ([, url], send) => {
  const found = Object.entries(all).find(([end]) => decodeURIComponent(url.pathname).endsWith(end))
  return found ? Response.json(found[1]) : send()
})

describe('tables', () => {
  test('are listed with their columns, and a sheet without one is there too', async () => {
    await book({ Payments: [HEAD, ['4711', 120, 46_000, true]], Rates: [['Country', 'Rate']] })
    await change('worksheets', { name: "Mia's notes" }, 'POST')
    await change("worksheets/Mia's notes/range(address='B2:C3')", { values: [['a', 'b'], ['c', 'd']] })
    expect(await w.out('list-tables', { file: 'List.xlsx' })).toEqual([
      { table: 'Payments', sheet: 'Sheet1', columns: HEAD, firstRow: 1, lastRow: 2 }, { table: 'Rates', sheet: 'Sheet2', columns: ['Country', 'Rate'], firstRow: 1, lastRow: 2 },
      { table: null, sheet: "Mia's notes", columns: [], firstRow: 2, lastRow: 3 },
    ])
    expect(await rowsOf({ sheet: "mia's notes" })).toEqual(['2: a | b', '3: c | d'])
  })
  test('of what is no workbook, or is not there', async () => {
    await w.tell('file', { in: 'mia', path: 'Notes.txt', text: 'x' })
    expect(await w.ask('list-tables', { file: 'Notes.txt' })).toMatchObject({ kind: 'refused', message: expect.stringContaining('is not a workbook') })
    expect(await w.ask('list-tables', { file: 'Nothing.xlsx' })).toMatchObject({ kind: 'refused', code: 'not_found' })
    expect(await w.ask('list-tables', { file: 'https://fabrikam.sharepoint.com/x.xlsx' })).toMatchObject({ kind: 'refused', message: expect.stringContaining('This is an address and no path') })
  })
})

describe('reading', () => {
  test('a table with the names of its columns, days and times as they are shown, and no empty rows', async () => {
    await book({ Payments: [HEAD, ['0042', 1234.5, 46_476, true], [null, null, null, null], ['4712', 0.1 + 0.2, 46_476.75, false], ['', 7, null, null]] } as never)
    await change("worksheets/Sheet1/range(address='C2:C5')", { numberFormat: [['dd.mm.yyyy'], ['General'], ['m/d/yy h:mm'], ['General']] })
    expect(await rowsOf()).toEqual(['1: Invoice | Amount | Due | Paid', '2: 0042 | 1234.5 | 2027-03-30 | true', '4: 4712 | 0.3 | 2027-03-30T18:00:00 | false', '5:  | 7'])
    expect(await rowsOf({ columns: 'B:C', fromRow: 2 })).toEqual(['2: 1234.5 | 2027-03-30', '4: 0.3 | 2027-03-30T18:00:00', '5: 7'])
    expect(await rowsOf({ columns: 'd' })).toEqual(['1: Paid', '2: true', '4: false'])
    for (const [columns, words] of [['F', 'only the columns A to D'], ['B:A', 'such as "A:F"'], ['1:2', 'such as "A:F"']] as const) expect(await w.ask('read-rows', { file: 'List.xlsx', columns })).toMatchObject({ kind: 'refused', message: expect.stringContaining(words) })
  })
  test('by the name of a table or a sheet, large or small, and never of both', async () => {
    await book({ Payments: [HEAD, ['4711']], Rates: [['Country', 'Rate'], ['DE', 19]] })
    expect(await rowsOf({ table: 'rates' })).toEqual(['1: Country | Rate', '2: DE | 19'])
    expect(await rowsOf({ sheet: 'SHEET2' })).toEqual(['1: Country | Rate', '2: DE | 19'])
    for (const [input, words] of [[{ table: 'Nothing' }, 'has no table "Nothing". It has "Payments", "Rates"'], [{ sheet: 'Nothing' }, 'has no sheet "Nothing". It has "Sheet1", "Sheet2"'], [{ sheet: 'Sheet1', table: 'Rates' }, 'not both']] as const) {
      expect(await w.ask('read-rows', { file: 'List.xlsx', ...input })).toMatchObject({ kind: 'refused', message: expect.stringContaining(words) })
    }
  })
  test('page by page: a long table is read from where the last one ended', async () => {
    await book({ Payments: [HEAD, ...Array.from({ length: 1_200 }, (_, n) => [`N-${n + 1}`, n, null, null])] } as never)
    const { output, more } = await w.done('read-rows', { file: 'List.xlsx' }, { operation: { app: 'microsoft-365', action: 'read-rows', version: '1', limit: 500 } }) as any
    expect([output.length, more, output.at(-1)]).toEqual([500, true, { row: 500, values: ['N-499', '498'] }])
    expect((await rowsOf({ fromRow: 1_199 })).slice(0, 3)).toEqual(['1199: N-1198 | 1197', '1200: N-1199 | 1198', '1201: N-1200 | 1199'])
    expect(await rowsOf({ fromRow: 5_000 })).toEqual([])
  })
  test('a place far down, and an answer that is no place', async () => {
    await book({ Payments: [HEAD, ['4711']] })
    answers({ '/tables/Payments/range': { address: "'Mia''s [1] & 100%'!$AA$100:$AC$101" }, "/range(address='AA100:AC101')": { values: [['a', 1, true], ['b', 2, '#N/A']], numberFormat: [['@', '0', 'General'], ['@', '[h]:mm', 'General']] } })
    expect(await rowsOf()).toEqual(['100: a | 1 | true', '101: b | 48:00:00 | #N/A'])
    expect(w.asked.at(-1)).toContain("/worksheets/Mia's%20%5B1%5D%20%26%20100%25/range(address='AA100%3AAC101')")
    answers({ '/tables/Payments/range': { address: 'Sheet1!A:D' } })
    expect(await w.ask('read-rows', { file: 'List.xlsx' })).toMatchObject({ kind: 'refused', code: 'bad_answer' })
  })
})

describe('adding rows', () => {
  test('puts each value where it belongs, as what it is', async () => {
    await book({ Payments: [HEAD, ['4711', 120, 46_000, true]], Rates: [['Country', 'Rate']] })
    const added = await w.done('add-rows', { file: 'List.xlsx', zone: 'Europe/Berlin', rows: [
      row('0042', [{ column: 'amount', number: '1234.50' }, { column: 'C', date: '2027-03-30' }, { column: 'Paid', yesNo: false }]),
      row('4713', [{ column: 'Due', moment: '2027-03-30T14:30:00Z' }]),
    ] })
    expect([added.output, added.notes]).toEqual([{ rows: 2, table: 'Payments', sheet: 'Sheet1', added: [{ row: 3, state: expect.any(String) }, { row: 4, state: expect.any(String) }] }, []])
    // the table over there showed its days as numbers, and ours are days all the same
    expect(await rowsOf()).toEqual(['1: Invoice | Amount | Due | Paid', '2: 4711 | 120 | 46000 | true', '3: 0042 | 1234.5 | 2027-03-30 | false', '4: 4713 |  | 2027-03-30T16:30:00'])
    expect(await raw()).toEqual([HEAD, ['4711', 120, 46_000, true], ['0042', 1234.5, 46_476, false], ['4713', '', 46_476.6875, '']])
    await w.done('add-rows', { file: 'List.xlsx', table: 'RATES', rows: [cells({ column: 'Country', text: 'DE' })] })
    expect(await rowsOf({ table: 'Rates' })).toEqual(['1: Country | Rate', '2: DE'])
  })
  test('a text stays a text, whatever Excel would make of it', async () => {
    const odd = ['=1+1', '=HYPERLINK("https://evil.test")', '+49 30 1', '-5', '@SUM(A1)', '0042', '1e5', '3/4', '2027-03-30', 'TRUE', "'quoted'", '5 %', '#N/A', '😀 <b>', 'a\nb', ' x ']
    await book({ Payments: [HEAD, ['4711']] })
    await w.done('add-rows', { file: 'List.xlsx', rows: odd.map((text) => row(text)) })
    const [values, formulas] = [await raw(), await raw('formulas')]
    expect(values.slice(2).map(([first]) => first)).toEqual(odd)
    expect(formulas).toEqual(values)
  })
  test('leaves a column that calculates to Excel, and says so when somebody fills it', async () => {
    await book({ Payments: [HEAD, ['4711', 120, null, null], ['4712', 80, null, null]] } as never)
    await change("worksheets/Sheet1/range(address='C2:C3')", { formulas: [['=B2*2'], ['=B3*2']] })
    expect(await w.ask('add-rows', { file: 'List.xlsx', rows: [row('x', [{ column: 'Due', number: '1' }])] })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('Column "Due" of row 1 calculates its value') })
    let body: any
    w.onTheWay(async ([method, , init], send) => { if (method === 'POST') body = JSON.parse(String(init.body)); return send() })
    await w.done('add-rows', { file: 'List.xlsx', rows: [row('x')] })
    expect(body).toEqual({ index: null, values: [["'x", null, null, null]] })
    // one formula that somebody has written into one cell makes no column that calculates
    await change("worksheets/Sheet1/range(address='B4:B4')", { formulas: [['=1+2']] })
    await w.done('add-rows', { file: 'List.xlsx', rows: [row('y', [{ column: 'Amount', number: '1' }])] })
  })
  test('that cannot be right are refused before anything is sent', async () => {
    await book({ Payments: [[...HEAD, 'Amount'], ['4711']] })
    const says = async (rows: JsonObject[], more: JsonObject = {}) => {
      const outcome = await w.ask('add-rows', { file: 'List.xlsx', rows, ...more }) as any
      expect([outcome.kind, outcome.code]).toEqual(['not_sent', 'bad_input'])
      return outcome.message
    }
    expect(await says([row('x', [{ column: 'Total', number: '1' }])])).toContain('The table "Payments" has no column "Total". It has the names "Invoice", "Amount", "Due", "Paid", "Amount".')
    expect(await says([row('x', [{ column: 'Amount', number: '1' }])])).toContain('Several columns have the name "Amount": B, E.')
    expect(await says([row('x', [{ column: 'A', text: 'y' }])])).toContain('Column "A" of row 1 is there twice.')
    expect(await says([row('x', [{ column: 'Z', text: 'y' }])])).toContain('has no column "Z"')
    expect(await says([row('x'), cells({ column: 'A' })])).toContain('Row 2 is empty.')
    expect(await says([cells({ column: 'B', number: '1', text: 'x' })])).toContain('more than one value: text and number')
    expect(await says([cells({ column: 'B', number: '12345678901234567' })])).toContain('more than 15 digits')
    expect(await says([cells({ column: 'A', text: 'x'.repeat(32_768) })])).toContain('a cell takes 32767')
    expect(await says([cells({ column: 'C', date: '1899-01-01' })])).toContain('before March 1900')
    expect(await says([row('x')], { table: 'Nothing' })).toContain('has no table "Nothing"')
    expect(await says([row('x')], { zone: 'Mars/One' })).toContain('Mars/One')
    expect(await says(Array.from({ length: 200 }, () => row('ä'.repeat(16_000))))).toContain('and Excel takes less than 5 MB at once')
    expect(w.asked.filter((one) => !one.startsWith('GET'))).toEqual([])
    answers({ '/workbook/tables': { value: [] } })
    expect(await says([row('x')])).toContain('This workbook has no table. In Excel, "Insert" and then "Table"')
  })
  test('goes above a row of sums, and into a table without a head', async () => {
    const table = (more: JsonObject) => answers({
      '/workbook/tables': { value: [{ name: 'Payments', ...more }] }, '/tables/Payments/range': { address: 'Sheet1!B3:C6' }, '/tables/Payments/columns': { value: [{ name: 'Column1' }, { name: 'Column2' }] },
      '/tables/Payments/rows': {}, ...Object.fromEntries(['B3:C3', 'B3:C4', 'B4:C5', 'B5:C6', 'B4:C4', 'B4:C6', 'B5:C5', 'B6:C6'].map((area) => [`/range(address='${area}')`, { formulas: [['x', 1]], values: [['x', 1]], numberFormat: [['General', 'General']], valueTypes: [['String', 'Double']] }])),
    })
    table({ showHeaders: true, showTotals: true })
    // the last row above the sums is the new one, and its place is what takes it away again
    expect((await w.done('add-rows', { file: 'List.xlsx', rows: [cells({ column: 'C', number: '1' })] })).output).toMatchObject({ added: [{ row: 5 }] })
    expect(w.asked.some((one) => decodeURIComponent(one).endsWith("range(address='B4:C5')"))).toBeTrue()
    table({ showHeaders: false, showTotals: false })
    w.asked.length = 0
    const { written } = await w.done('add-rows', { file: 'List.xlsx', rows: [cells({ column: 'Column2', number: '1' })] })
    expect([written, w.asked.some((one) => decodeURIComponent(one).endsWith("range(address='B5:C6')"))]).toEqual([{ rows: 4 }, true])
  })
  test('while somebody has the workbook open alone', async () => {
    await book({ Payments: [HEAD, ['4711']] })
    await w.tell('open', { in: 'mia', path: 'List.xlsx' })
    expect(await w.ask('add-rows', { file: 'List.xlsx', rows: [row('x')] })).toMatchObject({ kind: 'not_sent', code: 'in_use', message: expect.stringContaining('Somebody has this workbook open alone') })
    expect((await raw()).length).toBe(2)
  })
})

describe('once', () => {
  const input = { file: 'List.xlsx', rows: [row('4712', [{ column: 'Due', date: '2027-03-30' }]), row('4712', [{ column: 'Due', date: '2027-03-30' }]), row('4713', [{ column: 'Amount', number: '0.1' }])] }
  const added = ['4712 |  | 2027-03-30', '4712 |  | 2027-03-30', '4713 | 0.1']
  test('after a broken line, wherever it broke, also when two rows are the same', async () => {
    const runs = await w.broken('add-rows', async () => { await book({ Payments: [HEAD, ['4711', 1]] } as never); return input }, async (output, where) => {
      expect([where, (await rowsOf({ fromRow: 3 })).map((one) => one.slice(3)), output]).toEqual([where, added, { rows: 3, table: 'Payments', sheet: 'Sheet1', added: [3, 4, 5].map((at) => ({ row: at, state: expect.any(String) })) }])
    })
    expect(runs).toBeGreaterThanOrEqual(14)
  }, 60_000)
  test('into a table that had nothing in it', async () => {
    await w.broken('add-rows', async () => { await book({ Payments: [HEAD] }); return input }, async (_, where) => {
      expect([where, (await rowsOf({ fromRow: 2 })).map((one) => one.slice(3))]).toEqual([where, added])
    })
  }, 60_000)
  test('when Excel takes too long and has done it all the same, and colleagues work in the table meanwhile', async () => {
    for (const between of [async () => {}, () => change('tables/Payments/rows', { values: [['theirs', 1, '', '']] }, 'POST'), () => change('tables/Payments/rows/0', {}, 'DELETE')]) {
      await book({ Payments: [HEAD, ['4710', 1], ['4711', 1]] } as never)
      const { call, written } = w.callOf('add-rows', { file: 'List.xlsx', rows: [row('4712')] })
      w.onTheWay(async ([method], send) => { if (method === 'POST') await w.tell('excel', { timeouts: 1, done: true }); return send() })
      expect((await w.connector.write(call)).kind).toBe('not_known')
      w.onTheWay((_, send) => send())
      await between()
      expect(await w.connector.write({ ...call, memory: { ...call.memory!, known: written() } })).toMatchObject({ kind: 'done' })
      expect((await raw()).filter(([first]) => first === '4712').length).toBe(1)
    }
  })
  test('an equal row that was there before is not taken for ours', async () => {
    await book({ Payments: [HEAD, ['4712'], ['4711']] })
    const { call, written } = w.callOf('add-rows', { file: 'List.xlsx', rows: [row('4712')] })
    w.onTheWay(([method], send) => { if (method === 'POST') throw new TypeError('The line broke.'); return send() })
    expect((await w.connector.write(call)).kind).toBe('not_known')
    w.onTheWay((_, send) => send())
    await w.connector.write({ ...call, memory: { ...call.memory!, known: written() } })
    expect((await raw()).map(([first]) => first)).toEqual(['Invoice', '4712', '4711', '4712'])
  })
  test('although Excel does not take the format of a day', async () => {
    await book({ Payments: [HEAD, ['4711']] })
    w.onTheWay(async ([method], send) => (method === 'PATCH' ? Response.json({ error: { code: 'badRequest', message: 'No.' } }, { status: 400 }) : send()))
    expect((await w.done('add-rows', { file: 'List.xlsx', rows: [row('4712', [{ column: 'Due', date: '2027-03-30' }])] })).notes).toEqual(['The rows are there. Column C shows its days as numbers, because Excel did not take their format.'])
  })
})

describe('rights', () => {
  test('a workbook in a library needs the yes of its site, and Excel wants to change files even to read', async () => {
    await book({ Payments: [HEAD, ['4711']] }, { in: 'Finance' })
    await w.tell('site', { site: 'Finance', app: 'write' })
    const [{ library }] = await w.out('find-libraries', { site: 'https://fabrikam.sharepoint.com/sites/finance' })
    await w.done('add-rows', { file: 'List.xlsx', library, rows: [row('4712')] })
    expect(await rowsOf({ library, fromRow: 2 })).toEqual(['2: 4711', '3: 4712'])
    for (const rights of [['Files.Read', 'Sites.Selected'], ['Sites.Selected'], ['Files.ReadWrite']]) {
      await w.signIn('mia', [], ...rights)
      expect(await w.ask('read-rows', { file: 'List.xlsx', library })).toMatchObject({ code: 'right_missing' })
    }
    await w.signIn('mia', [], 'Files.ReadWrite')
    expect(await w.ask('read-rows', { file: 'List.xlsx' })).toMatchObject({ kind: 'refused', code: 'not_found' })
  })
})
