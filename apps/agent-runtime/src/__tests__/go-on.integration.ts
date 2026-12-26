/** From where a run that failed can go on, and that it does: through HTTP, with real workflows that reach a model and a finance system. */
import { deletePersonalData } from '@nexgile/agent-runtime/record'
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { activeBookings, forBookings, type OutsideOfBookings, startOutsideOfBookings } from './agent-things.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(30_000)

let t: TestInstallation
let outside: OutsideOfBookings
let program: Program
let otto: TestCaller
beforeAll(async () => {
  outside = startOutsideOfBookings()
  t = await createInstallation(forBookings(outside.origin))
  program = await t.start({ env: t.env, fetch: (url, init) => fetch(url, init) })
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  await activeBookings(program, { looksOnce: true })
  const lastDay = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  const working = [['agent', 'refund-booker'], ['workflow', 'peek'], ['workflow', 'pair']] as const
  for (const [kind, id] of working) await program.runtime.identities.put('finance', { kind, package: 'bookings', id, sponsor: otto.id, until: lastDay, connections: { ledgerly: 'ledgerly' } }, { kind: 'person', id: 'mia' })
})
afterAll(async () => {
  await t?.drop()
  await outside?.stop()
})

const at = (path: string) => `/api/v1/areas/finance/${path}`
const get = async (runId: string) => (await call(program, otto, 'GET', at(`runs/${runId}`))).body
const again = (runId: string, step: string) => call(program, otto, 'POST', at(`runs/${runId}/retry-step`), { step, reason: 'It answers again' })
const ends = async (runId: string) => {
  await until(`${runId} is over`, async () => {
    const { endedAt, isSettled } = await get(runId)
    return endedAt !== null && isSettled
  })
  return get(runId)
}
async function begin(workflow: string, input: object): Promise<string> {
  const { status, body } = await call(program, otto, 'POST', at(`workflows/${workflow}/runs`), { input })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}

test('an agent whose model was gone begins once more, and what it had booked before is not booked a second time', async () => {
  let letAnswer = () => {}
  outside.holdAnswer = new Promise<void>((resolve) => (letAnswer = resolve))
  const { arrived } = outside
  const runId = await begin('mail', { invoiceId: 'INV-1', amount: '10.00' })
  await until('the refund is at the finance system', () => outside.arrived > arrived)
  expect((await get(runId)).goesOnFrom).toBeNull()
  outside.modelRefuses.set('INV-1', 404)
  letAnswer()
  outside.holdAnswer = null
  expect(await ends(runId)).toMatchObject({ state: 'failed', error: { step: 'book' }, goesOnFrom: { step: 'book', after: null } })

  // the vendor still does not have it: it fails once more, and can be tried once more. An agent that begins anew has another name
  expect((await again(runId, 'book')).status).toBe(204)
  await until('it has failed twice', async () => (await call(program, otto, 'GET', at(`runs/${runId}/events`))).body.events.filter(({ event }: { event: { type: string } }) => event.type === 'run.finished').length === 2)
  expect(await ends(runId)).toMatchObject({ state: 'failed', goesOnFrom: { step: 'book/attempt-2', after: null } })
  outside.modelRefuses.clear()
  expect((await again(runId, 'book/attempt-2')).status).toBe(204)
  await until('it is done', async () => (await get(runId)).state === 'done')
  expect((await get(runId)).goesOnFrom).toBeNull()
  expect((await get(runId)).isSettled).toBe(true)
  expect(outside.arrived).toBe(arrived + 1)
})

test('a step that has started a run of its own waits for that one: first the run inside, then the run around it', async () => {
  outside.refuses.set('INV-2', 404)
  const runId = await begin('pair', { invoiceId: 'INV-2', others: ['INV-3'] })
  const { goesOnFrom, children } = await ends(runId)
  const [{ id: inside }] = children
  expect(goesOnFrom).toEqual({ step: 'inside', after: { id: inside, workflow: 'peek', state: 'failed' } })
  outside.refuses.clear()
  expect(await again(runId, 'inside')).toMatchObject({ status: 409, body: { error: { code: 'conflict', reason: 'run_inside' } } })
  expect((await get(runId)).state).toBe('failed')

  expect((await get(inside)).goesOnFrom).toEqual({ step: 'read', after: null })
  expect((await again(inside, 'read')).status).toBe(204)
  await until('the run inside is done', async () => (await get(inside)).state === 'done')
  expect((await get(runId)).goesOnFrom).toEqual({ step: 'inside', after: null })
  expect((await again(runId, 'inside')).status).toBe(204)
  await until('the run is done', async () => (await get(runId)).state === 'done')
})

test('a step in a loop has its place in its name, and those before it are not done again', async () => {
  outside.refuses.set('INV-6', 404)
  const runId = await begin('pair', { invoiceId: 'INV-4', others: ['INV-5', 'INV-6'] })
  const { goesOnFrom, events } = await ends(runId)
  expect(goesOnFrom).toEqual({ step: 'other/2', after: null })
  outside.refuses.clear()
  // the loop is no step that can go again, and nor is the one before
  for (const step of ['every', 'other', 'other/1', '']) expect((await again(runId, step)).status).toBe(step === '' ? 400 : 409)
  expect((await again(runId, 'other/2')).status).toBe(204)
  await until('the run is done', async () => (await get(runId)).state === 'done')
  const { body } = await call(program, otto, 'GET', at(`runs/${runId}/events?after=${events}`))
  expect(body.events.map(({ event }: any) => (event.type === 'step.started' ? event.step : event.type)).filter((what: string) => what.includes('other') || what === 'step.retried')).toEqual(['step.retried', 'other/2'])
})

test('while the area is stopped the step waits, and goes on after the stop', async () => {
  outside.refuses.set('INV-7', 404)
  const runId = await begin('peek', { invoiceId: 'INV-7' })
  await ends(runId)
  outside.refuses.clear()
  const by = { kind: 'server', name: 'test' } as const
  const set = await program.runtime.switches.set('finance', { covers: 'area', id: null, form: 'pause', reason: 'For a test' }, by)
  if (set.kind === 'refused') throw new Error(set.message)
  expect((await again(runId, 'read')).status).toBe(204)
  await until('it waits', async () => (await get(runId)).state === 'paused')
  await program.runtime.switches.lift('finance', set.stop.stopId, 'It is over', by)
  await until('the run is done', async () => (await get(runId)).state === 'done')
})

test('a run whose time is over, that said no, or that was stopped does not go on', async () => {
  outside.refuses.set('INV-8', 404)
  const late = await begin('peek', { invoiceId: 'INV-8' })
  expect((await ends(late)).goesOnFrom).not.toBeNull()
  await t.owner`update runs set deadline_at = now() - interval '1 second' where id = ${late}`
  expect((await get(late)).goesOnFrom).toBeNull()
  expect(await again(late, 'read')).toMatchObject({ status: 409, body: { error: { reason: 'overdue' } } })

  const refused = await begin('refuse', { invoiceId: 'INV-9' })
  expect(await ends(refused)).toMatchObject({ state: 'failed', error: { code: 'refused', step: 'refused' }, goesOnFrom: null })
  expect(await again(refused, 'refused')).toMatchObject({ status: 409, body: { error: { reason: 'not_failed' } } })

  let letAnswer = () => {}
  outside.holdAnswer = new Promise<void>((resolve) => (letAnswer = resolve))
  const { arrived } = outside
  const stopped = await begin('mail', { invoiceId: 'INV-10', amount: '10.00' })
  await until('the refund is at the finance system', () => outside.arrived > arrived)
  expect((await call(program, otto, 'POST', at('stops'), { covers: 'run', id: stopped, form: 'end', reason: 'The wrong customer' })).status).toBe(201)
  letAnswer()
  outside.holdAnswer = null
  expect(await ends(stopped)).toMatchObject({ state: 'canceled', goesOnFrom: null, isSettled: true })
  expect(await again(stopped, 'book')).toMatchObject({ status: 409, body: { error: { reason: 'not_failed' } } })
})

test('a run whose case was forgotten does not go on, also while the engine still knows it', async () => {
  outside.refuses.set('INV-11', 404)
  const runId = await begin('peek', { invoiceId: 'INV-11' })
  expect((await ends(runId)).goesOnFrom).not.toBeNull()
  outside.refuses.clear()
  const [{ case_id: caseId }] = (await t.owner`select case_id from runs where id = ${runId}`) as [{ case_id: string }]
  const { store, clock } = program.runtime
  expect(await deletePersonalData({ store, clock, keys: program.runtime.settings.encryptionKeys }, 'finance', caseId, { actor: { kind: 'system' }, reason: 'Request 17' })).toEqual([runId])
  expect(await program.runtime.engine.status(runId)).toBe('failed')
  expect(await get(runId)).toMatchObject({ state: 'failed', values: 'deleted', goesOnFrom: null, isSettled: true })
  expect(await again(runId, 'read')).toMatchObject({ status: 409, body: { error: { code: 'conflict', reason: 'data_deleted', message: 'The data of this run was deleted, so it cannot go on.' } } })
  expect((await get(runId)).state).toBe('failed')
})
