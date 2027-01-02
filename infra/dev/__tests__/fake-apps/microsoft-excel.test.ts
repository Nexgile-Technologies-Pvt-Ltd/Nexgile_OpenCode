/** Excel in depth of the made-up Microsoft 365 (ACT-1, #2135): cells, sheets, tables, charts, names, comments and functions. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { copied, rewritten } from '../../fake-apps/microsoft/workbook-moves.ts'
import { textOf, typedIn } from '../../fake-apps/microsoft/workbook-math.ts'
import { readWorkbook, writeWorkbook } from '../../fake-apps/microsoft/xlsx.ts'
import { graphOf } from './graph-help.ts'

let apps: FakeApps
beforeAll(async () => void (apps = await startFakeApps({ port: 0 })))
afterAll(() => apps.stop())
const { asPerson, call } = graphOf(() => apps)
/** As a workbook counts its days: one without a year is of this year. */
const today = (): number => Date.now() / 86_400_000 + 25_569
let mia = ''
let id = ''
const BUDGET = {
  April: {
    rows: [['Item', 'Plan', 'Real', 'Left'], ['Rent', 1200, 1200, '=[@Plan]-[@Real]'], ['Power', 310.5, 280, '=[@Plan]-[@Real]'], ['Travel', 90, 140.25, '=[@Plan]-[@Real]']],
    cells: { G1: 0.19, A7: 'All', B7: '=SUM(B2:B4)', C7: '=SUM(Costs[Real])', D7: '=B7*Rate' }, tables: { Costs: 'A1:D4' }, formats: { 'B2:D7': '#,##0.00', G1: '0%' },
  },
  "Bob's": { rows: [['Sum'], ['=April!B7']] },
  Old: { rows: [['x']], hidden: true },
}
const make = (input: Record<string, unknown> = {}) => apps.do('microsoft', 'workbook', { in: 'mia', path: 'Budget.xlsx', sheets: BUDGET, names: { Rate: 'April!$G$1', Low: 5 }, ...input }) as Promise<any>
beforeEach(async () => {
  apps.reset()
  mia = await asPerson('mia', 'Files.ReadWrite')
  id = (await make()).id
})
const book = (path: string) => `/me/drive/items/${id}/workbook${path}`
const send = async (method: string, path: string, body?: unknown, session?: string) => call(mia, method, book(path), body, session === undefined ? undefined : { 'workbook-session-id': session })
const cells = (address: string, sheet = 'April') => `/worksheets/${encodeURIComponent(sheet)}/range(address='${address}')`
const read = async (address: string, sheet?: string, what = 'values') => (await send('GET', `${cells(address, sheet)}?$select=${what}`)).body[what]
const done = async (method: string, path: string, body?: unknown, status = 200) => {
  const answer = await send(method, path, body)
  if (answer.status !== status) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}
const refused = async (method: string, path: string, body?: unknown, session?: string) => {
  const { status, body: said } = await send(method, path, body, session)
  return `${status} ${said?.error?.innerError?.code}`
}
const file = async () => readWorkbook(new Uint8Array(await (await fetch((await call(mia, 'GET', `/me/drive/items/${id}/content`)).headers.get('location')!)).arrayBuffer()))!

describe('formulas', () => {
  it('calculate over cells, sheets, names and the columns of a table, and again after each change', async () => {
    expect(await read('A7:D7')).toEqual([['All', 1600.5, 1620.25, 1600.5 * 0.19]])
    expect(await read('D2:D4')).toEqual([[0], [30.5], [-50.25]])
    expect(await read('A2', "Bob's")).toEqual([[1600.5]])
    await done('PATCH', cells('B2'), { values: [[1300]] })
    expect(await read('A2', "Bob's")).toEqual([[1700.5]])
    expect(await read('D2')).toEqual([[100]])
  })
  it('show what is wrong with them, and 0 for a circle', async () => {
    await done('PATCH', cells('F1:F6'), { formulas: [['=1/0'], ['=Nothing(1)'], ['=F3+1'], ['="a"+1'], ['=XLOOKUP(1,A1:A2,B1:B2)'], ['=Sheet9!A1']] })
    expect((await read('F1:F6')).flat()).toEqual(['#DIV/0!', '#NAME?', 0, '#VALUE!', '#NAME?', '#REF!'])
    expect((await read('F1:F2', 'April', 'valueTypes')).flat()).toEqual(['Error', 'Error'])
    await done('PATCH', cells('H1:H2'), { formulas: [['=H2'], ['=H1']] })
    expect(await read('H1:H2')).toEqual([[0], [0]])
  })
  it('are refused when they are none', async () => {
    for (const formula of ['=SUM(A1', '=A1+', '="a', `=${'A1+'.repeat(3000)}1`]) expect(await refused('PATCH', cells('F1'), { formulas: [[formula]] })).toBe('400 invalidArgument')
  })
  it('go along when cells come, go or change their name', async () => {
    expect(copied('=A1+$A1+A$1+$A$1&"A1"+SUM(B2:B4)+LOG10(A1)+April!C3', 2, 1)).toBe('=B3+$A3+B$1+$A$1&"A1"+SUM(C4:C6)+LOG10(B3)+April!D5')
    expect(copied('=A1', -1, 0)).toBe('=#REF!')
    expect(rewritten("='Bob''s'!A1+Rate+TRUE", { reference: (sheet, at) => `<${sheet}${at}>`, name: (_sheet, name) => `{${name}}` })).toBe("=<'Bob''s'!A1>+{Rate}+TRUE")
    await done('POST', `${cells('A3:D3')}/insert`, { shift: 'Down' })
    expect((await read('B8:C8', 'April', 'formulas'))[0]).toEqual(['=SUM(B2:B5)', '=SUM(Costs[Real])'])
    expect((await done('GET', '/tables/Costs/range?$select=address')).address).toBe('April!A1:D5')
    await done('POST', `${cells('A3:D3')}/delete`, { shift: 'Up' }, 204)
    expect(await read('B7', 'April', 'formulas')).toEqual([['=SUM(B2:B4)']])
    expect(await read('A2', "Bob's", 'formulas')).toEqual([['=April!B7']])
    await done('PATCH', '/worksheets/April', { name: 'April 27' })
    expect(await read('A2', "Bob's", 'formulas')).toEqual([["='April 27'!B7"]])
    expect((await done('GET', '/names')).value[0]).toMatchObject({ name: 'Rate', type: 'Range', value: "='April 27'!$G$1", scope: 'Workbook', visible: true })
    await done('PATCH', '/tables/Costs', { name: 'Spent' })
    await done('PATCH', '/tables/Spent/columns/Real', { name: 'Paid' })
    expect(await read('C7:D7', 'April 27', 'formulas')).toEqual([['=SUM(Spent[Paid])', '=B7*Rate']])
    expect(await read('D2', 'April 27', 'formulas')).toEqual([['=[@Plan]-[@Paid]']])
    await done('DELETE', '/worksheets/April%2027', undefined, 204)
    expect([await read('A2', "Bob's", 'formulas'), await read('A2', "Bob's")]).toEqual([[['=#REF!']], [['#REF!']]])
  })
  it('take new rows of a table in, and a new row calculates like the others', async () => {
    await done('PATCH', cells('F1'), { formulas: [['=SUM(C2:C4)']] })
    await done('POST', '/tables/Costs/rows', { values: [['Tools', 50, 20, null]] }, 201)
    expect((await read('F1', 'April', 'formulas'))[0]).toEqual(['=SUM(C2:C5)'])
    expect(await read('A5:D5')).toEqual([['Tools', 50, 20, 30]])
    expect(await read('A5:D5', 'April', 'numberFormat')).toEqual([['General', '#,##0.00', '#,##0.00', '#,##0.00']])
    expect((await read('B8'))[0]).toEqual([1650.5])
  })
  it('answer as a function without a cell', async () => {
    const run = async (name: string, body: unknown) => (await done('POST', `/functions/${name}`, body)).value
    const plan = { Address: 'April!B2:B4' }
    expect([await run('sum', { values: [plan, 1] }), await run('median', { values: [plan] }), await run('max', { values: [plan] }), await run('countA', { values: [{ Address: 'April!A1:D1' }] })]).toEqual([1601.5, 310.5, 1200, 4])
    expect([await run('countIf', { range: plan, criteria: '>100' }), await run('sumIf', { range: { Address: 'April!A2:A4' }, criteria: 'Rent', sumRange: plan }), await run('round', { number: 2.675, numDigits: 2 })]).toEqual([2, 1200, 2.68])
    expect(await run('pmt', { rate: 0.05 / 12, nper: 12, pv: 1000 })).toBeCloseTo(-85.6075, 4)
    expect(await run('irr', { values: [-1000, 600, 600] })).toBeCloseTo(0.1307, 3)
    expect(await run('vlookup', { lookupValue: 'Power', tableArray: { Address: 'April!A2:D4' }, colIndexNum: 3, rangeLookup: false })).toBe(280)
    expect(await run('networkDays', { startDate: 46_477, endDate: 46_507, holidays: [46_478] })).toBe(22)
    expect(await done('POST', '/functions/vlookup', { lookupValue: 'Gas', tableArray: { Address: 'April!A2:D4' }, colIndexNum: 3, rangeLookup: false })).toMatchObject({ value: null, error: '#N/A' })
    expect([await refused('POST', '/functions/sum', { numbers: [1] }), await refused('POST', '/functions/sum', { values: [{ Address: 'Sheet9!A1' }] }), await refused('POST', '/functions/bessel', {})]).toEqual(['400 invalidArgument', '404 itemNotFound', '501 notImplementedUncategorized'])
  })
})

describe('cells', () => {
  it('read what is typed in the language of the workbook, and an apostrophe keeps a text', async () => {
    await done('PATCH', cells('F1:F9'), { values: [['5%'], ['1,234.5'], ['3/4/2027'], ['3/4'], ["'007"], ['007'], ['10:30'], ["'=1+1"], ["'3/4"]] })
    expect((await read('F1:F9')).flat()).toEqual([0.05, 1234.5, 46_450, typedIn('3/4', 'en', today).value, '007', 7, 10.5 / 24, '=1+1', '3/4'])
    expect((await read('F1:F9', 'April', 'numberFormat')).flat()).toEqual(['0%', '#,##0.00', 'm/d/yyyy', 'd-mmm', 'General', 'General', 'hh:mm', 'General', 'General'])
    expect((await read('F8', 'April', 'valueTypes'))[0]).toEqual(['String'])
    await apps.do('microsoft', 'excel', { language: 'de' })
    await done('PATCH', cells('H1:H5'), { values: [['1.234,5'], ['3.4.2027'], ['3.4'], [1234.5], [true]] })
    expect((await read('H1:H5')).flat()).toEqual([1234.5, 46_480, typedIn('3.4', 'de', today).value, 1234.5, true])
    expect((await read('H1:H5', 'April', 'text')).flat()).toEqual(['1.234,50', '3.4.2027'.replace(/^3\.4/, '03.04'), '3-Apr', '1234,5', 'WAHR'])
    expect((await read('B3', 'April', 'text'))[0]).toEqual(['310,50'])
  })
  it('show their text by their format', () => {
    const shown = (value: any, format: string | null, language: 'en' | 'de' = 'en') => textOf(value, format, language)
    expect([shown(1234.5, '#,##0.00'), shown(1234.5, '#,##0.00 "€"', 'de'), shown(0.125, '0.0%'), shown(-3, '0;[Red]-0'), shown(46_450.5, 'dd.mm.yyyy hh:mm'), shown(46_450, 'mmm yyyy'), shown(46_450, 'mmm yyyy', 'de'), shown(1.5, '[h]:mm'), shown(0.1 + 0.2, null), shown(true, null, 'de'), shown('#N/A', null, 'de'), shown(null, '0')])
      .toEqual(['1,234.50', '1.234,50 €', '12.5%', '-3', '04.03.2027 12:00', 'Mar 2027', 'Mrz 2027', '36:00', '0.3', 'WAHR', '#NV', ''])
  })
  it('keep null, are emptied by "", and take 32,767 signs and not one more', async () => {
    await done('PATCH', cells('A2:B2'), { values: [[null, '']] })
    expect(await read('A2:C2')).toEqual([['Rent', '', 1200]])
    expect((await read('B2', 'April', 'numberFormat'))[0]).toEqual(['#,##0.00'])
    await done('PATCH', cells('F1'), { values: [[`'${'x'.repeat(32_767)}`]] })
    expect(await refused('PATCH', cells('F1'), { values: [['x'.repeat(32_768)]] })).toBe('400 invalidArgument')
    expect(await refused('PATCH', cells('F1'), { numberFormat: [['"a']] })).toBe('400 invalidArgument')
  })
  it('are inserted, deleted and cleared, but not through a part of a table and not off the end of the sheet', async () => {
    await done('POST', `${cells('A1:A2', "Bob's")}/insert`, { shift: 'Right' })
    expect(await read('A1:B2', "Bob's")).toEqual([['', 'Sum'], ['', 1600.5]])
    expect(await refused('POST', `${cells('A2')}/insert`, { shift: 'Down' })).toBe('409 insertDeleteConflict')
    expect(await refused('POST', `${cells('A2')}/insert`, { shift: 'Up' })).toBe('400 invalidArgument')
    // the answer to a formula has its value already
    expect((await done('PATCH', cells('F2:F3'), { formulas: [['=1+2'], ['="a ""b"" & "&F2']] })).values).toEqual([[3], ['a "b" & 3']])
    await done('POST', `${cells('F2:F3')}/clear`)
    await done('PATCH', cells('F1048576'), { values: [['end']] })
    expect(await refused('POST', `${cells('F1')}/insert`, { shift: 'Down' })).toBe('400 nonBlankCellOffSheet')
    expect((await done('GET', '/worksheets/April/usedRange?$select=address')).address).toBe('April!A:G')
    expect(await refused('GET', cells('A2:F1048576'))).toBe('400 rangeExceedsLimit')
    await done('POST', `${cells('B2:C2')}/clear`, { applyTo: 'Contents' })
    expect([await read('B2:C2'), await read('B2', 'April', 'numberFormat')]).toEqual([[['', '']], [['#,##0.00']]])
    await done('POST', `${cells('B3')}/clear`, {})
    expect([await read('B3'), await read('B3', 'April', 'numberFormat')]).toEqual([[['']], [['General']]])
  })
  it('are merged with the first value only, and the hidden ones take nothing', async () => {
    await done('PATCH', cells('F2:H2'), { values: [['', 'b', 'c']] })
    await done('POST', `${cells('F2:H2')}/merge`, { across: false })
    expect(await read('F2:H2')).toEqual([['b', '', '']])
    expect((await done('PATCH', cells('F2:H2'), { values: [['x', 'y', 'z']] })).values).toEqual([['x', '', '']])
    expect((await file()).sheets[0]!.merged).toEqual([{ top: 1, left: 5, bottom: 1, right: 7 }])
    expect(await refused('POST', `${cells('F1:H3')}/sort/apply`, { fields: [{ key: 0 }] })).toBe('400 invalidArgument')
    expect(await refused('POST', `${cells('A2:B2')}/merge`, {})).toBe('400 invalidArgument')
    await done('POST', `${cells('G2')}/unmerge`, undefined, 204)
    expect((await file()).sheets[0]!.merged ?? []).toEqual([])
  })
  it('are sorted: numbers, texts, true and false, errors, and empty ones last whichever way', async () => {
    await done('PATCH', cells('F1:G7'), { values: [['v', 'n'], ['b', 1], [2, 2], ['', 3], [true, 4], ['A', 5], [-1, 6]] })
    const sort = async (fields: unknown[]) => {
      await done('POST', `${cells('F1:G7')}/sort/apply`, { fields, hasHeaders: true, matchCase: false })
      return (await read('F2:F7')).flat()
    }
    expect(await sort([{ key: 0, ascending: true }])).toEqual([-1, 2, 'A', 'b', true, ''])
    expect(await sort([{ key: 0, ascending: false }])).toEqual([true, 'b', 'A', 2, -1, ''])
    expect(await sort([{ key: 1 }])).toEqual(['b', 2, '', true, 'A', -1])
    expect(await refused('POST', `${cells('F1:G7')}/sort/apply`, { fields: [{ key: 2 }] })).toBe('400 invalidArgument')
    expect(await refused('POST', `${cells('A1:B4')}/sort/apply`, { fields: [{ key: 0 }] })).toBe('409 conflictUncategorized')
    // a formula that asks for its own row asks for the new one
    await done('PATCH', cells('H1:I3'), { formulas: [[3, '=H1*2'], [1, '=H2*2'], [2, '=$H$1']] })
    await done('POST', `${cells('H1:I3')}/sort/apply`, { fields: [{ key: 0 }] })
    expect(await read('H1:I3', 'April', 'formulas')).toEqual([[1, '=H1*2'], [2, '=$H$1'], [3, '=H3*2']])
  })
  it('look as they were told, in the file too', async () => {
    expect(await done('PATCH', `${cells('A1:D1')}/format/font`, { bold: true, color: 'white', size: 12, name: 'Arial', underline: 'Single' })).toMatchObject({ bold: true, color: '#FFFFFF', size: 12, name: 'Arial', underline: 'Single', italic: false })
    await done('PATCH', `${cells('A1:D1')}/format/fill`, { color: '#4472c4' })
    expect(await done('PATCH', `${cells('A1:D1')}/format`, { columnWidth: 90, rowHeight: 24, horizontalAlignment: 'Center', verticalAlignment: 'Center', wrapText: true })).toMatchObject({ columnWidth: 90, rowHeight: 24, horizontalAlignment: 'Center', wrapText: true })
    const { sheets: [sheet] } = await file()
    expect(sheet!.cells.get('0,1')).toMatchObject({ value: 'Plan', look: { bold: true, color: '#FFFFFF', fill: '#4472C4', size: 12, font: 'Arial', underline: 'Single', horizontal: 'Center', vertical: 'Center', wrap: true } })
    expect([sheet!.widths!.get(3), sheet!.heights!.get(0)]).toEqual([90, 24])
    expect((await done('GET', `${cells('A1:A2')}/format/font`)).bold).toBeNull()
    await done('POST', `${cells('A1:D1')}/format/fill/clear`)
    expect((await done('GET', `${cells('A1')}/format/fill`)).color).toBe('#FFFFFF')
    await done('POST', `${cells('A:A'.replace('A:A', 'A1:A7'))}/format/autofitColumns`)
    expect((await done('GET', `${cells('A1')}/format`)).columnWidth).toBeLessThan(90)
    for (const [path, body] of [['font', { color: 'zzz' }], ['font', { underline: 'Wavy' }], ['fill', {}]] as const) expect(await refused('PATCH', `${cells('A1')}/format/${path}`, body)).toBe('400 invalidArgument')
    expect(await refused('PATCH', `${cells('A1')}/format`, { horizontalAlignment: 'Middle' })).toBe('400 invalidArgument')
  })
})

describe('sheets', () => {
  it('are made, renamed, moved, hidden and deleted', async () => {
    await done('POST', '/worksheets/add', { name: 'May' }, 201)
    expect(await refused('POST', '/worksheets/add', { name: 'may' })).toBe('409 itemAlreadyExists')
    for (const name of ["'x", 'a/b', 'x'.repeat(32), '', 'History']) expect(await refused('POST', '/worksheets/add', { name })).toBe('400 invalidArgument')
    expect(await done('PATCH', '/worksheets/May', { position: 0, visibility: 'Hidden' })).toMatchObject({ name: 'May', position: 0, visibility: 'Hidden' })
    expect((await done('GET', '/worksheets')).value.map((one: any) => one.name)).toEqual(['May', 'April', "Bob's", 'Old'])
    await done('DELETE', "/worksheets/Bob's", undefined, 204)
    expect(await refused('DELETE', '/worksheets/April')).toBe('400 unsupportedOperation')
    expect(await refused('PATCH', '/worksheets/April', { visibility: 'Hidden' })).toBe('400 unsupportedOperation')
    expect(await refused('PATCH', '/worksheets/April', { position: 9 })).toBe('400 invalidArgument')
  })
  it('are protected, with what is possible all the same, and with a password for good', async () => {
    await done('POST', '/worksheets/April/protection/protect', { options: { allowFormatCells: true } })
    expect(await done('GET', '/worksheets/April/protection')).toMatchObject({ protected: true, options: { allowFormatCells: true, allowSort: false } })
    for (const [method, path, body] of [['PATCH', cells('A2'), { values: [['x']] }], ['POST', '/tables/Costs/rows', { values: [[1, 2, 3, 4]] }], ['POST', `${cells('F1:F2')}/sort/apply`, { fields: [{ key: 0 }] }], ['POST', '/worksheets/April/charts/add', { type: 'Line', sourceData: 'A1:B4' }], ['DELETE', '/tables/Costs/rows/0'], ['PATCH', `${cells('A1')}/format`, { columnWidth: 9 }]] as const) expect(await refused(method, path, body)).toBe('403 accessDenied')
    await done('PATCH', `${cells('A2')}/format/font`, { bold: true })
    expect(await refused('POST', '/worksheets/April/protection/protect', {})).toBe('400 invalidOperation')
    await done('POST', '/worksheets/April/protection/unprotect')
    await done('PATCH', cells('A2'), { values: [['x']] })
    id = (await make({ path: 'Locked.xlsx', sheets: { A: { rows: [[1]], protected: 'secret' } }, names: {} })).id
    expect(await refused('POST', '/worksheets/A/protection/unprotect')).toBe('403 accessDenied')
    expect((await done('GET', '/worksheets/A/protection')).protected).toBe(true)
  })
})

describe('tables in depth', () => {
  it('are made of cells with a row of names, changed, and taken back to cells', async () => {
    await done('PATCH', cells('F1:G3'), { values: [['Name', 'Name'], ['a', 1], ['b', 2]] })
    const { name } = await done('POST', '/worksheets/April/tables/add', { address: 'F1:G3', hasHeaders: true }, 201)
    expect(await read('F1:G1')).toEqual([['Name', 'Name2']])
    expect(await refused('PATCH', `/tables/${name}`, { name: 'Costs' })).toBe('409 itemAlreadyExists')
    for (const wish of ['A1', '1a', 'a b', '']) expect(await refused('PATCH', `/tables/${name}`, { name: wish })).toBe('400 invalidArgument')
    expect(await done('PATCH', `/tables/${name}`, { name: 'Größen', style: 'TableStyleDark3', showBandedRows: false })).toMatchObject({ name: 'Größen', style: 'TableStyleDark3', showBandedRows: false })
    expect(await refused('POST', '/tables/add', { address: 'April!G2:H4', hasHeaders: true })).toBe('400 invalidArgument')
    await done('PATCH', cells('I1'), { formulas: [['=SUM(Größen[Name2])']] })
    expect(await done('POST', `/tables/${encodeURIComponent('Größen')}/convertToRange`)).toMatchObject({ address: 'April!F1:G3' })
    expect([await read('I1', 'April', 'formulas'), await read('I1')]).toEqual([[['=SUM(G2:G3)']], [[3]]])
    expect((await done('GET', '/tables')).value).toHaveLength(1)
  })
  it('get and lose columns, a row of totals, and keep the head as names', async () => {
    await done('POST', '/tables/Costs/columns', { index: 1, name: 'Who', values: null }, 201)
    expect(await read('A1:E2')).toEqual([['Item', 'Who', 'Plan', 'Real', 'Left'], ['Rent', '', 1200, 1200, 0]])
    await done('POST', '/tables/Costs/columns', { index: null, values: [['Note'], ['a'], ['b'], ['c']] }, 201)
    expect((await done('GET', '/tables/Costs/range?$select=address')).address).toBe('April!A1:F4')
    await done('PATCH', '/tables/Costs', { showTotals: true })
    expect((await read('A5:F5', 'April', 'formulas'))[0]).toEqual(['Total', '', '', '', '', '=SUBTOTAL(103,[Note])'])
    await done('DELETE', '/tables/Costs/columns/Real')
    expect((await read('D2'))[0]).toEqual(['#REF!'])
    await done('PATCH', '/tables/Costs', { showTotals: false })
    expect(await refused('DELETE', '/tables/Costs/columns/Real')).toBe('404 itemNotFound')
    expect(await refused('POST', '/tables/Costs/columns', { values: [['x'], [1]] })).toBe('400 invalidArgument')
    expect(await refused('POST', '/tables/Costs/columns', { index: 9 })).toBe('400 invalidArgument')
    expect(await refused('PATCH', '/tables/Costs/columns/Plan', { name: 'Item' })).toBe('409 itemAlreadyExists')
  })
  it('are filtered by what a cell shows or by a condition, and the totals and the order see only that', async () => {
    await done('PATCH', '/tables/Costs', { showTotals: true })
    await done('PATCH', cells('D5'), { formulas: [['=SUBTOTAL(109,[Plan])']] })
    await done('POST', '/tables/Costs/columns/Plan/filter/apply', { criteria: { filterOn: 'Values', values: ['1,200.00', '90.00'] } })
    expect((await read('D5'))[0]).toEqual([1290])
    expect((await done('GET', `${cells('A3:D3')}?$select=rowHidden`)).rowHidden).toBe(true)
    await done('POST', '/tables/Costs/sort/apply', { fields: [{ key: 1, ascending: true }], matchCase: false })
    expect(await read('A2:A4')).toEqual([['Travel'], ['Power'], ['Rent']])
    await done('POST', '/tables/Costs/columns/2/filter/apply', { criteria: { filterOn: 'Custom', criterion1: '>100', criterion2: '<1000', operator: 'And' } })
    expect(await done('GET', '/tables/Costs/columns/Plan/filter')).toMatchObject({ criteria: { filterOn: 'Custom', criterion1: '>100', operator: 'And' } })
    expect((await read('D5'))[0]).toEqual([310.5])
    expect((await file()).tables[0]!.filters!.get(1)).toEqual({ first: '>100', second: '<1000', both: true })
    await done('POST', '/tables/Costs/clearFilters')
    expect((await read('D5'))[0]).toEqual([1600.5])
    expect(await refused('POST', '/tables/Costs/columns/Plan/filter/apply', { criteria: { filterOn: 'Values', values: [1] } })).toBe('400 invalidArgument')
    expect(await refused('POST', '/tables/Costs/columns/Plan/filter/apply', { criteria: { filterOn: 'TopItems' } })).toBe('501 notImplementedUncategorized')
  })
})

describe('charts', () => {
  const chart = '/worksheets/April/charts/Chart%201'
  it('are made of cells, changed in every part, drawn, and are in the file', async () => {
    const made = await done('POST', '/worksheets/April/charts/add', { type: 'ColumnClustered', sourceData: 'April!A1:C4', seriesBy: 'Auto' }, 201)
    expect(made).toMatchObject({ name: 'Chart 1', width: 360, height: 216 })
    expect((await done('GET', `${chart}/series`)).value).toEqual([{ name: 'Plan' }, { name: 'Real' }])
    await done('PATCH', `${chart}/title`, { text: 'Costs <April> & "more"' })
    await done('PATCH', `${chart}/legend`, { visible: true, position: 'Right' })
    await done('PATCH', `${chart}/axes/valueAxis`, { minimum: 0, maximum: 1500, majorUnit: 250 })
    await done('PATCH', `${chart}/axes/valueAxis/title`, { text: 'EUR' })
    await done('PATCH', `${chart}/series/itemAt(index=1)`, { name: 'Paid' })
    await done('POST', `${chart}/setPosition`, { startCell: 'F2', endCell: 'K20' })
    expect((await file()).sheets[0]!.charts).toEqual([{ id: 1, name: 'Chart 1', kind: 'ColumnClustered', source: 'April!A1:C4', by: 'Columns', title: { text: 'Costs <April> & "more"', visible: true, overlay: false }, legend: { visible: true, position: 'Right', overlay: false }, value: { least: 0, most: 1500, step: 250, title: 'EUR' }, category: { least: null, most: null, step: null, title: null }, names: new Map([[1, 'Paid']]), top: 15, left: 240, width: 288, height: 285 }])
    const picture = Buffer.from((await done('GET', `${chart}/image(width=640,height=480,fittingMode='fit')`)).value, 'base64')
    expect([picture.subarray(1, 4).toString(), picture.readUInt32BE(16), picture.readUInt32BE(20)]).toEqual(['PNG', 485, 480])
    await done('PATCH', cells('B2'), { values: [[1]] })
    expect((await done('GET', `${chart}/image`)).value).not.toBe(picture.toString('base64'))
    await done('POST', `${chart}/setData`, { sourceData: 'A1:B4', seriesBy: 'Rows' })
    expect((await done('GET', `${chart}/series`)).value).toEqual([{ name: 'Rent' }, { name: 'Power' }, { name: 'Travel' }])
    await done('PATCH', chart, { name: 'Costs' })
    await done('DELETE', '/worksheets/April/charts/Costs')
    expect((await done('GET', '/worksheets/April/charts')).value).toEqual([])
  })
  it('of every kind come back from the file as they were', async () => {
    const kinds = ['ColumnClustered', 'ColumnStacked', 'ColumnStacked100', 'BarClustered', 'BarStacked', 'BarStacked100', 'Line', 'LineMarkers', 'Area', 'AreaStacked', 'Pie', 'Doughnut', 'XYScatter']
    for (const type of kinds) await done('POST', '/worksheets/April/charts/add', { type, sourceData: 'A1:C4' }, 201)
    const { charts } = (await file()).sheets[0]!
    expect(charts!.map(({ kind }) => kind)).toEqual(kinds)
    expect(new Set(charts!.map(({ source, by }) => `${source} ${by}`))).toEqual(new Set(['April!A1:C4 Columns']))
    expect(readWorkbook(writeWorkbook(await file()))).toEqual(await file())
    expect(await refused('PATCH', '/worksheets/April/charts/Chart%2011/axes/valueAxis', { minimum: 1 })).toBe('404 itemNotFound')
  })
  it('refuse what is wrong', async () => {
    expect(await refused('POST', '/worksheets/April/charts/add', { type: 'Cake', sourceData: 'A1:B4' })).toBe('400 invalidArgument')
    expect(await refused('POST', '/worksheets/April/charts/add', { type: 'Radar', sourceData: 'A1:B4' })).toBe('501 notImplementedUncategorized')
    expect(await refused('POST', '/worksheets/April/charts/add', { type: 'Line', sourceData: 'Sheet9!A1:B4' })).toBe('404 itemNotFound')
    await done('POST', '/worksheets/April/charts/add', { type: 'Line', sourceData: 'A1:B4' }, 201)
    expect(await refused('PATCH', `${chart}/axes/valueAxis`, { minimum: 5, maximum: 5 })).toBe('400 invalidArgument')
    expect(await refused('PATCH', `${chart}/legend`, { position: 'Middle' })).toBe('400 invalidArgument')
    expect(await refused('GET', '/worksheets/April/charts/Nothing/image')).toBe('404 itemNotFound')
  })
})

describe('the rest of a workbook', () => {
  it('has names that count only in one sheet, and hides those of Excel itself', async () => {
    id = (await make({ path: 'Names.xlsx', names: { Rate: 'April!$G$1', 'April!Head': 'April!$A$1:$D$1', '_xlnm.Print_Area': 'April!$A$1:$B$2' } })).id
    expect((await done('GET', '/names')).value).toMatchObject([{ name: 'Rate', visible: true }, { name: '_xlnm.Print_Area', visible: false }])
    expect((await done('GET', '/worksheets/April/names')).value).toMatchObject([{ name: 'Head', scope: 'Worksheet', value: '=April!$A$1:$D$1', visible: true }])
    expect((await done('GET', '/worksheets/Old/names')).value).toEqual([])
    await expect(make({ path: 'Wrong.xlsx', names: { 'May!Head': 'April!$A$1' } })).rejects.toThrow('names: there is no sheet "May"')
  })
  it('says which rows a filter leaves, and fills one formula down over a range', async () => {
    await done('POST', '/tables/Costs/columns/Plan/filter/apply', { criteria: { filterOn: 'Custom', criterion1: '>100' } })
    expect(await done('GET', `${cells('A1:B4')}/visibleView`)).toMatchObject({ rowCount: 3, columnCount: 2, values: [['Item', 'Plan'], ['Rent', 1200], ['Power', 310.5]], cellAddresses: [['April!A1', 'April!B1'], ['April!A2', 'April!B2'], ['April!A3', 'April!B3']] })
    expect(await done('GET', `${cells('A1:B4')}/visibleView?$select=rowCount`)).toMatchObject({ rowCount: 3 })
    // https://learn.microsoft.com/en-us/graph/api/resources/excel#single-input-copy
    await done('PATCH', cells('I2:J3'), { formulas: '=B2*$B$2' })
    expect(await read('I2:J3', 'April', 'formulas')).toEqual([['=B2*$B$2', '=C2*$B$2'], ['=B3*$B$2', '=C3*$B$2']])
    expect(await done('GET', '/names/rate')).toMatchObject({ name: 'Rate', value: '=April!$G$1' })
    expect(await refused('GET', '/names/Nothing')).toBe('404 itemNotFound')
  })
  it('has names and comments with their answers, and keeps them when it is written', async () => {
    id = (await make({ comments: [{ sheet: 'April', at: 'B2', by: 'Nora Nord', text: 'Too <high>?', replies: ['No', 'Yes'] }] })).id
    const { value: [comment] } = await done('GET', '/comments')
    expect(comment).toMatchObject({ content: 'Too <high>?', contentType: 'plain' })
    await done('PATCH', cells('A9'), { values: [['x']] })
    expect((await done('GET', `/comments/${encodeURIComponent(comment.id)}/replies`)).value.map((one: any) => one.content)).toEqual(['No', 'Yes'])
    expect((await file()).comments).toMatchObject([{ at: 'B2', author: 'Nora Nord', replies: [{ text: 'No', author: 'Mia Member' }, { text: 'Yes' }] }])
    expect((await done('GET', '/names')).value).toMatchObject([{ name: 'Rate', type: 'Range' }, { name: 'Low', type: 'Double', value: 5 }])
    expect((await done('GET', '/names/rate/range?$select=address,values'))).toMatchObject({ address: 'April!G1', values: [[0.19]] })
    expect([await refused('GET', '/names/Low/range'), await refused('GET', '/names/Nothing/range')]).toEqual(['404 itemNotFound', '404 itemNotFound'])
  })
  it('loses its session in the middle, with or without what it had changed', async () => {
    for (const [keep, there] of [[true, 'new'], [false, 'Rent']] as const) {
      id = (await make()).id
      const { id: session } = await done('POST', '/createSession', { persistChanges: true }, 201)
      await apps.do('microsoft', 'excel', { end_sessions: 1, keep })
      expect((await send('PATCH', cells('A2'), { values: [['new']] }, session)).status).toBe(200)
      expect(await refused('GET', cells('A2'), undefined, session)).toBe('404 invalidSessionReCreatable')
      expect((await read('A2'))[0]).toEqual([there])
    }
  })
  it('is an .xlsx: a file of the old kind is refused', async () => {
    const old = await apps.do('microsoft', 'file', { in: 'mia', path: 'Old.xls', text: 'x' }) as any
    id = old.id
    expect(await refused('GET', '/worksheets')).toBe('400 unsupportedWorkbook')
  })
})
