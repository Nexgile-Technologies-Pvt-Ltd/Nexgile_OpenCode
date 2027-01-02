/** Whose turn it is when more transactions want a connection than there are (END-5): one area or one run with hundreds of them does not hold up the others. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { workFor } from '../../clock/index.ts'
import { sqlOf } from '../internal.ts'
import { createTestStore, type TestStore } from '../testing/index.ts'

let t: TestStore
beforeAll(async () => {
  t = await createTestStore({ connections: 2 })
}, 60_000)
afterAll(() => t?.drop())

test('each area has its turns, and so has each run beside the pages of its own area', async () => {
  const order: string[] = []
  const ask = (area: string, name: string): Promise<void> => t.store.inArea(area, async (tx) => {
    await sqlOf(tx)`select 1`
    order.push(name)
  }, 'turns.ask')
  const all = Array.from({ length: 200 }, () => ask('finance', 'a page of finance'))
  all.push(...Array.from({ length: 200 }, () => workFor('finance/invoices', () => ask('finance', 'an invoice'))))
  for (let n = 0; n < 3; n++) all.push(ask('sales', 'a page of sales'), workFor('finance/letters', () => ask('finance', 'a letter')))
  await Promise.all(all)
  expect(order).toHaveLength(406)
  // two of finance were inside before anybody else came. From there on each of the four has every fourth turn, and not the last one of four hundred
  const placeOfLast = (name: string): number => order.lastIndexOf(name) + 1
  expect(placeOfLast('a page of sales')).toBeLessThanOrEqual(20)
  expect(placeOfLast('a letter')).toBeLessThanOrEqual(20)
  // each of the two has a connection, whoever is quicker with it
  for (const name of ['a page of finance', 'an invoice']) expect(order.slice(0, 200).filter((one) => one === name).length).toBeGreaterThan(40)
})
