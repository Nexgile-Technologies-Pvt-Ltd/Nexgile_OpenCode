/**
 * An Excel file as data (FIL-3): the example package "bulk-order" in the running program, with real files that somebody hands in, to what the run
 * gives. What the reader makes of each kind of cell is tested beside it (`file-readers/src/__tests__/table-rows.test.ts`).
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { error, excelFile, formatted, type SheetParts, type Value } from '@nexgile/file-readers/testing/excel-file'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/bulk-order')
const files = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(EXAMPLE, file)))]))
const AREA = '/api/v1/areas/finance'

let t: TestInstallation
let program: Program
let shop: TestCaller
let olga: TestCaller
beforeAll(async () => {
  t = await createInstallation((text) => text.replace('    timeZone: Europe/Berlin\n', '    timeZone: Europe/Berlin\n    features: [files]\n'))
  program = await t.start({ env: t.env })
  shop = await addKey(program, 'finance', 'builder')
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  for (const area of ['finance', 'sales']) {
    const result = await program.runtime.releases.activate({ areaId: area, releaseId: await installedRelease(program, { files }, area), actor: { kind: 'person', id: 'test' }, reason: 'It is tested' })
    if (result.kind === 'refused') throw new Error(result.message)
  }
})
afterAll(async () => {
  await t?.drop()
})

const DAYS = ['dd.mm.yyyy', '00000']
const LINES: Value[][] = [
  ['Order of Example Works'], ['Delivery', 'Dock 4'], [],
  ['Pieces', 'Part number', 'Needed by', 'Remark'],
  // numbers written as text, as they come out of another program
  ['1.200', formatted(471, 1), formatted(46_477, 0), 'Call first\nthen deliver'], [3, 'P-20', null, null], [], [5, 'P-99', formatted(46_479, 0), '=1+1'],
]
const PRICES: Value[][] = [[null, 'Agreed', 'Agreed'], [null, 'Price, net', 'Price, gross'], ['00471', 0.05, 0.06], ['P-20', 12.5, 14.88]]
const order = (lines: Value[][] = LINES, more: Partial<SheetParts> = {}) => excelFile({ formats: DAYS, sheets: [{ name: 'Notes', state: 'hidden', rows: [['do not ship']] }, { name: 'Order', rows: lines, ...more }, { name: 'Agreed prices', rows: PRICES }] })

const handIn = async (bytes: Uint8Array, name = 'order.xlsx', caller = shop, area = AREA): Promise<string> => {
  const { status, body } = await call(program, caller, 'POST', `${area}/files?name=${encodeURIComponent(name)}`, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }))
  if (status !== 201) throw new Error(JSON.stringify(body))
  return body.id
}
/** The run at its end, what it gives and what the record says. */
async function taken(file: string) {
  const { status, body } = await call(program, shop, 'POST', `${AREA}/workflows/take-order/runs`, { input: { number: crypto.randomUUID(), file } })
  if (status !== 201) throw new Error(JSON.stringify(body))
  let run: any
  await until(`the end of ${body.runId}`, async () => ['done', 'failed'].includes((run = (await call(program, olga, 'GET', `${AREA}/runs/${body.runId}`)).body).state), 40_000)
  const events = ((await call(program, olga, 'GET', `${AREA}/runs/${body.runId}/events`)).body.events as Array<{ event: Record<string, any> }>).map(({ event }) => event)
  return { state: run.state as string, output: events.find(({ type }) => type === 'run.finished')?.output, problem: events.find(({ type }) => type === 'step.finished')?.problem?.message ?? null, rows: events.filter(({ type }) => type === 'file.rows'), events }
}

describe('an order as an Excel file', () => {
  test('becomes lines with their amounts, and the record says which sheet gave how many rows', async () => {
    const file = await handIn(order())
    const { state, output, rows, problem } = await taken(file)
    expect([state, problem]).toEqual(['done', null])
    expect(output).toEqual({
      lines: [
        // with the zeros in front that Excel shows, and the day as Excel has it
        { part: '00471', pieces: 1200, needed: '2027-03-31', remark: 'Call first\nthen deliver', price: '0.05', total: '60.00' },
        { part: 'P-20', pieces: 3, price: '12.5', total: '37.5' },
      ],
      total: '97.50', without_price: 1,
    })
    expect(rows).toEqual([
      { type: 'file.rows', v: 1, step: 'order', file, result: 'lines', sheet: 'Order', rows: 3 },
      { type: 'file.rows', v: 1, step: 'order', file, result: 'prices', sheet: '2', rows: 2 },
    ])
  })

  test('that cannot be read as it is ends the step, and the person hears where', async () => {
    const at = (row: number, column: number, value: Value) => LINES.map((cells, r) => (r === row - 1 ? cells.map((cell, c) => (c === column ? value : cell)) : cells))
    const said = async (bytes: Uint8Array, name?: string) => {
      const { state, problem, events } = await taken(await handIn(bytes, name))
      expect(state).toBe('failed')
      // a message is kept in the record: what stands in the cell is not in it
      expect(JSON.stringify(events.filter(({ type }) => type !== 'run.started'))).not.toContain('about nine')
      return problem as string
    }
    expect(await said(order(at(6, 0, 'about nine')))).toContain('results.lines.rows_of: In row 6 the cell of "Pieces" (A6) is not a whole number. It is a text there that is not written as in the language "de".')
    expect(await said(order(at(6, 0, error('#REF!'))))).toContain('In row 6 the cell of "Pieces" (A6) holds the error #REF!. Repair it in the file.')
    expect(await said(order(at(4, 0, 'Quantity')))).toContain('The heading "Pieces" is not in this table')
    expect(await said(excelFile({ sheets: [{ name: 'Order', rows: LINES.map((row) => row.map((cell) => (typeof cell === 'object' ? null : cell))).filter((row) => row[1] !== null) }] }))).toContain('The file has no sheet number 2. It shows 1 sheet.')
    expect(await said(new TextEncoder().encode('Dear all, about nine pieces please'), 'letter.txt')).toContain('has the headings of the columns')
    expect(await said(new Uint8Array([0x50, 0x4b, 3, 4, ...new Uint8Array(200)]), 'order.xlsx')).toContain('The rows of the file cannot be read.')
    const pdf = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n')
    expect(await said(pdf, 'order.pdf')).toContain('Rows are read from Excel workbooks and from tables that are written as text (CSV).')
  })
})

test('the file of another case has no rows here, also when its number is known', async () => {
  const theirs = await handIn(order())
  expect((await taken(theirs)).state).toBe('done')
  const { store, keys } = { store: program.runtime.store, keys: program.runtime.settings.encryptionKeys }
  const { StoredCaseFiles } = await import('@nexgile/agent-runtime/people')
  const reader = new StoredCaseFiles({ store, keys, pictures: { pages: { read: async () => [] }, isOn: () => true } })
  const table = { sheet: 'Order', columns: { part: { heading: 'Part number' } } }
  const [{ case_id: owner }] = (await t.owner`select case_id from files where id = ${theirs}`) as Array<{ case_id: string }>
  const rowsFor = (areaId: string, caseId: string, id = theirs) => reader.rows({ areaId, caseId }, id, { table, timeZone: 'UTC' })
  expect(await rowsFor('finance', owner!)).toMatchObject({ ok: true, rows: [{ part: '00471' }, { part: 'P-20' }, { part: 'P-99' }] })
  expect([await rowsFor('finance', crypto.randomUUID()), await rowsFor('sales', owner!), await rowsFor('finance', owner!, `file-${crypto.randomUUID()}`)]).toEqual([null, null, null])
  // an area that takes no files has none that a step could take rows of
  const off = new StoredCaseFiles({ store, keys, pictures: { pages: { read: async () => [] }, isOn: () => false } })
  expect(await off.rows({ areaId: 'finance', caseId: owner! }, theirs, { table, timeZone: 'UTC' })).toMatchObject({ ok: false, message: expect.stringContaining('"features: [files]"') })
})
