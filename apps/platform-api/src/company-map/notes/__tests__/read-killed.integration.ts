/**
 * CMP-6 (#2438): the service is killed while it reads notes and terms. It runs twice, as the real program (`main()`). In each round people write new sentences, and after a moment that is another
 * one each time the program that reads them gets SIGKILL. The other one goes on, and a new one begins. Afterwards each sentence was read once, and no entry is lost or there twice.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { READ_NOTES_JOB } from '../jobs.ts'
import { type NotesWorld, notesWorld } from './notes-world.ts'

/** `KILLS=30` for the long run. Several beside each other: another `KILLS_FROM` for each. */
const KILLS = Math.min(100, Math.max(1, Number(process.env.KILLS ?? 4)))
/** So many words in each round, and each of them twice: a note and a term, every third pair of which says something else. */
const WORDS = 60

let n: NotesWorld
let sales: string
let programs: Promise<PlatformProcess>[] = []
const start = async (): Promise<PlatformProcess> => {
  const program = spawnOnDb(n.w.t.url, {})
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
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(10)) if (await what()) return true
  return false
}
const count = async (what: string): Promise<number> => ((await n.sql.unsafe(`select count(*)::int as n from ${what}`)) as { n: number }[])[0]!.n
/** Everything that people wrote has been read, and no program is at it. */
const isRead = async () => (await count(`(select 1 from data_notes d where org_id = '${n.A}' and not exists (select 1 from company_map_notes m where m.note_id = d.id) union all select 1 from spec_terms t where org_id = '${n.A}' and not exists (select 1 from company_map_notes m where m.term_id = t.id)) x`)) === 0
const isRunning = async () => (await count(`jobs where kind = '${READ_NOTES_JOB}' and status = 'running'`)) > 0
const order = () => n.sql`insert into jobs (id, org_id, kind, payload, max_attempts) values (gen_random_uuid(), ${n.A}, ${READ_NOTES_JOB}, '{}'::jsonb, 1)`
const people = async (round: number) => {
  await n.sql`
    insert into data_notes (org_id, id, connection_id, term, note, state, person_id, is_from_agent, created_at, updated_at)
    select ${n.A}, gen_random_uuid(), ${sales}, 'word ' || ${round}::int || '-' || i, 'A customer with a paid order in the last ' || i || ' days.', 'kept', ${n.P.member.userId}, false, now() - interval '1 hour', now() from generate_series(1, ${WORDS}) i`
  await n.sql`
    insert into spec_terms (id, org_id, term, term_key, language, meaning, state, source, created_by)
    select gen_random_uuid(), ${n.A}, 'Word ' || ${round}::int || '-' || i, 'word ' || ${round}::int || '-' || i, 'en', 'A customer with a paid order in the last ' || (case when i % 3 = 0 then i * 7 else i end) || ' days.', 'agreed', 'person', ${n.P.editor.userId} from generate_series(1, ${WORDS}) i`
}
/** The one that is at it at this moment, or the older one. */
async function killsOne(): Promise<void> {
  const [job] = (await n.sql`select locked_by as worker from jobs where kind = ${READ_NOTES_JOB} and status = 'running'`) as Array<{ worker: string }>
  const both = await Promise.all(programs)
  const at = Math.max(0, both.findIndex((program) => program.entries().some(({ event, worker_id: worker }) => event === 'worker_started' && worker === job?.worker)))
  both[at]!.kill('SIGKILL')
  programs = programs.filter((_, one) => one !== at)
}

beforeAll(async () => {
  n = await notesWorld()
  sales = (await n.connect('Sales')).id
  // the programs look once a minute by themselves: a round must not be read before it is there
  await n.sql`delete from jobs`
  programs.push(start(), start())
  await Promise.all(programs)
}, 180_000)
afterAll(async () => {
  for (const program of programs) (await program.catch(() => null))?.kill('SIGKILL')
  await n?.close()
}, 60_000)

test(`${KILLS} kills while notes and terms are read: each of them is read once, and none of the entries is lost or there twice`, async () => {
  const next = numbers(Number(process.env.KILLS_FROM ?? 2438))
  // how long it takes when nobody is killed
  await people(0)
  await order()
  expect(await comesAbout(isRunning, 60_000)).toBe(true)
  const begun = performance.now()
  expect(await comesAbout(isRead, 60_000)).toBe(true)
  const takes = performance.now() - begun

  let cut = 0
  for (let round = 1; round <= KILLS; round++) {
    await people(round)
    await order()
    await comesAbout(async () => (await isRunning()) || (await isRead()), 60_000)
    await Bun.sleep(next() * takes)
    await killsOne()
    if (!(await isRead())) cut += 1
    programs.push(start())
    // a minute later somebody looks again
    await n.sql`delete from jobs where kind = ${READ_NOTES_JOB}`
    await order()
    if (!(await comesAbout(isRead, 60_000))) throw new Error(`It did not come about in round ${round}`)
    await Promise.all(programs)
  }

  const words = (KILLS + 1) * WORDS
  console.info(`[cmp-6] ${KILLS} kills while ${WORDS * 2} notes and terms are read, which takes ${Math.round(takes)} ms: ${cut} of them were cut off and begun again`)
  const rows = (await n.sql`select became, count(*)::int as n from company_map_notes where org_id = ${n.A} group by 1 order by 1`) as { became: string; n: number }[]
  const other = Math.floor(WORDS / 3) * (KILLS + 1)
  expect(Object.fromEntries(rows.map(({ became, n: many }) => [became, many]))).toEqual({ differs: other, entry: words * 2 - other })
  const entries = (await n.sql`select title, count(*)::int as n from company_map_entries where org_id = ${n.A} group by 1`) as { title: string; n: number }[]
  expect([entries.length, entries.filter(({ n: many }) => many !== 1)]).toEqual([words, []])
  expect(await count(`company_map_notes m where not exists (select 1 from company_map_entries e where e.org_id = m.org_id and e.kind = m.kind and e.entry_id = m.entry_id)`)).toBe(0)
  expect(cut).toBeGreaterThan(KILLS / 5)
}, 60_000 + KILLS * 60_000)
