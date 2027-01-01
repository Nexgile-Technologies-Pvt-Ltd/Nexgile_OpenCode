/**
 * ACR-8 (#2463): the platform is killed while somebody asks Salesforce with their own sign-in, whose access has just ended, while somebody comes back from the page where they signed in, and while the
 * objects are read. The platform is the real program (`main()`), and the made-up Salesforce answers over a slow line. SIGKILL comes after a moment that is another one in each round, and the next program goes
 * on. Afterwards each question has one end and one entry in the audit log, its calls are counted, and nobody has half a sign-in or has to sign in once more.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { DataConnection } from '@nexgile/platform-client'
import { type FakeApps, startFakeApps } from '../../../../../infra/dev/fake-apps.ts'
import { behindDoors, type AppConnection, CONNECTIONS } from '../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/connections.ts'
import { dice } from '../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/random-questions.ts'
import { spawnOnDb } from '../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../test/helpers/process.ts'
import { csrfTokenFor, randomToken, sha256 } from '../../modules/identity/tokens.ts'
import { sourceSignInHandlers } from '../../modules/source-sign-ins/handlers.ts'
import { MAP_FLAG } from '../env.ts'
import { type DataWorld, dataWorld, HERE } from './data-world.ts'
import { bodyOf } from './systems-tests.ts'

/** `KILLS=30` for the long run: about three minutes. */
const KILLS = Math.min(100, Math.max(1, Number(process.env.KILLS ?? 9)))
const FEWER = Math.ceil(KILLS / 3)
const AT = 'http://localhost:8080'
/** The list of the objects, what the two of the statement hold, and how many records the smaller one has. */
const LOOKS = 4
const STATEMENT = "select a.Region__c, count(*), sum(d.Amount) from Opportunity d join Account a on a.Id = d.AccountId where d.StageName = 'Won' or d.Amount > 100 group by a.Region__c order by 1"

let x: DataWorld
let apps: FakeApps
let made: AppConnection
let doors: ReturnType<typeof behindDoors>
let crm: DataConnection
let spare: Promise<PlatformProcess>
let ANSWER: object
const token = randomToken()
const HEADERS = { cookie: `nexgile_session=${token}`, 'x-csrf-token': csrfTokenFor(token), 'content-type': 'application/json', origin: AT }

const start = async (): Promise<PlatformProcess> => {
  const program = spawnOnDb(x.w.t.url, { PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: HERE.join(',') })
  await program.waitForListening(60_000)
  return program
}
const until = async (what: () => Promise<boolean>, ms = 20_000): Promise<void> => {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (await what()) return
  throw new Error('it did not come about')
}
/** What the browser of the editor sends. Null: the program was killed before it answered. */
async function send(to: PlatformProcess, method: string, path: string, body?: unknown): Promise<Response | null> {
  const { publicPort } = await to.waitForListening()
  try {
    const answer = await fetch(`http://127.0.0.1:${publicPort}${path}`, { method, redirect: 'manual', headers: HEADERS, ...(body !== undefined && { body: JSON.stringify(body) }) })
    const text = await answer.text()
    return new Response([204, 303].includes(answer.status) ? null : text, { status: answer.status, headers: answer.headers })
  } catch (error) {
    if (to.proc.exitCode === null && to.proc.signalCode === null && !(error instanceof TypeError) && (error as { code?: string }).code === undefined) throw error
    return null
  }
}
async function ask(to: PlatformProcess, id: string): Promise<{ state: string; reason: string | null; rows: object | null } | null> {
  const answer = await send(to, 'POST', `${x.at(crm.id)}/questions`, { id, title: 'Killed', statement: STATEMENT })
  if (answer === null) return null
  const said = (await answer.json()) as { question: { state: string; reason: string | null }; answer: { rows: object } | null }
  if (answer.status !== 200) throw new Error(JSON.stringify(said))
  return { state: said.question.state, reason: said.question.reason, rows: said.answer?.rows ?? null }
}
const MINE = () => `${x.at(crm.id)}/my-account`
/** Up to the page of the system and back in front of our door: where the browser would go now. */
async function agreed(to: PlatformProcess): Promise<string> {
  const begun = (await (await send(to, 'POST', `${MINE()}/sign-in`))!.json()) as { url: string }
  const page = new URL(begun.url)
  page.searchParams.set('as', 'adam')
  const { pathname, search } = new URL((await fetch(page, { redirect: 'manual' })).headers.get('location')!)
  return `${pathname}${search}`
}
const resultOf = (answer: Response | null): string | null => answer && new URL(answer.headers.get('location')!, AT).searchParams.get('result')
/** A program that was killed while it renewed an access holds it for 40 seconds. They are over. */
const isLater = async (): Promise<void> => {
  await x.w.t.admin`update data_person_accounts set renewing_until = now() - interval '1 second' where renewing_until is not null`
  await x.w.t.admin`update data_questions set seen_at = seen_at - interval '1 minute' where state = 'running'`
  // it holds its place at the system for as long, and with three of them nobody else would get one
  await x.w.t.admin`update data_turns set seen_at = seen_at - interval '5 minutes', took_at = took_at - interval '5 minutes'`
}

beforeAll(async () => {
  ;[x, apps] = await Promise.all([dataWorld({}, (deps, env) => ({ 'sourceSignIns.callback': sourceSignInHandlers(deps, { data: env })['sourceSignIns.callback'] })), startFakeApps({ port: 0 })])
  // the programs have the time of now
  x.w.clock.now = Date.now()
  await x.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${MAP_FLAG}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test')`
  await x.w.deps.flags.refresh()
  made = await CONNECTIONS.salesforce({ apps, business: null as never })
  doors = behindDoors(made)
  const body = bodyOf({ settings: doors.settings, password: made.password }, 'CRM')
  crm = (await x.call(x.P.admin, 'POST', x.at(), body, 201)).connection as DataConnection
  await x.work()
  const { items } = (await x.call(x.P.admin, 'GET', `${x.at(crm.id)}/tables?limit=100`, undefined, 200)) as { items: Array<{ schema: string; name: string }> }
  const rows = items.map(({ schema, name }) => ({ schema, name, sees: name === 'Opportunity' ? ('own' as const) : ('all' as const), column: null, is: null, field: null }))
  crm = await x.change(crm.id, { seen: { schemas: [items[0]!.schema], tables: [] }, rows: { by: 'own_account', tables: rows }, calls: { question: 20, day: 100_000 } })
  const [now, later] = [new Date(), new Date(Date.now() + 86_400_000)]
  await x.w.t.admin`
    insert into user_sessions (id, user_id, token_hash, csrf_token_hash, created_at, last_seen_at, idle_expires_at, absolute_expires_at, authenticated_at)
    values (${Bun.randomUUIDv7()}, ${x.P.editor.userId}, ${Buffer.from(sha256(token))}, ${Buffer.from(sha256(csrfTokenFor(token)))}, ${now}, ${now}, ${later}, ${later}, ${now})`
  spare = start()
  const { required } = (await (await send(await spare, 'GET', '/api/v1/legal/required'))!.json()) as { required: Array<{ document: string; version: string }> }
  for (const { document, version } of required) await x.w.t.admin`insert into legal_acceptances (user_id, document, version, accepted_at) values (${x.P.editor.userId}, ${document}, ${version}, ${now})`
  for (const door of doors.doors) door.waitMs = 25
}, 120_000)
afterAll(async () => {
  ;(await spare?.catch(() => null))?.kill('SIGKILL')
  await x?.close()
  await doors?.stop()
  await apps?.stop()
}, 60_000)

test(`${FEWER} kills while somebody comes back from the page of the system: they have a whole sign-in or none, and beginning again works`, async () => {
  const roll = dice(2463)
  // how long it takes when nobody is killed
  const first = await agreed(await spare)
  const begun = performance.now()
  expect(resultOf(await send(await spare, 'GET', first))).toBe('ok')
  const takes = performance.now() - begun
  const mineNow = async () => ((await (await send(await spare, 'GET', x.at(crm.id)))!.json()) as { connection: DataConnection }).connection.myAccount
  let cut = 0
  for (let round = 0; round < FEWER; round++) {
    await send(await spare, 'DELETE', MINE())
    const now = await spare
    spare = start()
    const back = await agreed(now)
    const answer = send(now, 'GET', back)
    await Bun.sleep(roll.next() * takes * 1.1)
    now.kill('SIGKILL')
    const given = resultOf(await answer)
    if (given === null) cut++
    await isLater()
    const myAccount = await mineNow()
    if (given === 'ok') expect(myAccount).not.toBeNull()
    // the same address once more, by whoever reloads the page: it was good for one time
    expect(['expired', ...(given === null && myAccount === null ? ['ok'] : [])]).toContain(resultOf(await send(await spare, 'GET', back))!)
    if ((await mineNow()) === null) {
      const result = resultOf(await send(await spare, 'GET', await agreed(await spare)))
      // the reason stands in the log of the program alone
      expect({ result, why: result === 'ok' ? null : (await spare).entries().findLast(({ event }) => event === 'data.own_sign_in') }).toEqual({ result: 'ok', why: null })
    }
    expect(await ask(await spare, Bun.randomUUIDv7())).toMatchObject({ state: 'ok' })
    expect(((await x.w.t.admin`select 1 from data_person_accounts where connection_id = ${crm.id}`) as unknown[]).length).toBe(1)
  }
  console.info(`[acr-8] ${FEWER} kills while somebody signs in, within ${Math.round(takes * 1.1)} ms: ${cut} answers were cut`)
}, 600_000)

test(`${KILLS} kills in the middle of a question whose access has just ended: it ends once, its calls are counted, and nobody signs in once more`, async () => {
  const roll = dice(8)
  const before = new Set(((await x.w.t.admin`select id from data_questions`) as Array<{ id: string }>).map(({ id }) => id))
  const asksThere = (): number => doors.doors.flatMap(({ seen }) => seen).filter((one) => !/token/.test(one)).length
  const used = async (): Promise<number> => Number(((await x.w.t.admin`select calls_used as used from data_connections where id = ${crm.id}`) as Array<{ used: string }>)[0]!.used)
  const whole = Bun.randomUUIDv7()
  await made.command!('expire_tokens', {})
  const begun = performance.now()
  const given = await ask(await spare, whole)
  const takes = performance.now() - begun
  expect(given).toMatchObject({ state: 'ok', reason: null })
  ANSWER = given!.rows!
  const [usedBefore, asksBefore] = [await used(), asksThere()]
  const ids: string[] = []
  const first: Array<string | null> = []
  for (let round = 0; round < KILLS; round++) {
    const now = await spare
    spare = start()
    await made.command!('expire_tokens', {})
    const id = Bun.randomUUIDv7()
    ids.push(id)
    const answer = ask(now, id)
    await Bun.sleep(roll.next() * takes * 1.2)
    now.kill('SIGKILL')
    first.push((await answer)?.state ?? null)
    await isLater()
    // whoever asked sends it once more, and one that stands in the record is not asked again
    const again = await ask(await spare, id)
    expect([again!.state, again!.reason]).toEqual([again!.rows === null && first.at(-1) !== 'ok' ? expect.stringMatching(/^(?:ok|running)$/) : 'ok', null])
    if (again!.rows !== null) expect(again!.rows).toEqual(ANSWER)
    // the sign-in goes on: the next question is answered at once
    const next = Bun.randomUUIDv7()
    ids.push(next)
    expect(await ask(await spare, next)).toEqual({ state: 'ok', reason: null, rows: ANSWER })
  }
  const cut = first.filter((state) => state === null).length
  expect(cut).toBeGreaterThan(KILLS / 3)
  const mine = async () => ((await x.w.t.admin`select id, state, reason from data_questions where title = 'Killed'`) as Array<{ id: string; state: string; reason: string | null }>).filter(({ id }) => !before.has(id))
  const open = (await mine()).filter(({ state }) => state === 'running').length
  // nobody waits for them any more
  await x.w.t.admin`update data_questions set seen_at = seen_at - interval '5 minutes' where state = 'running'`
  await x.w.t.admin`insert into jobs (id, kind, payload, max_attempts) values (gen_random_uuid(), 'data.due', '{}'::jsonb, 1)`
  await until(async () => (await mine()).every(({ state }) => state !== 'running'))
  const all = await mine()
  console.info(`[acr-8] ${KILLS} kills within ${Math.round(takes * 1.2)} ms: ${cut} answers were cut, ${open} questions had to be ended`)
  expect(all.map(({ id }) => id).sort()).toEqual([whole, ...ids].sort())
  expect(all.filter(({ state, reason }) => !(state === 'ok' || (state === 'stopped' && reason === 'connection_lost')))).toEqual([])
  const told = ((await x.w.t.admin`select details->>'question' as id, details->>'state' as state from audit_events where action = 'data.asked'`) as Array<{ id: string; state: string }>).filter(({ id }) => !before.has(id))
  expect(told.map(({ id, state }) => `${id} ${state}`).sort()).toEqual(all.map(({ id, state }) => `${id} ${state}`).sort())
  // what the system was asked stands in the calls of the day, also where nobody was left to write it down: all but the few with which a program looks at the rights and the objects before it
  // writes that it asks
  expect((await used()) - usedBefore).toBeGreaterThanOrEqual(asksThere() - asksBefore - LOOKS * KILLS)
}, 600_000)

test(`${FEWER} kills while the objects are read: the next program reads them, and each is there once`, async () => {
  const roll = dice(3)
  const objects = async () => ((await x.w.t.admin`select name from data_tables where connection_id = ${crm.id} order by 1`) as Array<{ name: string }>).map(({ name }) => name)
  const before = await objects()
  expect(before.length).toBeGreaterThan(3)
  let cut = 0
  for (let round = 0; round < FEWER; round++) {
    const now = await spare
    spare = start()
    await x.call(x.P.admin, 'POST', `${x.at(crm.id)}/check`, undefined, 202)
    while (!(await x.w.t.admin`select 1 from jobs where kind = 'data.check' and status = 'running'`).length && (await x.get(crm.id)).isChecking) await Bun.sleep(5)
    await Bun.sleep(roll.next() * 400)
    now.kill('SIGKILL')
    if ((await x.get(crm.id)).isChecking) cut++
    // its five minutes are over
    await x.w.t.admin`update data_connections set check_until = now() - interval '1 second' where id = ${crm.id} and check_id is not null`
    await x.w.t.admin`update jobs set status = 'done', finished_at = now() where kind = 'data.check' and status in ('queued', 'running')`
    await x.w.t.admin`insert into jobs (id, kind, payload, max_attempts) values (gen_random_uuid(), 'data.due', '{}'::jsonb, 1)`
    await until(async () => !(await x.get(crm.id)).isChecking, 30_000)
    expect([(await x.get(crm.id)).state, await objects()]).toEqual(['ready', before])
  }
  console.info(`[acr-8] ${FEWER} kills of a check, ${cut} of them before it was over`)
  expect(cut).toBeGreaterThan(0)
}, 600_000)
