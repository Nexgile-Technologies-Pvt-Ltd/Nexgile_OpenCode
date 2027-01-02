/** PRV-6: a database that shows the account of the connection only some rows of a table, by a rule of its own: the draft names the tables, because what it found there is about a part of them. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { type DraftWorld, draftWorld, table } from './draft-world.ts'

const MANY = ['calls', 'visits', 'offers', 'letters']
/** Each with other columns and numbers, so that no two of them hold the same things. */
const made = async (shop: Parameters<typeof table>[0], name: string, at: number) => table(shop, name, { [`${name}_no`]: 'int primary key', [`${name}_area`]: 'text' }, Array.from({ length: 30 + at * 7 }, (_, n) => ({ [`${name}_no`]: 1000 * (at + 1) + n, [`${name}_area`]: n % 4 === 0 ? 'North' : 'South' })))

let w: DraftWorld
beforeAll(async () => {
  const north = async (shop: Parameters<typeof table>[0], ...names: string[]) => {
    for (const [at, name] of names.entries()) {
      await made(shop, name, at)
      await shop.admin.query(`alter table sales.${name} enable row level security; create policy north on sales.${name} using (${name}_area = 'North')`)
    }
  }
  w = await draftWorld({
    instead: {
      crm: { tables: ['tickets', 'cities'], fill: async (shop) => { await north(shop, 'tickets'); await made(shop, 'cities', 7) } },
      erp: { tables: MANY, fill: (shop) => north(shop, ...MANY) },
    },
  })
}, 120_000)
afterAll(async () => { await w?.close() }, 60_000)

test('the tables with hidden rows are an open point of the draft, and of many of them their number', async () => {
  const run = await w.start()
  expect(await w.work(run.id)).toBe('done')
  const { openPoints } = await w.get(run.id)
  expect(openPoints.filter(({ why }) => why === 'some_rows')).toEqual([
    { why: 'some_rows', source: 'crm', of: 'sales.tickets', count: null, said: null },
    { why: 'some_rows', source: 'erp', of: null, count: MANY.length, said: null },
  ])
}, 110_000)
