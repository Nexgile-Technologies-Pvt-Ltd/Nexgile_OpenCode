/**
 * Every route while somebody has stopped the area (END-5). Nothing goes to a system or to a model meanwhile, whatever a person presses, and what goes
 * on in the background is held too. Only the test of a connection, which a person asks for to see whether it works, still goes there.
 * `every-route.integration.ts` says who may call a route, `route-fixtures.ts` makes the requests.
 */
import { Socket } from 'node:net'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { addStop, endStop, type Role, ROLES } from '@nexgile/agent-runtime/store'
import type { Route } from '../http/routes.ts'
import type { Program } from '../program.ts'
import { ROUTES } from '../routes/index.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { madeUpChannels } from './made-up-channels.ts'
import { PARTS_IN_FILE, PARTS_TO_TURN, ROUTE_FIXTURES, withPeopleInMemory } from './route-fixtures.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { GRANT, workerConnection } from './worker-calls.ts'

/** These are asked for to see whether something answers, and hold no text of a case. */
const TESTS_OF_A_PERSON = ['connections.test', 'connections.try', 'memory.service_tools', 'models.look_at_maker', 'webhooks.test']
/** So many requests are made ready, and then asked behind one stop. */
const BEHIND_ONE_STOP = 12
const DOOR = { package: 'no-package', agent: 'no-agent', workflow: 'no-workflow' }
const WHO = { by: 'otto', reason: 'For the test.' }

let t: TestInstallation
let program: Program
let keys: Record<'worker' | 'outside_agent' | 'memory', TestCaller>
const people = new Map<string, TestCaller>()
/** What left the program, and while which route was asked. Null: while requests were made ready, and nothing was stopped. */
let left: Array<{ route: string | null; to: string }> = []
let asking: string | null = null

/** It answers everything, so that a route which asks a model goes on behind its answer. */
const answersAll = () => Bun.serve({
  port: 0, hostname: '127.0.0.1',
  async fetch(request) {
    const body = (await request.json().catch(() => ({}))) as { input?: string | string[]; stream?: boolean; dimensions?: number }
    if (new URL(request.url).pathname.endsWith('/embeddings')) {
      const data = [body.input].flat().map((_, index) => ({ object: 'embedding', index, embedding: Array.from({ length: body.dimensions ?? 256 }, (_, i) => (i === index % 8 ? 1 : 0.1)) }))
      return Response.json({ object: 'list', model: 'm', data, usage: { prompt_tokens: 3, total_tokens: 3 } })
    }
    const [content, usage] = ['{"answer":"yes"}', { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 }]
    if (!body.stream) return Response.json({ id: 'x', object: 'chat.completion', model: 'm', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage })
    const parts = [{ choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] }, { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage }]
    return new Response([...parts.map((part) => JSON.stringify({ id: 'x', object: 'chat.completion.chunk', model: 'm', ...part })), '[DONE]'].map((line) => `data: ${line}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })
  },
})
let model: ReturnType<typeof answersAll>

const [realFetch, realConnect] = [globalThis.fetch, Socket.prototype.connect]
/** Hears of everything that leaves, by whichever way: requests, and the lines of databases, mail and the like. */
function listen(): void {
  const ours = [program.url, new URL(t.env.DB_URL!).port]
  globalThis.fetch = Object.assign((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    if (!url.startsWith(ours[0]!)) left.push({ route: asking, to: `${url.startsWith(model.url.origin) ? 'the model: ' : ''}${init?.method ?? 'GET'} ${url.slice(0, 120)}` })
    return realFetch(input, init)
  }, realFetch)
  Socket.prototype.connect = function (this: Socket, ...args: unknown[]) {
    const first = (Array.isArray(args[0]) ? args[0][0] : args[0]) as { host?: string; port?: number } | number
    const { host = '', port } = typeof first === 'object' ? first : { port: first }
    if (String(port) !== ours[1]) left.push({ route: asking, to: `a line to ${host}:${port}` })
    return Reflect.apply(realConnect, this, args) as Socket
  } as typeof realConnect
}

async function open(): Promise<void> {
  model = answersAll()
  const one = (name: string, more = '') => `{ connection: own, model: ${name}, prices: { input: "3.00", output: "15.00" }${more} }`
  const models = `models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${model.url.origin}/v1", key: none }
  areas:
    finance: { ${['main', 'judge', 'reserve', 'small'].map((role) => `${role}: ${one(role)}`).join(', ')}, embedding: ${one('meaning', ', dimensions: 256')}, search-sorting: { connection: own, model: sorts } }
`
  t = await createInstallation((text) => models + withPeopleInMemory(withFeatures(...PARTS_IN_FILE)(text)).replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1]\n') + 'proxies: 1\n', undefined, { off: PARTS_TO_TURN })
  program = await t.start({ connectionsIn: 'database', channels: madeUpChannels(), runFileTimes: { roundMs: 20, takenMs: 100 } })
  listen()
  people.clear()
  await workerConnection(program, 'finance')
  keys = {
    worker: await addKey(program, 'finance', 'worker', { worker: GRANT }),
    outside_agent: await addKey(program, 'finance', 'agent', { agent: DOOR }),
    memory: await addKey(program, 'finance', 'memory', { memory: { read: ['customer'], write: ['customer'] } }),
  }
}

/** Somebody who may. */
async function callerOf(id: string): Promise<{ caller: TestCaller; roles: readonly string[] }> {
  const { who, onlyFor, endsSession } = ROUTE_FIXTURES[id]!
  if (who === 'worker' || who === 'outside_agent' || who === 'memory') return { caller: keys[who], roles: [who] }
  const may = onlyFor ?? (typeof who === 'string' ? ROLES : who)
  const role: Role = may.includes('administrator') ? 'administrator' : may[0]!
  const known = people.get(role)
  if (known && !endsSession) return { caller: known, roles: [role] }
  const caller = await addPerson(program, endsSession ? `${role}-${id}` : role, { finance: [role] })
  if (!endsSession) people.set(role, caller)
  return { caller, roles: [role] }
}
const request = async (id: string) => {
  const { caller, roles } = await callerOf(id)
  return { caller, ...(await ROUTE_FIXTURES[id]!.request(program, roles, caller)) }
}
const ask = ({ method }: Route, { caller, path, body, headers }: Awaited<ReturnType<typeof request>>) => call(program, caller, method, path, body, headers)
/** What began before the stop may still be on its way: until nothing has left for so long. */
async function quiet(ms: number): Promise<void> {
  for (let before = -1; before !== left.length; await Bun.sleep(ms)) before = left.length
}

/** Each part has a database of its own. */
const PARTS = 3
describe.each(Array.from({ length: PARTS }, (_, part) => [part + 1, part] as const))('part %d', (_, part) => {
  const routes = ROUTES.filter((_, at) => at % PARTS === part)
  const sentBefore: string[] = []
  beforeAll(open, 60_000)
  afterAll(async () => {
    globalThis.fetch = realFetch
    Socket.prototype.connect = realConnect
    await t.drop()
    await model.stop(true)
  })

  test.each(Array.from({ length: Math.ceil(routes.length / BEHIND_ONE_STOP) }, (_, at) => [at + 1, routes.slice(at * BEHIND_ONE_STOP, (at + 1) * BEHIND_ONE_STOP)] as const))('nothing leaves while the area is stopped: %d', async (_, some) => {
    const requests: Array<Awaited<ReturnType<typeof request>>> = []
    for (const { id } of some) requests.push(await request(id))
    await quiet(40)
    sentBefore.push(...left.map(({ to }) => to))
    const { store } = program.runtime
    const id = crypto.randomUUID()
    await store.inArea('finance', (tx) => addStop(tx, { id, covers: 'area', form: 'pause', at: new Date(), ...WHO }))
    left = []
    const answers: Record<string, number> = {}
    for (const [at, route] of some.entries()) {
      asking = route.id
      answers[route.id] = (await ask(route, requests[at]!)).status
      await quiet(5)
    }
    await quiet(80)
    const sent = left.filter(({ route }) => !TESTS_OF_A_PERSON.includes(route!))
    asking = null
    await store.inArea('finance', (tx) => endStop(tx, id, { ...WHO, at: new Date() }))
    left = []
    expect(sent).toEqual([])
    expect(Object.entries(answers).filter(([, status]) => status >= 500 && status !== 503)).toEqual([])
  }, 60_000)

  test('this test hears what leaves: as long as nothing was stopped, texts went to the model', () => {
    expect(sentBefore.filter((to) => to.startsWith('the model: POST')).length).toBeGreaterThan(0)
  })
})
