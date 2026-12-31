/** SEE-4: the report for twelve months over 20 Runtimes with 60 areas and 5 million runs. It has to be there within ten seconds, and its sums hold. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { StudioUseReport } from '@nexgile/platform-client'
import { allWorld, type AllWorld } from './all-world.ts'

const [RUNTIMES, AREAS, DAYS] = [20, 3, 365]
/** Of each area on a day: two packages with two cost centres, each with so many runs, all of a different length, and so many of them with a first word. */
const [CELLS, RUNS, TALKS] = [4, 57, 20]
const ALL = RUNTIMES * AREAS * DAYS * CELLS * RUNS
/** What the acceptance asks for, on a machine that does nothing else. */
const MOST_MS = 10_000

let s: AllWorld
beforeAll(async () => {
  s = await allWorld('see4many')
}, 120_000)
afterAll(async () => {
  await s?.w.deps.studioLink.close()
  await s?.close()
}, 60_000)

test(`${ALL.toLocaleString('en')} runs of twelve months: each report within ten seconds, with the right sums`, async () => {
  expect(ALL).toBeGreaterThan(4_900_000)
  const { admin } = s.w.t
  const at = new Date(s.w.clock.now)
  await admin`
    insert into studio_runtimes (id, org_id, name, said, public_key, paired_at, last_seen_at, version, link, keeps_back)
    select gen_random_uuid(), ${s.A}, 'Plant ' || i, '{"takes":[],"areas":[]}', md5(i::text) || '1234567890a', ${at}, ${at}, '1.0.0', 9, '{}' from generate_series(1, ${RUNTIMES}) i`
  await admin`
    insert into studio_runtime_areas (org_id, runtime_id, area, tells_use, told_at) select ${s.A}, r.id, 'area-' || k, 'people', ${at} from studio_runtimes r, generate_series(0, ${AREAS - 1}) k where r.org_id = ${s.A}`
  // an area has 40 people; each line of a day has one of them, and a run has one agent and one model
  await admin`
    insert into studio_runtime_use (org_id, runtime_id, area, day, line, of, name, package, cost_centre, who_kind, who_key, who_name, who_email, runs, all_runs, talks, failed, waited, worked_ms, worked_steps, worked_times, first_ms, first_steps, first_times,
      saved_minutes, cost_usd, calls, calls_without_price, tokens_in, tokens_cached, tokens_out, tokens_thinking, judged, score_sum, told_at)
    select ${s.A}, r.id, 'area-' || k, ${at}::date - d, c * 5 + o.at, o.of, case o.of when 'all' then '' when 'agent' then 'agent-' || c when 'workflow' then 'decide' when 'release' then '1.' || d / 90 || '.0' else 'model-' || c % 2 end,
      'package-' || c / 2, 'centre-' || c % 2, 'person', 'p' || (d + c) % 40 || '@acme.test', 'Person ' || (d + c) % 40, 'p' || (d + c) % 40 || '@acme.test', ${RUNS}, ${RUNS}, ${TALKS}, 3, 5, w.sum, w.steps, w.times, f.sum, f.steps, f.times,
      57, 1.1401, ${RUNS} * 3, 0, 500000, 100000, 40000, 9000, 6, 27.5, ${at}
    from studio_runtimes r, generate_series(0, ${AREAS - 1}) k, generate_series(1, ${DAYS}) d, generate_series(0, ${CELLS - 1}) c, (values (0, 'all'), (1, 'agent'), (2, 'workflow'), (3, 'release'), (4, 'model')) as o(at, of),
      lateral (select sum(ms) as sum, array_agg(ms order by ms) as steps, array_agg(1 order by ms) as times from (select (1000 * 1.05 ^ i)::bigint + d % 7 as ms from generate_series(1, ${RUNS}) i) x) w,
      lateral (select sum(ms) as sum, array_agg(ms order by ms) as steps, array_agg(1 order by ms) as times from (select (500 * 1.05 ^ i)::bigint + d % 7 as ms from generate_series(1, ${TALKS}) i) x) f
    where r.org_id = ${s.A}`
  await admin`analyze studio_runtime_use`

  const { owner, viewer } = s.c.members.A
  const day = (ago: number): string => new Date(s.w.clock.now - ago * 86_400_000).toISOString().slice(0, 10)
  const year = `from=${day(DAYS)}&to=${day(1)}&beside=nothing`
  for (const [who, query, lines] of [[owner, 'by=runtime', RUNTIMES], [viewer, 'by=cost_centre&then=agent', 2], [owner, 'by=person&then=month', 40], [viewer, 'by=month&then=area', 13], [viewer, 'by=day&then=model', DAYS]] as const) {
    s.w.clock.now += 1_000
    const began = performance.now()
    const report = StudioUseReport.parse(await s.ok(who, 'GET', `/all-runtimes/use?${year}&${query}`))
    const took = performance.now() - began
    console.log(`${query}: ${Math.round(took)} ms`)
    expect([query, report.total.allRuns, report.total.failed, Number(report.total.costUsd).toFixed(4), report.total.people]).toEqual([query, ALL, ALL / RUNS * 3, (ALL / RUNS * 1.1401).toFixed(4), 40])
    // 57 runs on a line, each longer than the one before: the 29th is the middle, and the tenth of the 20 first words
    expect(Math.abs(report.total.worked!.middle / (1_000 * 1.05 ** 29 + 3) - 1)).toBeLessThan(0.02)
    expect(Math.abs(report.total.firstWord!.middle / (500 * 1.05 ** 10 + 3) - 1)).toBeLessThan(0.02)
    expect([report.total.worked!.runs, report.total.firstWord!.runs]).toEqual([ALL, ALL / RUNS * TALKS])
    if (query !== 'by=month&then=area') expect(report.lines).toHaveLength(lines)
    if (!query.includes('person')) expect(report.lines.reduce((sum, { sums }) => sum + sums.allRuns!, 0)).toBe(ALL)
    expect([query, took < MOST_MS]).toEqual([query, true])
  }
}, 400_000)
