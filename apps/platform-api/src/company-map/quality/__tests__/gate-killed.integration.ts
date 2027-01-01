/**
 * PRV-2 (#2477): the real program is killed (`kill -9`) at another moment of each round, from the moment in which somebody approves until it is decided whether the new version counts. The next program
 * goes on. At no moment does a version count that nobody measured, each one is decided once, and whoever may approve hears once of one that answers worse.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { acceptLegalDocuments, authHeaders } from '../../../../test/helpers/sign-in.ts'
import { BASE } from '../../../../test/helpers/two-orgs.ts'
import { HERE } from '../../../data-connections/__tests__/data-world.ts'
import { MEASURE_DUE_JOB } from '../work.ts'
import { CHECK, COUNT, type QualityWorld, qualityWorld } from './quality-world.ts'

/** `KILLS=30` and `AWAY_SECONDS=30` for the long run. */
const AWAY_SECONDS = Math.min(60, Math.max(1, Number(process.env.AWAY_SECONDS ?? 2)))
const KILLS = Math.min(100, Math.max(1, Number(process.env.KILLS ?? 6)))
const [GOOD, BAD] = ['direct/scripted-0a1b2c3d', 'direct/scripted-0a1b2c3e']
const QUESTIONS = 4
const WORSE = 2

let q: QualityWorld
let model: ReturnType<typeof Bun.serve>
let spare: Promise<{ process: PlatformProcess; port: number }>
const start = async (url = q.w.w.t.url) => {
  const process = spawnOnDb(url, { PLATFORM_PUBLIC_URL: BASE, PLATFORM_RATE_LIMIT_FACTOR: '1000', PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: HERE.join(','), PLATFORM_DIRECT_MODEL_FAKE_URL: `http://127.0.0.1:${model.port}/v1` })
  return { process, port: (await process.waitForListening(60_000)).publicPort }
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
const sql = () => q.w.w.t.admin
const useModel = (name: string) => sql()`update org_ai_connections set default_model = ${name} where org_id = ${q.A}`

interface Now { version: number; state: string; held: number | null; model: string | null; measureId: string | null; waiting: number; measured: number | null }
/** All of it at one moment. `measured`: the newest version that a measurement went through to its end. */
const now = async () => ({ ...((await sql()`
  select m.version, g.state, g.counts_version as held, g.model, g.measure_id as "measureId", (select count(*)::int from company_map_measures w where w.org_id = m.org_id and w.state = 'waiting') as waiting,
    (select max(w.version) from company_map_measures w where w.org_id = m.org_id and w.state = 'done') as measured
  from company_maps m left join company_map_gates g on g.org_id = m.org_id where m.org_id = ${q.A}`)[0] as Now) })
/** The clock of the program goes on by two minutes for what waits, and looks. */
async function minutesLater(): Promise<void> {
  await sql()`update company_map_gates set since = since - interval '2 minutes', touched_at = touched_at - interval '2 minutes' where state = 'waits' and measure_id is null`
  await sql()`insert into jobs (id, kind, payload, max_attempts) select gen_random_uuid(), ${MEASURE_DUE_JOB}, '{}'::jsonb, 1 where not exists (select 1 from jobs where kind = ${MEASURE_DUE_JOB} and status = 'queued' and run_at <= now())`
}
async function approve(port: number, key: string): Promise<boolean> {
  const { digest: seen, revision } = (await q.w.app.call(q.P.admin, 'GET', `/api/v1/orgs/${q.A}/company-map/entries/${key}`)).body as { digest: string; revision: number }
  try {
    const answer = await fetch(`http://127.0.0.1:${port}/api/v1/orgs/${q.A}/company-map/entries/${key}`, { method: 'POST', headers: { ...authHeaders(q.P.admin, BASE), 'content-type': 'application/json' }, body: JSON.stringify({ decision: 'approve', seen, revision, note: '' }) })
    if (answer.status !== 200) throw new Error(`approving answered ${answer.status} ${(await answer.text()).slice(0, 400)}`)
    return true
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('approving answered')) throw error
    return false
  }
}
const isDecided = ({ state, waiting }: Now): boolean => state !== 'waits' && waiting === 0
async function decided(version: number): Promise<Now> {
  let last: Now | null = null
  for (const end = Date.now() + 30_000; Date.now() < end; await Bun.sleep(25)) {
    last = await now()
    if (last.version >= version && isDecided(last)) return last
    if (last.state === 'waits' && last.measureId === null) await minutesLater()
  }
  throw new Error(`It was not decided: ${JSON.stringify(last)}`)
}

beforeAll(async () => {
  q = await qualityWorld()
  q.w.w.clock.now = Date.now()
  await sql()`update org_ai_connections set models = ${JSON.stringify([GOOD, BAD])}::text::jsonb, default_model = ${GOOD} where org_id = ${q.A}`
  await q.map.add('object/customer', { title: 'Customer' })
  for (let n = 1; n <= QUESTIONS; n++) await q.add(`How many customers in question ${n}?`, { kind: 'number', is: '200', also: [] }, { who: q.P.admin })
  model = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(req) {
      const sent = await req.text()
      const { model: name } = JSON.parse(sent) as { model: string }
      const question = Number(/in question (\d)/.exec(sent)?.[1] ?? 0)
      await Bun.sleep(60)
      const isWrong = BAD.endsWith(name) && question <= WORSE
      const args = JSON.stringify({ source: 'shop', sql: isWrong ? 'select count(*) as n from sales.orders' : COUNT, check_sql: isWrong ? 'select sum(1) as n from sales.orders' : CHECK, row: 'last', unit: 'customers' })
      const chunk = (choice: object, usage?: object) => `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: name, choices: [{ index: 0, ...choice }], ...(usage && { usage }) })}\n\n`
      return new Response(chunk({ delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'count', arguments: args } }] } }) + chunk({ delta: {}, finish_reason: 'tool_calls' }, { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }) + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })
    },
  })
  spare = start()
  await acceptLegalDocuments(`http://127.0.0.1:${(await spare).port}`, q.P.admin.cookie, { headers: { origin: BASE } })
}, 180_000)
afterAll(async () => {
  ;(await spare?.catch(() => null))?.process.kill('SIGKILL')
  model?.stop(true)
  await q?.close()
}, 60_000)

test(`${KILLS} kills between an approval and the moment in which the new version counts or not: nothing counts unmeasured, and each one is decided once`, async () => {
  const next = numbers(Number(process.env.KILLS_FROM ?? 2477))
  const say = (n: number | string) => q.w.app.call(q.P.editor, 'POST', `/api/v1/orgs/${q.A}/company-map/entries`, { kind: 'number', content: { id: `n${n}`, title: `Number ${n}`, description: 'Made up for a test.', object: 'customer', formula: 'count()', source: { kind: 'database', ref: 'shop' } } })
  // the first time nothing was right before, and then a good one and one that is worse without a kill, to know how long they take
  const takes: Record<string, number> = {}
  for (const [name, by] of [['first', GOOD], ['good', GOOD], ['worse', BAD]] as const) {
    await useModel(by)
    await say(name)
    const { port } = await spare
    const before = (await now()).version ?? 1
    const begun = performance.now()
    expect(await approve(port, `number/n${name}`)).toBe(true)
    const then = await decided(before + 1)
    takes[name] = performance.now() - begun
    expect([name, then.state, then.held]).toEqual([name, name === 'worse' ? 'worse' : 'rest', name === 'worse' ? before : null])
  }

  let [cut, notApproved, unmeasured] = [0, 0, 0]
  let worseVersions = 1
  for (let round = 1; round <= KILLS; round++) {
    const isWorse = round % 2 === 0
    await useModel(isWorse ? BAD : GOOD)
    await say(round)
    const before = await now()
    const program = await spare
    spare = start()
    const went = approve(program.port, `number/n${round}`)
    let isKilled = false
    const clock = (async () => { while (!isKilled) { const at = await now(); if (at.state === 'waits' && at.measureId === null) await minutesLater(); await Bun.sleep(10) } })()
    await Bun.sleep(next() * takes[isWorse ? 'worse' : 'good']!)
    program.process.kill('SIGKILL')
    isKilled = true
    await Promise.all([went, clock])
    const then = await now()
    const isThere = then.version > before.version
    if (!isDecided(then) || !isThere) cut += 1
    // a version is there and holds back, or it was measured to its end: nothing between the two
    if (isThere && then.held === null && then.measured !== then.version) unmeasured += 1
    const { port } = await spare
    if (!isThere) { notApproved += 1; expect(await approve(port, `number/n${round}`)).toBe(true) }
    // a minute later: what the program that is gone had in its hands is free again
    await sql()`update company_map_measures set held_until = now() - interval '1 second', next_try_at = now() where state = 'waiting' and held_until is not null`
    await sql()`update company_map_asked set held_until = now() - interval '1 second' where held_until is not null`
    await minutesLater()
    const end = await decided(before.version + 1)
    expect([round, end.state, end.version, end.held]).toEqual([round, isWorse ? 'worse' : 'rest', before.version + 1, isWorse ? before.version : null])
    if (isWorse) worseVersions += 1
    expect(await q.map.counts()).toMatchObject({ version: isWorse ? expect.not.stringMatching(/^$/) : await q.map.newest() })
  }
  console.info(`[prv-2] ${KILLS} kills within ${Math.round(takes.good!)} and ${Math.round(takes.worse!)} ms after an approval: ${cut} were cut off, ${notApproved} of them before the approval was written; ${unmeasured} counted unmeasured`)
  expect(unmeasured).toBe(0)
  // each version that is worse is written down once, and each of those who may approve hears of it once
  const waits = (await sql()`select details->>'version' as version, count(*)::int as n from audit_events where action = 'company_map.version_waits' group by 1`) as unknown as Array<{ n: number }>
  expect([waits.length, waits.every(({ n }) => n === 1)]).toEqual([worseVersions, true])
  const told = (await sql()`select user_id, count(*)::int as n from notifications where type = 'company_map.worse' group by 1`) as unknown as Array<{ n: number }>
  expect(told.length).toBeGreaterThan(0)
  expect(told.filter(({ n }) => n !== worseVersions)).toEqual([])
  // no question is left over from a program that is gone
  expect(await q.table('company_map_asked')).toEqual([])
  expect((await q.table('company_map_measured')).filter(({ verdict, again }) => verdict === null || again === 1 || again === 2)).toEqual([])
  expect(cut).toBeGreaterThan(KILLS / 4)
}, 60_000 + KILLS * 60_000)

test(`PostgreSQL of the platform is away for ${AWAY_SECONDS} seconds in the middle of a measurement: it goes on when it is back, and each question has one result`, async () => {
  const own = new URL(q.w.w.t.url)
  const proxy = startTcpProxy({ host: own.hostname, port: Number(own.port || 5432) })
  own.host = `127.0.0.1:${proxy.port}`
  // what the measurements before have left, so that only the one that is looked at is counted
  ;(await spare).process.kill('SIGKILL')
  const program = await start(own.href)
  const next = numbers(Number(process.env.KILLS_FROM ?? 2477))
  await useModel(GOOD)
  const ended = async (id: string, forMs: number): Promise<number> => {
    const begun = performance.now()
    for (let n = 0; performance.now() - begun < forMs; n++) {
      if (((await sql()`select state from company_map_measures where id = ${id}`) as unknown as Array<{ state: string }>)[0]?.state === 'done') return performance.now() - begun
      await Bun.sleep(25)
    }
    throw new Error(`It did not end: ${JSON.stringify((await q.table('company_map_measures')).find((one) => one.id === id))}`)
  }
  const order = async (): Promise<string> => {
    const id = Bun.randomUUIDv7()
    const answer = await fetch(`http://127.0.0.1:${program.port}${q.at('/measures')}`, { method: 'POST', headers: { ...authHeaders(q.P.admin, BASE), 'content-type': 'application/json' }, body: JSON.stringify({ id }) })
    expect([answer.status, (await answer.json() as { id: string }).id]).toEqual([200, id])
    return id
  }
  const found = async (id: string) => (await q.table('company_map_measured')).filter((one) => one.measure_id === id && one.verdict !== null)
  try {
    const takes = await ended(await order(), 30_000)
    let cut = 0
    for (let round = 1; round <= 4; round++) {
      const id = await order()
      await Bun.sleep(next() * takes)
      proxy.down()
      const done = await found(id)
      if (done.length < QUESTIONS) cut += 1
      await Bun.sleep(AWAY_SECONDS * 1000)
      proxy.up()
      // the clock of the program, a minute later
      for (let wait = 0; wait < 20 && ((await q.table('company_map_measures')).find((one) => one.id === id))?.state === 'waiting'; wait++) {
        await sql()`update company_map_measures set held_until = now() - interval '1 second', next_try_at = now() where id = ${id} and state = 'waiting' and held_until < now() + interval '55 seconds'`
        await minutesLater()
        await Bun.sleep(1_000)
      }
      await ended(id, 30_000)
      const results = await found(id)
      expect([round, results.map(({ verdict }) => verdict)]).toEqual([round, Array.from({ length: QUESTIONS }, () => 'right')])
      expect(new Set(results.map(({ question_id }) => question_id)).size).toBe(QUESTIONS)
      // what was counted before it went away was not asked again
      for (const one of done) expect(results.find(({ question_id }) => question_id === one.question_id)?.measured_at).toEqual(one.measured_at)
    }
    expect(cut).toBeGreaterThan(0)
    expect(await q.table('company_map_asked')).toEqual([])
  } finally {
    program.process.kill('SIGKILL')
    proxy.stop()
  }
}, 120_000 + AWAY_SECONDS * 8_000)
