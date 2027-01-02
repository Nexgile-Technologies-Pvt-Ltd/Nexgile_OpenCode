/** The switches against the database, without a run that works. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { RunEvent } from '../../contracts/index.ts'
import { StoredRunRecord } from '../../record/index.ts'
import { addRun, closeArea, getRun, holdRun, listAreaEvents, listRunsAround, moveRun, putArea, takeCase } from '../../store/index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { known, ManualClock } from '../../testing/index.ts'
import { nameOf, readName, type StoppedBy, StopSwitches, StoredStops } from '../index.ts'

let t: TestStore
const clock = new ManualClock(new Date('2026-12-05T09:00:00.000Z'))
let record: StoredRunRecord
let stops: StoredStops
let switches: StopSwitches
beforeAll(async () => {
  t = await createTestStore({ connections: 6 })
  record = new StoredRunRecord({ store: t.store, clock, keys: { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) } })
  stops = new StoredStops({ store: t.store, record, clock })
  switches = new StopSwitches({ store: t.store, clock })
})
afterAll(() => t?.drop())

const otto: StoppedBy = { kind: 'person', id: 'otto' }
const set = async (stop: Partial<Parameters<StopSwitches['set']>[1]>, { area = 'finance', who = otto }: { area?: string; who?: StoppedBy } = {}) => {
  const result = await switches.set(area, { covers: 'tool', id: 'book-refund', form: 'pause', reason: 'Odd amounts.', ...stop }, who)
  if (result.kind === 'refused') throw new Error(result.message)
  return result
}
const lift = async (...ids: string[]) => {
  for (const id of ids) expect(await switches.lift('finance', id, 'Repaired.', otto)).toBe('lifted')
}
const events = (area = 'finance') => t.store.inArea(area, async tx => (await listAreaEvents(tx, { types: ['stop.set', 'stop.lifted'], limit: 200 })).reverse())

describe('a stop', () => {
  test('holds from the moment it is there until it is taken away, in its own area; one of the whole Runtime holds everywhere', async () => {
    const question = { areaId: 'finance', toolId: 'book-refund' }
    expect(await stops.covering(question)).toBeNull()
    const { stop } = await set({})
    expect(await stops.covering(question)).toEqual(stop)
    expect(stop).toEqual({ stopId: stop.stopId, covers: 'tool', id: 'book-refund', form: 'pause', allowsReserve: false, reason: 'Odd amounts.', by: 'otto', at: clock.now().toISOString(), until: null, plan: null })
    expect(await stops.covering({ ...question, areaId: 'sales' })).toBeNull()
    const all = await switches.setForAll({ form: 'end', reason: 'An attack.' }, 'root')
    expect(await stops.covering(question)).toMatchObject({ stopId: all.stopId, covers: 'runtime', id: null, by: 'server:root' })
    expect(await stops.covering({ areaId: 'sales' })).toMatchObject({ stopId: all.stopId })
    expect(await stops.open('finance')).toHaveLength(2)
    expect(await switches.lift('finance', all.stopId, 'No.', otto)).toBe('of_the_runtime')
    expect(await switches.liftForAll(all.stopId, 'Over.', 'root')).toBe(true)
    expect(await switches.liftForAll(all.stopId, 'Over.', 'root')).toBe(false)
    expect(await switches.lift('finance', all.stopId, 'No.', otto)).toBe('over')
    expect((await stops.open('finance')).map(({ stopId }) => stopId)).toEqual([stop.stopId])
    await lift(stop.stopId)
    expect(await stops.covering(question)).toBeNull()
    expect(await switches.lift('finance', stop.stopId, 'Again.', otto)).toBe('over')
    // the same request once more, because its answer got lost, is done already, and stands in the record once
    const written = (await events()).length
    expect(await switches.lift('finance', stop.stopId, 'Repaired.', otto)).toBe('lifted')
    expect(await switches.lift('finance', stop.stopId, 'Repaired.', { kind: 'person', id: 'ada' })).toBe('over')
    expect(await switches.lift('finance', stop.stopId, 'Repaired.', { kind: 'access_key', id: 'otto' })).toBe('over')
    expect(await events()).toHaveLength(written)
    expect(await switches.lift('finance', 'no-such-stop', 'Again.', otto)).toBe('not_found')
    expect(await switches.lift('sales', stop.stopId, 'Of another area.', otto)).toBe('not_found')
  })

  test('stands in the record of its area with who and why, and so does its end; one of the Runtime in every open area', async () => {
    await t.store.asAdministrator(async tx => {
      await putArea(tx, { id: 'legal', name: 'Legal', timeZone: 'Europe/Berlin', at: clock.now() })
      await closeArea(tx, 'legal', clock.now())
    })
    const before = (await events()).length
    const { stop } = await set({ covers: 'model', id: 'glm-4', allowsReserve: true, reason: 'Slow.' })
    await switches.lift('finance', stop.stopId, 'Quick again.', { kind: 'access_key', id: 'key-1' })
    const all = await switches.setForAll({ form: 'pause', reason: 'Move.' }, 'root')
    await switches.liftForAll(all.stopId, 'Moved.', 'root')
    expect((await events()).slice(before).map(({ type, actor, details }) => ({ type, actor, details }))).toEqual([
      { type: 'stop.set', actor: otto, details: { stopId: stop.stopId, covers: 'model', id: 'glm-4', form: 'pause', reason: 'Slow.', allowsReserve: true } },
      { type: 'stop.lifted', actor: { kind: 'access_key', id: 'key-1' }, details: { stopId: stop.stopId, covers: 'model', id: 'glm-4', form: 'pause', reason: 'Slow.', allowsReserve: true, why: 'Quick again.' } },
      { type: 'stop.set', actor: { kind: 'system' }, details: { stopId: all.stopId, covers: 'runtime', id: null, form: 'pause', reason: 'Move.', by: 'root' } },
      { type: 'stop.lifted', actor: { kind: 'system' }, details: { stopId: all.stopId, covers: 'runtime', id: null, why: 'Moved.', by: 'root' } },
    ])
    expect((await events('sales')).slice(-2).map(({ type }) => type)).toEqual(['stop.set', 'stop.lifted'])
    expect(await events('legal')).toEqual([])
  })

  test('pressed twice by one person is one stop; another person, or another form, is a second one', async () => {
    const first = await set({})
    expect(await set({ reason: 'Pressed again.' })).toEqual({ kind: 'set', stop: first.stop, isNew: false })
    // Also when the presses arrive together
    const presses = await Promise.all(Array.from({ length: 5 }, () => set({ covers: 'connection', id: 'ledgerly' })))
    expect([new Set(presses.map(({ stop }) => stop.stopId)).size, presses.filter(({ isNew }) => isNew).length]).toEqual([1, 1])
    await lift(presses[0]!.stop.stopId)
    const both = await Promise.all([set({}, { who: { kind: 'person', id: 'mia' } }), set({ covers: 'area', id: null }), set({ covers: 'area', id: null, form: 'end' })])
    expect(both.every(({ isNew }) => isNew)).toBe(true)
    // The hardest counts, and each has to be taken away
    expect(await stops.covering({ areaId: 'finance', toolId: 'book-refund' })).toMatchObject({ stopId: both[2]!.stop.stopId, form: 'end' })
    await lift(both[2]!.stop.stopId, both[1]!.stop.stopId, first.stop.stopId)
    expect(await stops.covering({ areaId: 'finance', toolId: 'book-refund' })).toMatchObject({ stopId: both[0]!.stop.stopId, by: 'mia' })
    await lift(both[0]!.stop.stopId)
  })

  test('of what cannot be ended, or of a run that is not there or over, is refused with words that say what to do', async () => {
    for (const covers of ['tool', 'connection', 'model'] as const) {
      expect(await switches.set('finance', { covers, id: 'x', form: 'end', reason: 'R' }, otto)).toMatchObject({ code: 'only_runs_end', message: `A ${covers} cannot be ended, only paused. To end runs, name the run, the workflow, the agent, the release or the whole area.` })
    }
    expect(await switches.set('finance', { covers: 'agent', id: 'x', form: 'pause', allowsReserve: true, reason: 'R' }, otto)).toMatchObject({ code: 'no_reserve' })
    expect(await switches.set('finance', { covers: 'run', id: 'none', form: 'pause', reason: 'R' }, otto)).toMatchObject({ code: 'no_such_run' })
    const ofSales = await addTestRelease(t.store, 'sales', '9.0.0')
    for (const id of ['none', ofSales]) expect(await switches.set('finance', { covers: 'release', id, form: 'end', reason: 'R' }, otto)).toEqual({ kind: 'refused', code: 'no_such_release', message: 'There is no such release in this area.' })
    const run = await addTestRun(t.store, 'sales')
    expect(await switches.set('finance', { covers: 'run', id: run, form: 'pause', reason: 'R' }, otto)).toMatchObject({ code: 'no_such_run' })
    expect(await switches.set('sales', { covers: 'run', id: run, form: 'end', reason: 'R' }, otto)).toMatchObject({ kind: 'set' })
    await t.store.inArea('sales', tx => moveRun(tx, run, { from: ['running'], to: 'done', at: clock.now() }))
    expect(await switches.set('sales', { covers: 'run', id: run, form: 'pause', reason: 'R' }, otto)).toMatchObject({ code: 'run_is_over' })
    await expect(switches.set('finance', { covers: 'area', id: 'finance', form: 'pause', reason: 'R' }, otto)).rejects.toThrow(TypeError)
    await expect(switches.set('finance', { covers: 'tool', id: null, form: 'pause', reason: 'R' }, otto)).rejects.toThrow(TypeError)
  })

  test('names its author in a form that can be read back', () => {
    for (const who of [otto, { kind: 'access_key', id: 'k:1' }, { kind: 'server', name: 'root' }] as const) expect(readName(nameOf(who))).toEqual(who)
  })
})

describe('the question whether something is stopped', () => {
  const chain = async (...workflows: string[]): Promise<string[]> => {
    const releaseId = await addTestRelease(t.store, 'finance', `2.${Math.floor(Math.random() * 1e9)}.0`)
    const ids: string[] = []
    for (const workflow of workflows) {
      const id = Bun.randomUUIDv7()
      const parentRunId = ids.at(-1)
      await t.store.inArea('finance', async tx => {
        const { caseId } = await takeCase(tx, { package: 'refunds', workflow, key: id, caseId: Bun.randomUUIDv7(), runId: id, until: new Date(clock.now().getTime() + 1_000), at: clock.now() })
        await addRun(tx, { id, caseId, releaseId, package: 'refunds', workflow, state: 'running', startedBy: { kind: 'person', id: 'mia' }, input: { inline: {} }, at: clock.now(), ...(parentRunId && { parentRunId }) })
      })
      ids.push(id)
    }
    return ids
  }

  test('a stop of a run or of its workflow covers the runs that its steps have started, and never the other way round', async () => {
    const [outer, middle, inner] = (await chain('month-end', 'collect', 'one-invoice')) as [string, string, string]
    expect(await t.store.inArea('finance', tx => listRunsAround(tx, inner))).toMatchObject([{ runId: inner, workflow: 'one-invoice' }, { runId: middle, workflow: 'collect' }, { runId: outer, workflow: 'month-end' }])
    const holds = async (runId: string, workflowId: string) => (await stops.covering({ areaId: 'finance', runId, workflowId })) !== null
    const all = () => Promise.all([holds(outer, 'month-end'), holds(middle, 'collect'), holds(inner, 'one-invoice')])
    expect(await all()).toEqual([false, false, false])
    const ofRun = await set({ covers: 'run', id: middle })
    expect(await all()).toEqual([false, true, true])
    await lift(ofRun.stop.stopId)
    const ofWorkflow = await set({ covers: 'workflow', id: 'month-end' })
    expect(await all()).toEqual([true, true, true])
    // Who only knows the run gets the same answer
    expect(await stops.covering({ areaId: 'finance', runId: inner })).toMatchObject({ covers: 'workflow' })
    await lift(ofWorkflow.stop.stopId)
  })

  test('a stop of a release covers its runs and those inside them, and no run of another release', async () => {
    const [mine, other] = [await chain('month-end', 'collect'), await chain('month-end')]
    const { releaseId } = (await t.store.inArea('finance', tx => getRun(tx, mine[0]!)))!
    const { stop } = await set({ covers: 'release', id: releaseId })
    expect(stop).toMatchObject({ covers: 'release', id: releaseId })
    const holds = async (runId: string) => (await stops.covering({ areaId: 'finance', runId, workflowId: 'month-end' }))?.stopId === stop.stopId
    expect(await Promise.all([...mine, ...other].map(holds))).toEqual([true, true, false])
    expect((await switches.list('finance')).find(({ stopId }) => stopId === stop.stopId)).toMatchObject({ openRuns: 2, waitingRuns: 0 })
    // What takes an action back does not name a run, and is not held
    expect(await stops.covering({ areaId: 'finance', toolId: 'book-refund', connection: 'ledgerly' })).toBeNull()
    await lift(stop.stopId)
    expect(await holds(mine[0]!)).toBe(false)
  })

  const placeOf = async (runId: string, area = 'finance') => {
    const { caseId, releaseDigest } = (await t.store.inArea(area, tx => holdRun(tx, runId)))!
    return { areaId: area, runId, caseId, releaseDigest }
  }
  const told = async (runId: string): Promise<RunEvent[]> => (await record.read({ areaId: 'finance', runId, after: 0, limit: 100 })).map(({ event }) => known(event)).filter(({ type }) => type === 'run.stopped' || type === 'run.continued')
  const state = async (runId: string) => (await t.store.inArea('finance', tx => getRun(tx, runId)))!.state

  test('with a place, the run is paused until the last of its places goes on, and the record holds each stop once', async () => {
    const [runId] = (await chain('collect')) as [string]
    const scope = await placeOf(runId)
    const ask = (step: string, again = false) => stops.covering({ areaId: 'finance', runId, workflowId: 'collect' }, { scope, step, again })
    expect(await ask('a')).toBeNull()
    expect(await told(runId)).toEqual([])
    const { stop } = await set({ covers: 'run', id: runId, reason: 'Wait.' })
    await Promise.all([ask('a'), ask('b'), ask('a')])
    expect(await state(runId)).toBe('paused')
    expect(await told(runId)).toEqual([{ type: 'run.stopped', v: 1, stopId: stop.stopId, form: 'pause', person: 'otto', reason: 'Wait.' }])
    await lift(stop.stopId)
    expect(await ask('a', true)).toBeNull()
    expect(await state(runId)).toBe('paused')
    expect(await ask('b', true)).toBeNull()
    expect(await state(runId)).not.toBe('paused')
    expect(await told(runId)).toEqual([expect.objectContaining({ type: 'run.stopped' }), { type: 'run.continued', v: 1, stopId: stop.stopId, person: 'otto', reason: 'Repaired.' }])
  })

  test('two stops on one run: it goes on when both are gone, and hears of the second one too', async () => {
    const [runId] = (await chain('collect')) as [string]
    const scope = await placeOf(runId)
    const ask = (again: boolean) => stops.covering({ areaId: 'finance', runId, workflowId: 'collect' }, { scope, step: 'a', again })
    const one = await set({ covers: 'run', id: runId })
    await clock.advance(1_000)
    const two = await set({ covers: 'area', id: null, reason: 'Audit.' })
    expect(await ask(false)).toMatchObject({ stopId: one.stop.stopId })
    await lift(one.stop.stopId)
    expect(await ask(true)).toMatchObject({ stopId: two.stop.stopId })
    expect(await state(runId)).toBe('paused')
    await lift(two.stop.stopId)
    expect(await ask(true)).toBeNull()
    expect((await told(runId)).map(event => `${event.type} ${'stopId' in event && event.stopId === one.stop.stopId ? 1 : 2}`)).toEqual(['run.stopped 1', 'run.continued 1', 'run.stopped 2', 'run.continued 2'])
  })

  test('when the database is away, it is refused, so that nobody takes silence for a yes', async () => {
    const other = await createTestStore({ connections: 2 })
    await other.store.close()
    await expect(new StoredStops({ store: other.store, record, clock }).covering({ areaId: 'finance' })).rejects.toThrow()
    await other.drop()
  })

  test('the list says how many open runs a stop covers and how many wait; for a tool nobody can say the first', async () => {
    const area = 'sales'
    const runId = await addTestRun(t.store, area, { releaseId: await addTestRelease(t.store, area, '3.0.0') })
    const tool = await set({}, { area })
    await clock.advance(1_000)
    const whole = await set({ covers: 'area', id: null }, { area })
    await stops.covering({ areaId: area, runId }, { scope: await placeOf(runId, area), step: 'a', again: false })
    expect((await switches.list(area)).filter(({ covers }) => covers !== 'run')).toEqual([
      { ...tool.stop, byName: null, openRuns: null, waitingRuns: 0, actions: { running: 0, done: 0, failed: 0, unknown: 0 }, remindedAt: null },
      { ...whole.stop, byName: null, openRuns: 1, waitingRuns: 1, actions: { running: 0, done: 0, failed: 0, unknown: 0 }, remindedAt: null },
    ])
  })
})
