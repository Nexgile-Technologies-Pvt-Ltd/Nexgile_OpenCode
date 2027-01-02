/** For each line of a table a run begins (#2215): what comes later, or never should. Failures, a stop, a copy of the database, a key that is lost, a month without a word, and the largest table. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { setRecordDays } from '@nexgile/agent-runtime/record'
import { mailsOf } from './alerts-world.ts'
import { type AskedShop, askedShop, DONE, flow, ORDER, PAYS } from './asked-shop.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(180_000)

let w: AskedShop
let ben: TestCaller
const at = (who: TestCaller, method: string, path: string, body?: unknown) => call(w.program, who, method, `/api/v1/areas/finance/${path}`, body)
const rows = async (sql: string): Promise<any[]> => [...(await w.t.owner.unsafe(sql))]
const table = (start: string, orders: string[], more: object = {}) => ({ start: `orders.${start}.by-hand`, columns: ['order'], lines: orders.map((order, n) => ({ line: n + 2, cells: [order] })), ...more })
const many = (prefix: string, count: number): string[] => Array.from({ length: count }, (_, n) => `${prefix}-${n}`)
const begin = async (who: TestCaller, body: object): Promise<any> => {
  const answer = await at(who, 'POST', 'start-lists', { id: crypto.randomUUID(), name: 'Orders of May', ...body })
  expect({ status: answer.status, body: answer.status === 201 ? 0 : answer.body }).toEqual({ status: 201, body: 0 })
  return answer.body
}
const listOf = async (id: string): Promise<any> => (await at(w.olga, 'GET', `start-lists/${id}`)).body.list
const comesTo = (id: string, state: 'held' | 'over') => until(`the list is ${state}`, async () => (await listOf(id)).state === state, 90_000)
const goOn = async (id: string) => expect((await at(w.olga, 'POST', `start-lists/${id}/go-on`)).status).toBe(200)
/** One that waits since its first line has its run. */
const waiting = async (prefix: string, more: object = {}): Promise<string> => {
  const { id } = await begin(w.olga, { ...table('takes', many(prefix, 4)), first: 1, ...more })
  await comesTo(id, 'held')
  return id
}
const inputsLeft = async (id: string): Promise<number> => (await rows(`select count(input)::int as n from start_list_lines where list_id = '${id}'`))[0].n
const clean = () => w.program.runtime.startLists.clean('finance')

beforeAll(async () => {
  w = await askedShop({ ...PAYS, ...flow('takes', { input: ORDER, steps: DONE }) }, {
    features: ['start_lists', 'runs', 'organization_rules'],
    change: (text) => text.replace(/^( {2}finance:\n)/m, `$1    content: ${JSON.stringify({ classes: [{ scheme: 'pspf', rules: [{ from: 'protected', systems: [] }] }] })}\n`),
  })
  ben = await addPerson(w.program, 'Ben', { finance: ['shop-floor'] })
}, 120_000)
afterAll(() => w?.drop())

describe('the runs', () => {
  test('ten that fail one after the other hold the list: the next ones would fail too. Once somebody has looked, it goes on', async () => {
    const order = w.shop.order
    w.shop.order = () => Response.json({ error: 'no such order' }, { status: 404 })
    const { id: more } = await begin(w.olga, table('pays', many('B', 40)))
    await comesTo(more, 'held')
    const held = await listOf(more)
    expect(held).toMatchObject({ why: 'many_failed', changedBy: null, may: ['go_on', 'stop'] })
    // those that were on their way fail too, and no others begin
    expect(held.counts.failed + held.counts.working).toBeGreaterThanOrEqual(10)
    expect(held.counts.not_begun).toBeGreaterThanOrEqual(10)
    const told = async () => (await mailsOf(w.t)).filter((mail) => mail.includes(`starts/lists/${more}`)).map((mail) => /^Subject: (.*)$/m.exec(mail)![1])
    await until('Olga hears that it waits', async () => (await told()).length > 0, 60_000)
    expect(await told()).toEqual(['Finance: your start list waits'])
    await until('they are all over', async () => (await listOf(more)).counts.working === 0, 90_000)
    w.shop.order = order
    await goOn(more)
    await comesTo(more, 'over')
    const { counts, why } = await listOf(more)
    expect([why, counts.not_begun, counts.failed, counts.done + counts.waits + counts.failed]).toEqual([null, 0, (await rows(`select count(*)::int as n from runs r join start_list_lines l on l.area_id = r.area_id and l.run_id = r.id where l.list_id = '${more}' and r.state = 'failed'`))[0].n, 40])
  })

  test('wait as long as the area is stopped, and no more begin than work at once', async () => {
    const { stop } = (await at(w.olga, 'POST', 'stops', { covers: 'area', form: 'pause', reason: 'We look at the prices' })).body
    const { id } = await begin(w.olga, table('takes', many('S', 30)))
    await Bun.sleep(4_000)
    const { state, counts } = await listOf(id)
    expect([state, counts.done, counts.not_begun >= 10]).toEqual(['going', 0, true])
    expect((await at(w.olga, 'DELETE', `stops/${stop.stopId}`, { reason: 'They are right' })).status).toBe(204)
    await comesTo(id, 'over')
    expect((await listOf(id)).counts).toMatchObject({ done: 30, not_begun: 0 })
  })

  test('have the class that was stated for all of them, and the page says before what such a run has cost', async () => {
    // thirty runs of this workflow are over, and none of them used a model
    const cost = async (who: TestCaller) => (await at(who, 'POST', 'start-lists/check', table('takes', ['C-1']))).body.cost
    expect([await cost(w.olga), await cost(ben)]).toEqual([{ runs: expect.any(Number), halfUsd: expect.stringMatching(/^0/), highestUsd: expect.stringMatching(/^0/) }, null])
    const { id } = await begin(w.olga, { ...table('takes', ['C-1', 'C-2']), class: 'protected' })
    await comesTo(id, 'over')
    expect(await rows(`select c.class, count(*)::int as n from start_list_lines l join runs r on r.area_id = l.area_id and r.id = l.run_id join case_classes c on c.area_id = r.area_id and c.case_id = r.case_id where l.list_id = '${id}' group by 1`)).toEqual([{ class: 'protected', n: 2 }])
  })
})

describe('a list that waits', () => {
  test('begins nothing after the database came back from a copy, before somebody has looked: what began since is not in it', async () => {
    const id = await waiting('R')
    await goOn(id).then(() => comesTo(id, 'over'))
    const { id: going } = await begin(w.olga, { ...table('takes', many('T', 4)), first: 1 })
    await comesTo(going, 'held')
    await w.t.owner`insert into recoveries (area_id, id, why, began_at, told_at, opened_at, opened_by, reason, look_until) values ('finance', 'copy', 'older', now(), now(), now(), ${w.olga.id}, 'We have looked', now())`
    // as it stands in a copy of the moment in which it went on
    await w.t.owner`update start_lists set state = 'going', why = null, went_on_at = made_at, next_at = now() where id = ${going}::uuid`
    await until('it waits for that', async () => (await listOf(going)).why === 'restored')
    expect((await listOf(going)).counts).toMatchObject({ done: 1, not_begun: 3 })
    await goOn(going)
    await comesTo(going, 'over')
    expect((await listOf(going)).counts).toMatchObject({ done: 4, not_begun: 0 })
  })

  test('says so when nobody can read its lines any more, and can only be stopped', async () => {
    const id = await waiting('U')
    await w.t.owner`update start_lists set data_key = ${new Uint8Array(64)} where id = ${id}::uuid`
    await goOn(id)
    await until('it says so', async () => (await listOf(id)).why === 'unreadable')
    expect((await at(w.olga, 'POST', `start-lists/${id}/stop`)).body).toMatchObject({ state: 'over', counts: { left_out: 3 } })
  })

  test('is over after a month without a word, and what stood in it is gone. Later the words of a check go too', async () => {
    const [old, young] = [await waiting('V'), await waiting('W')]
    await w.t.owner`update start_lists set since = now() - interval '31 days' where id = ${old}::uuid`
    await clean()
    expect([(await listOf(old)).state, (await listOf(old)).why, (await listOf(old)).counts.left_out, await inputsLeft(old)]).toEqual(['over', 'too_long', 3, 0])
    expect([(await listOf(young)).state, await inputsLeft(young)]).toEqual(['held', 3])

    await w.t.owner`update start_list_lines set state = 'refused', reason = 'content_refused', says = 'Mia Keller has it already', tried_at = now() where list_id = ${old}::uuid and line = 3`
    await clean()
    const says = async () => (await at(w.olga, 'GET', `start-lists/${old}/lines?state=refused`)).body.lines.map((line: any) => [line.reason, line.says])
    expect(await says()).toEqual([['content_refused', 'Mia Keller has it already']])
    await w.t.owner`update start_lists set since = now() - interval '31 days' where id = ${old}::uuid`
    await clean()
    expect(await says()).toEqual([['content_refused', null]])
    // the area keeps its records for as long as it wants, so its lists stay. When it keeps them for 200 days, one of before goes with them
    await w.t.owner`update start_lists set since = now() - interval '2 years' where id = ${old}::uuid`
    await clean()
    expect((await listOf(old)).state).toBe('over')
    await setRecordDays(w.program.runtime, 'finance', 200)
    // a shorter time holds after a week
    await w.t.owner.unsafe(`alter table area_events disable trigger user; update area_events set stored_at = now() - interval '8 days' where area_id = 'finance' and type = 'records.days_set'; alter table area_events enable trigger user`)
    await clean()
    expect((await at(w.olga, 'GET', `start-lists/${old}`)).status).toBe(404)
    expect(await rows(`select count(*)::int as n from start_list_lines where list_id = '${old}'`)).toEqual([{ n: 0 }])
    expect((await listOf(young)).state).toBe('held')
  })
})

describe('2,000 lines', () => {
  test('are looked at, begun, shown and given back without anybody waiting for long', async () => {
    const body = { start: 'orders.takes.by-hand', columns: ['order', 'note', 'pieces'], lines: Array.from({ length: 2_000 }, (_, n) => ({ line: n + 2, cells: [`Z-${n}`, 'A remark of somebody about this order, and what they have promised', String(n + 1)] })) }
    const took: Record<string, number> = {}
    const timed = async <T>(what: string, work: () => Promise<T>): Promise<T> => {
      const from = performance.now()
      const answer = await work()
      took[what] = Math.round(performance.now() - from)
      return answer
    }
    const checked = (await timed('check', () => at(w.olga, 'POST', 'start-lists/check', body))).body
    expect([checked.fits, checked.wrong, checked.there.length]).toEqual([2_000, [], 0])
    const { id } = await timed('begin', () => begin(w.olga, { ...body, first: 40 }))
    await comesTo(id, 'held')
    await timed('page', () => listOf(id))
    await timed('lists', () => at(w.olga, 'GET', 'start-lists'))
    const lines = await timed('lines', () => at(w.olga, 'GET', `start-lists/${id}/lines?state=not_begun`))
    expect([lines.body.lines.length, lines.body.next]).toEqual([100, 141])
    for (const as of ['csv', 'xlsx']) {
      const answer = await timed(as, () => fetch(`${w.program.url}/api/v1/areas/finance/start-lists/${id}/file?as=${as}&language=de`, { headers: w.olga.headers }))
      expect(answer.status).toBe(200)
      if (as === 'csv') expect((await answer.text()).trimEnd().split('\r\n')).toHaveLength(2_001)
      else await answer.arrayBuffer()
    }
    console.log(`[start lists] 2,000 lines, in ms: ${JSON.stringify(took)}`)
    expect(Object.values(took).every((ms) => ms < 15_000)).toBe(true)
    expect(await inputsLeft(id)).toBe(1_960)
    expect((await timed('stop', () => at(w.olga, 'POST', `start-lists/${id}/stop`))).body.counts).toMatchObject({ done: 40, left_out: 1_960 })
    expect((await at(w.olga, 'POST', 'start-lists', { ...body, id: crypto.randomUUID(), name: 'One too many', lines: [...body.lines, { line: 2_002, cells: ['Z-x', '', '1'] }] })).status).toBe(400)
  })
})

describe('the part is switched off', () => {
  test('nobody asks for a list any more, nothing of one begins, and one that nobody has looked at for a month is over', async () => {
    const [id, { id: forgotten }] = [await waiting('X'), { id: await waiting('Y') }]
    await w.program.stop()
    await w.t.owner`update start_lists set state = 'going', why = null, went_on_at = since, next_at = case when id = ${forgotten}::uuid then now() - interval '40 days' else now() end where id in (${id}::uuid, ${forgotten}::uuid)`
    w.program = await w.t.start({}, w.t.settings((text) => text.replace(/start_lists, /, '')))
    expect((await at(w.olga, 'GET', 'start-lists')).status).toBe(404)
    await until('the cleaning was there', async () => (await rows(`select state from start_lists where id = '${forgotten}'`))[0].state === 'over', 60_000)
    expect(await rows(`select id::text as id, state, why, (select count(input)::int from start_list_lines l where l.list_id = k.id) as left from start_lists k where id in ('${id}', '${forgotten}') order by state`)).toEqual([
      { id, state: 'going', why: null, left: 3 }, { id: forgotten, state: 'over', why: 'too_long', left: 0 },
    ])
    expect(await rows(`select count(*)::int as n from cases where key like 'X-%' or key like 'Y-%'`)).toEqual([{ n: 2 }])
  })
})
