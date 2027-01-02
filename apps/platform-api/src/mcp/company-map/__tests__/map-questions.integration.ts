/** USE-8: a question that runs for a while. Its caller hears how far it is, can stop it, and can lose the right to it meanwhile; many at once stay in line, and none is asked twice. */
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { BASE } from '../../../../test/helpers/two-orgs.ts'
import { ONE_SOURCE, openTurnover, TURNOVER_OF_OPEN } from '../../../company-map/across/__tests__/across-world.ts'
import { QUESTIONS_AT_ONCE } from '../questions.ts'
import { call, mapWorld, messagesIn, type MapWorld, type SignIn } from './map-world.ts'

let a: MapWorld
let eddie: SignIn
beforeAll(async () => { a = await mapWorld(); eddie = await a.signIn(a.editor) }, 120_000)
afterAll(() => a?.close(), 60_000)
afterEach(async () => a.reset())

const newest = async (): Promise<string> => ((await a.sql`select id from data_questions_across order by asked_at desc, id desc limit 1`) as unknown as Array<{ id: string }>)[0]!.id
async function until<T>(what: () => Promise<T | null | undefined | false>, ms = 15_000): Promise<T> {
  for (const end = Date.now() + ms; ;) {
    const is = await what()
    if (is) return is
    if (Date.now() > end) throw new Error(`not in ${ms} ms: ${what.toString()}`)
    await Bun.sleep(25)
  }
}
const asked = async (n: number): Promise<number> => until(async () => { const [{ count }] = (await a.sql`select count(*)::int as count from data_questions_across`) as unknown as [{ count: number }]; return count >= n && count })
/** Waits until a question runs in this system. */
const runs = async (name: string): Promise<string> => { await asked(1); const id = await newest(); await a.runsIn(id, name); return id }
const ended = async (id: string) => until(async () => { const row = await a.record(id); return row && row.state !== 'running' && row })
/** What still runs in the two systems for their reader. */
const inSystems = async (): Promise<number> => {
  const count = async (shop: typeof a.crmShop) => ((await shop.admin.query(`select count(*)::int as n from pg_stat_activity where usename = '${shop.reader}' and state = 'active'`)) as unknown as { rows: Array<{ n: number }> }).rows[0]!.n
  return (await count(a.crmShop)) + (await count(a.erpShop))
}

test('a long one: how far it is at once, again after five seconds, and then the whole answer', async () => {
  const open = await a.hold(a.erpShop)
  const began = Date.now()
  const answer = a.use(eddie, 'data_ask', { question: TURNOVER_OF_OPEN }, { progressToken: 'one' })
  await runs('ERP')
  await Bun.sleep(Math.max(0, 11_500 - (Date.now() - began)))
  await open()
  const { answer: { rows }, told } = await answer
  expect(rows).toEqual([[openTurnover()]])
  expect(told.length).toBeGreaterThanOrEqual(3)
  expect(told.join('\n')).toContain('CRM answered. ERP is being asked.')
  expect(told.join('\n')).not.toContain('C-0000')
}, 40_000)

test('a client that wants no progress gets none, and its connection is kept alive', async () => {
  const open = await a.hold(a.erpShop)
  const res = await a.send(eddie, call('data_ask', { question: TURNOVER_OF_OPEN }))
  expect([res.status, res.headers.get('content-type')?.split(';')[0], res.headers.get('cache-control'), res.headers.get('x-accel-buffering')]).toEqual([200, 'text/event-stream', 'no-store', 'no'])
  const text = res.text()
  await runs('ERP')
  await Bun.sleep(10_500)
  await open()
  const all = await text
  expect(all).toContain(': still working\n\n')
  expect(messagesIn(all, 'text/event-stream')).toMatchObject([{ result: { structuredContent: { rows: [[openTurnover()]] } } }])
}, 40_000)

test('closing the connection stops it, in the systems too', async () => {
  const open = await a.hold(a.erpShop)
  const res = await a.send(eddie, call('data_ask', { question: TURNOVER_OF_OPEN }, { progressToken: 1 }))
  const reader = res.body!.getReader()
  await reader.read()
  const id = await runs('ERP')
  await reader.cancel()
  expect(await ended(id)).toMatchObject({ state: 'stopped' })
  await until(async () => (await inSystems()) === 0)
  await open()
})

test('"I do not want it any more" stops it: here, and at another instance of the service', async () => {
  const other = a.x.makeApp().app
  for (const via of [a.x.api, other]) {
    await a.reset()
    const open = await a.hold(a.erpShop)
    const message = call('data_ask', { question: TURNOVER_OF_OPEN })
    const answer = a.mcp(eddie, message)
    const id = await runs('ERP')
    const sent = await a.send(eddie, { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: message.id, reason: 'changed my mind' } }, { via })
    expect([sent.status, await sent.text()]).toEqual([202, ''])
    expect(await ended(id)).toMatchObject({ state: 'stopped' })
    await until(async () => (await inSystems()) === 0)
    // whoever still listens hears that it was stopped, and no number
    expect(JSON.stringify((await answer).body)).not.toContain(openTurnover())
    await open()
  }
})

test('nobody stops what another app or another person asked, and a word that fits two questions stops none', async () => {
  const open = await a.hold(a.erpShop)
  const message = call('data_ask', { question: TURNOVER_OF_OPEN }, { id: 'same' })
  const [adam, own] = [await a.signIn(a.admin), await a.token(a.editor, ['company_map:read', 'data:read'])]
  const answers = [a.mcp(eddie, message), a.mcp(eddie, message)]
  await asked(2)
  await runs('ERP')
  const cancel = { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'same' } }
  for (const who of [adam, own, eddie]) await a.send(who, cancel)
  await a.send(eddie, cancel, { headers: { 'user-agent': 'another window' } })
  await Bun.sleep(300)
  await open()
  for (const { body } of await Promise.all(answers)) expect(body.result.structuredContent.rows).toEqual([[openTurnover()]])
})

test('the right taken back while it runs: it stops, and the number does not come', async () => {
  const who = await a.x.w.signIn(`use8q-${Date.now().toString(36)}@a.test`)
  await a.sql`insert into memberships (org_id, user_id, role) values (${a.x.A}, ${who.userId}, 'editor')`
  const tool = await a.signIn(who)
  const open = await a.hold(a.erpShop)
  const answer = a.mcp(tool, call('data_ask', { question: TURNOVER_OF_OPEN }))
  const id = await runs('ERP')
  expect((await a.x.api.call(who, 'DELETE', `/api/v1/me/oauth-grants/${tool.id}`)).status).toBeLessThan(300)
  expect(await ended(id)).toMatchObject({ state: 'stopped' })
  const { body } = await answer
  expect(body.result.structuredContent).toMatchObject({ code: 'forbidden', message: expect.stringContaining("took this app's right back") })
  await open()
}, 30_000)

test('out of the organisation, or the map closed for other AI tools, in the last moment: the answer is not given', async () => {
  const who = await a.x.w.signIn(`use8r-${Date.now().toString(36)}@a.test`)
  await a.sql`insert into memberships (org_id, user_id, role) values (${a.x.A}, ${who.userId}, 'editor')`
  const tool = await a.signIn(who)
  const ways: Array<[() => Promise<unknown>, () => Promise<unknown>]> = [
    [() => a.letIn(false), () => a.letIn(true)],
    [async () => a.sql`delete from memberships where user_id = ${who.userId}`, async () => undefined],
  ]
  for (const [less, back] of ways) {
    await a.reset()
    const open = await a.hold(a.erpShop)
    const answer = a.mcp(tool, call('data_ask', { question: TURNOVER_OF_OPEN }))
    await runs('ERP')
    await less()
    await open()
    const { body } = await answer
    expect(body.result.isError).toBe(true)
    expect(JSON.stringify(body)).not.toContain(openTurnover())
    await back()
  }
})

test('fifty at once: each has its answer, four run at a time, and other calls of the tool are not kept waiting', async () => {
  const open = await a.hold(a.erpShop)
  const all = Array.from({ length: 50 }, (_, at) => a.mcp(eddie, call('data_ask', { question: ONE_SOURCE, title: `Question ${at}` }, { progressToken: `t${at}` })))
  await asked(1)
  const began = performance.now()
  expect((await a.use(eddie, 'company_map_search', { query: 'turnover' })).answer.entries.length).toBeGreaterThan(0)
  expect(performance.now() - began).toBeLessThan(5_000)
  expect(await asked(1)).toBeLessThanOrEqual(QUESTIONS_AT_ONCE)
  await open()
  const answers = await Promise.all(all)
  const [{ n }] = (await a.sql`select count(*)::int as n from data_questions_across`) as unknown as [{ n: number }]
  const fine = answers.filter(({ body }) => body.result && !body.result.isError)
  const others = answers.filter(({ body }) => !fine.some((one) => one.body === body)).map(({ body }) => body.result?.structuredContent?.code ?? body.error?.code)
  expect([fine.length, others]).toEqual([50, []])
  expect(n).toBe(50)
  expect(answers.flatMap(({ told }) => told).some(({ params }) => params.message.includes('being answered first'))).toBe(true)
}, 60_000)

test('the client of the protocol itself: progress, a word to stop, and an answer that fits what the tool said of it', async () => {
  const client = new Client({ name: 'desk', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => a.x.api.fetch(String(url), init), requestInit: { headers: { authorization: `Bearer ${eddie.token}` } } }))
  try {
    await client.listTools()
    const told: string[] = []
    const answer = await client.callTool({ name: 'data_ask', arguments: { question: TURNOVER_OF_OPEN } }, undefined, { onprogress: ({ message }) => { told.push(message ?? '') } })
    expect(answer.structuredContent).toMatchObject({ rows: [[openTurnover()]] })
    expect(told.length).toBeGreaterThan(0)
    await a.reset()
    const open = await a.hold(a.erpShop)
    const stop = new AbortController()
    const given = client.callTool({ name: 'data_ask', arguments: { question: TURNOVER_OF_OPEN } }, undefined, { signal: stop.signal })
    given.catch(() => undefined)
    const id = await runs('ERP')
    stop.abort('enough')
    await expect(given).rejects.toThrow()
    expect(await ended(id)).toMatchObject({ state: 'stopped' })
    await open()
  } finally {
    await client.close()
  }
})

test('an older client that sends several calls in one request, and one that takes only JSON', async () => {
  const { body } = await (async () => {
    const res = await a.send(eddie, [call('data_ask', { question: ONE_SOURCE }), call('company_map_search', { query: 'turnover' })])
    return { body: JSON.parse(await res.text()) as Array<{ result: { isError?: boolean } }> }
  })()
  expect(body.map(({ result }) => result.isError ?? false)).toEqual([false, false])
  const json = await a.send(eddie, call('data_ask', { question: ONE_SOURCE }), { headers: { accept: 'application/json' } })
  expect([json.status, (await json.text()).length > 0]).toEqual([406, true])
  const old = await a.mcp(eddie, call('data_ask', { question: ONE_SOURCE }), { headers: { 'mcp-protocol-version': '2024-11-05' } })
  expect(old.body.result.structuredContent.rows).toHaveLength(1)
})
