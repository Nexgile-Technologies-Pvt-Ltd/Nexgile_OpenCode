/** PRV-6 (#2481): two customers with one name are one line of a query that groups by it. What a source answers with is made up here; `with-map.integration.ts` asks a real one. */
import { expect, test } from 'bun:test'
import { object } from '../../meanings/across/__tests__/company.ts'
import { type Askable, askableOf, checkQuestion, mayShareAName, namesItsRow } from '../index.ts'
import type { AnswerLine } from '../facts.ts'

type Field = Parameters<typeof object>[3][string]
const field = (title: string, more: object = {}) => ({ type: 'string', title, agents_may: ['show', 'group', 'join'], ...more }) as Field
const amount = { type: 'string', format: 'decimal', title: 'Amount', agents_may: ['show', 'add_up'] } as Field
const world = (more: Record<string, Field> = {}): Askable => {
  const objects = {
    customer: { ...object('customer', 'erp', ['no'], { no: field('Number'), name: field('Name'), city: field('City'), region_name: field('Name of the region'), is_test: { type: 'boolean', title: 'Test', agents_may: ['show', 'group'] } as Field, ...more }), title: 'Customers' },
    invoice: { ...object('invoice', 'erp', ['id'], { id: field('Number'), customer_no: field('Customer'), amount }), title: 'Invoices' },
    article: { ...object('article', 'erp', ['no'], { no: field('Number') }), title: 'Articles' },
    'article-text': { ...object('article-text', 'erp', ['article_no', 'language'], { article_no: field('Article'), language: field('Language'), bezeichnung: field('Bezeichnung') }), title: 'Names of articles' },
  }
  const link = (from: string, by: string, to: string) => ({ title: 'is for', from: { object: from, fields: [by] }, to: { object: to, fields: ['no'] }, many: 'from' })
  return askableOf({ objects, links: { of: link('invoice', 'customer_no', 'customer'), named: link('article-text', 'article_no', 'article') }, numbers: {}, things: {}, matches: {}, examples: {} } as never, Object.keys(objects), () => true, ['sales'])
}
const all = world()
function found(query: string, lines: AnswerLine[] = [], askable = all) {
  const checked = checkQuestion(query, askable, { today: '2026-12-31', limit: 500 })
  if (!checked.ok) throw new Error(`${query}: ${checked.problems.map(({ message }) => message).join(' ')}`)
  return mayShareAName(checked.question, askable, lines)
}
const SALES = 'FROM invoice i JOIN customer c ON i.customer_no = c.no'
const TWO: AnswerLine[] = [['Kranbau Nord GmbH', '900'], ['Meyer', '80'], ['Nolte', '70'], ['Otte', '60']]

test('the names of an answer are looked up, and who has the same one is told from the others by the number', () => {
  const [one, ...others] = found(`SELECT c.name, sum(i.amount) AS turnover ${SALES} WHERE NOT c.is_test AND i.amount > 5 GROUP BY c.name ORDER BY turnover DESC LIMIT 4`, TWO)
  expect(others).toEqual([])
  expect(one!.among).toEqual({ column: 't1.name', texts: ['Kranbau Nord GmbH', 'Meyer', 'Nolte', 'Otte'] })
  const { tables, where, having, keys } = one!.asks
  expect(tables).toEqual([{ as: 't1', id: 'customer', isOptional: false, on: null }])
  // only what is said of the customers themselves
  expect([JSON.stringify(where).includes('is_test'), JSON.stringify(where).includes('amount'), JSON.stringify(having).includes('t1.no'), keys]).toEqual([true, false, true, [{ kind: 'field', field: 't1.name' }]])
  expect(one!.note([])).toBeNull()
  expect(one!.note([['Meyer', '2']])).toBe('"Name" of "Customers" is the same for several of them, "Meyer" 2, and each name stands here in one line.')
  expect(one!.note([['Meyer', '2'], ['Kranbau Nord GmbH', '3']])).toBe('"Name" of "Customers" is the same for several of them, "Kranbau Nord GmbH" 3 and "Meyer" 2, and each name stands here in one line.')
  // what most lines share, or very many have alike, is a kind and no name
  expect([one!.note([['Meyer', '2'], ['Nolte', '4'], ['Otte', '3']]), one!.note([['Meyer', '300']])]).toEqual([null, null])
  // a long answer: every name that several have
  const many = found(`SELECT c.name, sum(i.amount) AS turnover ${SALES} GROUP BY c.name`, Array.from({ length: 300 }, (_, at) => [`C${at}`, '1']))[0]!
  expect(many.among).toBeNull()
})

test('a name counted once although several have it', () => {
  const [one] = found(`SELECT count(DISTINCT c.name) AS customers ${SALES}`, [['812']])
  expect([one!.among, one!.note([['Meyer', '2']]), one!.note([])]).toEqual([null, '"Name" of "Customers" is the same for several of them, and each name counts here once.', null])
})

test('lines that are only counted', () => {
  const checked = checkQuestion(`SELECT c.name ${SALES} GROUP BY c.name HAVING count(*) > 3`, all, { today: '2026-12-31', limit: 500 })
  const [one] = checked.ok ? mayShareAName(checked.question, all, [['Meyer'], ['Otte']], true) : []
  expect(one!.note([['Meyer', '2']])).toBe('"Name" of "Customers" is the same for several of them, and each name counts here once.')
})

test('nothing is asked where each has a line already, or where it is no name', () => {
  for (const query of [
    `SELECT c.no, c.name, sum(i.amount) AS turnover ${SALES} GROUP BY c.no, c.name`, `SELECT i.customer_no, c.name, sum(i.amount) AS turnover ${SALES} GROUP BY i.customer_no, c.name`, `SELECT count(DISTINCT c.no) ${SALES}`,
    `SELECT c.city, sum(i.amount) AS turnover ${SALES} GROUP BY c.city`, `SELECT c.region_name, sum(i.amount) AS turnover ${SALES} GROUP BY c.region_name`, 'SELECT c.no, c.name FROM customer c', `SELECT sum(i.amount) ${SALES} WHERE c.name = 'Meyer'`,
  ]) expect([query, found(query, TWO).length]).toEqual([query, 0])
})

test('the town beside the name tells them apart as far as it can, and a name that stands in a table of its own belongs to what that table is about', () => {
  expect(found(`SELECT c.city, c.name, sum(i.amount) AS turnover ${SALES} GROUP BY c.city, c.name`, [['Kiel', 'Meyer', '5']]).map(({ asks, among }) => [asks.keys.map((key) => 'field' in key && key.field), among?.texts])).toEqual([[['t1.name', 't1.city'], ['Meyer']]])
  const [text] = found("SELECT t.bezeichnung, count(*) AS n FROM article a JOIN article_text t ON t.article_no = a.no WHERE t.language = 'E' GROUP BY t.bezeichnung", [['Lamp', '4']])
  expect([JSON.stringify(text!.asks.having).includes('t1.article_no'), JSON.stringify(text!.asks.where).includes('language')]).toEqual([true, true])
})

test('which columns name a row, in several languages', () => {
  const named = (title: string, name = 'x', of: Partial<Askable['tables'][number]> = {}): boolean => namesItsRow({ name: 'customer', title: 'Kunden', also: ['client'], ...of, fields: { [name]: field(title) } } as never, name)
  for (const title of ['Name', 'Customer name', 'Kundenname', 'Full name', 'Last name', 'Name 1', 'Bezeichnung', 'Nom du client', 'Nombre', 'Nome', '名称', 'Firstname', 'Nachname']) expect([title, named(title)]).toEqual([title, true])
  for (const title of ['City', 'Region name', 'Name of the country', 'Ortsname', 'Rename', 'Status', 'Username of the editor', 'Product name']) expect([title, named(title)]).toEqual([title, false])
  expect([named('Product name', 'product_name', { name: 'product', title: 'Products' }), named('What', 'NAME1'), named('Name', 'name', {})]).toEqual([true, true, true])
})
