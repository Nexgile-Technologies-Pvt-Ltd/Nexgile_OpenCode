/** The decision record of a run through HTTP: who gets it, what else they hear, and the page to print. The release, the store and the record are real. */
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import { deletePersonalData } from '@nexgile/agent-runtime/record'
import type { TestReleaseOptions } from '@nexgile/agent-runtime/releases/testing'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { recordedRun, scopeOf } from './recorded-run.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const who = {} as Record<'builder' | 'approver' | 'operator' | 'auditor' | 'administrator' | 'finance-lead' | 'finance-head' | 'key of an operator' | 'key of a builder' | 'operator of another area' | 'head of another area', TestCaller>
const refused = (more: readonly RunEvent[] = []): RunEvent[] => [
  { type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'person', id: 'mia' }, input: { invoiceId: 'INV-7', letter: 'The lamp of Ada Example was broken.' } },
  ...more,
  { type: 'model.called', v: 1, step: 'read-letter', role: 'main', model: { connection: 'claude', model: 'model-a', version: null }, usage: null, costUsd: '0.01', failure: null },
  { type: 'step.finished', v: 1, step: 'read-letter', result: 'done', output: { amount: '120.00' }, problem: null, observationIds: [] },
  { type: 'rule.decided', v: 1, step: 'decide', rule: 'refund-allowed', by: 'table', row: 'not-paid', person: null, input: { amount: '120.00', status: 'open' }, output: { allowed: false, reason: 'There is nothing to give back.' } },
  { type: 'approval.asked', v: 1, approvalId: 'approval', requestKey: 'letter', title: 'May the letter go out?', digest: 'c'.repeat(64), role: 'finance-lead', deadline: '2026-12-31T10:00:00.000Z', askedBy: 'action:letter' },
  { type: 'approval.decided', v: 1, approvalId: 'approval', requestKey: 'letter', result: 'given', people: [who.approver.id], reason: 'It is right', askedBy: 'action:letter', decisions: [{ person: who.approver.id, answer: 'yes', reason: 'It is right', wanted: null, at: '2026-12-30T10:00:00.000Z' }], saw: 'x' },
  { type: 'step.finished', v: 1, step: 'refused', result: 'done', output: { result: 'refused', message: 'You do not get the money back. There is nothing to give back.' }, problem: null, observationIds: [] },
  { type: 'run.finished', v: 1, result: 'done', output: null, problem: null, costUsd: '0.01' },
]

let t: TestInstallation
let program: Program
let release: { id: string; package: string }
let run: string
beforeAll(async () => {
  t = await createInstallation()
  program = await t.start({ parts: () => [] })
  for (const role of ['builder', 'approver', 'operator', 'auditor', 'administrator', 'finance-lead', 'finance-head'] as const) who[role] = await addPerson(program, `${role} <b>`, { finance: [role] })
  who['key of an operator'] = await addKey(program, 'finance', 'operator')
  who['key of a builder'] = await addKey(program, 'finance', 'builder')
  who['operator of another area'] = await addPerson(program, 'Otto', { sales: ['operator'] })
  who['head of another area'] = await addPerson(program, 'Hanna', { sales: ['finance-head'], finance: ['builder'] })
  release = await released()
  run = await recordedRun(program, { release, events: refused() })
}, 30_000)
afterAll(() => t?.drop())

const released = async (options: TestReleaseOptions = {}) => ({ id: await installedRelease(program, options), package: 'refund' })
const get = (id: string, caller = who.auditor, page = '') => call(program, caller, 'GET', `/api/v1/areas/finance/runs/${id}/decision${page}`)
const isOffered = async (id: string, caller: TestCaller) => (await call(program, caller, 'GET', `/api/v1/areas/finance/runs/${id}`)).body.hasDecisionRecord as boolean | undefined
const NOT_FOR_YOU = { error: { code: 'forbidden', message: 'Only an operator, an auditor, or who has the role for the review of this decision may read it.' } }

test('it is the decision with its reasons, the data, the AI and the review', async () => {
  const { status, headers, body } = await get(run)
  expect([status, headers.get('content-type'), headers.get('cache-control')]).toEqual([200, expect.stringContaining('application/json'), 'no-store'])
  expect(body).toMatchObject({
    format: 'nexgile.decision-record/v1', areaId: 'finance', runId: run, package: { name: 'refund', version: expect.stringMatching(/^1\.0\./), digest: expect.any(String) }, workflow: { id: 'refund', title: 'Refund a customer' },
    decision: { result: 'refused', words: 'You do not get the money back. There is nothing to give back.' }, decidedBy: 'person', people: [who.approver.id], reasons: [{ kind: 'rule', title: 'When a refund is allowed' }, { kind: 'approval', words: 'It is right' }],
    ai: [{ title: 'Read the letter', models: ['model-a'] }], review: { role: 'role:finance-head', how: expect.stringContaining('within 30 days') }, record: { events: 8 },
  })
  expect(body.data.map(({ name, value }: { name: string; value: string }) => [name, value])).toContainEqual(['Amount', '120.00 EUR'])
})

test('the page is there in two languages, with the names of the people, and nothing in it runs or loads', async () => {
  const english = await get(run, who.operator, '/page')
  expect([english.status, english.headers.get('content-type'), english.headers.get('cache-control'), english.headers.get('x-content-type-options')]).toEqual([200, 'text/html; charset=utf-8', 'no-store', 'nosniff'])
  const policy = english.headers.get('content-security-policy')
  expect(policy).toStartWith("default-src 'none'")
  expect(policy).not.toContain('script-src')
  expect(english.body).toContain('lang="en"')
  expect(english.body).toContain('You do not get the money back. There is nothing to give back.')
  // names are words, and no part of the page
  for (const role of ['approver', 'finance-head']) expect(english.body).toMatch(new RegExp(`${role} &(lt|#60);b`))
  expect(english.body).not.toContain('<b>')
  const german = await get(run, who.operator, '/page?language=de')
  expect([german.status, german.body.includes('lang="de"'), german.body.includes('noch einmal')]).toEqual([200, true, true])
  expect((await get(run, who.operator, '/page?language=fr')).status).toBe(400)
})

describe('who may', () => {
  test.each([
    ['operator', 200], ['auditor', 200], ['finance-head', 200], ['key of an operator', 200],
    ['builder', 403], ['approver', 403], ['administrator', 403], ['finance-lead', 403], ['key of a builder', 403], ['head of another area', 403], ['operator of another area', 404],
  ] as const)('%s: %d', async (name, status) => {
    for (const page of ['', '/page']) {
      const answer = await get(run, who[name], page)
      expect([page, answer.status]).toEqual([page, status])
      // the number of the request is made by chance and can hold "120": it is no word of the case, so it is not looked at
      if (status !== 200) expect(JSON.stringify({ ...answer.body, error: { ...answer.body.error, requestId: undefined } })).not.toMatch(/Ada|INV-7|120|money/)
    }
  })

  test('the page of a run offers it to whoever may read it, and to nobody else', async () => {
    const offered = async (id: string) => Object.fromEntries(await Promise.all((['operator', 'auditor', 'builder', 'approver', 'administrator', 'key of an operator'] as const).map(async (name) => [name, await isOffered(id, who[name])])))
    expect(await offered(run)).toEqual({ operator: true, auditor: true, builder: false, approver: false, administrator: false, 'key of an operator': true })
    const both = await addPerson(program, 'Bo', { finance: ['builder', 'finance-head'] })
    expect([await isOffered(run, both), (await get(run, both)).status]).toEqual([true, 200])
  })

  test('who may not hears the same of every run', async () => {
    const open = await recordedRun(program, { release, events: refused().slice(0, 3), isOver: false })
    for (const id of [run, open, 'nothing', await recordedRun(program), await recordedRun(program, { area: 'sales' })]) {
      const { status, body } = await get(id, who.builder)
      expect([id, status, body.error.code, body.error.message]).toEqual([id, 403, NOT_FOR_YOU.error.code, NOT_FOR_YOU.error.message])
    }
  })
})

describe('there is none, and the answer says why', () => {
  const none = async (id: string, status: number, words: string, isCheckedInRun = true) => {
    for (const page of ['', '/page']) expect(await get(id, who.auditor, page)).toMatchObject({ status, body: { error: { message: expect.stringContaining(words) } } })
    if (isCheckedInRun) expect(await isOffered(id, who.auditor)).toBe(false)
  }

  test('for a run that is not there, or in another area', async () => {
    await none('nothing', 404, 'There is no such run', false)
    await none(await recordedRun(program, { area: 'sales' }), 404, 'There is no such run', false)
  })

  test('for a run that is not over', async () => none(await recordedRun(program, { release, events: refused().slice(0, 3), isOver: false }), 409, 'This run is not over.'))

  test('for a workflow that does not say that it decides about a person', async () => {
    const mark = /decides_about:\n[\s\S]*$/.exec(await Bun.file(`${import.meta.dir}/../../../../packages/agent-spec/fixtures/v1/refund/workflows/refund.yaml`).text())![0]
    await none(await recordedRun(program, { release: await released({ change: { 'workflows/refund.yaml': [mark, ''] } }) }), 404, 'does not say that it decides about a person')
  })

  test('for a release whose files are gone', async () => none(await recordedRun(program, { events: refused() }), 404, 'cannot be opened any more'))

  test('after the personal data of the case was deleted', async () => {
    const theirs = await recordedRun(program, { release, events: refused() })
    expect((await get(theirs)).status).toBe(200)
    const { store, clock, settings } = program.runtime
    await deletePersonalData({ store, clock, keys: settings.encryptionKeys }, 'finance', (await scopeOf(program, theirs)).caseId, { actor: { kind: 'system' }, reason: 'asked for' })
    await none(theirs, 404, 'The personal data of this case was deleted')
  })
})

test('the first and the last event count when a run has more than the program reads at once', async () => {
  const many = Array.from({ length: 1200 }, (_, n): RunEvent => ({ type: 'step.started', v: 1, step: `read-letter/${n}`, kind: 'agent' }))
  const { status, body } = await get(await recordedRun(program, { release, events: refused(many) }))
  expect(status).toBe(200)
  expect(body.record.events).toBe(1208)
  expect(body.decision.result).toBe('refused')
  expect(body.data.map(({ name }: { name: string }) => name)).toContain('Invoice id')
}, 30_000)
