/** Charts at the made-up Microsoft 365, once and right wherever a line breaks and a session ends. */
import { excelWorld } from './excel-world.ts'

const w = excelWorld()
const file = w.FILE
const rows = [['Item', 'Plan', 'Real'], ['Rent', 1200, 1200], ['Power', 310.5, 280]]
const PLAIN = { April: { rows } }
const WITH = { April: { rows, charts: { Costs: { data: 'A1:C3', title: 'Costs' }, Other: { data: 'A1:B3', kind: 'Pie' } } } }

w.everywhere([
  ['make-chart', { file, range: 'April!A1:C3', kind: 'line', name: 'Costs', title: 'Costs in April', legend: 'top', valueAxis: { from: '0', title: 'EUR' }, place: 'E2:L18' }, PLAIN],
  ['change-chart', { file, chart: 'Costs', name: 'April', title: 'Costs in April', legend: 'none', categoryAxis: { title: 'Item' }, series: [{ series: 'Real', name: 'Paid' }], place: 'E2:L18' }, WITH],
  ['change-chart', { file, chart: 'Costs', kind: 'bars', was: 'columns', range: 'April!A1:C3', title: 'Bars' }, WITH],
  ['put-chart-back', { file, chart: 'Costs', before: { kind: 'line', range: 'April!A1:C3', name: 'Lines', title: 'Old', series: [{ series: 'Real', name: 'Paid' }] } }, WITH],
  ['delete-chart', { file, chart: 'Costs' }, WITH],
], async () => JSON.stringify([await w.charts(), await w.raw('April', 'A1:D5')]))
