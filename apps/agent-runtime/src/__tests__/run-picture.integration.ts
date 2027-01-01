/** A run on its picture (#2048), through HTTP with the real store: the workflow of its release, the runs inside, and what a step was given. `every-route` asks who may. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { deletePersonalData } from '@nexgile/agent-runtime/record'
import { innerRunId } from '@nexgile/agent-runtime/runs'
import { activateRelease, addStart, endStep, getRun, listSteps, putTrigger, startStep } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { runPictureRoutes } from '../routes/run-picture.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { recordedRun } from './recorded-run.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

let t: TestInstallation
let program: Program
const who = {} as Record<'builder' | 'approver' | 'operator' | 'auditor' | 'administrator' | 'employee', TestCaller>
let abroad: TestCaller
let release: { id: string; package: string }

beforeAll(async () => {
  t = await createInstallation(withFeatures('runs'))
  program = await t.start({ parts: () => [] })
  for (const role of ['builder', 'approver', 'operator', 'auditor', 'administrator', 'employee'] as const) who[role] = await addPerson(program, role, { finance: [role] })
  abroad = await addPerson(program, 'abroad', { sales: ['operator', 'auditor', 'administrator'] })
  release = { id: await installedRelease(program), package: 'refund' }
}, 60_000)
afterAll(() => t?.drop())

const get = (path: string, caller = who.operator, area = 'finance') => call(program, caller, 'GET', `/api/v1/areas/${area}/runs/${path}`)
const inStore = <T>(work: Parameters<typeof program.runtime.store.inArea<T>>[1]) => program.runtime.store.inArea('finance', work)
const at = new Date()
const step = (runId: string, key: string, kind: string, input: unknown) => inStore((tx) => startStep(tx, { runId, key, step: key.split('/')[0]!, kind, input: { inline: input as never }, at }))

describe('the picture', () => {
  test('is the workflow of the release with which the run began, in the form of the package', async () => {
    const run = await recordedRun(program, { release })
    const { status, body } = await get(`${run}/picture`)
    expect([status, body.inner, body.workflow.id, body.workflow.title]).toEqual([200, [], 'refund', 'Refund a customer'])
    expect(body.workflow.steps.map(({ id, kind }: { id: string; kind: string }) => `${id} ${kind}`)).toEqual(['read-letter agent', 'invoice read', 'decide rule', 'allowed choose'])
    const [allowed] = body.workflow.steps.at(-1).branches
    expect(allowed).toMatchObject({ id: 'yes-book', steps: [{ id: 'book', uses: 'book-refund', on_failure: { then: 'stop', steps: [{ id: 'ask-finance' }] } }, { id: 'booked' }] })
    // what the steps do is not in it
    expect(JSON.stringify(body)).not.toMatch(/invoiceId|when|output/)
  })

  test('is there for whoever sees their own runs only, and nothing at all of the runs of others', async () => {
    const [own, other] = [await recordedRun(program, { release }), await recordedRun(program, { release })]
    await inStore(async (tx) => {
      await activateRelease(tx, { releaseId: release.id, instead: null, by: 'test', reason: 'For a test', at })
      await putTrigger(tx, { id: 'form', package: 'refund', workflow: 'refund', kind: 'event', settings: {}, nextAt: null, at })
      await addStart(tx, { runId: own, triggerId: 'form', forPerson: who.employee.id, accessKey: null, content: null, at, waits: false })
    })
    const { status, body } = await get(`${own}/picture`, who.employee)
    expect([status, body.workflow.steps.length]).toEqual([200, 4])
    for (const path of ['picture', 'step-input?step=book']) expect((await get(`${other}/${path}`, who.employee)).status).toBe(404)
  })

  test('is null when the release cannot be read any more, and the run is still there', async () => {
    const run = await recordedRun(program)
    expect(await get(`${run}/picture`)).toMatchObject({ status: 200, body: { workflow: null, inner: [] } })
  })

  test('says which run each step of the kind `workflow` has started, those of a loop too', async () => {
    const outer = await recordedRun(program, { release })
    for (const key of ['pay/1', 'pay/2', 'pay/3']) await step(outer, key, 'workflow', {})
    const inner = []
    // the third one has not begun
    for (const key of ['pay/1', 'pay/2']) inner.push(await recordedRun(program, { release, id: innerRunId(outer, key), parentRunId: outer, startedBy: { kind: 'workflow', id: outer } }))
    expect((await get(`${outer}/picture`)).body.inner).toEqual([{ step: 'pay/1', run: inner[0] }, { step: 'pay/2', run: inner[1] }])
  })
})

describe('what went into a step', () => {
  let run: string
  beforeAll(async () => {
    run = await recordedRun(program, { release })
    await step(run, 'book', 'action', { invoiceId: 'INV-7', amount: '40.00' })
    await step(run, 'pay/2', 'action', { item: 'second' })
    await step(run, 'none', 'end', null)
  })

  test('is what it was given, by its key, and nothing for a step that has not begun', async () => {
    expect((await get(`${run}/step-input?step=book`)).body).toEqual({ values: 'shown', taken: null, action: null, input: { invoiceId: 'INV-7', amount: '40.00' } })
    expect((await get(`${run}/step-input?step=pay%2F2`)).body).toEqual({ values: 'shown', taken: null, action: null, input: { item: 'second' } })
    for (const key of ['none', 'pay/1', 'nobody', "x' or 1=1 --"]) expect((await get(`${run}/step-input?step=${encodeURIComponent(key)}`)).body).toEqual({ values: 'shown', taken: null, action: null, input: null })
    expect((await get(`${run}/step-input`)).status).toBe(400)
  })

  test('is what it was given the last time that it began', async () => {
    await inStore((tx) => endStep(tx, { runId: run, key: 'pay/2', state: 'failed', at }))
    await inStore(async (tx) => {
      const attempt = Math.max(...(await listSteps(tx, run)).filter(({ key }) => key === 'pay/2').map((one) => one.attempt)) + 1
      await startStep(tx, { runId: run, key: 'pay/2', step: 'pay', kind: 'action', input: { inline: { item: 'another' } }, attempt, at })
    })
    expect((await get(`${run}/step-input?step=pay%2F2`)).body.input).toEqual({ item: 'another' })
  })

  test.each([['operator', 'shown'], ['auditor', 'shown'], ['builder', 'hidden'], ['administrator', 'hidden']] as const)('for %s it is %s', async (role, values) => {
    const { status, body } = await get(`${run}/step-input?step=book`, who[role])
    expect([status, body.values, JSON.stringify(body).includes('INV-7')]).toEqual([200, values, values === 'shown'])
  })

  test('is gone with the personal data of the case', async () => {
    const other = await recordedRun(program, { release })
    await step(other, 'book', 'action', { invoiceId: 'INV-8' })
    const { store, clock, settings } = program.runtime
    const { caseId } = (await inStore((tx) => getRun(tx, other)))!
    await deletePersonalData({ store, clock, keys: settings.encryptionKeys, engine: { forget: () => Promise.resolve(true) } }, 'finance', caseId, { actor: { kind: 'system' }, reason: 'asked for' })
    expect((await get(`${other}/step-input?step=book`)).body).toEqual({ values: 'deleted', taken: null, action: null, input: null })
    expect((await get(`${other}/picture`)).status).toBe(200)
  })
})

test('another area gets 404 for both, and hears nothing', async () => {
  const run = await recordedRun(program, { release })
  for (const path of ['picture', 'step-input?step=book']) {
    for (const area of ['finance', 'sales']) expect((await get(`${run}/${path}`, abroad, area)).status).toBe(404)
  }
})

test('without the part `runs` neither is there', async () => {
  const other = await createInstallation(undefined, undefined, { off: ['runs'] })
  const plain = await other.start({ parts: () => [] })
  try {
    const person = await addPerson(plain, 'operator', { finance: ['operator'] })
    const run = await recordedRun(plain)
    for (const path of ['picture', 'step-input?step=book']) expect((await call(plain, person, 'GET', `/api/v1/areas/finance/runs/${run}/${path}`)).status).toBe(404)
  } finally {
    await other.drop()
  }
  expect(runPictureRoutes.map(({ feature }) => feature)).toEqual(['runs', 'runs'])
}, 30_000)
