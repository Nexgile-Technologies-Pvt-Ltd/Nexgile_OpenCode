/** Whole workbooks at the made-up Microsoft 365 (ACT-1): an empty one, one from a template, a copy, and the way of a budget from its template to the people who read it. */
import { describe, expect, test } from 'bun:test'
import { emptyWorkbook } from '@nexgile/agent-spec/file-templates'
import { unzipSync, zipSync } from 'fflate'
import type { JsonObject } from '../../../../contracts/index.ts'
import { excelWorld } from './excel-world.ts'

const w = excelWorld()
const FINANCE = 'https://fabrikam.sharepoint.com/sites/finance'
const rows = [['Item', 'Plan', 'Real'], ['Rent', 1200, 1200], ['Power', 310.5, 280], ['Travel', 90, 140.25]]
const BUDGET = { April: { rows, tables: { Costs: 'A1:C4' }, cells: { E1: '=SUM(Costs[Plan])' }, formats: { 'B2:C4': '#,##0.00' }, charts: { Costs: { data: 'A1:C4', kind: 'Pie' } } }, Notes: { rows: [['007']], hidden: true } }
const paths = (): string[] => ((w.state().drives.mia?.items ?? []) as Array<{ path: string }>).map((one) => one.path).filter((path) => path.includes('.')).sort()
async function finance(): Promise<string> {
  await w.tell('site', { site: 'Finance', app: 'write' })
  return (await w.out('find-libraries', { site: FINANCE }))[0].library
}
const sheets = async (file: string, library?: string) => (await w.out('list-sheets', { file, ...(library !== undefined && { library }) })).map(({ sheet, hidden }: any) => (hidden ? `(${sheet})` : sheet))
/** As Excel saves it: `Budget.xltx`, or with macros. */
function as(kind: string, bytes = emptyWorkbook(['Plan'])): Uint8Array {
  const parts = unzipSync(bytes)
  const name = '[Content_Types].xml'
  return zipSync({ ...parts, [name]: new TextEncoder().encode(new TextDecoder().decode(parts[name]).replace('openxmlformats-officedocument.spreadsheetml.sheet.main+xml', kind)) })
}
const lies = (path: string, bytes: Uint8Array | string) => w.done('put-file', { content: w.file(path.split('/').at(-1)!, bytes), ...(path.includes('/') && { folder: path.split('/').slice(0, -1).join('/') }) })

describe('make-workbook', () => {
  test('an empty one, that Excel opens at once, and that goes again', async () => {
    const input = { name: 'Budget 2027' }
    const { output } = (await w.done('make-workbook', input)) as any
    expect(output).toMatchObject({ name: 'Budget 2027.xlsx', kind: 'file', path: 'Budget 2027.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    expect(await sheets(output.file)).toEqual(['Sheet1'])
    await w.out('change-cells', { file: output.file, cells: [{ cell: 'Sheet1!A1', text: '007' }, { cell: 'Sheet1!B1', number: '12.5' }] })
    expect(await w.raw('Sheet1', 'A1:B1', 'values', 'Budget 2027.xlsx')).toEqual([['007', 12.5]])
    await w.undone('make-workbook', input, output)
    expect(paths()).toEqual([])
  })
  test('with its sheets, in a folder and in a library', async () => {
    const library = await finance()
    await w.out('make-folder', { name: '2027', library })
    const { output } = (await w.done('make-workbook', { name: 'Müller & Söhne.xlsx', folder: '2027', library, sheets: ['Jan', "Mia's <b> & co", '🙂'] })) as any
    expect(output).toMatchObject({ path: '2027/Müller & Söhne.xlsx', library })
    expect(await sheets('2027/Müller & Söhne.xlsx', library)).toEqual(['Jan', "Mia's <b> & co", '🙂'])
    expect(paths()).toEqual([])
  })
  test('from a workbook and from a template of Excel, with everything in it', async () => {
    await w.book(BUDGET)
    await w.out('make-workbook', { name: 'May', template: w.FILE })
    expect(await sheets('May.xlsx')).toEqual(['April', '(Notes)'])
    expect(await w.raw('April', 'A1:E4', 'formulas', 'May.xlsx')).toEqual(await w.raw('April', 'A1:E4', 'formulas'))
    expect(await w.out('list-charts', { file: 'May.xlsx' })).toEqual(await w.out('list-charts', { file: w.FILE }))
    // it is another workbook: what changes there changes nothing here
    await w.out('change-cells', { file: 'May.xlsx', cells: [{ cell: 'April!B2', number: '1' }] })
    expect(await w.raw('April', 'B2')).toEqual([[1200]])
    await w.out('make-folder', { name: 'Templates' })
    await lies('Templates/Budget.xltx', as('openxmlformats-officedocument.spreadsheetml.template.main+xml'))
    await w.out('make-workbook', { name: 'June', template: 'Templates/Budget.xltx' })
    expect(await sheets('June.xlsx')).toEqual(['Plan'])
    // the template itself says where a workbook of it comes from
    await w.says('change-cells', { file: 'Templates/Budget.xltx', cells: [{ cell: 'A1', number: '1' }] }, '"make-workbook" makes a workbook from it too')
  })
  test('a template in a library, and the workbook in the own OneDrive', async () => {
    const library = await finance()
    await w.done('put-file', { content: w.file('Budget.xlsx', emptyWorkbook(['Plan', 'Real'])), library })
    await w.says('make-workbook', { name: 'Mine', template: 'Budget.xlsx' }, 'has nothing at "Budget.xlsx"')
    await w.says('make-workbook', { name: 'Mine', fromLibrary: library }, 'Name the "template" too')
    expect(await w.out('make-workbook', { name: 'Mine', template: 'Budget.xlsx', fromLibrary: library })).toMatchObject({ path: 'Mine.xlsx' })
    expect(await sheets('Mine.xlsx')).toEqual(['Plan', 'Real'])
  })
  test('nothing is made when something is wrong', async () => {
    await w.book(BUDGET)
    await lies('Old.xls', 'old')
    await lies('Macro.xlsm', as('ms-excel.sheet.macroEnabled.main+xml'))
    await lies('Hidden macro.xlsx', as('ms-excel.sheet.macroEnabled.main+xml'))
    await lies('Notes.xlsx', 'some words')
    const before = paths()
    const cases: Array<[JsonObject, string]> = [
      [{ name: 'Budget' }, 'has something with the name "Budget.xlsx" already'], [{ name: 'a/b' }, 'is no name for OneDrive'], [{ name: ' ' }, 'It needs a name'], [{ name: 'Budget.xlsm' }, 'The new one is a workbook (.xlsx)'], [{ name: 'Budget.csv' }, 'The new one is a workbook (.xlsx)'],
      [{ name: 'B', folder: 'Nowhere' }, 'has nothing at "Nowhere"'], [{ name: 'B', sheets: ['a', 'A'] }, '"A" is there twice'], [{ name: 'B', sheets: ['a/b'] }, 'This is no name for a sheet'], [{ name: 'B', sheets: ['x'.repeat(32)] }, 'at most 31 characters'],
      [{ name: 'B', template: 'Budget.xlsx', sheets: ['a'] }, 'has the sheets of the template'], [{ name: 'B', template: 'Old.xls' }, 'of the old kind (.xls)'], [{ name: 'B', template: 'Macro.xlsm' }, 'has macros (.xlsm)'], [{ name: 'B', template: 'Hidden macro.xlsx' }, 'it has macros'],
      [{ name: 'B', template: 'Notes.xlsx' }, 'is no file of Excel'],
    ]
    for (const [input, words] of cases) await w.says('make-workbook', input, words)
    expect(paths()).toEqual(before)
  })
  test('two with the same name, when that is wanted; a point in the name is no ending', async () => {
    await w.out('make-workbook', { name: 'Budget 1.5' })
    expect(await w.out('make-workbook', { name: 'budget 1.5.XLSX', sameName: 'keep_both' })).toMatchObject({ name: 'budget 1.5 1.XLSX' })
    expect(paths()).toEqual(['Budget 1.5.xlsx', 'budget 1.5 1.XLSX'])
  })
})

describe('copy-workbook', () => {
  test('beside the original, with everything in it, and gone again', async () => {
    await w.out('make-folder', { name: 'Finance' })
    await w.tell('workbook', { in: 'mia', path: 'Finance/Budget.xlsx', sheets: BUDGET })
    const input = { file: 'Finance/Budget.xlsx', name: 'Budget May' }
    const { output } = (await w.done('copy-workbook', input)) as any
    expect(output).toMatchObject({ path: 'Finance/Budget May.xlsx' })
    expect(await sheets('Finance/Budget May.xlsx')).toEqual(['April', '(Notes)'])
    expect(await w.out('list-charts', { file: 'Finance/Budget May.xlsx' })).toHaveLength(1)
    await w.says('copy-workbook', { file: 'Finance/Budget.xlsx' }, 'has something with the name "Budget.xlsx" already')
    expect(await w.out('copy-workbook', { file: 'Finance/Budget.xlsx', sameName: 'keep_both' })).toMatchObject({ path: 'Finance/Budget 1.xlsx' })
    await w.undone('copy-workbook', input, output)
    expect(paths()).toEqual(['Finance/Budget 1.xlsx', 'Finance/Budget.xlsx'])
  })
  test('into a library and out of it, and the undo takes the copy and not the original', async () => {
    const library = await finance()
    await w.book(BUDGET)
    const there = (await w.done('copy-workbook', { file: w.FILE, toLibrary: library })).output as any
    expect(there).toMatchObject({ path: 'Budget.xlsx', library })
    expect(await sheets('Budget.xlsx', library)).toEqual(['April', '(Notes)'])
    const input = { file: 'Budget.xlsx', library, name: 'Second' }
    const second = (await w.done('copy-workbook', input)).output as any
    expect(second).toMatchObject({ path: 'Second.xlsx', library })
    await w.undone('copy-workbook', input, second)
    expect(await sheets('Budget.xlsx', library)).toEqual(['April', '(Notes)'])
    await w.says('list-sheets', { file: 'Second.xlsx', library }, 'could not be found', 'refused')
  })
  test('what is no workbook says so', async () => {
    await lies('Budget.xltx', as('openxmlformats-officedocument.spreadsheetml.template.main+xml'))
    await lies('Letter.docx', 'x')
    await w.says('copy-workbook', { file: 'Budget.xltx' }, 'This is a template (.xltx)')
    await w.says('copy-workbook', { file: 'Letter.docx' }, '"Letter.docx" is no workbook')
    await w.says('copy-workbook', { file: 'Gone.xlsx' }, 'has nothing at "Gone.xlsx"')
    await w.out('make-folder', { name: 'Finance' })
    await w.says('copy-workbook', { file: 'Finance' }, 'is a folder')
  })
  test('its answer is lost and the original is deleted: the copy is there once', async () => {
    await w.book(BUDGET)
    const { call, written } = w.callOf('copy-workbook', { file: w.FILE, name: 'Copy' })
    w.onTheWay(async ([, , init], send) => {
      const answer = await send()
      if (init.method === 'PUT') throw new TypeError('The line broke.')
      return answer
    })
    expect((await w.connector.write(call)).kind).toBe('not_known')
    w.onTheWay((_, send) => send())
    await w.out('delete-file', { file: w.FILE })
    expect(await w.connector.write({ ...call, memory: { ...call.memory!, known: written() } })).toMatchObject({ kind: 'done', output: { path: 'Copy.xlsx' } })
    expect(paths()).toEqual(['Copy.xlsx'])
  })
})

test('wherever the line breaks, there is one new workbook, and it is whole', async () => {
  const looks = async (path: string) => JSON.stringify([paths(), await sheets(path), await w.raw('April', 'A1:E4', 'formulas', path)])
  for (const [action, input] of [['make-workbook', { name: 'New', template: w.FILE }], ['copy-workbook', { file: w.FILE, name: 'New', folder: '2027' }]] as Array<[string, JsonObject]>) {
    const setUp = async () => {
      await w.book(BUDGET)
      await w.out('make-folder', { name: '2027', sameName: 'keep_both' })
      return input
    }
    await setUp()
    const { path } = await w.out(action, input)
    const right = await looks(path)
    expect(await w.broken(action, setUp, async (output, where) => expect({ where, path: output.path, looks: await looks(path) }).toEqual({ where, path, looks: right }))).toBeGreaterThanOrEqual(8)
    w.apps.reset()
    await w.signIn('mia')
  }
}, 60_000)

test('an area holds both to its folders and libraries', async () => {
  await w.book(BUDGET)
  await w.out('make-folder', { name: 'Finance' })
  await w.out('make-folder', { name: 'Other' })
  w.settings.only = { 'make-workbook': { folder: ['Finance'], template: ['Budget.xlsx'] }, 'copy-workbook': { file: ['Finance'], folder: ['Finance'] } }
  await w.says('make-workbook', { name: 'New' }, 'allow "folder" only for some folders')
  await w.says('make-workbook', { name: 'New', folder: 'Other' }, 'allow "folder" only for some folders')
  await w.says('make-workbook', { name: 'New', folder: 'Finance/../Other' }, 'allow "folder" only for some folders')
  await w.says('make-workbook', { name: 'New', folder: 'Finance', template: 'Other/Budget.xlsx' }, 'allow "template" only for some folders')
  await w.out('make-workbook', { name: 'New', folder: 'Finance', template: 'Budget.xlsx' })
  await w.says('copy-workbook', { file: 'Budget.xlsx', folder: 'Finance', name: 'x' }, 'allow "file" only for some folders')
  await w.out('copy-workbook', { file: 'Finance/New.xlsx', folder: 'Finance', name: 'Newer' })
  expect(paths()).toEqual(['Budget.xlsx', 'Finance/New.xlsx', 'Finance/Newer.xlsx'])
})

test('a budget from its template: 200 cells with formulas, a sorted table, a chart, a picture, and somebody who may read it', async () => {
  await w.tell('workbook', { in: 'mia', path: 'Template.xlsx', sheets: { Plan: { rows: [['Item', 'Net', 'Gross'], ...Array.from({ length: 100 }, (_, at) => [`Item ${at + 1}`, null, null])], tables: { Costs: 'A1:C101' }, formats: { 'B2:C101': '#,##0.00' } } } })
  const { file } = await w.out('make-workbook', { name: 'Budget 2027', template: 'Template.xlsx' })
  const net = (at: number) => ((at * 37) % 101) + 0.5
  const cells: JsonObject[] = Array.from({ length: 100 }, (_, at): JsonObject[] => [{ cell: `Plan!B${at + 2}`, number: String(net(at)) }, { cell: `Plan!C${at + 2}`, formula: `=ROUND(B${at + 2}*1.19,2)` }]).flat()
  expect(await w.out('change-cells', { file, cells, formulas: true })).toHaveProperty('cells.length', 200)
  await w.out('sort-table', { file, by: [{ column: 'Net', down: true }] })
  await w.out('make-chart', { file, range: 'Plan!A1:B11', kind: 'bars', title: 'The ten largest', place: 'E2:L20' })
  expect((await w.out('read-chart-as-picture', { file })).name).toBe('Chart 1.png')
  w.settings.only = { 'share-file': { mail: ['acme.test'] } }
  await w.out('share-file', { file, mail: 'editor@acme.test', may: 'read' })
  const values = (await w.raw('Plan', 'A2:C101', 'values', 'Budget 2027.xlsx')) as Array<[string, number, number]>
  const wanted = Array.from({ length: 100 }, (_, at) => [`Item ${at + 1}`, net(at), Math.round(net(at) * 119) / 100] as const).sort((one, other) => other[1] - one[1])
  expect(values.map((row) => row[1])).toEqual(wanted.map((row) => row[1]))
  for (const [, before, gross] of values) expect(Math.abs(gross - before * 1.19)).toBeLessThan(0.0051)
  expect((await w.raw('Plan', 'C2:C101', 'formulas', 'Budget 2027.xlsx')).every(([one], at) => one === `=ROUND(B${at + 2}*1.19,2)`)).toBe(true)
  // the template is as it was
  expect((await w.raw('Plan', 'B2:C101', 'values', 'Template.xlsx')).flat().every((one) => one === '')).toBe(true)
}, 30_000)
