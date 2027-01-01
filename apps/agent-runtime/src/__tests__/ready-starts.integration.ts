/**
 * The keys of ready code begin a run by the same rules as every other start (TLK-3): the same thing goes in by each way that such a key has, beside a key with a
 * role, and has to come to the same end. Whoever leaves one of the rules out for one of the ways fails here.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { ProgramMay } from '@nexgile/agent-runtime/store'
import { type AskedShop, askedShop, DONE, flow, ORDER, PAYS, RETURNS, TRIGGERS } from './asked-shop.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const FLOWS: Record<string, string> = {
  ...RETURNS, ...PAYS,
  ...flow('one-by-one', { input: ORDER, steps: `  - { id: rest, title: A rest, kind: wait, for: 1h }\n${DONE}`, triggers: TRIGGERS.replace('kind: api', 'kind: api, limit: { at_once: 1 }').replace('kind: manual', 'kind: manual, limit: { at_once: 1 }') }),
  ...flow('four-starts', {
    input: ORDER, steps: DONE,
    triggers: 'triggers:\n  - { id: for-heads, kind: manual, open_to: [role:finance-lead] }\n  - { id: for-shops, kind: manual, open_to: [role:shop-floor] }\n  - { id: from-shop, kind: api }\n  - { id: from-till, kind: api }\n',
  }),
}
const AREA = '/api/v1/areas/finance'
/** `role`: a key of the role builder over REST. The others are keys for one example, by the right that they have. */
const WAYS = ['role', 'start', 'ask', 'answer', 'tool'] as const
type Way = (typeof WAYS)[number]
const WITH_KEYS = WAYS.filter((way) => way !== 'role')

let w: AskedShop
/** Makes the keys, and could do everything herself. */
let uma: TestCaller
const keys = new Map<string, TestCaller>()
beforeAll(async () => {
  w = await askedShop(FLOWS, { features: ['programs', 'budgets'], change: (text) => text.replace(/^( {2}finance:\n)/m, '$1    content: { places: { input: { iban: refuse, card: hide } } }\n') })
  uma = await addPerson(w.program, 'Uma', { finance: ['administrator', 'finance-lead', 'shop-floor'] })
  const role = await addKey(w.program, 'finance', 'builder')
  for (const workflow of ['returns', 'pays', 'one-by-one']) for (const way of WAYS) keys.set(`${way} ${workflow}`, way === 'role' ? role : await keyFor(workflow, way))
})
afterAll(() => w?.drop())

async function keyFor(name: string, may: ProgramMay): Promise<TestCaller> {
  const { id, key } = await w.api(uma, 'POST', 'access-keys', { name: `The ${may}`, role: 'program', program: { package: 'orders', kind: 'workflow', name, may: [may] }, endsAt: new Date(Date.now() + 86_400_000).toISOString() })
  return { id, headers: { authorization: `Bearer ${key}` } }
}

type Outcome = { runId: string } | { refused: string; fields: string[] }
const byName = (fields: string[]): string[] => [...new Set(fields)].sort()
/** A tool that is called, and what it says. */
async function useTool(who: TestCaller, workflow: string, input: Record<string, unknown>): Promise<any> {
  const { body } = await call(w.program, who, 'POST', `${AREA}/workflows/orders/${workflow}/mcp`, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: workflow, arguments: input } }, { accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' })
  return (typeof body === 'string' ? JSON.parse(/^data: (\{.*)$/m.exec(body)![1]!) : body).result.structuredContent
}
async function begin(way: Way, workflow: string, input: Record<string, unknown>): Promise<Outcome> {
  const who = keys.get(`${way} ${workflow}`)!
  if (way === 'role' || way === 'start') {
    const { status, body } = await call(w.program, who, 'POST', `${AREA}/workflows/${workflow}/runs`, { input })
    return status < 300 ? { runId: body.runId } : { refused: body.error.reason ?? body.error.code, fields: byName((body.error.fields ?? []).map(({ field }: any) => field)) }
  }
  if (way === 'tool') {
    const { state, code, run, fields = [] } = await useTool(who, workflow, input)
    return state === 'refused' ? { refused: code, fields: byName(fields.map(({ field }: any) => field)) } : { runId: run }
  }
  const { body } = await call(w.program, who, 'POST', `/a2a/finance/${workflow}`, { jsonrpc: '2.0', id: 1, method: 'SendMessage', params: { message: { messageId: crypto.randomUUID(), role: 'ROLE_USER', parts: [{ data: input }] }, configuration: { returnImmediately: true } } }, { 'a2a-version': '1.0' })
  if (body.result) return { runId: body.result.task.id }
  const [about, wrong] = ['ErrorInfo', 'BadRequest'].map((name) => body.error.data.find((one: any) => one['@type'].endsWith(name)))
  return { refused: about.metadata.reason, fields: byName((wrong?.fieldViolations ?? []).map(({ field }: any) => field.replace('message.parts[0].data.', ''))) }
}
const each = async <T>(work: (way: Way) => Promise<T>): Promise<Record<Way, T>> => {
  const all = {} as Record<Way, T>
  for (const way of WAYS) all[way] = await work(way)
  return all
}
async function begun(way: Way, workflow: string, input: Record<string, unknown>): Promise<string> {
  const result = await begin(way, workflow, input)
  if (!('runId' in result)) throw new Error(`${way}: ${JSON.stringify(result)}`)
  return result.runId
}
const count = async (): Promise<number> => (await w.t.owner`select count(*)::int as n from runs`)[0].n
const comesTo = (id: string, state: string) => until(`${id} is ${state}`, async () => (await w.api(w.olga, 'GET', `runs/${id}`)).state === state)

describe('what comes in', () => {
  test.each<[string, Record<string, unknown>, string]>([
    ['with fields that do not fit', { pieces: 'two', note: 7 }, 'input_wrong'],
    ['with a number that is too small', { order: 'A-1', pieces: 0 }, 'input_wrong'],
    ['with a field that nobody knows', { order: 'A-1', colour: 'blue' }, 'input_wrong'],
    ['without anything that makes a case', { order: ' ' }, 'no_case_key'],
    ['with a text that is too long', { order: 'x'.repeat(2001) }, 'input_wrong'],
    ['with what the area lets nobody bring in', { order: 'A-1', note: 'Pay to DE89 3704 0044 0532 0130 00' }, 'content_refused'],
  ])('%s is refused by each way, with the same fields', async (_, input, reason) => {
    const before = await count()
    const { role, ...others } = await each((way) => begin(way, 'returns', input))
    expect(role).toMatchObject({ refused: reason })
    for (const [way, outcome] of Object.entries(others)) expect({ way, ...outcome }).toEqual({ way, ...role })
    expect(await count()).toBe(before)
  })

  test('has signs in place of what the area hides, in the record and in every answer', async () => {
    const runs = await each((way) => begun(way, 'returns', { order: `card-${way}`, note: 'Card 4111 1111 1111 1111' }))
    for (const [way, id] of Object.entries(runs)) {
      await comesTo(id, 'done')
      expect(JSON.stringify(await w.api(w.olga, 'GET', `runs/${id}/events`))).not.toContain('4111 1111')
      if (way === 'start') expect(JSON.stringify(await w.api(keys.get('start returns')!, 'GET', `runs/${id}/events`))).not.toContain('4111 1111')
    }
  })
})

test('a tool takes the first start that is for its caller, where a workflow has several', async () => {
  const [tom, viola] = [await addPerson(w.program, 'Tom', { finance: ['shop-floor'] }), await addPerson(w.program, 'Viola', { finance: ['viewer'] })]
  const startOf = async (who: TestCaller, order: string): Promise<string> => {
    const { run } = await useTool(who, 'four-starts', { order })
    return (await w.t.owner`select trigger_id as id from starts where run_id = ${run}`)[0].id
  }
  expect(await startOf(await keyFor('four-starts', 'tool'), 'by-key')).toBe('orders.four-starts.from-shop')
  expect(await startOf(uma, 'by-lead')).toBe('orders.four-starts.for-heads')
  expect(await startOf(tom, 'by-shop')).toBe('orders.four-starts.for-shops')
  // the page with the example names the same start by hand, so that a try begins with it
  const mayOf = async (who: TestCaller): Promise<any> => (await w.api(who, 'GET', 'ready-code?kind=workflow&package=orders&name=four-starts')).may
  expect(await mayOf(uma)).toMatchObject({ start: true, startWith: 'for-heads' })
  expect(await mayOf(tom)).toMatchObject({ start: true, startWith: 'for-shops' })
  expect(await mayOf(await addPerson(w.program, 'Ada', { finance: ['administrator'] }))).toMatchObject({ start: false, startWith: null })
  // whoever may begin with none of them hears of no tool
  expect((await call(w.program, viola, 'POST', `${AREA}/workflows/orders/four-starts/mcp`, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { accept: 'application/json, text/event-stream' })).status).toBe(404)
})

describe('the record', () => {
  test('is the same for each way, but for who began it', async () => {
    const runs = await each((way) => begun(way, 'returns', { order: `same-${way}`, note: 'Broken' }))
    const records = {} as Record<Way, { events: string; startedBy: any; throughKey: any }>
    for (const way of WAYS) {
      await comesTo(runs[way], 'done')
      const { events } = await w.api(w.olga, 'GET', `runs/${runs[way]}/events`)
      const { startedBy, throughKey } = await w.api(w.olga, 'GET', `runs/${runs[way]}`)
      // who has begun it stands in the first event alone
      events[0].actor = null
      const told = JSON.stringify(events.map(({ actor, event: { startedBy: _, forPerson: __, ...event } }: any) => ({ actor, event })))
      records[way] = { events: told.replaceAll(runs[way], 'RUN').replace(/"(at|startedAt|endsAt|deadline|until)":"[^"]*"/g, '"$1":"T"').replaceAll(`same-${way}`, 'same'), startedBy, throughKey }
    }
    for (const way of WITH_KEYS) expect({ way, events: records[way].events }).toEqual({ way, events: records.role.events })
    const key = (way: Way): string => keys.get(`${way} returns`)!.id
    for (const way of ['role', 'start', 'ask', 'tool'] as const) expect([records[way].startedBy, records[way].throughKey]).toMatchObject([{ kind: 'api', id: key(way) }, undefined])
    expect([records.answer.startedBy, records.answer.throughKey]).toMatchObject([{ kind: 'person', id: uma.id }, { id: key('answer'), name: 'The answer' }])
  })

  test('shows what came in wrong to the operators, whichever way it came', async () => {
    const wrong = async () => (await w.api(w.olga, 'GET', 'troubles')).troubles.filter(({ code }: any) => code === 'start.refused').reduce((sum: number, { times }: any) => sum + times, 0)
    const before = await wrong()
    await each((way) => begin(way, 'returns', { pieces: 1 }))
    // in the name of a person it is this person who hears it, as with the form of the Console
    expect(await wrong()).toBe(before + WAYS.length - 1)
  })
})

describe('a limit', () => {
  test('of a start holds for all ways together', async () => {
    const first = await begun('role', 'one-by-one', { order: 'line-1' })
    await comesTo(first, 'waiting')
    const others = await Promise.all((['start', 'ask'] as const).map((way) => begun(way, 'one-by-one', { order: `line-${way}` })))
    await Bun.sleep(300)
    for (const id of others) expect((await w.api(w.olga, 'GET', `runs/${id}`)).state).toBe('queued')
    for (const id of [first, ...others]) await w.api(w.lena, 'POST', 'stops', { covers: 'run', id, form: 'end', reason: 'For a test' })
  })

  test('of a budget refuses each way, and leaves nothing behind', async () => {
    const set = (runs: number, replaces: number | null) => w.api(w.ada, 'PUT', 'settings/budgets.orders', { value: { for: 'package', package: 'orders', per: 'month', runs, atEnd: 'refuse' }, replaces, reason: 'For a test' })
    const { number } = await set(1, null)
    const before = await count()
    const outcomes = await each((way) => begin(way, 'returns', { order: `poor-${way}` }))
    for (const way of WAYS) expect({ way, ...outcomes[way] }).toEqual({ way, refused: 'budget_over', fields: [] })
    expect(await count()).toBe(before)
    await set(1_000_000, number)
    for (const id of Object.values(await each((way) => begun(way, 'returns', { order: `poor-${way}` })))) await comesTo(id, 'done')
  })

  test('of one key counts what it does, also in the name of a person', async () => {
    const set = (runs: number, replaces: number | null) => w.api(w.ada, 'PUT', 'settings/budgets.keys', { value: { for: 'access_key', per: 'day', runs, atEnd: 'refuse' }, replaces, reason: 'For a test' })
    const [asks, tool] = [await keyFor('returns', 'answer'), await keyFor('returns', 'tool')]
    const { number } = await set(1, null)
    for (const [way, key] of [['answer', asks], ['tool', tool]] as const) {
      const was = keys.get(`${way} returns`)!
      keys.set(`${way} returns`, key)
      await begun(way, 'returns', { order: crypto.randomUUID() })
      expect({ way, ...(await begin(way, 'returns', { order: crypto.randomUUID() })) }).toEqual({ way, refused: 'budget_over', fields: [] })
      keys.set(`${way} returns`, was)
    }
    await set(1_000_000, number)
  })

  test('that somebody has set by hand, a stop of the area, holds each way until it is over', async () => {
    const { stop } = await w.api(w.olga, 'POST', 'stops', { covers: 'area', form: 'pause', reason: 'For a test' })
    const began = Date.now()
    // the tool waits for the end of the run before it answers
    const runs = await Promise.all(WAYS.filter((way) => way !== 'tool').map((way) => begun(way, 'returns', { order: `stopped-${way}` })))
    const tool = begun('tool', 'returns', { order: 'stopped-tool' })
    await Bun.sleep(1000)
    for (const id of runs) expect((await w.api(w.olga, 'GET', `runs/${id}`)).state).not.toBe('done')
    await w.api(w.olga, 'DELETE', `stops/${stop.stopId}`, { reason: 'It is over' })
    await comesTo(await tool, 'done')
    expect(Date.now() - began).toBeGreaterThan(900)
    for (const id of runs) await comesTo(id, 'done')
  })
})

test('an action that needs a yes waits for a person, is done once after it, and no key gives the yes', async () => {
  // whoever starts something does not approve it themselves, and that holds for the key that speaks for them too
  const runs = await each((way) => begun(way, 'pays', { order: String(WAYS.indexOf(way) + 901) }))
  for (const way of WAYS) await comesTo(runs[way], 'waiting')
  const { entries } = await w.api(w.lena, 'GET', 'inbox')
  const idOf = (way: Way): string => entries.find((one: any) => one.run === runs[way]).id
  for (const way of WITH_KEYS) expect((await call(w.program, keys.get(`${way} pays`)!, 'POST', `${AREA}/approvals/${idOf(way)}/decide`, { answer: 'yes' })).status).toBe(403)
  for (const way of WITH_KEYS) expect(await w.api(uma, 'POST', `approvals/${idOf(way)}/decide`, { answer: 'yes' })).toMatchObject({ outcome: 'refused', problem: { code: 'own' } })
  for (const way of WAYS) await w.api(w.lena, 'POST', `approvals/${idOf(way)}/decide`, { answer: 'yes' })
  for (const way of WAYS) await comesTo(runs[way], 'done')
})
