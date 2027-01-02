/**
 * An account at a maker of models that takes only so many questions in a minute (#2215), in the real program, as a process of its own: many cases begin at once, all of them end well,
 * nobody counts a question that was refused as a model that is away, the page of a run says what it waits for, and a program that is killed in the middle goes on.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { madeUpPart } from '@nexgile/agent-runtime/releases/testing'
import { readPackage } from '@nexgile/agent-spec/files'
import type { Program } from '../program.ts'
import { bookingFiles, type OutsideOfBookings, startOutsideOfBookings } from './agent-things.ts'
import { addPerson, call as callProgram, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(120_000)
const AREA = '/api/v1/areas/finance'
/** Ten questions in a second, and twenty of them at once. */
const [PER_SECOND, AT_ONCE] = [10, 20]

let left = AT_ONCE
let at = performance.now()
const account = { taken: 0, refused: 0, isShut: false }
/** As the makers write it down: a bucket that fills evenly. */
function takes(): number | null {
  const now = performance.now()
  left = Math.min(AT_ONCE, left + ((now - at) / 1000) * PER_SECOND)
  at = now
  if (left >= 1 && !account.isShut) {
    left--
    account.taken++
    return null
  }
  account.refused++
  return account.isShut ? 30 : 1
}

let settings = ''
let bookings: OutsideOfBookings
let maker: Bun.Server<undefined>
let t: TestInstallation
let olga: TestCaller
let running: OwnProcess

beforeAll(async () => {
  bookings = startOutsideOfBookings()
  maker = Bun.serve({
    port: 0, hostname: '127.0.0.1', idleTimeout: 60,
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      const { origin } = maker.url
      if (pathname.startsWith('/issuer')) return Response.json({ issuer: `${origin}/issuer`, authorization_endpoint: `${origin}/issuer/authorize`, token_endpoint: `${origin}/issuer/token`, jwks_uri: `${origin}/issuer/keys` })
      const body = request.method === 'GET' ? null : await request.text()
      if (pathname.startsWith('/maker/')) {
        const seconds = takes()
        if (seconds !== null) return Response.json({ error: { message: 'Rate limit reached for requests', type: 'requests', code: 'rate_limit_exceeded' } }, { status: 429, headers: { 'retry-after': String(seconds) } })
        return fetch(`${bookings.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
      }
      return fetch(`${bookings.origin}${pathname}${search}`, { method: request.method, headers: { 'content-type': 'application/json', ...(request.headers.get('idempotency-key') && { 'idempotency-key': request.headers.get('idempotency-key')! }) }, body })
    },
  })
  const { origin } = maker.url
  t = await createInstallation((text) =>
    (settings = `${withFeatures('models')(text)}models:\n  exchangeRates: { EUR: "1.10" }\n  connections:\n    maker: { kind: openai-compatible, address: "${origin}/maker/v1", key: none }\n  areas:\n    finance:\n      main: { connection: maker, model: large, prices: { input: "3.00", output: "15.00" } }\nnetwork: { noProxy: [127.0.0.1] }\n`
      .replace('https://sign-in.example.com', `${origin}/issuer`)
      .replace('https://studio.example.com', 'http://127.0.0.1:1')
      .replaceAll('    roles:\n', `    connections:\n      ledgerly: { kind: http, settings: { url: "${origin}/ledgerly", sign_in: none } }\n    roles:\n`)),
  )
  const program = await t.start({ env: t.env, fetch: undefined, parts: () => [] })
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  const ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  const files = bookingFiles({ name: 'bookings', limit: '{ sum_of: "${input.amount}", currency: EUR, max: "900000.00", per: day, for: agent }' })
  const read = readPackage(files)
  if (!read.ok) throw new Error('The package is broken')
  const part = madeUpPart(read.package.model, { main: 'large' }, new Date(), { models: { main: { name: 'large', version: null, values: { thinking: 'off' as const } } } })
  const releaseId = await installedRelease(program, { files, tested: { parts: [part] } })
  expect(await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'New' })).toMatchObject({ kind: 'active' })
  const lastDay = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  expect(await program.runtime.identities.put('finance', { kind: 'agent', id: 'refund-booker', package: 'bookings', sponsor: olga.id, until: lastDay, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: ada.id })).not.toMatchObject({ kind: 'refused' })
  await program.stop()
  running = await startProcess(t, settings)
})
afterAll(async () => {
  killAll()
  await t?.drop()
  await maker?.stop(true)
  await bookings?.stop()
})
beforeEach(() => {
  Object.assign(account, { taken: 0, refused: 0, isShut: false })
  bookings.booked.clear()
  bookings.arrived = 0
})

const call = (method: string, path: string, body?: unknown) => callProgram({ url: running.url } as Program, olga, method, `${AREA}${path}`, body)
async function startRun(invoiceId: string): Promise<string> {
  const { status, body } = await call('POST', '/workflows/mail/runs', { package: 'bookings', input: { invoiceId, amount: '10.00' } })
  if (![200, 201].includes(status)) throw new Error(`${status} ${JSON.stringify(body)}`)
  return body.runId
}
const states = async (prefix: string): Promise<Record<string, number>> =>
  Object.fromEntries((await t.owner`select r.state, count(*)::int as n from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where c.key like ${`${prefix}-%`} group by 1`).map(({ state, n }: { state: string; n: number }) => [state, n]))
const allDone = (prefix: string, count: number) => until(`${count} runs are done`, async () => ((await states(prefix)).done ?? 0) === count, 90_000).catch(async (error: Error) => {
  throw new Error(`${error.message}: ${JSON.stringify(await states(prefix))} ${JSON.stringify(account)}`)
})
const start = (prefix: string, count: number) => Promise.all(Array.from({ length: count }, (_, index) => startRun(`${prefix}-${index}`)))

test('80 cases at once: all end well in about the time that the account needs, and nothing says that the model is away', async () => {
  const began = performance.now()
  await start('MANY', 80)
  await allDone('MANY', 80)
  const seconds = (performance.now() - began) / 1000
  console.log(`80 cases with two questions each in ${seconds.toFixed(1)} s. The account needs ${(160 - AT_ONCE) / PER_SECOND} s. ${account.refused} questions were refused`)
  expect(account.taken).toBe(160)
  expect(bookings.booked.size).toBe(80)
  expect(seconds).toBeLessThan(60)
  expect([...(await t.owner`select code from troubles where code like 'model.%'`)]).toHaveLength(0)
  const { roles } = (await call('GET', '/models')).body
  expect(roles[0].models[0]).toMatchObject({ model: 'large', away: null })
})

test('the page of a run says that it waits for its turn, and since when. With the next minute of the account it goes on', async () => {
  await start('WAIT', 5)
  await allDone('WAIT', 5)
  // somebody else uses the account, and it takes nothing for half a minute
  account.isShut = true
  const ids = await start('SHUT', 12)
  const waits = async () => (await Promise.all(ids.map(async (id) => (await call('GET', `/runs/${id}`)).body.waitsFor))).flat() as Array<{ about: string; id: string; since: string; name: null; until: null }>
  await until('some wait for their turn', async () => (await waits()).filter(({ about }) => about === 'model').length > 2, 20_000)
  const [one] = (await waits()).filter(({ about }) => about === 'model')
  expect(one).toMatchObject({ about: 'model', role: null, people: [], name: null, key: null, until: null, pages: null })
  // and of nothing else, such as a time at which somebody has to do something
  expect((await waits()).filter(({ about }) => about !== 'model')).toEqual([])
  expect(one!.id).toContain('/model-1')
  expect(Math.abs(Date.parse(one!.since) - Date.now())).toBeLessThan(60_000)
  const { runs } = (await call('GET', '/runs?limit=20')).body
  expect(runs.filter(({ waitsFor }: { waitsFor: Array<{ about: string }> }) => waitsFor.some(({ about }) => about === 'model')).length).toBeGreaterThan(2)
  account.isShut = false
  await allDone('SHUT', 12)
  expect(await waits()).toEqual([])
  expect(bookings.booked.size).toBe(17)
})

test('killed while many wait for their turn: the next program goes on, and no refund is booked twice', async () => {
  // with no answer at all, the model would count as one that is away
  await start('BEFORE', 1)
  await allDone('BEFORE', 1)
  account.isShut = true
  const ids = await start('KILL', 40)
  const waiting = async () => (await t.owner`select count(distinct run_id)::int as n from agent_engine.waits where signal_name like ${'line:%'} and outcome is null and run_id in ${t.owner(ids)}`)[0].n as number
  await until('many wait for their turn', async () => (await waiting()) > 10, 20_000)
  await killProcess(running)
  account.isShut = false
  running = await startProcess(t, settings)
  await allDone('KILL', 40)
  expect(bookings.booked.size).toBe(41)
})
