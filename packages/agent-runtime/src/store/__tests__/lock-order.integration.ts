/** No two transactions wait for each other: each takes its rows in the order of docs/agents/database.md. */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { PostgresLedger } from '../../ledger/ledger.ts'
import { refund } from '../../ledger/__tests__/db.ts'
import { readRuntimeKeys } from '../../record/index.ts'
import { KeptSecrets } from '../../secrets/index.ts'
import { ManualClock } from '../../testing/index.ts'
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

test('somebody gives a connection a new secret while the change that takes the connection away is being agreed to', async () => {
  await inFinance((tx) => store.putConnection(tx, { name: 'ledger', kind: 'http', settings: { url: 'https://ledger.example.com', sign_in: 'bearer' }, secret: 'ledger', by: 'settings', at }))
  const kept = new KeptSecrets({ store: t.store, clock: new ManualClock(at), keys: readRuntimeKeys([{ id: 'k-2026', key: Buffer.alloc(32, 7).toString('base64') }]) })
  await kept.put('finance', 'ledger', 'the-first-one', { kind: 'person', id: 'ada' })
  const reached = Promise.withResolvers<void>()
  const goOn = Promise.withResolvers<void>()
  // as a change of the settings does it
  const taken = inFinance(async (tx) => {
    await store.holdSettings(tx)
    reached.resolve()
    await goOn.promise
    return store.deleteStoredSecret(tx, 'ledger')
  })
  await reached.promise
  const given = kept.put('finance', 'ledger', 'the-second-one', { kind: 'person', id: 'ben' })
  await untilOneWaits()
  goOn.resolve()
  expect(await Promise.all([taken, given])).toEqual([true, { kind: 'kept', wasCut: false }])
}, 20_000)

test('the sign-in service says another name of somebody at the moment in which a request of theirs comes', async () => {
  await t.store.asAdministrator(async (tx) => {
    await store.putPerson(tx, { id: 'dora', issuer: 'https://id.test', subject: 'dora', email: null, name: 'Dora', at })
    await store.addSignIn(tx, { id: 'of-dora', personId: 'dora', tokenHash: 'd'.repeat(64), groups: [], refreshToken: null, at, endsAt: new Date('2026-12-06T09:00:00Z') })
  })
  const reached = Promise.withResolvers<void>()
  const goOn = Promise.withResolvers<void>()
  const later = new Date('2026-12-05T10:00:00Z')
  const request = t.store.asAdministrator(async (tx) => {
    // `touchSignIn` holds the person first
    await store.renamePerson(tx, 'dora', { name: 'Dora E.', email: null })
    reached.resolve()
    await goOn.promise
    return store.touchSignIn(tx, 'of-dora', { at: later })
  })
  await reached.promise
  const checked = t.store.asAdministrator(async (tx) => {
    const isThere = await store.touchSignIn(tx, 'of-dora', { at: later, checked: { groups: [], refreshToken: null } })
    await store.renamePerson(tx, 'dora', { name: 'Dora Example', email: null })
    return isThere
  })
  await untilOneWaits()
  goOn.resolve()
  expect(await Promise.all([request, checked])).toEqual([true, true])
}, 20_000)

test('the data of a case is deleted while an approval of its run, which has just ended, is taken back', async () => {
  const runId = await addTestRun(t.store, 'finance', { releaseId })
  const { caseId } = (await inFinance((tx) => store.getRun(tx, runId)))!
  const request = await t.store.keep('finance', `runs/${runId}`, { amount: '12.00' })
  const later = new Date('2026-12-07T09:00:00Z')
  await inFinance((tx) => store.addApproval(tx, {
    id: 'yes-1', runId, requestKey: 'yes-1', digest: 'c'.repeat(64), rule: 'refunds', title: 'Refund', effect: 'final', amount: null, request, role: 'approver', standIn: null, peopleNeeded: 1, notBy: [], ownAllowed: null, wantedBy: [], retries: 0,
    askedAt: at, remindAt: later, deadlineAt: later, remindStandInAt: later, endsAt: later, lastStep: null, standInAskedAt: null,
  }))
  await inFinance((tx) => store.moveRun(tx, runId, { to: 'done', from: ['running'], at }))
  const reached = Promise.withResolvers<void>()
  const goOn = Promise.withResolvers<void>()
  // as the inbox does it: what is open first, and then the record of the run
  const withdrawn = inFinance(async (tx) => {
    const { approvals } = await store.holdLiveInbox(tx, runId)
    reached.resolve()
    await goOn.promise
    await store.holdRunRecord(tx, runId)
    return approvals
  })
  await reached.promise
  const deleted = inFinance((tx) => store.forgetCase(tx, caseId))
  await untilOneWaits()
  goOn.resolve()
  expect(await Promise.all([withdrawn, deleted])).toEqual([['yes-1'], { runs: [runId], wasForgotten: false, erased: [] }])
}, 20_000)

test('the data of a case is to be deleted while a run of it works: the answer comes at once, and that run waits for nobody', async () => {
  const runId = await addTestRun(t.store, 'finance', { releaseId })
  const { caseId } = (await inFinance((tx) => store.getRun(tx, runId)))!
  const reached = Promise.withResolvers<void>()
  const goOn = Promise.withResolvers<void>()
  const working = inFinance(async (tx) => {
    await store.holdRunRecord(tx, runId)
    reached.resolve()
    await goOn.promise
  })
  await reached.promise
  expect(await inFinance((tx) => store.forgetCase(tx, caseId))).toBe('open')
  goOn.resolve()
  await working
}, 20_000)

test('the same event comes once more for a case whose run is over, while the data of that case is deleted', async () => {
  const runId = await addTestRun(t.store, 'finance', { releaseId })
  const { caseId } = (await inFinance((tx) => store.getRun(tx, runId)))!
  await inFinance((tx) => store.moveRun(tx, runId, { to: 'done', from: ['running'], at }))
  const again = { package: 'refunds', workflow: 'refund', key: `case of ${runId}`, caseId: 'another', runId: 'another', until: at, at }
  const reached = Promise.withResolvers<void>()
  const goOn = Promise.withResolvers<void>()
  const started = inFinance(async (tx) => {
    await store.holdNamedRun(tx, runId)
    reached.resolve()
    await goOn.promise
    return store.takeCase(tx, again)
  })
  await reached.promise
  const deleted = inFinance((tx) => store.forgetCase(tx, caseId))
  await untilOneWaits()
  goOn.resolve()
  expect(await Promise.all([started, deleted])).toEqual([{ caseId, runId, isTaken: false }, { runs: [runId], wasForgotten: false, erased: [] }])
}, 20_000)

test('an administrator changes a schedule at the moment in which a run of it begins: neither waits for the other', async () => {
  const runId = await addTestRun(t.store, 'finance', { releaseId })
  await inFinance((tx) => store.putTrigger(tx, { id: 'refunds.refund.daily', package: 'refunds', workflow: 'refund', kind: 'schedule', settings: {}, nextAt: at, at }))
  const named = Promise.withResolvers<void>()
  const goOn = Promise.withResolvers<void>()
  const begun = inFinance(async (tx) => {
    await store.addStart(tx, { runId, triggerId: 'refunds.refund.daily', forPerson: null, accessKey: null, content: null, at, waits: false })
    named.resolve()
    await goOn.promise
    // as a budget does it that is used up now
    await store.holdArea(tx)
  })
  await named.promise
  const changed = await inFinance(async (tx) => {
    await store.holdArea(tx)
    return (await store.holdSchedules(tx, 'all')).map(({ id }) => id)
  })
  expect(changed).toEqual(['refunds.refund.daily'])
  goOn.resolve()
  await begun
}, 20_000)

test('a set of tests is sent back with a reason while the run of one of them is deleted: nobody asks for the run', async () => {
  await t.store.asAdministrator(async (tx) => {
    for (const id of ['eva', 'finn']) await store.putPerson(tx, { id, issuer: 'https://id.test', subject: id, email: null, name: id, at })
  })
  const runId = await addTestRun(t.store, 'finance', { releaseId })
  await inFinance((tx) => store.moveRun(tx, runId, { to: 'done', from: ['running'], at }))
  const [set, test] = ['01a2d000-0000-7000-8000-000000000001', '01a2d000-0000-7000-8000-000000000002']
  await owner`insert into case_sets (area_id, id, name, package, made_by, made_at, changed_at, chosen, plan, found, able, runs, state, asked_by, asked_at) values ('finance', ${set}::uuid, 'Theirs', 'refunds', 'eva', ${at}, ${at}, '{}', 'lot', 1, 1, 1, 'asked', 'eva', ${at})`
  await owner`insert into case_tests (area_id, id, run_id, set_id, package, version, release_digest, state, body, made_by, made_at, changed_at, asked_by, asked_at) values ('finance', ${test}::uuid, ${runId}, ${set}::uuid, 'refunds', '1.0.0', ${'a'.repeat(64)}, 'asked', ${new Uint8Array([1])}, 'eva', ${at}, ${at}, 'eva', ${at})`
  const reached = Promise.withResolvers<void>()
  const goOn = Promise.withResolvers<void>()
  const deleted = inFinance(async (tx) => {
    await store.holdRunRecord(tx, runId)
    reached.resolve()
    await goOn.promise
    await store.deleteCaseTests(tx, [runId])
  })
  await reached.promise
  const isBack = await inFinance((tx) => store.returnCaseSet(tx, { id: set, revision: 1 }, { by: 'finn', at, whyIn: test, body: new Uint8Array([2]) }))
  const [row] = await owner`select state, returned_by as by, encode(body, 'hex') as body from case_tests where id = ${test}::uuid`
  expect([isBack, row]).toEqual([true, { state: 'draft', by: 'finn', body: '02' }])
  goOn.resolve()
  await deleted
  expect(await owner`select 1 from case_tests where id = ${test}::uuid`).toHaveLength(0)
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
