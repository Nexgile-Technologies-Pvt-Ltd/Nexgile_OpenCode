/**
 * What an auditor asks of a month with 100,000 runs (GRD-1, docs/agents/rules-for-laws.md): the numbers of the page, its exceptions page by page, all of it as
 * files, and the count of its days that goes to Studio. Everything together has to be there in less than half a minute. `RUNS` makes it larger.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { unzipSync } from 'fflate'
import { countOpenDays, countProofDays, listExceptions, listProofDays, type ProofException, type AreaTx } from '../../store/index.ts'
import { addTestRelease, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { evidenceArchive } from '../index.ts'

const RUNS = Number(process.env.RUNS ?? 100_000)
const DAYS = 30
/** The month is over, and the program looks at it on the first day of the next one. */
const FROM = '2027-06-01'
const TO = '2027-06-30'
const NOW = new Date('2027-07-01T09:00:00Z')
/** Of 1,000 runs one had an action of which nobody knew whether it happened, and of 500 one had a text that nobody could look at whole. */
const FAULTS = RUNS / 1_000
const GAPS = RUNS / 500

let t: TestStore
let owner: SQL
beforeAll(async () => {
  t = await createTestStore({ connections: 4 })
  owner = new SQL(t.ownerUrl, { max: 1 })
  const release = await addTestRelease(t.store, 'finance')
  await owner.begin(async (sql) => {
    // the rows are written as they stand at last, and triggers ask for the way to there. No chain of events holds
    await sql`set local session_replication_role = replica`
    await sql`create temporary table made on commit drop as
      select i, 'run-' || i as id, ${`${FROM}T00:00:00Z`}::timestamptz + (i - 1) * (make_interval(days => ${DAYS}::int) / ${RUNS}::int) as at, md5(i::text) || md5(i::text) as digest from generate_series(1, ${RUNS}::int) i`
    await sql`insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at) select 'finance', id, 'refunds', 'refund', id, id, at, at from made`
    await sql`insert into runs (area_id, id, case_id, release_id, package, workflow, state, started_by_kind, started_by, input, created_at, started_at, ended_at) select 'finance', id, id, ${release}, 'refunds', 'refund', 'done', 'event', 'x', '{}', at, at, at from made`
    // eight events of each run, as one with an agent, an approval and an action has them
    await sql`
      insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, release_digest, details, previous_digest, digest)
      select 'finance', id, n, 'k' || n, at + n * interval '1 second', type, 1, 'system', 'x',
        case type when 'content.checked' then jsonb_build_object('verdict', 'changed', 'gaps', case when i % 500 = 0 then '["too_long"]'::jsonb else '[]'::jsonb end) when 'model.called' then '{"usage": {"input": 100, "output": 20}, "costUsd": "0.001"}'
          else jsonb_build_object('requestKey', 'pay') end, case when n > 1 then digest end, digest
      from made cross join lateral unnest(array['run.started', 'content.checked', 'model.called', 'action.asked', 'approval.said', 'approval.decided', case when i % 1000 = 0 then 'action.unknown' else 'action.done' end, 'run.ended']) with ordinality e(type, n)`
    await sql`insert into people (id, issuer, subject, name, created_at, last_seen_at) select 'p' || n, 'x', 'p' || n, 'Person ' || n, ${`${FROM}T00:00:00Z`}::timestamptz, ${`${TO}T00:00:00Z`}::timestamptz from generate_series(1, 200) n`
    await sql`insert into area_roles (area_id, person_id, role, source, given_at) select 'finance', 'p' || n, 'operator', 'hand', ${`${FROM}T00:00:00Z`}::timestamptz from generate_series(1, 200) n`
    await sql`insert into sign_ins (id, person_id, token_hash, started_at, checked_at, last_seen_at, ends_at)
      select d || '-' || n, 'p' || n, d || '-' || n, at, at, at, at + interval '8 hours' from generate_series(0, ${DAYS - 1}::int) d, generate_series(1, 200) n, lateral (select ${`${FROM}T07:00:00Z`}::timestamptz + make_interval(days => d) as at) x`
    await sql`insert into proof_days (area_id, day) values ('finance', ${FROM}::text::date)`
  })
  await owner`update areas set time_zone = 'UTC' where id = 'finance'`
  await owner`vacuum analyze`
}, 180_000)
afterAll(async () => {
  await owner?.end()
  await t?.drop()
})

const inArea = <T>(work: (tx: AreaTx) => Promise<T>): Promise<T> => t.store.inArea('finance', work)
async function timed<T>(work: () => Promise<T>): Promise<[T, ms: number]> {
  const begun = performance.now()
  return [await work(), Math.round(performance.now() - begun)]
}
async function archive(): Promise<Record<string, string>> {
  const pieces: Uint8Array[] = []
  for await (const piece of evidenceArchive(t.store, { area: { id: 'finance', name: 'Finance', timeZone: 'UTC', settings: {} }, from: FROM, to: TO, at: NOW, by: 'Ada', language: 'en', separator: 'comma', runPage: (run) => `https://runtime.example.test/areas/finance/runs/${run}` })) pieces.push(piece)
  return Object.fromEntries(Object.entries(unzipSync(new Uint8Array(await new Blob(pieces as never).arrayBuffer()))).map(([name, bytes]) => [name, new TextDecoder().decode(bytes)]))
}

test(`a month with ${RUNS.toLocaleString('en')} runs: its numbers, its exceptions and its files are there in less than half a minute`, async () => {
  // nobody has counted a day of it: what whoever opens the page of a month sees on the first day
  const [open, openMs] = await timed(() => inArea((tx) => countProofDays(tx, { from: FROM, to: TO })))
  expect(open).toMatchObject({ runs: [3 * RUNS, null], approvals: [RUNS, RUNS - FAULTS - (RUNS - FAULTS)], texts: [RUNS, GAPS], faults: [FAULTS, FAULTS], sign_ins: [200 * DAYS, 0] })

  // what the program does once an hour. A day that is over is never counted again
  const [counted, daysMs] = await timed(() => inArea((tx) => countOpenDays(tx, NOW)))
  expect(counted).toEqual({ days: DAYS + 1, isMore: false })
  const [again, againMs] = await timed(() => inArea((tx) => countOpenDays(tx, NOW)))
  expect(again).toEqual({ days: 1, isMore: false })
  const [noted, notedMs] = await timed(() => inArea((tx) => countProofDays(tx, { from: FROM, to: TO })))
  expect(noted).toEqual(open)
  expect((await inArea((tx) => listProofDays(tx, { from: FROM, to: TO }))).every(({ isWhole }) => isWhole)).toBeTrue()

  const seen = new Set<string>()
  let slowestMs = 0
  for (let before: ProofException | undefined; ; ) {
    const [page, ms] = await timed(() => inArea((tx) => listExceptions(tx, { from: new Date(`${FROM}T00:00:00Z`), to: new Date('2027-07-01T00:00:00Z') }, { limit: 50, ...(before && { before }) })))
    slowestMs = Math.max(slowestMs, ms)
    for (const { kind, runId } of page) seen.add(`${kind} ${runId}`)
    if (page.length < 50) break
    before = page.at(-1)
  }
  expect(seen.size).toBe(FAULTS + GAPS)

  const [files, filesMs] = await timed(archive)
  expect(files['exceptions.csv']!.trim().split('\r\n')).toHaveLength(FAULTS + GAPS + 1)
  expect(files['days.csv']!.trim().split('\r\n').length).toBeGreaterThan(DAYS)

  console.log(`${RUNS} runs with ${8 * RUNS} events: the numbers of the month ${openMs} ms before its days are counted and ${notedMs} ms after; its days ${daysMs} ms, the hour after ${againMs} ms; the slowest page of ${seen.size} exceptions ${slowestMs} ms; all files ${filesMs} ms`)
  expect(openMs + daysMs + filesMs).toBeLessThan(30_000)
  expect(notedMs).toBeLessThan(1_000)
  expect(slowestMs).toBeLessThan(1_000)
}, 120_000)
