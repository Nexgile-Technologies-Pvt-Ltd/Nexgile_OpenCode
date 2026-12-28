/** 1,000 starts at the same moment, in several programs, against a budget for 100 (ORG-2). What the runs use is made up; the tables, the starts and the keepers are the real ones. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { StoredRunRecord } from '../../record/index.ts'
import { moveRun, sumCosts } from '../../store/index.ts'
import { KEYS, StartsWorld, type TestArea, type TestProgram } from '../../triggers/__tests__/world.ts'
import { spending } from '../testing/index.ts'

let world: StartsWorld
beforeAll(async () => {
  world = await StartsWorld.open()
})
afterAll(() => world?.drop())

const STARTS = 1_000
const PROGRAMS = 4
/** Every run may use 0.20, and uses what this gives for its number. */
const costOf = (n: number): number => [0.2, 0.05, 0.13, 0, 0.19][n % 5]!

async function work(area: TestArea, record: StoredRunRecord, programs: readonly TestProgram[]): Promise<{ most: number }> {
  const done = new Set<string>()
  const { store } = world.t
  let most = 0
  const [{ digest }] = (await world.sql`select digest from releases where area_id = ${area.id}`) as [{ digest: string }]
  for (let idle = 0; idle < 3; ) {
    await Promise.all(programs.map(async ({ keeper }) => {
      await keeper.round()
      await keeper.idle()
    }))
    const next = programs.flatMap(({ given }) => given).filter(({ scope }) => !done.has(scope.runId))
    idle = next.length === 0 ? idle + 1 : 0
    const { all } = (await programs[0]!.budgets.list(area.id))!.budgets[0]!
    most = Math.max(most, Number(all!.used) + Number(all!.held))
    await Promise.all(next.map(async ({ scope: { runId, caseId }, input }) => {
      done.add(runId)
      const usd = costOf(Number(String(input.order).slice(2)))
      await store.inArea(area.id, (tx) => moveRun(tx, runId, { from: ['queued'], to: 'running', at: area.clock.now() }))
      await record.append({ scope: { areaId: area.id, runId, caseId, releaseDigest: digest }, actor: { kind: 'agent', id: 'clerk' }, eventKey: 'call', event: { type: 'model.called', v: 1, step: 'ask-1', role: 'main', model: null, usage: { input: 100, output: 10, cacheRead: 0, cacheWrite: 0, estimated: false }, costUsd: String(usd), failure: null } })
      await store.inArea(area.id, (tx) => moveRun(tx, runId, { from: ['running'], to: 'done', at: area.clock.now() }))
    }))
  }
  return { most }
}

test('no more begins than the budget holds, nothing begins twice, and the sum at the end is at most one run over it', async () => {
  const area = await world.area()
  await area.activate(spending({ money: '0.20' }))
  area.budgets = { all: { for: 'area', per: 'day', money: '20', atEnd: 'wait' } }
  const record = new StoredRunRecord({ store: world.t.store, clock: area.clock, keys: KEYS })
  const programs = [area.program, ...Array.from({ length: PROGRAMS - 1 }, () => area.newProgram({ isNewProcess: true }))]
  const runs = await Promise.all(Array.from({ length: STARTS }, (_, n) => area.started({ order: `A-${n}` }, {}, programs[n % PROGRAMS]!)))
  expect(new Set(runs).size).toBe(STARTS)
  // 100 times 0.20 are set aside, and nobody else begins
  await Promise.all(programs.map(({ keeper }) => keeper.idle()))
  const given = (): string[] => programs.flatMap(({ given }) => given).map(({ scope }) => scope.runId)
  expect(new Set(given()).size).toBe(100)
  const { most } = await work(area, record, programs)
  // the engine takes a run once, however often it hears of it
  const begun = new Set(given())
  const { total } = await area.inArea((tx) => sumCosts(tx, { from: '2027-01-04', to: '2027-01-04', timeZone: 'Europe/Berlin' }))
  // the last one begins alone, with less than its 0.20 left: so a budget is used up, and passed by one run at most
  expect(most).toBeLessThan(20.2)
  expect(Number(total.costUsd)).toBeWithin(20 - 1e-9, 20.2)
  const all = (await area.program.budgets.list(area.id))!.budgets[0]!.all!
  expect({ used: Number(all.used), held: all.held, waiting: all.waiting }).toEqual({ used: Number(total.costUsd), held: '0', waiting: STARTS - begun.size })

  // the next days: the others, in the order in which they were asked for
  const asked = ((await world.sql`select run_id from starts where area_id = ${area.id} order by asked_at, run_id`) as Array<{ run_id: string }>).map(({ run_id: id }) => id)
  let days = 1
  for (; begun.size < STARTS && days < 12; days++) {
    await area.clock.advance(86_400_000)
    const waiting = asked.filter((id) => !begun.has(id))
    await work(area, record, programs)
    const now = new Set(given().filter((id) => !begun.has(id)))
    expect(waiting.slice(0, now.size).toSorted()).toEqual([...now].toSorted())
    for (const id of now) begun.add(id)
  }
  expect([begun.size, days]).toEqual([STARTS, 6])
}, 120_000)
