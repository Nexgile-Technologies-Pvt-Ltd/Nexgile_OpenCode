/**
 * USE-5 (#2469): the service is killed while it reads the documents of Specs for the words of the company map. It runs twice, as the real program (`main()`). In each round people write documents again,
 * and after a moment that is another one each time the program that reads them gets SIGKILL. The other one goes on, and a new one begins. Afterwards each document was read as it is now, and the map says
 * of each entry once who uses it: none is missing, and none is left from a text that is gone.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { companyWorld, type CompanyWorld, from } from '../../../company-map/__tests__/company-world.ts'
import { createProject, DEFAULT_SPECS_LIMITS } from '../../store.ts'
import { READ_MAP_WORDS_JOB } from '../jobs.ts'

/** `KILLS=30` for the long run. Several beside each other: another `KILLS_FROM` for each. */
const KILLS = Math.min(100, Math.max(1, Number(process.env.KILLS ?? 4)))
/** A program reads 25 of them in one transaction. */
const DOCUMENTS = 120
/** Each document names two of them, and others in the next round. */
const WORDS = ['parcel', 'pallet', 'voucher', 'invoice', 'refund', 'carrier'] as const

let m: CompanyWorld
let org: string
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
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(10)) if (await what()) return true
  return false
}
const count = async (what: string): Promise<number> => ((await m.w.t.admin.unsafe(`select count(*)::int as n from ${what}`)) as { n: number }[])[0]!.n
const isRead = async () => (await count(`spec_documents d where d.org_id = '${org}' and d.name like 'note-%' and not exists (select 1 from spec_map_reads r where r.document_id = d.id and r.revision = d.revision)`)) === 0
const isRunning = async () => (await count(`jobs where kind = '${READ_MAP_WORDS_JOB}' and status = 'running'`)) > 0
const order = () => m.w.t.admin`insert into jobs (id, org_id, kind, payload, max_attempts) values (gen_random_uuid(), ${org}, ${READ_MAP_WORDS_JOB}, '{}'::jsonb, 1)`
/** Which two words the document `n` names in this round. */
const named = (n: number, round: number): string[] => [WORDS[(n + round) % 6]!, WORDS[(n + round + 2) % 6]!].sort()
const people = async (round: number) => {
  const docs = (await m.w.t.admin`select id from spec_documents where org_id = ${org} and name like 'note-%' order by name`) as Array<{ id: string }>
  const texts = docs.map(({ id }, n) => ({ id, markdown: `# Notes\n\n${named(n, round).map((word) => `The ${word} is checked before it leaves.`).join('\n\n')}\n${'\nNothing of the map stands in this line, and there are many of them.'.repeat(300)}\n` }))
  await m.w.t.admin`update spec_documents d set markdown = x.markdown, markdown_sha256 = encode(sha256(convert_to(x.markdown, 'UTF8')), 'hex'), size_bytes = octet_length(x.markdown), revision = d.revision + 1
    from jsonb_to_recordset(${JSON.stringify(texts)}::text::jsonb) as x(id uuid, markdown text) where d.id = x.id`
}
/** The one that is at it at this moment, or the older one. */
async function killsOne(): Promise<void> {
  const [job] = (await m.w.t.admin`select locked_by as worker from jobs where kind = ${READ_MAP_WORDS_JOB} and status = 'running'`) as Array<{ worker: string }>
  const both = await Promise.all(programs)
  const at = Math.max(0, both.findIndex((program) => program.entries().some(({ event, worker_id: worker }) => event === 'worker_started' && worker === job?.worker)))
  both[at]!.kill('SIGKILL')
  programs = programs.filter((_, one) => one !== at)
}

beforeAll(async () => {
  m = await companyWorld('readskilled')
  org = m.c.orgA.id
  const crm = await m.source('CRM')
  for (const word of WORDS) await m.addApproved(`word/${word}`, { stands_for: undefined, title: word, description: `What a ${word} is in our company.`, source: from(crm) })
  await m.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.company_map', ${{ enabled: true, percent: 100 }}, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  const project = await m.w.t.db.withOrg(org, async (tx) => (await createProject(tx, { audit: m.w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => m.w.clock.now }, { userId: m.editor.userId, source: 'person' }, { name: 'Killed', key: 'KLD', description: '', visibility: 'private' })).id, { userId: m.editor.userId })
  await m.w.t.admin`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes)
    select gen_random_uuid(), ${org}, ${project}, 'product', 'note-' || lpad(i::text, 3, '0'), 'Note ' || i, '', encode(sha256(''), 'hex'), 0 from generate_series(0, ${DOCUMENTS - 1}::int) i`
  // the programs look once a minute by themselves: a round must not be read before it is there
  await m.w.t.admin`delete from jobs`
  programs.push(start(), start())
  await Promise.all(programs)
}, 180_000)
afterAll(async () => {
  for (const program of programs) (await program.catch(() => null))?.kill('SIGKILL')
  await m?.w.close()
}, 60_000)

test(`${KILLS} kills while documents are read: each of them is read as it is now, and each use stands there once`, async () => {
  const next = numbers(Number(process.env.KILLS_FROM ?? 2469))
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
    await m.w.t.admin`delete from jobs where kind = ${READ_MAP_WORDS_JOB}`
    await order()
    if (!(await comesAbout(isRead, 60_000))) throw new Error(`It did not come about in round ${round}`)
    await Promise.all(programs)
    const rows = (await m.w.t.admin`
      select d.name, (select array_agg(k order by k) from jsonb_object_keys(r.entries) k) as entries, (select array_agg(u.entry_id order by u.entry_id) from company_map_uses u where u.org_id = r.org_id and u.part = 'requirement' and u.target_id = d.id::text) as uses
      from spec_documents d join spec_map_reads r on r.document_id = d.id where d.org_id = ${org} and d.name like 'note-%' order by d.name`) as Array<{ name: string; entries: string[]; uses: string[] }>
    expect(rows.map(({ entries }) => entries)).toEqual(rows.map((_, n) => named(n, round).map((word) => `word/${word}`)))
    expect(rows.map(({ uses }) => uses)).toEqual(rows.map((_, n) => named(n, round)))
    expect(rows).toHaveLength(DOCUMENTS)
  }
  console.info(`[use-5] ${KILLS} kills while ${DOCUMENTS} documents are read, which takes ${Math.round(takes)} ms: ${cut} of them were cut off and begun again`)
  expect(cut).toBeGreaterThan(KILLS / 5)
}, 60_000 + KILLS * 60_000)
