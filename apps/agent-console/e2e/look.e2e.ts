import { test } from './support/bench.ts'
import { answerOf, talking } from './support/talk.ts'
const BY_MONTH = { columns: [{ title: 'Month', field: 'month' }, { title: 'Turnover', field: 'amount', how: 'sum', unit: 'EUR' }], split: 'product' }
const reads = { tool: 'list-turnover', input: { first: '2026-01', last: '2026-06' } }
test('look', async ({ context, bench }) => {
  await bench.tell('sheets', { area: 'sheet-one', says: {
    'Make me a chart of the turnover by month.': [reads, { tool: 'show-sheet', input: { kind: 'chart', title: 'Turnover by month', data: [{ source: 1, ...BY_MONTH }], chart: { form: 'line' } } }, 'Here is the turnover of the two products [source 1]. Lamps fell in May.'],
    'As columns, and only the first quarter.': [{ tool: 'list-turnover', input: { first: '2026-01', last: '2026-03' } }, { tool: 'show-sheet', input: { sheet: 1, kind: 'chart', title: 'Turnover by month', data: [{ source: 2, ...BY_MONTH }], chart: { form: 'columns' } } }, 'These are the columns [source 2].'],
  } })
  const talk = await talking(bench, context, 'Make me a chart of the turnover by month.', { area: 'sheet-one' })
  const { page } = talk
  page.on('console', (m) => console.log(m.type(), m.text().slice(0, 300)))
  page.on('pageerror', (m) => console.log('PAGEERROR', String(m).slice(0, 600)))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.waitForTimeout(3000)
  await page.screenshot({ path: '/tmp/look/1.png' })
  console.log('HEARD1', JSON.stringify((await bench.tell('sheets', { area: 'sheet-one' })).answers.at(-1)).slice(0, 1000))
  await talk.write('As columns, and only the first quarter.')
  await page.waitForTimeout(3000)
  await page.screenshot({ path: '/tmp/look/2.png' })
  console.log('HEARD', JSON.stringify(await bench.tell('sheets', { area: 'sheet-one' })).slice(0, 3000))
  console.log(JSON.stringify(await answerOf(talk, 2)).slice(0, 1500))
})
