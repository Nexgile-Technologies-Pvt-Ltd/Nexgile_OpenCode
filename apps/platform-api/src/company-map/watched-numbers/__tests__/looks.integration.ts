/** USE-6 (#2470): a watched number is asked by the clock with the rights of now, a fall is told once, and what is no fall is never told as one. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { SqlFailure } from '@nexgile/agent-runtime/connectors/sql/alone'
import { plant, plantedIn, plantedInDatabase } from '../../../../test/helpers/planted.ts'
import { whileShut } from '../../../../test/helpers/shut-organisation.ts'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { JobRegistry } from '../../../jobs/registry.ts'
import { DUE_JOB, LATER_MS, LOOK_JOB, lookAtNumber, numbersDue, registerWatchedNumberJobs } from '../clock.ts'
import { DAY, dayOf, HOUR, plus, SEVEN, type WatchedWorld, watchedWorld } from './watched-world.ts'

let m: WatchedWorld
let colleague: Person
beforeAll(async () => {
  m = await watchedWorld()
  colleague = await m.x.w.signIn('colleague@a.test')
  await addMember(m.x.w, m.x.A, colleague, 'editor')
}, 180_000)
afterAll(() => m?.close(), 60_000)
beforeEach(() => m.clear())

/** The same numbers in each run (mulberry32). */
function numbers(seed: number): () => number {
  let at = seed
  return () => {
    at = (at + 0x6d2b79f5) | 0
    let t = Math.imul(at ^ (at >>> 15), 1 | at)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const YESTERDAY = dayOf(SEVEN, -1)
/** So much on time, out of 20 or more deliveries of each day. */
const isFall = async (day: string) => m.day(day, 20, 10)
const isWell = async (day: string) => m.day(day, 20, 19)

/** The look of this watch that is in the queue, taken by a worker. */
const theJob = async (watchId: string): Promise<string> => {
  const [job] = (await m.sql`update jobs set status = 'done', finished_at = now() where kind = ${LOOK_JOB} and status = 'queued'
    and payload ->> 'lookId' in (select id::text from company_map_number_looks where watch_id = ${watchId}) returning payload`) as unknown as Array<{ payload: { lookId: string } }>
  return job!.payload.lookId
}
/** A copy of the service whose question comes to the source only when it may. */
function copy(lookId: string) {
  const asks = Promise.withResolvers<void>(), may = Promise.withResolvers<void>()
  const env = { ...m.x.env, sessions: new Proxy(m.x.env.sessions, { get: (target, key) => (key !== 'read' ? Reflect.get(target, key) : async (...args: unknown[]) => {
    asks.resolve()
    await may.promise
    return (Reflect.get(target, key) as (...all: unknown[]) => Promise<unknown>).apply(target, args)
  }) }) }
  return { asks: asks.promise, may: may.resolve, looks: () => lookAtNumber(env, m.x.A, lookId, new AbortController().signal) }
}

describe('a fall is told', () => {
  test('once, at its time, with the value, the one before, the days and the sources', async () => {
    const one = await m.watch()
    expect(one).toMatchObject({ number: { id: 'on-time', title: 'Delivered on time', unit: '%' }, nextAt: SEVEN, paused: null, last: null, toldAt: null, tasks: [], version: 1 })
    await isWell(YESTERDAY)
    await isFall(dayOf(SEVEN))
    await m.to(SEVEN, -1)
    expect(await m.work()).toEqual([])
    await m.to(SEVEN)
    expect(await m.work()).toEqual(['fine'])
    expect(await m.work()).toEqual([])
    expect(await m.told()).toEqual([])
    await m.to(SEVEN, DAY)
    expect(await m.work()).toEqual(['told'])
    expect(await m.work()).toEqual([])
    const [said, ...more] = await m.told()
    expect(more).toEqual([])
    expect(said).toMatchObject({
      type: 'company_map.number_told', who: m.editor.userId,
      payload: { watchId: one.id, numberId: 'on-time', title: 'Delivered on time', unit: '%', is: 'under', limit: '95', value: '50', before: '95', change: null, from: dayOf(SEVEN), to: dayOf(SEVEN), sources: ['ERP'], by: null, isStill: false, lookedAt: plus(SEVEN, DAY), timeZone: 'Europe/Berlin' },
    })
    expect(((await m.sql`select template, to_address::text as "to" from email_outbox`) as unknown as object[]).map((row) => ({ ...row }))).toEqual([{ template: 'company_map.number_told', to: m.editor.email }])
    const { watch, looks } = await m.one(one.id)
    expect(watch).toMatchObject({ nextAt: plus(SEVEN, 2 * DAY), toldAt: plus(SEVEN, DAY), quietUntil: plus(SEVEN, 4 * DAY), version: 1 })
    expect(looks.map(({ state, value, before, rows, sources }) => ({ state, value, before, rows, sources }))).toEqual([{ state: 'told', value: '50', before: '95', rows: null, sources: ['ERP'] }, { state: 'fine', value: '95', before: null, rows: null, sources: ['ERP'] }])
    // it stands in the audit log with who made it, and without a value or a limit
    expect((await m.audits()).filter(({ details }) => details.watch === one.id)).toEqual([
      { action: 'company_map.watch_added', actor: 'user', target: 'number/on-time', details: { watch: one.id, rule: 'under', people: [], rooms: [] } },
      { action: 'company_map.watch_told', actor: 'system', target: 'number/on-time', details: { watch: one.id, person: m.editor.userId, people: 1, closed: 0, rooms: 0, tasks: 0 } },
    ].map((row) => expect.objectContaining(row)))
    // the questions stand in the record of the source with the person whose rights they had
    expect(new Set(((await m.sql`select user_id as "userId" from data_questions`) as unknown as Array<{ userId: string }>).map(({ userId }) => userId))).toEqual(new Set([m.editor.userId]))
  })

  test('a table that nobody filled for three nights: whoever hears of the fall reads up to when it goes', async () => {
    for (let day = -12; day <= -4; day++) await isWell(dayOf(SEVEN, day))
    await m.watch({ numberId: 'pieces', rule: { is: 'under', limit: '10' }, people: [colleague.userId, m.viewer.userId] })
    await m.to(SEVEN, 3 * HOUR)
    expect(await m.work()).toEqual(['told'])
    const told = new Map((await m.told()).map(({ who, payload }) => [who, payload]))
    const newest = `The newest "done_on" of the rows of "Delivery" is ${dayOf(SEVEN, -4)}, so there is none of `
    for (const who of [m.editor, colleague]) expect(told.get(who.userId)).toMatchObject({ title: 'Pieces', from: YESTERDAY, to: YESTERDAY, says: [expect.stringContaining(newest)] })
    // whoever may not ask for the number hears neither its table nor a day of it
    expect(told.get(m.viewer.userId)).toMatchObject({ title: null, value: null })
    expect(told.get(m.viewer.userId)).not.toHaveProperty('says')
    // filled again, a fall is a fall
    await m.clear()
    for (let day = -12; day <= -1; day++) await m.day(dayOf(SEVEN, day), 5, 5)
    await m.watch({ numberId: 'pieces', rule: { is: 'under', limit: '10' } })
    await m.to(SEVEN, 5 * HOUR)
    expect(await m.work()).toEqual(['told'])
    expect((await m.told()).map(({ payload }) => [payload.value, payload.says])).toEqual([['5', undefined]])
  })

  test('50 falls at days by chance, each of them once and at once, with two copies of the service, and none that is not there', async () => {
    const next = numbers(2470)
    const DAYS = 170
    const one = await m.watch({ quietDays: 1, twice: false })
    // a fall lasts a day, and the day after it is well again
    const falls = new Set<number>()
    while (falls.size < 50) { const day = Math.floor(next() * DAYS); if (!falls.has(day - 1) && !falls.has(day + 1)) falls.add(day) }
    for (let day = 0; day < DAYS; day++) { const all = 20 + Math.floor(next() * 30); await m.day(dayOf(YESTERDAY, day), all, falls.has(day) ? Math.floor(all * 0.9 * next()) : Math.ceil(all * 0.95)) }
    const second = m.x.makeApp().env
    for (let day = 0; day < DAYS; day++) {
      await m.to(SEVEN, day * DAY + Math.floor(next() * 50_000))
      // both of them look in the same minute, and both take the job of the other one as well
      await Promise.all([numbersDue(m.x.env), numbersDue(second)])
      const jobs = (await m.sql`select payload->>'lookId' as id from jobs where kind = ${LOOK_JOB} and status = 'queued'`) as unknown as Array<{ id: string }>
      await m.sql`update jobs set status = 'done', finished_at = now() where kind = ${LOOK_JOB}`
      expect(jobs).toHaveLength(1)
      await Promise.all([m.x.env, second].map((env) => lookAtNumber(env, m.x.A, jobs[0]!.id, new AbortController().signal)))
    }
    const heard = (await m.told()).map(({ type, payload }) => `${type} ${payload.to}`)
    expect(heard).toEqual([...falls].sort((a, b) => a - b).map((day) => `company_map.number_told ${dayOf(YESTERDAY, day)}`))
    const [count] = (await m.sql`select count(*)::int as n, count(distinct due_at)::int as times from company_map_number_looks where watch_id = ${one.id}`) as unknown as Array<{ n: number; times: number }>
    expect({ ...count }).toEqual({ n: DAYS, times: DAYS })
    expect((await m.audits()).filter(({ action, details }) => action === 'company_map.watch_told' && details.watch === one.id)).toHaveLength(50)
  }, 300_000)

  test('30 quiet days say nothing: the value is at its limit, above it, a source is away for hours, and on two days nobody delivers', async () => {
    const one = await m.watch({ quietDays: 1 })
    for (let day = 0; day < 30; day++) {
      const today = plus(SEVEN, day * DAY)
      await m.day(dayOf(today, -1), day % 7 === 3 ? 0 : 20 * (1 + (day % 3)), 19 * (1 + (day % 3)) + (day % 2))
      await m.to(today)
      if (day % 5 === 2) for (const minutes of [0, 5, 15, 35]) { await m.to(today, minutes * 60_000); expect(await m.work(m.away())).toEqual(['waiting']) }
      await m.to(today, 75 * 60_000)
      expect([day, await m.work()]).toEqual([day, ['fine']])
    }
    expect(await m.told()).toEqual([])
    expect((await m.one(one.id)).watch).toMatchObject({ paused: null, toldAt: null })
  }, 60_000)

  test('with the rows that have no partner in the other source beside its value, when they are many (#2461)', async () => {
    await m.write('number/turnover-north', { title: 'Turnover in the North', thing: 'customer', formula: 'sum(invoice.amount)', where: 'customer.region == "North"', unit: 'EUR', day: 'invoice.sent_on' })
    await m.approve('number/turnover-north')
    const sends = (begin: number, count: number, customer: string) => m.erpShop.admin.query(`insert into sales.invoices select ${begin} + n, '${customer}', 10, '${YESTERDAY}' from generate_series(1, ${count}) n`)
    try {
      await sends(700_000, 95, '0000000002')
      await sends(710_000, 5, '9999999999')
      // the ERP knows this customer, and the CRM does not
      await m.erpShop.admin.query(`insert into sales.debtors (customer_no) values ('9999999999')`)
      const one = await m.watch({ numberId: 'turnover-north', rule: { is: 'under', limit: '5000' } })
      await m.to(SEVEN)
      expect(await m.work()).toEqual(['told'])
      const [said] = await m.told()
      expect(said!.payload).toMatchObject({ watchId: one.id, value: '950', missing: [{ of: 'Invoice', in: 'ERP', partner: 'Account', partnerIn: 'CRM', rows: 100, without: 5, level: 'beside' }] })
    } finally {
      await m.erpShop.admin.query(`delete from sales.invoices where no > 700000 and no < 720000; delete from sales.debtors where customer_no = '9999999999'`)
    }
  })
  test('is said again only after the days of silence, and then as one that is still there', async () => {
    const one = await m.watch({ quietDays: 3 })
    const states: string[] = []
    for (let day = 0; day < 9; day++) { await (day === 5 ? isWell : isFall)(dayOf(YESTERDAY, day)); await m.to(SEVEN, day * DAY); states.push(...(await m.work())) }
    expect(states).toEqual(['told', 'quiet', 'quiet', 'told', 'quiet', 'fine', 'told', 'quiet', 'quiet'])
    expect((await m.told()).map(({ payload }) => [payload.to, payload.isStill])).toEqual([[dayOf(YESTERDAY), false], [dayOf(YESTERDAY, 3), true], [dayOf(YESTERDAY, 6), false]])
    expect(await m.states(one.id)).toEqual([...states].reverse())
  })

  test('only after two looks in a row when somebody wants that, and a value that goes up and down each hour is told once a day', async () => {
    const twice = await m.watch({ twice: true })
    const states: string[] = []
    for (const [day, fell] of [true, false, true, true, true].entries()) { await (fell ? isFall : isWell)(dayOf(YESTERDAY, day)); await m.to(SEVEN, day * DAY); states.push(...(await m.work())) }
    expect(states).toEqual(['first', 'fine', 'first', 'told', 'quiet'])
    expect(await m.states(twice.id)).toEqual([...states].reverse())
    await m.clear()
    await m.to(SEVEN)
    const hourly = await m.watch({ when: { each: 'hour' }, time: '07:30', quietDays: 1 })
    const byHour: string[] = []
    for (let hour = 0; hour < 72; hour++) {
      // the day is under the limit in each second hour
      await m.to(SEVEN, hour * HOUR + 30 * 60_000)
      await m.day(dayOf(plus(SEVEN, (hour + 1) * HOUR + 30 * 60_000)), 20, hour % 2 ? 19 : 10)
      byHour.push(...(await m.work()))
    }
    expect(byHour).toHaveLength(72)
    expect(byHour.filter((state) => state === 'told')).toHaveLength(3)
    expect(byHour.filter((state) => state === 'quiet')).toHaveLength(33)
    expect((await m.one(hourly.id)).watch.nextAt).toBe(plus(SEVEN, 72 * HOUR + 30 * 60_000))
  }, 60_000)

  test('a change of more than so many percent is held against the value of the look before', async () => {
    const one = await m.watch({ numberId: 'pieces', rule: { is: 'changes', percent: 10 }, quietDays: 1 })
    const pieces = [100, 110, 122, 0, 122, 130]
    const states: string[] = []
    for (const [day, count] of pieces.entries()) { await m.day(dayOf(YESTERDAY, day), count, count); await m.to(SEVEN, day * DAY); states.push(...(await m.work())) }
    // the sum of nothing is 0, and from nothing there is no percentage that somebody could read
    expect(states).toEqual(['fine', 'fine', 'told', 'told', 'told', 'fine'])
    expect((await m.told()).map(({ payload }) => [payload.before, payload.value, payload.change, payload.limit])).toEqual([['110', '122', '10.9', '10'], ['122', '0', '-100', '10'], ['0', '122', null, '10']])
    expect((await m.one(one.id)).looks[0]).toMatchObject({ state: 'fine', value: '130', before: '122' })
  })
  test('what a look found by the limit of before says nothing about the limit of now, and a pause or another person to tell changes nothing of it', async () => {
    const one = await m.watch()
    await isFall(YESTERDAY)
    await m.to(SEVEN)
    expect(await m.work()).toEqual(['told'])
    const isOld = async () => { const { watch, looks } = await m.one(one.id); return [watch.last!.isOld, looks.map((look) => look.isOld)] }
    expect(await isOld()).toEqual([false, [false]])
    for (const more of [{ people: [colleague.userId] }, { isPaused: true }, { isPaused: false }, { time: '08:00' }, { quietDays: 1 }, { time: '07:00' }]) await m.changeWatch(one.id, more)
    expect(await isOld()).toEqual([false, [false]])
    await m.to(SEVEN, HOUR)
    for (const more of [{ rule: { is: 'under', limit: '40' } as const }, { days: 7 }]) {
      await m.changeWatch(one.id, more)
      expect(await isOld()).toEqual([true, [true]])
    }
    await isFall(dayOf(SEVEN))
    await m.to(SEVEN, DAY)
    expect(await m.work()).toEqual(['fine'])
    expect(await isOld()).toEqual([false, [false, true]])
  })
  test('a day without a value is no change: the next one is held against the last value that there was', async () => {
    const one = await m.watch({ rule: { is: 'changes', percent: 10 }, quietDays: 1 })
    const states: string[] = []
    for (const [day, [all, onTime]] of ([[20, 19], [0, 0], [20, 18], [20, 10]] as const).entries()) { await m.day(dayOf(YESTERDAY, day), all, onTime); await m.to(SEVEN, day * DAY); states.push(...(await m.work())) }
    expect(states).toEqual(['fine', 'fine', 'fine', 'told'])
    expect((await m.one(one.id)).looks.map(({ value, before }) => [value, before])).toEqual([['50', '90'], ['90', '95'], [null, '95'], ['95', null]])
  })

  test('no value is told to whoever asked for that, and the percentage of two orders on a Sunday is not when somebody wants more rows', async () => {
    const [none, few, all] = [await m.watch({ rule: { is: 'no_value' } }), await m.watch({ leastRows: 10 }), await m.watch({ leastRows: 3 })]
    await m.day(YESTERDAY, 2, 1)
    await m.to(SEVEN)
    expect((await m.work()).sort()).toEqual(['few', 'few', 'fine'])
    expect((await m.one(few.id)).looks[0]).toMatchObject({ state: 'few', value: '50', rows: 2 })
    await m.day(dayOf(YESTERDAY, 1), 3, 1)
    await m.to(SEVEN, DAY)
    expect((await m.work()).sort()).toEqual(['few', 'fine', 'told'])
    expect((await m.one(all.id)).looks[0]).toMatchObject({ state: 'told', rows: 3 })
    await m.to(SEVEN, 2 * DAY)
    // nobody delivered: fewer rows than three, and no value
    expect((await m.work()).sort()).toEqual(['few', 'few', 'told'])
    expect((await m.told()).filter(({ payload }) => payload.watchId === none.id)).toMatchObject([{ payload: { is: 'no_value', value: null, limit: null, before: expect.stringMatching(/^33\.3/) } }])
  })

  test('whoever wants more rows hears once that there are none any more, after a week and not after a weekend', async () => {
    for (let day = -9; day <= 0; day++) await isWell(dayOf(YESTERDAY, day))
    const one = await m.watch({ leastRows: 10 })
    const states: string[] = []
    // at ten, because what the tests before found in this table at seven is known for an hour
    const until = async (from: number, to: number) => { for (let day = from; day <= to; day++) { await m.to(SEVEN, day * DAY + 3 * HOUR); states.push(...(await m.work())) } }
    // two days without a delivery, and then one with some
    await until(0, 2)
    expect(await m.told()).toEqual([])
    await isWell(dayOf(YESTERDAY, 3))
    await until(3, 9)
    expect(states).toEqual(['fine', 'few', 'few', 'fine', ...Array(6).fill('few')])
    expect(await m.told()).toEqual([])
    await until(10, 14)
    const newest = `The newest "done_on" of the rows of "Delivery" is ${dayOf(YESTERDAY, 3)}, so there is none of `
    expect(await m.told()).toMatchObject([{ type: 'company_map.watch_stopped', who: m.editor.userId, payload: { watchId: one.id, title: 'Delivered on time', why: 'no_answer', message: expect.stringContaining(newest) } }])
    const { watch, looks } = await m.one(one.id)
    expect(watch).toMatchObject({ paused: null, nextAt: plus(SEVEN, 15 * DAY) })
    expect(looks[0]).toMatchObject({ state: 'few', rows: 0, message: expect.stringContaining(newest) })
    // filled again it goes on as before, and the next time is another one
    await isFall(dayOf(YESTERDAY, 15))
    await until(15, 15)
    expect((await m.told()).map(({ type }) => type)).toEqual(['company_map.watch_stopped', 'company_map.number_told'])
    await until(16, 24)
    expect((await m.told()).map(({ type }) => type)).toEqual(['company_map.watch_stopped', 'company_map.number_told', 'company_map.watch_stopped'])
  }, 60_000)

  test('100 watches of the same minute are all looked at once', async () => {
    const limit = async (who: Person) => { for (let count = 0; count < 50; count++) await m.watch({ numberId: count % 2 ? 'pieces' : 'on-time', rule: count % 2 ? { is: 'over', limit: '5' } : { is: 'under', limit: '95' } }, who) }
    await limit(m.editor)
    await limit(colleague)
    expect((await m.call(m.editor, 'POST', m.at(), m.body())).body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'watched_numbers', max: 50 } })
    await isFall(YESTERDAY)
    await m.to(SEVEN)
    expect(await m.work()).toEqual(Array.from({ length: 100 }, () => 'told'))
    expect(await m.told()).toHaveLength(100)
  }, 120_000)
})

describe('a source that does not answer is no fall', () => {
  test('it is asked again after a while, nobody hears anything, and the answer counts when it comes', async () => {
    const one = await m.watch()
    await isFall(YESTERDAY)
    await m.to(SEVEN)
    expect(await m.work(m.away())).toEqual(['waiting'])
    expect((await m.one(one.id)).looks[0]).toMatchObject({ state: 'waiting', value: null, message: expect.stringContaining('did not answer'), nextTryAt: plus(SEVEN, 5 * 60_000) })
    expect(await m.work(m.away())).toEqual([])
    await m.to(SEVEN, 5 * 60_000)
    expect(await m.work(m.away())).toEqual(['waiting'])
    expect(await m.told()).toEqual([])
    await m.to(SEVEN, 15 * 60_000)
    expect(await m.work()).toEqual(['told'])
    expect((await m.told()).map(({ type, payload }) => [type, payload.value])).toEqual([['company_map.number_told', '50']])
  })
  test('it stays away: the look is left out, whoever made the watch hears once that there is no answer, and the next day is asked as always', async () => {
    const one = await m.watch({ people: [colleague.userId] })
    let tries = 0
    for (let day = 0; day < 3; day++) for (let minutes = 0; minutes <= LATER_MS / 60_000 + 60; minutes += 5) { await m.to(SEVEN, day * DAY + minutes * 60_000); tries += (await m.work(m.away())).length }
    expect(tries).toBeLessThan(60)
    expect(await m.states(one.id)).toEqual(['left_out', 'left_out', 'left_out'])
    expect(await m.told()).toMatchObject([{ type: 'company_map.watch_stopped', who: m.editor.userId, payload: { why: 'no_answer', title: 'Delivered on time' } }])
    expect((await m.one(one.id)).watch.paused).toBeNull()
    await isFall(dayOf(YESTERDAY, 3))
    await m.to(SEVEN, 3 * DAY)
    expect(await m.work()).toEqual(['told'])
    // and when it is away another time, that is said again
    for (let minutes = 0; minutes <= LATER_MS / 60_000 + 60; minutes += 5) { await m.to(SEVEN, 4 * DAY + minutes * 60_000); await m.work(m.away()) }
    expect((await m.told()).filter(({ type }) => type === 'company_map.watch_stopped')).toHaveLength(2)
  }, 60_000)
  test('a number that is asked each hour says so only after a day', async () => {
    const one = await m.watch({ when: { each: 'hour' } })
    for (let hour = 0; hour < 30; hour++) for (const minutes of [0, 5, 15, 35]) { await m.to(SEVEN, hour * HOUR + minutes * 60_000); await m.work(m.away()); if (hour === 20) expect(await m.told()).toEqual([]) }
    expect((await m.told()).map(({ payload }) => payload.why)).toEqual(['no_answer'])
    // each look ends before the next one begins
    expect(new Set((await m.one(one.id)).looks.slice(1).map(({ state }) => state))).toEqual(new Set(['left_out']))
  }, 60_000)
  test('a break is no time without an answer: after it the day, and the week of a table that nobody fills, begin anew', async () => {
    for (let day = -9; day <= 0; day++) await isWell(dayOf(YESTERDAY, day))
    const [hourly, rows] = [await m.watch({ when: { each: 'hour' } }), await m.watch({ leastRows: 10 })]
    await m.to(SEVEN)
    expect((await m.work()).sort()).toEqual(['fine', 'fine'])
    for (const { id } of [hourly, rows]) await m.changeWatch(id, { isPaused: true })
    await m.to(SEVEN, 9 * DAY + 30 * 60_000)
    for (const { id } of [hourly, rows]) await m.changeWatch(id, { isPaused: false })
    // the source is away for an hour, and the table has had no row since the break began
    const hour = async (hours: number) => { for (const minutes of [0, 5, 15, 35]) { await m.to(SEVEN, 9 * DAY + hours * HOUR + minutes * 60_000); await m.work(m.away()) } }
    await hour(1)
    expect((await m.one(hourly.id)).looks[0]!.state).toBe('left_out')
    await m.to(SEVEN, 10 * DAY)
    await m.work()
    expect((await m.one(rows.id)).looks[0]).toMatchObject({ state: 'few', rows: 0 })
    expect(await m.told()).toEqual([])
    await m.changeWatch(hourly.id, { isPaused: true })
    for (let day = 11; day <= 17; day++) { await m.to(SEVEN, day * DAY); await m.work(); expect([day, (await m.told()).map(({ payload }) => payload.why)]).toEqual([day, day < 17 ? [] : ['no_answer']]) }
  }, 60_000)
  test('a question that the source refuses is no fall either, and the next time is asked again', async () => {
    const one = await m.watch()
    await isFall(YESTERDAY)
    await m.to(SEVEN)
    expect(await m.work(m.away(() => new SqlFailure('refused', 'failed', 'There is no column "state".', false)))).toEqual(['failed'])
    expect((await m.told()).map(({ type, payload }) => [type, payload.why])).toEqual([['company_map.watch_stopped', 'no_answer']])
    expect((await m.one(one.id)).watch).toMatchObject({ paused: null, nextAt: plus(SEVEN, DAY) })
  })
  test('the service was away for more than half a day: this time is left out, and only the next one is asked', async () => {
    const one = await m.watch()
    await isFall(YESTERDAY)
    await m.to(SEVEN, LATER_MS + 1)
    expect(await m.work()).toEqual([])
    expect((await m.one(one.id)).looks).toMatchObject([{ state: 'left_out', dueAt: SEVEN }])
    expect(await m.told()).toEqual([])
    // ten days later, an hour after its time: that of this morning is made, and none of the nine before
    await m.day(dayOf(YESTERDAY, 10), 20, 10)
    await m.to(SEVEN, 10 * DAY + HOUR)
    expect([...(await m.work()), ...(await m.work())]).toEqual(['told'])
    expect((await m.one(one.id)).looks.map(({ state, dueAt }) => [state, dueAt])).toEqual([['told', plus(SEVEN, 10 * DAY)], ['left_out', plus(SEVEN, DAY)], ['left_out', SEVEN]])
    expect((await m.one(one.id)).watch.nextAt).toBe(plus(SEVEN, 11 * DAY))
    // each hour: one look, and not twelve
    const hourly = await m.watch({ when: { each: 'hour' }, numberId: 'pieces', rule: { is: 'no_value' } })
    await m.to(SEVEN, 20 * DAY + 20 * 60_000)
    await m.work()
    await m.work()
    expect((await m.one(hourly.id)).looks.map(({ dueAt }) => dueAt)).toEqual([plus(SEVEN, 20 * DAY), plus(SEVEN, 10 * DAY + 2 * HOUR)])
  })
  test('a worker that was stopped in the middle: another one goes on with it, and it is told once', async () => {
    const one = await m.watch()
    await isFall(YESTERDAY)
    await m.to(SEVEN)
    await whileShut(m.x.w.t.admin, m.x.A, async () => expect(await numbersDue(m.x.env)).toMatchObject({ due: 0, again: 0 }))
    await numbersDue(m.x.env)
    const [job] = (await m.sql`update jobs set status = 'done', finished_at = now() where kind = ${LOOK_JOB} returning payload`) as unknown as Array<{ payload: { lookId: string } }>
    const stop = new AbortController()
    stop.abort(new Error('the service ends'))
    await lookAtNumber(m.x.env, m.x.A, job!.payload.lookId, stop.signal).catch(() => 'stopped')
    expect(await m.told()).toEqual([])
    await m.to(SEVEN, 2 * 60_000)
    // it is held for some minutes, and then it is there for everybody
    expect(await m.work()).toEqual([])
    await m.to(SEVEN, 6 * 60_000)
    expect(await m.work()).toEqual(['told'])
    expect(await m.told()).toHaveLength(1)
    expect(await m.states(one.id)).toEqual(['told'])
  })
  test('two that have the same look: while one asks the other one does nothing, and whoever was too slow says nothing when it was taken over', async () => {
    const one = await m.watch()
    await isFall(YESTERDAY)
    await m.to(SEVEN)
    await numbersDue(m.x.env)
    const lookId = await theJob(one.id)
    const [slow, quick, third] = [copy(lookId), copy(lookId), copy(lookId)]
    const first = slow.looks()
    await slow.asks
    expect(await third.looks()).toBe('nothing')
    // it is held for some minutes only
    await m.to(SEVEN, 6 * 60_000)
    const second = quick.looks()
    await quick.asks
    slow.may()
    expect(await first).toBe('nothing')
    expect([await m.told(), await m.states(one.id)]).toEqual([[], ['waiting']])
    quick.may()
    expect(await second).toBe('told')
    expect(await third.looks()).toBe('nothing')
    expect([(await m.told()).length, await m.states(one.id)]).toEqual([1, ['told']])
  })
  test('somebody changes its limit, or whom it tells, while the source is asked: the value is held against what stands there now', async () => {
    const one = await m.watch()
    const other = await m.watch({ rule: { is: 'under', limit: '40' } })
    await isFall(YESTERDAY)
    await m.to(SEVEN)
    await numbersDue(m.x.env)
    const under = [copy(await theJob(one.id)), copy(await theJob(other.id))] as const
    const looks = under.map((each) => each.looks())
    await Promise.all(under.map((each) => each.asks))
    await m.changeWatch(one.id, { rule: { is: 'under', limit: '40' } })
    await m.changeWatch(other.id, { rule: { is: 'under', limit: '90' }, people: [m.admin.userId] })
    for (const each of under) each.may()
    expect(await Promise.all(looks)).toEqual(['waiting', 'waiting'])
    expect(await m.told()).toEqual([])
    await m.to(SEVEN, 2 * 60_000)
    expect((await m.work()).filter((state) => state !== 'nothing').sort()).toEqual(['fine', 'told'])
    expect((await m.told()).map(({ who, payload }) => [who, payload.watchId]).sort()).toEqual([[m.admin.userId, other.id], [m.editor.userId, other.id]].sort())
    expect([await m.states(one.id), await m.states(other.id)]).toEqual([['fine'], ['told']])
  })
})

describe('who hears what', () => {
  test('whoever may ask hears the value, whoever may not hears that it fell without its name, and whoever left hears nothing', async () => {
    const guest = await m.x.w.signIn('leaves@a.test')
    await addMember(m.x.w, m.x.A, guest, 'editor')
    const gone = await m.x.w.signIn('last-day@a.test')
    await addMember(m.x.w, m.x.A, gone, 'editor')
    const one = await m.watch({ people: [colleague.userId, m.viewer.userId, guest.userId, gone.userId] })
    expect(one.people.map(({ id, mayAsk }) => [id, mayAsk]).sort()).toEqual([[colleague.userId, true], [m.viewer.userId, false], [guest.userId, true], [gone.userId, true]].sort())
    await m.sql`delete from memberships where org_id = ${m.x.A} and user_id = ${guest.userId}`
    // and one whose last day is over
    await m.sql`update memberships set ends_at = now() - interval '1 minute' where org_id = ${m.x.A} and user_id = ${gone.userId}`
    await isFall(YESTERDAY)
    await m.to(SEVEN)
    expect(await m.work()).toEqual(['told'])
    const told = new Map((await m.told()).map(({ who, payload }) => [who, payload]))
    expect([...told.keys()].sort()).toEqual([m.editor.userId, colleague.userId, m.viewer.userId].sort())
    expect(told.get(colleague.userId)).toMatchObject({ title: 'Delivered on time', value: '50', limit: '95' })
    expect(told.get(colleague.userId)!.by).toBeTruthy()
    expect(told.get(m.viewer.userId)).toMatchObject({ is: 'under', numberId: null, title: null, value: null, before: null, limit: null, unit: null, sources: [], from: null, to: null })
    expect(JSON.stringify(told.get(m.viewer.userId))).not.toMatch(/on-time|Delivered|ERP/)
    // and neither does the email
    const mails = (await m.sql`select to_address::text as "to", to_jsonb(o)::text as said from email_outbox o`) as unknown as Array<{ to: string; said: string }>
    expect(mails.find(({ to }) => to === m.viewer.email)!.said).not.toMatch(/Delivered on time|"50"|ERP/)
  })
  test('no row of the source stays here: not after a fall, and not after a question that the source refuses', async () => {
    const planted = [plant('late because of Nordwerk'), '48151623.42']
    const one = await m.watch({ people: [colleague.userId] })
    await isFall(YESTERDAY)
    await m.erpShop.admin.query('update sales.deliveries set state = $1, pieces = $2 where no = (select min(no) from sales.deliveries where state = $3)', [planted[0], planted[1], 'late'])
    await m.to(SEVEN)
    expect(await m.work()).toEqual(['told'])
    expect((await m.told()).map(({ payload }) => payload.value)).toEqual(['50', '50'])
    await m.erpShop.admin.query('alter table sales.deliveries rename column state to state_gone')
    try {
      await m.to(SEVEN, DAY)
      await m.work()
    } finally { await m.erpShop.admin.query('alter table sales.deliveries rename column state_gone to state') }
    expect(await m.states(one.id)).toHaveLength(2)
    expect(await plantedInDatabase(m.sql, planted)).toEqual([])
    expect(plantedIn('logs', [...m.x.w.logs(), ...m.x.api.logs()].map((line) => JSON.stringify(line)).join('\n'), planted)).toEqual([])
  }, 60_000)
  test('a channel hears that it fell, without its value; not one that became private, and none when the chat programs are switched off', async () => {
    const [program, open, hidden] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    for (const key of ['cloud.chat_programs', 'cloud.start_outside']) await m.flag(key, true)
    // a program without a sign-in: what is to be said stands there and is not sent
    await m.sql`insert into cowork_chat_programs (id, org_id, kind, outside_id, name, paused_at, created_at, updated_at) values (${program}, ${m.x.A}, 'slack', 'T1', 'Made-up chat', now(), now(), now())`
    for (const [id, name] of [[open, 'numbers'], [hidden, 'board']]) await m.sql`insert into cowork_chat_rooms (id, org_id, program_id, outside_id, name, created_at, updated_at) values (${id!}, ${m.x.A}, ${program}, ${name!}, ${name!}, now(), now())`
    const said = async () => (await m.sql`select place, content::text as content from cowork_chat_messages where slot like 'watched-number:%' order by created_at`) as unknown as Array<{ place: string; content: string }>
    try {
      await m.watch({ rooms: [open, hidden], quietDays: 1 })
      await m.sql`update cowork_chat_rooms set is_private = true where id = ${hidden}`
      await isFall(YESTERDAY)
      await m.to(SEVEN)
      expect(await m.work()).toEqual(['told'])
      const first = await said()
      expect(first.map(({ place }) => place)).toEqual(['numbers'])
      expect(first[0]!.content).toContain('Delivered on time')
      expect(first[0]!.content).not.toMatch(/\b50\b|\b95\b|ERP/)
      expect((await m.audits()).at(-1)).toMatchObject({ action: 'company_map.watch_told', details: { people: 1, rooms: 1 } })
      await m.flag('cloud.chat_programs', false)
      await isFall(dayOf(SEVEN))
      await m.to(SEVEN, DAY)
      expect(await m.work()).toEqual(['told'])
      expect(await said()).toHaveLength(1)
      expect(await m.told()).toHaveLength(2)
    } finally {
      await m.sql`delete from cowork_chat_programs where id = ${program}`
      for (const key of ['cloud.chat_programs', 'cloud.start_outside']) await m.flag(key, false)
    }
  })
  test('somebody loses the right to the source: they hear no value from then on', async () => {
    await m.watch({ people: [colleague.userId] }, m.admin)
    await isFall(YESTERDAY)
    await m.set(m.erp, { audience: { of: 'people', people: [m.admin.userId] } })
    await m.to(SEVEN)
    expect(await m.work()).toEqual(['told'])
    expect((await m.told()).map(({ who, payload }) => [who, payload.value]).sort()).toEqual([[m.admin.userId, '50'], [colleague.userId, null]].sort())
  })
  test('whoever made it may not ask any more: nothing is asked, they hear it without the name of the number, and it stops until they say so', async () => {
    const one = await m.watch({ people: [m.admin.userId] }, colleague)
    await isFall(YESTERDAY)
    await m.sql`update memberships set role = 'viewer' where org_id = ${m.x.A} and user_id = ${colleague.userId}`
    try {
      await m.to(SEVEN)
      expect(await m.work()).toEqual(['failed'])
      expect((await m.sql`select count(*)::int as n from data_questions`)[0]!.n).toBe(0)
      const told = await m.told()
      expect(told).toMatchObject([{ type: 'company_map.watch_stopped', who: colleague.userId, payload: { why: 'no_right', title: null, numberId: null, message: null } }])
      expect(JSON.stringify(told)).not.toMatch(/Delivered|ERP/)
      await m.to(SEVEN, DAY)
      expect(await m.work()).toEqual([])
      // it is still theirs, without what it found
      expect((await m.one(one.id, colleague))).toMatchObject({ watch: { paused: 'no_right', nextAt: null, number: { title: null }, last: null }, looks: [] })
      const { watch } = await m.one(one.id, colleague)
      expect((await m.call(colleague, 'PATCH', m.at(`/${one.id}`), { expectedVersion: watch.version, isPaused: false })).status).toBe(400)
    } finally {
      await m.sql`update memberships set role = 'editor' where org_id = ${m.x.A} and user_id = ${colleague.userId}`
    }
    expect(await m.changeWatch(one.id, { isPaused: false }, colleague)).toMatchObject({ paused: null, nextAt: plus(SEVEN, 2 * DAY) })
  })
  test('the last day of whoever made it is over: nothing is asked in their name', async () => {
    await m.watch({ people: [m.admin.userId] }, colleague)
    await isFall(YESTERDAY)
    await m.sql`update memberships set ends_at = now() - interval '1 minute' where org_id = ${m.x.A} and user_id = ${colleague.userId}`
    try {
      await m.to(SEVEN)
      expect(await m.work()).toEqual(['failed'])
      expect((await m.sql`select count(*)::int as n from data_questions`)[0]!.n).toBe(0)
      expect(await m.told()).toEqual([])
    } finally {
      await m.sql`update memberships set ends_at = null where org_id = ${m.x.A} and user_id = ${colleague.userId}`
    }
  })
  test('the right goes while the source is asked: nobody hears the value that comes back', async () => {
    const one = await m.watch({ people: [m.admin.userId] }, colleague)
    await isFall(YESTERDAY)
    await m.to(SEVEN)
    const slow = { ...m.x.env, sessions: new Proxy(m.x.env.sessions, { get: (target, key) => {
      if (key !== 'read') return Reflect.get(target, key)
      return async (...args: unknown[]) => {
        const rows = await (Reflect.get(target, key) as (...all: unknown[]) => Promise<unknown>).apply(target, args)
        await m.sql`update memberships set role = 'viewer' where org_id = ${m.x.A} and user_id = ${colleague.userId}`
        return rows
      }
    } }) }
    try {
      expect(await m.work(slow)).toEqual(['failed'])
      expect((await m.told()).map(({ who, payload }) => [who, payload.why, payload.value])).toEqual([[colleague.userId, 'no_right', undefined]])
    } finally {
      await m.sql`update memberships set role = 'editor' where org_id = ${m.x.A} and user_id = ${colleague.userId}`
    }
    expect((await m.one(one.id, colleague)).watch.paused).toBe('no_right')
  })
  test('whoever made it leaves the organisation: the watch goes with them, and nobody hears of it again', async () => {
    const guest = await m.x.w.signIn('goes@a.test')
    await addMember(m.x.w, m.x.A, guest, 'editor')
    await m.watch({ people: [m.admin.userId] }, guest)
    await isFall(YESTERDAY)
    await m.sql`delete from memberships where org_id = ${m.x.A} and user_id = ${guest.userId}`
    await m.to(SEVEN)
    await m.work()
    expect(await m.told()).toEqual([])
    expect((await m.sql`select count(*)::int as n from data_questions`)[0]!.n).toBe(0)
  })
  test('a source starts to show each person their own rows: a watch that others hear stops and says why, and one of a single person goes on', async () => {
    const [others, mine] = [await m.watch({ people: [colleague.userId] }), await m.watch()]
    await isFall(YESTERDAY)
    await m.set(m.erp, { rows: { by: 'column', tables: [{ schema: 'sales', name: 'deliveries', sees: 'own', column: 'state', is: 'address', field: null }] } })
    await m.to(SEVEN)
    await m.work()
    expect((await m.one(others.id)).watch.paused).toBe('own_rows')
    expect((await m.one(mine.id)).watch.paused).toBeNull()
    expect((await m.told()).filter(({ who }) => who === colleague.userId)).toEqual([])
    // and no watch with others can be made of it
    expect((await m.call(m.editor, 'POST', m.at(), m.body({ people: [colleague.userId] }))).body.error.details[0]).toMatchObject({ path: 'body.people', message: expect.stringContaining('only you can be told') })
  })
})

describe('the number means something else', () => {
  test('three watches that stop by one change are three lines in the app and wait to go out as one email', async () => {
    await m.watch()
    await m.watch({ rule: { is: 'under', limit: '90' } })
    await m.watch({ rule: { is: 'under', limit: '80' } })
    await isFall(YESTERDAY)
    const before = (await m.map(m.editor, 'GET', '/entries/number/on-time')).content
    await m.change('number/on-time', { formula: '100 * count(state == "late") / count()' } as never)
    try {
      await m.to(SEVEN)
      await m.work()
      expect((await m.told()).map(({ type, payload }) => [type, payload.why])).toEqual(Array(3).fill(['company_map.watch_stopped', 'meaning']))
      const mails = await m.sql`select template, status, digest from email_outbox` as unknown as object[]
      expect(mails.map((row) => ({ ...row }))).toEqual(Array(3).fill({ template: 'company_map.watch_stopped', status: 'pending', digest: true }))
    } finally {
      await m.map(m.editor, 'PUT', '/entries/number/on-time', { revision: (await m.map(m.editor, 'GET', '/entries/number/on-time')).revision, content: before })
      await m.approve('number/on-time')
    }
  })

  test('the watch waits until somebody looked at its limit, and says so', async () => {
    const one = await m.watch()
    await isFall(YESTERDAY)
    const before = (await m.map(m.editor, 'GET', '/entries/number/on-time')).content
    await m.change('number/on-time', { formula: '100 * count(state == "late") / count()' } as never)
    try {
      await m.to(SEVEN)
      expect(await m.work()).toEqual(['failed'])
      expect((await m.told()).map(({ type, payload }) => [type, payload.why, payload.title])).toEqual([['company_map.watch_stopped', 'meaning', 'Delivered on time']])
      const stopped = (await m.one(one.id)).watch
      expect(stopped).toMatchObject({ paused: 'meaning', nextAt: null })
      // going on alone is not enough
      expect((await m.call(m.editor, 'PATCH', m.at(`/${one.id}`), { expectedVersion: stopped.version, isPaused: false })).body.error.details[0]).toMatchObject({ path: 'body.isRight' })
      expect(await m.changeWatch(one.id, { isRight: true })).toMatchObject({ paused: null, nextAt: plus(SEVEN, DAY), rule: { is: 'under', limit: '95' } })
    } finally {
      await m.map(m.editor, 'PUT', '/entries/number/on-time', { revision: (await m.map(m.editor, 'GET', '/entries/number/on-time')).revision, content: before })
      await m.approve('number/on-time')
    }
    await m.to(SEVEN, DAY)
    expect(await m.work()).toEqual(['failed'])
    // another limit says the same as "it is right"
    expect(await m.changeWatch(one.id, { rule: { is: 'under', limit: '90' } })).toMatchObject({ paused: null, rule: { is: 'under', limit: '90' } })
  })
  test('a new title or another person who is responsible is no other meaning', async () => {
    const one = await m.watch()
    await isWell(YESTERDAY)
    await m.change('number/on-time', { title: 'Delivered in time', owner: 'role:sales-lead' } as never)
    await m.to(SEVEN)
    expect(await m.work()).toEqual(['fine'])
    expect((await m.one(one.id)).watch).toMatchObject({ paused: null, number: { title: 'Delivered in time' } })
    await m.change('number/on-time', { title: 'Delivered on time', owner: 'role:finance-lead' } as never)
  })
  test('another right of a column and a column that the number does not use are no other meaning, and where its rows lie is', async () => {
    const one = await m.watch()
    await isWell(YESTERDAY)
    const { object } = (await m.map(m.editor, 'GET', '/entries/number/on-time')).content as { object: string }
    const before = (await m.map(m.editor, 'GET', `/entries/object/${object}`)).content as { fields: Record<string, { agents_may?: string[] }> }
    const opened = Object.fromEntries(Object.entries(before.fields).map(([name, field]) => [name, { ...field, agents_may: [...new Set([...(Array.isArray(field.agents_may) ? field.agents_may : []), 'join'])] }]))
    await m.change(`object/${object}` as never, { fields: { ...opened, packed_by: { type: 'string', title: 'Packed by', agents_may: 'never' } } } as never)
    try {
      await m.to(SEVEN)
      expect(await m.work()).toEqual(['fine'])
      expect([(await m.one(one.id)).watch.paused, await m.told()]).toEqual([null, []])
      await m.change(`object/${object}` as never, { fields: Object.fromEntries(Object.entries(opened).map(([name, field]) => [name, name === 'state' ? { ...field, column: 'state_of_today' } : field])) } as never)
      await m.to(SEVEN, DAY)
      await m.work()
      expect((await m.one(one.id)).watch.paused).toBe('meaning')
    } finally { await m.change(`object/${object}` as never, { fields: before.fields } as never) }
  })
  test('a number that was stopped in the map stops its watches', async () => {
    const one = await m.watch({ numberId: 'pieces', rule: { is: 'under', limit: '5' } })
    await isFall(YESTERDAY)
    const now = await m.map(m.admin, 'GET', '/entries/number/pieces')
    await m.map(m.admin, 'POST', '/entries/number/pieces', { decision: 'stop', revision: now.revision, note: 'It is wrong.' })
    try {
      await m.to(SEVEN)
      expect(await m.work()).toEqual(['failed'])
      expect((await m.one(one.id)).watch.paused).toBe('not_there')
      expect((await m.told()).map(({ payload }) => payload.why)).toEqual(['not_there'])
    } finally { await m.approve('number/pieces') }
  })
})

describe('the clock', () => {
  test('is a job of each minute, has its look in the queue once, and forgets what is older than half a year', async () => {
    const one = await m.watch()
    await isWell(YESTERDAY)
    await m.to(SEVEN)
    await Promise.all(Array.from({ length: 5 }, () => numbersDue(m.x.env)))
    expect((await m.sql`select count(*)::int as n from jobs where kind = ${LOOK_JOB} and status = 'queued'`)[0]!.n).toBe(1)
    await m.work()
    expect(await m.states(one.id)).toEqual(['fine'])
    await m.to(SEVEN, 181 * DAY)
    expect((await numbersDue(m.x.env)).dropped).toBe(1)
    expect(DUE_JOB).toBe('company_map.number_due')
  })
  test('does nothing for an organisation without the switch, and goes on with the next time when it comes back', async () => {
    const one = await m.watch()
    await isFall(YESTERDAY)
    await m.flag('cloud.company_map', false)
    try {
      await m.to(SEVEN)
      expect(await m.work()).toEqual([])
      expect(await m.told()).toEqual([])
      expect((await m.call(m.editor, 'GET', m.at())).body.error.code).toBe('feature_disabled')
    } finally { await m.flag('cloud.company_map', true) }
    await m.to(SEVEN, HOUR)
    expect(await m.work()).toEqual(['told'])
    expect(await m.states(one.id)).toEqual(['told'])
  })
  test('a look that is in the queue when the switch goes off asks nothing, and is made when it comes back', async () => {
    const one = await m.watch()
    await isFall(YESTERDAY)
    await m.to(SEVEN)
    await numbersDue(m.x.env)
    const lookId = await theJob(one.id)
    const registry = new JobRegistry()
    registerWatchedNumberJobs(registry, () => m.x.env)
    const runs = () => registry.get(LOOK_JOB)!.handler({ lookId }, { orgId: m.x.A, db: m.x.w.t.db, signal: new AbortController().signal, log: m.x.env.log } as never)
    await m.flag('cloud.company_map', false)
    try {
      await runs()
      expect((await m.sql`select count(*)::int as n from data_questions`)[0]!.n).toBe(0)
    } finally { await m.flag('cloud.company_map', true) }
    expect(await m.states(one.id)).toEqual(['waiting'])
    await runs()
    expect([await m.states(one.id), (await m.told()).length]).toEqual([['told'], 1])
  })
})
