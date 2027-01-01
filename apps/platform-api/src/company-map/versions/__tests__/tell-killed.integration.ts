/**
 * CMP-7 (#2439): the service is killed while it tells people that an entry of the company map changed. It runs twice, as the real program (`main()`). In each round a number changes, its time
 * comes, and after a moment that is another one each time the program that is at it gets SIGKILL. The other one goes on, and a new one begins. Afterwards everybody has heard of each change once.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { from } from '../../__tests__/company-world.ts'
import { TELL_JOB } from '../tell.ts'
import { reportUse } from '../uses.ts'
import { LOOK, versionsWorld, type VersionsWorld } from './versions-world.ts'

/** `KILLS=30` for the long run. Several beside each other: another `KILLS_FROM` for each. */
const KILLS = Math.min(100, Math.max(1, Number(process.env.KILLS ?? 6)))
const PEOPLE = 120

let m: VersionsWorld
let programs: Promise<PlatformProcess>[] = []
const start = async (): Promise<PlatformProcess> => {
  const program = spawnOnDb(m.w.t.url, {})
  await program.waitForListening(60_000)
  return program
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
async function comesAbout(what: () => Promise<boolean>, ms: number): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(20)) if (await what()) return true
  return false
}
const head = async () => (await m.w.t.admin`select version, told_version as told from company_maps where org_id = ${m.c.orgA.id}`)[0] as { version: number; told: number }
const isTold = async () => { const { version, told } = await head(); return version === told }
const timeComes = () => m.w.t.admin`insert into jobs (id, kind, payload, max_attempts) values (gen_random_uuid(), ${TELL_JOB}, '{}'::jsonb, 1)`
const changes = async (round: number) => {
  // it has rested for a while by the clock of the programs
  m.w.clock.now = Date.now() - 10 * 60_000
  await m.alter('number/turnover', { formula: `sum(amount) * ${round + 2}` })
}
/** The one that is at it at this moment, or the older one. */
async function killsOne(): Promise<void> {
  const [job] = (await m.w.t.admin`select locked_by as worker from jobs where kind = ${TELL_JOB} and status = 'running'`) as Array<{ worker: string }>
  const both = await Promise.all(programs)
  const at = Math.max(0, both.findIndex((program) => program.entries().some(({ event, worker_id: worker }) => event === 'worker_started' && worker === job?.worker)))
  both[at]!.kill('SIGKILL')
  programs = programs.filter((_, one) => one !== at)
}

beforeAll(async () => {
  m = await versionsWorld('tellkill')
  // each version is later than the one before, and all of them have rested for a while
  m.w.clock.now = Date.now() - 10 * 60_000
  await m.source('CRM')
  await m.addApproved('object/invoice', { source: from('crm', 'crm.invoices') })
  await m.addApproved('number/turnover', { title: 'Turnover', source: from('crm') })
  const sql = m.w.t.admin
  await sql`insert into users (id, primary_email, display_name, email_verified) select gen_random_uuid(), 'told-' || n || '@acme.test', 'Told ' || n, true from generate_series(1, ${PEOPLE}) n`
  await sql`insert into memberships (org_id, user_id, role) select ${m.c.orgA.id}, id, 'editor' from users where primary_email::text like 'told-%'`
  // an answer that each of them kept. (What the terms of Specs use is written by a job of the program itself, CMP-6.)
  const pages = (await sql`
    insert into data_pages (org_id, id, connection_id, title, statement, look, opens_with, kept, kept_rules, kept_at, created_by, created_at, updated_at)
    select ${m.c.orgA.id}, gen_random_uuid(), c.id, 'Answer of ' || u.display_name, 'select 1', ${JSON.stringify(LOOK)}::text::jsonb, 'again', '{}'::jsonb, ${'0'.repeat(64)}, now(), u.id, now(), now()
    from data_connections c, users u where c.org_id = ${m.c.orgA.id} and lower(c.name) = 'crm' and u.primary_email::text like 'told-%' returning id`) as unknown as Array<{ id: string }>
  expect(pages).toHaveLength(PEOPLE)
  await m.inA(async (tx) => { for (const { id } of pages) await reportUse(tx, { part: 'answer', id, entries: [{ kind: 'number', id: 'turnover' }], version: null, at: m.w.clock.now }) })
  await sql`update company_maps set told_version = version where org_id = ${m.c.orgA.id}`
  programs.push(start(), start())
  await Promise.all(programs)
}, 180_000)
afterAll(async () => {
  for (const program of programs) (await program.catch(() => null))?.kill('SIGKILL')
  await m?.w.close()
}, 60_000)

test(`${KILLS} kills while people are told: each of them hears of each change once`, async () => {
  const next = numbers(Number(process.env.KILLS_FROM ?? 2439))
  // how long it takes when nobody is killed
  await changes(0)
  const isRunning = async () => ((await m.w.t.admin`select 1 from jobs where kind = ${TELL_JOB} and status = 'running'`) as unknown[]).length > 0
  await timeComes()
  expect(await comesAbout(isRunning, 60_000)).toBe(true)
  const begun = performance.now()
  expect(await comesAbout(isTold, 60_000)).toBe(true)
  const takes = performance.now() - begun

  let cut = 0
  for (let round = 1; round <= KILLS; round++) {
    await changes(round)
    await timeComes()
    await comesAbout(async () => (await isRunning()) || (await isTold()), 60_000)
    await Bun.sleep(next() * takes)
    await killsOne()
    if (!(await isTold())) cut += 1
    programs.push(start())
    // a minute later the clock looks again, and the other program is there
    await m.w.t.admin`delete from jobs where kind = ${TELL_JOB} and status in ('queued', 'running', 'done')`
    await timeComes()
    if (!(await comesAbout(isTold, 60_000))) throw new Error(`It did not come about in round ${round}: ${JSON.stringify(await head())}`)
    await Promise.all(programs)
  }

  console.info(`[cmp-7] ${KILLS} kills while ${PEOPLE} people are told, which takes ${Math.round(takes)} ms: ${cut} of them were cut off and begun again`)
  const rows = (await m.w.t.admin`
    select user_id as who, count(*)::int as n, count(distinct payload->>'at')::int as changes from notifications where org_id = ${m.c.orgA.id} and type = 'company_map.changed' group by user_id`) as unknown as Array<{ n: number; changes: number }>
  expect(rows.length).toBe(PEOPLE)
  expect(rows.filter(({ n, changes: each }) => n !== KILLS + 1 || each !== KILLS + 1)).toEqual([])
  expect(cut).toBeGreaterThan(KILLS / 5)
}, 60_000 + KILLS * 60_000)
