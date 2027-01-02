/** The part of the program that carries stops out, with everything around it going wrong. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { continueSignal, UnknownRun } from '../../contracts/index.ts'
import { StoredRunRecord } from '../../record/index.ts'
import { addAccessKey, addRun, getRun, listAreaEvents, moveRun, putStoppedRun, setReleaseState, takeCase } from '../../store/index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ManualClock } from '../../testing/index.ts'
import { type NewStop, StopKeeper, type StopKeeperOptions, type StoppedBy, StopSwitches } from '../index.ts'

const DAY = 86_400_000
let t: TestStore
let sql: SQL
let clock: ManualClock
let record: StoredRunRecord
let switches: StopSwitches
let releaseId: string
/** What the engine was told, and what was canceled. */
let signals: string[]
let canceled: string[]
let warnings: Array<[string, unknown]>
let onSignal: (runId: string) => void
let onCancel: (runId: string) => void
beforeAll(async () => {
  t = await createTestStore({ connections: 12 })
  sql = new SQL(t.ownerUrl, { max: 2 })
  releaseId = await addTestRelease(t.store, 'finance')
  for (const [id, role] of [['otto', 'operator'], ['oma', 'operator'], ['rita', 'reviewer']]) {
    await sql`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) values (${id!}, 'https://id.example.com', ${id!}, ${`${id}@acme.test`}, ${id!}, now(), now())`
    await sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values ('finance', ${id!}, ${role!}, 'hand', 'test', now())`
  }
})
afterAll(async () => {
  await sql?.close()
  await t?.drop()
})
beforeEach(async () => {
  clock = new ManualClock(new Date('2026-12-05T09:00:00.000Z'))
  record = new StoredRunRecord({ store: t.store, clock, keys: { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) } })
  switches = new StopSwitches({ store: t.store, clock })
  signals = []
  canceled = []
  warnings = []
  onSignal = onCancel = () => {}
  await sql`update stops set ended_at = now(), ended_by = 'test', end_reason = 'The test before is over.' where ended_at is null`
  await sql`delete from stopped_runs`
  await sql`delete from notices`
  await sql`update runs set state = 'done', ended_at = now() where ended_at is null`
})

const otto: StoppedBy = { kind: 'person', id: 'otto' }
const keeper = (options: Partial<StopKeeperOptions> = {}) =>
  new StopKeeper({
    store: t.store, record, clock, log: { warn: (event, details) => void warnings.push([event, details]) },
    engine: { signal: async ({ runId, name, signalId }) => (onSignal(runId), signals.push(name), expect(signalId).toBe(name), 'taken') },
    cancel: async ({ areaId, runId, reason }) => {
      onCancel(runId)
      canceled.push(runId)
      return await t.store.inArea(areaId, tx => moveRun(tx, runId, { from: ['running', 'waiting', 'paused', 'queued'], to: 'canceled', at: clock.now(), error: { code: 'canceled', message: reason } }))
    },
    ...options,
  })
async function run(): Promise<string> {
  const id = Bun.randomUUIDv7()
  await t.store.inArea('finance', async tx => {
    const { caseId } = await takeCase(tx, { package: 'refunds', workflow: 'refund', key: id, caseId: Bun.randomUUIDv7(), runId: id, until: new Date(clock.now().getTime() + DAY), at: clock.now() })
    await addRun(tx, { id, caseId, releaseId, package: 'refunds', workflow: 'refund', state: 'running', startedBy: { kind: 'person', id: 'mia' }, input: { inline: {} }, at: clock.now() })
  })
  return id
}
async function set(stop: Partial<NewStop> = {}, who = otto): Promise<string> {
  const result = await switches.set('finance', { covers: 'area', id: null, form: 'pause', reason: 'Odd amounts.', ...stop }, who)
  if (result.kind === 'refused') throw new Error(result.message)
  return result.stop.stopId
}
const wait = (runId: string, step: string, stopId: string) => t.store.inArea('finance', tx => putStoppedRun(tx, { runId, step, stopId, at: clock.now() }))
const waiting = async () => ((await sql`select run_id, step, told_at from stopped_runs order by step`) as Array<{ step: string; told_at: Date | null }>).map(({ step, told_at }) => `${step} ${told_at ? 'told' : 'waits'}`)
const lift = (stopId: string) => switches.lift('finance', stopId, 'Repaired.', otto)
const nothing = { ended: 0, told: 0, moved: 0, reminded: 0, begun: 0, over: 0 }

describe('a round', () => {
  test('does nothing while a pause holds, tells each waiting place once when it is over, and never touches a place at another stop', async () => {
    const runId = await run()
    const [one, two] = [await set({ covers: 'workflow', id: 'refund' }), await set()]
    await wait(runId, 'a', one)
    await wait(runId, 'b', one)
    await wait(runId, 'c', two)
    expect(await keeper().round()).toEqual(nothing)
    await lift(one)
    expect(await keeper().round()).toEqual({ ...nothing, told: 2 })
    expect(signals).toEqual([continueSignal(one, 'a'), continueSignal(one, 'b')])
    expect(await waiting()).toEqual(['a told', 'b told', 'c waits'])
    expect(await keeper().round()).toEqual(nothing)
    // It looked, found the other stop, and waits at the same place again
    await wait(runId, 'a', two)
    await lift(two)
    expect((await keeper().round()).told).toBe(2)
    expect(warnings).toEqual([])
  })

  test('an engine that does not answer: the others are not asked for ever, nothing is lost, and the next round tells them', async () => {
    const stopId = await set()
    const runs = await Promise.all(Array.from({ length: 8 }, run))
    for (const runId of runs) await wait(runId, 'a', stopId)
    await lift(stopId)
    onSignal = () => {
      throw Object.assign(new Error('secret words of the driver'), { code: 'ECONNREFUSED' })
    }
    expect(await keeper().round()).toEqual(nothing)
    expect(warnings).toHaveLength(3)
    expect(JSON.stringify(warnings)).toContain('ECONNREFUSED')
    expect(JSON.stringify(warnings)).not.toContain('secret')
    onSignal = runId => {
      if (runId === runs[2]) throw new UnknownRun(runId)
    }
    expect((await keeper().round()).told).toBe(8)
    expect(signals).toHaveLength(7)
    // The engine never knew that one, so nobody will ever wait there
    expect(await waiting()).toEqual(Array(7).fill('a told'))
  })

  test('ends more runs than fit on one page, tells each of them why, and one that cannot be ended is tried again', async () => {
    const runs = await Promise.all(Array.from({ length: 230 }, run))
    const stopId = await set({ form: 'end', reason: 'An attack.' })
    let isBroken = true
    onCancel = runId => {
      if (isBroken && runId === runs[5]) throw new Error('no')
    }
    expect((await keeper().round()).ended).toBe(229)
    expect(warnings).toEqual([['stops.run_not_ended', { run: runs[5]!, stop: stopId, error: 'Error' }]])
    isBroken = false
    expect((await keeper().round()).ended).toBe(1)
    expect((await keeper().round()).ended).toBe(0)
    expect(new Set(canceled)).toEqual(new Set(runs))
    const events = await record.read({ areaId: 'finance', runId: runs[5]!, after: 0, limit: 10 })
    expect(events.map(({ event }) => event)).toEqual([{ type: 'run.stopped', v: 1, stopId, form: 'end', person: 'otto', reason: 'An attack.' }])
    expect((await t.store.inArea('finance', tx => getRun(tx, runs[5]!)))!.error).toEqual({ code: 'canceled', message: 'A person stopped it: An attack.' })
  }, 30_000)

  test('gives up for this round when nothing can be ended, instead of trying every run', async () => {
    await Promise.all(Array.from({ length: 60 }, run))
    await set({ form: 'end' })
    onCancel = () => {
      throw new Error('no')
    }
    expect(await keeper().round()).toEqual(nothing)
    expect(warnings).toHaveLength(30)
  }, 30_000)

  test('ends the runs of one release, and none of another version', async () => {
    const mine = await run()
    const other = await addTestRun(t.store, 'finance', { releaseId: await addTestRelease(t.store, 'finance', '3.0.0') })
    await set({ covers: 'release', id: releaseId, form: 'end' })
    expect((await keeper().round()).ended).toBe(1)
    expect(canceled).toEqual([mine])
    expect((await t.store.inArea('finance', tx => getRun(tx, other)))!.endedAt).toBeNull()
  })

  test('a stop of a release that was taken back ends itself when every run of it is over; of a release that gets new runs it stays', async () => {
    const lost = await addTestRelease(t.store, 'finance', '4.0.0')
    const runs = [await addTestRun(t.store, 'finance', { releaseId: lost }), await addTestRun(t.store, 'finance', { releaseId: lost })]
    const [ofLost, ofGood] = [await set({ covers: 'release', id: lost }), await set({ covers: 'release', id: releaseId })]
    const isOver = (runId: string) => t.store.inArea('finance', tx => moveRun(tx, runId, { from: ['running'], to: 'done', at: clock.now() }))
    const open = async () => (await switches.list('finance')).map(({ stopId }) => stopId)
    await isOver(runs[0]!)
    await t.store.inArea('finance', tx => setReleaseState(tx, lost, 'revoked', 'The key "Build" was revoked.'))
    await keeper().round()
    expect(await open()).toEqual([ofLost, ofGood])
    await isOver(runs[1]!)
    await keeper().round()
    expect(await open()).toEqual([ofGood])
    const [event] = await t.store.inArea('finance', tx => listAreaEvents(tx, { types: ['stop.lifted'], limit: 1 }))
    expect(event).toMatchObject({ actor: { kind: 'system' }, details: { stopId: ofLost, covers: 'release', id: lost, why: 'Every run of it is over.' } })
  })

  test('a stop of one run ends itself when the run is over, and says so in the record of the area', async () => {
    const [runId, other] = [await run(), await run()]
    const [stopId, stays] = [await set({ covers: 'run', id: runId }), await set({ covers: 'run', id: other })]
    await keeper().round()
    expect((await switches.list('finance')).map(stop => stop.stopId)).toEqual([stopId, stays].sort())
    await t.store.inArea('finance', tx => moveRun(tx, runId, { from: ['running'], to: 'done', at: clock.now() }))
    await keeper().round()
    expect((await switches.list('finance')).map(stop => stop.stopId)).toEqual([stays])
    const [event] = (await sql`select type, actor_kind, details::text from area_events where type = 'stop.lifted' order by number desc limit 1`) as Array<{ type: string; actor_kind: string; details: string }>
    expect(event).toMatchObject({ type: 'stop.lifted', actor_kind: 'system' })
    expect(JSON.parse(event!.details)).toEqual({ stopId, covers: 'run', id: runId, why: 'The run is over.' })
  })

  test('what goes wrong in one area does not stop the others, and the database that is away does not end the part', async () => {
    const all = await switches.setForAll({ form: 'pause', reason: 'Move.' }, 'root')
    const runId = await run()
    await wait(runId, 'a', all.stopId)
    await switches.liftForAll(all.stopId, 'Moved.', 'root')
    await switches.set('sales', { covers: 'area', id: null, form: 'end', reason: 'Closed.' }, otto)
    const inArea = t.store.inArea.bind(t.store)
    const store = Object.create(t.store, { inArea: { value: (area: string, ...rest: [never]) => (area === 'sales' ? Promise.reject(new Error('away')) : inArea(area, ...rest)) } }) as typeof t.store
    expect((await keeper({ store }).round()).told).toBe(1)
    expect(warnings).toEqual([['stops.area_failed', { area: 'sales', error: 'Error' }]])

    const away = Object.create(t.store, { asAdministrator: { value: () => Promise.reject(Object.assign(new Error('away'), { code: 'unreachable' })) } }) as typeof t.store
    const end = new AbortController()
    const part = keeper({ store: away, pauseMs: 1_000 })
    const done = part.run(end.signal)
    for (let rounds = 2; rounds < 5; rounds++) {
      while (warnings.length < rounds || clock.open === 0) await Bun.sleep(1)
      await clock.advance(1_000)
    }
    end.abort()
    await done
    expect(warnings.at(-1)).toEqual(['stops.round_failed', { error: 'unreachable' }])
  })

  test('begins at once when this program has set a stop', async () => {
    const runId = await run()
    const end = new AbortController()
    const part = keeper({ pauseMs: 3_600_000 })
    const done = part.run(end.signal)
    while (clock.open === 0) await Bun.sleep(1)
    await set({ covers: 'run', id: runId, form: 'end' })
    part.wake()
    while (canceled.length === 0) await Bun.sleep(1)
    end.abort()
    await done
    expect(canceled).toEqual([runId])
  })
})

describe('a stop that somebody forgot', () => {
  const told = async () => ((await sql`select person_id, about, about_id, kind from notices order by person_id`) as Array<{ person_id: string; about: string; about_id: string; kind: string }>).map(n => `${n.person_id} ${n.about} ${n.about_id} ${n.kind}`)

  test('is brought back to whoever set it after 24 hours, once', async () => {
    const stopId = await set()
    await clock.advance(DAY - 1_000)
    expect((await keeper().round()).reminded).toBe(0)
    await clock.advance(1_000)
    expect((await keeper().round()).reminded).toBe(1)
    expect(await told()).toEqual([`otto stop ${stopId} still_stopped`])
    expect((await switches.list('finance'))[0]).toMatchObject({ stopId, remindedAt: clock.now().toISOString() })
    await clock.advance(DAY)
    expect((await keeper().round()).reminded).toBe(0)
  })

  test('two programs remind at the same time: one email', async () => {
    await set()
    await clock.advance(DAY)
    const rounds = await Promise.all([keeper().round(), keeper().round(), keeper().round()])
    expect(rounds.reduce((sum, { reminded }) => sum + reminded, 0)).toBe(1)
    expect(await told()).toHaveLength(1)
  })

  test('of a key goes to whoever made the key; of somebody who may not take it away, and of the server, to all operators', async () => {
    await t.store.inArea('finance', async tx => {
      for (const [id, by] of [['k-1', 'oma'], ['k-2', 'rita']] as const) await addAccessKey(tx, { id, name: id, hash: id.padEnd(64, '0'), start: id, role: 'operator', by, at: clock.now(), endsAt: new Date(clock.now().getTime() + 90 * DAY) })
      // a list has 1,000 at most, and these are newer (#1581)
      const newer = new Date(clock.now().getTime() + 1)
      for (let n = 0; n < 1000; n++) await addAccessKey(tx, { id: `later-${n}`, name: 'later', hash: `${n}`.padStart(64, '0'), start: 'later', role: 'operator', by: 'rita', at: newer, endsAt: new Date(newer.getTime() + DAY) })
    })
    const byKey = await set({}, { kind: 'access_key', id: 'k-1' })
    const byOther = await set({}, { kind: 'access_key', id: 'k-2' })
    expect((await switches.list('finance')).map(({ byName }) => byName).toSorted()).toEqual(['k-1', 'k-2'])
    const byNobody = await set({}, { kind: 'person', id: 'left-the-company' })
    const all = await switches.setForAll({ form: 'pause', reason: 'Move.' }, 'root')
    await clock.advance(DAY)
    expect((await keeper().round()).reminded).toBe(4)
    expect((await told()).sort()).toEqual([`oma stop ${byKey} still_stopped`, ...[byOther, byNobody, all.stopId].flatMap(id => ['oma', 'otto'].map(name => `${name} stop ${id} still_stopped`))].sort())
    expect((await keeper().round()).reminded).toBe(0)
  })
})
