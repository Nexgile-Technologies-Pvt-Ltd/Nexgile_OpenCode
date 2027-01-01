/**
 * A key for one example (TLK-3): it does this one thing with this one workflow, over REST, A2A and MCP, and nothing else. The limits, the approvals, the checks
 * and the record are those of every other start. With an agent: ready-talks.integration.ts.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { deactivatePerson, listAreaEvents, type ProgramGrant, type ProgramMay, setOfferCallers } from '@nexgile/agent-runtime/store'
import { type AskedShop, askedShop, CLAIMS, DONE, flow, ORDER, PAYS, RETURNS } from './asked-shop.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { activate } from './orders.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const SURE = '  - { id: sure, title: Is it sure?, kind: ask, to: role:finance-lead, question: "Take back ${input.order}?", form: [{ id: note, label: Why?, kind: text, required: true, max_length: 1000 }], deadline: 48h }\n'
const ASKS = flow('asks', { input: ORDER, steps: `${SURE}${DONE}`, more: 'output: { why: "${steps.sure.output.note}" }\n' })
/** Only people start it. */
const BY_HAND = flow('by-hand', { input: ORDER, steps: DONE, triggers: 'triggers:\n  - { id: by-hand, kind: manual, open_to: [role:shop-floor] }\n' })
const READS = flow('reads', { input: ORDER, steps: `  - { id: order, title: Read the order, kind: read, read: get-order, with: { order: "\${input.order}" } }\n${DONE}`, more: 'output: { amount: "${steps.order.output.amount}" }\n' })

const AREA = '/api/v1/areas/finance'
let w: AskedShop
/** Makes keys, answers questions and may start what the shop floor starts. */
let uma: TestCaller
beforeAll(async () => {
  w = await askedShop({ ...RETURNS, ...PAYS, ...CLAIMS, ...ASKS, ...BY_HAND, ...READS }, { features: ['programs', 'chat'] })
  uma = await addPerson(w.program, 'Uma', { finance: ['administrator', 'finance-lead', 'shop-floor'] })
})
afterAll(() => w?.drop())

const grant = (name: string, ...may: ProgramMay[]): ProgramGrant => ({ package: 'orders', kind: 'workflow', name, may })
const inADay = (): string => new Date(Date.now() + 86_400_000).toISOString()
const make = (program: unknown, by = w.ada, more: object = {}) => call(w.program, by, 'POST', `${AREA}/access-keys`, { name: 'The till', role: 'program', program, endsAt: inADay(), ...more })
async function keyFor(program: ProgramGrant, by = w.ada): Promise<TestCaller> {
  const { status, body } = await make(program, by)
  if (status !== 201) throw new Error(JSON.stringify(body))
  return { id: body.id, headers: { authorization: `Bearer ${body.key}` } }
}
const ask = (who: TestCaller, method: string, path: string, body?: unknown, headers?: Record<string, string>) => call(w.program, who, method, `${AREA}/${path}`, body, headers)
const start = (who: TestCaller, workflow: string, input: unknown, more: object = {}) => ask(who, 'POST', `workflows/${workflow}/runs`, { input, ...more })
const order = (): string => `A-${crypto.randomUUID().slice(0, 8)}`
const over = async (run: string, who: TestCaller = w.olga): Promise<any> => {
  let last: any
  await until('the run is over', async () => ['done', 'failed', 'canceled'].includes((last = (await ask(who, 'GET', `runs/${run}`)).body).state))
  return last
}
/** What came out of it, as this caller reads it. */
const outputOf = async (run: string, who: TestCaller): Promise<any> => (await ask(who, 'GET', `runs/${run}/events`)).body.events.at(-1).event.output
const recorded = async (type: string): Promise<any> => JSON.parse(JSON.stringify((await w.program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { types: [type], limit: 1 })))[0]))

describe('such a key', () => {
  test('is made by an administrator, says in the list and in the record what it is for, and is shown once', async () => {
    const { status, body } = await make({ ...grant('returns'), may: ['tool', 'start'] })
    expect([status, body.key.slice(0, 4)]).toEqual([201, 'nxp_'])
    const { keys: accessKeys } = (await ask(w.ada, 'GET', 'access-keys')).body
    const listed = accessKeys.find(({ id }: any) => id === body.id)
    expect(listed).toMatchObject({ role: 'program', program: grant('returns', 'start', 'tool'), worker: null, agent: null, memory: null, guard: null })
    expect(JSON.stringify(accessKeys)).not.toContain(body.key)
    expect(await recorded('key.created')).toMatchObject({ actor: { kind: 'person', id: w.ada.id }, details: { id: body.id, role: 'program', program: grant('returns', 'start', 'tool') } })
    for (const who of [w.olga, w.lena, w.partner, { id: body.id, headers: { authorization: `Bearer ${body.key}` } }]) expect((await make(grant('returns', 'start'), who)).status).toBe(403)
  })

  test.each<[string, unknown, string, object?]>([
    ['nothing it is for', undefined, 'program'],
    ['no right', { ...grant('returns'), may: [] }, 'program.may'],
    ['a right that nobody knows', { ...grant('returns'), may: ['approve'] }, 'program.may.0'],
    ['the right of an agent', grant('returns', 'talk'), 'program.may'],
    ['files alone', grant('claims', 'files'), 'program.may'],
    ['a package that is not here', { ...grant('returns', 'start'), package: 'nobody' }, 'program.package'],
    ['a workflow that is not in it', grant('refund', 'start'), 'program.name'],
    ['a name of the language in place of a workflow', grant('constructor', 'start'), 'program.name'],
    ['a workflow that only people start', grant('by-hand', 'start'), 'program.may'],
    ['a workflow that only people start, as a tool', grant('by-hand', 'tool'), 'program.may'],
    ['an agent that is not in it', { package: 'orders', kind: 'agent', name: 'clerk', may: ['talk'] }, 'program.name'],
    ['another role with it', grant('returns', 'start'), 'program', { role: 'operator' }],
    ['more than it says', { ...grant('returns', 'start'), area: 'sales' }, 'program'],
  ])('is not made with %s', async (...row) => {
    const [, program, field, more] = row
    const { status, body } = await make(program, w.ada, more)
    expect([status, body.error.code]).toEqual([400, 'bad_request'])
    expect(body.error.fields.map((one: any) => one.field)).toContain(field)
  })

  test('speaks in the name of whoever makes it, so whoever may not start it makes none that does', async () => {
    const { status, body } = await make(grant('by-hand', 'answer'))
    expect([status, body.error.message]).toEqual([400, 'The key speaks in your name, and you may not start this workflow. Somebody who may start it makes the key.'])
    expect((await make(grant('by-hand', 'answer'), uma)).status).toBe(201)
  })

  test('that is lost, over or for another area opens nothing', async () => {
    const key = await keyFor(grant('returns', 'start'))
    for (const path of ['workflows/returns/runs', 'files?name=a.txt']) expect((await call(w.program, key, 'POST', `/api/v1/areas/sales/${path}`, { input: {} })).status).toBe(404)
    await w.api(w.ada, 'DELETE', `access-keys/${key.id}`)
    expect((await start(key, 'returns', { order: order() })).status).toBe(401)
    expect((await call(w.program, key, 'POST', `${AREA}/workflows/orders/returns/mcp`, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(401)
  })
})

describe('with the right to start', () => {
  let key: TestCaller
  beforeAll(async () => { key = await keyFor(grant('returns', 'start')) })

  test('it begins its workflow and reads how that ended, with the result', async () => {
    const sent = { order: order(), note: 'Broken' }
    const { status, body } = await start(key, 'returns', sent)
    expect([status, body.isNew]).toEqual([201, true])
    const run = await over(body.runId, key)
    expect(run).toMatchObject({ workflow: 'returns', package: 'orders', state: 'done', startedBy: { kind: 'api', id: key.id, name: 'The till' } })
    expect(await outputOf(body.runId, key)).toEqual({ note: 'Broken', order: sent.order })
    // the record says which key it was
    const [started] = (await ask(w.olga, 'GET', `runs/${body.runId}/events`)).body.events
    expect(started.event.startedBy).toEqual({ kind: 'api', id: key.id })
    // the same case again is the same run
    expect((await start(key, 'returns', sent)).body).toMatchObject({ runId: body.runId, isNew: false })
  })

  test('it does nothing with any other workflow, and hears what it is for', async () => {
    const count = async (): Promise<number> => (await w.t.owner`select count(*)::int as n from runs`)[0].n
    const before = await count()
    const tries = await Promise.all([
      start(key, 'pays', { order: order() }), start(key, 'nowhere', { order: order() }), start(key, 'returns', { order: order() }, { package: 'others' }), start(key, 'returns', { order: order() }, { trial: true }),
      start(key, 'returns', { order: order() }, { tryAgain: { times: 3, pause: '30m' } }),
      ask(key, 'POST', 'files?name=letter.txt', new Blob(['x'], { type: 'application/octet-stream' })), ask(key, 'POST', 'workflows/orders/returns/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      ask(key, 'GET', 'runs'), ask(key, 'GET', 'inbox'), ask(key, 'GET', 'ready-code?kind=workflow&package=orders&name=returns'), ask(key, 'GET', 'access-keys'),
    ])
    expect(tries.map(({ status }) => status)).toEqual(tries.map(() => 403))
    expect(tries[0]!.body.error.message).toBe('This access key is for the workflow "returns" of the package "orders" and does nothing else. It may start it and read how it ended.')
    // whether the other one is there, it does not hear
    expect(tries[1]!.body.error.message).toBe(tries[0]!.body.error.message)
    expect(await count()).toBe(before)
  })

  test('it reads no run that it has not begun itself, also not of the same workflow, and its case belongs to whoever was first', async () => {
    const other = await keyFor(grant('returns', 'start'))
    const input = { order: order() }
    const { runId } = (await start(other, 'returns', input)).body
    await over(runId)
    for (const path of ['', '/events', '/files']) expect((await ask(key, 'GET', `runs/${runId}${path}`)).status).toBe(404)
    const taken = await start(key, 'returns', input)
    expect([taken.status, taken.body.error.reason]).toEqual([409, 'case_taken'])
    expect(JSON.stringify(taken.body)).not.toContain(runId)
    for (const path of ['/agents', '/picture', '/check', '/times']) expect((await ask(other, 'GET', `runs/${runId}${path}`)).status).toBe(403)
  })

  test('it sees each step as it comes, and none of what the run has read, asked or decided in between', async () => {
    const reads = await keyFor(grant('reads', 'start'))
    const { runId } = (await start(reads, 'reads', { order: '120' })).body
    await over(runId)
    const { events } = (await ask(reads, 'GET', `runs/${runId}/events`)).body
    const known = (await ask(w.olga, 'GET', `runs/${runId}/events`)).body.events
    expect(events.map(({ event }: any) => event.type)).toEqual(known.map(({ event }: any) => event.type))
    const valuesOf = (all: any[]) => all.filter(({ values }) => values !== undefined && values !== 'shown').map(({ event }) => event.type)
    expect(valuesOf(known)).toEqual([])
    expect(valuesOf(events).length).toBeGreaterThan(0)
    expect(valuesOf(events)).not.toContain('run.started')
    expect(valuesOf(events)).not.toContain('run.finished')
    expect(events.at(-1).event).toMatchObject({ type: 'run.finished', output: { amount: expect.anything() } })
  })

  test('it hears that a person has to say yes, and neither who that is nor may it say so itself', async () => {
    const pays = await keyFor(grant('pays', 'start', 'ask', 'answer'), uma)
    const { runId } = (await start(pays, 'pays', { order: '900' })).body
    let seen: any
    await until('it waits for a yes', async () => (seen = (await ask(pays, 'GET', `runs/${runId}`)).body).waitsFor.length > 0)
    expect(seen.waitsFor[0]).toMatchObject({ role: null, people: [] })
    expect(JSON.stringify(seen)).not.toContain('Lena')
    const [entry] = (await ask(w.lena, 'GET', 'inbox')).body.entries.filter((one: any) => one.run === runId)
    // also with the rights of somebody who could, in the browser
    expect((await ask(pays, 'POST', `approvals/${entry.id}/decide`, { answer: 'yes' })).status).toBe(403)
    const events = (await ask(pays, 'GET', `runs/${runId}/events`)).body
    expect(JSON.stringify(events)).not.toContain('Lena')
    await w.api(w.lena, 'POST', `approvals/${entry.id}/decide`, { answer: 'yes' })
    await over(runId, pays)
    expect(await outputOf(runId, pays)).toEqual({ refund: expect.any(String) })
    const after = (await ask(pays, 'GET', `runs/${runId}/events`)).body
    expect(JSON.stringify(after)).not.toContain(w.lena.id)
    expect(JSON.stringify(after)).not.toContain('Lena')
  })
})

describe('with the right to hand in files', () => {
  const photo = new Blob([new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))], { type: 'application/octet-stream' })

  test('it hands one in, begins with it, and reads the file that comes out', async () => {
    const key = await keyFor(grant('claims', 'start', 'files'))
    const { status, body: file } = await ask(key, 'POST', 'files?name=photo.png', photo)
    expect(status).toBe(201)
    const { runId } = (await start(key, 'claims', { photo: file.id, words: 'The wheel is broken' })).body
    await over(runId, key)
    const { files } = (await ask(key, 'GET', `runs/${runId}/files`)).body
    const letter = files.find(({ name }: any) => name.startsWith('letter'))
    expect((await ask(key, 'GET', `files/${letter.id}/content`)).body).toContain('The wheel is broken')
    // what somebody else has handed in, or what came out of a run of theirs, is not there for it
    const other = await keyFor(grant('claims', 'start', 'files'))
    for (const id of [file.id, letter.id]) for (const path of [`files/${id}`, `files/${id}/content`]) expect((await ask(other, 'GET', path)).status).toBe(404)
    expect((await start(other, 'claims', { photo: file.id, words: 'Not mine' })).status).toBe(400)
  })

  test('it can begin with the file in one request', async () => {
    const key = await keyFor(grant('claims', 'start', 'files'))
    const form = new FormData()
    form.append('input', JSON.stringify({ words: 'In one' }))
    form.append('photo', new Blob([photo], { type: 'image/png' }), 'photo.png')
    const response = await fetch(`${w.program.url}${AREA}/workflows/claims/runs/with-files`, { method: 'POST', headers: key.headers, body: form })
    expect(response.status).toBe(201)
    expect((await over(((await response.json()) as any).runId, key)).state).toBe('done')
  })
})

// ── over A2A ──────────────────────────────────────────────────────────────

const message = (data: unknown, more: object = {}) => ({ messageId: crypto.randomUUID(), role: 'ROLE_USER', parts: [{ data }], ...more })
async function rpc(who: TestCaller, address: string, method: string, params: unknown): Promise<{ status: number; result?: any; error?: any }> {
  const { status, body } = await call(w.program, who, 'POST', `/a2a/finance/${address}`, { jsonrpc: '2.0', id: 1, method, params }, { 'a2a-version': '1.0' })
  return { status, result: body.result, error: body.error }
}
const send = (who: TestCaller, address: string, given: object, configuration?: object) => rpc(who, address, 'SendMessage', { message: given, ...(configuration && { configuration }) })

describe('over A2A', () => {
  test('it asks for its workflow, and those who could ask before still can', async () => {
    const key = await keyFor(grant('returns', 'ask'))
    expect(await recorded('asked.changed')).toMatchObject({ details: { address: 'returns', on: true, callers: expect.arrayContaining([key.id, w.partner.id]), reason: 'The key "The till" was made for it.' } })
    const { result } = await send(key, 'returns', message({ order: order(), note: 'Broken' }))
    expect(result.task).toMatchObject({ status: { state: 'TASK_STATE_COMPLETED' } })
    expect((await send(w.partner, 'returns', message({ order: order() }))).result.task.status.state).toBe('TASK_STATE_COMPLETED')
    expect((await start(key, 'returns', { order: order() })).status).toBe(403)
    // each sees its own tasks
    expect((await rpc(w.partner, 'returns', 'GetTask', { id: result.task.id })).error).toMatchObject({ code: -32001 })
  })

  test('it asks for no other one, also when an administrator has named it there', async () => {
    const key = await keyFor(grant('returns', 'ask'))
    expect((await send(key, 'pays', message({ order: order() }))).status).toBe(403)
    const { version } = (await ask(w.ada, 'GET', 'asked')).body.offers.find(({ name }: any) => name === 'pays')
    expect((await ask(w.ada, 'POST', 'asked/offers', { kind: 'workflow', package: 'orders', name: 'pays', on: true, callers: [w.partner.id, w.rival.id, key.id], seen: version, reason: 'A mistake' })).status).toBe(400)
    // and if it stood there all the same
    await w.program.runtime.store.inArea('finance', (tx) => setOfferCallers(tx, 'pays', [w.partner.id, w.rival.id, key.id]))
    const { status, error } = await send(key, 'pays', message({ order: order() }))
    expect([status, error.message]).toEqual([403, expect.stringContaining('This key was made for something else')])
  })

  test('it is not made before an administrator has opened the workflow for others', async () => {
    const { offers } = (await ask(w.ada, 'GET', 'asked')).body
    const reads = offers.find(({ name }: any) => name === 'reads')
    const change = (on: boolean, seen: number) => w.api(w.ada, 'POST', 'asked/offers', { kind: 'workflow', package: 'orders', name: 'reads', on, callers: [w.partner.id], seen, reason: 'We look at it' })
    const { version } = await change(false, reads.version)
    const keys = async (): Promise<number> => (await w.t.owner`select count(*)::int as n from access_keys`)[0].n
    const before = await keys()
    const { status, body } = await make(grant('reads', 'ask'))
    expect([status, body.error.reason]).toEqual([409, 'not_open_for_others'])
    expect(await keys()).toBe(before)
    await change(true, version)
    expect((await make(grant('reads', 'ask'))).status).toBe(201)
  })

  test('with the right to answer it speaks for whoever made it: they are asked, and answer through it', async () => {
    const key = await keyFor(grant('asks', 'answer'), uma)
    const { result: { task } } = await send(key, 'asks', message({ order: order() }))
    expect(task.status).toMatchObject({ state: 'TASK_STATE_INPUT_REQUIRED' })
    expect((await start(key, 'asks', { order: order() })).status).toBe(403)
    const answered = await send(key, 'asks', message({ note: 'The wheel is broken' }, { taskId: task.id }))
    await until('it is over', async () => (await rpc(key, 'asks', 'GetTask', { id: task.id })).result.status.state === 'TASK_STATE_COMPLETED')
    expect(answered.error).toBeUndefined()
    const { events } = (await ask(w.olga, 'GET', `runs/${task.id}/events`)).body
    expect(JSON.stringify(events[0])).toContain(uma.id)
    // who looks after the area sees through which key they did it
    expect((await ask(w.olga, 'GET', `runs/${task.id}`)).body).toMatchObject({ startedBy: { kind: 'person', id: uma.id }, throughKey: { id: key.id, name: 'The till' } })
  })

  test('without that right it hears that somebody is asked, and its answer is not taken', async () => {
    const key = await keyFor(grant('asks', 'ask'), uma)
    const { result: { task } } = await send(key, 'asks', message({ order: order() }), { returnImmediately: true })
    await until('somebody is asked', async () => (await rpc(key, 'asks', 'GetTask', { id: task.id })).result.status.message !== undefined)
    expect((await rpc(key, 'asks', 'GetTask', { id: task.id })).result.status.state).toBe('TASK_STATE_WORKING')
    expect((await send(key, 'asks', message({ note: 'Yes' }, { taskId: task.id }))).error).toMatchObject({ code: -32004 })
  })

  test('it approves nothing, also when whoever made it could', async () => {
    const max = await addPerson(w.program, 'Max', { finance: ['administrator', 'finance-lead', 'finance-head', 'shop-floor'] })
    const key = await keyFor(grant('pays', 'answer'), max)
    const { result: { task } } = await send(key, 'pays', message({ order: '950' }), { returnImmediately: true })
    let status: any
    await until('it waits for a yes', async () => (status = (await rpc(key, 'pays', 'GetTask', { id: task.id })).result.status).message !== undefined)
    expect(status).toMatchObject({ state: 'TASK_STATE_WORKING' })
    const id = (await w.t.owner`select id from approvals where run_id = ${task.id}`)[0].id
    for (const data of [{ approval: id, answer: 'yes' }, { answer: 'yes' }]) expect((await send(key, 'pays', message(data, { taskId: task.id }))).error).toMatchObject({ code: -32004 })
    expect((await w.t.owner`select state from approvals where id = ${id}`)[0].state).toBe('open')
  })

  test('it is nobody any more when whoever made it has left, or has lost their role', async () => {
    const eve = await addPerson(w.program, 'Eve', { finance: ['administrator', 'finance-lead', 'shop-floor'] })
    const key = await keyFor(grant('by-hand', 'answer'), eve)
    expect((await send(key, 'by-hand', message({ order: order() }))).result.task.status.state).toBe('TASK_STATE_COMPLETED')
    await w.t.owner`delete from roles_by_hand where person_id = ${eve.id} and role = 'shop-floor'`.catch(() => undefined)
    await w.program.runtime.store.asAdministrator((tx) => deactivatePerson(tx, eve.id, new Date()))
    const { status, error } = await send(key, 'by-hand', message({ order: order() }))
    expect([status, error.message]).toEqual([403, expect.stringContaining('does not work here any more')])
  })
})

// ── over MCP ──────────────────────────────────────────────────────────────

async function clientOf(who: TestCaller, workflow: string, mode: { pin: '2026-07-28' } | 'legacy' = { pin: '2026-07-28' }): Promise<Client> {
  const client = new Client({ name: 'a-kit', version: '1.0.0' }, { versionNegotiation: { mode } })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${w.program.url}${AREA}/workflows/orders/${workflow}/mcp`), { requestInit: { headers: who.headers } }))
  return client
}
const useTool = async (client: Client, name: string, input: Record<string, unknown>): Promise<any> => {
  const { structuredContent, isError, content } = (await client.callTool({ name, arguments: input })) as any
  expect(JSON.parse(content[0].text)).toEqual(structuredContent)
  return { ...structuredContent, isError: isError === true }
}

describe('over MCP', () => {
  test.each([['the newest version', { pin: '2026-07-28' } as const], ['the older one', 'legacy' as const]])('its workflow is a tool with its own fields, for the official client of %s', async (_, mode) => {
    const client = await clientOf(await keyFor(grant('returns', 'tool')), 'returns', mode)
    const { tools } = await client.listTools()
    expect(tools.map(({ name }) => name)).toEqual(['returns', 'state_of_run'])
    expect(tools[0]!.inputSchema).toMatchObject({ type: 'object', required: ['order'], properties: { order: { type: 'string', maxLength: 2000 }, pieces: { type: 'integer' } } })
    expect(tools.map(({ annotations }) => annotations?.readOnlyHint)).toEqual([false, true])
    const input = { order: order(), note: 'Broken' }
    const first = await useTool(client, 'returns', input)
    expect(first).toEqual({ state: 'done', run: expect.any(String), result: 'taken', output: { note: 'Broken', order: input.order }, isError: false })
    expect((await useTool(client, 'returns', input)).run).toBe(first.run)
    expect(await useTool(client, 'state_of_run', { run: first.run })).toEqual(first)
    await client.close()
  })

  test('what does not fit is refused field by field, and nothing begins', async () => {
    const client = await clientOf(await keyFor(grant('returns', 'tool')), 'returns')
    const runs = async (): Promise<number> => (await w.t.owner`select count(*)::int as n from runs`)[0].n
    const before = await runs()
    expect(await useTool(client, 'returns', { pieces: 0 })).toMatchObject({ state: 'refused', isError: true, fields: expect.arrayContaining([{ field: expect.stringContaining('order'), message: expect.any(String) }, { field: expect.stringContaining('pieces'), message: expect.any(String) }]) })
    expect(await useTool(client, 'returns', { order: 'x', other: 1 })).toMatchObject({ state: expect.any(String) })
    expect(await useTool(client, 'state_of_run', {})).toMatchObject({ state: 'refused', code: 'not_found', isError: true })
    expect((await runs()) - before).toBeLessThanOrEqual(1)
    await client.close()
  })

  test('a workflow that needs a yes says so at once, and gives its result when a person has said it', async () => {
    const key = await keyFor(grant('pays', 'tool'))
    const client = await clientOf(key, 'pays')
    const began = Date.now()
    const waits = await useTool(client, 'pays', { order: '940' })
    const { run } = waits
    expect(Date.now() - began).toBeLessThan(15_000)
    expect(waits).toMatchObject({ state: 'working', waitsFor: 'for a person here who approves the next step', isError: false })
    const [entry] = (await ask(w.lena, 'GET', 'inbox')).body.entries.filter((one: any) => one.run === run)
    expect((await ask(key, 'POST', `approvals/${entry.id}/decide`, { answer: 'yes' })).status).toBe(403)
    await w.api(w.lena, 'POST', `approvals/${entry.id}/decide`, { answer: 'yes' })
    await over(run)
    expect(await useTool(client, 'state_of_run', { run })).toMatchObject({ state: 'done', output: { refund: expect.any(String) } })
    // another key of the same workflow does not see it
    const other = await clientOf(await keyFor(grant('pays', 'tool')), 'pays')
    expect(await useTool(other, 'state_of_run', { run })).toMatchObject({ state: 'refused', code: 'not_found' })
    await Promise.all([client.close(), other.close()])
  })

  test('a person and a program with a role use it by their own rights', async () => {
    const lena = await clientOf(w.lena, 'returns')
    const { run } = await useTool(lena, 'returns', { order: order() })
    expect(JSON.stringify((await ask(w.olga, 'GET', `runs/${run}/events`)).body.events[0])).toContain(w.lena.id)
    await lena.close()
  })

  test.each<[string, (key: TestCaller) => Promise<{ status: number; body: any }>, number]>([
    ['a workflow that is not there', (key) => ask(key, 'POST', 'workflows/orders/nowhere/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }), 403],
    ['the address of an agent', (key) => ask(key, 'POST', 'agents/orders/returns/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }), 403],
    ['no body', (key) => ask(key, 'POST', 'workflows/orders/returns/mcp', {}), 400],
  ])('%s is an error of the protocol', async (_, sent, status) => {
    const answer = await sent(await keyFor(grant('returns', 'tool')))
    expect(answer.status).toBe(status)
    expect(answer.body).toMatchObject({ jsonrpc: '2.0', error: { message: expect.any(String) } })
  })

  test('there is no session and nothing to listen to', async () => {
    const key = await keyFor(grant('returns', 'tool'))
    for (const method of ['GET', 'DELETE']) expect((await fetch(`${w.program.url}${AREA}/workflows/orders/returns/mcp`, { method, headers: key.headers })).status).toBe(405)
  })
})

// ── what an example has to know ───────────────────────────────────────────

describe('what an example has to know', () => {
  const facts = (who: TestCaller, name: string, more = '') => ask(who, 'GET', `ready-code?kind=workflow&package=orders&name=${name}${more}`)

  test('is what the active release has: the fields, the starts, the first question, and where it is', async () => {
    const { status, body } = await facts(w.ada, 'asks')
    expect(status).toBe(200)
    const base = w.at('asks').replace('/a2a/finance/asks', '')
    expect(body).toMatchObject({
      kind: 'workflow', package: 'orders', name: 'asks', address: base, input: { properties: { order: { type: 'string' } }, required: ['order'] }, output: { properties: { why: expect.anything() } }, isNameTwice: false,
      starts: { api: ['from-shop'], manual: ['by-hand'] }, needsPerson: false, question: { title: 'Is it sure?', form: { properties: { note: { type: 'string' } } } },
      a2a: { isPartOn: true, isOpen: true, isAreaOpen: true, address: w.at('asks'), card: w.cardAt('asks') }, tool: `${base}${AREA}/workflows/orders/asks/mcp`, webhookHosts: [], hasFiles: true, hasChat: false,
      may: { start: false, talk: false, makeKey: true }, administrators: [],
    })
    expect(body.a2a.callers).toContain(w.partner.id)
    expect((await facts(w.ada, 'by-hand')).body).toMatchObject({ starts: { api: [], manual: ['by-hand'] }, question: null })
  })

  test('says to everybody what they themselves may do, and whom to ask', async () => {
    const floor = await addPerson(w.program, 'Flo', { finance: ['shop-floor'] })
    const mine = (await facts(floor, 'returns')).body
    expect(mine).toMatchObject({ may: { start: true, talk: false, makeKey: false }, webhookHosts: null, a2a: { callers: [] } })
    expect(mine.administrators).toContain('Ada')
    expect(mine.administrators.length).toBeLessThanOrEqual(5)
    // whoever has a role that starts nothing here is not told that it exists
    const guest = await addPerson(w.program, 'Gus', { finance: ['warehouse'] })
    for (const [who, name] of [[guest, 'returns'], [w.ada, 'nowhere'], [w.ada, 'constructor']] as const) expect((await facts(who, name)).status).toBe(404)
  })

  test('says when two packages have the name, and then every start names its package', async () => {
    expect((await facts(w.ada, 'returns')).body.isNameTwice).toBe(false)
    await activate(w.program, flow('returns', { input: ORDER, steps: DONE }), 'finance', 'returns-of-others')
    expect((await facts(w.ada, 'returns')).body.isNameTwice).toBe(true)
    // the key knows which one it is for
    const key = await keyFor(grant('returns', 'start'))
    const { status, body } = await start(key, 'returns', { order: order() })
    expect(status).toBe(201)
    expect((await over(body.runId, key)).package).toBe('orders')
  })
})
