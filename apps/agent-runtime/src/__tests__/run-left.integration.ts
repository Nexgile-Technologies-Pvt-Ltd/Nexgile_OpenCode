/**
 * A run ends in the middle, and half of its work stands in other systems (#2215): what somebody reads before they end it, after it, and about many at once. Over HTTP,
 * with the real gateway and Ledgerly, which answers over HTTP. `every-route` asks who may.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { deletePersonalData } from '@nexgile/agent-runtime/record'
import { activateRelease, addStart, endStep, getRun, moveRun, putTrigger, startStep, type Kept } from '@nexgile/agent-runtime/store'
import { startFakeBusiness, type FakeBusiness } from '../../../../infra/dev/fake-business.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { openRun } from './inbox-things.ts'
import { recordedRun, scopeOf } from './recorded-run.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'
import { LEDGERLY_ENV, newInvoice, refundsIn, refundsOf, withLedgerly, type Refunds } from './undo-things.ts'

let business: FakeBusiness
let t: TestInstallation
let program: Program
let refunds: Refunds
let release: { id: string; package: string }
const who = {} as Record<'operator' | 'auditor' | 'approver' | 'employee', TestCaller>
let abroad: TestCaller
const at = new Date()

beforeAll(async () => {
  ;[business, t] = await Promise.all([startFakeBusiness({ port: 0 }), createInstallation(withFeatures('runs'))])
  program = await t.start({ env: LEDGERLY_ENV }, t.settings((text) => withLedgerly(text, business)))
  refunds = await refundsIn(program)
  for (const role of ['operator', 'auditor', 'approver', 'employee'] as const) who[role] = await addPerson(program, role, { finance: [role] })
  abroad = await addPerson(program, 'abroad', { sales: ['operator'] })
  release = { id: (await inStore((tx) => getRun(tx, refunds.scope.runId)))!.releaseId, package: 'refund' }
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await business?.stop()
})

const get = (path: string, caller = who.operator, area = 'finance') => call(program, caller, 'GET', `/api/v1/areas/${area}/${path}`)
const left = async (run: string, caller = who.operator) => (await get(`runs/${run}/left`, caller)).body
const inStore = <T>(work: Parameters<typeof program.runtime.store.inArea<T>>[1]) => program.runtime.store.inArea('finance', work)
const ends = (run: string, to: 'failed' | 'canceled' | 'overdue' = 'canceled') => inStore((tx) => moveRun(tx, run, { from: ['running'], to, at, error: { code: 'x', message: 'It did not go on.' } }))
const step = (run: string, key: string, kind: string, state: 'running' | 'done' | 'failed' | 'canceled', input?: Kept) =>
  inStore(async (tx) => {
    await startStep(tx, { runId: run, key, step: key.split('/')[0]!, kind, at, ...(input && { input }) })
    if (state !== 'running') await endStep(tx, { runId: run, key, state, at, ...(state === 'failed' && { error: { code: 'x', message: 'x' } }) })
  })
/** An open run of its own that has booked these refunds, each on an invoice of its own. */
async function booked(amounts: string[], more: { parentRunId?: string; id?: string } = {}): Promise<{ run: string; receipts: string[]; invoices: string[] }> {
  const run = await openRun(program, { release, ...more })
  const scope = await scopeOf(program, run)
  const [receipts, invoices]: string[][] = [[], []]
  for (const amount of amounts) {
    const invoiceId = await newInvoice(business)
    const result = await program.runtime.gateway.act({ scope, requestKey: `book/${invoices.length + 1}`, tool: { kind: 'action', id: 'book-refund' }, input: { invoiceId, amount, reason: 'late' }, agentId: null, forPerson: null, observationIds: [] })
    if (result.kind !== 'done') throw new Error(JSON.stringify(result))
    receipts.push(result.receipt)
    invoices.push(invoiceId)
  }
  return { run, receipts, invoices }
}
const ids = ({ actions }: { actions: Array<{ id: string }> }) => actions.map(({ id }) => id)
const notDone = (body: { notDone: Array<{ step: string; state: string }> }) => body.notDone.map((one) => `${one.step} ${one.state}`)

describe('what a run has left', () => {
  test('before somebody ends it: what it has done, the last first, and what takes each back. What it still does is not called missing', async () => {
    const { run, receipts, invoices } = await booked(['10.00', '20.00'])
    const body = await left(run)
    expect(body).toMatchObject({ numbers: { stand: 2, unknown: 0, atWork: 0, takenBack: 0 }, notDone: [] })
    const told = receipts.map((id, index) => ({ id, action: 'book-refund', title: 'Book a refund', state: 'done', contradiction: null, about: [invoices[index]!], at: expect.any(String), run: null, undo: { action: 'cancel-refund', title: 'Cancel a refund' }, takenBack: null })).toReversed()
    expect(body.actions).toEqual(told)
    // who cannot open the action does not read here either which invoice it was
    expect((await left(run, who.approver)).actions).toEqual(told.map(({ about: _, ...rest }) => rest))
  })

  test('afterwards: a person takes one back, and the run is found until nothing of it is left', async () => {
    const { run, receipts, invoices } = await booked(['10.00', '20.00'])
    await step(run, 'decide', 'rule', 'done')
    await step(run, 'allowed', 'choose', 'running', { inline: { branch: 'yes-book' } })
    await step(run, 'book', 'action', 'canceled')
    await ends(run)
    expect(notDone(await left(run))).toEqual(['book not_finished'])
    const found = async () => ((await get('runs?has=left&limit=100')).body.runs as Array<{ id: string }>).some(({ id }) => id === run)
    expect(await found()).toBe(true)
    for (const [index, receipt] of receipts.toReversed().entries()) {
      expect((await call(program, who.operator, 'POST', `/api/v1/areas/finance/actions/${receipt}/undo`)).body.outcome).toBe('done')
      expect(await found()).toBe(index === 0)
    }
    const body = await left(run, who.auditor)
    expect(body.numbers).toEqual({ stand: 0, unknown: 0, atWork: 0, takenBack: 2 })
    expect(body.actions).toMatchObject(receipts.toReversed().map((id) => ({ id, takenBack: { action: 'cancel-refund', title: 'Cancel a refund', state: 'done', by: 'person', person: { id: who.operator.id, name: 'operator' } } })))
    expect(invoices.map((id) => refundsOf(business, id))).toEqual([['cancelled'], ['cancelled']])
  })

  test('what inner runs and a repeated run have done is theirs too, with the run that did it', async () => {
    const outer = await booked(['5.00'])
    const inner = await booked(['6.00'], { parentRunId: outer.run })
    await ends(inner.run, 'failed')
    await ends(outer.run, 'failed')
    const body = await left(outer.run)
    expect([ids(body), body.actions.map(({ run }: { run: { id: string } | null }) => run?.id ?? null)]).toEqual([[inner.receipts[0], outer.receipts[0]], [inner.run, null]])
    expect(body.actions[0].run).toMatchObject({ id: inner.run, workflow: 'refund' })
    expect(ids(await left(inner.run))).toEqual(inner.receipts)
  })

  test('the steps that were never done, by the workflow of its release', async () => {
    const run = await openRun(program, { release })
    await step(run, 'decide', 'rule', 'failed')
    await ends(run, 'overdue')
    expect((await left(run)).notDone).toEqual([{ step: 'book', title: 'Book the refund', kind: 'action', uses: 'book-refund', state: 'not_begun', isPossible: true, items: null }])
    // somebody repeats it: then the other run does the rest
    const again = await openRun(program, { release })
    await t.owner`update runs set repeats_run_id = ${run}, origin_run_id = ${run}, origin_at = ${at} where id = ${again}`
    expect(await left(run)).toMatchObject({ goesOn: true, notDone: [] })
    // one that is done has nothing missing
    expect((await left(await recordedRun(program, { release }))).notDone).toEqual([])
  })

  test('a release that is not there any more: the actions are there without their names, and it says that nobody can tell what is missing', async () => {
    const run = await recordedRun(program, { end: 'failed' })
    expect(await left(run)).toEqual({ actions: [], numbers: { stand: 0, unknown: 0, atWork: 0, takenBack: 0 }, goesOn: false, notDone: null, settled: null })
  })

  test('the data of the case is deleted: the actions stand there, and nobody can tell any more how far the steps came', async () => {
    const { run, receipts } = await booked(['10.00', '20.00'])
    expect((await call(program, who.operator, 'POST', `/api/v1/areas/finance/actions/${receipts[1]}/undo`)).body.outcome).toBe('done')
    await step(run, 'allowed', 'choose', 'running', { inline: { branch: 'yes-book' } })
    await ends(run)
    const { store, clock, settings } = program.runtime
    await deletePersonalData({ store, clock, keys: settings.encryptionKeys }, 'finance', (await scopeOf(program, run)).caseId, { actor: { kind: 'person', id: who.operator.id }, reason: 'Asked for' })
    const body = await left(run)
    expect([body.numbers, body.notDone]).toEqual([{ stand: 1, unknown: 0, atWork: 0, takenBack: 1 }, null])
    expect(body.actions.map(({ takenBack }: { takenBack: object | null }) => takenBack)).toMatchObject([{ by: 'person', person: null, state: 'done' }, null])
  })

  test('whoever sees only their own runs sees what those have left, and nothing of others, of another area or of a run that is not there', async () => {
    const [own, other] = [await booked(['7.00']), await booked(['8.00'])]
    await inStore(async (tx) => {
      await activateRelease(tx, { releaseId: release.id, instead: null, by: 'test', reason: 'For a test', at })
      await putTrigger(tx, { id: 'form', package: 'refund', workflow: 'refund', kind: 'event', settings: {}, nextAt: null, at })
      await addStart(tx, { runId: own.run, triggerId: 'form', forPerson: who.employee.id, accessKey: null, content: null, at, waits: false })
    })
    expect(ids(await left(own.run, who.employee))).toEqual(own.receipts)
    expect((await get(`runs/${other.run}/left`, who.employee)).status).toBe(404)
    expect((await get(`runs/${other.run}/left`, abroad)).status).toBe(404)
    expect((await get(`runs/${other.run}/left`, abroad, 'sales')).status).toBe(404)
    expect((await get('runs/nobody/left')).status).toBe(404)
  })
})

describe('nothing is left to do here', () => {
  const settle = async (runs: string[], caller = who.operator, area = 'finance') => call(program, caller, 'POST', `/api/v1/areas/${area}/runs/settled`, { runs, reason: 'Mia has told the customer on the phone.' })
  const outcomes = async (runs: string[]) => (await settle(runs)).body.results.map(({ outcome }: { outcome: string }) => outcome)
  const isFound = async (run: string) => (await get(`runs?limit=200&has=left&search=${run}`)).body.runs.length === 1

  const toLookAt = async (run: string) => (await get('runs?state=failed,overdue&endedWithinHours=24&without=tried_again&limit=200')).body.runs.some(({ id }: { id: string }) => id === run)

  test('the run is found no more, its page says who has said so and why, and what it has done can still be taken back', async () => {
    const { run, receipts } = await booked(['12.00'])
    await ends(run)
    expect([await isFound(run), (await left(run)).settled]).toEqual([true, null])
    expect(await outcomes([run])).toEqual(['settled'])
    expect([await isFound(run), (await left(run, who.auditor)).settled]).toEqual([false, { at: expect.any(String), person: { id: who.operator.id, name: 'operator' }, reason: 'Mia has told the customer on the phone.' }])
    // a second press, also of somebody else, changes nothing
    expect(await outcomes([run])).toEqual(['settled'])
    const events = (await get(`runs/${run}/events`)).body.events.filter(({ event }: any) => event.type === 'run.settled')
    expect(events).toMatchObject([{ actor: { kind: 'person', id: who.operator.id }, event: { person: who.operator.id, reason: 'Mia has told the customer on the phone.' } }])
    expect((await call(program, who.operator, 'POST', `/api/v1/areas/finance/actions/${receipts[0]}/undo`)).body.outcome).toBe('done')
    expect((await left(run)).numbers).toMatchObject({ stand: 0, takenBack: 1 })
  })

  test('of several at once it says what became of each, and an inner run goes with the one around it', async () => {
    const [outer, done, repeated] = [await booked(['13.00']), await booked(['13.10']), await booked(['13.20'])]
    const inner = await booked(['13.30'], { parentRunId: outer.run })
    const open = await openRun(program, { release })
    for (const one of [inner, outer, repeated]) await ends(one.run, 'failed')
    expect([await toLookAt(outer.run), await toLookAt(inner.run)]).toEqual([true, true])
    await inStore((tx) => moveRun(tx, done.run, { from: ['running'], to: 'done', at }))
    await t.owner`update runs set repeats_run_id = ${repeated.run}, origin_run_id = ${repeated.run}, origin_at = ${at} where id = ${open}`
    expect(await outcomes([outer.run, done.run, repeated.run, open, 'nobody'])).toEqual(['settled', 'done', 'goes_on', 'open', 'no_such_run'])
    expect([await isFound(outer.run), await outcomes([inner.run])]).toEqual([false, ['settled']])
    // the page with the problems has neither of them any more
    expect([await toLookAt(outer.run), await toLookAt(inner.run)]).toEqual([false, false])
    // of another area nobody hears that it is there
    expect((await settle([outer.run], abroad, 'sales')).body.results).toEqual([{ id: outer.run, outcome: 'no_such_run' }])
  })

  test('a run whose data is deleted cannot be settled, and one that was settled before loses the words of the person', async () => {
    const [before, after] = [await booked(['14.00']), await booked(['14.10'])]
    for (const { run } of [before, after]) await ends(run)
    expect(await outcomes([before.run])).toEqual(['settled'])
    const { store, clock, settings } = program.runtime
    for (const { run } of [before, after]) await deletePersonalData({ store, clock, keys: settings.encryptionKeys }, 'finance', (await scopeOf(program, run)).caseId, { actor: { kind: 'person', id: who.operator.id }, reason: 'Asked for' })
    expect(await outcomes([after.run])).toEqual(['data_deleted'])
    expect((await left(before.run)).settled).toMatchObject({ person: { id: who.operator.id }, reason: null })
  })

  test('two people at the same moment write one line', async () => {
    const { run } = await booked(['15.00'])
    await ends(run)
    expect((await Promise.all(Array.from({ length: 6 }, () => outcomes([run])))).flat()).toEqual(Array(6).fill('settled'))
    expect((await get(`runs/${run}/events`)).body.events.filter(({ event }: any) => event.type === 'run.settled')).toHaveLength(1)
  })

  test.each([[{ runs: [] }, 'runs'], [{ runs: ['a', 'a'] }, 'runs'], [{ runs: Array.from({ length: 101 }, (_, n) => `r${n}`) }, 'runs'], [{ reason: ' ' }, 'reason']])('%j is refused', async (wrong, field) => {
    const answer = await call(program, who.operator, 'POST', '/api/v1/areas/finance/runs/settled', { runs: ['a'], reason: 'x', ...wrong })
    expect([answer.status, answer.body.error.fields[0].field]).toEqual([400, field])
  })
})

describe('runs that somebody ends', () => {
  const wouldEnd = (ask: string, caller = who.operator) => get(`stops/would-end?${ask}`, caller)
  const set = (body: object) => call(program, who.operator, 'POST', '/api/v1/areas/finance/stops', { form: 'end', reason: 'The prices are wrong.', ...body })

  test('how many there are, and how many of them have done something; then how many it has ended, and how many have left something', async () => {
    const before = (await wouldEnd('covers=area')).body
    const begun = await booked(['11.00'])
    const fresh = await openRun(program, { release })
    expect((await wouldEnd(`covers=run&id=${begun.run}`)).body).toEqual({ runs: 1, begun: 1 })
    expect((await wouldEnd(`covers=run&id=${fresh}`)).body).toEqual({ runs: 1, begun: 0 })
    for (const ask of ['covers=area', 'covers=workflow&id=refund']) expect((await wouldEnd(ask)).body).toEqual({ runs: before.runs + 2, begun: before.begun + 1 })
    expect((await wouldEnd(`covers=release&id=${release.id}`)).body.begun).toBe(before.begun + 1)
    expect((await wouldEnd('covers=workflow&id=nothing')).body).toEqual({ runs: 0, begun: 0 })

    const { stopId } = (await set({ covers: 'workflow', id: 'refund' })).body.stop
    await until('all of them are over', async () => (await get(`stops/${stopId}/ended`)).body.runs === before.runs + 2)
    expect((await get(`stops/${stopId}/ended`, who.auditor)).body).toEqual({ runs: before.runs + 2, left: before.begun + 1 })
    expect((await call(program, who.operator, 'DELETE', `/api/v1/areas/finance/stops/${stopId}`, { reason: 'Right again.' })).status).toBe(204)
    // the stop is over, and what it has ended can still be read
    expect((await call(program, who.operator, 'POST', `/api/v1/areas/finance/actions/${begun.receipts[0]}/undo`)).body.outcome).toBe('done')
    expect((await get(`stops/${stopId}/ended`)).body.left).toBe(before.begun)
    // the id of the stop finds them, with the rest of the filter and without it
    const found = async (ask: string) => ((await get(`runs?limit=200&search=${stopId}${ask}`)).body.runs as Array<{ id: string }>).map(({ id }) => id)
    const all = await found('')
    expect([all.length, all.includes(begun.run), all.includes(fresh)]).toEqual([before.runs + 2, true, true])
    expect([(await found('&has=left')).length, (await found('&state=failed')).length]).toEqual([before.begun, 0])
    expect((await get(`runs?search=${stopId}`, abroad, 'sales')).body.runs).toEqual([])
    expect((await get(`stops/${stopId}/ended`, abroad, 'sales')).status).toBe(404)
  }, 60_000)

  test('a pause has ended none', async () => {
    const { stopId } = (await set({ covers: 'workflow', id: 'refund', form: 'pause' })).body.stop
    expect((await get(`stops/${stopId}/ended`)).body).toEqual({ runs: 0, left: 0 })
    await call(program, who.operator, 'DELETE', `/api/v1/areas/finance/stops/${stopId}`, { reason: 'x' })
  })

  test.each([['covers=run', 'id'], ['covers=area&id=finance', 'id'], ['covers=agent&id=clerk', 'covers'], ['', 'covers'], ['covers=workflow&id=', 'id']])('"%s" is refused', async (ask, field) => {
    const answer = await wouldEnd(ask)
    expect([answer.status, answer.body.error.fields[0].field]).toEqual([400, field])
  })
})
