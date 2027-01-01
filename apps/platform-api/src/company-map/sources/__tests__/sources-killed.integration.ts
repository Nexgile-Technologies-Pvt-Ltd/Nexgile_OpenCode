/**
 * CMP-3 (#2435): the real program is killed (`kill -9`) at another moment in each round, while somebody connects a database, a Runtime tells of the same one and of what is in
 * it, and somebody says that the two are one, or takes them apart again. Whoever got no answer looks at what is there, as the page and the Runtime do, and goes on with the next
 * program. Each thing is done once in the end, and stands once in the audit log.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { isOnlyHere, marksOf, type SqlSettings } from '@nexgile/agent-runtime/connectors/sql/alone'
import type { StudioLinkSourceTable } from '@nexgile/agent-spec/studio-link'
import { type CompanySource, type CompanySourceFound, StudioRuntimeMade } from '@nexgile/platform-client'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { acceptLegalDocuments, authHeaders } from '../../../../test/helpers/sign-in.ts'
import { BASE } from '../../../../test/helpers/two-orgs.ts'
import { MadeUpRuntime } from '../../../studio/runtimes/__tests__/made-up-runtime.ts'
import { NETWORK, place, type SourcesWorld, sourcesWorld } from './sources-world.ts'

/** `KILLS=30` and `AWAY_SECONDS=30` for the long run. */
const KILLS = Math.min(100, Math.max(1, Number(process.env.KILLS ?? 6)))
const AWAY_SECONDS = Math.min(60, Math.max(1, Number(process.env.AWAY_SECONDS ?? 2)))
const [TABLES, PAGE] = [240, 80]

let m: SourcesWorld
let house: MadeUpRuntime
let secret: { id: string; key: string } | null = null
let spare: Promise<Program>
interface Program { process: PlatformProcess; port: number }

const start = async (url = m.w.t.url): Promise<Program> => {
  const process = spawnOnDb(url, { PLATFORM_PUBLIC_URL: BASE, PLATFORM_RATE_LIMIT_FACTOR: '1000' })
  return { process, port: (await process.waitForListening(60_000)).publicPort }
}
/** The app of a made-up Runtime: what it sends goes to the program at `port`. */
const at = (port: number) => ({ fetch: (url: string, init: RequestInit) => fetch(url.replace('http://api.test', `http://127.0.0.1:${port}`), init) })
async function call<T>(port: number, method: string, path: string, body?: object): Promise<T> {
  const res = await fetch(`http://127.0.0.1:${port}/api/v1/orgs/${m.A}/${path}`, { method, headers: { ...authHeaders(m.P.admin, BASE), 'content-type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) })
  const text = await res.text()
  if (!res.ok) throw new Error(`${method} ${path} answered ${res.status} ${text.slice(0, 400)}`)
  return JSON.parse(text) as T
}
/** The same numbers in each run (mulberry32). */
function numbers(seed: number): () => number {
  let at = seed
  return () => {
    at = (at + 0x6d2b79f5) | 0
    let t = Math.imul(at ^ (at >>> 15), 1 | at)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const nameOf = (round: number) => `db-${String(round).padStart(3, '0')}`
const placeOf = (round: number) => place(`${nameOf(round)}.${NETWORK}`, 'erp')
const tablesOf = (round: number): StudioLinkSourceTable[] => Array.from({ length: TABLES }, (_, i) => ({
  schema: 'dbo', name: `t_${round}_${String(i).padStart(4, '0')}`, kind: 'table', about: null, rows: null, columns: [{ name: 'id', type: 'int', about: null }], primaryKey: ['id'], references: null,
}) as StudioLinkSourceTable)
const isApart = (round: number) => round % 2 === 1

/** As the real Runtime: all its databases each time, once more when it gets a secret, and then what is in those that are asked for. */
async function houseTells(port: number, rounds: number): Promise<void> {
  house.at(at(port))
  for (;;) {
    const sources = Array.from({ length: rounds }, (_, round) => {
      const { system, settings } = placeOf(round)
      const marks = secret ? marksOf({ system, ...settings } as unknown as SqlSettings, new Uint8Array(Buffer.from(secret.key, 'base64url'))) : { exact: [], short: [] }
      return { name: nameOf(round), system, state: 'ready', marks: { ...marks, isOnlyHere: isOnlyHere([settings.host]) } }
    })
    const { status, body } = await house.send('POST', '/sources', JSON.stringify({ secret: secret?.id ?? null, areas: [{ id: 'finance', sources }] }))
    if (status !== 200) throw new Error(`The Runtime was answered ${status} ${JSON.stringify(body)}`)
    if (body.secret) { secret = body.secret; continue }
    for (const { area, connection } of body.wants ?? []) {
      const all = tablesOf(Number(connection.slice(3)))
      const digest = createHash('sha256').update(connection).digest('hex')
      for (let from = 0; from < all.length; from += PAGE) {
        const sent = await house.send('POST', '/source-tables', JSON.stringify({ area, connection, digest, from, of: all.length, isCut: false, tables: all.slice(from, from + PAGE) }))
        if (sent.status !== 200) throw new Error(`A page was answered ${sent.status} ${JSON.stringify(sent.body)}`)
        if (!sent.body.goOn) break
      }
    }
    return
  }
}
/** Everything of a round, from where it stands: each step is done when the page does not show it yet. */
async function goThrough(port: number, round: number): Promise<void> {
  const name = nameOf(round)
  const { items: connections } = await call<{ items: Array<{ name: string }> }>(port, 'GET', 'data-connections')
  if (!connections.some((one) => one.name === name)) await call(port, 'POST', 'data-connections', { name, way: 'password', ...placeOf(round), secret: { password: 'made-up' } })
  await houseTells(port, round + 1)
  const source = async () => {
    const { items } = await call<{ items: CompanySource[] }>(port, 'GET', `company-map/sources?limit=100&query=${name}`)
    const mine = items.find(({ ways }) => ways.some((way) => way.kind === 'cowork' && way.name === name))
    if (!mine) throw new Error(`${name} is no source`)
    return mine
  }
  const isAlone = async () => (await call<{ items: CompanySourceFound[] }>(port, 'GET', 'company-map/sources/found')).items.find((one) => one.name === name)
  const before = await source()
  // one that was taken apart waits for a word again, but nobody is asked any more whether the two are one
  const isMeant = before.ways.some(({ kind }) => kind === 'runtime') ? false : (await isAlone())!.fits !== null
  if (isMeant) await call(port, 'POST', `company-map/sources/${before.key}/join`, { expectedVersion: before.version, with: { kind: 'runtime', runtimeId: house.id, area: 'finance', connection: name } })
  if (!isApart(round)) return
  const now = await source()
  const way = now.ways.find(({ kind }) => kind === 'runtime')
  if (way) await call(port, 'POST', `company-map/sources/${now.key}/separate`, { expectedVersion: now.version, wayId: way.id })
}
/** True: the program went away before it was through. What the program itself answers as wrong is no such thing. */
const isCut = (going: Promise<void>): Promise<boolean> => going.then(() => false, (err: unknown) => {
  if (err instanceof Error && / answered /.test(err.message)) throw err
  return true
})

/** Every database, source, way and table once, and every change once in the audit log. */
async function expectOnce(rounds: number): Promise<void> {
  const { admin } = m.w.t
  const apart = Array.from({ length: rounds }, (_, round) => round).filter(isApart).length
  const ways = (await admin`
    select w.kind, coalesce(c.name, w.connection) as name, count(*)::int as n from company_source_ways w left join data_connections c on c.id = w.connection_id
    where w.org_id = ${m.A} group by 1, 2 order by 1, 2`) as Array<{ kind: string; name: string; n: number }>
  const names = Array.from({ length: rounds }, (_, round) => nameOf(round))
  expect(ways.map(({ kind, name, n }) => `${kind} ${name} ${n}`)).toEqual([...names.map((name) => `cowork ${name} 1`), ...names.filter((_, round) => !isApart(round)).map((name) => `runtime ${name} 1`)])
  const [counted] = (await admin`
    select (select count(*)::int from data_connections where org_id = ${m.A}) as connections, (select count(*)::int from company_sources where org_id = ${m.A}) as sources, (select count(*)::int from company_sources_apart where org_id = ${m.A}) as apart,
      (select count(*)::int from studio_runtime_source_tables where org_id = ${m.A}) as tables, (select count(*)::int from studio_runtime_sources where org_id = ${m.A} and contents_digest is not null and receiving is null) as whole`) as object[]
  expect(counted).toEqual({ connections: rounds, sources: rounds, apart, tables: rounds * TABLES, whole: rounds })
  const said = (await admin`select action, count(*)::int as n from audit_events where org_id = ${m.A} and (action like 'company_source.%' or action = 'data_connection.created') group by 1 order by 1`) as Array<{ action: string; n: number }>
  expect(Object.fromEntries(said.map(({ action, n }) => [action, n]))).toMatchObject({ 'company_source.joined': rounds, 'company_source.separated': apart })
  expect(said.find(({ action }) => action === 'company_source.created')!.n).toBe(rounds)
}

beforeAll(async () => {
  m = await sourcesWorld()
  m.w.clock.now = Date.now()
  await m.w.t.admin`
    insert into feature_flags (key, rules, updated_at, updated_by) select key, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test' from unnest(array['studio.enabled', 'cloud.data_agent']) key
    on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  const { port } = await (spare = start())
  await acceptLegalDocuments(`http://127.0.0.1:${port}`, m.P.admin.cookie, { headers: { origin: BASE } })
  const made = StudioRuntimeMade.parse(await call(port, 'POST', 'studio/runtimes', { name: 'House in Cologne' }))
  house = new MadeUpRuntime(at(port), { get now() { return Date.now() }, set now(_) {} })
  expect((await house.pair(made.pairing.code)).status).toBe(200)
  house.areas = [{ id: 'finance', isTest: false, open: 0, active: [] }]
  await house.news()
  expect((await house.send('POST', '/now', JSON.stringify({ keepsBack: [], areas: [{ id: 'finance', waiting: null, budget: null, sources: true }] }))).status).toBe(200)
}, 120_000)
afterAll(async () => {
  ;(await spare?.catch(() => null))?.process.kill('SIGKILL')
  await m?.close()
}, 60_000)

let done = 0
test(`${KILLS} kills while databases are connected, told of, made one and taken apart: nothing is lost, and nothing is done twice`, async () => {
  const next = numbers(Number(process.env.KILLS_FROM ?? 2435))
  const first = await spare
  await goThrough(first.port, done++)
  // how long it takes when nobody is killed
  const begun = performance.now()
  await goThrough(first.port, done++)
  const takes = performance.now() - begun
  let cut = 0
  for (let kill = 0; kill < KILLS; kill++) {
    const round = done++
    const now = await spare
    spare = start()
    const other = await spare
    const going = isCut(goThrough(now.port, round))
    await Bun.sleep(next() * takes * 1.05)
    now.process.kill('SIGKILL')
    if (await going) cut += 1
    await goThrough(other.port, round)
  }
  console.info(`[cmp-3] ${KILLS} kills within ${Math.round(takes * 1.05)} ms: ${cut} rounds were cut`)
  await expectOnce(done)
  expect(cut).toBeGreaterThan(KILLS / 3)
}, 60_000 + KILLS * 20_000)

test(`PostgreSQL of the platform is away for ${AWAY_SECONDS} seconds in the middle, three times: it goes on when it is back, and nothing is done twice`, async () => {
  const own = new URL(m.w.t.url)
  const proxy = startTcpProxy({ host: own.hostname, port: Number(own.port || 5432) })
  own.host = `127.0.0.1:${proxy.port}`
  const { process: program, port } = await start(own.href)
  const next = numbers(Number(process.env.KILLS_FROM ?? 2435) + 1)
  try {
    const begun = performance.now()
    await goThrough(port, done++)
    const takes = performance.now() - begun
    for (let time = 0; time < 3; time++) {
      const round = done++
      const going = goThrough(port, round).then(() => 'through', (err: unknown) => String(err))
      await Bun.sleep(next() * takes)
      proxy.down()
      await Bun.sleep(AWAY_SECONDS * 1_000)
      proxy.up()
      // what is said meanwhile is that it is not there, and never that something is wrong with what was asked
      expect(await going).toMatch(/^through$| answered 50[0-9] /)
      for (const end = Date.now() + 30_000; ;) {
        const said = await goThrough(port, round).then(() => null, (err: unknown) => String(err))
        if (said === null) break
        if (Date.now() > end) throw new Error(said)
        await Bun.sleep(500)
      }
    }
  } finally {
    program.kill('SIGKILL')
    proxy.stop()
  }
  await expectOnce(done)
}, 120_000 + AWAY_SECONDS * 10_000)
