/** A run that was over goes on although nobody trusts its release any more (#1562): what holds it, and what does not. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { recordRetry, StoredRunRecord } from '../../record/index.ts'
import { liftStopIn, setStopIn, type StoppedBy, StopKeeper } from '../../stops/index.ts'
import { type AreaTx, getRelease, getRun, listOpenStops, moveRun } from '../../store/index.ts'
import { addTestRun, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { holdRunThatGoesOn, StoredReleases } from '../index.ts'
import { type TestKey, testKey, testRelease } from '../testing/index.ts'

const area = 'finance'
/** Each question gets a later time, as with a real clock. */
let at = Date.parse('2027-01-04T09:00:00Z')
const clock = { now: () => new Date(at++), waitUntil: async () => {} }
const otto: StoppedBy = { kind: 'person', id: 'otto' }

let t: TestStore
let sql: SQL
let key: TestKey
let record: StoredRunRecord
let releaseId: string
let versions = 0
const inArea = <T>(work: (tx: AreaTx) => Promise<T>): Promise<T> => t.store.inArea(area, work)
const releases = (state: 'active' | 'revoked') => new StoredReleases({ store: t.store, clock, keys: [{ ...key.trust, state }], models: () => ({}), isForTests: () => false })
const follow = (state: 'active' | 'revoked') => releases(state).followKeys(area)
const keeper = () => new StopKeeper({ store: t.store, record, clock, engine: { signal: async () => 'taken' }, cancel: async () => true, log: { warn: () => {} } })

beforeAll(async () => {
  t = await createTestStore({ connections: 12 })
  sql = new SQL(t.ownerUrl, { max: 2 })
  key = await testKey()
  record = new StoredRunRecord({ store: t.store, clock, keys: { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) } })
  await sql`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) values ('otto', 'https://id.example.com', 'otto', 'otto@acme.test', 'Otto', now(), now())`
  await sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values (${area}, 'otto', 'operator', 'hand', 'test', now())`
})
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})
beforeEach(async () => {
  const result = await releases('active').install({ areaId: area, archive: await testRelease(key, { version: `1.0.${versions++}` }), actor: otto as { kind: 'person'; id: string }, from: 'test' })
  if (result.kind === 'refused') throw new Error(result.message)
  releaseId = result.release.id
})

const fail = (runId: string) => inArea((tx) => moveRun(tx, runId, { from: ['running'], to: 'failed', at: clock.now(), error: { code: 'step_failed', message: 'x', step: 'look' } }))
async function failedRun(): Promise<string> {
  const runId = await addTestRun(t.store, area, { releaseId })
  await fail(runId)
  return runId
}
const letGoOn = (runId: string, number = 1) =>
  recordRetry({ store: t.store, record, clock, beforeItGoesOn: (tx, release) => holdRunThatGoesOn(tx, clock, release) }, { runId, step: 'look', by: 'otto', reason: 'Repaired.', number, again: ['look'] })
const stateOf = async (runId: string) => (await inArea((tx) => getRun(tx, runId)))!.state
/** Who holds the runs of this release. */
const held = async () => (await inArea(listOpenStops)).filter(({ covers, target }) => covers === 'release' && target === releaseId).map(({ setBy, form }) => `${setBy} ${form}`)
const set = (form: 'pause' | 'end' = 'pause') => inArea((tx) => setStopIn(tx, clock, { covers: 'release', id: releaseId, form, reason: 'I look at it.' }, otto))
const lift = (who: StoppedBy) => inArea(async (tx) => {
  for (const { id, target } of await listOpenStops(tx)) if (target === releaseId) expect(await liftStopIn(tx, clock, id, 'I know this one.', who)).toBe('lifted')
})
const HELD = ['server:settings pause']

test('a release that is trusted, or retired, holds nothing', async () => {
  const runId = await failedRun()
  await letGoOn(runId)
  expect([await stateOf(runId), await held()]).toEqual(['running', []])
  await fail(runId)
  await releases('active').retire({ areaId: area, releaseId, actor: { kind: 'person', id: 'otto' }, reason: 'Old.' })
  await letGoOn(runId, 2)
  expect([await stateOf(runId), await held()]).toEqual(['running', []])
})

test('nobody had to decide before, or the runs were over before anybody did: it is held, and the operators are asked', async () => {
  const [first, second] = [await failedRun(), await failedRun()]
  await follow('revoked')
  expect(await held()).toEqual([])
  await letGoOn(first)
  expect([await stateOf(first), await held()]).toEqual(['running', HELD])
  // the engine asks a second time after a stop of the program, and the other run finds the same stop
  await letGoOn(first)
  await letGoOn(second)
  expect(await held()).toEqual(HELD)
  expect(await sql`select 1 from notices n join stops s on s.id = n.about_id where s.target = ${releaseId}`).toHaveLength(1)
  for (const runId of [first, second]) await fail(runId)
  await keeper().round()
  expect(await held()).toEqual([])
  await letGoOn(first, 2)
  expect(await held()).toEqual(HELD)
})

test.each<[string, StoppedBy]>([['a person', otto], ['an access key', { kind: 'access_key', id: 'k1' }], ['the command on the server', { kind: 'server', name: 'Otto' }]])('what %s has decided since counts, also after more failures', async (_who, who) => {
  const runId = await failedRun()
  await follow('revoked')
  await letGoOn(runId)
  await lift(who)
  for (const number of [2, 3]) {
    await fail(runId)
    await letGoOn(runId, number)
    expect(await held()).toEqual([])
  }
})

test('the last word counts: to end them after they were let go on, and what was said before the key was revoked again', async () => {
  const runId = await failedRun()
  await follow('revoked')
  await letGoOn(runId)
  await lift(otto)
  await fail(runId)
  await set('end')
  await keeper().round()
  expect(await held()).toEqual([])
  await letGoOn(runId, 2)
  expect(await held()).toEqual(HELD)
  await lift(otto)
  await fail(runId)

  await follow('active')
  await follow('revoked')
  await letGoOn(runId, 3)
  expect(await held()).toEqual(HELD)
})

test('a stop that a person has set holds it already', async () => {
  const runId = await failedRun()
  await follow('revoked')
  await set()
  await letGoOn(runId)
  expect(await held()).toEqual(['otto pause'])
})

test('at the same moment: the key is revoked, or the stop ends by itself. The run never goes on without a stop', async () => {
  const runId = await failedRun()
  let number = 0
  for (let round = 0; round < 60; round++) {
    const isIdle = round % 2 === 0
    if (isIdle) {
      await follow('revoked')
      await letGoOn(runId, ++number)
      await fail(runId)
      expect(await held()).toEqual(HELD)
    }
    await Promise.all([isIdle ? keeper().round() : follow('revoked'), letGoOn(runId, ++number)])
    expect({ round, state: await stateOf(runId), release: (await inArea((tx) => getRelease(tx, releaseId)))!.state, held: await held() }).toEqual({ round, state: 'running', release: 'revoked', held: HELD })
    await fail(runId)
    await follow('active')
  }
}, 30_000)

/** Until a transaction of the program waits for another one. */
async function untilOneWaits(): Promise<void> {
  for (let look = 0; look < 500; look++) {
    const [{ waits }] = (await sql`select count(*)::int as waits from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as [{ waits: number }]
    if (waits > 0) return
    await Bun.sleep(10)
  }
  throw new Error('No transaction waits')
}

test('the run is held by somebody who writes into the record of the area next, such as a deletion: the retry waits for them, and not they for it', async () => {
  const runId = await failedRun()
  await follow('revoked')
  const { promise: holds, resolve: isHeld } = Promise.withResolvers<void>()
  const other = sql.begin(async (tx: SQL) => {
    await tx`select 1 from runs where id = ${runId} for update`
    isHeld()
    await untilOneWaits()
    await tx`select 1 from areas where id = ${area} for no key update`
    return {}
  })
  await holds
  await letGoOn(runId)
  await other
  expect([await stateOf(runId), await held()]).toEqual(['running', HELD])
}, 20_000)

test('an operator takes a stop away while the keys change, which writes into the record of the area before it takes the same one away', async () => {
  await failedRun()
  await set()
  const { promise: holds, resolve: isHeld } = Promise.withResolvers<void>()
  const other = sql.begin(async (tx: SQL) => {
    await tx`select pg_advisory_xact_lock(hashtextextended(${`stops:${area}`}, 0))`
    await tx`select 1 from areas where id = ${area} for no key update`
    isHeld()
    await untilOneWaits()
    await tx`select 1 from stops where target = ${releaseId} for update`
    return {}
  })
  await holds
  await lift(otto)
  await other
  expect(await held()).toEqual([])
}, 20_000)
