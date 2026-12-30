/** Excel of the made-up Microsoft 365 (BAS-3, #1982). The documents are named in `infra/dev/fake-apps/microsoft/workbook.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { addressOf, columnName, placeOf, readWorkbook, writeWorkbook, type Workbook } from '../../fake-apps/microsoft/xlsx.ts'
import { graphOf } from './graph-help.ts'
import { notRefused, type Wrong } from './help.ts'

let apps: FakeApps
beforeAll(async () => void (apps = await startFakeApps({ port: 0 })))
afterAll(() => apps.stop())
const { asPerson, asApp, call } = graphOf(() => apps)
let mia = ''
let id = ''
const make = (input: Record<string, unknown> = {}) => apps.do('microsoft', 'workbook', { in: 'mia', path: 'Payments.xlsx', tables: { Payments: [['Invoice', 'Amount'], ['4711', 120], ['4712', 80.5]] }, ...input }) as Promise<any>
beforeEach(async () => {
  apps.reset()
  mia = await asPerson('mia', 'Files.ReadWrite')
  id = (await make()).id
})
const book = (path: string) => `/me/drive/items/${id}/workbook${path}`
const session = (value: string | undefined) => (value === undefined ? undefined : { 'workbook-session-id': value })
const get = (path: string, access = mia, s?: string) => call(access, 'GET', book(path), undefined, session(s))
const post = (path: string, body: unknown = {}, access = mia, s?: string) => call(access, 'POST', book(path), body, session(s))
const patch = (path: string, body: unknown, s?: string) => call(mia, 'PATCH', book(path), body, session(s))
const remove = (path: string) => call(mia, 'DELETE', book(path))
const rows = async (table = 'Payments', s?: string) => (await get(`/tables/${table}/rows`, mia, s)).body.value.map((r: any) => r.values[0])
/** The status, the code and the second code, which says what to do. */
const refused = async (promise: Promise<{ status: number; body: any }>) => {
  const { status, body } = await promise
  return [status, body.error?.code, body.error?.innerError?.code]
}
const content = async () => new Uint8Array(await (await fetch((await call(mia, 'GET', `/me/drive/items/${id}/content`)).headers.get('location')!)).arrayBuffer())

describe('a table', () => {
  it('is read with its columns and rows, by path and by id, a part at a time', async () => {
    expect((await get('/tables')).body.value).toMatchObject([{ name: 'Payments', showHeaders: true, showTotals: false }])
    expect((await get('/tables/payments/columns')).body.value).toMatchObject([{ id: '1', name: 'Invoice', index: 0, values: [['Invoice'], ['4711'], ['4712']] }, { name: 'Amount', values: [['Amount'], [120], [80.5]] }])
    expect((await get('/tables/Payments/columns?$select=name')).body.value.map((c: any) => c.name)).toEqual(['Invoice', 'Amount'])
    expect((await get("/tables('Payments')/rows")).body.value).toEqual([{ index: 0, values: [['4711', 120]] }, { index: 1, values: [['4712', 80.5]] }])
    expect((await call(mia, 'GET', '/me/drive/root:/payments.xlsx:/workbook/worksheets/Sheet1/tables/Payments/rows?$top=1&$skip=1')).body.value).toEqual([{ index: 1, values: [['4712', 80.5]] }])
    // Excel names no next page
    expect((await get('/tables/Payments/rows?$top=1')).body['@odata.nextLink']).toBeUndefined()
    expect((await get('/tables/Payments/rows/$/itemAt(index=1)')).body.values).toEqual([['4712', 80.5]])
    expect((await get('/tables/Payments/headerRowRange')).body).toMatchObject({ address: 'Sheet1!A1:B1', values: [['Invoice', 'Amount']] })
    expect((await get('/tables/Payments/dataBodyRange')).body).toMatchObject({ address: 'Sheet1!A2:B3', rowCount: 2, valueTypes: [['String', 'Double'], ['String', 'Double']] })
  })

  it('takes rows at the end and between, changes and deletes them, and the downloaded file has them', async () => {
    expect(await post('/tables/Payments/rows', { values: [['4713', 1], ['4714', 2]], index: null })).toMatchObject({ status: 201, body: { index: 2, values: [[4713, 1], [4714, 2]] } })
    expect(await post('/tables/Payments/rows/add', { values: [['0', 0]], index: 0 })).toMatchObject({ status: 200, body: { index: 0 } })
    expect((await patch('/tables/Payments/rows/1', { values: [[null, 121]] })).body).toEqual({ index: 1, values: [['4711', 121]] })
    expect((await remove('/tables/Payments/rows/2')).status).toBe(200)
    expect(await rows()).toEqual([[0, 0], ['4711', 121], [4713, 1], [4714, 2]])
    const file = readWorkbook(await content())!
    expect(file.tables).toMatchObject([{ name: 'Payments', place: { top: 0, left: 0, bottom: 4, right: 1 } }])
    expect(file.sheets[0]!.cells.get('2,1')).toMatchObject({ value: 121 })
    expect((await call(mia, 'GET', `/me/drive/items/${id}`)).body.lastModifiedBy.user.displayName).toBe('Mia Member')
  })

  it('takes what is written as if a person typed it: numbers, formulas, and an apostrophe for text', async () => {
    await post('/tables/Payments/rows', { values: [['0042', '=SUM(B2:B3)'], ["'0042", '-1+2'], ['true', 'a & <b> "ü" 🧾\nx']] })
    expect(await rows()).toEqual([['4711', 120], ['4712', 80.5], [42, 200.5], ['0042', 1], [true, 'a & <b> "ü" 🧾\nx']])
    expect((await get("/worksheets/Sheet1/range(address='B4:B6')")).body.formulas).toEqual([['=SUM(B2:B3)'], ['=-1+2'], ['a & <b> "ü" 🧾\nx']])
    // A column whose format is text keeps what looks like a number
    await patch("/worksheets/Sheet1/range(address='A4')", { numberFormat: '@' })
    expect((await patch("/worksheets/Sheet1/range(address='A4')", { values: '0042' })).body).toMatchObject({ address: 'Sheet1!A4', values: [['0042']], text: [['0042']] })
  })

  it('without a row has one empty line, which the first row takes', async () => {
    await remove('/tables/Payments/rows/1')
    await remove('/tables/Payments/rows/0')
    expect(await rows()).toEqual([])
    expect((await post('/tables/Payments/rows', { values: [['5000', 5]] })).body.index).toBe(0)
    expect(await rows()).toEqual([[5000, 5]])
  })

  it('is made of a range, with names of its own or made up ones, and renamed and deleted', async () => {
    await patch("/worksheets/Sheet1/range(address='E1:F2')", { values: [['Name', 'Sum'], ['a', 1]] })
    const made = await post('/tables/add', { address: 'Sheet1!E1:F2', hasHeaders: true })
    expect(made).toMatchObject({ status: 200, body: { name: 'Table2', showHeaders: true } })
    expect(await rows('Table2')).toEqual([['a', 1]])
    expect((await patch('/tables/Table2', { name: 'Totals' })).body.name).toBe('Totals')
    expect(await refused(patch('/tables/Totals', { name: 'payments' }))).toEqual([409, 'conflict', 'itemAlreadyExists'])
    expect(await refused(post('/tables/add', { address: 'Sheet1!B2:E3', hasHeaders: true }))).toEqual([400, 'badRequest', 'invalidArgument'])
    await patch("/worksheets/Sheet1/range(address='H1:I1')", { values: [['x', 2]] })
    expect((await post('/worksheets/Sheet1/tables/add', { address: 'H1:I1', hasHeaders: false })).status).toBe(201)
    expect((await get('/tables/Table3/range')).body.values).toEqual([['Column1', 'Column2'], ['x', 2]])
    await remove('/tables/Totals')
    expect((await get('/tables?$select=name')).body.value.map((t: any) => t.name)).toEqual(['Payments', 'Table3'])
  })

  it('refuses rows of another width, places that are not there, and rows that would push another table away', async () => {
    for (const values of [[['only one']], [['a', 'b', 'c']], [], 'x', undefined, [['a', 1], ['b']]]) expect(await refused(post('/tables/Payments/rows', { values }))).toEqual([400, 'badRequest', 'invalidArgument'])
    expect(await refused(post('/tables/Payments/rows', { values: [['a', 1]], index: 9 }))).toEqual([400, 'badRequest', 'invalidArgument'])
    expect(await refused(post('/tables/Payments/rows', { values: [[{ a: 1 }, 1]] }))).toEqual([400, 'badRequest', 'invalidArgument'])
    expect(await rows()).toEqual([['4711', 120], ['4712', 80.5]])
    for (const path of ['/tables/Nothing/rows', '/tables/Payments/rows/2', '/tables/Payments/columns/Nothing', '/worksheets/Nothing', "/worksheets/Nothing/range(address='A1')"]) expect(await refused(get(path))).toEqual([404, 'notFound', 'itemNotFound'])
    await patch("/worksheets/Sheet1/range(address='A6:B7')", { values: [['x', 'y'], [1, 2]] })
    await post('/tables/add', { address: 'Sheet1!A6:B7', hasHeaders: true })
    expect(await refused(post('/tables/Payments/rows', { values: [['a', 1]] }))).toEqual([409, 'conflict', 'insertDeleteConflict'])
    expect(await refused(get('/pivotTables'))).toEqual([501, 'notImplemented', 'notImplementedUncategorized'])
    expect(await refused(call(mia, 'DELETE', book('/tables')))).toEqual([405, 'methodNotAllowed', 'methodNotAllowed'])
  })
})

it('a sheet: what is used, a range, a new one', async () => {
  expect((await get('/worksheets/Sheet1/usedRange(valuesOnly=true)?$select=address,values')).body).toMatchObject({ address: 'Sheet1!A1:B3', values: [['Invoice', 'Amount'], ['4711', 120], ['4712', 80.5]] })
  expect((await get("/worksheets/Sheet1/range(address='B2:C3')")).body).toMatchObject({ values: [[120, ''], [80.5, '']], valueTypes: [['Double', 'Empty'], ['Double', 'Empty']], rowIndex: 1, columnIndex: 1, cellCount: 4 })
  for (const address of ['nonsense', 'A0', 'A:1', '0:3', 'ZZZ1']) expect(await refused(get(`/worksheets/Sheet1/range(address='${address}')`))).toEqual([400, 'badRequest', 'invalidArgument'])
  // whole columns and rows: nothing of their cells, and no values for them
  for (const [address, shown, count] of [['A:B', 'Sheet1!A:B', 2_097_152], ['2:3', 'Sheet1!2:3', 32_768], ['$A1:B1048576', 'Sheet1!A:B', 2_097_152]] as const) {
    expect((await get(`/worksheets/Sheet1/range(address='${address}')`)).body).toMatchObject({ address: shown, cellCount: count, values: null, formulas: null, text: null, numberFormat: null })
    expect(await refused(patch(`/worksheets/Sheet1/range(address='${address}')`, { values: 'Due Date' }))).toEqual([400, 'badRequest', 'invalidArgument'])
  }
  expect(await refused(patch("/worksheets/Sheet1/range(address='A1:B2')", { values: [[1, 2]] }))).toEqual([400, 'badRequest', 'invalidArgument'])
  expect((await post('/worksheets/add', { name: "Q1 '27" })).status).toBe(201)
  expect(await refused(post('/worksheets', { name: 'sheet1' }))).toEqual([409, 'conflict', 'itemAlreadyExists'])
  await patch("/worksheets/Q1%20'27/range(address='A1:A2')", { values: 7 })
  expect((await get("/worksheets/Q1%20'27/usedRange")).body).toMatchObject({ address: "'Q1 ''27'!A1:A2", values: [[7], [7]] })
  expect((await remove('/worksheets/Sheet1')).status).toBe(204)
  expect(await refused(remove("/worksheets/Q1%20'27"))).toEqual([400, 'badRequest', 'unsupportedOperation'])
})

describe('a session', () => {
  it('that keeps nothing sees its own changes, and the file stays as it was', async () => {
    const made = await post('/createSession', { persistChanges: false })
    expect(made).toMatchObject({ status: 201, body: { persistChanges: false } })
    await post('/tables/Payments/rows', { values: [['a', 1]] }, mia, made.body.id)
    expect([(await rows('Payments', made.body.id)).length, (await rows()).length]).toEqual([3, 2])
    expect((await post('/closeSession', {}, mia, made.body.id)).status).toBe(204)
    expect(await refused(get('/tables', mia, made.body.id))).toEqual([404, 'notFound', 'invalidSessionReCreatable'])
  })

  it('ends after five minutes without a call, and belongs to one person and one file', async () => {
    const kept = (await post('/createSession', { persistChanges: true })).body.id
    await post('/tables/Payments/rows', { values: [['a', 1]] }, mia, kept)
    expect(await rows()).toHaveLength(3)
    await apps.forward(4 * 60_000)
    expect((await get('/tables', mia, kept)).status).toBe(200)
    await apps.forward(4 * 60_000)
    expect((await get('/tables', mia, kept)).status).toBe(200)
    await apps.forward(6 * 60_000)
    expect(await refused(get('/tables', mia, kept))).toEqual([404, 'notFound', 'invalidSessionReCreatable'])
    expect(await refused(get('/tables', mia, 'made-up'))).toEqual([404, 'notFound', 'invalidSessionReCreatable'])
    const another = (await post('/createSession')).body.id
    id = (await make({ path: 'Other.xlsx' })).id
    expect(await refused(get('/tables', mia, another))).toEqual([404, 'notFound', 'invalidSessionReCreatable'])
  })
})

describe('is refused', () => {
  it('an app in its own name, a person without the right, a file that is no workbook, one that is locked', async () => {
    const app = await asApp('Files.ReadWrite.All', 'Sites.ReadWrite.All')
    expect((await call(app, 'GET', `/users/member@acme.test/drive/items/${id}/workbook/tables`)).status).toBe(403)
    expect((await get('/tables', await asPerson('mia', 'Files.Read'))).status).toBe(403)
    expect((await call(await asPerson('adam', 'Files.ReadWrite.All'), 'GET', `/users/member@acme.test/drive/items/${id}/workbook/tables`)).status).toBe(403)
    await apps.do('microsoft', 'open', { in: 'mia', path: 'Payments.xlsx' })
    expect(await refused(post('/tables/Payments/rows', { values: [['a', 1]] }))).toEqual([409, 'conflict', 'accessConflict'])
    expect((await get('/tables')).status).toBe(200)
    id = ((await apps.do('microsoft', 'file', { in: 'mia', path: 'text.xlsx', text: 'no workbook' })) as any).id
    expect(await refused(get('/tables'))).toEqual([400, 'badRequest', 'unsupportedWorkbook'])
    id = ((await apps.do('microsoft', 'file', { in: 'mia', path: 'a.csv', text: 'a;b' })) as any).id
    expect(await refused(post('/createSession'))).toEqual([400, 'badRequest', 'unsupportedWorkbook'])
  })

  it('in a site who may only read there, reads', async () => {
    id = (await make({ in: 'Finance' })).id
    const at = (path: string) => `/sites/fabrikam.sharepoint.com:/sites/finance:/drive/items/${id}/workbook${path}`
    const victor = await asPerson('victor', 'Files.ReadWrite.All')
    expect((await call(victor, 'GET', at('/tables/Payments/rows'))).body.value).toHaveLength(2)
    expect((await call(victor, 'POST', at('/tables/Payments/rows'), { values: [['a', 1]] })).status).toBe(403)
    expect((await call(await asPerson('mia', 'Files.ReadWrite.All'), 'POST', at('/tables/Payments/rows'), { values: [['a', 1]] })).status).toBe(201)
  })

  it('a call that takes too long gets 504, and its work was done or not', async () => {
    await apps.do('microsoft', 'excel', { timeouts: 1 })
    expect(await refused(post('/tables/Payments/rows', { values: [['a', 1]] }))).toEqual([504, 'gatewayTimeout', 'gatewayTimeoutUncategorized'])
    expect(await rows()).toHaveLength(2)
    await apps.do('microsoft', 'excel', { timeouts: 1, done: true })
    expect((await post('/tables/Payments/rows', { values: [['a', 1]] })).status).toBe(504)
    expect(await rows()).toHaveLength(3)
  })

  it('more than 5 MB in one call, and more than 1,500 calls in ten seconds', async () => {
    expect(await refused(post('/tables/Payments/rows', { values: [['x'.repeat(5 * 1024 * 1024), 1]] }))).toEqual([413, 'payloadTooLarge', 'payloadTooLargeUncategorized'])
    const calm = await startFakeApps({ port: 0, now: () => new Date('2026-12-28T10:00:00Z') })
    try {
      const its = graphOf(() => calm)
      const access = await its.asPerson('mia', 'Files.ReadWrite')
      await calm.do('microsoft', 'workbook', { in: 'mia', path: 'a.xlsx', tables: { T: [['a'], [1]] } })
      const batch = { requests: Array.from({ length: 20 }, (_x, i) => ({ id: String(i), method: 'GET', url: '/me/drive/root:/a.xlsx:/workbook/tables' })) }
      const answers = (await Promise.all(Array.from({ length: 76 }, () => its.call(access, 'POST', '/$batch', batch)))).flatMap(a => a.body.responses)
      expect(answers.filter((a: any) => a.status === 200)).toHaveLength(1500)
      expect(answers.find((a: any) => a.status === 429).headers['retry-after']).toBe('1')
    } finally {
      await calm.stop()
    }
  })
})

describe('a file of Excel', () => {
  it('is the same after it was written and read, 5,000 rows too', () => {
    const cell = (value: any, formula: string | null = null) => ({ value, formula, format: null })
    const sheet = { name: 'A & "B"', hidden: false, cells: new Map([['0,0', cell('Näme')], ['0,1', cell('N')], ...Array.from({ length: 5000 }, (_x, i): [string, any][] => [[`${i + 1},0`, cell(` ${i} <&> 🧾\n`)], [`${i + 1},1`, cell(i / 3)]]).flat(), ['1,30', cell(true)], ['3,30', { value: 45_000.5, formula: null, format: 'dd.mm.yyyy "&"' }], ['4,30', { value: null, formula: null, format: '@' }], ['2,30', cell(3, '=1+"2"')]]) }
    const book: Workbook = { sheets: [sheet, { name: 'Hidden', hidden: true, cells: new Map() }], tables: [{ id: 1, name: 'T', sheet, place: { top: 0, left: 0, bottom: 5000, right: 1 }, header: true, totals: false }] }
    expect(readWorkbook(writeWorkbook(book))).toEqual(book)
    expect(readWorkbook(new Uint8Array([80, 75, 3, 4]))).toBeNull()
  })
  it('names columns as Excel does', () => {
    expect([0, 25, 26, 701, 702, 16_383].map(columnName)).toEqual(['A', 'Z', 'AA', 'ZZ', 'AAA', 'XFD'])
    expect(['XFD1048576', '$b$2:A1', 'XFE1', 'A1048577'].map(a => { const p = placeOf(a); return p && addressOf(p) })).toEqual(['XFD1048576', 'A1:B2', null, null])
  })
  it('is refused as a command when it is wrong', async () => {
    for (const input of [{ path: 'a.txt' }, { tables: {} }, { tables: { 'a b': [['x']] } }, { tables: { T: [] } }, { extra: 1 }]) await expect(make(input)).rejects.toThrow()
  })
})

it('says what is wrong in a call', async () => {
  const row = (what: string, call: () => Promise<any>, says: string, status = 400): Wrong => [what, call, status, says]
  await post('/worksheets', { name: 'Second' })
  // A table that came without a row of names
  const held = readWorkbook(await content())!
  held.tables[0]!.header = false
  const bare = (await call(mia, 'PUT', '/me/drive/root:/bare.xlsx:/content', writeWorkbook(held))).body.id
  const locked = (await make({ path: 'Locked.xlsx' })).id
  await apps.do('microsoft', 'open', { in: 'mia', path: 'Locked.xlsx' })
  expect(await notRefused([
    row('16 million cells', () => get("/worksheets/Second/range(address='B1:XFD1000')"), 'exceeded the maximum supported number'),
    row('a change of nothing', () => patch("/worksheets/Second/range(address='A1')", { colour: 'red' }), 'is what can be changed here'),
    row('a sheet with a sign that is not allowed', () => post('/worksheets', { name: 'a/b' }), 'A worksheet has a name of'),
    row('a table with a space in its name', () => patch('/tables/Payments', { name: 'All payments' }), 'A table has a name of'),
    row('the names of a table without them', () => call(mia, 'GET', `/me/drive/items/${bare}/workbook/tables/Payments/headerRowRange`), 'a row of names', 404),
    row('a session that perhaps keeps', () => post('/createSession', { persistChanges: 'yes' }), 'persistChanges is true or false'),
    row('a session that keeps, on a file that is held', () => call(mia, 'POST', `/me/drive/items/${locked}/workbook/createSession`, { persistChanges: true }), 'error', 409),
    row('the end of no session', () => post('/closeSession'), 'names the session'),
  ])).toEqual([])
})
