/**
 * Every way in which a run begins can say with which of several accounts it works (TOL-2, #2151), in the running program: the clock, an event of another system,
 * something that happens in a ready connection, a step of another workflow, another package, an agent of another kit, a tool over MCP, a program that asks over
 * A2A, and a run that is tried again. A person, a program and a repeated run are in connection-choices.integration.ts, a chat in connection-choices-talks.
 */
import { createHmac } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { openConnections } from '@nexgile/agent-runtime/store/testing'
import { getRelease } from '@nexgile/agent-runtime/store'
import { DEV_TODOIST, type FakeApps, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import type { Program } from '../program.ts'
import { callerKey, serve } from './asked-world.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { type Account, CHOICES, ChoicesWorld, openAccounts, ORDER_FILES, reads, returns } from './choices-world.ts'
import { activate } from './orders.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const AREA = '/api/v1/areas/finance'
const HOOK = 'a secret of the made-up warehouse, long enough'
const world = new ChoicesWorld()
let apps: FakeApps
let t: TestInstallation
let program: Program
let ada: TestCaller
let otto: TestCaller
let paula: TestCaller

const step = (id: string, steps: string, { triggers = '[{ id: by-hand, kind: manual }]', output = '' } = {}): Record<string, string> => ({
  [`workflows/${id}.yaml`]: `id: ${id}\ntitle: ${id}\ntime_zone: Europe/Berlin\ncase: { key: "\${input.order}" }\ntriggers: ${triggers}\ninput: { type: object, properties: { order: { type: string, maxLength: 200 } }, required: [order] }\nsteps:\n${steps}  - { id: done, title: Done, kind: end, result: taken }\n${output}deadline: 1d\n`,
})
const FILES = [
  returns(), reads('look'),
  reads('nightly', '[{ id: at-night, kind: schedule, cron: "0 3 * * *", case_key: "${run.id}", input: { order: "N-1" } }]'),
  reads('by-event', '[{ id: warehouse, kind: event, proof: signature }]'),
  reads('by-task', '[{ id: task-done, kind: app, connection: to-dos, start: task-finished, version: "1", input: { order: "${output.title}" } }]'),
  // the first works with what the run above works with, and the second says another one
  step('both', '  - { id: same, title: The same, kind: workflow, workflow: look, with: { order: "${input.order}-same" } }\n  - { id: other, title: Another, kind: workflow, workflow: look, connections: { shop: west }, with: { order: "${input.order}-other" } }\n'),
  // an agent of another kit does the work of this step
  step('by-clerk', '  - { id: work, title: The clerk, kind: agent, agent: clerk, with: { order: "${input.order}" } }\n'),
]
const CLERK = {
  'models.yaml': 'models:\n  main: { description: Reads and answers. }\n',
  'agents/clerk.yaml': `id: clerk\ntitle: Pays back, from outside\nrole: You work in a shop.\ninstructions: Look at the order before you pay it back.\nmodel: main\nmode: act\ntools: [read:get-order, action:book-refund]
input: { type: object, properties: { order: { type: string, maxLength: 200 } }, required: [order] }\noutput: { type: object, properties: { result: { type: string, enum: [booked, refused] } }, required: [result] }\nbudget: { money: { amount: "0.20", currency: EUR } }\nmax_model_calls: 4\n`,
}

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  const choices = {
    orders_shop: { ...CHOICES, starts: { 'orders.by-task.task-done': 'south' } },
    // another package that calls its connection the same, and means something else
    partner_shop: { title: 'Their shop', choices: { mine: { connection: 'shop-west' }, yours: { connection: 'shop-south' } }, usual: 'mine' },
  }
  t = await createInstallation((text) => `${world.settings({
    features: ['connections', 'settings', 'schedules', 'event_addresses', 'flows', 'a2a', 'runs', 'programs'], choices,
    more: '    connectionHosts: [127.0.0.1]\n',
  })(text).replace('    connections:\n', `    connections:\n      to-dos: { kind: app, settings: { app: todoist, sign_in: key, made_up: "${apps.url}" }, secret: { env: TODOIST_KEY }, test: true }\n`)}models:
  connections: { made-up: { kind: openai-compatible, address: "http://127.0.0.1:9/v1", key: none } }
  exchangeRates: { EUR: "1.10" }
  areas: { finance: { main: { connection: made-up, model: made-up, prices: { input: "1.00", output: "5.00" } } } }
`)
  Object.assign(t.env, world.env, { TODOIST_KEY: DEV_TODOIST.personalToken('nora') })
  program = await t.start({ fetch: undefined, env: t.env })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  paula = await addPerson(program, 'Paula', { finance: ['operator', 'purchasing-head'] })
  await openAccounts(program, ...FILES, CLERK, { 'connections.yaml': 'connections:\n  shop: { kind: http, access: itself }\n  to-dos: { kind: app, app: todoist, title: Tasks, access: itself }\n' })
})
afterAll(async () => {
  await t?.drop()
  await Promise.all([world.stop(), apps?.stop()])
})
beforeEach(() => world.forget())

const ask = (who: TestCaller, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => call(program, who, method, path.startsWith('/') ? path : `${AREA}/${path}`, body, headers)
const sure = async (who: TestCaller, method: string, path: string, body?: unknown) => {
  const answer = await ask(who, method, path, body)
  if (answer.status >= 300) throw new Error(`${path}: ${answer.status} ${JSON.stringify(answer.body.error)}`)
  return answer.body
}
/** The runs of a workflow that are over, the newest first, with the keys of their choices. */
const over = async (workflow: string): Promise<Array<{ id: string; keys: Record<string, string>; state: string }>> =>
  (await t.owner`select id, state, connections from runs where workflow = ${workflow} and ended_at is not null order by created_at desc` as Array<{ id: string; state: string; connections: Record<string, { key: string }> | null }>)
    .map(({ id, state, connections }) => ({ id, state, keys: Object.fromEntries(Object.entries(connections ?? {}).map(([name, { key }]) => [name, key])) }))
const comes = async (workflow: string, count = 1) => {
  await until(`${count} runs of ${workflow} are over`, async () => (await over(workflow)).length >= count)
  return over(workflow)
}
const set = async (name: string, value: unknown) => {
  const [{ n }] = (await t.owner`select max(number) as n from area_settings where area_id = 'finance' and name = ${name}`) as [{ n: number | null }]
  return ask(ada, 'PUT', `settings/${name}`, { value, replaces: n, reason: 'It fits better' })
}

test('the clock: a schedule says it, else it is the usual one, and one that says none of the choices is not saved', async () => {
  // each planned time starts one run and no second one
  const due = (minutes: number) => t.owner`update triggers set next_at = date_trunc('minute', now()) - make_interval(mins => ${minutes}) where id = 'orders.nightly.at-night'`
  await due(3)
  expect((await comes('nightly'))[0]).toMatchObject({ state: 'done', keys: { shop: 'north' } })
  expect((await set('schedules.orders_nightly_at-night', { connections: { shop: 'west' } })).status).toBe(200)
  await due(1)
  expect((await comes('nightly', 2))[0]).toMatchObject({ state: 'done', keys: { shop: 'west' } })
  expect([world.shops.north.did, world.shops.west.did]).toEqual([['read N-1'], ['read N-1']])
  const wrong = await set('schedules.orders_nightly_at-night', { connections: { shop: 'gone' } })
  expect([wrong.status, wrong.body.error.fields[0].message]).toEqual([400, expect.stringContaining('is none of the choices: "north", "south", "west"')])
  expect((await sure(otto, 'GET', 'schedules')).schedules.find(({ id }: { id: string }) => id === 'orders.nightly.at-night').connections).toEqual({ shop: 'west' })
})

test('an event of another system: its address says it, always the same or by a word in the message', async () => {
  const value = { sign: { form: 'hmac', header: 'x-signature' }, input: { order: { from: 'body.id' } } }
  const send = async (message: object) => {
    const body = JSON.stringify(message)
    const response = await fetch(`${program.url}/api/v1/events/finance.orders.by-event.warehouse`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-signature': createHmac('sha256', HOOK).update(body).digest('hex') }, body })
    return { status: response.status, body: (await response.json()) as any }
  }
  expect((await set('eventAddresses.orders_by-event_warehouse', { ...value, connections: { shop: { from: 'body.branch', keys: { berlin: 'south', oslo: 'west' } } } })).status).toBe(200)
  await sure(ada, 'POST', 'event-addresses/orders.by-event.warehouse/secret', { value: HOOK, endsOld: true })
  for (const [n, [branch, key]] of ([['berlin', 'south'], ['oslo', 'west']] as Array<[string, Account]>).entries()) {
    expect((await send({ id: `E-${n}`, branch })).status).toBe(202)
    expect((await comes('by-event', n + 1))[0]).toMatchObject({ state: 'done', keys: { shop: key } })
    expect(world.who('read', `E-${n}`)).toEqual([key])
  }
  // another word starts nothing: nobody guesses whose money it is
  for (const odd of [{ branch: 'rome' }, { branch: 7 }, { branch: 'south' }, { branch: { name: 'berlin' } }]) expect([odd, (await send({ id: 'E-9', ...odd })).status]).toEqual([odd, 422])
  expect(world.who('read', 'E-9')).toEqual([])
  expect(JSON.stringify((await send({ id: 'E-9', branch: 'rome' })).body)).not.toMatch(/south|west|north/)
  // one that says nothing at all is a start without a choice, and gets the usual one
  expect((await send({ id: 'E-5' })).status).toBe(202)
  expect((await comes('by-event', 3))[0]).toMatchObject({ keys: { shop: 'north' } })
  const { status, body } = await set('eventAddresses.orders_by-event_warehouse', { ...value, connections: { shop: { from: 'body.branch', keys: { berlin: 'gone' } } } })
  expect([status, body.error.fields[0].message]).toEqual([400, expect.stringContaining('is none of the choices')])
  expect((await set('eventAddresses.orders_by-event_warehouse', { ...value, connections: { shop: { key: 'south' } } })).status).toBe(200)
  await send({ id: 'E-10' })
  expect((await comes('by-event', 4))[0]).toMatchObject({ keys: { shop: 'south' } })
})

test('a step of another workflow: the same as the run above, unless the step says another one, and only one that whoever began it may choose', async () => {
  const { runId } = await sure(paula, 'POST', 'workflows/both/runs', { input: { order: 'I-1' }, connections: { shop: 'south' } })
  expect((await comes('both'))[0]).toMatchObject({ id: runId, state: 'done', keys: { shop: 'south' } })
  expect([world.who('read', 'I-1-same'), world.who('read', 'I-1-other')]).toEqual([['south'], ['west']])
  // a package cannot give somebody a choice that the area keeps for others
  await sure(otto, 'POST', 'workflows/both/runs', { input: { order: 'I-2' }, connections: { shop: 'south' } })
  expect((await comes('both', 2))[0]).toMatchObject({ state: 'failed' })
  expect([world.who('read', 'I-2-same'), world.who('read', 'I-2-other')]).toEqual([['south'], []])
})

test('something that happens in a ready connection: the setting says it for this start', async () => {
  await apps.do('todoist', 'add_task', { person: 'nora', title: 'T-1' })
  await apps.do('todoist', 'finish_task', { person: 'nora', task: 'T-1' })
  await program.runtime.appAsker.hurryConnection('finance', 'to-dos')
  expect((await comes('by-task'))[0]).toMatchObject({ state: 'done', keys: { shop: 'south' } })
  expect(world.who('read', 'T-1')).toEqual(['south'])
})

test('a run that is tried again as a whole has the account of the first one, also when the usual one is another meanwhile', async () => {
  world.shops.south.isBroken = true
  const { runId } = await sure(otto, 'POST', 'workflows/look/runs', { input: { order: 'R-1' }, connections: { shop: 'south' }, tryAgain: { times: 1, pause: '10s', errors: ['any'] } })
  const wait = async () => (await t.owner`select state from runs where id = ${runId}` as [{ state: string }])[0].state
  await until('it has failed', async () => (await wait()) === 'failed')
  world.shops.south.isBroken = false
  await until('a run of the case is done', async () => ((await t.owner`select 1 from runs r join cases c on c.id = r.case_id and c.area_id = r.area_id where c.key = 'R-1' and r.state = 'done'`) as unknown[]).length > 0)
  const all = (await t.owner`select r.connections from runs r join cases c on c.id = r.case_id and c.area_id = r.area_id where c.key = 'R-1'`) as Array<{ connections: object }>
  expect(new Set(all.map(({ connections }) => JSON.stringify(connections)))).toEqual(new Set([JSON.stringify({ shop: { key: 'south', connection: 'shop-south' } })]))
  expect(world.who('read', 'R-1')).toEqual(['south'])
  expect(all).toHaveLength(2)
}, 40_000)

test('a program that asks over A2A says it in a header, and one that names what it may not have is told in the words of the protocol', async () => {
  const partner = await callerKey(program)
  await serve(program, ['look'], [partner])
  const send = async (order: string, header?: string) => (await ask(partner, 'POST', '/a2a/finance/look', {
    jsonrpc: '2.0', id: 1, method: 'SendMessage', params: { message: { messageId: `m-${order}-${header}`, role: 'ROLE_USER', parts: [{ data: { order } }] }, configuration: { returnImmediately: true } },
  }, { 'a2a-version': '1.0', ...(header !== undefined && { 'nexgile-connections': header }) })).body
  expect((await send('P-1', 'shop=south')).result.task.id).toBeString()
  expect((await send('P-2')).result.task.id).toBeString()
  await until('both have read', () => world.who('read', 'P-1').length > 0 && world.who('read', 'P-2').length > 0)
  expect([world.who('read', 'P-1'), world.who('read', 'P-2')]).toEqual([['south'], ['north']])
  for (const odd of ['shop=west', 'shop=gone', 'shop', 'shop=https://x.example']) {
    const { error } = await send('P-3', odd)
    expect([odd, error.code, JSON.stringify(error.data)]).toEqual([odd, -32602, expect.stringContaining('choice_wrong')])
    expect(JSON.stringify(error)).not.toContain('west')
  }
  expect(world.who('read', 'P-3')).toEqual([])
})

/** One call of a tool, as the kit of another platform sends it. */
const callTool = async (who: TestCaller, path: string, name: string, input: object, headers: Record<string, string> = {}): Promise<{ status: number; result?: any; error?: any }> => {
  const response = await fetch(`${program.url}${path}`, {
    method: 'POST', headers: { ...who.headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } }),
  })
  const text = await response.text()
  return { status: response.status, ...JSON.parse(text.startsWith('{') ? text : text.split('\n').find((line) => line.startsWith('data: '))!.slice(6)) }
}

test('an agent of another kit at the open door: its program says it for the case, and the case keeps it', async () => {
  const clerk = await addKey(program, 'finance', 'agent', { agent: { package: 'orders', agent: 'clerk', workflow: 'by-clerk' } })
  const door = (order: string, headers: Record<string, string>) => callTool(clerk, '/api/v1/door/mcp', 'get-order', { order }, headers)
  expect((await door('D-1', { 'nexgile-case': 'case-1', 'nexgile-connections': 'shop=south' })).result.structuredContent).toMatchObject({ state: 'done', output: { amount: '1.00' } })
  // the next call of the case need not say it again, and another case has its own
  await door('D-2', { 'nexgile-case': 'case-1' })
  await door('D-3', { 'nexgile-case': 'case-2' })
  expect([world.who('read', 'D-1'), world.who('read', 'D-2'), world.who('read', 'D-3')]).toEqual([['south'], ['south'], ['north']])
  const none = async (what: string, headers: Record<string, string>, says: RegExp) => {
    const answer = await door('D-9', { 'nexgile-case': what, ...headers })
    expect([what, JSON.stringify(answer)]).toEqual([what, expect.stringMatching(says)])
    expect(JSON.stringify(answer)).not.toMatch(/west|key-of/)
  }
  await none('case-1', { 'nexgile-connections': 'shop=north' }, /open with another choice/)
  await none('case-3', { 'nexgile-connections': 'shop=west' }, /which connection it works with/)
  await none('case-4', { 'nexgile-connections': 'shop=http://127.0.0.1:9' }, /names connections and the choice for each|which connection it works with/)
  expect(world.who('read', 'D-9')).toEqual([])
  expect(((await t.owner`select count(*)::int as n from runs where door_agent is not null`) as unknown as [{ n: number }])[0].n).toBe(2)
})

test('the workflow as a tool over MCP: whoever put the address there says it in a header, and the agent that calls the tool cannot', async () => {
  const path = '/api/v1/areas/finance/workflows/orders/look/mcp'
  const listed = await fetch(`${program.url}${path}`, { method: 'POST', headers: { ...otto.headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })
  const text = await listed.text()
  expect([listed.status, text]).toEqual([200, expect.not.stringMatching(/south|connections/)])
  expect((await callTool(otto, path, 'look', { order: 'M-1' }, { 'nexgile-connections': 'shop=south' })).result.structuredContent).toMatchObject({ state: 'done', output: { amount: '1.00' } })
  await callTool(otto, path, 'look', { order: 'M-2' })
  expect([world.who('read', 'M-1'), world.who('read', 'M-2')]).toEqual([['south'], ['north']])
  // Otto may not have the one of the purchasing head, and a field of the tool with this name is none
  const refused = await callTool(otto, path, 'look', { order: 'M-3' }, { 'nexgile-connections': 'shop=west' })
  expect(JSON.stringify(refused)).toMatch(/This choice is not there for you/)
  expect(JSON.stringify(refused)).not.toContain('west')
  expect(JSON.stringify(await callTool(otto, path, 'look', { order: 'M-3', connections: { shop: 'south' } }))).not.toContain('"amount"')
  expect(world.who('read', 'M-3')).toEqual([])
  await callTool(paula, path, 'look', { order: 'M-4' }, { 'nexgile-connections': 'shop=west' })
  expect(world.who('read', 'M-4')).toEqual(['west'])
})

test('two packages that call their connection the same: each has its own choices', async () => {
  const releaseId = await activate(program, { ...reads('look'), ...ORDER_FILES }, 'finance', 'partner')
  const release = (await program.runtime.store.inArea('finance', (tx) => getRelease(tx, releaseId)))!
  await openConnections(program.runtime.store, 'finance', (await program.runtime.releases.load('finance', release.digest))!)
  const start = (pkg: string, order: string, key?: string) => ask(otto, 'POST', 'workflows/look/runs', { package: pkg, input: { order }, ...(key && { connections: { shop: key } }) })
  for (const [pkg, order, key] of [['partner', 'W-1', 'yours'], ['partner', 'W-2', undefined], ['orders', 'W-3', undefined], ['orders', 'W-4', 'south']] as const) expect((await start(pkg, order, key)).status).toBe(201)
  await until('all four are done', async () => ((await t.owner`select count(*)::int as n from runs r join cases c on c.id = r.case_id and c.area_id = r.area_id where c.key like 'W-%' and r.state = 'done'`) as unknown as [{ n: number }])[0].n === 4)
  expect(['W-1', 'W-2', 'W-3', 'W-4'].map((order) => world.who('read', order))).toEqual([['south'], ['west'], ['north'], ['south']])
  // the word of the one is no word of the other
  for (const [pkg, key] of [['partner', 'south'], ['orders', 'yours']] as const) {
    const { status, body } = await start(pkg, 'W-9', key)
    expect([pkg, status, body.error.code, body.error.fields]).toEqual([pkg, 400, 'bad_request', [expect.objectContaining({ field: 'connections.shop', code: 'choice' })]])
  }
  expect(world.who('read', 'W-9')).toEqual([])
})
