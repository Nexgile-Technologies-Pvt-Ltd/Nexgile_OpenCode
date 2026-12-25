/** What the library writes, as the short form that is counted (ONT-8). The texts are made by hand in the form that schema-automator 0.5.7 writes. */
import { expect, test } from 'bun:test'
import { readLinkml, together } from '../read-linkml.ts'

const shop = (name: string): string | null => (['orders', 'customers', 'items', 'prices'].includes(name) ? `public.${name}` : null)
const link = (from: string, columns: string[], to: string, others: string[]) => ({ from: { at: from, columns }, to: { at: to, columns: others } })

test('a table with its key, and a column whose range is another table is a link to its key', () => {
  const { objects, links, rules, operations } = readLinkml(`
name: shop
classes:
  customers:
    attributes:
      id: { name: id, identifier: true, range: integer }
      country: { name: country, range: string }
  orders:
    attributes:
      no: { identifier: true, range: string }
      customer: { range: customers }
`, shop)
  expect(objects).toEqual([{ at: 'public.customers', key: ['id'] }, { at: 'public.orders', key: ['no'] }])
  expect(links).toEqual([link('public.orders', ['customer'], 'public.customers', ['id'])])
  expect([rules, operations]).toEqual([[], []])
})

test('what the values showed stands beside the class, and only a class that says it itself has the link', () => {
  const { objects, links } = readLinkml(`
classes:
  customers:
    slots: [id]
    slot_usage: { id: { name: id, identifier: true } }
  orders:
    slots: [no, customer]
    slot_usage: { customer: { name: customer, range: customers } }
  items:
    slots: [customer]
slots:
  customer: { range: customers }
  id: { identifier: true }
`, shop)
  expect(objects.map(({ key }) => key)).toEqual([['id'], [], []])
  expect(links).toEqual([link('public.orders', ['customer'], 'public.customers', ['id'])])
})

test('two columns that go to one key are two links, and without a key of one column they are one link to the same names', () => {
  const read = (key: string) => readLinkml(`
classes:
  prices: { attributes: { sku: { range: string${key} }, day: { range: string } } }
  items: { attributes: { sku: { range: prices }, day: { range: prices }, amount: { range: float } } }
`, shop).links
  expect(read(', identifier: true')).toEqual([link('public.items', ['sku'], 'public.prices', ['sku']), link('public.items', ['day'], 'public.prices', ['sku'])])
  expect(read('')).toEqual([link('public.items', ['sku', 'day'], 'public.prices', ['sku', 'day'])])
})

test('a class that the company does not have keeps its name, so that it is counted as wrong', () => {
  expect(readLinkml('classes: { made_up: }', shop).objects).toEqual([{ at: 'nothing.made_up', key: [] }])
})

test('a file without a class is an empty map', () => {
  for (const text of ['', 'name: empty', 'classes:']) expect(readLinkml(text, shop)).toEqual({ objects: [], links: [], rules: [], operations: [] })
})

test('several commands together: each thing once with the first key, and the same link once', () => {
  const [one, two] = [readLinkml('classes: { orders: { attributes: { no: { range: string } } }, customers: { attributes: { id: { identifier: true } } } }', shop), readLinkml('classes: { orders: { attributes: { no: { identifier: true } } }, customers: { attributes: { mail: { identifier: true } } } }', shop)]
  const same = link('public.orders', ['customer'], 'public.customers', ['id'])
  const other = link('public.orders', ['payer'], 'public.customers', ['id'])
  const all = together([{ ...one, links: [same] }, { ...two, links: [{ ...same, from: { ...same.from, at: 'public."ORDERS"' } }, other], rules: [{ title: 'r', sentences: [], limits: [], people: [] }], operations: [{ call: 'GET /orders', kind: 'read', check: null }] }])
  expect(all.objects).toEqual([{ at: 'public.orders', key: ['no'] }, { at: 'public.customers', key: ['id'] }])
  expect(all.links).toHaveLength(2)
  expect([all.rules.length, all.operations.length]).toEqual([1, 1])
})
