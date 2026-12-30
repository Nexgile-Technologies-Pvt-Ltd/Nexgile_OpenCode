/** No two transactions wait for each other: each takes its rows in the order of docs/agents/database.md. */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { PostgresLedger } from '../../ledger/ledger.ts'
import { refund } from '../../ledger/__tests__/db.ts'
import * as store from '../index.ts'
import { addTestRelease, addTestRun, countDeadlocks, createTestStore, type TestStore } from '../testing/index.ts'

let t: TestStore
let owner: SQL
let releaseId: string
const at = new Date('2026-12-05T09:00:00Z')
beforeAll(async () => {
  t = await createTestStore({ connections: 4 })
  owner = new SQL(t.ownerUrl, { max: 1 })
  releaseId = await addTestRelease(t.store, 'finance')
})
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

const inFinance = <T>(work: (tx: store.AreaTx) => Promise<T>): Promise<T> => t.store.inArea('finance', work)

/** Until a transaction of the program waits for a row that another one holds. */
async function untilOneWaits(): Promise<void> {
  for (let look = 0; look < 500; look++) {
    const [{ waits }] = (await owner`select count(*)::int as waits from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as [{ waits: number }]
    if (waits > 0) return
    await Bun.sleep(10)
  }
  throw new Error('No transaction waits')
}

test('one administrator takes a role from somebody, and another one takes all of them at the same moment', async () => {
  await t.store.asAdministrator((tx) => store.putPerson(tx, { id: 'ada', issuer: 'https://id.test', subject: 'ada', email: null, name: 'Ada', at }))
  await t.store.asAdministrator((tx) => store.putPerson(tx, { id: 'ben', issuer: 'https://id.test', subject: 'ben', email: null, name: 'Ben', at }))
  await inFinance(async (tx) => {
    for (const [personId, role] of [['ada', 'administrator'], ['ben', 'operator'], ['ben', 'auditor']] as const) await store.giveRole(tx, { personId, role, by: 'ada', at })
  })
  const taken = Promise.withResolvers<void>()
  const goOn = Promise.withResolvers<void>()
  const one = inFinance(async (tx) => {
    const answer = await store.takeRole(tx, { personId: 'ben', role: 'operator' })
    taken.resolve()
    await goOn.promise
    // as the event in the record of the area does it
    await store.holdArea(tx)
    return answer
  })
  await taken.promise
  const all = inFinance((tx) => store.takeEveryRole(tx, 'ben'))
  await untilOneWaits()
  goOn.resolve()
  expect(await Promise.all([one, all])).toMatchObject([{ role: 'operator' }, [{ role: 'auditor' }]])
}, 20_000)

test('the settings take a role from somebody while an administrator says that they have left', async () => {
  await t.store.asAdministrator((tx) => store.putPerson(tx, { id: 'cem', issuer: 'https://id.test', subject: 'cem', email: null, name: 'Cem', at }))
  await inFinance((tx) => store.giveRole(tx, { personId: 'cem', role: 'auditor', by: 'ada', at }))
  await t.store.asAdministrator((tx) => store.setGroupRoles(tx, 'cem', [{ area: 'finance', role: 'operator' }], at))
  const taken = Promise.withResolvers<void>()
  const goOn = Promise.withResolvers<void>()
  const one = t.store.asAdministrator(async (tx) => {
    const changes = await store.setGroupRoles(tx, 'cem', [], at)
    taken.resolve()
    await goOn.promise
    await store.appendAreaEventIn(tx, 'finance', () => ({ at, type: 'role.taken', v: 1, actor: { kind: 'system' }, details: {}, digest: 'b'.repeat(64) }))
    return changes
  })
  await taken.promise
  const all = inFinance((tx) => store.takeEveryRole(tx, 'cem'))
  await untilOneWaits()
  goOn.resolve()
  expect(await Promise.all([one, all])).toMatchObject([[{ role: 'operator' }], [{ role: 'auditor' }]])
}, 20_000)

test('the data of a case is deleted at the moment in which somebody finds out that one of its refunds happened after all', async () => {
  const runId = await addTestRun(t.store, 'finance', { releaseId })
  const { caseId } = (await inFinance((tx) => store.getRun(tx, runId)))!
  const reached = Promise.withResolvers<void>()
  const goOn = Promise.withResolvers<void>()
  const ledger = new PostgresLedger({
    store: t.store,
    now: () => at,
    // as the record of the run does it
    onChange: async (tx, { what }) => {
      if (what !== 'contradicted') return
      reached.resolve()
      await goOn.promise
      await store.holdRunRecord(tx, runId)
    },
  })
  const claim = refund()
  const claimed = await ledger.claim({ ...claim, scope: { ...claim.scope, runId, caseId } })
  if (claimed.kind !== 'claimed') throw new Error(claimed.kind)
  const { attemptId } = claimed.attempt
  await ledger.send('finance', attemptId)
  await ledger.saw('finance', attemptId, { saw: 'not_happened', code: 'http_500', message: 'HTTP 500' }, 'answer')
  await inFinance((tx) => store.moveRun(tx, runId, { to: 'done', from: ['running'], at }))

  const late = ledger.saw('finance', attemptId, { saw: 'happened', output: { refund: 'rf-1' } }, 'check')
  await reached.promise
  const deleted = inFinance((tx) => store.forgetCase(tx, caseId))
  await untilOneWaits()
  goOn.resolve()
  expect(await late).toMatchObject({ kind: 'contradiction' })
  expect(await deleted).toEqual({ runs: [runId], wasForgotten: false, erased: [] })
}, 20_000)

test('a test in which two transactions waited for each other fails at its end, and says why', async () => {
  const other = await createTestStore({ connections: 2 })
  const ids = [await addTestRun(other.store, 'sales'), 'second'] as const
  await other.store.inArea('sales', (tx) => store.getRun(tx, ids[0]).then((run) => store.addRun(tx, { id: ids[1], caseId: run!.caseId, releaseId: run!.releaseId, package: 'refunds', workflow: 'refund', state: 'running', startedBy: { kind: 'person', id: 'person-1' }, input: { inline: {} }, at })))
  const both = Promise.withResolvers<void>()
  let there = 0
  const hold = (first: string, second: string) =>
    other.store.inArea('sales', async (tx) => {
      await store.holdRunRecord(tx, first)
      if (++there === 2) both.resolve()
      await both.promise
      await store.holdRunRecord(tx, second)
    })
  const ends = await Promise.allSettled([hold(ids[0], ids[1]), hold(ids[1], ids[0])])
  expect(ends.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected'])
  expect(other.drop()).rejects.toThrow('Once, two transactions waited for each other')
  expect(await countDeadlocks(t.ownerUrl).catch(() => -1)).toBe(0)
}, 20_000)
