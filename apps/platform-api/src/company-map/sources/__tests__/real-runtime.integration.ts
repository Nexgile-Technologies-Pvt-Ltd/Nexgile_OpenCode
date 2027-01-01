/**
 * CMP-3 (#2435) with the real program: `apps/agent-runtime` with real databases behind it tells platform-api of them over the signed link, and the list of sources knows which of
 * them Cowork has too. Everything that arrives from it is kept and searched for what must not leave the company.
 * from-runtime.integration.ts has what a Runtime never says by itself.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { lookup } from 'node:dns/promises'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { hostname } from 'node:os'
import { StudioRuntimeMade } from '@nexgile/platform-client'
import { addPerson, call, type TestCaller } from '../../../../../agent-runtime/src/__tests__/callers.ts'
import { createInstallation, type TestInstallation } from '../../../../../agent-runtime/src/__tests__/test-program.ts'
import { readStudioCommand, studioCommand } from '../../../../../agent-runtime/src/studio-command.ts'
import type { Program } from '../../../../../agent-runtime/src/program.ts'
import { openShop, PASSWORD } from '../../../data-connections/__tests__/data-world.ts'
import { type SourcesWorld, sourcesWorld } from './sources-world.ts'

setDefaultTimeout(120_000)

/** A way to the database of a test that can be cut. Its name is the one of this machine: `127.0.0.1` means another one on each, so it is no mark. */
const HOST = hostname()
async function wayTo(to: { host: string; port: number }) {
  const open = new Set<Socket>()
  let server: Server | null = null
  let port = 0
  /** Each time that somebody began to sign in there, with what they said. */
  const began: string[] = []
  const { address } = await lookup(HOST)
  const begin = () => new Promise<void>((done, fail) => {
    server = createServer((near) => {
      const far = connect(to)
      near.once('data', (data) => began.push(data.toString('latin1')))
      for (const [one, other] of [[near, far], [far, near]] as const) {
        open.add(one)
        one.on('error', () => other.destroy()).on('close', () => { open.delete(one); other.destroy() }).pipe(other)
      }
    }).on('error', fail).listen(port, address, () => { port = (server!.address() as { port: number }).port; done() })
  })
  const cut = async () => {
    const closed = new Promise((done) => server!.close(done))
    for (const one of open) one.destroy()
    await closed
  }
  await begin()
  return { port: () => port, began, begin, cut }
}

/** An account that the database does not take. */
const LOCKED = 'nobody_has_this_account'

let m: SourcesWorld
let shop: Awaited<ReturnType<typeof openShop>>
let way: Awaited<ReturnType<typeof wayTo>>
let server: ReturnType<typeof Bun.serve>
let t: TestInstallation
let program: Program
let id = ''
let olga: TestCaller
/** What came from the Runtime. */
const arrived: string[] = []
const settingsOf = (more: object = {}) => ({ host: HOST, port: way.port(), database: shop.name, user: shop.reader, tls: 'off', ...more })
const tells = (isOn: boolean) => (text: string) => text.replace('tellsSources: true', `tellsSources: ${isOn}`)

beforeAll(async () => {
  ;[m, shop] = await Promise.all([sourcesWorld(), openShop()])
  Object.defineProperty(m.w.clock, 'now', { get: () => Date.now(), set: () => {} })
  const url = new URL(process.env.TEST_DATABASE_URL!)
  way = await wayTo({ host: url.hostname, port: Number(url.port || 5432) })
  server = Bun.serve({
    port: 0, hostname: '127.0.0.1', idleTimeout: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url)
      const body = await request.text()
      arrived.push(`${pathname}\n${body}`)
      return m.w.fetch(`http://api.test${pathname}`, { method: request.method, headers: request.headers, signal: request.signal, ...(body && { body }) })
    },
  })
  const sql = (more: object = {}, secret = 'SHOP') => JSON.stringify({ kind: 'sql', settings: { system: 'postgresql', ...settingsOf(more) }, secret: { env: secret } })
  t = await createInstallation((text) => text
    .replace('    timeZone: Europe/Berlin\n', `    timeZone: Europe/Berlin\n    features: [connections]\n    tellsSources: true\n    connections:\n      shop: ${sql()}\n      locked: ${sql({ database: 'postgres', user: LOCKED }, 'WRONG')}\n      nowhere: ${sql({ host: '127.0.0.1', port: 1 })}\n`)
    .replace('    timeZone: America/New_York\n', `    timeZone: America/New_York\n    features: [connections]\n    connections:\n      kept-back: ${sql()}\n`)
    .replace('https://studio.example.com', String(server.url).replace(/\/$/, '')))
  Object.assign(t.env, { SHOP: PASSWORD, WRONG: 'another-word' })
  program = await start()
  const made = StudioRuntimeMade.parse((await m.w.call(m.P.admin, 'POST', `/api/v1/orgs/${m.A}/studio/runtimes`, { name: 'House in Cologne' })).body)
  id = made.runtime.id
  const said: string[] = []
  await studioCommand(readStudioCommand(['pair', '--code', made.pairing.code])!, t.settings(), { out: () => {}, err: (text) => said.push(text) }, t.env)
  expect(said).toEqual([])
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
}, 120_000)
afterAll(async () => {
  await t?.drop()
  await server?.stop(true)
  await way?.cut()
  await m?.close()
  await shop?.close()
}, 60_000)
const start = (change?: (text: string) => string) => t.start({ env: t.env }, t.settings(change))

const states = async () => Object.fromEntries(((await m.w.t.admin`select area, name, state from studio_runtime_sources where runtime_id = ${id}`) as Array<{ area: string; name: string; state: string }>).map(({ area, name, state }) => [`${area} ${name}`, state]))
/** How long it took, in seconds. */
async function untilSo(what: string, holds: () => Promise<boolean>, withinS: number): Promise<number> {
  const began = performance.now()
  for (;;) {
    const took = (performance.now() - began) / 1_000
    if (await holds()) return took
    if (took > withinS) throw new Error(`${what}: not after ${withinS} s. ${JSON.stringify(await states())}`)
    await Bun.sleep(250)
  }
}

test('the databases of the area that allows it are in the list, the one that Cowork has too is known again, and its tables are there with their keys', async () => {
  await m.connect('Shop', { system: 'postgresql', settings: { host: HOST, port: way.port(), database: shop.name, user: 'another_reader' } })
  await untilSo('all three say how they are', async () => JSON.stringify(Object.entries(await states()).sort()) === JSON.stringify([['finance locked', 'failing'], ['finance nowhere', 'failing'], ['finance shop', 'ready']]), 60)
  const pair = (await m.found()).find(({ name }) => name === 'shop')
  expect(pair).toMatchObject({ runtime: { name: 'House in Cologne', area: 'finance' }, state: 'ready', fits: { side: { kind: 'source', key: 'shop' } } })
  // the one of the same machine and another database, and the one at an address that each machine has, fit nothing
  expect((await m.found()).filter(({ fits }) => fits !== null).length).toBe(1)

  await untilSo('the tables are there', async () => ((await m.w.t.admin`select contents_digest from studio_runtime_sources where runtime_id = ${id} and name = 'shop'`) as Array<{ contents_digest: string | null }>)[0]?.contents_digest != null, 60)
  const tables = (await m.w.t.admin`select schema_name as schema, name, kind, about, primary_key as key, jsonb_array_length(columns) as columns from studio_runtime_source_tables where runtime_id = ${id} order by 1, 2`) as Array<Record<string, unknown>>
  expect(tables.map(({ schema, name }) => `${schema}.${name}`)).toEqual(['hr.people', 'sales.big', 'sales.contact_list', 'sales.customers', 'sales.orders', 'sales.totals'])
  expect(tables.find(({ name }) => name === 'orders')).toMatchObject({ kind: 'table', about: 'One row for each order. Paid ones have a date.', key: ['id'], columns: 6 })
  expect(tables.find(({ name }) => name === 'totals')).toMatchObject({ kind: 'view' })

  const both = await m.join('shop', { kind: 'runtime', runtimeId: id, area: 'finance', connection: 'shop' })
  expect(both.ways.map(({ kind, state }) => [kind, state])).toEqual([['cowork', 'ready'], ['runtime', 'ready']])
})

test('one that goes away says so within a minute, and is there again when it is back; the others are not disturbed', async () => {
  await way.cut()
  const gone = await untilSo('shop is away', async () => (await states())['finance shop'] === 'failing', 60)
  expect((await m.source('shop')).ways.map(({ kind, state }) => [kind, state])).toEqual([['cowork', 'ready'], ['runtime', 'failing']])
  await way.begin()
  const back = await untilSo('shop is back', async () => (await states())['finance shop'] === 'ready', 60)
  console.log(`away after ${gone.toFixed(1)} s, back after ${back.toFixed(1)} s`)
})

test('somebody of the area stops it: that is said, and nobody asks it meanwhile', async () => {
  const { status, body } = await call(program, olga, 'POST', '/api/v1/areas/finance/stops', { covers: 'connection', id: 'shop', form: 'pause', reason: 'It is being moved' })
  expect([status, body.error]).toEqual([201, undefined])
  await untilSo('it is stopped', async () => (await states())['finance shop'] === 'paused', 40)
  expect(JSON.stringify(arrived)).not.toContain('It is being moved')
})

test('an account that the database refused is not tried each half minute, so nobody is locked out', async () => {
  const tries = way.began.filter((said) => said.includes(LOCKED)).length
  const others = way.began.filter((said) => said.includes(shop.reader)).length
  // the first look was more than a minute ago, and the next one is 15 minutes after it
  expect([(await states())['finance locked'], tries > 0 && tries <= 2, others > 0]).toEqual(['failing', true, true])
})

test('the area does not allow it any more: its databases are gone from the list, and the source says why it cannot be asked there', async () => {
  await program.stop()
  program = await start(tells(false))
  await untilSo('they are gone', async () => Object.keys(await states()).length === 0, 60)
  expect((await m.source('shop')).ways.map(({ kind, state }) => [kind, state])).toEqual([['cowork', 'ready'], ['runtime', 'off']])
})

test('no address, no account, no password, no word of an error and no row left the company, and nothing of the area that said no', async () => {
  const all = arrived.join('\n')
  const told = arrived.filter((one) => /^\S+\/source/.test(one)).join('\n')
  expect(told).toContain('contact_list')
  for (const word of [PASSWORD, 'another-word', shop.reader, LOCKED, shop.name, `"${HOST}"`, `${way.port()}`, 'kept-back', 'Hidden Person', 'Customer 1', 'password authentication', 'ECONNREFUSED']) expect([word, (word === `${way.port()}` ? told : all).includes(word)]).toEqual([word, false])
  expect(JSON.stringify(t.lines)).not.toContain(PASSWORD)
})
