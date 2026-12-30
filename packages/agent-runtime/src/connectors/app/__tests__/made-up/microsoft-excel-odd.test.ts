/** What Excel should never say and says all the same, how much goes at once, and changes that change nothing (ACT-1, #2135): nobody takes an odd answer for a good one, and no request goes out in vain. */
import { describe, expect, test } from 'bun:test'
import type { Json, JsonObject } from '../../../../contracts/index.ts'
import { excelWorld } from './excel-world.ts'
import { APP } from './microsoft-world.ts'

const w = excelWorld()
const { FILE } = w
const SHEETS: JsonObject = { April: { rows: [['Item', 'Amount'], ['Rent', 1200], ['Phone', 80]], tables: { Costs: 'A1:B3' } } }
/** From now on Excel answers at this address with something else in what it says. */
const says = (method: string, address: RegExp, other: (body: any) => Json) => w.onTheWay(async ([asked, url], send) => {
  const answer = await send()
  return asked === method && address.test(decodeURIComponent(url.pathname)) ? Response.json(other(await answer.json()), { status: answer.status }) : answer
})
const look = (start: string, chosen: JsonObject, remembered?: JsonObject | null) => w.connector.happened({ areaId: 'office', connection: 'desk', app: APP, start, version: '1', since: new Date(w.now().getTime() - 600_000), until: w.now(), chosen, ...(remembered !== undefined && { remembered }) })

describe('an odd answer', () => {
  const cases: ReadonlyArray<readonly [what: string, action: string, input: JsonObject, method: string, address: RegExp, other: (body: any) => Json, kind: string]> = [
    ['a text in place of a sum', 'calculate', { range: 'April!B2:B3', function: 'sum' }, 'POST', /\/functions\/sum$/i, (body) => ({ ...body, value: 'much' }), 'refused'],
    ['no number for the session', 'change-cells', { sheet: 'April', cells: [{ cell: 'B2', number: '1' }] }, 'POST', /\/createSession$/, () => ({ persistChanges: true }), 'not_sent'],
    ['a new chart without a name', 'make-chart', { kind: 'columns', range: 'April!A1:B3' }, 'POST', /\/charts\/add$/, ({ name: _, ...body }) => body, 'not_known'],
    ['no place for the cells in use', 'read-cells', { range: 'April' }, 'GET', /\/usedRange/, (body) => ({ ...body, address: 'April' }), 'refused'],
    ['fewer cells than were asked for', 'read-cells', { range: 'April!A1:B3' }, 'GET', /\/range\(address='A1:B3'\)$/, (body) => ({ ...body, values: body.values?.slice(1) }), 'refused'],
    ['a row that is shorter', 'read-cells', { range: 'April!A1:B3' }, 'GET', /\/range\(address='A1:B3'\)$/, (body) => ({ ...body, values: body.values?.map((row: Json[], at: number) => (at === 1 ? row.slice(1) : row)) }), 'refused'],
    ['a new table without a name', 'make-table', { range: 'April!D1:E2' }, 'POST', /\/tables\/add$/, ({ name: _, ...body }) => body, 'not_known'],
    ['not how many rows a table shows', 'filter-table', { table: 'Costs', column: 'Item', values: ['Rent'] }, 'GET', /\/visibleView/, () => ({}), 'not_known'],
  ]
  test.each(cases)('%s is never taken for a good one', async (_, action, input, method, address, other, kind) => {
    await w.book({ April: { ...(SHEETS.April as JsonObject), rows: [['Item', 'Amount', null, 'Day', 'Sum'], ['Rent', 1200, null, 'Monday', 5], ['Phone', 80]] } })
    expect(await w.ask(action, { file: FILE, ...input })).toMatchObject({ kind: 'done' })
    await w.book({ April: { ...(SHEETS.April as JsonObject), rows: [['Item', 'Amount', null, 'Day', 'Sum'], ['Rent', 1200, null, 'Monday', 5], ['Phone', 80]] } })
    says(method, address, other)
    expect(await w.ask(action, { file: FILE, ...input })).toMatchObject({ kind, code: 'bad_answer' })
  })
  test('no picture of a chart, no sheet in a workbook, and a file without a time', async () => {
    await w.book(SHEETS)
    const { chart } = await w.out('make-chart', { file: FILE, kind: 'columns', range: 'April!A1:B3' })
    says('GET', /\/image\(/, () => ({ value: null }))
    expect(await w.ask('read-chart-as-picture', { file: FILE, chart })).toMatchObject({ kind: 'refused', code: 'bad_answer' })
    says('GET', /\/worksheets$/, () => ({ value: [] }))
    await w.says('read-cells', { range: 'A1' }, 'has no sheet', 'refused')
    says('GET', /\/Budget\.xlsx$/, ({ lastModifiedDateTime: _, ...body }) => body)
    expect(await look('workbook-changed', { file: FILE })).toMatchObject({ ok: false, code: 'bad_answer' })
  })
})

describe('how much goes at once', () => {
  test('cells with more than 5 MB, and a formula that is longer than Excel takes', async () => {
    await w.book(SHEETS)
    const cells = Array.from({ length: 200 }, (_, at) => ({ cell: `D${at + 1}`, text: 'x'.repeat(30_000) }))
    await w.says('change-cells', { sheet: 'April', cells }, 'more than 5 MB', 'not_sent')
    expect(w.changes()).toEqual([])
    const formula = (signs: number) => `=1${'+1'.repeat((signs - 2) / 2)}`
    await w.says('change-cells', { sheet: 'April', formulas: true, cells: [{ cell: 'D1', formula: formula(8_194) }] }, 'at most 8192 characters', 'not_sent')
    await w.done('change-cells', { file: FILE, sheet: 'April', formulas: true, cells: [{ cell: 'D1', formula: formula(8_192) }] })
  }, 30_000)
  test('a place to insert, to delete and to merge', async () => {
    await w.book(SHEETS)
    for (const action of ['insert-cells', 'delete-cells']) await w.says(action, { range: 'April!D1:H10001', ...(action === 'insert-cells' ? { move: 'down' } : { move: 'up' }) }, 'at most 50,000')
    await w.says('merge-cells', { range: 'April!D1:H10001' }, 'too large for one cell')
    expect(w.changes()).toEqual([])
  })
  test('a formula for more rows than go at once', async () => {
    await w.book({ April: { rows: [['Item'], ...Array.from({ length: 50_001 }, () => ['x'])], tables: { Costs: 'A1:A50002' } } })
    await w.says('add-column', { table: 'Costs', name: 'Twice', formula: '=1+1', formulas: true }, 'at most 50,000 get a formula at once')
    expect(w.changes()).toEqual([])
  }, 60_000)
  test('a folder with more than a thousand files, and more workbooks than one look gives', async () => {
    for (let at = 0; at < 3; at++) await w.tell('workbook', { in: 'mia', path: `Costs/${at}.xlsx`, sheets: SHEETS, by: 'eddie' })
    w.later(300_000)
    const all = await look('workbook-changed', { folder: 'Costs' })
    expect(all.ok && all.entries.length).toBe(3)
    says('GET', /\/children$/, (body) => ({ ...body, value: Array.from({ length: 1_001 }, (_, at) => ({ ...body.value[0], id: `x${at}`, name: `${at}.txt` })), '@odata.nextLink': undefined }))
    expect(await look('workbook-changed', { folder: 'Costs' })).toMatchObject({ ok: false, code: 'bad_input', message: expect.stringContaining('more than 1,000 files') })
  })
})

describe('what changes nothing', () => {
  test('cells that hold it already are not written again, and nothing to put back asks for nothing', async () => {
    await w.book(SHEETS)
    const input = { file: FILE, sheet: 'April', cells: [{ cell: 'B2', number: '1200' }] }
    const { cells } = await w.out('change-cells', input)
    expect(w.changes()).toEqual([])
    w.asked.length = 0
    expect(await w.out('put-cells-back', { file: FILE, sheet: 'April', cells })).toEqual({ sheet: 'April', cells: [] })
    expect(w.asked.filter((one) => one.includes('/range('))).toEqual([])
  })
  test('cells that are put back while one of two blocks is as before: only the other one is written', async () => {
    await w.book(SHEETS)
    const { cells } = await w.out('change-cells', { file: FILE, sheet: 'April', cells: [{ cell: 'B2', number: '1' }, { cell: 'Z400', number: '2' }] })
    const { call, written } = w.callOf('put-cells-back', { file: FILE, sheet: 'April', cells })
    let count = 0
    w.onTheWay(async ([method], send) => { if (method === 'PATCH' && ++count > 1) throw new TypeError('The line broke.'); return send() })
    expect((await w.connector.write(call)).kind).toBe('not_known')
    w.onTheWay((_, send) => send())
    const between = [await w.raw('April', 'B2'), await w.raw('April', 'Z400')].flat(2)
    w.asked.length = 0
    expect((await w.connector.write({ ...call, memory: { ...call.memory!, known: written() } })).kind).toBe('done')
    expect([await w.raw('April', 'B2'), await w.raw('April', 'Z400')].flat(2)).toEqual([1200, ''])
    // the one that stood right already is not asked for once more
    expect(w.changes().filter((one) => one.startsWith('PATCH')).length).toBeLessThanOrEqual(between[0] === 1200 || between[1] === '' ? 2 : 3)
  })
  test('a new chart that gets the name it asked for is not named twice', async () => {
    await w.book(SHEETS)
    says('POST', /\/charts\/add$/, (body) => body)
    const { chart } = await w.out('make-chart', { file: FILE, kind: 'columns', range: 'April!A1:B3' })
    w.asked.length = 0
    await w.out('change-chart', { file: FILE, chart, title: 'Costs' })
    expect(w.changes().filter((one) => /\/charts\/[^/]+$/.test(one))).toEqual([])
  })
  test('a sheet without a chart says so', async () => {
    await w.book(SHEETS)
    await w.says('change-chart', { chart: 'Costs', title: 'x' }, 'has no chart.')
    await w.says('delete-chart', { chart: 'Costs', sheet: 'April' }, 'The sheet "April" has no chart.')
  })
  test('empty cells among empty ones, inserted or deleted, are done with the first look of the next try', async () => {
    for (const [action, input] of [['insert-cells', { range: 'April!D5:D6', move: 'down' }], ['delete-cells', { range: 'April!D5:D6', move: 'up' }]] as const) {
      await w.book({ April: { ...(SHEETS.April as JsonObject), rows: [...((SHEETS.April as any).rows as Json[]), [null, null, null, 'x']] } })
      const outcome = await w.lost(action, { file: FILE, ...input }, async () => w.writes('April', 'A9', 'Of a colleague'))
      expect({ action, ...outcome }).toMatchObject({ action, kind: 'done' })
      expect((await w.raw('April', 'D4')).flat()).toEqual(['x'])
    }
  })
})

describe('what somebody else does in the meantime', () => {
  test('cells that were to be cleared hold something new: nobody can say it, and nothing is cleared twice', async () => {
    await w.book(SHEETS)
    const outcome = await w.lost('clear-cells', { file: FILE, range: 'April!A2:B3' }, () => w.writes('April', 'B2', 7))
    expect(outcome).toMatchObject({ kind: 'not_known' })
    expect((await w.raw('April', 'B2')).flat()).toEqual([7])
  })
  test('a column that somebody has seen goes only as long as it holds the same', async () => {
    await w.book(SHEETS)
    const input = { file: FILE, table: 'Costs', column: 'Amount' }
    const agreed = await w.shown('delete-column', input)
    await w.writes('April', 'B3', 81)
    expect(await w.ask('delete-column', input, { agreed } as never)).toMatchObject({ kind: 'refused', message: expect.stringContaining('Somebody has written into the column "Amount"') })
    expect(w.changes()).toEqual([])
    await w.writes('April', 'B3', 80)
    expect(await w.ask('delete-column', input, { agreed } as never)).toMatchObject({ kind: 'done' })
  })
  test('a sheet that is protected in another way since', async () => {
    await w.book({ April: { rows: [['Item']] } })
    const outcome = await w.lost('protect-sheet', { file: FILE, sheet: 'April', allow: ['sort'] }, () => w.theirs('POST', 'worksheets/April/protection/protect', { options: { allowFormatCells: true } }), 'never arrives')
    expect(outcome).toMatchObject({ kind: 'not_known', message: expect.stringContaining('in another way') })
  })
  test('a chart that is deleted while it gets another kind', async () => {
    await w.book(SHEETS)
    const { chart } = await w.out('make-chart', { file: FILE, kind: 'columns', range: 'April!A1:B3' })
    const outcome = await w.lost('change-chart', { file: FILE, chart, kind: 'line', range: 'April!A1:B3' }, () => w.theirs('DELETE', `worksheets/April/charts/${encodeURIComponent(chart)}`), 'never arrives')
    expect(outcome).toMatchObject({ kind: 'not_known', message: expect.stringContaining('has deleted the chart') })
    expect(Object.keys(await w.charts())).toEqual([])
  })
  test('a large table that somebody changes while it is read: the first look waits, and a later one tells nothing half', async () => {
    const rows = (count: number) => [['Invoice', 'Amount', 'A', 'B', 'C'], ...Array.from({ length: count }, (_, at) => [`A-${at}`, at, 1, 2, 3])]
    const put = (count: number) => w.book({ April: { rows: rows(count) as never, tables: { Costs: `A1:E${count + 1}` } } }, { by: 'eddie' })
    await put(4_100)
    const chosen = { file: FILE, table: 'Costs' }
    let [isMoving, count] = [true, 4_100]
    w.onTheWay(async ([method, url], send) => {
      const answer = await send()
      // between two of its questions somebody writes
      if (isMoving && method === 'GET' && /\/range\(address=/.test(decodeURIComponent(url.pathname))) { isMoving = false; w.later(1_000); await put(++count) }
      return answer
    })
    expect(await look('row-added', chosen, null)).toMatchObject({ ok: false, code: 'bad_input', message: expect.stringContaining('is changing this workbook right now') })
    const first = await look('row-added', chosen, null)
    if (!first.ok) throw new Error(first.message)
    w.later(60_000)
    await put(++count)
    w.later(300_000)
    isMoving = true
    const moving = await look('row-added', chosen, first.remember!)
    expect(moving).toMatchObject({ ok: true, entries: [], remember: first.remember! })
    expect(isMoving).toBe(false)
    w.later(300_000)
    const after = await look('row-added', chosen, first.remember!)
    expect(after.ok && after.entries.length).toBe(2)
  }, 60_000)
})

describe('what a cell and a place can be', () => {
  test('a sheet whose first cells are empty is not taken for an empty one', async () => {
    await w.book({ April: { rows: [] , cells: { C3: 'x' } }, May: { rows: [] } })
    await w.done('format-cells', { file: FILE, range: 'April!A1', bold: true })
    const all = await w.out('list-sheets', { file: FILE })
    expect(all.map(({ sheet, used }: any) => [sheet, used])).toEqual([['April', expect.stringMatching(/^(A1:C3|C3)$/)], ['May', '']])
    const made = await w.out('make-sheet', { file: FILE, name: 'June', like: 'April' })
    expect((await w.raw('June', 'C3')).flat()).toEqual(['x'])
    expect(made.used).toMatch(/C3$/)
  })
  test('a sheet like an empty one is empty', async () => {
    await w.book({ April: { rows: [] } })
    expect(await w.out('make-sheet', { file: FILE, name: 'May', like: 'April' })).toMatchObject({ sheet: 'May', used: '' })
  })
  test('a name that stands for several places at once', async () => {
    await w.book({ April: { rows: [['a', 'b', 'c']] } }, { names: { Both: 'April!$A$1:$A$2' } })
    says('GET', /\/names\/Both\/range$/, (body) => ({ ...body, address: 'April!A1:A2,April!C1' }))
    await w.says('read-cells', { range: 'Both' }, 'names several places at once', 'refused')
  })
  test('a number as it was read, and a cell that was empty then', async () => {
    await w.book({ April: { rows: [['x', 0], [null, 5]] } })
    for (const [cell, was, is] of [['B1', '', 0], ['A2', '0', ''], ['B2', '', 5]] as const) {
      const outcome = await w.ask('change-cells', { file: FILE, sheet: 'April', cells: [{ cell, number: '9', was }] })
      expect({ cell, kind: outcome.kind, is: (await w.raw('April', cell)).flat() }).toEqual({ cell, kind: 'refused', is: [is] })
    }
    await w.done('change-cells', { file: FILE, sheet: 'April', cells: [{ cell: 'A2', number: '9', was: '' }, { cell: 'B2', number: '9', was: '5.0' }, { cell: 'B1', number: '9', was: '0' }] })
  })
  test('a table that hides the names of its columns gets none, and is left as it is', async () => {
    await w.book(SHEETS)
    const hides = (body: any): Json => (Array.isArray(body.value) ? { ...body, value: body.value.map((one: JsonObject) => ({ ...one, showHeaders: false })) } : { ...body, showHeaders: false })
    says('GET', /\/tables(\/Costs)?$/, hides)
    await w.says('add-column', { table: 'Costs', name: 'Paid by' }, 'shows no names of its columns')
    expect(w.changes()).toEqual([])
  })
  test('a formula that shows nothing is no empty cell', async () => {
    await w.book({ April: { rows: [[1]], cells: { B1: '=IF(A1=1,"",A1)' } } })
    expect(await w.ask('change-cells', { file: FILE, sheet: 'April', cells: [{ cell: 'B1', number: '9', was: '' }] })).toMatchObject({ kind: 'refused', code: 'version_changed' })
    expect((await w.raw('April', 'B1', 'formulas')).flat()).toEqual(['=IF(A1=1,"",A1)'])
  })
  test('a very small number is said as it is written', async () => {
    await w.book({ April: { rows: [['x']] } })
    const { cells } = await w.out('change-cells', { file: FILE, sheet: 'April', cells: [{ cell: 'B1', number: '0.0000001' }] })
    expect(cells.map(({ now }: any) => now)).toEqual(['0.0000001'])
    expect((await w.raw('April', 'B1')).flat()).toEqual([1e-7])
  })
  test('a formula in a cell for texts counts, and its cell is one for numbers then', async () => {
    await w.book({ April: { rows: [[1, 2]], formats: { C1: '@' } } })
    await w.done('change-cells', { file: FILE, sheet: 'April', formulas: true, cells: [{ cell: 'C1', formula: '=A1+B1' }] })
    expect([(await w.raw('April', 'C1')).flat(), (await w.raw('April', 'C1', 'formulas')).flat(), (await w.raw('April', 'C1', 'numberFormat')).flat()]).toEqual([[3], ['=A1+B1'], ['General']])
  })
  test('numbers in every form are written as Excel counts them', async () => {
    await w.book({ April: { rows: [['x']] } })
    const forms = [['007.50', 7.5], ['-0', 0], ['1e3', 1_000], ['+4', 4], ['.5', 0.5]] as const
    for (const [at, [number, is]] of forms.entries()) {
      const outcome = await w.ask('change-cells', { file: FILE, sheet: 'April', cells: [{ cell: `B${at + 1}`, number }] })
      // a form that is refused writes nothing, and one that is taken comes back as the number that it is
      expect({ number, value: (await w.raw('April', `B${at + 1}`)).flat()[0] }).toEqual({ number, value: outcome.kind === 'done' ? is : '' })
    }
  })
})
