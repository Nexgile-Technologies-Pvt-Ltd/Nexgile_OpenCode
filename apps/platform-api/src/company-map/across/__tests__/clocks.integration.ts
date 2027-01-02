/**
 * PRV-8 (#2521): whose day is it? Three systems keep the same moments in three ways: the ERP writes the clock on the wall in Berlin and says no time zone, the CRM writes times with their zone, and the
 * shop in New York writes its own clock. The company counts its days by the clock of Berlin. What is right is worked out here from the moments, by the clocks that the runtime of the test knows.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { openShop } from '../../../data-connections/__tests__/data-world.ts'
import { companyMapNumberHandlers } from '../../numbers/routes.ts'
import { companyMapValueHandlers, companyMapVersionHandlers, numberEnv } from '../../versions/routes.ts'
import { accountNo, type AcrossWorld, acrossWorld, CUSTOMERS, debtorNo } from './across-world.ts'

const [BERLIN, NEW_YORK] = ['Europe/Berlin', 'America/New_York']
const wall = (at: number, timeZone: string): string => new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'medium' }).format(at)
/** Midnight in Berlin of these days: both nights in which a clock changes there and in New York, and the ends of a month, a quarter and a year. */
const MIDNIGHTS = ['2025-12-31T23:00Z', '2026-03-07T23:00Z', '2026-03-28T23:00Z', '2026-03-29T22:00Z', '2026-03-31T22:00Z', '2026-06-30T22:00Z', '2026-10-24T22:00Z', '2026-10-25T23:00Z', '2026-10-31T23:00Z', '2026-12-31T23:00Z'].map((at) => Date.parse(at))
const MINUTES = [-421, -361, -301, -121, -61, -60, -31, -1, 0, 1, 59, 60, 61, 119, 120, 150, 210, 299, 301, 421]
/** Each one counts once in each system, for another customer. */
const MOMENTS = MIDNIGHTS.flatMap((midnight) => MINUTES.map((minute) => midnight + minute * 60_000)).map((at, index) => ({ no: index + 1, at, customer: 1 + (index % CUSTOMERS), cents: 101 + index * 3 }))

const may = (...agents_may: string[]) => ({ agents_may })
const TEXT = { type: 'string', description: 'A text.', ...may('show', 'group', 'join') }
const NO = { type: 'integer', description: 'Its number.', ...may('show', 'group', 'join') }
const AT = { type: 'string', format: 'date-time', description: 'When it came.', ...may('show', 'group') }
const inSource = (connection: string) => ({ connection, time_zone: BERLIN, rows: [{ who: 'role:sales', all: true }] })
const ENTRIES: Record<string, Record<string, unknown>> = {
  'object/booking': { title: 'Booking', table: 'sales.bookings', key: ['no'], questions: inSource('erp'), fields: { no: NO, customer_no: TEXT, booked_at: AT, cents: { type: 'integer', description: 'In cents.', ...may('show', 'add_up') } } },
  'object/call': { title: 'Call', table: 'sales.calls', key: ['no'], questions: inSource('crm'), fields: { no: NO, account_no: TEXT, called_at: AT } },
  'object/parcel': { title: 'Parcel', table: 'sales.parcels', key: ['no'], questions: inSource('shop'), fields: { no: NO, customer_no: TEXT, sent_at: AT } },
  'link/booking-debtor': { title: 'is for', from: { object: 'booking', fields: ['customer_no'] }, to: { object: 'debtor', fields: ['customer_no'] }, many: 'from' },
  'link/call-account': { title: 'was with', from: { object: 'call', fields: ['account_no'] }, to: { object: 'account', fields: ['account_no'] }, many: 'from' },
  'link/parcel-debtor': { title: 'goes to', from: { object: 'parcel', fields: ['customer_no'] }, to: { object: 'debtor', fields: ['customer_no'] }, many: 'from', missing: { beside: 100, no_number: 100 } },
  'link/booking-call': { title: 'came by', from: { object: 'booking', fields: ['no'] }, to: { object: 'call', fields: ['no'] }, many: 'from' },
  'number/bookings': { title: 'Bookings', object: 'booking', formula: 'count()', unit: 'bookings', day: 'booked_at' },
  'number/calls': { title: 'Calls', object: 'call', formula: 'count()', unit: 'calls', day: 'called_at' },
  'number/parcels': { title: 'Parcels', object: 'parcel', formula: 'count()', unit: 'parcels', day: 'sent_at' },
}

/** The middle of the first day of a year, in Berlin. */
const NOW = Date.parse('2027-01-01T11:00Z')
type Unit = 'day' | 'week' | 'month' | 'quarter' | 'year'
/** As an answer writes the day, the week, the month, the quarter or the year of a day. */
const nameOf = (day: string, unit: Unit): string => {
  const [year, month] = [day.slice(0, 4), Number(day.slice(5, 7))]
  switch (unit) {
    case 'day': return day
    // the week belongs to the year of its Thursday
    case 'week': { const at = new Date(`${day}T00:00Z`); const thursday = new Date(at.getTime() + (3 - ((at.getUTCDay() + 6) % 7)) * 86_400_000); const first = Date.UTC(thursday.getUTCFullYear(), 0, 1); return `${thursday.getUTCFullYear()}-W${String(1 + Math.floor((thursday.getTime() - first) / (7 * 86_400_000))).padStart(2, '0')}` }
    case 'month': return day.slice(0, 7)
    case 'quarter': return `${year}-Q${Math.ceil(month / 3)}`
    case 'year': return year
  }
}
const dayOf = (at: number): string => wall(at, BERLIN).slice(0, 10)
const countedBy = (unit: Unit): Array<[string, number]> => [...Map.groupBy(MOMENTS, ({ at }) => nameOf(dayOf(at), unit))].map(([name, all]): [string, number] => [name, all.length]).sort(([one], [other]) => (one < other ? -1 : 1))

/** An hour that the clock on the wall shows twice: a system that says no time zone cannot say which one it was. */
const isTwice = (at: number): boolean => [BERLIN, NEW_YORK].some((zone) => [-3_600_000, 3_600_000].some((other) => wall(at, zone) === wall(at + other, zone)))
const SYSTEMS = [['booking', 'booked_at'], ['call', 'called_at'], ['parcel', 'sent_at']] as const

let a: AcrossWorld
let shop: Awaited<ReturnType<typeof openShop>>
beforeAll(async () => {
  a = await acrossWorld(async ({ crmShop, erpShop }) => {
    await erpShop.admin.query(`create table sales.bookings (no int primary key, customer_no text, booked_at timestamp, cents int); grant select on sales.bookings to ${erpShop.reader}`)
    await erpShop.admin.query('insert into sales.bookings select * from unnest($1::int[], $2::text[], $3::timestamp[], $4::int[])', [MOMENTS.map(({ no }) => no), MOMENTS.map(({ customer }) => debtorNo(customer)), MOMENTS.map(({ at }) => wall(at, BERLIN)), MOMENTS.map(({ cents }) => cents)])
    await crmShop.admin.query(`create table sales.calls (no int primary key, account_no text, called_at timestamptz); grant select on sales.calls to ${crmShop.reader}`)
    await crmShop.admin.query('insert into sales.calls select * from unnest($1::int[], $2::text[], $3::timestamptz[])', [MOMENTS.map(({ no }) => no), MOMENTS.map(({ customer }) => accountNo(customer)), MOMENTS.map(({ at }) => new Date(at).toISOString())])
  }, (deps, env) => ({ ...companyMapVersionHandlers(deps), ...companyMapNumberHandlers(deps, env), ...companyMapValueHandlers(deps, { ...numberEnv(deps), ...env, now: () => NOW }, 20_000) }))
  shop = await openShop()
  await shop.admin.query(`create table sales.parcels (no int primary key, customer_no text, sent_at timestamp); grant select on sales.parcels to ${shop.reader}`)
  await shop.admin.query('insert into sales.parcels select * from unnest($1::int[], $2::text[], $3::timestamp[])', [MOMENTS.map(({ no }) => no), MOMENTS.map(({ customer }) => debtorNo(customer)), MOMENTS.map(({ at }) => wall(at, NEW_YORK))])
  const connection = await a.source(shop, 'Shop')
  await writesBy(connection.id, NEW_YORK)
  await writesBy(a.erp.id, BERLIN)
  for (const [key, content] of Object.entries(ENTRIES)) { await a.write(key, content); await a.approve(key) }
}, 180_000)
afterAll(async () => { await a?.close(); await shop?.close() }, 60_000)

/** By which clock this source writes its times. */
async function writesBy(id: string, zone: string | null): Promise<void> {
  const { time_zone: _before, sign_in: way, ...others } = (await a.x.get(id)).settings!
  await a.x.change(id, { place: { way, settings: { ...others, ...(zone !== null && { time_zone: zone }) }, relaySystemId: null } } as never)
  await a.x.work()
}
const rowsOf = async (question: string) => {
  const { answer, question: asked } = await a.ask(question, { env: { now: () => NOW } })
  if (!answer) throw new Error(`${asked.reason}: ${asked.message}`)
  return answer.rows
}

describe('the same moments in three systems that keep them in three ways', () => {
  test.each(['day', 'week', 'month', 'quarter', 'year'] as const)('have the same number in each %s, and it is the right one', async (unit) => {
    const wanted = countedBy(unit)
    for (const [object, time] of SYSTEMS) {
      const rows = await rowsOf(`select date_trunc('${unit}', ${time}) as at, count(*) as n from ${object} group by 1 order by 1`)
      expect({ object, rows: rows.map(([at, n]) => [at, Number(n)]) }).toEqual({ object, rows: wanted })
    }
  })

  test.each(['month', 'quarter', 'year'] as const)('stand beside each other by %s in one answer over all three', async (unit) => {
    const rows = await rowsOf(`select date_trunc('${unit}'), bookings, calls, parcels from customer group by 1 order by 1`)
    expect(rows.map(([at, ...all]) => [at, ...all.map(Number)])).toEqual(countedBy(unit).map(([name, n]) => [name, n, n, n]))
  })

  test.each([
    ["{} = date '2026-03-29'", (day: string) => day === '2026-03-29'],
    ["{} = date '2026-10-25'", (day: string) => day === '2026-10-25'],
    ["{} >= date '2026-04-01' and {} < date '2026-07-01'", (day: string) => day >= '2026-04-01' && day < '2026-07-01'],
    ["{} between date '2026-10-31' and date '2026-10-31'", (day: string) => day === '2026-10-31'],
    ["{} <= date '2025-12-31'", (day: string) => day <= '2025-12-31'],
    ["during({}, 'last month')", (day: string) => day.startsWith('2026-12')],
    ["during({}, 'last quarter')", (day: string) => day >= '2026-10-01' && day < '2027-01-01'],
    ["during({}, 'this year')", (day: string) => day.startsWith('2027')],
    ["during({}, 'yesterday')", (day: string) => day === '2026-12-31'],
  ])('the condition %s takes the same rows in all three', async (condition, is) => {
    const wanted = MOMENTS.filter(({ at }) => is(dayOf(at))).length
    expect(wanted).toBeGreaterThan(0)
    for (const [object, time] of SYSTEMS) expect({ object, n: Number((await rowsOf(`select count(*) as n from ${object} where ${condition.replaceAll('{}', time)}`))[0]![0]) }).toEqual({ object, n: wanted })
  })

  test('are the same moment to a question, also where each system writes another time', async () => {
    const shown = await Promise.all(SYSTEMS.map(([object, time]) => rowsOf(`select no, ${time} from ${object} order by no`)))
    for (const all of shown) expect(all.filter(([no], at) => !isTwice(MOMENTS[at]!.at) && Number(no) !== MOMENTS[at]!.no)).toEqual([])
    const [bookings, calls, parcels] = shown.map((all) => all.filter((_, at) => !isTwice(MOMENTS[at]!.at)))
    expect(bookings).toEqual(calls!)
    expect(parcels).toEqual(calls!)
    // from one system to the next no minute goes by
    const between = await rowsOf('select count(*) as n, max(minutes_between(b.booked_at, c.called_at)) as most, min(minutes_between(b.booked_at, c.called_at)) as least from booking b join call c on c.no = b.no')
    expect(between.map((row) => row.map(Number))).toEqual([[MOMENTS.length, 0, -60]])
  })
})

describe('everybody else who asks for a number', () => {
  const isIn = (from: string, to: string) => MOMENTS.filter(({ at }) => dayOf(at) >= from && dayOf(at) <= to).length

  test('a program gets the same value', async () => {
    for (const number of ['bookings', 'calls', 'parcels']) {
      const answer = await a.x.api.call(a.editor, 'GET', `/api/v1/orgs/${a.x.A}/company-map/numbers/${number}/value?from=2026-04-01&to=2026-06-30`)
      expect({ number, status: answer.status, value: answer.body.value }).toEqual({ number, status: 200, value: String(isIn('2026-04-01', '2026-06-30')) })
    }
  })

  test('the page of a change shows the same value', async () => {
    for (const number of ['bookings', 'calls', 'parcels']) {
      const { revision } = await a.map(a.admin, 'GET', `/entries/number/${number}`)
      const answer = await a.x.api.call(a.admin, 'POST', `/api/v1/orgs/${a.x.A}/company-map/values`, { id: number, before: { revision }, after: { revision } })
      expect({ number, periods: answer.body.periods?.map(({ period, after }: { period: string; after: { value: string } }) => [period, after.value]) }).toEqual({
        number, periods: [['month', String(isIn('2026-12-01', '2026-12-31'))], ['year', String(isIn('2026-01-01', '2026-12-31'))]],
      })
    }
  })
})

describe('what the connection says', () => {
  test('counts from the next question on, and a source that says nothing is one of UTC, as before', async () => {
    const at = "select count(*) as n from booking where booked_at = date '2026-07-01'"
    const right = MOMENTS.filter((one) => dayOf(one.at) === '2026-07-01').length
    // its clock on the wall, as if that were the one of London in winter
    const asUtc = MOMENTS.filter((one) => dayOf(Date.parse(`${wall(one.at, BERLIN).replace(' ', 'T')}Z`)) === '2026-07-01').length
    expect(Number((await rowsOf(at))[0]![0])).toBe(right)
    await writesBy(a.erp.id, null)
    try {
      expect(asUtc).not.toBe(right)
      expect(Number((await rowsOf(at))[0]![0])).toBe(asUtc)
    } finally {
      await writesBy(a.erp.id, BERLIN)
    }
    expect(Number((await rowsOf(at))[0]![0])).toBe(right)
  })

  test('is asked for where somebody describes the table or decides about it, only of a time that says no zone', async () => {
    const said = async () => {
      const points: Record<string, string[]> = {}
      for (const id of ['booking', 'call', 'parcel']) points[id] = (await a.map(a.admin, 'GET', `/entries/object/${id}`)).open.filter(({ code }: { code: string }) => code === 'clock_unsaid').map(({ text }: { text: string }) => text)
      const tableOf = async (source: string, name: string) => (await a.x.api.call(a.admin, 'GET', `/api/v1/orgs/${a.x.A}/company-map/sources/${source}/table?schema=sales&name=${name}`)).body.table.unsaidClock
      return { points, tables: [await tableOf('erp', 'bookings'), await tableOf('crm', 'calls')] }
    }
    expect(await said()).toEqual({ points: { booking: [], call: [], parcel: [] }, tables: [undefined, undefined] })
    await writesBy(a.erp.id, null)
    try {
      const { points, tables } = await said()
      expect(points).toEqual({ booking: [expect.stringContaining('"booked_at"')], call: [], parcel: [] })
      expect(tables).toEqual([['booked_at'], undefined])
      // it is no mistake of whoever wrote the entry, so it keeps nobody from approving
      expect((await a.map(a.admin, 'GET', '/entries/object/booking')).keeps).toBeNull()
    } finally {
      await writesBy(a.erp.id, BERLIN)
    }
  })

  test('is a name that the clocks of the world have', async () => {
    const { time_zone: _before, sign_in: way, ...others } = (await a.x.get(a.erp.id)).settings!
    for (const zone of ['Berlin', 'GMT+1 ', '+02:00', "Europe/Berlin'; drop table x"]) {
      const answer = await a.x.api.call(a.admin, 'PATCH', a.x.at(a.erp.id), { expectedVersion: (await a.x.get(a.erp.id)).version, place: { way, settings: { ...others, time_zone: zone }, relaySystemId: null } })
      expect({ zone, status: answer.status, at: answer.body.error?.details?.[0]?.path }).toEqual({ zone, status: 400, at: 'body.place.settings.time_zone' })
    }
  })
})
