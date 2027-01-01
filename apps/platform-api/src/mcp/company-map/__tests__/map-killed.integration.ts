/**
 * USE-8 (#2472): the real program is killed (`kill -9`) at another moment of a call in each round, while a second copy runs beside it. The other AI tool sends the same call once more, to the copy that is
 * left. Each proposal stands in the map once and is on the record once, never a part of a call, and a question has its whole answer or none. Then PostgreSQL of the platform goes away in the middle.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { acceptLegalDocuments } from '../../../../test/helpers/sign-in.ts'
import { BASE } from '../../../../test/helpers/two-orgs.ts'
import { lookWhatIsDue } from '../../../data-connections/jobs.ts'
import { HERE } from '../../../data-connections/__tests__/data-world.ts'
import { TURNOVER_OF_OPEN } from '../../../company-map/across/__tests__/across-world.ts'
import { call, mapWorld, messagesIn, type MapWorld, type SignIn } from './map-world.ts'

/** `KILLS=30` and `AWAY_SECONDS=30` for the long run. Several beside each other: another `KILLS_FROM` for each. */
const KILLS = Math.min(100, Math.max(1, Number(process.env.KILLS ?? 6)))
const AWAY_SECONDS = Math.min(60, Math.max(1, Number(process.env.AWAY_SECONDS ?? 2)))
/** As many as one call may have. */
const MANY = 20


let a: MapWorld
let eddie: SignIn
type Copy = { process: PlatformProcess; port: number }
const copies: Promise<Copy>[] = []
const start = async (url = a.x.w.t.url): Promise<Copy> => {
  const process = spawnOnDb(url, { PLATFORM_ROLE: 'api', PLATFORM_PUBLIC_URL: BASE, PLATFORM_RATE_LIMIT_FACTOR: '1000', PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: HERE.join(',') })
  return { process, port: (await process.waitForListening(60_000)).publicPort }
}
interface Came { isError: boolean; text: string; answer: any }
/** Null: the program went away before it answered. */
async function use(port: number, name: string, args: Record<string, unknown>): Promise<Came | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST', body: JSON.stringify(call(name, args, { progressToken: 'p' })), headers: { host: new URL(BASE).host, 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${eddie.token}` },
    })
    const text = await res.text()
    const body = messagesIn(text, res.headers.get('content-type')).find((one) => one.method === undefined)
    if (!body?.result) return null
    return { isError: body.result.isError === true, text: body.result.content[0].text, answer: body.result.structuredContent }
  } catch {
    return null
  }
}
/** As a tool does it: the same call again until it is answered. Somebody who was told to wait a second waits. */
async function again(port: number, name: string, args: Record<string, unknown>): Promise<Came> {
  for (let tries = 0; ; tries++) {
    const came = await use(port, name, args)
    if (came && !came.isError) return came
    if (tries === 80) throw new Error(JSON.stringify(came))
    await Bun.sleep(250)
  }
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
const numberOf = async (text: string, values: unknown[] = []): Promise<number> => ((await a.sql.unsafe(`select count(*)::int as n from ${text}`, values as never)) as unknown as [{ n: number }])[0].n
const inMap = (round: string): Promise<number> => numberOf(`company_map_entries where org_id = $1 and entry_id like $2`, [a.x.A, `round-${round}-%`])
const proposals = (round: string) => Array.from({ length: MANY }, (_, at) => ({ kind: 'word', content: { title: `Round ${round} ${at}`, description: 'Of a test.' }, from: 'a page' }))
const cameIn = async (): Promise<number> => ((await a.sql`
  select coalesce(sum((details->>'added')::int), 0)::int as n from audit_events where org_id = ${a.x.A} and action = 'company_map.drafts_put' and details->>'from' like 'mcp-%'`) as unknown as [{ n: number }])[0].n
/** What a program that is gone held is free a minute later, and twenty seconds later nobody says any more that its question runs. */
async function laterOn(): Promise<void> {
  await a.sql`update idempotency_keys set attempt_started_at = attempt_started_at - interval '61 seconds' where state = 'in_progress'`
  await a.sql`update data_questions set seen_at = seen_at - interval '20 seconds' where state = 'running'`
}

beforeAll(async () => {
  a = await mapWorld()
  a.x.w.clock.now = Date.now()
  eddie = await a.signIn(a.editor)
  copies.push(start(), start())
  const { port } = await copies[0]!
  await copies[1]
  await acceptLegalDocuments(`http://127.0.0.1:${port}`, a.editor.cookie, { headers: { origin: BASE } })
}, 180_000)
afterAll(async () => {
  for (const copy of copies) (await copy.catch(() => null))?.process.kill('SIGKILL')
  await a?.close()
}, 60_000)

test(`${KILLS} kills while a tool proposes: every proposal is there once, and never a part of a call`, async () => {
  const next = numbers(Number(process.env.KILLS_FROM ?? 2472))
  const [first] = copies
  await again((await first!).port, 'company_map_propose', { proposals: proposals('warm') })
  const begun = performance.now()
  await again((await first!).port, 'company_map_propose', { proposals: proposals('calm') })
  const takes = performance.now() - begun
  let [cut, kept] = [0, 0]
  for (let round = 1; round <= KILLS; round++) {
    const [now, other] = await Promise.all([copies.shift()!, copies[0]!])
    // most tools send no number of their own with a call, and some do
    const args = { proposals: proposals(String(round)), ...(round % 2 === 0 && { requestId: `killed-round-${process.env.KILLS_FROM ?? ''}-${round}` }) }
    // a program that has just begun is slower
    await again(now.port, 'company_map_search', { query: 'customer' })
    const running = use(now.port, 'company_map_propose', args)
    await Bun.sleep(next() * takes * 1.5)
    now.process.kill('SIGKILL')
    const before = await running
    copies.push(start())
    // the database still writes what reached it
    await Bun.sleep(50)
    const there = await inMap(String(round))
    expect([0, MANY]).toContain(there)
    if (!before) { cut += 1; if (there === MANY) kept += 1 }
    await laterOn()
    const { answer } = await again(other.port, 'company_map_propose', args)
    expect([round, new Set(answer.proposals.map(({ entry }: { entry: string }) => entry)).size, answer.proposals.filter(({ became }: { became: string }) => became === 'not_taken'), await inMap(String(round))]).toEqual([round, MANY, [], MANY])
  }
  // on the record each of them came in once. A call that was sent again says there that it brought nothing new
  expect(await cameIn()).toBe((KILLS + 2) * MANY)
  expect(await numberOf(`company_map_entries where org_id = $1 and entry_id like 'round-%' and state <> 'draft'`, [a.x.A])).toBe(0)
  console.info(`[use-8] ${KILLS} kills within ${Math.round(takes * 1.5)} ms of a call with ${MANY} proposals: ${cut} answers were lost, ${kept} of them after everything was written`)
  expect(cut).toBeGreaterThan(KILLS / 5)
}, 60_000 + KILLS * 20_000)

test(`${KILLS} kills while a question is answered: the whole answer or none, and no question runs on without anybody`, async () => {
  const next = numbers(Number(process.env.KILLS_FROM ?? 2472) + 1)
  const should = (await again((await copies[0]!).port, 'data_ask', { question: TURNOVER_OF_OPEN })).answer.rows
  const begun = performance.now()
  expect((await again((await copies[0]!).port, 'data_ask', { question: TURNOVER_OF_OPEN })).answer.rows).toEqual(should)
  const takes = performance.now() - begun
  let cut = 0
  for (let round = 1; round <= KILLS; round++) {
    const [now, other] = await Promise.all([copies.shift()!, copies[0]!])
    // a program that has just begun is slower
    await again(now.port, 'company_map_search', { query: 'customer' })
    const running = use(now.port, 'data_ask', { question: TURNOVER_OF_OPEN })
    await Bun.sleep(next() * takes * 1.3)
    now.process.kill('SIGKILL')
    const before = await running
    copies.push(start())
    if (before) expect([round, before.answer.rows]).toEqual([round, should])
    else cut += 1
    await laterOn()
    expect([round, (await again(other.port, 'data_ask', { question: TURNOVER_OF_OPEN })).answer.rows]).toEqual([round, should])
  }
  console.info(`[use-8] ${KILLS} kills within ${Math.round(takes * 1.3)} ms of a question over two systems: ${cut} answers were lost`)
  // the minute job ends what nobody asks any more, and says so on the record
  for (const table of ['data_questions', 'data_questions_across']) await a.sql.unsafe(`update ${table} set seen_at = seen_at - interval '2 minutes' where state = 'running'`)
  await lookWhatIsDue({ ...a.x.env, now: Date.now })
  for (const table of ['data_questions', 'data_questions_across']) expect([table, await numberOf(`${table} where org_id = $1 and state = 'running'`, [a.x.A])]).toEqual([table, 0])
  expect(cut).toBeGreaterThan(KILLS / 5)
}, 60_000 + KILLS * 20_000)

test(`PostgreSQL of the platform is away for ${AWAY_SECONDS} seconds in the middle: a tool hears that it did not go, and the same call goes when it is back, once`, async () => {
  const own = new URL(a.x.w.t.url)
  const proxy = startTcpProxy({ host: own.hostname, port: Number(own.port || 5432) })
  own.host = `127.0.0.1:${proxy.port}`
  const next = numbers(Number(process.env.KILLS_FROM ?? 2472) + 2)
  const { process: program, port } = await start(own.href)
  try {
    const should = (await again(port, 'data_ask', { question: TURNOVER_OF_OPEN })).answer.rows
    const before = await cameIn()
    for (let round = 1; round <= 3; round++) {
      const args = { proposals: proposals(`away-${round}`), requestId: `postgres-away-${round}` }
      const both = [use(port, 'company_map_propose', args), use(port, 'data_ask', { question: TURNOVER_OF_OPEN })]
      await Bun.sleep(next() * 60)
      proxy.down()
      await Bun.sleep(AWAY_SECONDS * 1_000)
      proxy.up()
      for (const came of await Promise.all(both)) if (came?.isError) expect(came.text).not.toMatch(/postgres|ECONN|127\.0\.0\.1|select /i)
      await laterOn()
      await again(port, 'company_map_propose', args)
      expect([round, await inMap(`away-${round}`), (await again(port, 'data_ask', { question: TURNOVER_OF_OPEN })).answer.rows]).toEqual([round, MANY, should])
    }
    expect(await cameIn()).toBe(before + 3 * MANY)
  } finally {
    program.kill('SIGKILL')
    proxy.stop()
  }
}, 120_000 + AWAY_SECONDS * 8_000)
