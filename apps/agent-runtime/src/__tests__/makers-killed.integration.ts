/**
 * The makers of models that are ready to choose (BLD-1, #2200) in the real program, as a process of its own: with each of the eleven an agent works under the same
 * rules, limits, approvals and content checks, and leaves the same record. Then the program is killed again and again in the middle, and each time it comes back with
 * another maker, while they fail in their own words. The copies refuse what the real ones refuse, such as a call of Gemini without its signature.
 * `KILLS=50 AWAY_MS=30000` say how much.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { madeUpPart } from '@nexgile/agent-runtime/releases/testing'
import { goodAtItsTest, type MadeUpMakers, madeUpModelsOf, startMakers } from '@nexgile/agent-runtime/testing'
import { readPackage } from '@nexgile/agent-spec/files'
import { MAKER_IDS, type MakerId, makerOf } from '@nexgile/agent-spec/model-makers'
import type { Program } from '../program.ts'
import { bookingFiles, type OutsideOfBookings, startOutsideOfBookings } from './agent-things.ts'
import { cable } from './cable.ts'
import { addPerson, call as callProgram, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

const KILLS = Number(process.env.KILLS ?? 6)
const AWAY_MS = Number(process.env.AWAY_MS ?? 3_000)
setDefaultTimeout(300_000 + KILLS * 15_000 + AWAY_MS)

const FINANCE = '/api/v1/areas/finance'
const LIMIT = '{ sum_of: "${input.amount}", currency: EUR, max: "900000.00", per: day, for: agent }'
/** The dearest ones of these two could cost more than the step may: a call that breaks off counts as the most that it can cost. */
const CHEAPER: Partial<Record<MakerId, string>> = { 'google-gemini': 'gemini-3.5-flash-lite', xai: 'grok-4.3' }
const modelOf = (maker: MakerId) => CHEAPER[maker] ?? madeUpModelsOf(maker)[0]!
/** Hugging Face says its prices to whoever connects it, and Nvidia has none for its tries. */
const PRICES: Partial<Record<MakerId, { input: string; output: string }>> = { 'hugging-face': { input: '0.33', output: '0.71' }, 'nvidia-nim': { input: '0', output: '0' } }
const envOf = (maker: MakerId) => `KEY_OF_${maker.toUpperCase().replaceAll('-', '_')}`

let makers: MadeUpMakers
let bookings: OutsideOfBookings
let outside: Bun.Server<undefined>
let t: TestInstallation
let olga: TestCaller
let running: OwnProcess
/** What the program runs with now, and what stands in its settings beside the makers. */
let settingsWith: (main: MakerId, next?: MakerId) => string
/** Requests for a refund, by their `Idempotency-Key`: whoever asks once more with the same key gets the same, and nothing is booked again. */
const byKey = new Map<string, Promise<{ status: number; text: string }>>()

beforeAll(async () => {
  makers = await startMakers()
  bookings = startOutsideOfBookings()
  outside = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 60,
    async fetch(request) {
      const { pathname, search, origin } = new URL(request.url)
      if (pathname.startsWith('/issuer')) return Response.json({ issuer: `${origin}/issuer`, authorization_endpoint: `${origin}/issuer/authorize`, token_endpoint: `${origin}/issuer/token`, jwks_uri: `${origin}/issuer/keys` })
      const body = request.method === 'GET' ? null : await request.text()
      const pass = () => fetch(`${bookings.origin}${pathname}${search}`, { method: request.method, headers: { 'content-type': 'application/json' }, body })
      if (request.method !== 'POST') return pass()
      const key = request.headers.get('idempotency-key')
      if (!key) return Response.json({ error: 'A refund needs an Idempotency-Key.' }, { status: 400 })
      if (!byKey.has(key)) byKey.set(key, pass().then(async (response) => ({ status: response.status, text: await response.text() })))
      const { status, text } = await byKey.get(key)!
      return new Response(text, { status, headers: { 'content-type': 'application/json' } })
    },
  })
  const { origin } = outside.url
  const choice = (maker: MakerId) => `connection: ${maker}, model: "${modelOf(maker)}"${PRICES[maker] ? `, prices: ${JSON.stringify(PRICES[maker])}` : ''}`
  const connections = MAKER_IDS.map((maker) => `    ${maker}: { ${makerOf(maker).kind === 'google-gemini' ? 'kind: google-gemini' : `kind: openai-compatible, maker: ${maker}`}, address: "${makers.addressOf(maker)}", key: { env: ${envOf(maker)} } }\n`).join('')
  let base = ''
  settingsWith = (main, next) => `${base}models:\n  exchangeRates: { EUR: "1.10" }\n  connections:\n${connections}  areas:\n    finance:\n      main: { ${choice(main)}${next ? `, next: [{ ${choice(next)} }]` : ''} }\nnetwork: { noProxy: [127.0.0.1] }\n`
  t = await createInstallation((text) => {
    base = withFeatures('models')(text)
      .replace('https://sign-in.example.com', `${origin}/issuer`)
      // nobody answers there
      .replace('https://studio.example.com', 'http://127.0.0.1:1')
      .replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    content: { own: [{ name: Odd amounts, words: ['20.77'], then: hide }] }\n    connections:\n      ledgerly: { kind: http, settings: { url: "${origin}/ledgerly", sign_in: none } }\n    roles:\n      administrator: { people: [owner@acme.test] }\n`)
    return settingsWith('google-gemini')
  })
  for (const maker of MAKER_IDS) t.env[envOf(maker)] = makers.keyOf(maker)
  // what an administrator does once, in a program that ends before the first run begins
  const program = await t.start({ env: t.env, fetch: undefined, parts: () => [] })
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  const ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  const files = bookingFiles({ limit: LIMIT })
  const read = readPackage(files)
  if (!read.ok) throw new Error('The package is broken')
  const names = [...new Set(MAKER_IDS.map(modelOf))]
  const parts = names.map((name, index) => madeUpPart(read.package.model, { main: name }, new Date(), index === 0 ? {} : { reserveFor: 'main' }))
  const releaseId = await installedRelease(program, { files, tested: { parts } })
  expect(await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'New' })).toMatchObject({ kind: 'active' })
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  expect(await program.runtime.identities.put('finance', { kind: 'agent', id: 'refund-booker', package: 'bookings', sponsor: olga.id, until: day, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: ada.id })).not.toMatchObject({ kind: 'refused' })
  await program.stop()
  // the next maker of a list steps in only when somebody has tested it
  running = await startProcess(t, settingsWith('google-gemini'))
  makers.otherwise = goodAtItsTest
  for (const maker of MAKER_IDS) {
    const { body } = await callProgram({ url: running.url } as Program, ada, 'POST', `${FINANCE}/models/test`, { connection: maker, model: modelOf(maker), ...(PRICES[maker] && { prices: PRICES[maker] }) })
    expect(body).toMatchObject({ state: 'over', test: { problem: null } })
  }
  await killProcess(running, 'SIGTERM')
})
afterAll(async () => {
  killAll()
  await t?.drop()
  await outside?.stop(true)
  await bookings?.stop()
  await makers?.close()
})
beforeEach(() => {
  // a model that books what it is told, twice at once for an invoice with TWICE in its number, and that needs a moment, so that a kill meets one that is at work
  makers.otherwise = (asked) => {
    const test = goodAtItsTest(asked)
    if (test) return test
    const waitsMs = 20 + Math.random() * 60
    const { messages } = asked.chat
    if (messages.some(({ role }) => role === 'tool')) return { text: '{"booked":true}', waitsMs }
    const said = JSON.stringify(messages)
    const [invoiceId, amount] = [/invoiceId\W+([\w-]+)/, /amount\W+([\d.]+)/].map((field) => field.exec(said)?.[1])
    const one = { name: 'book-refund', input: { invoiceId, amount } }
    return { thinks: `The invoice is ${invoiceId}.`, calls: invoiceId?.includes('TWICE') ? [one, one] : [one], waitsMs }
  }
  makers.seen.length = makers.refused.length = 0
  bookings.booked.clear()
  bookings.arrived = 0
})

const call = (method: string, path: string, body?: unknown) => callProgram({ url: running.url } as Program, olga, method, path, body)
/** Of a run that somebody has started already, the same comes back. */
async function startRun(invoiceId: string, amount = '10.00'): Promise<string> {
  const { status, body } = await call('POST', `${FINANCE}/workflows/mail/runs`, { package: 'bookings', input: { invoiceId, amount } })
  if (![200, 201].includes(status)) throw new Error(`${status} ${JSON.stringify(body)}`)
  return body.runId
}
const states = async (prefix: string): Promise<Record<string, number>> =>
  Object.fromEntries((await t.owner`select r.state, count(*)::int as n from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where c.key like ${`${prefix}-%`} group by 1`).map(({ state, n }: { state: string; n: number }) => [state, n]))
const allDone = (prefix: string, count: number, ms = 90_000) => until(`${count} runs are done`, async () => ((await states(prefix)).done ?? 0) === count, ms).catch(async (error: Error) => {
  throw new Error(`${error.message}: ${JSON.stringify(await states(prefix))} ${JSON.stringify(makers.refused.slice(-3))} ${JSON.stringify(running.lines.filter(({ level }) => level === 'error').slice(-3))}`)
})
const eventsOf = async (runId: string): Promise<Array<Record<string, any>>> => (await call('GET', `${FINANCE}/runs/${runId}/events`)).body.events.map(({ event }: { event: Record<string, any> }) => event)
/** Each refund once, and in the record of each run one call of the tool that did it. */
async function expectBookedOnce(prefix: string, count: number): Promise<void> {
  expect([bookings.booked.size, bookings.arrived]).toEqual([count, count])
  const [{ n }] = await t.owner`select count(*)::int as n from (select r.id from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id join run_events e on e.area_id = r.area_id and e.run_id = r.id where c.key like ${`${prefix}-%`} and e.type = 'action.done' group by r.id having count(*) = 1) one`
  expect(n).toBe(count)
}

test('an agent works with each of the eleven under the same rules, limits, approvals and content checks, and leaves the same record', async () => {
  const seen = {} as Record<MakerId, unknown[]>
  for (const maker of MAKER_IDS) {
    running = await startProcess(t, settingsWith(maker))
    seen[maker] = []
    for (const [name, amount] of [['ONE', '10.00'], ['HIDDEN', '20.77'], ['TWICE', '30.00'], ['MUCH', '900001.00']] as const) {
      const runId = await startRun(`SAME-${maker}-${name}`, amount)
      const stateNow = async (): Promise<string> => (await call('GET', `${FINANCE}/runs/${runId}`)).body.state
      await until(`the run ${name} of ${maker} is over, or asks a person`, async () => !['queued', 'running'].includes(await stateNow()) || (await eventsOf(runId)).at(-1)?.type === 'approval.asked')
      const events = await eventsOf(runId)
      const calls = events.filter(({ type }) => type === 'model.called')
      expect(calls.filter(({ failure }) => failure !== null).map(({ failure }) => [maker, name, failure, makers.refused])).toEqual([])
      expect(calls.every(({ usage, costUsd }) => usage.input > 0 && usage.output > 0 && typeof costUsd === 'string')).toBe(true)
      seen[maker].push({ name, state: await stateNow(), types: events.map(({ type }) => type), tools: calls.map(({ tools }) => tools) })
    }
    const asked = makers.seen.filter((one) => one.maker === maker).map(({ body }) => JSON.stringify(body)).join('')
    expect(asked).toContain(`SAME-${maker}-HIDDEN`)
    // the area hides this amount, whoever is asked
    expect(asked).not.toContain('20.77')
    await killProcess(running, 'SIGTERM')
  }
  expect(makers.refused).toEqual([])
  const [first, ...others] = MAKER_IDS.map((maker) => seen[maker])
  for (const other of others) expect(other).toEqual(first!)
  const [one, , , much] = first as Array<{ state: string; types: string[] }>
  expect(one).toMatchObject({ state: 'done' })
  expect(one!.types).toContain('action.done')
  // over the limit nothing is booked before a person has said yes
  expect(much!.types.at(-1)).toBe('approval.asked')
  expect([...bookings.booked.keys()].filter((id) => id.endsWith('MUCH'))).toEqual([])
})

test(`killed ${KILLS} times in the middle, and each time another maker goes on: nothing is lost, and no refund is booked twice`, async () => {
  const count = 50
  const waiting = Array.from({ length: count }, (_, i) => `KILL-${i}`)
  const makersOf = (at: number) => [MAKER_IDS[at % MAKER_IDS.length]!, MAKER_IDS[(at + 1) % MAKER_IDS.length]!] as const
  running = await startProcess(t, settingsWith(...makersOf(0)))
  let met = 0
  for (let kill = 0; kill < KILLS; kill++) {
    makers.plan(makersOf(kill)[0], (['overloaded', 'broken', 'limit', 'error_in_stream'] as const)[kill % 4]!)
    const starting = waiting.splice(0, Math.ceil(count / KILLS)).map((one) => startRun(one).catch(() => waiting.push(one)))
    await Bun.sleep(Math.random() * 700)
    const { running: atWork = 0, queued = 0 } = await states('KILL')
    if (atWork + queued > 0) met++
    await killProcess(running)
    await Promise.all(starting)
    running = await startProcess(t, settingsWith(...makersOf(kill + 1)))
  }
  await Promise.all(waiting.map((one) => startRun(one)))
  // a program that was killed while it tried a model again leaves it to nobody for two minutes
  await allDone('KILL', count, 240_000)
  const answered = await t.owner`select e.details->'model'->>'connection' as connection, count(*)::int as n from run_events e join runs r on r.area_id = e.area_id and r.id = e.run_id join cases c on c.area_id = r.area_id and c.id = r.case_id where c.key like 'KILL-%' and e.type = 'model.called' group by 1`
  console.log(`${KILLS} kills, ${met} of them with runs at work. ${answered.length} makers have answered: ${answered.map(({ connection, n }: { connection: string; n: number }) => `${connection} ${n}`).join(', ')}.`)
  await expectBookedOnce('KILL', count)
  // a call that one maker began and another one ends is written as that one wants it
  expect(makers.refused).toEqual([])
})

test(`the database is away for ${AWAY_MS / 1000} seconds while Gemini answers: the same program goes on by itself, and nothing happens twice`, async () => {
  await killProcess(running, 'SIGTERM')
  const way = await cable(t.env.DB_URL!)
  try {
    running = await startProcess({ ...t, env: { ...t.env, DB_URL: way.through(t.env.DB_URL!), DB_OWNER_URL: way.through(t.env.DB_OWNER_URL!) } }, settingsWith('google-gemini'))
    await Promise.all(Array.from({ length: 20 }, (_, i) => startRun(`CUT-${i}`)))
    await until('Gemini is at work', () => makers.seen.length > 5)
    way.cut()
    await Bun.sleep(AWAY_MS)
    way.mend()
    await allDone('CUT', 20, 120_000)
    await expectBookedOnce('CUT', 20)
    expect(running.child.exitCode).toBeNull()
  } finally {
    await killProcess(running, 'SIGTERM')
    way.close()
  }
})

test('no key is in a line of the log or in the database', async () => {
  const tables = await t.owner`select table_schema as s, table_name as n from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')`
  const rows: string[] = [JSON.stringify(t.lines), JSON.stringify(running.lines)]
  for (const { s, n } of tables) rows.push(JSON.stringify(await t.owner.unsafe(`select row_to_json(one)::text as row from "${s}"."${n}" one`)))
  const all = rows.join('\n')
  expect(all).toContain('KILL-1')
  for (const maker of MAKER_IDS) expect(all.includes(makers.keyOf(maker))).toBe(false)
})
