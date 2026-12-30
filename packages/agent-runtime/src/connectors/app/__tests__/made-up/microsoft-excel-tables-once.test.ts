/** Tables at the made-up Microsoft 365, once and right wherever a line breaks and a session ends. */
import { excelWorld } from './excel-world.ts'

const w = excelWorld()
const file = w.FILE
const COSTS = { Costs: { rows: [['Item', 'Plan', 'Real'], ['Rent', 1200, 1200], ['Power', 310.5, 280], ['Travel', 90, 140.25]], cells: { E2: 'beside', A6: '=SUM(Costs[Plan])' }, tables: { Costs: 'A1:C4' }, formats: { 'B2:C4': '#,##0.00' } } }
const TOTALS = { Costs: { ...COSTS.Costs, rows: [...COSTS.Costs.rows, ['All', '=SUBTOTAL(109,[Plan])', null]], cells: {}, tables: { Costs: 'A1:C5' }, totals: ['Costs'] } }
const looks = async () => {
  const { value } = await w.get('tables')
  return JSON.stringify([value, await Promise.all(value.map(async ({ name }: any) => [(await w.get(`tables/${name}/range`)).address, (await w.get(`tables/${name}/columns/1/filter`)).criteria])), await w.raw('Costs', 'A1:G8', 'formulas'), await w.raw('Costs', 'A1:G8', 'numberFormat')])
}

w.everywhere([
  ['make-table', { file, range: 'Costs!A1:C4', name: 'Budget', style: 'light 9' }, { Costs: { ...COSTS.Costs, cells: {}, tables: {} } }],
  ['change-table', { file, name: 'Budget', sums: [{ column: 'Plan', as: 'sum' }], style: 'dark 3' }, COSTS],
  ['change-table', { file, totals: false }, TOTALS],
  ['put-table-back', { file, table: 'Costs', before: { name: 'Budget', totals: true, style: 'light 1', row: [{ column: 'Item', kind: 'text', text: 'Sum' }, { column: 'Plan', kind: 'formula', text: '=SUBTOTAL(109,[Plan])' }] } }, COSTS],
  ['delete-table-keep-cells', { file }, TOTALS],
], looks)
