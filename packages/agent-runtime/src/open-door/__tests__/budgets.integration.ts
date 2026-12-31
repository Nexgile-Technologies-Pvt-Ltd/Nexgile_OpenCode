/** The open door in an area with budgets (ORG-2): a case of an agent of another kit counts as a run, and a new one is refused when there is nothing left. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { BudgetDesk, type Budgets } from '../../budgets/index.ts'
import type { JsonObject } from '../../contracts/index.ts'
import { refundsPackage } from '../../gateway/__tests__/package.ts'
import { gatewayWorld, type GatewayWorld } from '../../gateway/__tests__/world.ts'
import { StoredJournal } from '../../runs/index.ts'
import { activateRelease, addAccessKey, listAreaEvents, sha256 } from '../../store/index.ts'
import type { OpenDoor, OutsideAgent } from '../door.ts'
import { createStoredDoor } from '../stored.ts'

const CLERK: OutsideAgent = { areaId: 'finance', package: 'refunds', agentId: 'refund-agent', workflowId: 'refund', keyId: 'key-clerk' }
const DAY_MS = 86_400_000

let w: GatewayWorld
let door: OpenDoor
let desk: BudgetDesk
let budgets: Budgets | null = null
let count = 0
const refund = (): JsonObject => ({ invoiceId: `budget-inv-${++count}`, amount: '1.00' })
const call = (caseId: string | null) => door.call(CLERK, { tool: 'book-refund', input: refund(), caseId })
const runs = async (): Promise<number> => ((await w.people.sql`select count(*)::int as n from runs where door_agent is not null`) as [{ n: number }])[0].n

/** In the storage of the whole Runtime. */
let hasRoom = true

beforeAll(async () => {
  w = await gatewayWorld()
  w.people.engine.unknown = true
  const { t, clock } = w.people
  const { store } = t
  const at = clock.now()
  await store.inArea('finance', async (tx) => {
    await activateRelease(tx, { releaseId: 'finance-refunds-1.0.0', instead: null, by: 'otto', reason: 'For a test', at })
    await addAccessKey(tx, { id: CLERK.keyId, name: 'clerk', hash: sha256('clerk'), start: 'nxr_made-up', role: 'agent', agent: { package: 'refunds', agent: 'refund-agent', workflow: 'refund' }, by: 'cora', at, endsAt: new Date(at.getTime() + 300 * DAY_MS) })
  })
  const releases = { load: async () => refundsPackage() }
  desk = new BudgetDesk({
    store, clock, releases, budgetsOf: () => budgets, dearestOf: () => ({ input: '10', output: '50' }),
    limitsOf: () => ({ budgetOf: ({ money, tokens }) => ({ costUsd: money.amount, tokens: tokens ?? null }), mostTokens: () => 1_000_000 }),
  })
  const journal = new StoredJournal({ store, record: w.record, clock })
  door = createStoredDoor({ store, gateway: w.gateway, approvals: w.people.approvals, journal, releases, keys: w.keys, hidesInName: async () => false, clock, budgets: desk, room: { hasRoom: () => hasRoom } }).door
})
afterAll(() => w.drop())
beforeEach(() => {
  budgets = null
  w.people.clock.forward(DAY_MS)
})

test('a new case begins as long as there is something left, an open one goes on, and the next one hears in a sentence when to come again', async () => {
  budgets = { day: { for: 'area', per: 'day', runs: 1, atEnd: 'wait' } }
  expect(await call('budget case 1')).toMatchObject({ state: 'done' })
  const before = await runs()
  const refused = { state: 'refused', code: 'budget_over', message: expect.stringMatching(/^The budget of this area for today is used up\. New runs can begin on \d{4}-\d\d-\d\d at 00:00 \(Europe\/Berlin\), or when an administrator gives more\.$/) }
  const writes = w.finance.writes.length
  // nobody can wait in a call, so it is refused also where runs wait
  expect(await call('budget case 2')).toEqual(refused as never)
  expect(await call(null)).toEqual(refused as never)
  expect([await runs(), w.finance.writes.length]).toEqual([before, writes])
  expect(await call('budget case 1')).toMatchObject({ state: 'done' })
  expect((await desk.list('finance'))!.budgets[0]!.all).toMatchObject({ used: '1', held: '0', waiting: 0 })
  expect((await w.people.t.store.inArea('finance', (tx) => listAreaEvents(tx, { types: ['budget.stopped'], limit: 10 }))).length).toBe(1)

  w.people.clock.forward(DAY_MS)
  expect(await call('budget case 2')).toMatchObject({ state: 'done' })
})

test('its models are none of ours: a budget of money sets nothing aside for it and never holds it back', async () => {
  budgets = { day: { for: 'area', per: 'day', money: '0.000001', atEnd: 'refuse' } }
  expect(await call('budget case 3')).toMatchObject({ state: 'done' })
  expect((await desk.list('finance'))!.budgets[0]!.all).toMatchObject({ used: '0', held: '0' })
})

test('a budget for each key counts its cases', async () => {
  budgets = { keys: { for: 'access_key', per: 'month', runs: 1, atEnd: 'refuse' } }
  w.people.clock.forward(40 * DAY_MS)
  expect(await call('budget case 4')).toMatchObject({ state: 'done' })
  expect(await call('budget case 5')).toMatchObject({ state: 'refused', code: 'budget_over', message: expect.stringContaining('The budget of this access key for this month is used up.') })
})

test('when the storage of the whole Runtime is full, an open case goes on, and the next one hears it in a sentence and leaves nothing', async () => {
  expect(await call('room case 1')).toMatchObject({ state: 'done' })
  const [before, writes] = [await runs(), w.finance.writes.length]
  hasRoom = false
  try {
    expect(await call('room case 2')).toEqual({ state: 'refused', code: 'runtime_full', message: expect.stringMatching(/^The storage of this Runtime is full, so nothing new begins\./) } as never)
    expect(await call('room case 1')).toMatchObject({ state: 'done' })
    expect([await runs(), w.finance.writes.length]).toEqual([before, writes + 1])
  } finally {
    hasRoom = true
  }
  expect(await call('room case 2')).toMatchObject({ state: 'done' })
})
