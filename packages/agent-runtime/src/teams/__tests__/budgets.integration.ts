/** Shared budgets on PostgreSQL, with several programs that take from one (TMS-1). */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { SharedBudget } from '../../agent-step/index.ts'
import { JumpingClock } from '../../runs/__tests__/world.ts'
import { addRun, openStore, takeCase } from '../../store/index.ts'
import { addTestRelease, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { StoredBudgets } from '../index.ts'
import { type BudgetRig, budgetCases } from './budget-cases.ts'

let t: TestStore
let sql: SQL
let releaseId: string
const clock = new JumpingClock()
beforeAll(async () => {
  t = await createTestStore({ connections: 10 })
  sql = new SQL(t.ownerUrl, { max: 1 })
  releaseId = await addTestRelease(t.store, 'finance', '1.0.0')
})
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})

async function newRun(): Promise<string> {
  const [runId, at] = [Bun.randomUUIDv7(), clock.now()]
  await t.store.inArea('finance', async (tx) => {
    const { caseId } = await takeCase(tx, { package: 'refunds', workflow: 'flow', key: runId, caseId: Bun.randomUUIDv7(), runId, until: new Date(at.getTime() + 86_400_000), at })
    await addRun(tx, { id: runId, caseId, releaseId, package: 'refunds', workflow: 'flow', state: 'queued', startedBy: { kind: 'person', id: 'mia' }, input: { inline: {} }, at })
  })
  return runId
}

const rig = (): BudgetRig => ({ budgets: new StoredBudgets({ store: t.store, clock }), newRun, forward: (ms) => clock.forward(ms) })
budgetCases('in the database', rig)

test('several programs never take more than there is, whatever they give back and in whatever order', async () => {
  const programs = await Promise.all(Array.from({ length: 4 }, () => openStore({ url: t.ownerUrl, objects: t.store.objects, allowOwner: true, connections: 4 })))
  try {
    const budgets: SharedBudget[] = [{ runId: await newRun(), key: 'case@0', owner: 'The case', costUsd: '1.00', tokens: 100_000 }]
    budgets.push({ ...budgets[0]!, runId: await newRun(), costUsd: '5.00' })
    let spent = 0
    let refused = 0
    const work = async (program: number, seed: number) => {
      const shared = new StoredBudgets({ store: programs[program]!, clock })
      let random = seed
      const next = () => (random = (random * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648
      for (let call = 0; call < 25; call++) {
        const most = Math.ceil(next() * 60_000_000)
        const answer = await shared.take({ areaId: 'finance', budgets: seed % 2 === 0 ? budgets : [...budgets].reverse(), most: { cost: most, tokens: 10 }, lastsMs: 60_000 })
        if (answer.kind !== 'taken') {
          refused++
          continue
        }
        const used = Math.floor(next() * most)
        spent += used
        await shared.settle('finance', answer.id, { cost: used, tokens: 7 })
      }
    }
    await Promise.all(Array.from({ length: 12 }, (_, at) => work(at % 4, at + 1)))
    expect(refused).toBeGreaterThan(0)
    expect(spent).toBeLessThanOrEqual(1e9)
    expect(spent).toBeGreaterThan(0.9e9)
    // both have exactly what was spent, and no call is open
    const rows = (await sql`select (used_usd * 1000000000)::bigint::text as used from budgets where run_id in (${budgets[0]!.runId}, ${budgets[1]!.runId})`) as Array<{ used: string }>
    expect(rows.map(({ used }) => Number(used))).toEqual([spent, spent])
    expect((await sql`select count(*)::int as n from budget_calls where run_id in (${budgets[0]!.runId}, ${budgets[1]!.runId})`)[0].n).toBe(0)
  } finally {
    await Promise.all(programs.map((program) => program.close()))
  }
}, 60_000)

test('another area does not see it', async () => {
  const runId = await newRun()
  const budget: SharedBudget = { runId, key: 'case@0', owner: 'The case', costUsd: '1.00', tokens: null }
  const budgets = new StoredBudgets({ store: t.store, clock })
  const answer = await budgets.take({ areaId: 'finance', budgets: [budget], most: { cost: 1e9, tokens: 0 }, lastsMs: 1000 })
  if (answer.kind !== 'taken') throw new Error('Not taken')
  await budgets.settle('sales', answer.id, { cost: 0, tokens: 0 })
  expect((await budgets.take({ areaId: 'finance', budgets: [budget], most: { cost: 1, tokens: 0 }, lastsMs: 1000 })).kind).toBe('wait')
  await expect(budgets.take({ areaId: 'sales', budgets: [budget], most: { cost: 1, tokens: 0 }, lastsMs: 1000 })).rejects.toThrow()
})
