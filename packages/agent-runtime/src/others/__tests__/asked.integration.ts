/** Agents that ask agents of other packages, with the real store, record and engine: the run of the other one, what holds it, and what a second attempt does. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ask, asksExpert, asksThroughClerk, experts, note, saying } from '../../interpreter/__tests__/two-packages.ts'
import { innerRunId } from '../../runs/index.ts'
import { RunsWorld } from '../../runs/__tests__/world.ts'
import { listAskedRuns, listRunsAround } from '../../store/index.ts'
import { MemoryGateway } from '../../testing/index.ts'

const INPUT = { invoiceId: 'C-1' }
const CALL = 'assess/credit-check.expert/1'
const otto = { kind: 'person', id: 'otto' } as const

let world: RunsWorld
let release: string
/** The notes that were written, by the run that wrote them. */
let notes: string[]
beforeAll(async () => {
  world = await RunsWorld.open()
  release = await world.install(experts())
})
afterAll(() => world?.drop())

function play(scripts: Partial<Record<'lead' | 'expert' | 'clerk', unknown[]>> = {}): void {
  notes = []
  world.outside.gateway = new MemoryGateway({ stops: world.stops, reads: { 'get-customer': { run: ({ customerId }) => ({ customerId: customerId!, name: 'Ada', note: 'pays late' }) } }, actions: { 'write-note': { key: ['customerId'], run: ({ customerId }) => (notes.push(String(customerId)), {}) } } })
  world.outside.models = saying({ lead: [ask, { text: 'Fine.' }], expert: [note, { why: 'Pays in time.' }], ...scripts })
}
const inArea = <T>(work: Parameters<typeof world.t.store.inArea<T>>[1]): Promise<T> => world.t.store.inArea('finance', work)

describe('an agent of another package', () => {
  test('has a run of its own, which says who asked and from where', async () => {
    play()
    const run = await world.start(asksExpert(), INPUT)
    expect(await world.over(run)).toMatchObject({ result: 'done', output: { got: { text: 'Fine.' } } })
    const inner = innerRunId(run, CALL)
    expect(await world.row(inner)).toMatchObject({ package: 'credit-check', releaseId: release, workflow: 'ask:expert', parentRunId: run, state: 'done' })
    expect(await inArea((tx) => listRunsAround(tx, inner))).toEqual([{ runId: inner, workflow: 'ask:expert', releaseId: release, askedBy: ['lead'], createdAt: expect.any(Date) as never }, { runId: run, workflow: 'flow', releaseId: expect.any(String) as never, askedBy: [], createdAt: expect.any(Date) as never }])
    expect(await inArea((tx) => listAskedRuns(tx, run, CALL))).toEqual([{ runId: inner, key: CALL }])
    expect((await world.events(inner, 'run.started'))[0]).toMatchObject({ startedBy: { kind: 'workflow', id: 'flow', package: 'refund', agent: 'lead' } })
    expect(notes).toEqual(['C-1'])
  })

  test('is held by a stop of the agent that asks it, and goes on when that is over', async () => {
    play()
    const reached = Promise.withResolvers<void>()
    const { gateway } = world.outside
    let isFirst = true
    let stopId = ''
    // the stop comes while the agent of the other package reads
    world.outside.gateway = { act: async (request, signal) => {
      if (request.tool.id === 'get-customer' && isFirst) {
        isFirst = false
        const set = await world.switches.set('finance', { covers: 'agent', id: 'lead', form: 'pause', reason: 'Look first.' }, otto)
        if (set.kind === 'set') stopId = set.stop.stopId
        reached.resolve()
      }
      return gateway.act(request, signal)
    } }
    const run = await world.start(asksExpert(), INPUT)
    await reached.promise
    const inner = innerRunId(run, CALL)
    await world.until(async () => (await world.row(inner)).state === 'paused', 'the stop')
    expect(notes).toEqual([])
    expect(await world.switches.lift('finance', stopId, 'All is well.', otto)).toBe('lifted')
    await world.until(async () => (await world.keeper.round(), (await world.engine.result(run)) !== null), 'the end')
    expect((await world.over(run)).result).toBe('done')
    expect(notes).toEqual(['C-1'])
  })

  test('knows everybody above it: a stop of the agent that asked the one that asks it holds it too', async () => {
    play({ lead: [{ calls: [{ name: 'clerk', input: { customerId: 'C-1' } }] }, { text: 'Fine.' }], clerk: [ask, { text: 'Credit is good.' }] })
    const { gateway } = world.outside
    let stopId = ''
    world.outside.gateway = { act: async (request, signal) => {
      if (request.tool.id === 'get-customer' && stopId === '') {
        const set = await world.switches.set('finance', { covers: 'agent', id: 'lead', form: 'pause', reason: 'Look first.' }, otto)
        if (set.kind === 'set') stopId = set.stop.stopId
      }
      return gateway.act(request, signal)
    } }
    const run = await world.start(asksThroughClerk(), INPUT)
    const inner = innerRunId(run, 'assess/clerk/1/credit-check.expert/1')
    await world.until(async () => ((await inArea((tx) => listRunsAround(tx, inner))).length > 1), 'the run of the other agent')
    expect((await inArea((tx) => listRunsAround(tx, inner)))[0]).toMatchObject({ runId: inner, askedBy: ['clerk', 'lead'] })
    await world.until(async () => (await world.row(inner)).state === 'paused', 'the stop')
    expect(notes).toEqual([])
    expect(await world.switches.lift('finance', stopId, 'All is well.', otto)).toBe('lifted')
    await world.until(async () => (await world.keeper.round(), (await world.engine.result(run)) !== null), 'the end')
    expect((await world.over(run)).result).toBe('done')
    expect(notes).toEqual(['C-1'])
  })

  test('is asked anew by a second attempt of the step, as the same work', async () => {
    play({ lead: [ask, { fails: 'bad_request' }, ask, { text: 'Fine.' }], expert: [note, { why: 'One.' }, note, { why: 'Two.' }] })
    const run = await world.start(asksExpert('', ', retry: { attempts: 2, wait: 1s, errors: any_error }'), INPUT)
    expect((await world.over(run)).result).toBe('done')
    const [first, second] = [innerRunId(run, CALL), innerRunId(run, `assess/attempt-2/${CALL.slice('assess/'.length)}`)]
    const { createdAt } = await world.row(first)
    expect((await world.row(second)).repeats).toEqual({ runId: first, from: null, origin: { runId: first, at: createdAt } })
    expect(await inArea((tx) => listAskedRuns(tx, run, CALL))).toMatchObject([{ runId: second }, { runId: first }])
  })

  test('is done anew as a whole by a repeat, whichever of its steps somebody has chosen', async () => {
    play()
    const run = await world.start(asksExpert(), INPUT, { isStart: true })
    expect((await world.over(run)).result).toBe('done')
    const inner = innerRunId(run, CALL)
    // the gateway of this test keeps no ledger
    const { caseId } = await world.row(inner)
    await world.sql`insert into action_attempts (area_id, id, run_id, case_id, release_digest, request_key, action, key, key_fields, input, input_canonical, input_digest, state, claimed_at) values ('finance', 'note-1', ${inner}, ${caseId}, 'x', 'answer/call-1', 'write-note', 'k', '[]', '{}', '{}', 'x', 'claimed', now())`
    const [step] = await world.steps(inner)
    const look = await world.repeats.look({ areaId: 'finance', runId: inner, step: step!.key })
    if (look.kind === 'refused') throw new Error(look.message)
    expect(look).toMatchObject({ run: { id: run }, from: ['assess'], begins: { step: 'assess', kind: 'agent' }, isEarlier: true, whyNot: null })
    // a person sees what the other one has done, before anybody says that it is done again
    expect(look.again).toMatchObject([{ step: 'assess', actions: [{ action: 'write-note', title: 'credit-check/write-note', state: 'claimed' }] }])
    play()
    const again = await world.repeats.start({ areaId: 'finance', runId: run, step: 'assess', by: 'otto', reason: 'Once more.' })
    if (again.kind !== 'started') throw new Error(JSON.stringify(again))
    expect((await world.over(again.runId)).result).toBe('done')
    expect((await world.row(innerRunId(again.runId, CALL))).repeats).toMatchObject({ runId: inner, origin: { runId: inner } })
  })

  test('is canceled with the run that asks', async () => {
    play()
    const { gateway } = world.outside
    const begun = Promise.withResolvers<void>()
    const end = Promise.withResolvers<void>()
    world.outside.gateway = { act: async (request, signal) => { begun.resolve(); await end.promise; return gateway.act(request, signal) } }
    const run = await world.start(asksExpert(), INPUT)
    await begun.promise
    await world.cancel(run)
    end.resolve()
    await world.until(async () => (await world.row(innerRunId(run, CALL))).state === 'canceled', 'the cancel')
    expect((await world.row(run)).state).toBe('canceled')
  })
})
