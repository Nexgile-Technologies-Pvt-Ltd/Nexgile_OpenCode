/**
 * Limits for an hour and for windows that roll in the running program (BLD-10, #2209), over HTTP: the headers for programs, a budget of zero, more until a
 * time, what the page gets, and who reads which number. The rules themselves are tested in packages/agent-runtime/src/budgets.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { packageOf, workflow } from '@nexgile/agent-runtime/triggers/testing'
import { howToTurnOn } from '@nexgile/agent-spec/parts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const HOUR = 3_600_000
let t: TestInstallation
let program: Program
let ada: TestCaller
let mia: TestCaller
let olga: TestCaller
let shop: TestCaller
beforeAll(async () => {
  t = await createInstallation((text) => text.replace(/( {2}finance:\n)/, '$1    features: [budgets, settings]\n'), undefined, { off: ['alerts'] })
  program = await t.start()
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  mia = await addPerson(program, 'Mia', { finance: ['operator'] })
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  shop = await addKey(program, 'finance', 'builder')
  const releaseId = await installedRelease(program, { files: packageOf(workflow({ id: 'parcels' }), 'parcels') }, 'finance')
  await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
})
afterAll(() => t?.drop())

const at = (path: string) => `/api/v1/areas/finance${path}`
let orders = 0
const start = (caller: TestCaller) => call(program, caller, 'POST', at('/workflows/parcels/runs'), { input: { order: `L-${++orders}` }, ...(caller.headers.cookie && { inMyName: true }) })
const run = async (runId: string, caller: TestCaller) => (await call(program, caller, 'GET', at(`/runs/${runId}`))).body
const isDone = (runId: string) => until(`the end of ${runId}`, async () => (await run(runId, ada)).state === 'done')
const budget = async (id: string) => (await call(program, ada, 'GET', at('/budgets'))).body.budgets.find((one: { id: string }) => one.id === id)
const numbers = new Map<string, number>()
const put = (id: string, value: object | null) => {
  const last = { replaces: numbers.get(id) ?? null, reason: 'For a test' }
  return value ? call(program, ada, 'PUT', at(`/settings/budgets.${id}`), { value, ...last }) : call(program, ada, 'POST', at(`/settings/budgets.${id}/back`), { to: 0, ...last })
}
async function setTo(id: string, value: object | null): Promise<void> {
  const made = await put(id, value)
  expect(made).toMatchObject({ status: 200, body: { state: 'changed' } })
  numbers.set(id, made.body.number)
}
/** For the time of one test. */
async function withBudget(id: string, value: object, work: () => Promise<void>): Promise<void> {
  await setTo(id, value)
  try {
    await work()
  } finally {
    await setTo(id, null)
  }
}
const limits = ({ headers }: { headers: Headers }) => ['limit', 'remaining', 'reset'].map((name) => headers.get(`ratelimit-${name}`)).map((one) => (one === null ? null : Number(one)))
const more = (id: string, body: object) => call(program, ada, 'POST', at(`/budgets/${id}/more`), body)

/** What it counts before anything is asked of it. */
async function withBudgetOf(id: string, value: object): Promise<any> {
  let now: unknown
  await withBudget(id, value, async () => void (now = await budget(id)))
  return now
}

describe('a program with a key', () => {
  test('reads its limit from each answer, and at the end how many seconds to wait', async () => {
    await withBudget('each-key', { for: 'access_key', per: 'any_60_minutes', runs: 3, atEnd: 'refuse' }, async () => {
      const answers = [await start(shop), await start(shop), await start(shop)]
      expect(answers.map(({ status }) => status)).toEqual([201, 201, 201])
      expect(answers.map((one) => limits(one).slice(0, 2))).toEqual([[3, 2], [3, 1], [3, 0]])
      for (const one of answers) expect(limits(one)[2]).toBeWithin(3500, 3602)
      const no = await start(shop)
      const { all, each, rolls } = await budget('each-key')
      expect([all, rolls, each.those.length]).toEqual([null, true, 1])
      const [limit, left, reset] = limits(no)
      expect(no).toMatchObject({ status: 429, body: { error: { code: 'too_many', reason: 'budget_over', budget: { for: 'access_key', per: 'any_60_minutes', until: each.those[0].roomAt, isHeld: false, own: { what: 'runs', limit: 3, left: 0 }, seconds: reset } } } })
      expect([limit, left, no.headers.get('retry-after')]).toEqual([3, 0, String(reset)])
      expect(reset).toBeWithin(3500, 3602)
      expect(no.body.error.message).toEndWith(' Its limit is 3 runs.')
      // a person has no budget of a key, and reads nothing of it
      expect(limits(await start(mia))).toEqual([null, null, null])
    })
  })

  test('hears from the budget of others when to come back, and no number', async () => {
    await withBudget('hour', { for: 'package', package: 'parcels', per: 'hour', runs: 1, atEnd: 'refuse' }, async () => {
      const used = Number((await budget('hour')).all.used)
      if (used === 0) await start(shop)
      const no = await start(shop)
      expect([no.status, ...limits(no)]).toEqual([429, null, null, null])
      expect(Object.keys(no.body.error.budget).toSorted()).toEqual(['for', 'isHeld', 'message', 'package', 'per', 'seconds', 'until'])
      expect(Number(no.headers.get('retry-after'))).toBeWithin(1, 3601)
      expect(JSON.stringify(no.body)).not.toMatch(/limit|used":|\b1 run\b/)
    })
  })
})

test('somebody presses Stop while runs wait for a limit: room alone does not begin it, and a run that is ended leaves the line', async () => {
  const stop = async (body: object) => (await call(program, olga, 'POST', at('/stops'), { reason: 'Something is wrong', ...body })).body.stop.stopId as string
  const { all: { used } } = await withBudgetOf('line', { for: 'package', package: 'parcels', per: 'any_24_hours', runs: 100, atEnd: 'wait' })
  await withBudget('line', { for: 'package', package: 'parcels', per: 'any_24_hours', runs: Number(used) + 1, atEnd: 'wait' }, async () => {
    const [first, held, ended] = [await start(shop), await start(shop), await start(shop)].map(({ body }) => body.runId as string)
    await isDone(first!)
    expect((await budget('line')).all).toMatchObject({ isFull: true, waiting: 2 })
    const paused = await stop({ covers: 'area', form: 'pause' })
    await stop({ covers: 'run', id: ended, form: 'end' })
    await until('the ended run has left the line', async () => (await run(ended!, ada)).state === 'canceled' && (await budget('line')).all.waiting === 1)
    // there is room for ten now, and still nothing begins
    await setTo('line', { for: 'package', package: 'parcels', per: 'any_24_hours', runs: Number(used) + 11, atEnd: 'wait' })
    await Bun.sleep(1500)
    expect((await run(held!, ada)).state).not.toBe('done')
    expect((await call(program, olga, 'DELETE', at(`/stops/${paused}`), { reason: 'It is repaired' })).status).toBe(204)
    await isDone(held!)
    expect((await budget('line')).all).toMatchObject({ used: String(Number(used) + 2), held: '0', waiting: 0 })
  })
})

test('a budget of zero closes, says why, and no time opens it', async () => {
  await withBudget('closed', { for: 'area', per: 'month', money: '0', atEnd: 'refuse', says: 'Closed until the audit is over. Ask <b>Ada</b>' }, async () => {
    for (const caller of [mia, shop]) {
      const no = await start(caller)
      expect(no).toMatchObject({ status: 429, body: { error: { reason: 'budget_over', message: 'The budget of this area for this month is closed. Closed until the audit is over. Ask <b>Ada</b>.', budget: { isClosed: true, says: 'Closed until the audit is over. Ask <b>Ada</b>' } } } })
      expect(no.headers.get('retry-after')).toBe('3600')
    }
    expect(await budget('closed')).toMatchObject({ limit: '0', says: 'Closed until the audit is over. Ask <b>Ada</b>', all: { limit: '0', isFull: true, roomAt: null } })
  })
  expect((await start(mia)).status).toBe(201)
})

describe('more for once', () => {
  test('needs an end where nothing begins anew, and is over at that time', async () => {
    await withBudget('day', { for: 'person', per: 'any_24_hours', runs: 1, atEnd: 'wait' }, async () => {
      const first = (await start(olga)).body.runId
      await isDone(first)
      const waits = await start(olga)
      const { each, end } = await budget('day')
      const part = each.those.find(({ subject }: { subject: { id: string } }) => subject.id === olga.id)
      expect(waits.body.waitsFor).toMatchObject({ for: 'person', per: 'any_24_hours', until: part.roomAt, own: { what: 'runs', limit: 1, left: 0 } })
      // whoever asked reads their own limit, and nobody else does
      expect((await run(waits.body.runId, olga)).budget.own).toEqual({ what: 'runs', limit: 1, left: 0 })
      const other = (await run(waits.body.runId, mia)).budget
      expect([other.for, other.own, other.message.includes('Its limit')]).toEqual(['person', undefined, false])

      const asked = { subject: olga.id, amount: '1', reason: 'The fair in Vienna', limit: part.limit, until: end }
      expect(await more('day', asked)).toMatchObject({ status: 400, body: { error: { reason: 'no_end', message: 'What rolls has no end, so say in `ends` until when it is there.' } } })
      const now = program.runtime.clock.now().getTime()
      for (const ends of [now - 1000, now + 32 * 24 * HOUR]) expect(await more('day', { ...asked, ends: new Date(ends).toISOString() })).toMatchObject({ status: 400, body: { error: { reason: 'wrong_end' } } })
      const ends = new Date(now + HOUR).toISOString()
      // the same time twice at the same moment: the second one hears that there is another limit now
      const both = await Promise.all([more('day', { ...asked, ends }), more('day', { ...asked, ends })])
      expect(both.map(({ status }) => status).toSorted()).toEqual([200, 409])
      await isDone(waits.body.runId)
      expect((await budget('day')).each.those.find((one: typeof part) => one.subject.id === olga.id)).toMatchObject({ limit: '2', used: '2', given: [{ amount: '1', reason: 'The fair in Vienna', by: { name: 'Ada' }, until: ends }] })
    })
  })
})

test('one person and one key get a limit of their own, which stands in the place of the one for each and is nobody else\'s', async () => {
  const other = await addKey(program, 'finance', 'builder')
  await setTo('each-key', { for: 'access_key', per: 'any_60_minutes', runs: 100, atEnd: 'refuse' })
  await setTo('shop', { for: 'access_key', key: shop.id, per: 'any_60_minutes', runs: 100, atEnd: 'refuse' })
  const { used } = (await budget('shop')).all
  // room for one more, and none for the third one
  await setTo('shop', { for: 'access_key', key: shop.id, per: 'any_60_minutes', runs: Number(used) + 1, atEnd: 'refuse' })
  const [yes, no] = [await start(shop), await start(shop)]
  expect([yes.status, ...limits(yes).slice(0, 2)]).toEqual([201, Number(used) + 1, 0])
  expect(no).toMatchObject({ status: 429, body: { error: { budget: { for: 'access_key', per: 'any_60_minutes', own: { what: 'runs', limit: Number(used) + 1, left: 0 } } } } })
  expect((await start(other)).status).toBe(201)
  // the page says whose it is, and that it is one part and no list
  expect(await budget('shop')).toMatchObject({ whose: { id: shop.id }, each: null, all: { used: String(Number(used) + 1), isFull: true }, tell: null })
  expect(await budget('each-key')).toMatchObject({ whose: null, all: null })
  const { all, end } = await budget('shop')
  // more of it needs no name of whom it is for
  expect((await more('shop', { amount: '1', reason: 'One more', limit: all.limit, until: end, ends: new Date(program.runtime.clock.now().getTime() + HOUR).toISOString() })).status).toBe(200)
  expect((await start(shop)).status).toBe(201)

  await setTo('mia', { for: 'person', person: mia.id, per: 'month', runs: 0, atEnd: 'refuse', says: 'Mia is on leave.' })
  expect((await start(mia)).body.error.message).toBe('Your budget for this month is closed. Mia is on leave.')
  expect((await start(olga)).status).toBe(201)
  for (const id of ['each-key', 'shop', 'mia']) await setTo(id, null)
  for (const value of [{ for: 'area', person: mia.id }, { for: 'access_key', person: mia.id }, { for: 'person', key: shop.id }]) expect((await put('wrong', { per: 'day', runs: 1, atEnd: 'wait', ...value })).status).toBe(400)
})

test('the page gets what each limit is, when there is room, and what it asks', async () => {
  await setTo('slow', { for: 'package', package: 'parcels', per: 'any_7_days', tokens: 500_000, atEnd: 'slow', says: 'Ask the desk' })
  await setTo('plain', { for: 'area', per: 'day', money: '20.00', atEnd: 'wait' })
  await setTo('strict', { for: 'area', per: 'day', money: '20.00', atEnd: 'wait', asks: 'calls' })
  expect(await budget('slow')).toMatchObject({ per: 'any_7_days', what: 'tokens', limit: '500000', atEnd: 'slow', asks: 'calls', says: 'Ask the desk', rolls: true, all: { roomAt: null, paused: 0, isFull: false } })
  expect(await budget('plain')).toMatchObject({ asks: 'starts', says: null, rolls: false })
  expect(await budget('strict')).toMatchObject({ asks: 'calls' })
  for (const id of ['slow', 'plain', 'strict']) await setTo(id, null)
})

test('a wrong body is refused with a sentence that names the field', async () => {
  const wrong = async (value: object) => {
    const { status, body } = await put('wrong', value)
    return [status, ...(body.error.fields ?? []).map(({ field, message }: { field: string; message: string }) => `${field}: ${message}`)]
  }
  const good = { for: 'area', per: 'hour', money: '1.00', atEnd: 'wait' }
  expect(await wrong({ ...good, money: '0' })).toEqual([400, 'value.says: is missing: a budget of zero closes, and people read here why', 'value.atEnd: has to be "refuse": a budget of zero closes'])
  expect((await wrong({ ...good, per: 'any_61_minutes' }))[1]).toStartWith('value.per: ')
  expect((await wrong({ ...good, asks: 'sometimes' }))[1]).toStartWith('value.asks: ')
  expect(await wrong({ ...good, says: 'x'.repeat(201) })).toEqual([400, 'value.says: is longer than 200 characters'])
  expect((await wrong({ ...good, limit: 3 }))[1]).toContain('limit')
  expect(await wrong({ ...good, tell: { roles: ['operator'] } })).toEqual([400, `value.tell: needs a part that is off in this area. ${howToTurnOn(['alerts'])}`])
  expect((await call(program, mia, 'PUT', at('/settings/budgets.wrong'), { value: good, replaces: null, reason: 'For a test' })).status).toBe(403)
})

test('no key, no reason and no sentence of a limit stands in the log', async () => {
  const log = JSON.stringify(t.lines)
  expect(log).toContain('database_migrated')
  for (const secret of [shop.headers.authorization!.split(' ')[1]!, mia.headers.cookie!.split('=')[1]!, 'The fair in Vienna', 'Closed until the audit is over']) expect(log).not.toContain(secret)
})
