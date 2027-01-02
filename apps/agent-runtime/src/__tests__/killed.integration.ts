/**
 * What the epic of the Runtime promises (RTM #1366), with the example package in the real program, as a process of its own: it is killed while
 * a run waits for a person, another version of the package is active when it comes back, and Studio is never there.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEV_LEDGERLY, startFakeBusiness, type FakeBusiness } from '../../../../infra/dev/fake-business.ts'
import type { Program } from '../program.ts'
import { addPerson, call as callProgram, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { killAll, killProcess, startProcess, type OwnProcess } from './own-process.ts'
import { SOUND } from './sound-settings.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

/** More of them, to look for what happens seldom. */
const KILLS = Number(process.env.KILLS ?? 5)
setDefaultTimeout(90_000 + (KILLS - 5) * 8_000)

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund')
const files = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(EXAMPLE, file)))]))

let settings = ''
let business: FakeBusiness
let outside: Bun.Server<undefined>
let t: TestInstallation
let operator: TestCaller
let lead: TestCaller
let auditor: TestCaller
/** The releases 1.0.0 and 2.0.0. The second one pays nothing back. */
const releases: string[] = []
/** What reached the model and Ledgerly, in its order. */
const reached: string[] = []

/** The model looks for the invoice that the letter names, and fills in the form. */
function modelSays(messages: Array<{ role: string }>): object {
  const [, number] = /\((?:inv)-(\d)\)/.exec(JSON.stringify(messages))!
  return messages.some(({ role }) => role === 'tool')
    ? { content: `{"invoiceId":"inv-${number}","amount":"900.00","reason":"broken"}` }
    : { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'list-invoices', arguments: `{"customerId":"cus-${number}"}` } }] }
}

beforeAll(async () => {
  business = await startFakeBusiness({ port: 0 })
  const world = business.openWorld({
    ledgerly: { customers: ['1', '2', '3', '4'].map((n) => ({ id: `cus-${n}` })), invoices: ['1', '2', '3', '4'].map((n) => ({ id: `inv-${n}`, customerId: `cus-${n}`, total: '900.00', description: 'Sofa' })) },
  })
  outside = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      if (pathname.startsWith('/issuer')) return Response.json({ issuer: `${outside.url.origin}/issuer`, authorization_endpoint: `${outside.url.origin}/issuer/authorize`, token_endpoint: `${outside.url.origin}/issuer/token`, jwks_uri: `${outside.url.origin}/issuer/keys` })
      if (pathname === '/v1/chat/completions') {
        reached.push('model')
        const { messages } = (await request.json()) as { messages: Array<{ role: string }> }
        const piece = (value: object) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model: 'made-up', ...value })}\n\n`
        const delta = modelSays(messages)
        const text = [{ choices: [{ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: null }] }, { choices: [{ index: 0, delta: {}, finish_reason: 'content' in delta ? 'stop' : 'tool_calls' }] }, { choices: [], usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100, prompt_tokens_details: { cached_tokens: 400 } } }].map(piece).join('')
        return new Response(`${text}data: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
      }
      reached.push(`${request.method} ${pathname}`)
      const headers = new Headers(request.headers)
      headers.delete('host')
      const answer = await fetch(`${world.urls.ledgerly}${pathname.slice('/ledgerly'.length)}${search}`, { method: request.method, headers, body: request.method === 'GET' ? null : await request.arrayBuffer() })
      return new Response(await answer.arrayBuffer(), { status: answer.status, headers: [...answer.headers] })
    },
  })
  const { origin } = outside.url
  const model = (name: string) => `{ connection: own, model: ${name}, prices: { input: "3.00", cacheRead: "0.30", output: "15.00" } }`
  t = await createInstallation((text) =>
    (settings = `${text}models:\n  exchangeRates: { EUR: "1.10" }\n  connections:\n    own: { kind: openai-compatible, address: "${origin}/v1", key: none }\n  areas:\n    finance: { main: ${model('made-up')}, reserve: ${model('made-up-too')} }\nnetwork: { noProxy: [127.0.0.1] }\n`
      .replace('https://sign-in.example.com', `${origin}/issuer`)
      // nobody answers there
      .replace('https://studio.example.com', 'http://127.0.0.1:1')
      .replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    features: [models]\n    connections:\n      ledgerly: { kind: http, settings: { url: "${origin}/ledgerly", sign_in: { header: X-Api-Key } }, secret: { env: LEDGERLY_KEY } }\n    roles:\n      administrator: { people: [owner@acme.test] }\n`)),
  )
  t.env.LEDGERLY_KEY = DEV_LEDGERLY.apiKeys.clerk
  // what an administrator does once, in a program that ends before the first run begins
  const program = await t.start({ env: t.env, fetch: undefined })
  operator = await addPerson(program, 'Olga', { finance: ['operator'] })
  lead = await addPerson(program, 'Lena', { finance: ['finance-lead'] })
  auditor = await addPerson(program, 'Aldo', { finance: ['auditor'] })
  const administrator = await addPerson(program, 'Ada', { finance: ['administrator'] })
  releases.push(await installedRelease(program, { files, version: '1.0.0' }))
  releases.push(await installedRelease(program, { files, version: '2.0.0', change: { 'ontology/rules/refund-allowed.yaml': ['allowed: true, reason: The invoice is paid.', 'allowed: false, reason: Nobody gets money back any more.'] } }))
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  await program.stop()

  const first = await start()
  await activate(first, releases[0]!)
  for (const who of ['workflow/refund/refund', 'agent/refund/letter-reader']) {
    const { status, body } = await call(first, administrator, 'PUT', `/api/v1/areas/finance/identities/${who}`, { sponsor: lead.id, until: day, connections: { ledgerly: 'ledgerly' } })
    expect([who, status, body.error]).toEqual([who, 200, undefined])
  }
  await kill(first)
})
afterAll(async () => {
  killAll()
  await t?.drop()
  await outside?.stop(true)
  await business?.stop()
})

const start = () => startProcess(t, settings)
const kill = (program: OwnProcess) => killProcess(program)
type Running = OwnProcess
const AREA = '/api/v1/areas/finance'
const call = ({ url }: Pick<Running, 'url'>, person: TestCaller, method: string, path: string, body?: unknown) => callProgram({ url } as Program, person, method, path, body)
async function activate(program: Running, releaseId: string): Promise<void> {
  const { status, body } = await call(program, operator, 'POST', `${AREA}/releases/${releaseId}/activate`, { reason: 'It is tested' })
  expect([status, body.error]).toEqual([200, undefined])
}
async function comesTo(program: Running, runId: string, state: string): Promise<any> {
  let run: any
  await until(`the run is ${state}`, async () => (run = (await call(program, operator, 'GET', `${AREA}/runs/${runId}`)).body).state === state).catch(async (err: Error) => {
    throw new Error(`${err.message}. It is ${run?.state}: ${JSON.stringify((await call(program, operator, 'GET', `${AREA}/runs/${runId}/events`)).body.events?.slice(-3))}`)
  })
  return run
}
/** A letter about the invoice with this number. */
async function startRun(program: Running, letterId: string, number: number): Promise<string> {
  const input = { letterId, customerId: `cus-${number}`, letter: `The sofa (inv-${number}) arrived broken. I want my money back.` }
  const { status, body } = await call(program, operator, 'POST', `${AREA}/workflows/refund/runs`, { input })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}

/** What reached the model and Ledgerly while this happened. */
async function reachedBy(deed: () => Promise<unknown>): Promise<string[]> {
  const from = reached.length
  await deed()
  return reached.slice(from)
}

test('killed while a run waits for a person: it goes on with the version of its beginning, no finished step runs again, and all of it can be read later', async () => {
  const first = await start()
  await activate(first, releases[0]!)
  let runId = ''
  const before = await reachedBy(async () => {
    runId = await startRun(first, 'letter-1', 1)
    await comesTo(first, runId, 'waiting')
  })
  expect(before).toEqual(['model', 'GET /ledgerly/invoices', 'model', 'GET /ledgerly/invoices/inv-1'])
  await activate(first, releases[1]!)
  await kill(first)

  const second = await start()
  const after = await reachedBy(async () => {
    const { waitsFor: [asked] } = await comesTo(second, runId, 'waiting')
    // who may not decide changes nothing
    const decide = async (who: TestCaller) => (await call(second, who, 'POST', `${AREA}/approvals/${asked.id}/decide`, { answer: 'yes' })).body.outcome
    expect(await decide(operator)).toBe('refused')
    expect(await decide(lead)).toBe('taken')
    expect(await comesTo(second, runId, 'done')).toMatchObject({ release: { version: '1.0.0' } })
  })
  // the look right before the write at what the agent and the step after it have seen, one write, and the look that it is there. The agent is not asked again
  expect(after.slice(0, 2).toSorted()).toEqual(['GET /ledgerly/invoices', 'GET /ledgerly/invoices/inv-1'])
  expect(after.slice(2)).toEqual(['POST /ledgerly/refunds', 'GET /ledgerly/invoices/inv-1'])

  const { events } = (await call(second, auditor, 'GET', `${AREA}/runs/${runId}/events`)).body
  const of = (type: string) => events.filter(({ event }: any) => event.type === type)
  const steps = of('step.finished').map(({ event }: any) => event.step)
  expect(steps).toEqual(['read-letter', 'found', 'invoice', 'decide', 'book', 'booked', 'allowed'])
  // what was asked, for whom, and what was seen
  expect(of('action.asked').map(({ event: { step, agentId, tool, input } }: any) => [step, agentId, tool.id, input])).toEqual([
    ['read-letter', 'letter-reader', 'list-invoices', { customerId: 'cus-1' }],
    ['invoice', null, 'get-invoice', { invoiceId: 'inv-1' }],
    ['book', null, 'book-refund', { invoiceId: 'inv-1', amount: '900.00', reason: 'broken' }],
  ])
  expect(of('action.done').map(({ event: { output } }: any) => output)).toEqual([{ items: [expect.objectContaining({ id: 'inv-1', total: '900.00' })] }, expect.objectContaining({ id: 'inv-1', refunded: '0.00' }), { id: expect.any(String) }])
  // which rule decided, and who approved
  expect(of('rule.decided')).toMatchObject([{ event: { rule: 'refund-allowed', row: 'paid', input: { amount: '900.00', status: 'paid' }, output: { allowed: true } } }])
  expect(of('approval.decided')).toMatchObject([{ actor: { kind: 'person', id: lead.id }, event: { result: 'given', people: [lead.id], decisions: [{ person: lead.id, answer: 'yes' }] } }])
  // and which rules of the policy and which yes let the money go
  const [{ event: { approvalId } }] = of('approval.decided')
  expect(of('action.done').at(-1).event.allowedBy).toEqual([expect.stringMatching(/^refund\/\d$/), approvalId])
  expect((await call(second, auditor, 'GET', `${AREA}/runs/${runId}/check`)).body).toMatchObject({ events: events.length, problem: null })

  // a new run takes the version that is active now, which pays nothing back
  const next = await startRun(second, 'letter-2', 2)
  expect(await comesTo(second, next, 'done')).toMatchObject({ release: { version: '2.0.0' } })
  expect(reached.filter((line) => line.startsWith('POST'))).toEqual(['POST /ledgerly/refunds'])
  await kill(second)
})

test('an agent is stopped and let go again, and Studio is not there', async () => {
  const program = await start()
  await activate(program, releases[0]!)
  const set = await call(program, operator, 'POST', `${AREA}/stops`, { covers: 'agent', id: 'letter-reader', form: 'pause', reason: 'It reads letters wrong' })
  expect([set.status, set.body.error]).toEqual([201, undefined])
  let runId = ''
  const meanwhile = await reachedBy(async () => {
    runId = await startRun(program, 'letter-3', 3)
    await comesTo(program, runId, 'paused')
  })
  expect(meanwhile).toEqual([])
  const then = await reachedBy(async () => {
    expect((await call(program, operator, 'DELETE', `${AREA}/stops/${set.body.stop.stopId}`, { reason: 'It is repaired' })).status).toBe(204)
    expect((await comesTo(program, runId, 'waiting')).waitsFor).toMatchObject([{ about: 'approval', role: 'finance-lead' }])
  })
  expect(then).toEqual(['model', 'GET /ledgerly/invoices', 'model', 'GET /ledgerly/invoices/inv-3'])
  await kill(program)
})

test('Ledgerly is down as it was planned: killed before this time begins and before it is over, the program keeps to both by itself, and a run that came in the meantime goes on', async () => {
  const first = await start()
  await activate(first, releases[0]!)
  const from = new Date(Date.now() + 1_500)
  const to = new Date(from.getTime() + 25_000)
  const reason = 'A new version of Ledgerly is installed'
  const planned = await call(first, operator, 'POST', `${AREA}/planned-pauses`, { covers: 'connection', id: 'ledgerly', reason, once: { from, to } })
  expect([planned.status, planned.body.error, planned.body.covered]).toEqual([201, undefined, true])
  await kill(first)

  // it was not there when the time began
  await Bun.sleep(Math.max(0, from.getTime() - Date.now()))
  const second = await start()
  const held = async (program: Running): Promise<any[]> => (await call(program, operator, 'GET', `${AREA}/stops`)).body.stops
  await until('the pause has begun', async () => (await held(second)).length > 0)
  expect(await held(second)).toMatchObject([{ covers: 'connection', id: 'ledgerly', form: 'pause', reason, until: to.toISOString(), plan: planned.body.plan.planId, by: operator.id, byName: 'Olga' }])
  let runId = ''
  const meanwhile = await reachedBy(async () => {
    runId = await startRun(second, 'letter-4', 4)
    // the agent wants to look at the invoices. It waits for the end of this time, so nothing is refused
    expect((await comesTo(second, runId, 'paused')).waitsFor).toMatchObject([{ about: 'stop', name: 'ledgerly', key: 'connection', until: to.toISOString() }])
  })
  expect(meanwhile).toEqual(['model'])
  await kill(second)

  // and it was not there when the time was over
  await Bun.sleep(Math.max(0, to.getTime() - Date.now()))
  const then = await reachedBy(async () => {
    const third = await start()
    expect((await comesTo(third, runId, 'waiting')).waitsFor).toMatchObject([{ about: 'approval', role: 'finance-lead' }])
    expect(await held(third)).toEqual([])
    const { events } = (await call(third, auditor, 'GET', `${AREA}/runs/${runId}/events`)).body
    expect(events.filter(({ event }: any) => ['run.stopped', 'run.continued', 'action.refused'].includes(event.type)).map(({ event }: any) => event)).toMatchObject([
      { type: 'run.stopped', form: 'pause', person: operator.id, reason, until: to.toISOString(), planned: true }, { type: 'run.continued', person: 'system' },
    ])
    expect((await call(third, operator, 'GET', `${AREA}/planned-pauses`)).body.plans).toEqual([])
    await kill(third)
  })
  // the question that the model had answered is not asked again, and nobody came to Ledgerly before its time was over
  expect(then).toEqual(['GET /ledgerly/invoices', 'model', 'GET /ledgerly/invoices/inv-4'])
})

test('killed at any place while 50 runs work: what people find of them is what their records say, and nothing counts twice or is lost', async () => {
  let program = await start()
  await activate(program, releases[0]!)
  const ids: string[] = []
  for (let n = 1; n <= 50; n++) ids.push(await startRun(program, `killed-${n}`, 1 + (n % 3)))
  const pauses: number[] = []
  const working = async () => (await t.owner<{ id: string }[]>`select id from runs where id = any(${ids}) and state in ('queued', 'running')`).length
  while (pauses.length < KILLS && (await working()) > 0) {
    pauses.push(Math.round(Math.random() * 250))
    await Bun.sleep(pauses.at(-1)!)
    await kill(program)
    program = await start()
  }
  expect(pauses.length).toBeGreaterThan(0)
  await until(`all of them are over, or wait for a person, after ${pauses.join(', ')} ms`, async () => (await working()) === 0, 60_000)
  // two things that have to be the same are asked for each run in one look, because the program goes on
  const compared = await t.owner<Array<{ id: string; isSame: boolean; models: number; foundModels: number; tools: number; foundTools: number; calls: number; measured: number; tokens: string; foundTokens: string; sums: string; foundSums: string }>>`
    select r.id, (f.state, f.cost_usd, f.error) is not distinct from (r.state, r.cost_usd + r.cost_rest, r.error ->> 'code') as "isSame",
      (select count(*)::int from run_events e where e.area_id = r.area_id and e.run_id = r.id and e.type = 'model.called') as models, (select sum(times)::int from run_uses u where u.area_id = r.area_id and u.run_id = r.id and u.kind = 'model') as "foundModels",
      (select count(*)::int from run_events e where e.area_id = r.area_id and e.run_id = r.id and e.type in ('action.done', 'action.refused', 'action.failed')) as tools, (select sum(times)::int from run_uses u where u.area_id = r.area_id and u.run_id = r.id and u.kind <> 'model') as "foundTools",
      (select count(*)::int from model_calls c where c.area_id = r.area_id and c.run_id = r.id) as calls, (select count(*)::int from run_events e where e.area_id = r.area_id and e.run_id = r.id and e.type = 'model.called' and e.details -> 'measured' is not null) as measured,
      concat_ws('/', f.tool_calls, f.person_ms, f.saved_usd) as "foundSums", (select concat_ws('/', count(*) filter (where e.type in ('action.done', 'action.refused', 'action.failed')), waited_for_people(r.area_id, r.id, r.ended_at), sum((e.details #>> '{measured,savedUsd}')::numeric)) from run_events e where e.area_id = r.area_id and e.run_id = r.id) as sums,
      concat_ws('/', f.tokens_in, f.tokens_out) as "foundTokens", (select concat_ws('/', sum((e.details -> 'usage' ->> 'input')::bigint + (e.details -> 'usage' ->> 'cacheRead')::bigint + (e.details -> 'usage' ->> 'cacheWrite')::bigint), sum((e.details -> 'usage' ->> 'output')::bigint)) from run_events e where e.area_id = r.area_id and e.run_id = r.id and e.type = 'model.called') as tokens
    from runs r left join run_facts f on f.area_id = r.area_id and f.run_id = r.id where r.id = any(${ids})`
  expect(compared).toHaveLength(50)
  for (const { id, isSame, models, foundModels, tools, foundTools, calls, measured, tokens, foundTokens, sums, foundSums } of compared) expect({ id, isSame, foundModels, foundTools, calls, measured, foundTokens, foundSums }).toEqual({ id, isSame: true, foundModels: models, foundTools: tools, calls: measured, measured: models, foundTokens: tokens, foundSums: sums })
  expect(compared.every(({ models, tools }) => models >= 2 && tools >= 2)).toBe(true)
  // the cache has saved something, else the sum says nothing
  expect(compared.every(({ sums }) => Number(sums.split('/')[2]) > 0)).toBe(true)
  await kill(program)
})
