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
  owner = new SQL(t.ownerUrl, { max: 2 })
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

test('a budget lets in what waits for a schedule, and notes that it has nothing left, while an administrator changes that schedule', async () => {
  const id = 'refunds.refund.at-noon'
  await inFinance((tx) => store.putTrigger(tx, { id, package: 'refunds', workflow: 'refund', kind: 'schedule', settings: {}, nextAt: at, at }))
  const hasLine = Promise.withResolvers<void>()
  const goOn = Promise.withResolvers<void>()
  const limits = { atOnce: null, perHour: null, most: 10, now: at }
  const lets = inFinance(async (tx) => {
    await store.holdBudgets(tx)
    const may = await store.startsThatMayBegin(tx, id, { ...limits, closed: [] })
    hasLine.resolve()
    await goOn.promise
    // as the event in the record of the area does it
    await store.holdArea(tx)
    return may
  })
  await hasLine.promise
  // nobody else has the line meanwhile, and it waits for nobody either
  expect(await inFinance((tx) => store.letStartsIn(tx, id, limits))).toEqual([])
  const changes = inFinance(async (tx) => {
    await store.holdArea(tx)
    setTimeout(goOn.resolve, 300)
    return (await store.holdSchedules(tx, 'all')).map((one) => one.id)
  })
  expect(await Promise.all([lets, changes])).toEqual([{ over: [], next: [] }, expect.arrayContaining([id])])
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
    await store.forgetCase(tx, (await store.getRun(tx, runId))!.caseId)
  })
  await reached.promise
  const isBack = await inFinance((tx) => store.returnCaseSet(tx, { id: set, revision: 1 }, { by: 'finn', at, whyIn: test, body: new Uint8Array([2]) }))
  const [row] = await owner`select state, returned_by as by, encode(body, 'hex') as body from case_tests where id = ${test}::uuid`
  expect([isBack, row]).toEqual([true, { state: 'draft', by: 'finn', body: '02' }])
  goOn.resolve()
  await deleted
  expect(await owner`select 1 from case_tests where id = ${test}::uuid`).toHaveLength(0)
}, 20_000)

test('an agent asks a visitor for a proof once more while the visitor is forgotten', async () => {
  const visitor = { id: 'visitor', publicId: 'opened', secret: 'digest', door: 'page' as const, site: null, language: 'en', riddle: null, at }
  const proof = { visitorId: 'visitor', conversation: 'talk', tool: 'get-order', kind: 'email' as const, value: 'digest of an address', address: 'sealed', at }
  await t.store.asAdministrator((tx) => store.putPerson(tx, { id: 'visitors', issuer: 'https://id.test', subject: 'visitors', email: null, name: 'Visitors', at }))
  await owner`
    insert into public_agents (area_id, id, name, package, agent, person_id, state, by_link, by_window, by_a2a, per_visitor, per_network, day_usd, keep_days, reason, opened_by, opened_at, changed_by, changed_at)
    values ('finance', 'opened', 'refunds', 'refunds', 'refund-agent', 'visitors', 'open', true, false, false, 10, 10, 1, 30, 'r', 'ada', ${at}, 'ada', ${at})`
  await inFinance(async (tx) => {
    await store.addPublicVisitor(tx, visitor)
    await store.addPublicProof(tx, { ...proof, id: 'first' })
  })
  const { promise: held, resolve: isHeld } = Promise.withResolvers<void>()
  const forgotten = owner.begin(async (sql: SQL) => {
    // as a deletion does it: the visitor, and then what goes with them
    await sql`select 1 from public_visitors where id = 'visitor' for update`
    isHeld()
    await untilOneWaits()
    await sql`delete from public_visitors where id = 'visitor'`
    return {}
  })
  await held
  const asked = inFinance((tx) => store.addPublicProof(tx, { ...proof, id: 'second' })).then(() => 'asked', (err: Error) => err.message)
  await forgotten
  // there is nobody any more whom it could be about
  expect(await asked).toContain('public_proofs')
  expect(await owner`select 1 from public_proofs`).toHaveLength(0)
}, 20_000)

test('documents are deleted while a model reads them, and while the vectors of the model before it go', async () => {
  const [shelf, first, second] = ['01a2d000-0000-7000-8000-0000000000a0', '01a2d000-0000-7000-8000-0000000000a1', '01a2d000-0000-7000-8000-0000000000a2']
  const document = { title: 'Handbook', digest: 'd', about: {}, parts: [1, 2].map((number) => ({ place: 'Page', text: `Part ${number}`, length: 2, words: ['part'] })) }
  const vectors = [1, 2].map((number) => ({ number, vector: [1, 0, 0] }))
  await inFinance(async (tx) => {
    await store.takeShelf(tx, 'release', 'digest', { id: shelf, at })
    for (const id of [first, second]) await store.addSearchDocument(tx, shelf, { ...document, id, name: id }, at)
    await store.addShelfModel(tx, shelf, { model: 'old', uses: {} }, at)
    for (const id of [first, second]) await store.addVectors(tx, { document: id, model: 'old', shelf }, vectors)
    await store.addShelfModel(tx, shelf, { model: 'new', uses: {} }, at)
  })
  await owner`update search_models set ready_at = ${at} where model = 'new'`

  // one of the two documents is deleted at this moment: its vectors are left to that deletion, and the old model stays for now
  const counts: number[] = []
  await owner.begin(async (sql: SQL) => {
    await sql`select 1 from search_documents where id = ${first}::uuid for update`
    for (let turn = 0; turn < 2; turn++) counts.push(await inFinance((tx) => store.deleteOldVectors(tx, 'new', 10)))
    await sql`delete from search_documents where id = ${first}::uuid`
    return {}
  })
  for (let turn = 0; turn < 2; turn++) counts.push(await inFinance((tx) => store.deleteOldVectors(tx, 'new', 10)))
  expect(counts).toEqual([2, 0, 1, 0])
  expect([...(await owner`select model from search_models`)]).toEqual([{ model: 'new' }])

  // the shelf is deleted while the work on its last document ends, which has the model first
  const { promise: held, resolve: isHeld } = Promise.withResolvers<void>()
  const ended = owner.begin(async (sql: SQL) => {
    await sql`select 1 from search_models where model = 'new' for update`
    isHeld()
    await untilOneWaits()
    await sql`delete from search_work where document_id = ${second}::uuid`
    return {}
  })
  await held
  expect(await inFinance((tx) => store.deleteShelf(tx, shelf))).toBe(true)
  await ended
  expect(await owner`select 1 from search_documents`).toHaveLength(0)
}, 20_000)

test('an index in a store of the company begins anew while somebody takes it away', async () => {
  const index = { id: '01a2d000-0000-7000-8000-0000000000b0', base: 'rules', shelf: '01a2d000-0000-7000-8000-0000000000b1', connection: 'vectors', place: 'p', whose: 'A store', name: 'nexgile-finance', model: 'm', size: 3, texts: false }
  await inFinance(async (tx) => {
    await store.addOwnIndex(tx, index, { holder: 'program', at, until: at })
    await store.documentsAreWritten(tx, index.id, [{ document: '01a2d000-0000-7000-8000-0000000000b2', since: 1, until: 2, readersDigest: 'nobody', numbers: [1] }])
    await store.setOwnIndexState(tx, index.id, 'ready', at)
  })
  const { promise: held, resolve: isHeld } = Promise.withResolvers<void>()
  const gone = owner.begin(async (sql: SQL) => {
    await sql`select 1 from outside_indexes where id = ${index.id}::uuid for update`
    isHeld()
    await untilOneWaits()
    await sql`delete from outside_indexes where id = ${index.id}::uuid`
    return {}
  })
  await held
  await inFinance((tx) => store.startOwnIndexAnew(tx, index.id, at))
  await gone
  expect(await owner`select 1 from outside_documents`).toHaveLength(0)
}, 20_000)

test('somebody ends the link to their chat program while a card of theirs is written there', async () => {
  await t.store.asAdministrator((tx) => store.putPerson(tx, { id: 'gil', issuer: 'https://id.test', subject: 'gil', email: null, name: 'Gil', at }))
  await owner`insert into channels (area_id, kind, state_at) values ('finance', 'slack', ${at})`
  await owner`insert into channel_people (area_id, id, kind, outside_id, name, person_id, linked_at, first_at, last_at) values ('finance', 'gil-there', 'slack', 'U1', 'Gil', 'gil', ${at}, ${at}, ${at})`
  await owner`insert into channel_cards (area_id, id, kind, channel_person_id, person_id, about, about_id, round, look_at, asked_at) values ('finance', 'card', 'slack', 'gil-there', 'gil', 'approval', 'approval', 1, ${at}, ${at})`
  await owner`insert into channel_messages (area_id, id, kind, place, key, channel_person_id, needs_role, next_at, created_at) values ('finance', 'message', 'slack', 'D1', 'card:card:1', 'gil-there', true, ${at}, ${at})`
  const { promise: held, resolve: isHeld } = Promise.withResolvers<void>()
  const written = owner.begin(async (sql: SQL) => {
    await sql`select 1 from channel_cards where id = 'card' for update`
    isHeld()
    await untilOneWaits()
    await sql`update channel_messages set version = version + 1 where id = 'message'`
    return {}
  })
  await held
  expect(await inFinance((tx) => store.unlinkChannelPerson(tx, 'gil-there', at))).toBe('gil')
  await written
  expect([...(await owner`select state, result from channel_messages where id = 'message'`)]).toEqual([{ state: 'ended', result: 'unlinked' }])
  expect([...(await owner`select touches, look_at = '-infinity' as "isNext" from channel_cards where id = 'card'`)]).toEqual([{ touches: 1, isNext: true }])
}, 20_000)

test('everything about somebody who wrote in a chat program is deleted while a card of theirs is written there', async () => {
  await t.store.asAdministrator((tx) => store.putPerson(tx, { id: 'hana', issuer: 'https://id.test', subject: 'hana', email: null, name: 'Hana', at }))
  await owner`insert into channels (area_id, kind, state_at) values ('finance', 'teams', ${at})`
  await owner`insert into channel_people (area_id, id, kind, outside_id, name, person_id, linked_at, first_at, last_at) values ('finance', 'hana-there', 'teams', 'U2', 'Hana', 'hana', ${at}, ${at}, ${at})`
  await owner`insert into channel_cards (area_id, id, kind, channel_person_id, person_id, about, about_id, look_at, asked_at) values ('finance', 'card-of-hana', 'teams', 'hana-there', 'hana', 'approval', 'approval', ${at}, ${at})`
  await owner`insert into channel_events (area_id, id, kind, key, channel_person_id, content, key_id, next_at, received_at) values ('finance', 'event-of-hana', 'teams', 'k', 'hana-there', 'c', 'key', ${at}, ${at})`
  const message = (id: string) => ({ id, kind: 'teams', place: 'D2', key: id, channelPersonId: 'hana-there', needsRole: true, sealed: { ciphertext: new Uint8Array([1]), keyId: 'key' }, at })
  for (const [table, work] of [
    ['channel_cards', async (tx: store.AreaTx) => store.putCard(tx, (await store.getCard(tx, 'card-of-hana'))!, { round: 1, version: 1, mark: null, shown: null, hasLooked: false, lookAgainAt: at }, at)],
    ['channel_events', (tx: store.AreaTx) => store.endChannelEvent(tx, 'event-of-hana', { result: 'answered', at })],
  ] as const) {
    const { promise: held, resolve: isHeld } = Promise.withResolvers<void>()
    const deleted = owner.begin(async (sql: SQL) => {
      await sql`select 1 from channel_people where id = 'hana-there' for update`
      isHeld()
      await untilOneWaits()
      // as the deletion of the person does it a moment later
      await sql`select 1 from ${sql(table)} where channel_person_id = 'hana-there' for update`
      return {}
    })
    await held
    const isMine = await inFinance(async (tx) => {
      const mine = await work(tx)
      if (mine) await store.addChannelMessage(tx, message(`for-${table}`))
      return mine
    })
    await deleted
    expect(isMine).toBe(true)
  }
  expect(await inFinance((tx) => store.deleteChannelPerson(tx, 'hana-there'))).toEqual({ kind: 'teams' })
  expect(await owner`select 1 from channel_messages where channel_person_id = 'hana-there'`).toHaveLength(0)
}, 20_000)

test('what agents have kept from a case is deleted while somebody deletes in the same memory', async () => {
  const runId = await addTestRun(t.store, 'finance', { releaseId })
  const caseId = await inFinance(async (tx) => (await store.getRun(tx, runId))!.caseId)
  const until = new Date('2030-01-01')
  for (const [subject, work] of [
    ['C-1', (tx: store.AreaTx) => store.forgetMemoryOf(tx, caseId, [runId])],
    ['C-2', (tx: store.AreaTx) => store.deleteMemoryEntry(tx, 'memory-C-2', 1)],
    ['C-3', (tx: store.AreaTx) => store.deleteMemory(tx, 'memory-C-3')],
  ] as const) {
    const memory = `memory-${subject}`
    await inFinance(async (tx) => {
      await store.holdMemory(tx, { package: 'refunds', agent: 'reader', field: 'customer', subjects: [subject], tryCase: null }, memory)
      await store.addMemoryEntry(tx, memory, { text: 'Wants paper.', by: { runId, requestKey: `remember/${subject}` }, at, until }, null)
    })
    const { promise: held, resolve: isHeld } = Promise.withResolvers<void>()
    const other = owner.begin(async (sql: SQL) => {
      // as everybody who deletes in a memory: the memory, and then its entries
      await sql`select 1 from agent_memories where id = ${memory} for update`
      isHeld()
      await untilOneWaits()
      await sql`delete from agent_memory_entries where memory_id = ${memory}`
      return {}
    })
    await held
    await inFinance<unknown>(work)
    await other
    expect(await owner`select 1 from agent_memory_entries where memory_id = ${memory}`).toHaveLength(0)
  }
}, 30_000)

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
  await expect(other.drop()).rejects.toThrow('Once, two transactions waited for each other')
  expect(await countDeadlocks(t.ownerUrl).catch(() => -1)).toBe(0)
}, 20_000)

test('a webhook that has failed before goes at the moment in which one of its calls has arrived', async () => {
  const runId = await addTestRun(t.store, 'finance', { releaseId })
  await t.store.asAdministrator((tx) => store.putPerson(tx, { id: 'dora', issuer: 'https://id.test', subject: 'dora', email: null, name: 'Dora', at }))
  await inFinance(async (tx) => {
    await store.addWebhook(tx, { id: 'hook-1', kind: 'address', address: 'https://erp.example.com/runs', events: ['run.finished'], workflows: null, withOutput: false, by: 'dora', at })
    await store.addWebhookCalls(tx, [{ id: 'call-1', webhookId: 'hook-1', runId, number: 1, event: 'run.finished', at }])
  })
  await owner`update webhooks set fails = 1, failing_since = ${at} where id = 'hook-1'`
  const held = Promise.withResolvers<void>()
  const goOn = Promise.withResolvers<void>()
  const gone = inFinance(async (tx) => {
    await store.getWebhook(tx, { id: 'hook-1' }, { hold: true })
    held.resolve()
    await goOn.promise
    await store.removeWebhook(tx, 'hook-1', at)
  })
  await held.promise
  const sent = inFinance((tx) => store.endWebhookCall(tx, { id: 'call-1', webhookId: 'hook-1' }, { status: 204, code: null, tookMs: 12 }, at))
  await untilOneWaits()
  goOn.resolve()
  await Promise.all([gone, sent])
  expect(await inFinance((tx) => store.getWebhookCall(tx, 'call-1'))).toMatchObject({ state: 'not_needed' })
}, 20_000)
