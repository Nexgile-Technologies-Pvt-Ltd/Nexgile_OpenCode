/** One workbook of Excel, from its first cell to its last chart. `at`: in which library it lies. */
import type { Here } from '../round.ts'
import { has } from './help.ts'

export async function excelRound(here: Here, folder: any, at: Record<string, any>): Promise<void> {
  const { read, make, change, start, before, part, name, mark } = here
  const { file } = await make('make-workbook', { name: `${mark}.xlsx`, folder, sheets: ['Costs', 'Notes'], ...at })
  const book = { file, ...at }
  /** The first cell of a range is read, and has to be this. */
  const holds = (sheet: string, cell: string, wanted: Record<string, any>) =>
    read('read-cells', { ...book, range: `${sheet}!${cell}` }, { has: (rows: any[]) => rows.some((row) => row.cells.some((one: any) => one.cell === cell && Object.entries(wanted).every(([kind, value]) => one[kind] === value))) })

  await read('list-sheets', book, { has: (all: any[]) => all.map((one) => one.sheet).join() === 'Costs,Notes' })
  await change('change-cells', {
    ...book, sheet: 'Costs', cells: [
      { cell: 'A1', text: 'Item' }, { cell: 'B1', text: 'Plan' }, { cell: 'C1', text: 'Real' }, { cell: 'A2', text: 'Rent' }, { cell: 'B2', number: '100' }, { cell: 'C2', number: '90' },
      { cell: 'A3', text: 'Power' }, { cell: 'B3', number: '20.5' }, { cell: 'C3', number: '30' }, { cell: 'A4', text: 'Travel' }, { cell: 'B4', number: '5' }, { cell: 'C4', number: '7' },
    ],
  })
  await holds('Costs', 'B3', { number: '20.5' })
  await read('calculate', { ...book, function: 'sum', range: 'Costs!B2:B4' }, { has: { number: '125.5' } })
  await start('workbook-changed', { file, own: true, quiet: 1, ...at }, { file }, { within: '10m' })

  await part(async () => {
    await change('change-cells', { ...book, sheet: 'Notes', cells: [{ cell: 'A1', text: name('a text') }, { cell: 'A2', text: 'b' }, { cell: 'A3', text: 'a' }, { cell: 'A4', text: 'c' }] })
    await change('format-cells', { ...book, range: 'Notes!A1:B1', bold: true, fill: '#FFFF00', width: '20' })
    const sorted = await change('sort-cells', { ...book, range: 'Notes!A1:A4', by: [{ column: 'A' }], hasHead: true })
    await holds('Notes', 'A2', { text: 'a' })
    await change('put-cells-back', { ...book, sheet: 'Notes', cells: sorted.cells })
    await holds('Notes', 'A2', { text: 'b' })
    await change('clear-cells', { ...book, range: 'Notes!A2:A3' })
    await change('insert-cells', { ...book, range: 'Notes!A1:B1', move: 'down' })
    await holds('Notes', 'A2', { text: name('a text') })
    await change('delete-cells', { ...book, range: 'Notes!A1:B1', close: 'up' })
    await holds('Notes', 'A1', { text: name('a text') })
    await change('merge-cells', { ...book, range: 'Notes!D1:E1' })
    await change('split-cells', { ...book, range: 'Notes!D1:E1' })
  })
  await part(async () => {
    const { sheet, used, state } = await change('make-sheet', { ...book, name: 'More' })
    const renamed = await change('rename-sheet', { ...book, sheet, name: 'Other' })
    const moved = await change('move-sheet', { ...book, sheet: renamed.sheet, position: 1 })
    await read('list-sheets', { ...book, sheet: 'Other' }, { has: (all: any[]) => all[0]?.position === 1 })
    await change('put-sheet-back', { ...book, sheet: renamed.sheet, before: renamed.before, position: moved.position, wasAt: moved.wasAt })
    await change('protect-sheet', { ...book, sheet, allow: ['sort'] })
    await read('list-sheets', { ...book, sheet }, { has: (all: any[]) => all[0]?.protected === true })
    await change('unprotect-sheet', { ...book, sheet })
    await change('delete-sheet', { ...book, sheet, used, state })
  })

  await part(async () => {
    const { table } = await change('make-table', { ...book, range: 'Costs!A1:C4', name: 'Costs1' })
    await read('list-tables', book, { has: has('table', table) })
    const looks = { ...book, table, column: 'Item' }
    await before('row-added', { file, table, ...at })
    const cells = (text: string) => ({ cells: [{ column: 'Item', text }, { column: 'Plan', number: '1' }, { column: 'Real', number: '2' }] })
    await change('add-rows', { ...book, table, rows: [cells(name('a row'))] })
    await read('read-rows', { ...book, table }, { has: (all: any[]) => all.some((one) => one.values[0] === name('a row')) })
    await start('row-added', { file, table, ...at }, { cells: (all: any[]) => all.some((one) => one.text === name('a row')) }, { within: '10m' })
    const { added: more } = await change('add-rows', { ...book, table, rows: [cells(name('two')), cells(name('three'))] })
    await change('take-rows-away', { ...book, table, added: more })
    await read('read-rows', { ...book, table }, { has: (all: any[]) => all.length === 5 && all.at(-1).values[0] === name('a row') })
    await read('find-row', { ...looks, value: 'Rent' }, { has: (all: any[]) => all.length === 1 && all[0].row === 2 })
    const changed = await change('change-row', { ...looks, value: 'Rent', cells: [{ column: 'Real', number: '95' }] })
    await holds('Costs', 'C2', { number: '95' })
    await change('put-cells-back', { ...book, sheet: 'Costs', cells: changed.cells })
    await change('delete-row', { ...looks, value: 'Travel' })
    const added = await change('add-column', { ...book, table, name: 'Left', formula: '=[@Plan]-[@Real]', formulas: true })
    await holds('Costs', 'D2', { number: '10' })
    await change('delete-column', { ...book, table, column: added.column, state: added.state })
    const sorted = await change('sort-table', { ...book, table, by: [{ column: 'Plan', down: true }] })
    await change('put-cells-back', { ...book, sheet: sorted.sheet, cells: sorted.cells })
    await change('filter-table', { ...looks, values: ['Rent'] }, { has: { shown: 1 } })
    await change('clear-table-filter', { ...book, table })
    const other = await change('change-table', { ...book, table, name: 'Costs2', totals: true, sums: [{ column: 'Plan', as: 'sum' }] })
    await change('put-table-back', { ...book, table: other.table, before: other.before })
    await change('delete-table-keep-cells', { ...book, table })
    await holds('Costs', 'A2', { text: 'Rent' })
  })
  await part(async () => {
    const { chart } = await change('make-chart', { ...book, range: 'Costs!A1:C3', kind: 'columns', name: 'Costs', title: name('a chart'), place: 'E2:L18' })
    await read('list-charts', book, { has: has('chart', chart) })
    await read('read-chart-as-picture', { ...book, chart, width: 480 })
    const changed = await change('change-chart', { ...book, chart, title: name('a changed chart'), legend: 'bottom' })
    await read('list-charts', book, { has: has('title', name('a changed chart')) })
    await change('put-chart-back', { ...book, chart: changed.chart, sheet: changed.sheet, before: changed.before })
    await change('delete-chart', { ...book, chart })
  })
  await read('list-named-ranges', book)
  await read('list-notes-in-workbook', book)
  const copy = await make('copy-workbook', { ...book, name: `${mark}, copy.xlsx`, folder })
  await read('read-file-facts', { file: copy.file, ...at }, { has: { name: `${mark}, copy.xlsx` } })
}
