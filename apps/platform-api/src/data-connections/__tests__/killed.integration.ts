/**
 * WIS-4 (#2366): the platform is killed while somebody asks a database, and while one is checked. The platform is the real program (`main()`), on a database that
 * keeps what it wrote, and the other one that is asked is a real PostgreSQL. It gets SIGKILL after a moment that is another one in each round, and the next one
 * goes on. Afterwards nothing was asked twice, each question has one end and one entry in the audit log, and each check came to its end.
 * ACR-5 (#2460): the table has a rule about rows, and no answer counts one of the 100 rows that are of somebody else.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { DataConnection } from '@nexgile/platform-client'
import { spawnOnDb } from '../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../test/helpers/process.ts'
import { csrfTokenFor, randomToken, sha256 } from '../../modules/identity/tokens.ts'
import { MAP_FLAG } from '../env.ts'
import { type DataWorld, dataWorld, HERE, openShop } from './data-world.ts'

/** `KILLS=30` for the long run: about five minutes. */
const KILLS = Math.min(100, Math.max(1, Number(process.env.KILLS ?? 9)))
const CHECK_KILLS = Math.ceil(KILLS / 3)
/** Some of a second of work for the database. */
const STATEMENT = 'select count(*) as n from orders a cross join orders b'
/** Of the 5,000 orders 4,900 are of whoever asks. */
const ANSWER = [[String(4_900 ** 2)]]

let x: DataWorld
let shop: Awaited<ReturnType<typeof openShop>>
let made: DataConnection
let spare: Promise<PlatformProcess>
const token = randomToken()
const HEADERS = { cookie: `nexgile_session=${token}`, 'x-csrf-token': csrfTokenFor(token), 'content-type': 'application/json', origin: 'http://localhost:8080' }

const start = async (): Promise<PlatformProcess> => {
  const process = spawnOnDb(x.w.t.url, { PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: HERE.join(',') })
  await process.waitForListening(60_000)
  return process
}
const until = async (what: () => Promise<boolean>, ms = 20_000): Promise<void> => {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (await what()) return
  throw new Error('it did not come about')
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
/** What the browser of the editor sends. Null: the program was killed before it answered. */
async function ask(to: PlatformProcess, id: string): Promise<{ state: string; rows: unknown } | null> {
  const { publicPort } = await to.waitForListening()
  try {
    const response = await fetch(`http://127.0.0.1:${publicPort}${x.at(made.id)}/questions`, {
      method: 'POST', body: JSON.stringify({ id, title: 'Killed', statement: STATEMENT }),
      headers: HEADERS,
    })
    const said = (await response.json()) as { question: { state: string }; answer: { rows: unknown } | null }
    if (response.status !== 200) throw new Error(JSON.stringify(said))
    return { state: said.question.state, rows: said.answer?.rows ?? null }
  } catch (error) {
    if (to.proc.exitCode === null && to.proc.signalCode === null && !(error instanceof TypeError) && (error as { code?: string }).code === undefined) throw error
    return null
  }
}

beforeAll(async () => {
  ;[x, shop] = await Promise.all([dataWorld(), openShop()])
  // the programs have the time of now
  x.w.clock.now = Date.now()
  await shop.admin.query(`alter table sales.orders add column owner text; update sales.orders set owner = case when id <= 100 then 'someone@acme.test' else '${x.P.editor.email}' end`)
  await x.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${MAP_FLAG}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test')`
  await x.w.deps.flags.refresh()
  const rows = { by: 'column' as const, tables: [{ schema: 'sales', name: 'orders', sees: 'own' as const, column: 'owner', is: 'address' as const, field: null }] }
  made = await x.connected(shop.body(), { seen: { schemas: ['sales'], tables: [] }, rows, limits: { seconds: 60, rows: 10, bytes: 1e14, personDayBytes: 1e14, asksWithoutEstimate: true } })
  const [now, later] = [new Date(), new Date(Date.now() + 86_400_000)]
  await x.w.t.admin`
    insert into user_sessions (id, user_id, token_hash, csrf_token_hash, created_at, last_seen_at, idle_expires_at, absolute_expires_at, authenticated_at)
    values (${Bun.randomUUIDv7()}, ${x.P.editor.userId}, ${Buffer.from(sha256(token))}, ${Buffer.from(sha256(csrfTokenFor(token)))}, ${now}, ${now}, ${later}, ${later}, ${now})`
  spare = start()
  const { publicPort } = await (await spare).waitForListening()
  const { required } = (await (await fetch(`http://127.0.0.1:${publicPort}/api/v1/legal/required`, { headers: HEADERS })).json()) as { required: Array<{ document: string; version: string }> }
  for (const { document, version } of required) await x.w.t.admin`insert into legal_acceptances (user_id, document, version, accepted_at) values (${x.P.editor.userId}, ${document}, ${version}, ${now})`
}, 120_000)
afterAll(async () => {
  ;(await spare?.catch(() => null))?.kill('SIGKILL')
  await x?.close()
  await shop?.close()
}, 60_000)

test('two copies beside each other: a question that comes to both at the same moment is asked once', async () => {
  const other = start()
  const both = await Promise.all([spare, other])
  for (let round = 0; round < 5; round++) {
    const id = Bun.randomUUIDv7()
    const answers = await Promise.all(both.map((one) => ask(one, id)))
    expect(answers.flatMap((answer) => (answer?.rows ? [answer.rows] : []))).toEqual([ANSWER])
    const [stands] = (await x.w.t.admin`select (select count(*)::int from data_questions where id = ${id} and state = 'ok') as asked, (select count(*)::int from audit_events where details->>'question' = ${id}) as told`) as Array<{ asked: number; told: number }>
    expect({ ...stands }).toEqual({ asked: 1, told: 1 })
  }
  ;(await other).kill('SIGKILL')
}, 120_000)

test(`${KILLS} kills in the middle of a question: it is asked once, ends once, and stands once in the audit log`, async () => {
  const next = numbers(2366)
  const ids: string[] = []
  const first: Array<string | null> = []
  const before = ((await x.w.t.admin`select id from data_questions`) as Array<{ id: string }>).map(({ id }) => id)
  // how long one takes when nobody is killed
  const whole = Bun.randomUUIDv7()
  const begun = performance.now()
  expect(await ask(await spare, whole)).toMatchObject({ state: 'ok', rows: ANSWER })
  const takes = performance.now() - begun
  for (let round = 0; round < KILLS; round++) {
    const now = await spare
    spare = start()
    const id = Bun.randomUUIDv7()
    ids.push(id)
    const answer = ask(now, id)
    await Bun.sleep(next() * takes * 1.2)
    now.kill('SIGKILL')
    const given = await answer
    first.push(given?.state ?? null)
    if (given?.rows) expect(given.rows).toEqual(ANSWER)
    // whoever asked sends it once more: one that stands in the record is not asked again, and its rows are lost
    const again = await ask(await spare, id)
    if (first.at(-1) === 'ok') expect(again).toEqual({ state: 'ok', rows: null })
    else expect(again!.rows === null ? ['running', 'ok'] : ['ok']).toContain(again!.state)
    if (again!.rows !== null) expect(again!.rows).toEqual(ANSWER)
    // a minute later: lost ones are no reason to refuse the next
    await x.w.t.admin`update data_questions set seen_at = seen_at - interval '1 minute' where state = 'running'`
  }
  const cut = first.filter((state) => state === null).length
  expect(cut).toBeGreaterThan(KILLS / 3)
  const stateOf = async () => ((await x.w.t.admin`select id, state, reason, stated_bytes::float8 as bytes from data_questions where title = 'Killed' order by asked_at`) as Array<{ id: string; state: string; reason: string | null; bytes: number }>).filter(({ id }) => !before.includes(id))
  const open = (await stateOf()).filter(({ state }) => state === 'running').length
  // nobody waits for them any more
  await x.w.t.admin`update data_questions set seen_at = seen_at - interval '5 minutes' where state = 'running'`
  await x.w.t.admin`insert into jobs (id, kind, payload, max_attempts) values (gen_random_uuid(), 'data.due', '{}'::jsonb, 1)`
  await until(async () => (await stateOf()).every(({ state }) => state !== 'running'))
  const all = await stateOf()
  console.info(`[wis-4] ${KILLS} kills within ${Math.round(takes * 1.2)} ms: ${cut} answers were cut, ${open} questions had to be ended`)
  expect(all.map(({ id }) => id).sort()).toEqual([whole, ...ids].sort())
  expect(all.filter(({ state, reason }) => !(state === 'ok' || (state === 'stopped' && reason === 'connection_lost')))).toEqual([])
  const told = ((await x.w.t.admin`select details->>'question' as id, details->>'state' as state from audit_events where action = 'data.asked'`) as Array<{ id: string; state: string }>).filter(({ id }) => !before.includes(id))
  expect(told.map(({ id, state }) => `${id} ${state}`).sort()).toEqual(all.map(({ id, state }) => `${id} ${state}`).sort())
  // each one counts for the day, also those whose rows were lost
  const { myDayBytes } = await x.get(made.id, x.P.editor)
  expect(myDayBytes).toBeGreaterThanOrEqual(all.reduce((sum, { bytes }) => sum + bytes, 0) * 0.99)
  // and nothing goes on in the database that was asked
  await until(async () => Number((await shop.admin.query(`select count(*) as n from pg_stat_activity where usename = $1 and state = 'active'`, [shop.reader])).rows[0].n) === 0)
}, 600_000)

test('a check that is killed is done again, and what is in the database is there once', async () => {
  const next = numbers(4)
  const tables = async () => (await x.w.t.admin`select schema_name || '.' || name as name from data_tables where connection_id = ${made.id} order by 1`).map(({ name }: { name: string }) => name)
  const before = await tables()
  let cut = 0
  for (let round = 0; round < CHECK_KILLS; round++) {
    const now = await spare
    spare = start()
    // ordered by a page, and done by the next program that looks for work
    await x.call(x.P.admin, 'POST', `${x.at(made.id)}/check`, undefined, 202)
    while (!(await x.w.t.admin`select 1 from jobs where kind = 'data.check' and status = 'running'`).length && (await x.get(made.id)).isChecking) await Bun.sleep(5)
    await Bun.sleep(next() * 150)
    now.kill('SIGKILL')
    if ((await x.get(made.id)).isChecking) cut++
    // its five minutes are over
    await x.w.t.admin`update data_connections set check_until = now() - interval '1 second' where id = ${made.id} and check_id is not null`
    await x.w.t.admin`update jobs set status = 'done', finished_at = now() where kind = 'data.check' and status in ('queued', 'running')`
    await x.w.t.admin`insert into jobs (id, kind, payload, max_attempts) values (gen_random_uuid(), 'data.due', '{}'::jsonb, 1)`
    await until(async () => !(await x.get(made.id)).isChecking, 30_000)
    expect([(await x.get(made.id)).state, await tables()]).toEqual(['ready', before])
  }
  console.info(`[wis-4] ${CHECK_KILLS} kills of a check, ${cut} of them before it was over`)
  expect(cut).toBeGreaterThan(0)
}, 600_000)
