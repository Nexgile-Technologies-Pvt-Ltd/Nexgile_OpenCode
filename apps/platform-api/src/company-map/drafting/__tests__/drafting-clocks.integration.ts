/** PRV-8 (#2521): a draft says of which source nobody has said by which clock it writes its times, once for the whole source and before everything else. Of a source that says it, and of times with their zone, it says nothing. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { type DraftWorld, draftWorld, table } from './draft-world.ts'
import { LAST } from './numbers-world.ts'

const MADE = Array.from({ length: 40 }, (_, at) => ({ id: at + 1, came_at: `2026-03-${String(1 + (at % 28)).padStart(2, '0')}T23:30:00`, sent_at: null }))
/** Sales of the last month: 20 in the middle, 7 in its last hour and 5 in its first. Read as times of UTC the 7 count for the next month of a company in Berlin, and the 3 in the last hour of the month before count for this one. */
const DAY_BEFORE = new Date(Date.parse(LAST.from) - 86_400_000).toISOString().slice(0, 10)
const SOLD = [...Array<string>(20).fill(`${LAST.from.slice(0, 8)}10T12:00:00`), ...Array<string>(7).fill(`${LAST.to}T23:30:00`), ...Array<string>(3).fill(`${DAY_BEFORE}T23:30:00`), ...Array<string>(5).fill(`${LAST.from}T00:30:00`)].map((sold_at, at) => ({ id: at + 1, sold_at }))
const TIMES = { id: 'int primary key', came_at: 'timestamp', sent_at: 'timestamp' }

let w: DraftWorld
beforeAll(async () => {
  w = await draftWorld({
    instead: {
      crm: { tables: ['tickets'], fill: (shop) => table(shop, 'tickets', { ...TIMES, came_at: 'timestamptz', sent_at: 'date' }, MADE) },
      erp: { tables: ['bookings', 'parcels', 'products', 'sales_slips', 'v_slips_month'], fill: async (shop) => {
        await table(shop, 'sales_slips', { id: 'int primary key', sold_at: 'timestamp' }, SOLD)
        await shop.admin.query(`create view sales.v_slips_month as select to_char(sold_at, 'YYYY-MM') as "MONAT", count(*) as "VERKAEUFE" from sales.sales_slips group by 1; grant select on sales.v_slips_month to ${shop.reader}`)
        for (const name of ['bookings', 'parcels']) await table(shop, name, TIMES, MADE); await table(shop, 'products', { id: 'int primary key', title: 'text' }, MADE.map(({ id }) => ({ id, title: `Lamp ${id}` })))
      } },
    },
  })
}, 120_000)
afterAll(async () => { await w?.close() }, 60_000)

const drafted = async (order: Parameters<DraftWorld['start']>[0] = {}) => {
  const run = await w.start(order)
  expect(await w.work(run.id)).toBe('done')
  const { openPoints, numbers } = await w.get(run.id)
  return { clocks: openPoints.filter(({ why }) => why === 'clock_unsaid'), others: openPoints.filter(({ why }) => why !== 'clock_unsaid'), numbers: numbers.map(({ title, state, tried }) => ({ title, state, tried })) }
}

const LAST_MONTH = { title: 'Verkaeufe', state: 'proposed' as const }
test('says it once for the source, with the number of its tables, and no more once the source says its clock. A number of it is then the one that its view has', async () => {
  // what it counts is not what the view says, so it does not offer it. The form sends the clock of the browser: by which one a day of the company begins
  const unsaid = await drafted({ timeZone: 'Europe/Berlin' })
  expect(unsaid).toEqual({ clocks: [{ why: 'clock_unsaid', source: 'erp', of: null, count: 3, said: null }], others: [], numbers: [{ ...LAST_MONTH, state: 'left', tried: { ...LAST, value: '28', there: '32', isSame: false, percent: -12.5 } }] })

  const { sign_in: way, ...settings } = (await w.x.get(w.erp.id)).settings!
  await w.x.change(w.erp.id, { place: { way, settings: { ...settings, time_zone: 'Europe/Berlin' }, relaySystemId: null } } as never)
  await w.x.work()
  await w.empty()
  expect(await drafted({ timeZone: 'Europe/Berlin' })).toEqual({ clocks: [], others: [], numbers: [{ ...LAST_MONTH, tried: { ...LAST, value: '32', there: '32', isSame: true, percent: 0 } }] })
}, 110_000)
