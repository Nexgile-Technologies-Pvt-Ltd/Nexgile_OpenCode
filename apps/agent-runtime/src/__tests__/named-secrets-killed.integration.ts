/**
 * Secrets with a name while calls are open (TOL-1, #2150): they are renewed over and over while two copies of the program read orders with them, and the real
 * program, as a process of its own, is killed again and again in the middle of making, renewing, moving and deleting them. No call fails for it, nothing is done
 * twice, nothing is lost, and none of the values is ever to be read anywhere.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { madeUpVault, type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { startReceiver, type TestReceiver } from '@nexgile/agent-runtime/telemetry/testing'
import type { PartsBase, Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { type KeyedSystem, order, startKeyedSystem } from './keyed-system.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(600_000)

const CALLS = Number(process.env.CALLS ?? 5_000)
/** How often the program is killed. The numbers of the plan are for 50 (`KILLS=50`). */
const KILLS = Number(process.env.KILLS ?? 4)
/** How long the database is away. Tried once with 30 seconds too. */
const AWAY_MS = Number(process.env.AWAY_MS ?? 3_000)
/** Three with one secret of the Runtime, and one with a secret that lies in the key service. */
const SHOPS = ['shop-orders', 'shop-returns', 'shop-parts', 'shop-vault']
let shop: KeyedSystem
let vault: ReturnType<typeof madeUpVault>
/** The systems of the customer that get the record, the traces, the numbers and the log. */
let collector: TestReceiver
let t: TestInstallation
/** Two copies that are never killed: they read the orders. */
let copies: Program[]
let ada: TestCaller
let max: TestCaller
let settings = ''
let line: Proxy
/** The program that runs now. Null: it was killed, and the next one is not there yet. */
let now: OwnProcess | null = null
/** Every value that was ever given, and everything that was ever answered. */
const values: string[] = []
const answers: string[] = []
const newValue = (what: string): string => {
  const value = `${what}-${values.length}-${crypto.randomUUID()}`
  values.push(value)
  shop.accepts.add(value)
  return value
}
const why = { reason: 'For the shop' }

beforeAll(async () => {
  shop = startKeyedSystem({ delayMs: 20 })
  vault = madeUpVault()
  await vault.service.open()
  collector = startReceiver()
  t = await createInstallation((text) => (settings = withFeatures('connections', 'settings')(text)
    .replace(/^( {2}finance:\n)/m, `$1    connectionHosts: [127.0.0.1]\n    secretPlaces: { vault: ['kv/finance/*'] }\n`)
    .replace(/^areas:\n/m, `secrets:\n  vault: { address: '${vault.service.url}', access: { token: { env: VAULT_TOKEN } } }\ntelemetry:\n  record: { url: '${collector.url}' }\n  openTelemetry: { url: '${collector.url}' }\nareas:\n`)
    .replace('https://sign-in.example.com', 'http://127.0.0.1:1').replace('https://studio.example.com', 'http://127.0.0.1:1')))
  t.env.VAULT_TOKEN = 't-root'
  // without agents: one process can have the engine only once
  const own = { parts: ({ areaSettingsPart, actions }: PartsBase) => [areaSettingsPart, actions], fetch: undefined, env: { ...t.env } }
  copies = [await t.start(own), await t.start(own)]
  ada = await addPerson(copies[0]!, 'Ada', { finance: ['administrator'] })
  max = await addPerson(copies[0]!, 'Max', { finance: ['administrator'] })
  const database = new URL(t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  t.env.DB_URL = database.href
  now = await startProcess(t, settings)

  expect(await ask('POST', '/secrets', { name: 'supplier-key', value: newValue('stored'), ...why })).toMatchObject({ status: 201 })
  vault.secrets['finance/shop'] = { key: newValue('vault') }
  expect(await ask('POST', '/secrets', { name: 'vault-key', place: { vault: 'kv/finance/shop#key' }, ...why })).toMatchObject({ status: 201 })
  for (const name of SHOPS) expect(await connect(name, { secret: { token: newValue('own') } })).toMatchObject({ status: 200 })
  for (const name of SHOPS) expect(await ask('POST', `/secrets/${name === 'shop-vault' ? 'vault-key' : 'supplier-key'}/use`, { place: `connections.${name}`, ...why })).toMatchObject({ status: 200 })
  // nobody here has seen what lies in the key service, so a second person looks at where it goes
  const [proposal] = (await ask('GET', '/settings/proposals', undefined, max)).proposals
  expect(await ask('POST', `/settings/proposals/${proposal.id}/approve`, { digest: proposal.digest }, max)).toMatchObject({ status: 200 })
  await known(...SHOPS)
  // from now on the shop knows only the two that the area shares
  for (const one of values) if (one.startsWith('own')) shop.accepts.delete(one)
  await known(...SHOPS)
}, 90_000)
afterAll(async () => {
  killAll()
  await line?.close()
  await t?.drop()
  await Promise.all([shop?.stop(), vault?.service.close(), collector?.stop()])
}, 60_000)

/** Asks as a pipeline does: the same request with the same key, until somebody answers it. */
async function ask(method: string, path: string, body?: unknown, who = ada): Promise<{ status: number } & Record<string, any>> {
  const key = crypto.randomUUID()
  let got = 'nobody was there'
  for (const last = Date.now() + 90_000; Date.now() < last; await Bun.sleep(30)) {
    const answer = now && (await call({ url: now.url } as Program, who, method, `/api/v1/areas/finance${path}`, body, { 'idempotency-key': key }).catch(() => null))
    if (answer) answers.push(JSON.stringify(answer.body))
    if (answer && answer.status < 500) return { status: answer.status, ...answer.body }
    if (answer) got = `${answer.status} ${JSON.stringify(answer.body)}`
  }
  throw new Error(`${method} ${path}: ${got}`)
}
/** Another copy knows a new connection within five seconds. */
async function known(...names: string[]): Promise<void> {
  for (const name of names) for (const copy of copies) await until(`${name} is known`, async () => (await order(copy, 'finance', name)) === 'A-7')
}
const connect = async (name: string, more: object) => ask('PUT', `/connections/${name}`, { kind: 'http', settings: { url: shop.url, sign_in: 'bearer', test_path: '/me' }, secret: null, test: false, replaces: null, ...why, ...more })

/** Reads orders with every connection and both copies, so many at once, until `over`. What did not come back as an order is told. */
async function ordersWhile(over: Promise<unknown>, { atOnce = 40, atLeast = 0, shops = SHOPS } = {}): Promise<{ calls: number; failed: string[] }> {
  let open = true
  void over.finally(() => (open = false)).catch(() => {})
  let calls = 0
  const failed: string[] = []
  const reader = async (from: number) => {
    for (let n = from; open || calls < atLeast; n++) {
      const connection = shops[Math.floor(n / 2) % shops.length]!
      const said = await order(copies[n % 2]!, 'finance', connection)
      calls++
      if (said !== 'A-7') failed.push(`${connection}: ${said}`)
    }
  }
  await Promise.all([over, ...Array.from({ length: atOnce }, (_, n) => reader(n))])
  return { calls, failed }
}
/** One renewal as the guide describes it to a pipeline: beside the old one, tried everywhere, taken, and the old one goes. */
async function renew(name: string, what: string): Promise<string> {
  const value = newValue(what)
  const { next } = await ask('GET', `/secrets/${name}`)
  const { status, id, ...given } = await ask('POST', `/secrets/${name}/value`, { value, replaces: next?.id ?? null, keepHours: 1 })
  expect({ status, given }).toMatchObject({ status: 200, given: { state: 'waits' } })
  const tested = await ask('POST', `/secrets/${name}/test`)
  expect(tested).toMatchObject({ status: 200, isGood: true })
  expect(await ask('POST', `/secrets/${name}/take`, { id })).toMatchObject({ status: 200 })
  return id
}
const eventsOf = async (name: string, type: string): Promise<Array<string | null>> =>
  ((await t.owner`select details->>'number' as id from area_events where type = ${type} and details->>'named' = ${name} order by number`) as Array<{ id: string | null }>).map(({ id }) => id)

test(`${CALLS} calls while the secrets that they need are renewed again and again: none of them fails`, async () => {
  let before = [values.find((one) => one.startsWith('stored'))!, values.find((one) => one.startsWith('vault'))!]
  let renewed = 0
  let over = false
  const { calls, failed } = await ordersWhile((async () => {
    for (; !over; renewed++) {
      // one that no place takes stands beside it for a moment, and no call has it
      const wrong = `wrong-${crypto.randomUUID()}`
      values.push(wrong)
      const waits = await ask('POST', '/secrets/supplier-key/value', { value: wrong, replaces: null })
      expect(await ask('POST', '/secrets/supplier-key/test')).toMatchObject({ isGood: false })
      expect(await ask('POST', '/secrets/supplier-key/take', { id: waits.id })).toMatchObject({ status: 409, error: { reason: 'places_missing' } })
      await Promise.all([renew('supplier-key', 'stored'), renew('vault-key', 'vault')])
      expect(await ask('POST', '/secrets/supplier-key/end-old')).toMatchObject({ status: 200 })
      expect(await ask('POST', '/secrets/vault-key/end-old')).toMatchObject({ status: 200 })
      // calls that began before are over: now the shop forgets the one before
      await Bun.sleep(300)
      for (const one of before) shop.accepts.delete(one)
      before = [values.findLast((one) => one.startsWith('stored'))!, values.findLast((one) => one.startsWith('vault'))!]
      if (renewed >= 9) over = true
    }
  })(), { atLeast: CALLS })
  console.log(`${calls} calls, ${renewed} renewals of two secrets, ${failed.length} calls failed`)
  expect(calls).toBeGreaterThanOrEqual(CALLS)
  expect(failed).toEqual([])
  expect((await eventsOf('supplier-key', 'secret.renewed')).length).toBe(renewed)
}, 300_000)

test('a connection changes to another secret, and no copy of the program is without one for a moment', async () => {
  const names = ['moves', 'uses', 'other', 'types']
  for (const name of names) expect(await connect(name, { secret: { token: newValue('own') } })).toMatchObject({ status: 200 })
  expect(await ask('POST', '/secrets', { name: 'only-for-one', value: newValue('one'), ...why })).toMatchObject({ status: 201 })
  for (const name of ['other', 'types']) expect(await ask('POST', '/secrets/only-for-one/use', { place: `connections.${name}`, ...why })).toMatchObject({ status: 200 })
  await known(...names)
  const { calls, failed } = await ordersWhile((async () => {
    await Bun.sleep(300)
    expect(await ask('POST', '/secrets/move', { from: 'connections.moves', name: 'was-of-moves', ...why })).toMatchObject({ status: 201 })
    expect(await ask('POST', '/secrets/supplier-key/use', { place: 'connections.uses', ...why })).toMatchObject({ status: 200 })
    expect(await ask('POST', '/secrets/supplier-key/use', { place: 'connections.other', ...why })).toMatchObject({ status: 200 })
    expect(await connect('types', { secret: { token: newValue('own') }, replaces: (await ask('GET', '/connections/types')).change })).toMatchObject({ status: 200 })
    // nobody uses it any more, and it goes at once
    expect(await ask('DELETE', '/secrets/only-for-one', why)).toMatchObject({ status: 200 })
    await Bun.sleep(6_000)
  })(), { atOnce: 16, shops: names })
  console.log(`${calls} calls, ${failed.length} failed`)
  expect([...new Set(failed)]).toEqual([])
})

test(`the program is killed at a random moment, ${KILLS} times: each step is done once, nothing is lost, and no call fails`, async () => {
  let kills = 0
  const killer = async () => {
    while (kills < KILLS) {
      await Bun.sleep(200 + Math.random() * 1_200)
      const gone = now!
      now = null
      await killProcess(gone)
      kills++
      now = await startProcess(t, settings)
    }
  }
  const taken: Record<string, string[]> = { 'supplier-key': [], 'vault-key': [] }
  const made: string[] = []
  const earlier = { 'supplier-key': await eventsOf('supplier-key', 'secret.renewed'), 'vault-key': await eventsOf('vault-key', 'secret.renewed') }
  const pipeline = async (name: string, what: string) => {
    while (kills < KILLS) taken[name]!.push(await renew(name, what))
  }
  /** Somebody makes secrets, makes others out of what connections have, and deletes some of them. */
  const clerk = async () => {
    for (let n = 0; kills < KILLS; n++) {
      const [plain, moved, connection] = [`plain-${n}`, `moved-${n}`, `own-${n}`]
      expect(await ask('POST', '/secrets', { name: plain, value: newValue('plain'), ...why })).toMatchObject({ status: 201 })
      const own = newValue('own')
      expect(await connect(connection, { secret: { token: own } })).toMatchObject({ status: 200 })
      const { status, error } = await ask('POST', '/secrets/move', { from: `connections.${connection}`, name: moved, ...why })
      // 409: it was done, and the program was killed before it could say so
      if (status !== 201) expect([status, error.reason]).toEqual([409, 'own'])
      expect(await ask('GET', `/secrets/${moved}`)).toMatchObject({ hasValue: true, uses: [{ id: `connections.${connection}` }] })
      await known(connection)
      expect(shop.calls.findLast(({ key }) => key === own)).toBeDefined()
      expect([200, 404]).toContain((await ask('DELETE', `/secrets/${plain}`, why)).status)
      expect(await ask('DELETE', `/secrets/${moved}`, why)).toMatchObject({ status: 409 })
      made.push(plain, moved)
    }
  }
  const { calls, failed } = await ordersWhile(Promise.all([killer(), pipeline('supplier-key', 'stored'), pipeline('vault-key', 'vault'), clerk()]), { atOnce: 8 })
  console.log(`${kills} kills, ${taken['supplier-key']!.length} and ${taken['vault-key']!.length} renewals, ${made.length} secrets made, ${calls} calls, ${failed.length} failed`)
  expect(failed).toEqual([])
  for (const [name, ids] of Object.entries(taken)) {
    expect(ids.length).toBeGreaterThan(0)
    // each renewal once, in its order, and none that nobody has asked for
    expect([name, await eventsOf(name, 'secret.renewed')]).toEqual([name, [...earlier[name as 'vault-key'], ...ids]])
    expect(await ask('GET', `/secrets/${name}`)).toMatchObject({ next: null })
  }
  // the last one that was given holds, also in the key service
  const last = (what: string) => values.findLast((one) => one.startsWith(what))!
  expect(vault.secrets['finance/shop']).toMatchObject({ key: last('vault') })
  for (const [connection, what] of [['shop-parts', 'stored'], ['shop-vault', 'vault']] as const) for (const copy of copies) {
    const from = shop.calls.length
    expect(await order(copy, 'finance', connection)).toBe('A-7')
    expect(shop.calls.at(from)!.key).toBe(last(what))
  }
  for (const name of made) {
    const { events } = await ask('GET', `/secrets/${name}/history`)
    expect([name, events.map(({ what }: { what: string }) => what)]).toEqual([name, name.startsWith('plain') ? ['deleted', 'value_given', 'made'] : ['moved', 'made']])
  }
  const [{ left }] = (await t.owner`select count(*)::int as left from secrets where name like '%plain-%'`) as [{ left: number }]
  expect(left).toBe(0)
}, 120_000 + KILLS * 20_000)

test('the database goes away in the middle: a renewal goes on when it is back', async () => {
  const before = (await eventsOf('supplier-key', 'secret.renewed')).length
  let away = true
  const ids: string[] = []
  await Promise.all([
    (async () => {
      while (away) ids.push(await renew('supplier-key', 'stored'))
    })(),
    (async () => {
      await Bun.sleep(700)
      await line.fault('not_reachable')
      await Bun.sleep(AWAY_MS)
      await line.fault('none')
      away = false
    })(),
  ])
  expect((await eventsOf('supplier-key', 'secret.renewed')).slice(before)).toEqual(ids)
}, 240_000)

test('none of all these values stands in an answer, in the log or in the database', async () => {
  for (const name of ['supplier-key', 'vault-key', 'moved-0']) for (const more of ['', '/history']) await ask('GET', `/secrets/${name}${more}`)
  await ask('GET', '/secrets?limit=200')
  const rows = (await t.owner`select table_schema as s, table_name as n from information_schema.tables where table_schema not in ('pg_catalog', 'information_schema') and table_type = 'BASE TABLE'`) as Array<{ s: string; n: string }>
  const places = new Map<string, string>([['answers', answers.join('\n')], ['the log of the copies', JSON.stringify(t.lines)], ['the log of the program', JSON.stringify(now!.lines)], ['what goes to the systems of the customer', JSON.stringify(collector.got)]])
  expect(collector.got.length).toBeGreaterThan(0)
  for (const { s, n } of rows) places.set(n, JSON.stringify(await t.owner.unsafe(`select x::text as row from "${s}"."${n}" x`)))
  expect(values.length).toBeGreaterThanOrEqual(50)
  expect([...places].flatMap(([place, text]) => values.filter((value) => text.includes(value)).map((value) => `${place}: ${value}`))).toEqual([])
  console.log(`${values.length} values looked for in ${places.size} places`)
})
