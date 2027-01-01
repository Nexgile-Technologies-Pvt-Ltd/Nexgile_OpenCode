/** How the numbers of a draft are held against those of the right map (DRF-2, scripts/company-map/numbers.ts). */
import { expect, test } from 'bun:test'
import { countNumbers, type RightValues } from '../numbers.ts'

const right = (id: string, title: string, values: string[]): RightValues => ({ id, title, values, ninety: null })
const RIGHT = [right('turnover-of-products', 'Turnover of products', ['90', '10', '20']), right('turnover', 'Turnover', ['90', '10', '20']), right('orders', 'Orders', ['9', '1', '2']), right('claims', 'Claims', ['7', '3', '4'])]
const proposed = (title: string, day: string | null = 'ordered_on') => ({ id: title, title, state: 'proposed' as const, formula: 'count()', where: null, day, entry: { id: title } as never })
/** What each of them gives over all days, in the two months, and without a day. */
const count = (gives: Record<string, string[]>, all = Object.keys(gives).map((title) => proposed(title))) => countNumbers(all, RIGHT, (id, days) => Promise.resolve(gives[id]![days === null ? 0 : days.from.slice(5, 7) === '11' ? 1 : 2]!))

test('of two right numbers that give the same, each gets the one that is called like it', async () => {
  const one = await count({ Turnover: ['90', '10', '20'] })
  expect([one.right, one.missing]).toEqual([['turnover'], ['turnover-of-products', 'orders', 'claims']])
  const both = await count({ 'Sales by product': ['90', '10', '20'], Turnover: ['90', '10', '20'] })
  expect([both.right.toSorted(), both.others]).toEqual([['turnover', 'turnover-of-products'], []])
})

test('another name for the right value is right, the right name for another value is wrong, and what nobody knows is beside them', async () => {
  const all = await count({ 'Number of purchases': ['9', '1', '2'], Claims: ['8', '3', '5'], Parcels: ['55', '5', '5'] })
  expect(all).toMatchObject({ right: ['orders'], missing: ['turnover-of-products', 'turnover'], of: 4 })
  expect(all.wrong.map((line) => line.split(':')[0])).toEqual(['claims'])
  expect(all.others.map((line) => line.split(':')[0])).toEqual(['Parcels'])
})
