/** What the program deletes by itself, once a day. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { StoredObservations } from '@nexgile/agent-runtime/observations'
import { addEventArrival, addEventMessage, addHeardEvents, addStudioCounts, addTrouble, closeArea, getObservations, getRun, listAreas, listTroubles, listUntoldDays, noteTrouble, putArea, putEventSecret, putTrigger, rolesInAreas, setGroupRoles, timesOfModels } from '@nexgile/agent-runtime/store'
import { addTestRelease, addTestRun } from '@nexgile/agent-runtime/store/testing'
import { ManualClock, until } from '@nexgile/agent-runtime/testing'
import { cleaning } from '../cleaning.ts'
import type { Program } from '../program.ts'
import { addPerson, call } from './callers.ts'
import { keep } from './letters.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const clock = new ManualClock('2027-01-04T08:00:00.000Z')
let t: TestInstallation
let program: Program
beforeAll(async () => {
  t = await createInstallation()
  program = await t.start({ clock, parts: (base) => [cleaning(base)] })
})
afterAll(() => t.drop())

const cleaned = () => t.lines.filter((line) => line.event === 'cleaned')
/** So many days later, day by day. */
async function pass(days: number): Promise<void> {
  // the part that asks the sign-in service wakes up often; this one once a day
  for (let day = 0; day < days; day++) {
    const before = cleaned().length
    await clock.jump(new Date(clock.now().getTime() + DAY))
    await until('it has cleaned', () => cleaned().length > before)
  }
}

test('sessions 30 days after their end, roles of groups after 90 days without the person, problems 90 days after somebody took note, numbers for Studio after 400 days', async () => {
  const { store } = program.runtime
  await until('it has cleaned at the start', () => cleaned().length === 1)
  const at = clock.now()
  const gone = await addPerson(program, 'gone', { finance: ['auditor'] })
  const here = await addPerson(program, 'here', {}, { endsAt: new Date(at.getTime() + 200 * DAY) })
  await store.asAdministrator(async (tx) => {
    for (const { id } of [gone, here]) await setGroupRoles(tx, id, [{ area: 'finance', role: 'approver' }], at)
  })
  const [noted, open] = await store.inArea('finance', async (tx) => {
    const one = await addTrouble(tx, { code: 'model.gone', about: { model: 'a' }, message: 'x', at })
    const two = await addTrouble(tx, { code: 'model.gone', about: { model: 'b' }, message: 'x', at })
    await noteTrouble(tx, one.id, { by: here.id, at, times: 1 })
    return [one.id, two.id]
  })
  await store.inArea('finance', (tx) => addStudioCounts(tx, [370, 0].map((days) => ({ at: new Date(at.getTime() - days * DAY), package: 'refunds', started: 1, ended: null, costUsd: '0' }))))
  const studioDays = () => store.asAdministrator(async (tx) => (await listUntoldDays(tx, 10)).map(({ day }) => day))
  const sessions = async () => (await t.owner`select person_id from sign_ins order by 1`).map((row: { person_id: string }) => row.person_id)
  const roles = (id: string) => store.asAdministrator(async (tx) => (await rolesInAreas(tx, id, at)).map(({ role }) => role).sort())
  const troubles = () => store.inArea('finance', async (tx) => (await listTroubles(tx, { withNoted: true })).map(({ id }) => id).sort())

  await pass(30)
  expect(await sessions()).toEqual([gone.id, here.id].sort())
  expect(await studioDays()).toEqual(['2025-12-30', '2027-01-04'])
  await pass(2)
  expect(await sessions()).toEqual([here.id])
  expect(await studioDays()).toEqual(['2027-01-04'])
  await pass(57)
  expect((await call(program, here, 'GET', '/api/v1/me')).status).toBe(200)
  expect(await roles(gone.id)).toEqual(['approver', 'auditor'])
  expect(await troubles()).toEqual([noted, open].sort())
  await pass(3)
  // what somebody was given by hand is only taken by hand
  expect(await roles(gone.id)).toEqual(['auditor'])
  expect(await roles(here.id)).toEqual(['approver'])
  expect(await troubles()).toEqual([open])
}, 30_000)

test('what agents have read goes after the days of its area, also in an area that is closed since', async () => {
  const { store, settings } = program.runtime
  const observations = new StoredObservations({ store, keys: settings.encryptionKeys })
  // as an earlier start with other settings left it
  await store.asAdministrator(async (tx) => {
    await putArea(tx, { id: 'legal', name: 'Legal', timeZone: 'UTC', settings: { observationDays: 3 }, at: clock.now() })
    await closeArea(tx, 'legal', clock.now())
  })
  const kept: Array<() => Promise<boolean>> = []
  for (const areaId of ['finance', 'legal']) {
    const runId = await addTestRun(store, areaId, { releaseId: await addTestRelease(store, areaId) })
    const { caseId } = (await store.inArea(areaId, (tx) => getRun(tx, runId)))!
    const { observationId } = await observations.keep({ scope: { areaId, runId, caseId, releaseDigest: 'a' }, tool: { kind: 'read', id: 'get-invoice' }, input: {}, forPerson: null, at: clock.now().toISOString(), version: null, output: { open: true } })
    kept.push(async () => (await store.inArea(areaId, (tx) => getObservations(tx, runId, [observationId])))[0]!.deletedAt === null)
  }
  const [finance, legal] = kept as [() => Promise<boolean>, () => Promise<boolean>]
  await pass(2)
  expect([await finance(), await legal()]).toEqual([true, true])
  await pass(1)
  expect([await finance(), await legal()]).toEqual([true, false])
  expect(cleaned().at(-1)).toMatchObject({ observations: 1 })
  await pass(86)
  expect(await finance()).toBe(true)
  await pass(2)
  expect(await finance()).toBe(false)
}, 60_000)

test('a row for each call of a model goes when no page shows its day any more, also in an area that is closed, and also when years of them wait', async () => {
  const { store } = program.runtime
  const began = clock.now()
  const ids: string[] = []
  for (const areaId of ['finance', 'legal']) {
    const runId = await addTestRun(store, areaId, { releaseId: await addTestRelease(store, areaId) })
    await t.owner`
      insert into model_calls (area_id, run_id, number, at, role, connection, model, ms, words)
      select ${areaId}, ${runId}, 1000 + i, ${began}::timestamptz - i * interval '1 hour', 'main', 'house', 'big', 900, 40 from generate_series(0, 12000) i`
    ids.push(runId)
  }
  const oldest = async () => (await t.owner`select area_id as area, count(*)::int as calls, min(at) as first from model_calls group by 1 order by 1`) as Array<{ area: string; calls: number; first: Date }>
  await pass(1)
  // 35 days from the moment at which it cleaned, a day later: 34 of these, with one at each end
  expect(await oldest()).toEqual(['finance', 'legal'].map((area) => ({ area, calls: 34 * 24 + 1, first: new Date(began.getTime() - 34 * DAY) })))
  expect(cleaned().at(-1)).toMatchObject({ modelCalls: 2 * (12_001 - 34 * 24 - 1) })
  expect(await store.inArea('finance', (tx) => timesOfModels(tx, { days: 30, now: clock.now() }))).toMatchObject([{ model: 'big', day: null }, ...Array.from({ length: 29 }, () => ({ model: 'big' }))])
  // the runs themselves stay
  for (const [n, areaId] of ['finance', 'legal'].entries()) expect(await store.inArea(areaId, (tx) => getRun(tx, ids[n]!))).not.toBeNull()
}, 60_000)

test('what a workflow keeps goes a day after its time, so that a run which began before still has it', async () => {
  await keep(program, 'letters-of-customer', 3, { key: 'C-1' })
  await keep(program, 'seen', ['a1', 'a2'])
  const left = async () => (await t.owner`select (select count(*)::int from kept_values) as values, (select count(*)::int from kept_entries) as entries`)[0]
  await pass(1)
  expect(await left()).toEqual({ values: 2, entries: 2 })
  await pass(1)
  expect(await left()).toEqual({ values: 0, entries: 0 })
  expect(cleaned().at(-1)).toMatchObject({ kept: 4 })
}, 30_000)

test('which steps have heard an event goes after the 30 days for which its sender can send it again', async () => {
  const { store } = program.runtime
  const runId = await addTestRun(store, 'finance', { releaseId: await addTestRelease(store, 'finance') })
  await store.inArea('finance', (tx) => addHeardEvents(tx, 'e-1', [{ runId, step: 'parcel' }], clock.now()))
  const left = async () => (await t.owner`select id from heard_events`).length
  await pass(29)
  expect(await left()).toBe(1)
  await pass(2)
  expect(await left()).toBe(0)
}, 60_000)

test('a database that is away for a moment: it tries again after an hour', async () => {
  await t.owner`alter table troubles rename to troubles_away`
  await clock.jump(new Date(clock.now().getTime() + DAY))
  await until('it has failed', () => t.lines.some((line) => line.event === 'cleaning_failed'))
  await t.owner`alter table troubles_away rename to troubles`
  const before = cleaned().length
  await clock.jump(new Date(clock.now().getTime() + HOUR))
  await until('it has cleaned', () => cleaned().length > before)
})

test('the end of the program waits for the area that is being cleaned, and not for all of them', async () => {
  const { store, settings } = program.runtime
  await store.asAdministrator((tx) => putArea(tx, { id: 'one-more', name: 'One more', timeZone: 'UTC', settings: {}, at: clock.now() }))
  const [begun, mayEnd] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const areas: string[] = []
  const slow = async (area: string) => {
    areas.push(area)
    begun.resolve()
    await mayEnd.promise
  }
  const part = cleaning({ settings, store, workbenches: { cleanUp: async () => 0 }, cleans: { slow }, clock, log: { info() {}, warn() {}, error() {} } })
  await part.start()
  await begun.promise
  const end = part.stop(clock.now())
  mayEnd.resolve()
  await end
  expect(areas).toHaveLength(1)
  expect((await store.asAdministrator((tx) => listAreas(tx))).length).toBeGreaterThan(1)
})

test('the message of an event goes after 14 days or after those of its address, its line after 30, and a secret when it holds no longer', async () => {
  const { store } = program.runtime
  const at = clock.now()
  const plain = new Uint8Array(1)
  await store.inArea('finance', async (tx) => {
    for (const id of ['usual', 'short']) {
      await putTrigger(tx, { id, package: 'refunds', workflow: 'refund', kind: 'event', settings: {}, nextAt: null, at })
      await addEventMessage(tx, id, { id: `of-${id}`, at, size: 1, body: plain, ciphertext: plain, keyId: 'k' })
      await addEventArrival(tx, id, { id: `of-${id}`, at, messageId: `of-${id}`, part: 1, event: 'x', eventId: null, outcome: 'not_wanted', why: null, place: null, field: null, status: 202, times: 1, secret: null, runId: null, cameAs: null, againOf: null, by: null, isExample: false })
    }
    for (const number of [1, 2]) await putEventSecret(tx, 'usual', { number, madeHere: true, madeAt: at, madeBy: 'p', ciphertext: plain, keyId: 'k' }, { oldUntil: new Date(at.getTime() + 2 * DAY) })
  })
  await t.owner`update triggers set by_area = ${{ keepDays: 3 }}::jsonb where id = 'short'`
  const left = async () => {
    const all = await t.owner`select 'message ' || id as what from event_messages union all select 'line ' || id from event_arrivals union all select 'secret ' || number from event_secrets order by 1`
    return all.map(({ what }: { what: string }) => what)
  }
  await pass(1)
  expect(await left()).toEqual(['line of-short', 'line of-usual', 'message of-short', 'message of-usual', 'secret 1', 'secret 2'])
  await pass(3)
  expect(await left()).toEqual(['line of-short', 'line of-usual', 'message of-usual', 'secret 2'])
  await pass(11)
  expect(await left()).toEqual(['line of-short', 'line of-usual', 'secret 2'])
  await pass(16)
  expect(await left()).toEqual(['secret 2'])
}, 60_000)
