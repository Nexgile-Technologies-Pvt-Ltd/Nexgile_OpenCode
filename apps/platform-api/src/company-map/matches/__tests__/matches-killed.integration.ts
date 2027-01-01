/**
 * ONE-3 (#2443): the service is killed while it matches two lists at night. It runs twice, as the real program (`main()`). In each round a record comes, its night comes, and after a
 * moment that is another one each time the one that is at it gets SIGKILL. The other one goes on, and a new one begins. Afterwards each night was done once, and each new record has one partner.
 * Somebody decides doubtful pairs all the time (ONE-4, #2444): each answer that the service has confirmed is there once, and the pairs say what it says.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { MATCH_PROCESS } from '@nexgile/data-across/match'
import { MapMatch, MapMatchLook } from '@nexgile/platform-client'
import { comesAbout, doorTo, numbersFrom } from '../../../../test/helpers/kills.ts'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { HERE } from '../../../data-connections/__tests__/data-world.ts'
import { answersOf } from '../answers.ts'
import { keptPairs } from '../pairs.ts'
import { MATCH_DUE_JOB, MATCH_JOB } from '../work.ts'
import { matchEntry, objectEntry, put } from './lists-world.ts'
import { type MatchWorld, matchWorld } from './match-world.ts'

/** `KILLS=30` for the long run. Several beside each other: another `KILLS_FROM` for each. */
const KILLS = Math.min(100, Math.max(1, Number(process.env.KILLS ?? 6)))
/** So long is the database of the platform away. `AWAY_MS=30000` for the long run. */
const AWAY_MS = Number(process.env.AWAY_MS ?? 3_000)
const ENTRY = 'clients'
const LISTS = { seed: 30, left: 1_500, right: 1_500, both: 1_200 }

let w: MatchWorld
let door: ReturnType<typeof doorTo>
let programs: Promise<PlatformProcess>[] = []
const start = async (): Promise<PlatformProcess> => {
  const program = spawnOnDb(door.url(), { PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: HERE.join(',') })
  await program.waitForListening(60_000)
  return program
}
interface RunOfNight { id: string; why: string; state: string; kind: string | null; reason: string | null; tries: number; news: { from: number | null; to: number | null; gone: number } | null }
const runs = async () => (await w.x.w.t.admin`select id, why, state, kind, reason, tries, news from company_match_runs order by created_at, id`) as RunOfNight[]
const isOver = async (count: number): Promise<boolean> => { const all = await runs(); return all.length === count && all.every(({ state }) => state !== 'waiting') }
const look = () => w.x.w.t.admin`insert into jobs (id, kind, payload, max_attempts) values (gen_random_uuid(), ${MATCH_DUE_JOB}, '{}'::jsonb, 1)`
const nightComes = async () => {
  await w.x.w.t.admin`update company_match_keeps set next_at = date_trunc('milliseconds', clock_timestamp()) where entry_id = ${ENTRY}`
  await look()
}
const isTaken = async (): Promise<boolean> => ((await w.x.w.t.admin`select 1 from company_match_runs where state = 'waiting' and held_by is not null`) as unknown[]).length > 0
/** The next client of Support. */
const comes = (round: number) => put(w.support, 'clients', [w.lists.left[round]!], new Date().toISOString())
/** Nobody has heard of the worker that held it, and whoever had its job is gone. */
async function minutesLater(): Promise<void> {
  await w.x.w.t.admin`update company_match_runs set held_until = now() - interval '1 second' where held_until is not null`
  await w.x.w.t.admin`delete from jobs where kind in (${MATCH_JOB}, ${MATCH_DUE_JOB}) and status in ('queued', 'running', 'done')`
  await look()
}
/** The one that has the match at this moment, or the older one. */
async function killsOne(): Promise<void> {
  const [job] = (await w.x.w.t.admin`select locked_by as worker from jobs where kind = ${MATCH_JOB} and status = 'running'`) as Array<{ worker: string }>
  const both = await Promise.all(programs)
  const at = Math.max(0, both.findIndex((program) => program.entries().some(({ event, worker_id: worker }) => event === 'worker_started' && worker === job?.worker)))
  both[at]!.kill('SIGKILL')
  programs = programs.filter((_, one) => one !== at)
}
/** What the service has confirmed: pair, answer. */
const confirmed = new Map<string, 'same' | 'other'>()
/** Somebody looks at the next pairs and decides them one after the other, while the lists are matched. Of a pair that a match has just taken away they hear that it is gone. */
async function decides(): Promise<void> {
  w.x.w.clock.now = Date.now()
  const { pairs } = MapMatchLook.parse(await w.ok(w.call(w.x.P.admin, 'POST', `/matches/${ENTRY}/look`, {})))
  for (const { from, to } of pairs.slice(0, 4)) {
    const answer = w.lists.truth.get(from[0]!) === to[0] ? 'same' : 'other'
    const { status, body } = await w.call(w.x.P.admin, 'POST', `/matches/${ENTRY}/answers`, { from, to, answer })
    if (status === 200) confirmed.set(`${from[0]} ${to[0]}`, answer)
    else expect([status, ['gone', 'answered'].includes((body as { error: { details: { reason: string } } }).error.details.reason)]).toEqual([409, true])
  }
}
/**
 * In each round a record comes, its night comes, and the program that is at it is killed. `meanwhile`: what somebody does while it is matched. Returns how many nights the other program
 * went on with.
 */
async function killedNights({ takes, works, from, meanwhile }: { takes: number; works: number; from: number; meanwhile?: () => Promise<void> }): Promise<number> {
  const next = numbersFrom(Number(process.env.KILLS_FROM ?? 2443) + from)
  const before = (await runs()).length
  let cut = 0
  for (let round = 1; round <= KILLS; round++) {
    await comes(from + round - 1)
    await nightComes()
    const doing = meanwhile?.()
    const isDone = () => isOver(before + round)
    // in one of three rounds at any moment, also while the night is ordered, and else while the lists are read, compared and written
    if (round % 3 === 0) await Bun.sleep(next() * takes)
    else {
      await comesAbout(isTaken, 60_000)
      await Bun.sleep(next() * works * 0.8)
    }
    await killsOne()
    programs.push(start())
    // the one that is left does its own work to the end. What the killed one had, waits
    if (!(await comesAbout(isDone, takes * 3))) {
      cut += 1
      await minutesLater()
    }
    if (!(await comesAbout(isDone, 60_000))) throw new Error(`It did not come about in round ${round}: ${JSON.stringify((await runs()).slice(-2))}`)
    await Promise.all([...programs, doing])
  }
  return cut
}
/** The closed processes that compare, as the machine lists them. */
const closedProcesses = (): string[] => readdirSync('/proc').filter((id) => {
  if (!/^\d+$/.test(id)) return false
  try { return readFileSync(`/proc/${id}/cmdline`, 'utf8').includes(MATCH_PROCESS.child) } catch { return false }
})

beforeAll(async () => {
  w = await matchWorld(LISTS)
  // the programs have the time of now
  w.x.w.clock.now = Date.now()
  await w.write('object', objectEntry('client', 'sales.clients', 'support'))
  await w.write('object', objectEntry('customer', 'sales.customers_of_crm', 'crm'))
  await w.write('match', matchEntry({ to: { object: 'customer', changed: 'changed_at' } }))
  for (const key of ['object/client', 'object/customer', `match/${ENTRY}`]) await w.approve(key)
  // the clients that come later, each of them with a partner
  const later = w.lists.left.slice(0, 2 * KILLS + 2).map(([no]) => Number(no))
  await w.support.admin.query('delete from sales.clients where "No" = any($1::int[])', [later])
  door = doorTo(w.x.w.t.url)
  await door.open()
  programs.push(start(), start())
  await Promise.all(programs)
}, 180_000)
afterAll(async () => {
  for (const program of programs) (await program.catch(() => null))?.kill('SIGKILL')
  await door?.close()
  await w?.close()
}, 60_000)

test(`${KILLS} kills while lists are matched at night: each night is done once, and the other program goes on`, async () => {
  await w.ok(w.call(w.x.P.admin, 'PUT', `/matches/${ENTRY}/kept`, { keep: true }))
  expect(await comesAbout(() => isOver(1), 60_000)).toBe(true)
  const first = MapMatch.parse(await w.ok(w.call(w.x.P.admin, 'GET', `/matches/${ENTRY}`)))
  // how long a night takes when nobody is killed
  await comes(0)
  const begun = performance.now()
  await nightComes()
  expect(await comesAbout(isTaken, 60_000)).toBe(true)
  const taken = performance.now()
  expect(await comesAbout(() => isOver(2), 60_000)).toBe(true)
  const [takes, works] = [performance.now() - begun, performance.now() - taken]

  const cut = await killedNights({ takes, works, from: 1 })

  const nights = (await runs()).filter(({ why }) => why === 'night')
  console.info(`[one-3] ${KILLS} kills in nights of ${Math.round(takes)} ms, ${Math.round(works)} ms of them for the lists: ${cut} nights were gone on with by the other program, ${nights.filter(({ tries }) => tries > 1).length} were begun again`)
  // each night found the one record that had come, whoever did it and however often it was begun
  expect(nights.map(({ state, kind, reason, news }) => ({ state, kind, reason, news }))).toEqual(Array.from({ length: KILLS + 1 }, () => ({ state: 'done', kind: 'new', reason: null, news: { from: 1, to: 0, gone: 0 } })))
  const last = MapMatch.parse(await w.ok(w.call(w.x.P.admin, 'GET', `/matches/${ENTRY}`)))
  expect(last.runs[0]!.numbers!.lefts).toBe(first.runs[0]!.numbers!.lefts + KILLS + 1)
  const pairs = await w.env.db.withOrg(w.x.A, (tx) => keptPairs(w.env, tx, ENTRY), { name: 'test' })
  expect(new Set(pairs.map(({ left }) => left)).size).toBe(pairs.length)
  expect(pairs.filter(({ result }) => result === 'same')).toHaveLength(last.runs[0]!.numbers!.same)
  const { truth } = w.lists
  const came = w.lists.left.slice(0, KILLS + 1).map(([no]) => String(no)).filter((no) => truth.has(no))
  const found = pairs.filter(({ left, result }) => result === 'same' && came.includes(left))
  expect(found.filter(({ left, right }) => truth.get(left) !== right)).toEqual([])
  expect(found.length).toBeGreaterThan(came.length * 0.7)
  expect(cut).toBeGreaterThan(KILLS / 5)
}, 120_000 + KILLS * 20_000)

test(`${KILLS} kills while somebody decides the doubtful pairs (ONE-4): each answer is there once, and the pairs of the last night say what people said`, async () => {
  const times = { takes: 1_500, works: 1_200, from: KILLS + 1 }
  const cut = await killedNights({ ...times, meanwhile: decides })
  const ended = (await runs()).slice(-KILLS)
  console.info(`[one-4] ${confirmed.size} pairs decided in ${KILLS} nights with a kill, ${cut} gone on with by the other program, ${ended.filter(({ kind }) => kind === 'all').length} read everything`)
  expect(ended.map(({ state, reason }) => [state, reason])).toEqual(ended.map(() => ['done', null]))
  expect(confirmed.size).toBeGreaterThan(KILLS * 2)
  const [lists, ...others] = (await w.x.w.t.admin`select distinct lists from company_match_answers`) as Array<{ lists: string }>
  expect(others).toEqual([])
  const read = () => w.env.db.withOrg(w.x.A, async (tx) => ({ said: await answersOf(w.env, tx, ENTRY, lists!.lists), pairs: await keptPairs(w.env, tx, ENTRY) }), { name: 'test' })
  const { said, pairs } = await read()
  expect(said.map(({ left, right, said: answer }) => [`${left} ${right}`, answer]).toSorted()).toEqual([...confirmed].toSorted())
  const now = new Map(pairs.map((pair) => [`${pair.left} ${pair.right}`, pair]))
  for (const [pair, answer] of confirmed) expect([pair, now.get(pair)?.result ?? null, now.get(pair)?.answer != null]).toEqual(answer === 'same' ? [pair, 'same', true] : [pair, null, false])
  // and the numbers beside them are those of the pairs
  const { kept } = MapMatch.parse(await w.ok(w.call(w.x.P.admin, 'GET', `/matches/${ENTRY}`)))
  expect([kept!.numbers!.same, kept!.numbers!.look]).toEqual([pairs.filter(({ result }) => result === 'same').length, pairs.filter(({ result }) => result === 'look').length])
}, 120_000 + KILLS * 20_000)

test('the database of the platform is away in the middle of a match: both programs live on, and the match ends once', async () => {
  // after an answer the next night reads everything, and here one record is to be new
  const count = (await runs()).length + 1
  await nightComes()
  expect(await comesAbout(() => isOver(count), 60_000)).toBe(true)
  await comes(2 * KILLS + 1)
  await nightComes()
  expect(await comesAbout(isTaken, 60_000)).toBe(true)
  await door.close()
  await Bun.sleep(AWAY_MS)
  expect((await Promise.all(programs)).map(({ proc }) => proc.exitCode)).toEqual([null, null])
  await door.open()
  // the one that had it writes its end as soon as it can, or the run is taken again when nobody has heard of it for a minute
  if (!(await comesAbout(() => isOver(count + 1), 10_000))) await minutesLater()
  expect(await comesAbout(() => isOver(count + 1), 90_000)).toBe(true)
  expect((await runs()).at(-1)).toMatchObject({ why: 'night', state: 'done', kind: 'new', reason: null, news: { from: 1, to: 0, gone: 0 } })
  // a closed process ends with the program that started it
  for (const program of programs.splice(0)) (await program).kill('SIGKILL')
  expect(await comesAbout(async () => closedProcesses().length === 0, 5_000)).toBe(true)
}, 150_000 + AWAY_MS)
