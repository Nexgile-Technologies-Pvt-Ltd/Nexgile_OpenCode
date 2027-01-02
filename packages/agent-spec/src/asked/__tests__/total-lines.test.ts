/** PRV-6 (#2481): which tables can have a line "Total" among their lines, and what their rows are asked for. `across/__tests__/totals.integration.ts` of platform-api asks a real source. */
import { expect, test } from 'bun:test'
import { object } from '../../meanings/across/__tests__/company.ts'
import { type Askable, askableOf, checkQuestion, HOLDS_TOTALS, mayHoldTotals } from '../index.ts'

type Field = Parameters<typeof object>[3][string]
const text = (title: string, more: object = {}) => ({ type: 'string', title, agents_may: ['show', 'group', 'join'], ...more }) as Field
const amount = { type: 'string', format: 'decimal', title: 'Turnover', unit: 'pcs', agents_may: ['show', 'add_up'] } as Field
const objects = {
  list: { ...object('list', 'erp', ['region', 'month'], { region: text('Region'), month: text('Month', { enum: ['Jan', 'Feb', 'Total'] }), state: text('State', { enum: ['open', 'closed'] }), day: text('Day', { format: 'date' }), turnover: amount }), title: 'Turnover by region' },
  customer: { ...object('customer', 'erp', ['no'], { no: text('Number'), city: text('City') }), title: 'Customers' },
  invoice: { ...object('invoice', 'erp', ['no'], { no: text('Number'), customer_no: text('Customer'), turnover: amount }), title: 'Invoices' },
  'sales-of-site': { ...object('sales-of-site', 'erp', ['site_id', 'month'], { site_id: text('Site'), month: { type: 'integer', title: 'Month', agents_may: ['show', 'group'] } as Field, sold: amount }), title: 'Sales of each site' },
  site: { ...object('site', 'erp', ['id'], { id: text('Number'), name: text('Name') }), title: 'Sites' },
}
const links = { of: { title: 'is of', from: { object: 'invoice', fields: ['customer_no'] }, to: { object: 'customer', fields: ['no'] }, many: 'from' }, at: { title: 'is of', from: { object: 'sales-of-site', fields: ['site_id'] }, to: { object: 'site', fields: ['id'] }, many: 'from' } }
const world: Askable = askableOf({ objects, links, numbers: {}, things: {}, matches: {}, examples: {} } as never, Object.keys(objects), () => true, ['sales'])
function looks(query: string) {
  const checked = checkQuestion(query, world, { today: '2026-12-31', limit: 500 })
  if (!checked.ok) throw new Error(`${query}: ${checked.problems.map(({ message }) => message).join(' ')}`)
  return mayHoldTotals(checked.question, world)
}
const SUM = 'SELECT sum(turnover) AS x FROM list'
/** What the sentence is, when the table has these words, and so many rows with and without them, and so much of the sum. */
const said = (query: string, words: Array<[string, string]>, line: Array<string | null>): string | null => looks(query)[0]!.further(words)?.note(words, line) ?? null

test('each text is asked for words of its own, and one with a list of values only when a total is in it', () => {
  const found = looks(SUM)
  expect(found.map(({ of }) => of)).toEqual(['list region', 'list month'])
  expect(found[0]!.asks.among.texts).toEqual(expect.arrayContaining(['Total', 'TOTAL', 'Gesamt', 'All', 'All regions', 'Alle Regionen', '合計']))
  expect(found[1]!.asks.among.texts).toEqual(['Total'])
  // the whole table, and no condition of the question
  expect(looks(`${SUM} WHERE month = 'Jan'`)[0]!.asks.values.where).toBe(null)
  expect(found[0]!.further([])).toBe(null)
})
test('tables that belong together are not asked, unless a list of numbers stands between them', () => {
  for (const query of ['SELECT sum(turnover) AS x FROM invoice', 'SELECT count(*) AS n FROM customer', 'SELECT c.city, sum(i.turnover) AS x FROM invoice i JOIN customer c ON c.no = i.customer_no GROUP BY c.city']) expect([query, looks(query)]).toEqual([query, []])
  // the list has the number of a region, and another table its name: "All regions"
  expect(looks('SELECT s.name, sum(l.sold) AS x FROM sales_of_site l JOIN site s ON s.id = l.site_id GROUP BY s.name').map(({ of }) => of)).toEqual(['sales-of-site site_id', 'site id', 'site name'])
  expect(looks('SELECT count(*) AS n FROM site')).toEqual([])
  expect(looks('SELECT region, turnover FROM list')).toEqual([])
  expect(looks('SELECT region, turnover FROM list ORDER BY turnover DESC').length).toBe(2)
})
test('a word that says it by itself is a total, when these lines have a large part of the sum', () => {
  const note = `"Region" of "Turnover by region" ${HOLDS_TOTALS}, "Total" 12, and they count here like any other line.`
  for (const [total, others, is] of [['600', '600', note], ['590', '600', note], ['300', '600', note], ['30', '970', null], ['0', '0', null], ['600', null, null]] as const) expect([total, others, said(SUM, [['Total', '12']], ['12', '36', total, others])]).toEqual([total, others, is])
  // these alone are asked for, or one other is beside them
  expect(said(SUM, [['Total', '12']], ['12', '0', '600', null])).toBe(null)
  expect(said(SUM, [['Total', '1']], ['1', '1', '600', '600'])).toBe(null)
  expect(said('SELECT avg(turnover) AS x FROM list', [['Total', '12']], ['12', '36', '20', '110'])).toBe(note)
  expect(said('SELECT count(DISTINCT region) AS n FROM list', [['Total', '12']], ['12', '36'])).toBe(note)
})
test('"All" is one only where the sums say so', () => {
  const note = `"Region" of "Turnover by region" ${HOLDS_TOTALS}, "All" 3, and they count here like any other line.`
  for (const [total, others, is] of [['600', '600', note], ['300', '600', note], ['1200', '600', note], ['602', '600', note], ['650', '600', null], ['110', '600', null]] as const) expect([total, others, said(SUM, [['All', '3']], ['3', '6', total, others])]).toEqual([total, others, is])
  expect(said('SELECT avg(turnover) AS x FROM list', [['All', '3']], ['3', '6', '600', '600'])).toBe(note)
  expect(said('SELECT avg(turnover) AS x FROM list', [['All', '3']], ['3', '6', '200', '630'])).toBe(null)
  expect(said('SELECT count(*) AS n FROM list', [['All', '3']], ['3', '6'])).toBe(null)
})
