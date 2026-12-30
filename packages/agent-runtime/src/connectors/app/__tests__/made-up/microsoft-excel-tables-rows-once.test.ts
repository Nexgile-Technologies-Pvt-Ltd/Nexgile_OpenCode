/** Rows and the order of a table at the made-up Microsoft 365, once and right wherever a line breaks and a session ends. */
import { excelWorld } from './excel-world.ts'

const w = excelWorld()
const file = w.FILE
const COSTS = { Costs: { rows: [['Item', 'Plan', 'Real'], ['Rent', 1200, 1200], ['Power', 310.5, 280], ['Travel', 90, 140.25]], cells: { E2: 'beside', A6: '=SUM(Costs[Plan])' }, tables: { Costs: 'A1:C4' }, formats: { 'B2:C4': '#,##0.00' } } }
const looks = async () => {
  const { value } = await w.get('tables')
  return JSON.stringify([value, await Promise.all(value.map(async ({ name }: any) => [(await w.get(`tables/${name}/range`)).address, (await w.get(`tables/${name}/columns/1/filter`)).criteria])), await w.raw('Costs', 'A1:G8', 'formulas'), await w.raw('Costs', 'A1:G8', 'numberFormat')])
}

w.everywhere([
  ['change-row', { file, column: 'Item', value: 'Power', cells: [{ column: 'Item', text: 'Heat' }, { column: 'Real', number: '300' }] }, COSTS],
  ['change-row', { file, row: 3, cells: [{ column: 'Item', text: 'Heat' }, { column: 'Real', number: '300' }] }, COSTS],
  ['delete-row', { file, column: 'Item', value: 'Power' }, COSTS],
  ['delete-row', { file, row: 4 }, COSTS],
  ['delete-row', { file, row: 2 }, { Costs: { rows: [['Item'], ['only']], tables: { Costs: 'A1:A2' } } }],
  ['sort-table', { file, by: [{ column: 'Plan' }] }, COSTS],
], looks)
