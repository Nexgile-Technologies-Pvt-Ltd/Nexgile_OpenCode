/** PRV-8 (#2521): a draft says of which source nobody has said by which clock it writes its times, once for the whole source and before everything else. Of a source that says it, and of times with their zone, it says nothing. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { type DraftWorld, draftWorld, table } from './draft-world.ts'

const MADE = Array.from({ length: 40 }, (_, at) => ({ id: at + 1, came_at: `2026-03-${String(1 + (at % 28)).padStart(2, '0')}T23:30:00`, sent_at: null }))
const TIMES = { id: 'int primary key', came_at: 'timestamp', sent_at: 'timestamp' }

let w: DraftWorld
beforeAll(async () => {
  w = await draftWorld({
    instead: {
      crm: { tables: ['tickets'], fill: (shop) => table(shop, 'tickets', { ...TIMES, came_at: 'timestamptz', sent_at: 'date' }, MADE) },
      erp: { tables: ['bookings', 'parcels', 'products'], fill: async (shop) => { for (const name of ['bookings', 'parcels']) await table(shop, name, TIMES, MADE); await table(shop, 'products', { id: 'int primary key', title: 'text' }, MADE.map(({ id }) => ({ id, title: `Lamp ${id}` }))) } },
    },
  })
}, 120_000)
afterAll(async () => { await w?.close() }, 60_000)

const drafted = async () => {
  const run = await w.start()
  expect(await w.work(run.id)).toBe('done')
  return (await w.get(run.id)).openPoints
}

test('says it once for the source, with the number of its tables, and no more once the source says its clock', async () => {
  expect(await drafted()).toEqual([{ why: 'clock_unsaid', source: 'erp', of: null, count: 2, said: null }])
  const { sign_in: way, ...settings } = (await w.x.get(w.erp.id)).settings!
  await w.x.change(w.erp.id, { place: { way, settings: { ...settings, time_zone: 'Europe/Berlin' }, relaySystemId: null } } as never)
  await w.x.work()
  expect(await drafted()).toEqual([])
}, 110_000)
