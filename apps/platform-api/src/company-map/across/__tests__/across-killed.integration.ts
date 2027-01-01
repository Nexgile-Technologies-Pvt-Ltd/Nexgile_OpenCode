/**
 * ACR-3 (#2458): the real program is killed (`kill -9`) at another moment of a question over two sources in each round, and then the database of the platform goes away for a while. Another
 * program runs beside it. What was cut gives nobody a number and is in the record as lost, the other program answers the same question rightly at once, and nothing of the dead one goes on: no
 * question at a source, and no closed process with the rows of both.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { CompanyMapNumberValue } from '@nexgile/platform-client'
import { comesAbout, doorTo, numbersFrom } from '../../../../test/helpers/kills.ts'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { acceptLegalDocuments, authHeaders } from '../../../../test/helpers/sign-in.ts'
import { BASE } from '../../../../test/helpers/two-orgs.ts'
import { HERE } from '../../../data-connections/__tests__/data-world.ts'
import { acrossView } from '../asked.ts'
import { type AcrossWorld, acrossWorld, CUSTOMERS, euros, INVOICES, regionOf } from './across-world.ts'

/** `KILLS=30` for the long run. Several beside each other: another `KILLS_FROM` for each. */
const KILLS = Math.min(100, Math.max(1, Number(process.env.KILLS ?? 6)))
/** So long is the database of the platform away. `AWAY_MS=30000` for the long run. */
const AWAY_MS = Math.min(60_000, Number(process.env.AWAY_MS ?? 3_000))
/** The turnover of each region: the region is in the CRM, and the invoices are in the ERP. */
const RIGHT = Object.fromEntries(['North', "South's"].map((region) => [region, euros(INVOICES.filter(({ customer }) => regionOf(customer) === region).reduce((sum, { cents }) => sum + cents, 0))]))

interface Program { process: PlatformProcess; port: number }
let a: AcrossWorld
let door: ReturnType<typeof doorTo>
const programs = new Set<PlatformProcess>()
const start = async (url = a.x.w.t.url): Promise<Program> => {
  const process = spawnOnDb(url, { PLATFORM_ROLE: 'api', PLATFORM_PUBLIC_URL: BASE, PLATFORM_RATE_LIMIT_FACTOR: '1000', PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: HERE.join(',') })
  programs.add(process)
  return { process, port: (await process.waitForListening(60_000)).publicPort }
}
const mayAsk = ({ port }: Program) => acceptLegalDocuments(`http://127.0.0.1:${port}`, a.editor.cookie, { headers: { origin: BASE } })
/** The number of each region, or the words of the refusal. Null: the program went away before it answered. */
async function ask(port: number): Promise<Record<string, string | null> | string | null> {
  try {
    const answer = await fetch(`http://127.0.0.1:${port}/api/v1/orgs/${a.x.A}/company-map/numbers/turnover-of-regions/value?by=customer.region`, { headers: authHeaders(a.editor, BASE) })
    const body = await answer.json() as { error?: { code: string } }
    return answer.ok ? Object.fromEntries((CompanyMapNumberValue.parse(body).lines ?? []).map(({ of, value }) => [of[0], value])) : `${answer.status} ${body.error?.code}`
  } catch {
    return null
  }
}
/** What the sources work on at this moment, for whoever reads there. */
const atWork = async (): Promise<number> => {
  const all = await Promise.all([a.crmShop, a.erpShop].map((shop) => shop.admin.query(`select 1 from pg_stat_activity where usename = $1 and state = 'active'`, [shop.reader])))
  return all.reduce((sum, { rows }) => sum + rows.length, 0)
}
/** The closed processes that put rows together, which belong to this program. The rows of both sources are in them. */
function closedOf(program: PlatformProcess): string[] {
  const parents = new Map(readdirSync('/proc').filter((id) => /^\d+$/.test(id)).flatMap((id) => {
    try { return [[id, /^PPid:\s+(\d+)/m.exec(readFileSync(`/proc/${id}/status`, 'utf8'))![1]!] as const] } catch { return [] }
  }))
  const isOf = (id: string | undefined): boolean => id !== undefined && id !== '0' && (id === String(program.proc.pid) || isOf(parents.get(id)))
  return [...parents.keys()].filter((id) => isOf(id) && isClosed(id))
}
const isClosed = (id: string): boolean => {
  try { return readFileSync(`/proc/${id}/cmdline`, 'utf8').includes('data-across/src/join/child.ts') } catch { return false }
}
const records = async () => (await a.sql`select id, state, reason, row_count as rows from data_questions_across order by asked_at, id`) as unknown as Array<{ id: string; state: string; reason: string | null; rows: number | null }>
/** Nobody has heard of what the dead one was asking, and the next round of the clock looks. */
const aWhileLater = async (): Promise<void> => {
  await a.sql`update data_questions_across set seen_at = seen_at - interval '10 minutes' where state = 'running'`
  await a.sql`update data_questions set seen_at = seen_at - interval '10 minutes' where state = 'running'`
  // the clock of this process stands still while the programs work, for ten minutes with 30 kills
  a.x.w.clock.now = Date.now()
  await a.x.due()
}

beforeAll(async () => {
  a = await acrossWorld()
  a.x.w.clock.now = Date.now()
  await a.write('number/turnover-of-regions', { title: 'Turnover of our regions', thing: 'customer', formula: 'turnover', unit: 'EUR' })
  await a.approve('number/turnover-of-regions')
  // each source needs a moment for its rows
  for (const shop of [a.crmShop, a.erpShop]) await shop.admin.query(`create or replace function sales.waits() returns boolean language plpgsql volatile security definer as $$ begin perform pg_sleep(0.0005); return true; end $$`)
  door = doorTo(a.x.w.t.url)
  await door.open()
}, 120_000)
afterAll(async () => {
  for (const one of programs) one.kill('SIGKILL')
  await door?.close()
  await a?.close()
}, 60_000)

test(`${KILLS} kills in the middle of a question over two sources: nobody gets half a number, the other program has the right one at once, and nothing of the dead one goes on`, async () => {
  const next = numbersFrom(Number(process.env.KILLS_FROM ?? 2458))
  let [now, other] = await Promise.all([start(), start()])
  await mayAsk(now)
  // a program that has just begun is slower
  expect(CUSTOMERS).toBe(400)
  expect(await Promise.all([ask(now.port), ask(other.port)])).toEqual([RIGHT, RIGHT])
  const begun = performance.now()
  await ask(now.port)
  const takes = performance.now() - begun
  const before = (await records()).length
  // that is looked for below, so it has to be there now
  expect(closedOf(now.process).length).toBeGreaterThan(0)
  let cut = 0
  for (let round = 1; round <= KILLS; round++) {
    const following = start()
    const first = ask(now.port)
    await Bun.sleep(next() * takes * 0.95)
    const closed = closedOf(now.process)
    now.process.kill('SIGKILL')
    const [gone, there] = await Promise.all([first, ask(other.port)])
    expect([round, there]).toEqual([round, RIGHT])
    if (gone === null) cut += 1
    else expect([round, gone]).toEqual([round, RIGHT])
    // neither a question at a source nor the process with the rows of both is there longer than a moment
    expect([round, await comesAbout(async () => (await atWork()) === 0 && !closed.some(isClosed), 15_000)]).toEqual([round, true])
    now = other
    other = await following
    expect([round, await ask(other.port)]).toEqual([round, RIGHT])
  }
  await aWhileLater()
  const all = (await records()).slice(before)
  console.info(`[acr-3] ${KILLS} kills within ${Math.round(takes)} ms: ${cut} questions were cut, ${all.filter(({ reason }) => reason === 'lost').length} of them were in the record`)
  expect(cut).toBeGreaterThan(KILLS / 3)
  // who was cut before anything was written down is in no record, and nothing else is missing. Nor was anything asked twice: the place of a dead one at a source is free only after half a
  // minute, and whoever waits that long for it keeps the connection
  expect(new Set(all.map(({ state, reason }) => `${state} ${reason}`))).toEqual(new Set(['ok null', 'stopped lost']))
  expect(all.length).toBeLessThanOrEqual(3 * KILLS)
  expect(all.filter(({ state }) => state === 'ok').length).toBeGreaterThanOrEqual(3 * KILLS - cut)
  const lost = all.filter(({ state }) => state !== 'ok')
  expect(lost.every(({ rows }) => rows === null)).toBe(true)
  // whoever looks at it sees no part that still runs
  for (const { id } of lost) expect(acrossView((await a.record(id))!, { userId: a.editor.userId, manages: true, open: new Set() }).parts.filter(({ state }) => state === 'running')).toEqual([])
  expect((await a.sql`select 1 from data_questions where state = 'running'`) as unknown as unknown[]).toEqual([])
}, 90_000 + KILLS * 40_000)

test(`the database of the platform is away for ${AWAY_MS} ms in the middle of a question: there is the right number or none, and the same program has it again afterwards`, async () => {
  const next = numbersFrom(Number(process.env.KILLS_FROM ?? 2458) + 1)
  const program = await start(door.url())
  const { port } = program
  await mayAsk(program)
  await ask(port)
  const begun = performance.now()
  expect(await ask(port)).toEqual(RIGHT)
  const takes = performance.now() - begun
  const ends: string[] = []
  for (let round = 1; round <= 4; round++) {
    const one = ask(port)
    await Bun.sleep(next() * takes)
    await door.close()
    await Bun.sleep(AWAY_MS)
    await door.open()
    const got = await one
    ends.push(typeof got === 'string' ? got : got === null ? 'none' : 'right')
    // an error is never said as a number, and a number is never half of one
    if (got !== null && typeof got !== 'string') expect([round, got]).toEqual([round, RIGHT])
    expect([round, await comesAbout(async () => JSON.stringify(await ask(port)) === JSON.stringify(RIGHT), 20_000)]).toEqual([round, true])
    expect([round, await comesAbout(async () => (await atWork()) === 0, 15_000)]).toEqual([round, true])
  }
  await aWhileLater()
  console.info(`[acr-3] the database away for ${AWAY_MS} ms, four times: ${ends.join(', ')}`)
  expect((await a.sql`select 1 from data_questions_across where state = 'running'`) as unknown as unknown[]).toEqual([])
}, 120_000 + AWAY_MS * 8)
