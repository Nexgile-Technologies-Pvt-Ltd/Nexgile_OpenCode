/** RTM-1: 1,000 runs with 20 steps each in under 60 seconds, and the last 50 runs of an area in under 50 milliseconds, with the plan. */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { PROGRAM_ROLE } from '../open.ts'
import { addCost, addRun, endStep, listRuns, moveRun, startStep, takeCase } from '../index.ts'
import { addTestRelease, createTestStore, type TestStore } from '../testing/index.ts'

const RUNS = 1000
const STEPS = 20

let t: TestStore
beforeAll(async () => {
  t = await createTestStore()
})
afterAll(() => t?.drop())

const input = { inline: { order: 4711, reason: 'The train was 75 minutes late.', items: Array.from({ length: 10 }, (_, i) => ({ i, amount: '12.50' })) } }

test('1,000 runs with 20 steps each are written as a run writes them', async () => {
  const releases = { finance: await addTestRelease(t.store, 'finance'), sales: await addTestRelease(t.store, 'sales') }
  const start = Date.UTC(2026, 11, 1)
  const ids = Array.from({ length: RUNS }, (_, i) => i)
  const started = performance.now()
  // ten at once, as many as there are connections
  await Promise.all(
    Array.from({ length: 10 }, async () => {
      for (let i = ids.pop(); i !== undefined; i = ids.pop()) {
        const area = i % 2 === 0 ? 'finance' : 'sales'
        const runId = Bun.randomUUIDv7()
        const at = new Date(start + i * 1000)
        await t.store.inArea(area, async (tx) => {
          const { caseId } = await takeCase(tx, { package: 'refunds', workflow: 'refund', key: `case ${i}`, caseId: Bun.randomUUIDv7(), runId, until: new Date(start + 1e10), at })
          await addRun(tx, { id: runId, caseId, releaseId: releases[area], package: 'refunds', workflow: 'refund', state: 'running', startedBy: { kind: 'event', id: 'trigger-1' }, input, at })
        })
        for (let s = 0; s < STEPS; s++) {
          await t.store.inArea(area, (tx) => startStep(tx, { runId, key: `step-${s}`, step: `step-${s}`, kind: 'agent', input, at }))
          await t.store.inArea(area, async (tx) => {
            await addCost(tx, { runId, step: `step-${s}`, usd: '0.0001' })
            await endStep(tx, { runId, key: `step-${s}`, state: 'done', output: input, at })
          })
        }
        await t.store.inArea(area, (tx) => moveRun(tx, runId, { from: ['running'], to: 'done', output: input, at }))
      }
    }),
  )
  const seconds = (performance.now() - started) / 1000
  console.log(`[speed] ${RUNS} runs with ${STEPS} steps each, every step in two transactions: ${seconds.toFixed(1)} s`)
  const owner = new SQL(t.ownerUrl, { max: 1 })
  expect((await owner`select count(*)::int as n from run_steps where state = 'done'`)[0].n).toBe(RUNS * STEPS)
  expect((await owner`select min(cost_usd)::text as least, max(cost_usd)::text as most from runs`)[0]).toEqual({ least: '0.002000', most: '0.002000' })
  await owner.close()
  expect(seconds).toBeLessThan(60)
}, 120_000)

test('the last 50 runs of an area come from an index, in under 50 milliseconds, also after 100,000 runs', async () => {
  const owner = new SQL(t.ownerUrl, { max: 1 })
  // two years of an area, older than the runs of the test above
  await owner`insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at)
    select case when i % 3 = 0 then 'finance' else 'sales' end, 'old-' || i, 'refunds', 'refund', 'old ' || i, 'old-' || i, now(), '2024-12-01'::timestamptz + i * interval '10 minutes' from generate_series(1, 100000) i`
  await owner`insert into runs (area_id, id, case_id, release_id, package, workflow, state, started_by_kind, started_by, input, created_at, started_at, ended_at)
    select c.area_id, c.run_id, c.id, r.id, 'refunds', 'refund', 'done', 'event', 'trigger-1', '{}', c.created_at, c.created_at, c.created_at from cases c join releases r on r.area_id = c.area_id where c.id like 'old-%'`
  await owner`analyze`
  const times: number[] = []
  for (let i = 0; i < 20; i++) {
    const started = performance.now()
    const runs = await t.store.inArea('finance', (tx) => listRuns(tx, { limit: 50 }))
    times.push(performance.now() - started)
    expect(runs).toHaveLength(50)
    expect(runs[0]!.createdAt.getTime()).toBeGreaterThan(runs[49]!.createdAt.getTime())
  }
  times.sort((a, b) => a - b)
  console.log(`[speed] the last 50 of about 33,800 runs of an area: ${times[10]!.toFixed(1)} ms in the middle, ${times.at(-1)!.toFixed(1)} ms at most`)
  expect(times[10]!).toBeLessThan(50)

  // the plan of the same query, as the program's role, so with row-level security
  const plan = await owner.begin(async (tx) => {
    await tx`select set_config('role', ${PROGRAM_ROLE}, true), set_config('agent_runtime.area_id', 'finance', true)`
    return tx`
      explain (analyze, costs off, timing off, summary off) select r.id, c.key from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id
      where r.area_id = 'finance' order by r.created_at desc, r.id desc limit 50`
  })
  const text = plan.map((row: Record<string, unknown>) => String(row['QUERY PLAN'])).join('\n')
  console.log(`[speed] ${text.replaceAll('\n', '\n[speed] ')}`)
  expect(text).toContain('Index Scan using runs_list_idx on runs')
  expect(text).not.toContain('Seq Scan')
  expect(text).not.toContain('Sort')
  await owner.close()
}, 60_000)
