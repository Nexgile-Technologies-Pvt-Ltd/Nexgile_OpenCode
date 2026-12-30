/** Cells that move, at the made-up Microsoft 365, once and right wherever a line breaks and a session ends. */
import { excelWorld } from './excel-world.ts'

const w = excelWorld()
const file = w.FILE
const BUDGET = { April: { rows: [['Item', 'Plan', 'Real'], ['Rent', 1200, 1250], ['Paper', 80, 65.5], ['Travel', 300, 0]], cells: { B5: '=SUM(B2:B4)', C5: '=SUM(C2:C4)' }, formats: { 'B2:C5': '#,##0.00' } } }
const SAME = { April: { rows: [['same'], ['same'], ['same'], ['same']] } }

w.everywhere([
  ['sort-cells', { file, range: 'April!A1:C4', by: [{ column: 'Plan' }] }, BUDGET],
  ['insert-cells', { file, range: 'April!A2:C3' }, BUDGET],
  ['insert-cells', { file, range: 'April!B:B', move: 'right' }, BUDGET],
  // whether a row was moved already is not to be seen in rows that are all the same
  ['insert-cells', { file, range: 'April!2:2' }, SAME],
  ['delete-cells', { file, range: 'April!A2:A2', mayHaveValues: true }, SAME],
  ['delete-cells', { file, range: 'April!A2:C3', mayHaveValues: true }, BUDGET],
  ['merge-cells', { file, range: 'April!A7:C8' }, BUDGET],
], async () => JSON.stringify([await w.raw('April', 'A1:H12', 'formulas'), await w.raw('April', 'A1:H12', 'numberFormat')]))
