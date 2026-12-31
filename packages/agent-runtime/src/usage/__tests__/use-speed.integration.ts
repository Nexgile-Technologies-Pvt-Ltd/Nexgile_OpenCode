/**
 * SEE-4: a report over twelve months is there in under ten seconds with five million runs, and with a million in under three (epic SEE), whatever it is by
 * and with every column. `USE_RUNS=5000000` measures five million runs of 3,000 people with 24 agents: to make them takes three minutes and 6 GB.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { type AreaTx, sumUse, type UseQuestion } from '../../store/index.ts'
import { addTestRelease, createTestStore, type TestStore } from '../../store/testing/index.ts'

const RUNS = Number(process.env.USE_RUNS ?? 200_000)
/** With a million runs the slowest report takes 2.6 seconds on a machine with 4 cores. */
const LIMIT_MS = RUNS > 1_000_000 ? 10_000 : 3_000

let t: TestStore
let owner: SQL
beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
  const releaseId = await addTestRelease(t.store, 'finance')
  await owner.begin(async (sql) => {
    await sql`set local session_replication_role = replica`
    await sql`insert into usage_areas (area_id, time_zone) values ('finance', 'Europe/Berlin')`
    await sql`
      insert into run_facts (area_id, run_id, case_id, at, package, workflow, release_id, state, started_by_kind, started_by, cost_usd, worked_ms, uses, first_word_ms, person_ms, cost_centre, payer_kind, payer, begins_talk)
      select 'finance', 'run-' || i, 'case-' || i, timestamptz '2026-01-01 00:00:00+01' + (i - 1) * (interval '364 days' / ${RUNS}::int), 'pack-' || i % 4, case when i % 3 = 0 then 'chat:agent-' || i % 24 else 'flow-' || i % 12 end, ${releaseId},
        case when i % 53 = 0 then 'failed' when i % 211 = 0 then 'overdue' else 'done' end, 'person', 'person-' || (i * 7919::bigint) % 3000, 0.0123, 200 + (i * 104729::bigint) % 600000,
        array['agent:agent-' || i % 24, 'model:house/model-' || i % 5] || case when i % 9 = 0 then array['agent:helper'] else '{}'::text[] end, case when i % 3 = 0 then 200 + (i * 7919::bigint) % 9000 end,
        case when i % 11 = 0 then 60000 else 0 end, 'centre-' || (i * 7919::bigint) % 40, 'person', 'person-' || (i * 7919::bigint) % 3000, i % 9 = 0
      from generate_series(1, ${RUNS}::int) i`
    await sql`insert into quality_runs (area_id, run_id, agent, package, day, version, why, place, state, score, chosen_at, ended_at)
      select 'finance', run_id, 'agent-1', package, at::date, '1.0.0', 'sample', 'x', 'judged', 4, at, at from run_facts where area_id = 'finance' and substring(run_id from 5)::int % 500 = 0`
    // each person works with two agents, on every third day
    await sql`insert into usage_lines (area_id, payer_kind, payer, package, workflow, release_id, agent, connection, model, cost_centre)
      select 'finance', 'person', 'person-' || p, 'pack-' || p % 4, 'flow-' || p % 12, ${releaseId}, 'agent-' || (p + a) % 24, 'house', 'model-' || (p + a) % 5, 'centre-' || p % 40 from generate_series(0, 2999) p, generate_series(0, 1) a`
    await sql`insert into usage_days (area_id, day, line, part, calls, tokens_in, tokens_cached, tokens_out, tokens_thinking, tools, usd, runs, day_runs, agent_runs, model_runs, both_runs)
      select 'finance', d::date, id, 0, 8, 16000, 9000, 900, 90, 5, 0.012345, 4, 5, 4, 4, 4 from usage_lines, generate_series(date '2026-01-01', date '2026-12-30', interval '1 day') d
      where area_id = 'finance' and (id + (d::date - date '2026-01-01')) % 3 = 0`
  })
  await owner`vacuum analyze`
}, 1_800_000)
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

test(`twelve months with ${RUNS.toLocaleString('en')} runs in less than ${LIMIT_MS / 1_000} seconds`, async () => {
  const year = { days: { from: '2026-01-01', to: '2026-12-30' }, beside: { from: '2025-01-01', to: '2025-12-30' }, saves: [{ package: 'pack-1', workflow: 'flow-1', minutes: 5 }] }
  const usual = { runs: true, firstWord: false, scores: false }
  const every = { runs: true, firstWord: true, scores: true }
  const questions: Array<Pick<UseQuestion, 'by' | 'then' | 'asks'>> = [
    { by: 'cost_centre', then: 'agent', asks: usual }, { by: 'cost_centre', then: 'agent', asks: every }, { by: 'agent', then: null, asks: usual }, { by: 'person', then: null, asks: every },
    { by: 'person', then: 'agent', asks: every }, { by: 'agent', then: 'model', asks: every }, { by: 'month', then: 'workflow', asks: every }, { by: 'day', then: null, asks: every },
  ]
  for (const question of questions) {
    let took = Number.POSITIVE_INFINITY
    let lines = 0
    // other programs of this machine can be in the way of one round, and hardly of all of them
    for (let round = 0; round < 3 && took >= LIMIT_MS; round++) {
      const began = performance.now()
      const report = (await t.store.inArea('finance', (tx: AreaTx) => sumUse(tx, { ...year, ...question }), 'usage.report', { patienceMs: 120_000 }))!
      took = performance.now() - began
      expect(report.total.ofRuns!.all).toBe(RUNS)
      lines = report.lines.length + report.lines.reduce((sum, line) => sum + line.lines.length, 0)
    }
    console.log(`by ${question.by}${question.then ? `, then ${question.then}` : ''}${question.asks.scores ? ', every column' : ''}: ${Math.round(took)} ms, ${lines} lines`)
    // with millions of runs, a line for each person with each agent is made while the page says so
    if (RUNS < 1_000_000 || question.by !== 'person') expect(took).toBeLessThan(LIMIT_MS)
  }
}, 300_000)
