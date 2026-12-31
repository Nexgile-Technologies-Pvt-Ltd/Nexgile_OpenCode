/** How long a report of a month with a million runs takes (OBS-3), and how much longer a call of a model takes to be written down. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { spending } from '../../budgets/testing/index.ts'
import type { RunEvent } from '../../contracts/index.ts'
import { StoredRunRecord } from '../../record/index.ts'
import { sumUsage, USAGE_BY, usageMonths } from '../../store/index.ts'
import { KEYS, StartsWorld } from '../../triggers/__tests__/world.ts'
import { UsageDesk, usageCsv, USUAL_USAGE } from '../index.ts'

const REPORT_MS = 3_000
const WRITE_MS = 10
/** Other programs of this machine can be in the way of one round, and hardly of all of them. */
const ROUNDS = 3

let world: StartsWorld
beforeAll(async () => {
  world = await StartsWorld.open()
})
afterAll(() => world?.drop())

const p95 = (times: number[]): number => times.toSorted((a, b) => a - b)[Math.floor(times.length * 0.95)]!

test(`a report of a month with a million runs is there in less than ${REPORT_MS} ms, whatever it is grouped by`, async () => {
  const area = await world.area()
  // 1,250 people in two months of 31 and 30 days, with two agents: more than a million runs in the second month
  await world.sql.begin(async (sql) => {
    await sql`insert into usage_areas (area_id, time_zone) values (${area.id}, 'Europe/Berlin')`
    await sql`
      insert into usage_lines (area_id, payer_kind, payer, package, workflow, release_id, agent, connection, model, cost_centre)
      select ${area.id}, 'person', 'person-' || p, 'orders', 'returns', 'release-1', 'agent-' || a, 'house', 'model-' || (p + a) % 3, 'centre-' || p % 40 from generate_series(1, 1250) p, generate_series(0, 1) a`
    await sql`
      insert into usage_days (area_id, day, line, part, calls, tokens_in, tokens_cached, tokens_out, tools, usd, runs, day_runs, agent_runs, model_runs, both_runs)
      select area_id, d::date, id, part, 8, 16000, 9000, 900, 5, 0.012345, 4, 5, 4, 4, 4
      from usage_lines, generate_series(date '2026-11-01', date '2026-12-31', interval '1 day') d, generate_series(0, 7) part where area_id = ${area.id} and (id + (d::date - date '2026-01-01') + part) % 2 = 0`
  })
  await world.sql`analyze usage_days, usage_lines`
  for (const by of USAGE_BY) {
    let took = Number.POSITIVE_INFINITY
    let runs = 0
    let bytes = 0
    for (let round = 0; round < ROUNDS && took >= REPORT_MS; round++) {
      const begun = performance.now()
      const report = await area.inArea((tx) => sumUsage(tx, { month: '2026-12', by }))
      for (const line of usageCsv({ month: '2026-12', by, lines: report.lines }, { package: () => null, agent: () => null, workflow: () => null, centre: () => null, choice: () => ({ nameTitle: null, title: null }) }, null)) bytes += line.length
      took = performance.now() - begun
      runs = report.total.runs
    }
    console.log(`${by}: ${Math.round(took)} ms for ${runs} runs, ${bytes} bytes as a file`)
    expect(runs).toBeGreaterThan(1_000_000)
    expect(took).toBeLessThan(REPORT_MS)
  }
  const begun = performance.now()
  expect((await area.inArea((tx) => usageMonths(tx)))!.months).toEqual(['2026-12', '2026-11'])
  expect(performance.now() - begun).toBeLessThan(500)
}, 120_000)

test(`a call of a model takes less than ${WRITE_MS} ms longer to be written down (p95)`, async () => {
  const [counted, plain] = [await world.area(), await world.area()]
  const programs = await Promise.all([counted, plain].map(async (area) => {
    await area.activate(spending())
    if (area === counted) await new UsageDesk({ store: world.t.store, clock: area.clock, rulesOf: () => USUAL_USAGE }).ready(area.id)
    const runId = await area.started({ order: 'A-1' })
    const [{ caseId, digest }] = (await world.sql`select r.case_id as "caseId", l.digest from runs r join releases l on l.id = r.release_id where r.id = ${runId}`) as [{ caseId: string; digest: string }]
    const record = new StoredRunRecord({ store: world.t.store, clock: area.clock, keys: KEYS })
    const event: RunEvent = { type: 'model.called', v: 1, step: 'ask-1', role: 'main', model: { connection: 'house', model: 'a', version: null }, usage: { input: 10, output: 1, cacheRead: 0, cacheWrite: 0, estimated: false }, costUsd: '0.01', failure: null }
    return { write: (n: number) => record.append({ scope: { areaId: area.id, runId, caseId, releaseDigest: digest }, actor: { kind: 'agent', id: 'clerk' }, eventKey: `call ${n}`, event }), times: [] as number[] }
  }))
  let added = Number.POSITIVE_INFINITY
  for (let round = 0; round < ROUNDS && added >= WRITE_MS; round++) {
    for (const program of programs) program.times = []
    for (let n = 0; n < 150; n++) {
      for (const program of programs) {
        const begun = performance.now()
        await program.write(round * 1_000 + n)
        program.times.push(performance.now() - begun)
      }
    }
    const [withSums, without] = programs.map(({ times }) => p95(times)) as [number, number]
    console.log(`a call is written down in ${withSums.toFixed(1)} ms with the sums and in ${without.toFixed(1)} ms without them (p95)`)
    added = withSums - without
  }
  expect(added).toBeLessThan(WRITE_MS)
}, 60_000)
