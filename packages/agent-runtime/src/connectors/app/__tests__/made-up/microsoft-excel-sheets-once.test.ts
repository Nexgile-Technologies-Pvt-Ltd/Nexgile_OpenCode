/** Sheets at the made-up Microsoft 365, once and right wherever a line breaks and a session ends. */
import { expect, test } from 'bun:test'
import { excelWorld } from './excel-world.ts'

const w = excelWorld()
const file = w.FILE
const APRIL = { April: { rows: [['Item', 'Plan'], ['Rent', 1200]], cells: { B3: '=SUM(B2:B2)' }, formats: { 'B2:B3': '#,##0.00' } }, Other: { rows: [['x']] } }
const looks = async () => {
  const { value } = await w.get('worksheets')
  return JSON.stringify(await Promise.all(value.map(async ({ name, position }: any) => [name, position, await w.raw(name, 'A1:C4', 'formulas'), await w.raw(name, 'A1:C4', 'numberFormat'), await w.get(`worksheets/${name}/protection`)])))
}

w.everywhere([
  ['make-sheet', { file, name: 'May' }, APRIL],
  ['make-sheet', { file, name: 'May', like: 'April' }, APRIL],
  ['rename-sheet', { file, sheet: 'April', name: 'May' }, APRIL],
], looks)

test('a colleague who writes into the new sheet between two tries keeps what they wrote', async () => {
  await w.book(APRIL)
  const outcome = await w.lost('make-sheet', { file, name: 'May', like: 'April' }, () => w.writes('May', 'A2', 'mine'))
  expect(outcome).toMatchObject({ kind: 'not_known', message: expect.stringContaining('Somebody has written into the new sheet in the meantime: A2') })
  expect((await w.raw('May', 'A2:A2'))[0]).toEqual(['mine'])
})
