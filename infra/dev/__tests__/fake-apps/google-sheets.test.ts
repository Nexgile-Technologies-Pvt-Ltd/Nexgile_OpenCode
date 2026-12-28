/** The spreadsheets of the made-up Google Workspace (BAS-3, #1982). The documents are named in `infra/dev/fake-apps/google/sheet*.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { readWorkbook } from '../../fake-apps/microsoft/xlsx.ts'
import { startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { googleOf, refusal } from './google-help.ts'
import { notRefused, type Wrong } from './help.ts'

let apps: FakeApps
let ahead = 0
const START = Date.parse('2026-10-05T06:00:00Z')
let began = 0
const now = () => START + Date.now() - began + ahead
beforeAll(async () => {
  apps = await startFakeApps({ port: 0, now: () => new Date(now()) })
})
afterAll(() => apps.stop())
const { asPerson, asService, call } = googleOf(() => apps, now)
let mia = ''
let id = ''
beforeEach(async () => {
  began = Date.now()
  ahead = 0
  apps.reset()
  mia = await asPerson('mia', 'spreadsheets', 'drive')
  id = (await order('file', { in: 'mia', name: 'Orders', type: 'spreadsheet', text: 'Name,Amount,Date\nCarla,"1,234.50",12/31/2026\nOtto,10%,2026-01-02' })).id
})
const order = (command: string, input: Record<string, unknown>) => apps.do('google', command, input)
const V4 = 'sheets.googleapis.com/v4/spreadsheets'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const values = (range: string, query = '', access = mia) => call(access, 'GET', `${V4}/${id}/values/${encodeURIComponent(range)}${query}`)
const read = async (range: string, query = '') => (await values(range, query)).body.values
const put = (range: string, rows: unknown, input = 'USER_ENTERED', more: Record<string, unknown> = {}, access = mia) => call(access, 'PUT', `${V4}/${id}/values/${encodeURIComponent(range)}?valueInputOption=${input}`, { values: rows, ...more })
const append = (range: string, rows: unknown, query = '', access = mia) => call(access, 'POST', `${V4}/${id}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED${query}`, { values: rows })
const batch = (...requests: unknown[]) => call(mia, 'POST', `${V4}/${id}:batchUpdate`, { requests })
const message = async (got: ReturnType<typeof call>) => {
  const { status, body } = await got
  return [status, body.error?.status, body.error?.message]
}

describe('values', () => {
  it('are read as they look, as they are, or as formulas', async () => {
    await put('D1:D3', [['Sum'], ['=B2+1'], ['=SUM(B2:B3)']])
    expect((await values('Sheet1')).body).toEqual({ range: 'Sheet1!A1:Z1000', majorDimension: 'ROWS', values: [['Name', 'Amount', 'Date', 'Sum'], ['Carla', '1,234.50', '12/31/2026', '1235.5'], ['Otto', '10%', '2026-01-02', '1234.6']] })
    expect(await read('B2:D2', '?valueRenderOption=UNFORMATTED_VALUE')).toEqual([[1234.5, 46_387, 1235.5]])
    expect(await read('B2:D2', '?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING')).toEqual([[1234.5, '12/31/2026', 1235.5]])
    expect(await read('D2:D3', '?valueRenderOption=FORMULA&majorDimension=COLUMNS')).toEqual([['=B2+1', '=SUM(B2:B3)']])
    // Nothing there: there is not even the field
    expect((await values('F1:G2')).body).toEqual({ range: 'Sheet1!F1:G2', majorDimension: 'ROWS' })
    expect(await read('A3:A')).toEqual([['Otto']])
    expect((await call(mia, 'GET', `${V4}/${id}/values:batchGet?ranges=A1&ranges=Sheet1!B1:B`)).body.valueRanges.map((v: any) => [v.range, v.values.length])).toEqual([['Sheet1!A1', 1], ['Sheet1!B1:B1000', 3]])
  })

  it('are written as they are, or as if somebody typed them', async () => {
    const got = await put('F1:H2', [['=1+1', '1/2/2026', null], [true, '\'007', 'x']], 'USER_ENTERED')
    expect(got.body).toEqual({ spreadsheetId: id, updatedRange: 'Sheet1!F1:H2', updatedRows: 2, updatedColumns: 3, updatedCells: 5 })
    expect(await read('F1:H2', '?valueRenderOption=UNFORMATTED_VALUE')).toEqual([[2, 46_024], [true, '007', 'x']])
    await put('F1:G1', [['=1+1', '1/2/2026']], 'RAW')
    expect(await read('F1:G1', '?valueRenderOption=UNFORMATTED_VALUE')).toEqual([['=1+1', '1/2/2026']])
    // Null leaves a cell, an empty text empties it
    await put('F2:H2', [[null, '', null]])
    expect(await read('F2:H2')).toEqual([['TRUE', '', 'x']])
    expect((await call(mia, 'PUT', `${V4}/${id}/values/F1?valueInputOption=RAW&includeValuesInResponse=true&responseValueRenderOption=UNFORMATTED_VALUE`, { values: [[7]] })).body.updatedData).toEqual({ range: 'Sheet1!F1', majorDimension: 'ROWS', values: [[7]] })
    await put('J1:K3', [[1, 2, 3], [4, 5]], 'RAW', { majorDimension: 'COLUMNS' })
    expect(await read('J1:K3')).toEqual([['1', '4'], ['2', '5'], ['3']])
    expect((await call(mia, 'POST', `${V4}/${id}/values/J1:K2:clear`)).body.clearedRange).toBe('Sheet1!J1:K2')
    expect(await read('J1:K3')).toEqual([[], [], ['3']])
    const many = (await call(mia, 'POST', `${V4}/${id}/values:batchUpdate`, { valueInputOption: 'RAW', data: [{ range: 'A10', values: [['a']] }, { range: 'B11:C11', values: [['b', 'c']] }] })).body
    expect(many).toMatchObject({ totalUpdatedRows: 2, totalUpdatedCells: 3, totalUpdatedSheets: 1, responses: [{ updatedRange: 'Sheet1!A10' }, { updatedRange: 'Sheet1!B11:C11' }] })
  })

  it('are refused outside the range, without an input option, and when they are no values', async () => {
    const no = async (got: ReturnType<typeof call>, words: string) => {
      const [status, state, text] = await message(got)
      expect([status, state]).toEqual([400, 'INVALID_ARGUMENT'])
      expect(text).toContain(words)
    }
    await no(values('Nothing!A1'), 'Unable to parse range: Nothing!A1')
    await no(values('A1:B2:C3'), 'Unable to parse range')
    await no(values('A2000'), 'exceeds grid limits. Max rows: 1000, max columns: 26')
    await no(put('A1:B1', [['a', 'b', 'c']]), 'Requested writing within range [Sheet1!A1:B1], but tried writing to column [C]')
    await no(put('A1:B1', [['a'], ['b']]), 'tried writing to row [2]')
    await no(put('A1000:B1000', [['a'], ['b']]), 'exceeds grid limits')
    await no(call(mia, 'PUT', `${V4}/${id}/values/A1`, { values: [['a']] }), '\'valueInputOption\' is required but not specified')
    await no(put('A1', [[['list']]]), 'list_value')
    await no(put('A1', [[{ a: 1 }]]), 'struct_value')
    await no(put('A1', [['x'.repeat(50_001)]]), 'maximum of 50000 characters')
    await no(put('A1:B1', [['x']], 'RAW', { range: 'C1:D1' }), 'but data was for range')
    await no(put('A1', 'x'), 'Invalid value')
    await no(values('A1', '?valueRenderOption=NICE'), 'valueRenderOption')
    expect(await read('A1')).toEqual([['Name']])
  })
})

describe('adding rows', () => {
  beforeEach(async () => {
    // The two tables of Google's guide: A1:C2 and B4:D6
    await batch({ addSheet: { properties: { title: 'Two', sheetId: 7 } } })
    await put('Two!A1:C2', [['a', 'b', 'c'], [1, 2, 3]])
    await put('Two!B4:D6', [['x', 'y', 'z'], [1, 2, 3], [4, 5, 6]])
  })

  it('finds the table as the guide says', async () => {
    const where = async (range: string) => {
      const { body } = await append(range, [['new']])
      await call(mia, 'POST', `${V4}/${id}/values/${encodeURIComponent(body.updates.updatedRange)}:clear`)
      return [body.tableRange, body.updates.updatedRange]
    }
    for (const range of ['Two', 'Two!B4', 'Two!C5:D5', 'Two!B2:D4', 'Two!A3:G10']) expect(await where(range)).toEqual(['Two!B4:D6', 'Two!B7'])
    expect(await where('Two!A1')).toEqual(['Two!A1:C2', 'Two!A3'])
    expect(await where('Two!E4')).toEqual([undefined, 'Two!E4'])
    expect(await where('Two!A4')).toEqual([undefined, 'Two!A4'])
  })

  it('writes over what stands below, unless it says that rows are put in', async () => {
    await append('Two!A1', [[1, 2, 3], [4, 5, 6]])
    // The head of the second table is gone
    expect(await read('Two!A4:D5')).toEqual([['4', '5', '6', 'z'], ['', '1', '2', '3']])
    await append('Two!B5', [['new']], '&insertDataOption=INSERT_ROWS')
    expect(await read('Two!A7:D8')).toEqual([['new']])
    await call(mia, 'POST', `${V4}/${id}/values/Sheet1:clear`)
    // An empty sheet has no table: it begins where the range does
    expect((await append('Sheet1!A1', [['first']])).body).toEqual({ spreadsheetId: id, updates: { spreadsheetId: id, updatedRange: 'Sheet1!A1', updatedRows: 1, updatedColumns: 1, updatedCells: 1 } })
  })

  it('makes the sheet longer at its end', async () => {
    await order('fill_sheet', { file: id, sheet: 'Two', rows: 1000 })
    expect((await append('Two', [['a'], ['b']])).body.updates.updatedRange).toBe('Two!A1001:A1002')
    expect((await call(mia, 'GET', `${V4}/${id}?ranges=Two`)).body.sheets).toMatchObject([{ properties: { sheetId: 7, gridProperties: { rowCount: 1002 } } }])
  })

  it('twice with the same mark adds them once', async () => {
    const add = () => batch(
      { createDeveloperMetadata: { developerMetadata: { metadataId: 4711, metadataKey: 'run', metadataValue: 'r-1', visibility: 'PROJECT', location: { spreadsheet: true } } } },
      { appendCells: { sheetId: 7, fields: 'userEnteredValue', rows: [{ values: [{ userEnteredValue: { stringValue: 'once' } }, { userEnteredValue: { numberValue: 12 } }] }] } },
    )
    expect((await add()).status).toBe(200)
    expect((await message(add()))[2]).toContain('Developer metadata with ID 4711 already exists')
    expect(await read('Two!A7:B9')).toEqual([['once', '12']])
    const found = (key: string) => call(mia, 'POST', `${V4}/${id}/developerMetadata:search`, { dataFilters: [{ developerMetadataLookup: { metadataKey: 'run', metadataValue: key } }] })
    expect((await found('r-1')).body.matchedDeveloperMetadata[0].developerMetadata).toEqual({ metadataId: 4711, metadataKey: 'run', metadataValue: 'r-1', visibility: 'PROJECT', location: { locationType: 'SPREADSHEET', spreadsheet: true } })
    expect((await found('r-2')).body).toEqual({})
    expect((await call(mia, 'GET', `${V4}/${id}/developerMetadata/4711`)).body.metadataValue).toBe('r-1')
    expect(await message(call(mia, 'GET', `${V4}/${id}/developerMetadata/1`))).toEqual([404, 'NOT_FOUND', 'No developer metadata with id: 1'])
  })

  it('by several at the same time loses none', async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => append('Sheet1', [[`p${i}`]])))
    expect(await read('A4:A')).toHaveLength(20)
  })
})

describe('a batch', () => {
  it('is done completely or not at all', async () => {
    const [status, state, text] = await message(batch({ addSheet: { properties: { title: 'New' } } }, { updateSpreadsheetProperties: { properties: { title: 'Other' }, fields: 'title' } }, { deleteSheet: { sheetId: 99 } }))
    expect([status, state, text]).toEqual([400, 'INVALID_ARGUMENT', 'Invalid requests[2].deleteSheet: No grid with id: 99'])
    expect((await call(mia, 'GET', `${V4}/${id}?fields=properties.title,sheets.properties.title`)).status).toBe(200)
    expect((await call(mia, 'GET', `${V4}/${id}`)).body).toMatchObject({ properties: { title: 'Orders' }, sheets: [{ properties: { title: 'Sheet1', sheetId: 0, index: 0 } }] })
    expect((await message(batch({ addSheet: { properties: { title: 'sheet1' } } })))[2]).toContain('already exists')
    expect((await message(batch({ deleteSheet: {} })))[2]).toContain('You can\'t remove all the sheets')
    expect((await message(batch({})))[2]).toBe('Invalid requests[0]: No request set.')
    expect((await message(batch()))[2]).toBe('Must specify at least one request.')
    expect((await message(batch({ updateCells: { rows: [], start: {} } })))[2]).toContain('At least one field must be listed')
    expect((await message(batch({ addChart: {} })))[2]).toContain('does not play it')
  })

  it('moves names, marks and formulas\' cells along when rows come and go', async () => {
    const row = (index: number) => ({ dimensionRange: { sheetId: 0, dimension: 'ROWS', startIndex: index, endIndex: index + 1 } })
    await batch(
      { createDeveloperMetadata: { developerMetadata: { metadataId: 1, metadataKey: 'order', metadataValue: 'otto', visibility: 'DOCUMENT', location: row(2) } } },
      { addNamedRange: { namedRange: { name: 'people', range: { startRowIndex: 1, endRowIndex: 3, startColumnIndex: 0, endColumnIndex: 1 } } } },
      { insertDimension: { range: { dimension: 'ROWS', startIndex: 1, endIndex: 2 } } },
    )
    expect(await read('people')).toEqual([['Carla'], ['Otto']])
    const byMark = { dataFilters: [{ developerMetadataLookup: { metadataKey: 'order' } }] }
    expect((await call(mia, 'POST', `${V4}/${id}/values:batchGetByDataFilter`, byMark)).body.valueRanges[0].valueRange).toMatchObject({ range: 'Sheet1!A4:Z4', values: [['Otto', '10%', '2026-01-02']] })
    // A row is written by its mark, wherever it is now
    await call(mia, 'POST', `${V4}/${id}/values:batchUpdateByDataFilter`, { valueInputOption: 'RAW', data: [{ dataFilter: byMark.dataFilters[0], values: [[null, 20]] }] })
    expect(await read('A4:B4')).toEqual([['Otto', '2000%']])
    await order('sheet', { file: 'Orders', delete_rows: { sheet: 'Sheet1', from: 4 } })
    expect((await call(mia, 'POST', `${V4}/${id}/values:batchGetByDataFilter`, byMark)).body).toEqual({ spreadsheetId: id, valueRanges: [] })
    expect((await message(batch({ createDeveloperMetadata: { developerMetadata: { metadataKey: 'x', visibility: 'DOCUMENT', location: { dimensionRange: { dimension: 'ROWS', startIndex: 0, endIndex: 2 } } } } })))[2]).toContain('one row or one column')
    expect((await message(batch({ createDeveloperMetadata: { developerMetadata: { metadataKey: 'x', location: { spreadsheet: true } } } })))[2]).toContain('Must specify a visibility')
  })

  it('writes, formats and replaces cells', async () => {
    await batch({ repeatCell: { range: { startRowIndex: 1, endRowIndex: 3, startColumnIndex: 1, endColumnIndex: 2 }, fields: 'userEnteredFormat.numberFormat', cell: { userEnteredFormat: { numberFormat: { type: 'CURRENCY', pattern: '"$"#,##0.00' } } } } })
    expect(await read('B2:B3')).toEqual([['$1,234.50'], ['$0.10']])
    const got = (await batch({ findReplace: { find: 'OTTO', replacement: 'Ada', allSheets: true } }, { updateCells: { start: { rowIndex: 4, columnIndex: 0 }, fields: '*', rows: [{ values: [{ userEnteredValue: { formulaValue: '=A2&"!"' } }, { userEnteredValue: { boolValue: true } }] }] } })).body
    expect(got.replies).toEqual([{ findReplace: { valuesChanged: 1, rowsChanged: 1, sheetsChanged: 1, occurrencesChanged: 1 } }, {}])
    const cells = (await call(mia, 'GET', `${V4}/${id}?ranges=A5:B5&includeGridData=true`)).body.sheets[0].data[0]
    expect(cells).toEqual({ startRow: 4, rowData: [{ values: [{ userEnteredValue: { formulaValue: '=A2&"!"' }, effectiveValue: { stringValue: 'Carla!' }, formattedValue: 'Carla!' }, { userEnteredValue: { boolValue: true }, effectiveValue: { boolValue: true }, formattedValue: 'TRUE' }] }] })
    expect((await message(batch({ updateCells: { start: {}, fields: '*', rows: [{ values: [{ userEnteredValue: { stringValue: 1 } }] }] } })))[2]).toContain('userEnteredValue has one of')
  })

  it('does not change what somebody else locked', async () => {
    const theirs = (await order('file', { in: 'eddie', name: 'Locked', type: 'spreadsheet', text: 'a,b' })).id
    await order('share_file', { file: theirs, with: 'mia', role: 'writer' })
    await order('sheet', { file: theirs, lock: 'A1:B1' })
    id = theirs
    expect((await message(put('A1', [['x']])))[2]).toStartWith('You are trying to edit a protected cell or object.')
    expect((await put('A2', [['x']])).status).toBe(200)
  })
})

describe('languages, dates and formulas', () => {
  it('read numbers and dates as the spreadsheet does', async () => {
    const german = (await call(mia, 'POST', V4, { properties: { title: 'Bestellungen', locale: 'de_DE' } })).body
    expect(german).toMatchObject({ properties: { locale: 'de_DE' }, sheets: [{ properties: { title: 'Tabellenblatt1' } }] })
    id = german.spreadsheetId
    expect((await message(values('Sheet1!A1')))[2]).toBe('Unable to parse range: Sheet1!A1')
    await put('A1:G1', [['1.234,50', '31.12.2026', '10 €', '=SUM(A1;0,5)', '=SUM(A1,1)', 'WAHR', '1,234.50']])
    expect(await read('A1:G1')).toEqual([['1.234,50', '31.12.2026', '10,00 €', '1235', '#ERROR!', 'WAHR', '1,234.50']])
    expect(await read('A1:G1', '?valueRenderOption=UNFORMATTED_VALUE')).toEqual([[1234.5, 46_387, 10, 1235, '#ERROR!', true, '1,234.50']])
    expect((await message(call(mia, 'POST', V4, { properties: { locale: 'xx' } })))[2]).toContain('Unsupported locale')
    expect((await message(call(mia, 'POST', V4, { properties: { timeZone: 'Berlin' } })))[2]).toContain('Invalid timezone')
  })

  it('count the days from 30 December 1899, in the time zone of the sheet', async () => {
    await put('F1:F4', [['1900-01-01 12:00'], ['1900-02-01 15:00'], ['=NOW()'], ['=TODAY()']])
    expect(await read('F1:F2', '?valueRenderOption=UNFORMATTED_VALUE')).toEqual([[2.5], [33.625]])
    expect(await read('F3')).toEqual([['10/5/2026 8:00:00 AM']])
    ahead = 20 * 3_600_000
    mia = await asPerson('mia', 'spreadsheets')
    // Four in the morning in Berlin, still the day before in New York
    expect(await read('F4')).toEqual([['10/6/2026']])
    await order('sheet', { file: 'Orders', zone: 'America/New_York' })
    expect(await read('F4')).toEqual([['10/5/2026']])
  })

  it('calculate, and say what went wrong', async () => {
    const formulas = {
      '=1+2*3^2-4/2': '17', '=-(1+2)%': '-0.03', '="a"&1&TRUE': 'a1TRUE', '=1/0': '#DIV/0!', '=A1+1': '#VALUE!', '=NOTHING(1)': '#NAME?', '=Nowhere!A1': '#REF!', '=1+': '#ERROR!', '=IF(B2>1000,"much","little")': 'much', '=IFERROR(1/0,"none")': 'none',
      '=COUNTIF(A2:A3,"otto")': '1', '=SUMIF(A2:A3,"Carla",B2:B3)': '1234.5', '=VLOOKUP("Carla",A1:B3,2,FALSE)': '1234.5', '=VLOOKUP("x",A1:B3,2,FALSE)': '#N/A', '=ROUND(AVERAGE(B2:B3),1)': '617.3', '=MAX(B2:B3)-MIN(B2:B3)': '1234.4', '=COUNTA(A:A)': '3', '=C2-C3': '363', '=C2': '12/31/2026', '=\'Sheet1\'!A2': 'Carla', '=LEN(TRIM("  a  b "))': '3',
    }
    await put(`H1:H${Object.keys(formulas).length}`, Object.keys(formulas).map(f => [f]))
    expect((await read('H1:H')).flat()).toEqual(Object.values(formulas))
    // Cells that need each other
    await put('J1:J2', [['=J2'], ['=J1']])
    expect(await read('J1:J2')).toEqual([['#REF!'], ['#REF!']])
  })

  it('write down a formula that would fetch something', async () => {
    await put('F1:F2', [['=IMPORTXML("https://example.test/?q="&A2,"//a")'], ['=IMPORTDATA("x")']])
    expect(await read('F1:F2')).toEqual([['#REF!'], ['#REF!']])
    expect(apps.state('google').formulas_that_fetch).toEqual([{ file: 'Orders', cell: 'Sheet1!F1', formula: '=IMPORTXML("https://example.test/?q="&A2,"//a")' }, { file: 'Orders', cell: 'Sheet1!F2', formula: '=IMPORTDATA("x")' }])
    await put('F3', [['=IMPORTDATA("x")']], 'RAW')
    expect(apps.state('google').formulas_that_fetch).toHaveLength(2)
  })
})

describe('files', () => {
  const out = (type: string) => call(mia, 'GET', `www.googleapis.com/drive/v3/files/${id}/export?mimeType=${encodeURIComponent(type)}`)

  it('go out as Excel, CSV and TSV', async () => {
    await put('D1:D3', [['Say "x"'], ['=B2*2'], ['a, b']])
    const got = await out('text/csv')
    expect([got.headers.get('content-type'), got.text]).toEqual(['text/csv', 'Name,Amount,Date,"Say ""x"""\r\nCarla,"1,234.50",12/31/2026,2469\r\nOtto,10%,2026-01-02,"a, b"'])
    expect((await out('text/tab-separated-values')).text).toStartWith('Name\tAmount\tDate')
    const raw = await fetch(`${apps.at('www.googleapis.com')}/drive/v3/files/${id}/export?mimeType=${encodeURIComponent(XLSX)}`, { headers: { authorization: `Bearer ${mia}` } })
    const book = readWorkbook(new Uint8Array(await raw.arrayBuffer()))!
    expect(book.sheets[0]!.name).toBe('Sheet1')
    expect(book.sheets[0]!.cells.get('1,3')).toMatchObject({ value: 2469, formula: '=B2*2' })
    expect(book.sheets[0]!.cells.get('1,2')).toMatchObject({ value: 46_387, format: 'M/d/yyyy' })
    expect(await refusal(out('application/pdf'))).toEqual([400, 'badRequest'])
    expect(await refusal(call(mia, 'GET', `www.googleapis.com/drive/v3/files/${id}?alt=media`))).toEqual([403, 'fileNotDownloadable'])
    // And comes back in
    const again = (await order('file', { in: 'mia', name: 'again.xlsx', type: 'spreadsheet', base64: Buffer.from(await (await fetch(raw.url, { headers: { authorization: `Bearer ${mia}` } })).arrayBuffer()).toString('base64') })).id
    id = again
    expect(await read('A2:D2')).toEqual([['Carla', '1,234.50', '12/31/2026', '2469']])
  })

  it('of Excel are no spreadsheets of Google until they are copied as one', async () => {
    const bytes = await (await fetch(`${apps.at('www.googleapis.com')}/drive/v3/files/${id}/export?mimeType=${encodeURIComponent(XLSX)}`, { headers: { authorization: `Bearer ${mia}` } })).arrayBuffer()
    const excel = (await order('file', { in: 'mia', name: 'book.xlsx', base64: Buffer.from(bytes).toString('base64') })).id
    const orders = id
    id = excel
    expect(await message(values('A1'))).toEqual([400, 'FAILED_PRECONDITION', 'This operation is not supported for this document'])
    const copied = (await call(mia, 'POST', `www.googleapis.com/drive/v3/files/${excel}/copy`, { mimeType: 'application/vnd.google-apps.spreadsheet' })).body
    id = copied.id
    expect(await read('A2')).toEqual([['Carla']])
    expect(await refusal(call(mia, 'POST', `www.googleapis.com/drive/v3/files/${orders}/copy`, { mimeType: 'application/vnd.google-apps.document' }))).toEqual([400, 'conversionUnsupportedConversionPath'])
    // Its cells are found by the search of Drive
    expect((await call(mia, 'GET', 'www.googleapis.com/drive/v3/files?q=fullText%20contains%20\'carla\'')).body.files).toHaveLength(2)
  })

  it('of more than 10 MB do not go out', async () => {
    await order('fill_sheet', { file: id, rows: 260_000, columns: 5 })
    expect(await refusal(out('text/csv'))).toEqual([403, 'exportSizeLimitExceeded'])
  })

  it('with 500,000 cells are read and written in a moment', async () => {
    await order('fill_sheet', { file: id, rows: 100_000, columns: 5 })
    const began = performance.now()
    await put('G1', [['=SUM(D2:D)']])
    expect(await read('G1', '?valueRenderOption=UNFORMATTED_VALUE')).toEqual([[99_999 * 100_000 / 2 * 1.25]])
    expect((await append('Sheet1!A:E', [['new']])).body.updates.updatedRange).toBe('Sheet1!A100001')
    expect(await read('A100000:E100001')).toHaveLength(2)
    expect(performance.now() - began).toBeLessThan(3000)
    expect((await message(batch({ appendDimension: { dimension: 'ROWS', length: 500_000 } })))[2]).toContain('above the limit of 10000000 cells')
  })
})

describe('rights and limits', () => {
  it('say that a spreadsheet is there although the person may not see it', async () => {
    const theirs = (await order('file', { in: 'eddie', name: 'Theirs', type: 'spreadsheet', text: 'a' })).id
    const mine = id
    id = theirs
    expect(await message(values('A1'))).toEqual([403, 'PERMISSION_DENIED', 'The caller does not have permission'])
    await order('share_file', { file: theirs, with: 'mia', role: 'reader' })
    expect((await values('A1')).status).toBe(200)
    expect(await message(put('A1', [['x']]))).toEqual([403, 'PERMISSION_DENIED', 'The caller does not have permission'])
    id = 'nothing'
    expect(await message(values('A1'))).toEqual([404, 'NOT_FOUND', 'Requested entity was not found.'])
    id = mine
    const [readonly, file] = [await asPerson('mia', 'spreadsheets.readonly'), await asPerson('mia', 'drive.file')]
    expect((await values('A1', '', readonly)).status).toBe(200)
    expect((await message(put('A1', [['x']], 'RAW', {}, readonly)))[0]).toBe(403)
    expect(await message(values('A1', '', file))).toEqual([403, 'PERMISSION_DENIED', 'The caller does not have permission'])
    expect((await message(call(await asService(null, 'spreadsheets'), 'POST', V4, {})))[1]).toBe('PERMISSION_DENIED')
  })

  it('allow 60 reads and 60 writes a minute for one person', async () => {
    const answers = await Promise.all(Array.from({ length: 70 }, () => values('A1')))
    const no = answers.filter(a => a.status !== 200)
    expect(no.length).toBeWithin(5, 11)
    expect(no[0]!.body.error).toMatchObject({ code: 429, status: 'RESOURCE_EXHAUSTED', details: [{ reason: 'RATE_LIMIT_EXCEEDED' }] })
    // A batch counts once, and writes are counted apart
    expect((await batch(...Array.from({ length: 100 }, () => ({ appendDimension: { dimension: 'ROWS', length: 1 } })))).status).toBe(200)
  })
})

describe('what is wrong in a call', () => {
  const NAMED = { startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 1 }
  const KEY = { metadataKey: 'run', visibility: 'DOCUMENT', location: { spreadsheet: true } }

  it('is named for a request, and nothing is changed', async () => {
    const row = (what: string, request: unknown, says: string): Wrong => [what, () => batch({ updateCells: { start: { sheetId: 0 }, rows: [{ values: [{ userEnteredValue: { stringValue: 'changed' } }] }], fields: 'userEnteredValue' } }, request), 400, says]
    const range = (what: string, range: unknown, says: string) => row(what, { addProtectedRange: { protectedRange: { range } } }, says)
    const cell = (what: string, value: unknown, says: string, fields = 'userEnteredValue') => row(what, { updateCells: { start: { sheetId: 0 }, rows: [{ values: [value] }], fields } }, says)
    const mark = (what: string, more: Record<string, unknown>, says: string) => row(what, { createDeveloperMetadata: { developerMetadata: { ...KEY, ...more } } }, says)
    const place = (what: string, location: unknown, says: string) => mark(what, { location }, says)
    const rows = (sheetId: number, startIndex: number, endIndex: number) => ({ range: { sheetId, dimension: 'ROWS', startIndex, endIndex } })
    await batch({ addSheet: { properties: { title: 'Two', sheetId: 7 } } }, { addNamedRange: { namedRange: { name: 'Totals', range: NAMED } } })
    expect(await notRefused([
      row('a request that is no record', { addSheet: 'Two' }, 'it is a record'),
      range('no range', undefined, 'a range is needed'),
      range('a row that is a text', { ...NAMED, startRowIndex: 'one' }, 'startRowIndex is a number from 0'),
      range('a row below 0', { ...NAMED, startRowIndex: -1 }, 'startRowIndex is a number from 0'),
      range('rows that are not there', { ...NAMED, endRowIndex: 1001 }, 'exceeds grid limits'),
      range('no cell', { ...NAMED, endRowIndex: 0 }, 'at least one cell'),
      row('all the rows', { deleteDimension: rows(0, 0, 1000) }, "You can't delete all the rows"),
      row('rows that do not exist', { deleteDimension: rows(0, 1000, 1001) }, 'Cannot delete rows that do not exist'),
      row('rows beyond the end', { insertDimension: rows(0, 1001, 1002) }, 'beyond the end of the sheet'),
      row('neither rows nor columns', { insertDimension: { range: { sheetId: 0, startIndex: 0, endIndex: 1 } } }, 'dimension is ROWS or COLUMNS'),
      row('an end before the start', { insertDimension: rows(0, 3, 3) }, 'name at least one'),
      row('no more rows', { appendDimension: { sheetId: 0, dimension: 'ROWS', length: 0 } }, 'dimension and length are needed'),
      cell('a cell that is a text', 'x', 'a cell is a record'),
      cell('more than 50,000 signs', { userEnteredValue: { stringValue: 'x'.repeat(50_001) } }, 'maximum of 50000 characters'),
      cell('a formula without =', { userEnteredValue: { formulaValue: 'SUM(A1)' } }, 'a formula begins with ='),
      cell('a number format that is not there', { userEnteredFormat: { numberFormat: { type: 'ROMAN' } } }, 'a number format has a', 'userEnteredFormat'),
      row('rows that are a text', { appendCells: { sheetId: 0, rows: 'x', fields: '*' } }, 'rows is a list'),
      row('more cells than the range', { updateCells: { range: { sheetId: 0, ...NAMED }, rows: [{ values: [{}, {}] }], fields: '*' } }, 'do not fit there'),
      row('a sheet without a name', { addSheet: { properties: { title: '' } } }, 'at most 100 characters'),
      row('a sheet with the number of another', { addSheet: { properties: { sheetId: 7 } } }, 'A sheet with id 7 already exists'),
      row('nothing to find', { findReplace: { find: '', replacement: 'x', allSheets: true } }, 'find is a text'),
      row('a pattern', { findReplace: { find: '.*', replacement: 'x', allSheets: true, searchByRegex: true } }, 'does not search by a pattern'),
      row('no mark', { createDeveloperMetadata: {} }, 'developerMetadata is missing'),
      mark('a mark without a key', { metadataKey: '' }, 'Must specify a metadata key'),
      mark('a mark with the number 0', { metadataId: 0 }, 'metadataId is a positive number'),
      place('a mark without a place', undefined, 'Must specify a location'),
      place('a mark on nothing', {}, 'Must specify a location'),
      place('a mark on two rows', { dimensionRange: { ...rows(0, 0, 2).range } }, 'one row or one column'),
      row('a filter with two ways', { deleteDeveloperMetadata: { dataFilter: { a1Range: 'A1', gridRange: NAMED } } }, 'a filter has one of'),
      row('a name with a space', { addNamedRange: { namedRange: { name: 'The totals', range: NAMED } } }, 'Invalid name: The totals'),
      row('a name that is there', { addNamedRange: { namedRange: { name: 'totals', range: NAMED } } }, 'already exists'),
      row('a named range that is not there', { deleteNamedRange: { namedRangeId: 'none' } }, 'No named range with id: none'),
      row('a lock that is not there', { deleteProtectedRange: { protectedRangeId: 1 } }, 'No protected range with id: 1'),
    ])).toEqual([])
    expect(await read('A1')).toEqual([['Name']])
  })

  it('is named for many ranges, and for the lock of somebody else', async () => {
    const at = `${V4}/${id}/values`
    const rest = (what: string, method: string, address: string, body: unknown, says: string): Wrong => [what, () => call(mia, method, address, body), 400, says]
    await order('share_file', { file: id, with: 'eddie', role: 'writer' })
    const lock = (await batch({ addProtectedRange: { protectedRange: { range: NAMED, editors: { users: ['member@acme.test'] } } } })).body.replies[0].addProtectedRange.protectedRange.protectedRangeId
    const eddie = await asPerson('eddie', 'spreadsheets')
    expect(await notRefused([
      rest('to read none', 'GET', `${at}:batchGet`, undefined, 'at least one range'),
      rest('a corner that is none', 'GET', `${at}/${encodeURIComponent('Sheet1!1A')}`, undefined, 'Unable to parse range'),
      rest('to clear none', 'POST', `${at}:batchClear`, { ranges: [] }, 'at least one range'),
      rest('to write without a range', 'POST', `${at}:batchUpdate`, { valueInputOption: 'RAW', data: [{ values: [['x']] }] }, 'a range is needed'),
      rest('to filter by nothing', 'POST', `${at}:batchGetByDataFilter`, { dataFilters: [] }, 'at least one data filter'),
      ['the lock of somebody else', () => call(eddie, 'POST', `${V4}/${id}:batchUpdate`, { requests: [{ deleteProtectedRange: { protectedRangeId: lock } }] }), 400, 'edit a protected cell'],
    ])).toEqual([])
    expect((await batch({ deleteProtectedRange: { protectedRangeId: lock } })).status).toBe(200)
  })

  it('stands in the cell of a formula', async () => {
    const formulas = { '=1 2': '#ERROR!', '=NOWHERE': '#NAME?', '=(1': '#ERROR!', '=1/0+1': '#DIV/0!', '=IF("yes",1,2)': '#VALUE!', '=AVERAGE(A2:A3)': '#DIV/0!', '=VLOOKUP("Carla",A1:B3,3,FALSE)': '#REF!', '=H4+1': '#DIV/0!' }
    await put(`H1:H${Object.keys(formulas).length}`, Object.keys(formulas).map(f => [f]))
    expect((await read('H1:H')).flat()).toEqual(Object.values(formulas))
  })
})
