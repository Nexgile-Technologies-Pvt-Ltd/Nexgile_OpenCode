/** Sheets that move, are locked or go at the made-up Microsoft 365, once and right wherever a line breaks and a session ends. */
import { excelWorld } from './excel-world.ts'

const w = excelWorld()
const file = w.FILE
const APRIL = { April: { rows: [['Item', 'Plan'], ['Rent', 1200]], cells: { B3: '=SUM(B2:B2)' }, formats: { 'B2:B3': '#,##0.00' } }, Other: { rows: [['x']] } }
const LOCKED = { April: { rows: [['x']], protected: true, allows: ['sort'] } }
const looks = async () => {
  const { value } = await w.get('worksheets')
  return JSON.stringify(await Promise.all(value.map(async ({ name, position }: any) => [name, position, await w.raw(name, 'A1:C4', 'formulas'), await w.raw(name, 'A1:C4', 'numberFormat'), await w.get(`worksheets/${name}/protection`)])))
}

w.everywhere([
  ['move-sheet', { file, sheet: 'April', position: 2 }, APRIL],
  ['put-sheet-back', { file, sheet: 'April', before: 'May', position: 1, positionBefore: 2 }, APRIL],
  ['protect-sheet', { file, sheet: 'April', allow: ['sort'] }, APRIL],
  ['unprotect-sheet', { file, sheet: 'April' }, LOCKED],
  ['delete-sheet', { file, sheet: 'Other', used: 'A1' }, APRIL],
], looks)
