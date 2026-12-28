/**
 * Budgets in the running program (ORG-2, #2054), over HTTP: who waits, who is refused and with which words, what the page gets, and who may give
 * more. The rules themselves are tested in packages/agent-runtime/src/budgets.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { packageOf, workflow } from '@nexgile/agent-runtime/triggers/testing'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, Talker, wordsOf } from './helpdesk.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let ada: TestCaller
let mia: TestCaller
let olga: TestCaller
let shop: TestCaller

/** `sales` has the settings of a budget and not the part, so nothing of it counts there. */
const settings = (text: string): string => world.settings(text)
  .replace('    features: [chat]\n', '    features: [budgets, chat, settings]\n    budgets:\n      from-file: { for: package, package: of-the-file, per: month, runs: 1, atEnd: wait }\n')
  .replace('  sales:\n', '  sales:\n    budgets: { all: { for: area, per: month, runs: 1, atEnd: refuse } }\n')
beforeAll(async () => {
  t = await createInstallation(settings)
  program = await t.start({ fetch: world.fetch })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  mia = await addPerson(program, 'Mia', { finance: ['operator'], sales: ['operator'] })
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  shop = await addKey(program, 'finance', 'builder')
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
afterEach(() => {
  world.script = () => 'Good morning.'
})

type Sent = { inMyName?: true; key?: string; area?: string }
const at = (path: string, area = 'finance') => `/api/v1/areas/${area}${path}`
const start = (caller: TestCaller, of: string, order: string, { area, key, ...more }: Sent = {}) =>
  call(program, caller, 'POST', at(`/workflows/${of}/runs`, area), { input: { order }, ...(caller.headers.cookie && { inMyName: true }), ...more }, key === undefined ? {} : { 'idempotency-key': key })
const run = async (runId: string, caller = mia) => (await call(program, caller, 'GET', at(`/runs/${runId}`))).body
const isDone = (...runs: string[]) => until(`the end of ${runs.join()}`, async () => (await Promise.all(runs.map((id) => run(id)))).every(({ state }) => state === 'done'))
const budgets = async (caller = ada) => (await call(program, caller, 'GET', at('/budgets'))).body
const budget = async (id: string) => (await budgets()).budgets.find((one: { id: string }) => one.id === id)
/** The newest change of each budget, on top of which the next one is made. */
const numbers = new Map<string, number>()
const setTo = async (id: string, value: object) => {
  const made = await call(program, ada, 'PUT', at(`/settings/budgets.${id}`), { value, replaces: numbers.get(id) ?? null, reason: 'For a test' })
  expect(made).toMatchObject({ status: 200, body: { state: 'changed' } })
  numbers.set(id, made.body.number)
}
/** Gives more of what the page shows now. */
async function give(id: string, amount: string, { caller = ada, key, ...more }: { caller?: TestCaller; key?: string; subject?: string; limit?: string; until?: string; reason?: string } = {}) {
  const { all, each, end } = await budget(id)
  const part = all ?? each.those.find(({ subject }: { subject: { id: string } }) => subject.id === more.subject) ?? each.those[0]
  return call(program, caller, 'POST', at(`/budgets/${id}/more`), { amount, reason: 'The first of the month', limit: part?.limit ?? '1', until: end, ...more }, key === undefined ? {} : { 'idempotency-key': key })
}
/** A package with one workflow of the same name, which has nothing to do. */
async function made(name: string, areaId = 'finance', on: Program = program): Promise<void> {
  const releaseId = await installedRelease(on, { files: packageOf(workflow({ id: name }), name) }, areaId)
  const result = await on.runtime.releases.activate({ areaId, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
}
const ofPackage = (name: string, runs: number, atEnd = 'wait') => ({ for: 'package', package: name, per: 'month', runs, atEnd })
const events = async (type: string) => ((await t.owner`select details, actor_id as "by" from area_events where area_id = 'finance' and type = ${type} order by number`) as Array<{ details: Record<string, unknown>; by: string | null }>)

describe('a run that is asked for', () => {
  test('waits with a sentence when the budget is used up, and begins when an administrator gives more', async () => {
    await made('parcels')
    await setTo('parcels', ofPackage('parcels', 2))
    const first = [await start(mia, 'parcels', 'A-1'), await start(shop, 'parcels', 'A-2')]
    for (const { status, body } of first) expect([status, body.waitsFor]).toEqual([201, undefined])
    await isDone(...first.map(({ body }) => body.runId))

    const third = await start(mia, 'parcels', 'A-3')
    const { end } = await budget('parcels')
    expect(third).toMatchObject({ status: 201, body: { isNew: true, waitsFor: { for: 'package', package: 'parcels', per: 'month', until: end, isHeld: false } } })
    expect(third.body.waitsFor.message).toMatch(/^The budget of the package "parcels" for this month is used up\. This run waits\. It begins by itself on 20\d\d-\d\d-01 at 00:00 \(Europe\/Berlin\), or when an administrator gives more\.$/)
    // whoever starts it hears no amount, and the run says the same for as long as it waits
    expect(Object.keys(third.body.waitsFor).sort()).toEqual(['for', 'isHeld', 'message', 'package', 'per', 'until'])
    const fourth = await start(shop, 'parcels', 'A-4', { key: 'one' })
    expect(await run(third.body.runId)).toMatchObject({ state: 'queued', budget: { for: 'package', message: third.body.waitsFor.message } })
    // the same request again finds the same run, which still waits
    expect(await start(shop, 'parcels', 'A-4', { key: 'one' })).toMatchObject({ status: 200, body: { runId: fourth.body.runId, isNew: false } })
    expect(await budget('parcels')).toMatchObject({ packageTitle: 'Orders', limit: '2', atEnd: 'wait', what: 'runs', each: null, all: { subject: null, limit: '2', used: '2', isFull: true, hasNothingFree: true, waiting: 2, given: [] } })

    expect(await give('parcels', '1')).toMatchObject({ status: 200, body: { isNew: true } })
    await isDone(third.body.runId)
    expect(await run(third.body.runId)).toMatchObject({ budget: null })
    expect((await run(fourth.body.runId)).state).toBe('queued')
    expect((await budget('parcels')).all).toMatchObject({ limit: '3', used: '3', waiting: 1, given: [{ amount: '1', reason: 'The first of the month', by: { id: ada.id, name: 'Ada' }, forAll: false }] })
    // for good: the budget itself is larger
    await setTo('parcels', ofPackage('parcels', 10))
    await isDone(fourth.body.runId)
    expect(await budget('parcels')).toMatchObject({ limit: '10', all: { limit: '11', used: '4', isFull: false, waiting: 0 } })
    expect((await events('budget.stopped')).filter(({ details }) => details.budget === 'parcels')).toHaveLength(2)
    expect((await events('budget.given')).filter(({ details }) => details.budget === 'parcels')).toMatchObject([{ by: ada.id, details: { amount: '1', reason: 'The first of the month' } }])
  })

  test('is refused with a sentence and the time of the next try when the budget says so, and leaves nothing behind', async () => {
    await made('letters')
    await setTo('letters', ofPackage('letters', 1, 'refuse'))
    await isDone((await start(mia, 'letters', 'B-1')).body.runId)
    const count = async () => ((await t.owner`select count(*)::int as n from runs where package = 'letters'`) as [{ n: number }])[0].n
    for (const caller of [mia, shop]) {
      const no = await start(caller, 'letters', 'B-2')
      const { end } = await budget('letters')
      expect(no).toMatchObject({ status: 429, body: { error: { code: 'too_many', reason: 'budget_over', budget: { for: 'package', package: 'letters', per: 'month', until: end, isHeld: false } } } })
      expect(no.body.error.message).toMatch(/^The budget of the package "letters" for this month is used up\. New runs can begin on .* or when an administrator gives more\.$/)
      expect(new Date(no.headers.get('retry-after')!).toISOString()).toBe(end)
    }
    expect(await count()).toBe(1)
    // the case that is there already is found, and costs nothing
    expect(await start(mia, 'letters', 'B-1')).toMatchObject({ status: 200, body: { isNew: false } })
    expect(await give('letters', '1')).toMatchObject({ status: 200 })
    expect(await start(mia, 'letters', 'B-2')).toMatchObject({ status: 201 })
  })

  test('only warns when the budget says no more', async () => {
    await made('notes')
    await setTo('notes', ofPackage('notes', 1, 'warn'))
    const runs = await Promise.all(['C-1', 'C-2', 'C-3'].map((order) => start(mia, 'notes', order)))
    expect(runs.map(({ status, body }) => [status, body.waitsFor])).toEqual(Array(3).fill([201, undefined]))
    await until('it is said', async () => (await budget('notes')).all.warnedAt !== null)
    expect((await budget('notes')).all).toMatchObject({ used: '3', isFull: true, stoppedAt: null, waiting: 0 })
    const { body } = await call(program, mia, 'GET', at('/troubles'))
    expect(body.troubles.filter(({ about }: { about: { budget?: string } }) => about.budget === 'notes')).toMatchObject([{ code: 'budget.used_up', message: 'The budget of the package "notes" for this month (1 run): all of it is used. Nothing is held back.' }])
  })

  test('counts for each person apart: whoever has used theirs reads "Your budget"', async () => {
    await made('claims')
    await setTo('each', { for: 'person', per: 'month', runs: 1_000, atEnd: 'refuse' })
    await setTo('each-key', { for: 'access_key', per: 'month', runs: 1_000, atEnd: 'refuse' })
    const nina = await addPerson(program, 'Nina', { finance: ['operator'] })
    const till = await addKey(program, 'finance', 'builder')
    for (const caller of [nina, till]) await start(caller, 'claims', `D-${caller.id}`)
    const { each } = await budget('each')
    expect(each.those).toContainEqual(expect.objectContaining({ subject: { id: nina.id, name: 'Nina' }, used: '1', limit: '1000' }))
    expect((await budget('each-key')).each.those).toContainEqual(expect.objectContaining({ subject: { id: till.id, name: 'builder of finance' }, used: '1' }))
    await setTo('each', { for: 'person', per: 'month', runs: 1, atEnd: 'refuse' })
    const no = await start(nina, 'claims', 'D-2')
    expect([no.status, no.body.error.message]).toEqual([429, expect.stringMatching(/^Your budget for this month is used up\./)])
    // others have their own, and a program has none of a person
    const otto = await addPerson(program, 'Otto', { finance: ['operator'] })
    expect((await start(otto, 'claims', 'D-3')).status).toBe(201)
    expect((await start(till, 'claims', 'D-4')).status).toBe(201)
    // more for one of them only, and then for all
    expect(await give('each', '1', { subject: nina.id })).toMatchObject({ status: 200 })
    expect((await start(nina, 'claims', 'D-2')).status).toBe(201)
    expect((await start(otto, 'claims', 'D-5')).status).toBe(429)
    expect((await budget('each')).each.limit).toBe('1')
    expect(await give('each', '1', { subject: undefined, limit: '1' })).toMatchObject({ status: 200 })
    expect((await start(otto, 'claims', 'D-5')).status).toBe(201)
    expect((await budget('each')).each.those.find(({ subject }: { subject: { id: string } }) => subject.id === nina.id)).toMatchObject({ limit: '3', used: '2', given: [{ forAll: false }, { forAll: true }] })
    // whoever has used nothing yet has what was given to everybody
    expect((await budget('each')).each.limit).toBe('2')
    for (const id of ['each', 'each-key']) {
      expect(await call(program, ada, 'POST', at(`/settings/budgets.${id}/back`), { to: 0, replaces: numbers.get(id), reason: 'The test is over' })).toMatchObject({ status: 200 })
      expect(await budget(id)).toBeUndefined()
    }
  })

  test('that comes 50 times at once: exactly as many begin as the budget has, and the others wait in their order', async () => {
    await made('rush')
    await setTo('rush', ofPackage('rush', 7))
    const all = await Promise.all(Array.from({ length: 50 }, (_, i) => start(shop, 'rush', `E-${i}`)))
    expect(all.map(({ status }) => status)).toEqual(Array(50).fill(201))
    const waiting = all.filter(({ body }) => body.waitsFor)
    expect(waiting).toHaveLength(43)
    await isDone(...all.filter(({ body }) => !body.waitsFor).map(({ body }) => body.runId))
    expect((await budget('rush')).all).toMatchObject({ used: '7', held: '0', waiting: 43 })
    // two administrators' tabs give at the same moment what both saw: one of them hears that it changed
    const [one, two] = await Promise.all([give('rush', '43', { limit: '7' }), give('rush', '43', { limit: '7' })])
    expect([one.status, two.status].sort()).toEqual([200, 409])
    await isDone(...waiting.map(({ body }) => body.runId))
    expect((await budget('rush')).all).toMatchObject({ limit: '50', used: '50', waiting: 0 })
  })
})

describe('another program that sends an event', () => {
  test('hears 429 and when to send it again, and its event starts the run then', async () => {
    const files = packageOf(workflow({ id: 'hooks', triggers: '- { id: partner, kind: event, proof: access_key }' }), 'hooks')
    const releaseId = await installedRelease(program, { files })
    expect(await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })).not.toMatchObject({ kind: 'refused' })
    await setTo('hooks', ofPackage('hooks', 1, 'refuse'))
    const send = (order: string, id: string) => call(program, shop, 'POST', '/api/v1/events/finance.hooks.hooks.partner', { order }, { 'webhook-id': id })
    expect(await send('F-1', '1')).toMatchObject({ status: 202 })
    const no = await send('F-2', '2')
    expect(no).toMatchObject({ status: 429, body: { error: { reason: 'budget_over', budget: { package: 'hooks' } } } })
    expect(no.headers.get('retry-after')).not.toBeNull()
    expect(await give('hooks', '1')).toMatchObject({ status: 200 })
    expect(await send('F-2', '2')).toMatchObject({ status: 202, body: { isNew: true } })
  })
})

describe('money, with an agent in a chat', () => {
  test('a message waits while the rest is set aside for another answer, says so, and is answered by itself', async () => {
    await helpdeskIn(program)
    // the agent may use 0.20 euros for each message, and there is something for one of them
    await setTo('help', { for: 'agent', package: 'helpdesk', agent: 'refunds', per: 'month', money: '0.25', atEnd: 'wait' })
    const [nora, tom] = await Promise.all(['Nora', 'Tom'].map(async (name) => new Talker(() => program, await addPerson(program, name, { finance: ['employee'] }))))
    let goOn = () => {}
    const waits = new Promise<void>((resolve) => (goOn = resolve))
    world.script = async ({ asked }) => {
      if (asked[0]!.startsWith('First')) await waits
      return 'It is paid.'
    }
    const first = await nora!.begin('First: is INV-1 paid?')
    await nora!.answer(first, ['works'])
    const second = await tom!.begin('Second: is INV-2 paid?')
    const answer = await tom!.answer(second, ['in_line'])
    expect(answer.waitsFor).toMatchObject({ for: 'agent', package: 'helpdesk', agent: 'refunds', isHeld: true, message: expect.stringContaining('the rest is set aside for runs that are at work. This run waits and begins by itself.') })
    // an open window hears the same, and then that the agent has begun
    const told = async (): Promise<Array<Record<string, unknown>>> => (await tom!.ask('GET', `/conversations/${second.conversation}/events?as=list&after=0`)).body.events
    expect(await told()).toEqual([{ type: 'state', turn: 1, state: 'in_line', asks: [] }])
    const { all } = await budget('help')
    // the example has a rate of 1.10 dollars for a euro
    expect(all).toMatchObject({ isFull: false, used: '0', held: '0.22', waiting: 1 })
    goOn()
    expect(wordsOf(await nora!.answer(first))).toBe('It is paid.')
    expect(wordsOf(await tom!.answer(second))).toBe('It is paid.')
    expect((await told()).map(({ type }) => type)).toEqual(expect.arrayContaining(['turn.began', 'turn.ended']))
    // 1,000 tokens in and 50 out for each: 0.00375 US dollars
    await until('nothing is set aside', async () => Number((await budget('help')).all.held) === 0)
    expect(Number((await budget('help')).all.used)).toBeCloseTo(0.0075, 9)
    expect(await budget('help')).toMatchObject({ packageTitle: expect.any(String), agentTitle: 'Refunds', all: { guessed: '0' } })
    // the page of the costs says the same
    const [{ sum }] = (await t.owner`select sum(cost_usd)::text as sum from runs where area_id = 'finance' and package = 'helpdesk'`) as [{ sum: string }]
    expect(Number(sum)).toBeCloseTo(0.0075, 9)

    // refused in a chat: a sentence, and the message is not taken
    await setTo('help', { for: 'agent', package: 'helpdesk', agent: 'refunds', per: 'month', money: '0.005', atEnd: 'refuse' })
    const no = await nora!.ask('POST', `/conversations/${first.conversation}/messages`, { text: 'And INV-2?' })
    expect(no).toMatchObject({ status: 429, body: { error: { reason: 'budget_over', budget: { for: 'agent' }, message: expect.stringMatching(/^The budget of the agent "refunds" of the package "helpdesk" for this month is used up\./) } } })
    expect((await nora!.ask('GET', `/conversations/${first.conversation}/messages`)).body.messages).toHaveLength(2)
  })
})

describe('giving more', () => {
  test('the same request again gives once; what the page showed must still hold', async () => {
    await made('gifts')
    await setTo('gifts', ofPackage('gifts', 5))
    const { end } = await budget('gifts')
    const same = await Promise.all(Array.from({ length: 8 }, () => give('gifts', '2', { key: 'once', limit: '5' })))
    expect(same.map(({ status }) => status)).toEqual(Array(8).fill(200))
    expect(same.filter(({ body }) => body.isNew)).toHaveLength(1)
    expect((await budget('gifts')).all.limit).toBe('7')
    expect(await give('gifts', '2', { limit: '5' })).toMatchObject({ status: 409, body: { error: { code: 'conflict', reason: 'changed' } } })
    expect(await give('gifts', '2', { until: new Date(Date.parse(end) - 86_400_000).toISOString() })).toMatchObject({ status: 409, body: { error: { reason: 'over' } } })
    // the same words of another person are another request
    const eve = await addPerson(program, 'Eve', { finance: ['administrator'] })
    expect(await give('gifts', '1', { caller: eve, key: 'once' })).toMatchObject({ status: 200, body: { isNew: true } })
    expect((await budget('gifts')).all).toMatchObject({ limit: '8', given: [{ by: { name: 'Ada' } }, { by: { name: 'Eve' } }] })
  })

  test('wrong amounts, reasons and names are refused with the field', async () => {
    await setTo('wrong', ofPackage('gifts', 5))
    await setTo('dollars', { for: 'area', per: 'day', money: '900000', atEnd: 'warn' })
    await setTo('per-head', { for: 'person', per: 'month', tokens: 1_000_000_000, atEnd: 'warn' })
    for (const amount of ['0', '-1', '1.5', '1e3', '', ' 1', 'one', '10000000000', '٣']) expect(await give('wrong', amount)).toMatchObject({ status: 400, body: { error: { fields: [{ field: 'amount' }] } } })
    for (const amount of ['0', '0.00', '-5', '1,000', '1e3', 'NaN', '$5', '1000000']) expect(await give('dollars', amount)).toMatchObject({ status: 400, body: { error: { fields: [{ field: 'amount' }] } } })
    for (const reason of ['', '   ', '\n']) expect(await give('wrong', '1', { reason })).toMatchObject({ status: 400, body: { error: { fields: [{ field: 'reason' }] } } })
    for (const [field, value] of Object.entries({ until: 'tomorrow', limit: 5, amount: 5, more: 'x', subject: '' })) expect((await give('wrong', '1', { [field]: value })).status).toBe(400)
    expect(await give('per-head', '5', { subject: 'person-nobody' })).toMatchObject({ status: 404, body: { error: { reason: 'no_such_subject' } } })
    expect(await give('wrong', '5', { subject: mia.id })).toMatchObject({ status: 404 })
    const body = { amount: '1', reason: 'x', limit: '1', until: new Date().toISOString() }
    for (const id of ['nothing', '__proto__', 'constructor']) expect([400, 404]).toContain((await call(program, ada, 'POST', at(`/budgets/${id}/more`), body)).status)
    expect((await budget('wrong')).all.given).toEqual([])
  })

  test('only an administrator, a person and in their own area', async () => {
    await setTo('mine', ofPackage('gifts', 5))
    for (const caller of [mia, olga, await addPerson(program, 'Aud', { finance: ['auditor', 'builder'] }), await addKey(program, 'finance', 'administrator')]) expect((await give('mine', '1', { caller })).status).toBe(403)
    expect((await give('mine', '1', { caller: await addPerson(program, 'Sal', { sales: ['administrator'] }) })).status).toBe(404)
    // amounts are for those who see what an area costs
    expect((await call(program, await addPerson(program, 'Emp', { finance: ['employee'] }), 'GET', at('/budgets'))).status).toBe(403)
    expect((await budgets(mia)).budgets.map(({ id }: { id: string }) => id)).toContain('mine')
  })
})

test('an area without the part has no budgets, and its runs hear nothing of them', async () => {
  await made('elsewhere', 'sales')
  const all = await Promise.all(['G-1', 'G-2', 'G-3'].map((order) => start(mia, 'elsewhere', order, { area: 'sales' })))
  expect(all.map(({ status, body }) => [status, 'waitsFor' in body])).toEqual(Array(3).fill([201, false]))
  const one = (await call(program, mia, 'GET', at(`/runs/${all[0]!.body.runId}`, 'sales'))).body
  expect(one).not.toHaveProperty('budget')
  expect(await call(program, mia, 'GET', at('/budgets', 'sales'))).toMatchObject({ status: 404 })
  for (const table of ['budget_runs', 'budget_days', 'budget_marks']) expect((await t.owner.unsafe(`select count(*)::int as n from ${table} where area_id = 'sales'`)) as unknown).toEqual([{ n: 0 }])
})

test('a budget of the settings file works and can be changed; after a new start everything stands as before', async () => {
  await made('of-the-file')
  await isDone((await start(mia, 'of-the-file', 'I-1')).body.runId)
  const waits = (await start(mia, 'of-the-file', 'I-2')).body.runId
  const before = (await budgets()).budgets
  await program.stop()
  program = await t.start({ fetch: world.fetch })
  expect((await run(waits)).budget).toMatchObject({ package: 'of-the-file' })
  // the warnings alone come a moment later
  const numbersOf = (all: Array<{ id: string; all: object | null }>) => all.map((one) => [one.id, one.all && { ...one.all, warnedAt: null }])
  expect(numbersOf((await budgets()).budgets)).toEqual(numbersOf(before))
  await setTo('from-file', ofPackage('of-the-file', 2))
  await isDone(waits)
})

test('settings that lock the budgets, or that let two people agree, let nobody give more alone', async () => {
  // one engine for each process
  await program.stop()
  const [locked, both] = [await createInstallation((text) => settings(text).replace('    budgets:\n', '    locked: [budgets]\n    budgets:\n')), await createInstallation((text) => settings(text).replace('    budgets:\n', '    twoPeople: [budgets.from-file]\n    budgets:\n'))]
  try {
    const seen: unknown[] = []
    for (const [own, reason] of [[locked, 'locked'], [both, 'two_people']] as const) {
      const there = await own.start({ fetch: world.fetch })
      const boss = await addPerson(there, 'Boss', { finance: ['administrator'] })
      const { body } = await call(there, boss, 'GET', at('/budgets'))
      const [{ id, end, all, locked, twoPeople }] = body.budgets
      seen.push([body.locked, body.twoPeople, locked, twoPeople])
      expect(await call(there, boss, 'POST', at(`/budgets/${id}/more`), { amount: '1', reason: 'x', limit: all.limit, until: end })).toMatchObject({ status: 403, body: { error: { reason } } })
      await there.stop()
    }
    expect(seen).toEqual([[true, false, true, false], [false, false, false, true]])
  } finally {
    await locked.drop()
    await both.drop()
  }
})
