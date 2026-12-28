/**
 * Models in Azure without a key (MDL-1, #2029), in the real program as a process of its own, with a made-up identity service and a made-up resource that
 * know who has which right. The area `finance` signs in with the identity of the machine and `sales` with a key, and both have to work and to be held in
 * the same way. Tokens end after a few seconds here, the identity service goes away, the role is missing, and the program is killed again and again.
 * `RUNS=100 KILLS=50 AWAY_MS=60000` say how much.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { startAzure, type MadeUpAzure } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { activeBookings, bookingFiles, type OutsideOfBookings, startOutsideOfBookings } from './agent-things.ts'
import { addPerson, call as callProgram, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

const RUNS = Number(process.env.RUNS ?? 60)
const KILLS = Number(process.env.KILLS ?? 5)
const AWAY_MS = Number(process.env.AWAY_MS ?? 3_000)
setDefaultTimeout(120_000 + KILLS * 15_000 + AWAY_MS)

const ROLE = 'Cognitive Services OpenAI User'
const KEY = 'MARKER-9c31'
const FINANCE = '/api/v1/areas/finance'

let azure: MadeUpAzure
let bookings: OutsideOfBookings
let outside: Bun.Server<undefined>
let t: TestInstallation
let settings = ''
let running: OwnProcess
let olga: TestCaller
/** What came to the resource: with a token, and with the key. */
const questions: Record<'azure' | 'other', string[]> = { azure: [], other: [] }
/** Requests for a refund, by their `Idempotency-Key`. */
const byKey = new Map<string, Promise<{ status: number; text: string }>>()

beforeAll(async () => {
  azure = await startAzure({ tenant: 'tenant-1', audiences: ['https://cognitiveservices.azure.com'], roles: [ROLE], takesKeys: false })
  azure.identities.push({ clientId: 'id-1', name: 'loan-agents', tenant: 'tenant-1', roles: [ROLE] })
  azure.life = 4
  bookings = startOutsideOfBookings()
  outside = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 60,
    async fetch(request) {
      const { pathname, search, origin } = new URL(request.url)
      if (pathname.startsWith('/issuer')) return Response.json({ issuer: `${origin}/issuer`, authorization_endpoint: `${origin}/issuer/authorize`, token_endpoint: `${origin}/issuer/token`, jwks_uri: `${origin}/issuer/keys` })
      const body = request.method === 'GET' ? null : await request.text()
      const pass = (path = pathname) => fetch(`${bookings.origin}${path}${search}`, { method: request.method, headers: { 'content-type': 'application/json' }, body })
      if (pathname.endsWith('/chat/completions')) {
        const isAzure = pathname.startsWith('/openai/')
        if (isAzure) {
          const no = azure.refuses(request.headers.get('authorization') ?? undefined, request.headers.has('api-key'))
          if (no) return Response.json({ error: { code: no.code, message: no.message } }, { status: no.status })
        } else if (request.headers.get('authorization') !== `Bearer ${KEY}`) return Response.json({ error: { message: 'Wrong key' } }, { status: 401 })
        questions[isAzure ? 'azure' : 'other'].push(body!)
        // a kill has to meet a model that is at work
        await Bun.sleep(20 + Math.random() * 60)
        return pass('/v1/chat/completions')
      }
      const key = request.headers.get('idempotency-key')
      if (request.method !== 'POST' || !key) return pass()
      if (!byKey.has(key)) byKey.set(key, pass().then(async (response) => ({ status: response.status, text: await response.text() })))
      const { status, text } = await byKey.get(key)!
      return new Response(text, { status, headers: { 'content-type': 'application/json' } })
    },
  })
  const { origin } = outside.url
  const PRICES = 'prices: { input: "3.00", output: "15.00" }'
  t = await createInstallation((text) =>
    (settings = `${withFeatures('models')(text)}models:
  exchangeRates: { EUR: "1.10" }
  connections:
    azure-eu: { kind: azure-openai, address: "${origin}", access: machine, api: chat }
    with-key: { kind: openai-compatible, address: "${origin}/v1", key: { env: OTHER_KEY } }
  areas:
    finance: { main: { connection: azure-eu, model: made-up, ${PRICES} } }
    sales: { main: { connection: with-key, model: made-up, ${PRICES} } }
network: { noProxy: [127.0.0.1] }
`
      .replace('https://sign-in.example.com', `${origin}/issuer`)
      // nobody answers there
      .replace('https://studio.example.com', 'http://127.0.0.1:1')
      .replaceAll('    roles:\n', `    content: { own: [{ name: Odd amounts, words: ['20.77'], then: hide }] }\n    connections:\n      ledgerly: { kind: http, settings: { url: "${origin}/ledgerly", sign_in: none } }\n    roles:\n`)),
  )
  Object.assign(t.env, azure.appEnv, { OTHER_KEY: KEY })
  const program = await t.start({ env: t.env, fetch: undefined, parts: () => [] })
  olga = await addPerson(program, 'Olga', { finance: ['operator'], sales: ['operator'] })
  const ada = await addPerson(program, 'Ada', { finance: ['administrator'], sales: ['administrator'] })
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const area of ['finance', 'sales']) {
    await activeBookings(program, { area, limit: '{ sum_of: "${input.amount}", currency: EUR, max: "900000.00", per: day, for: agent }' })
    expect(await program.runtime.identities.put(area, { kind: 'agent', id: 'refund-booker', package: 'bookings', sponsor: olga.id, until: day, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: ada.id })).not.toMatchObject({ kind: 'refused' })
  }
  await program.stop()
  running = await startProcess(t, settings)
})
afterAll(async () => {
  killAll()
  await t?.drop()
  await outside?.stop(true)
  await bookings?.stop()
  await azure?.close()
})
beforeEach(() => {
  azure.service.fault = 'none'
  azure.identities[0]!.roles = [ROLE]
  questions.azure.length = questions.other.length = 0
  bookings.booked.clear()
  bookings.arrived = 0
})

const call = (method: string, path: string, body?: unknown) => callProgram({ url: running.url } as Program, olga, method, path, body)
async function startRun(invoiceId: string, amount = '10.00', area = 'finance'): Promise<string> {
  const { status, body } = await call('POST', `/api/v1/areas/${area}/workflows/mail/runs`, { package: 'bookings', input: { invoiceId, amount } })
  if (![200, 201].includes(status)) throw new Error(`${status} ${JSON.stringify(body)}`)
  return body.runId
}
const states = async (prefix: string, area = 'finance'): Promise<Record<string, number>> =>
  Object.fromEntries((await t.owner`select r.state, count(*)::int as n from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.area_id = ${area} and c.key like ${`${prefix}-%`} group by 1`).map(({ state, n }: { state: string; n: number }) => [state, n]))
const allAre = (state: string, prefix: string, count: number, ms = 90_000) => until(`${count} runs are ${state}`, async () => ((await states(prefix))[state] ?? 0) === count, ms).catch(async (error: Error) => {
  throw new Error(`${error.message}: ${JSON.stringify(await states(prefix))} ${JSON.stringify(running.lines.filter(({ level }) => level === 'error').slice(-3))}`)
})
const eventsOf = async (area: string, runId: string): Promise<Array<Record<string, any>>> => (await call('GET', `/api/v1/areas/${area}/runs/${runId}/events`)).body.events.map(({ event }: { event: Record<string, any> }) => event)
const failures = async (prefix: string): Promise<number> =>
  (await t.owner`select count(*)::int as n from run_events e join runs r on r.area_id = e.area_id and r.id = e.run_id join cases c on c.area_id = r.area_id and c.id = r.case_id where c.key like ${`${prefix}-%`} and e.type = 'model.failed'`)[0].n

test('without a key anywhere, everything is as with one: the same record, the same rules, limits and costs, and the model does not see what is hidden', async () => {
  const inputs: Array<[string, string]> = [['SAME-1', '10.00'], ['SAME-2', '20.77'], ['SAME-TWICE-3', '30.00'], ['SAME-4', '900001.00']]
  const seen: Record<string, unknown[]> = {}
  for (const area of ['finance', 'sales']) {
    seen[area] = []
    for (const [invoiceId, amount] of inputs) {
      const runId = await startRun(invoiceId, amount, area)
      const stateNow = async (): Promise<string> => (await call('GET', `/api/v1/areas/${area}/runs/${runId}`)).body.state
      await until('the run is over, or asks a person', async () => !['queued', 'running'].includes(await stateNow()) || (await eventsOf(area, runId)).at(-1)?.type === 'approval.asked')
      const events = await eventsOf(area, runId)
      seen[area].push({
        state: await stateNow(),
        types: events.map(({ type }) => type),
        calls: events.filter(({ type }) => type === 'model.called').map(({ usage, cost, costUsd, tools }) => ({ usage, cost, costUsd, tools })),
      })
    }
  }
  expect(seen.finance).toEqual(seen.sales!)
  // each of them really did something else
  expect(new Set(seen.finance!.map((one) => JSON.stringify(one))).size).toBeGreaterThanOrEqual(3)
  expect(JSON.stringify(seen.finance)).toMatch(/action\.done.*approval\.asked/)
  expect(questions.azure.length).toBeGreaterThan(5)
  // each of the two got the question, without the amount that the area hides
  for (const asked of Object.values(questions)) {
    expect(asked.join('')).toContain('SAME-2')
    expect(asked.join('')).not.toContain('20.77')
  }
  expect(azure.service.asked.every(({ path }) => path.startsWith('/msi/token?'))).toBe(true)
})

test(`${RUNS} runs while each token holds 4 seconds: none of their requests fails, and the identity service is asked for few of them`, async () => {
  const before = azure.given.length
  const began = performance.now()
  for (let at = 0; at < RUNS; at += 10) {
    await Promise.all(Array.from({ length: Math.min(10, RUNS - at) }, (_, i) => startRun(`LIFE-${at + i}`)))
    await Bun.sleep(1_000)
  }
  await allAre('done', 'LIFE', RUNS)
  const seconds = (performance.now() - began) / 1000
  expect(await failures('LIFE')).toBe(0)
  expect(questions.azure).toHaveLength(RUNS * 2)
  expect(bookings.arrived).toBe(RUNS)
  const given = azure.given.length - before
  console.log(`${RUNS} runs in ${seconds.toFixed(1)} seconds with ${given} tokens, and no request failed.`)
  expect(given).toBeLessThan(seconds / 2)
})

test(`the identity service is away for ${AWAY_MS / 1000} seconds, longer than a token holds: runs wait and end well by themselves`, async () => {
  azure.service.fault = { status: 429 }
  // the token of before ends
  await Bun.sleep(4_200)
  await Promise.all(Array.from({ length: 10 }, (_, i) => startRun(`AWAY-${i}`)))
  await Bun.sleep(AWAY_MS)
  expect((await states('AWAY')).done ?? 0).toBe(0)
  expect(await states('AWAY')).not.toHaveProperty('failed')
  azure.service.fault = 'none'
  await allAre('done', 'AWAY', 10)
  expect(bookings.arrived).toBe(10)
})

test('the role is missing: one sentence for the operators names it, and after somebody has given it the run goes on by itself', async () => {
  azure.identities[0]!.roles = ['Reader']
  await startRun('ROLE-1')
  await until('the operators are told', async () => (await call('GET', `${FINANCE}/troubles`)).body.troubles.some(({ code }: { code: string }) => code === 'model.not_allowed'))
  const { troubles } = (await call('GET', `${FINANCE}/troubles`)).body
  const sentence = 'The identity "loan-agents" lacks the role "Cognitive Services OpenAI User" on the resource at 127.0.0.1, so the model "made-up" of the connection "azure-eu" does not answer: give it that role in Azure, which holds after up to 5 minutes.'
  expect(troubles.filter(({ code }: { code: string }) => code === 'model.not_allowed')).toMatchObject([{ message: sentence, about: { connection: 'azure-eu', model: 'made-up' } }])
  expect(await states('ROLE')).toEqual({ running: 1 })
  azure.identities[0]!.roles = [ROLE]
  await allAre('done', 'ROLE', 1)
})

test(`killed ${KILLS} times in the middle: nothing is lost, and no refund is booked twice`, async () => {
  const count = 50
  const waiting = Array.from({ length: count }, (_, i) => `KILL-${i}`)
  let met = 0
  for (let kill = 0; kill < KILLS; kill++) {
    const starting = waiting.splice(0, Math.ceil(count / KILLS)).map((one) => startRun(one).catch(() => waiting.push(one)))
    await Bun.sleep(Math.random() * 700)
    const { running: atWork = 0, queued = 0 } = await states('KILL')
    if (atWork + queued > 0) met++
    await killProcess(running)
    await Promise.all(starting)
    running = await startProcess(t, settings)
  }
  await Promise.all(waiting.map((one) => startRun(one)))
  await allAre('done', 'KILL', count, 120_000)
  console.log(`${KILLS} kills, ${met} of them with runs at work.`)
  expect([bookings.booked.size, bookings.arrived]).toEqual([count, count])
})

test('no token and no key is in a line of the log or in the database', async () => {
  expect(azure.given.length).toBeGreaterThan(5)
  const tables = await t.owner`select table_schema as s, table_name as n from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')`
  const rows: string[] = [JSON.stringify(t.lines), JSON.stringify(running.lines)]
  for (const { s, n } of tables) rows.push(JSON.stringify(await t.owner.unsafe(`select row_to_json(one)::text as row from "${s}"."${n}" one`)))
  const all = rows.join('\n')
  expect(all).toContain('LIFE-1')
  // the middle of a token is what it says, and the last part is its signature
  for (const secret of [KEY, ...azure.given, ...azure.given.map((token) => token.split('.')[1]!)]) expect(all.includes(secret)).toBe(false)
})

test('without the part "models" of the area, the start says what is off', async () => {
  const off = (): unknown => t.settings((text) => text.replaceAll('features: [models]', 'features: []'))
  expect(off).toThrow('models.areas.finance.main.connection (line 46): is "azure-eu", which has a sign-in without a key, a new part of the models, which is off in this area. Write "features: [models]" in "areas.finance" to switch it on')
})
