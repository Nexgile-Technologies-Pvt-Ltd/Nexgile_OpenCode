/**
 * The program after somebody went back to it from a newer version (#1533): the pages of a run, its check, its file and its decision record, and
 * what the log says. The newer version is made up here; `infra/agent-runtime/__tests__/upgrade.test.ts` has two real ones.
 */
import type { RunEvent, RunScope } from '@nexgile/agent-runtime/contracts'
import { type NewerVersion, newerVersion } from '@nexgile/agent-runtime/record/testing'
import { listTroubles } from '@nexgile/agent-runtime/store'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { recordedRun, scopeOf } from './recorded-run.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

let t: TestInstallation
let program: Program
let newer: NewerVersion
let release: { id: string; package: string }
const who = {} as Record<'auditor' | 'operator' | 'builder', TestCaller>
beforeAll(async () => {
  t = await createInstallation()
  program = await t.start({ parts: ({ recordKeeper }) => [recordKeeper] })
  for (const role of ['auditor', 'operator', 'builder'] as const) who[role] = await addPerson(program, role, { finance: [role] })
  release = { id: await installedRelease(program), package: 'refund' }
  const { store, settings, clock } = program.runtime
  newer = await newerVersion({ store, sql: t.owner, keys: settings.encryptionKeys, clock })
}, 30_000)
afterAll(() => t?.drop())

const get = (caller: TestCaller, runId: string, what: string) => call(program, caller, 'GET', `/api/v1/areas/finance/runs/${runId}${what}`)
const events: RunEvent[] = [
  { type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'person', id: 'mia' }, input: { invoiceId: 'INV-7', letter: 'The lamp of Ada Example was broken.' } },
  { type: 'run.finished', v: 1, result: 'done', output: null, problem: null, costUsd: '0.01' },
]
const READ = { type: 'action.done', v: 9, fields: { requestKey: 'read', receipt: 'r-1', town: 'Exampletown' }, personal: { output: { name: 'Ada Example' } } }
async function aRun(): Promise<RunScope> {
  const runId = await recordedRun(program, { release, events })
  return { ...(await scopeOf(program, runId)) }
}

test('the page of a run shows every event: those of the newer version by what they are called, and without what may be personal', async () => {
  const scope = await aRun()
  await newer.write(scope, READ)
  await newer.write(scope, { type: 'weather.asked', v: 1, more: 'on a train' })
  for (const caller of Object.values(who)) {
    const { status, body } = await get(caller, scope.runId, '/events')
    expect([status, body.events.map(({ number, event }: { number: number; event: { type: string } }) => [number, event.type]), body.more]).toEqual([200, [[1, 'run.started'], [2, 'run.finished'], [3, 'newer'], [4, 'newer']], false])
    expect(body.events[2]).toMatchObject({ actor: { kind: 'agent', id: 'refund-agent' }, values: 'shown', event: { type: 'newer', v: 0, wrote: { type: 'action.done', v: 9 }, fields: { requestKey: 'read', receipt: 'r-1', town: 'Exampletown' } } })
    expect(JSON.stringify(body.events[2])).not.toContain('Ada')
  }
  // each of the other pages of a run, for each caller
  for (const what of ['', '/agents', '/check', '/export']) expect([what, (await get(who.auditor, scope.runId, what)).status]).toEqual([what, 200])
})

test('the check says that only the newer version can tell, and the file has everything and says so in each line', async () => {
  const scope = await aRun()
  await newer.write(scope, READ)
  expect((await get(who.auditor, scope.runId, '/check')).body.problem).toMatchObject({ code: 'newer', number: 3 })
  await newer.write(scope, { ...READ, more: 'on a train' })
  const { body } = await get(who.auditor, scope.runId, '/export')
  expect(body.check.problem).toMatchObject({ code: 'newer', number: 4, message: `Run ${scope.runId}, event 4: a newer version of the Runtime wrote it, and only that version can check it.` })
  expect(body.record.map(({ kind, formNotKnown }: { kind: string; formNotKnown?: true }) => [kind, formNotKnown ?? false])).toEqual([['run', false], ['run-event', false], ['run-event', false], ['run-event', true], ['run-event', true]])
  expect(body.record[3].event).toEqual({ type: 'action.done', v: 9, requestKey: 'read', receipt: 'r-1', town: 'Exampletown' })
  expect(body.record[3].personalData).toBe('left out')
})

test('no decision record is made of half of what happened', async () => {
  const scope = await aRun()
  expect((await get(who.auditor, scope.runId, '/decision')).status).toBe(200)
  await newer.write(scope, { type: 'rule.decided', v: 9, fields: { rule: 'refund-allowed' } })
  for (const page of ['', '/page']) {
    const { status, body } = await get(who.auditor, scope.runId, `/decision${page}`)
    expect([status, body.error.code, body.error.message]).toEqual([503, 'unavailable', expect.stringContaining('A newer version of the Runtime wrote a part of this record')])
  }
})

test('the hourly check says it once in the log as a warning, and nobody is called for it', async () => {
  const [one, two, right] = [await aRun(), await aRun(), await aRun()]
  for (const scope of [one, two]) await newer.write(scope, { ...READ, more: 'on a train' })
  t.lines.length = 0
  const next = await t.start({ parts: ({ recordKeeper }) => [recordKeeper] })
  const end = performance.now() + 20_000
  while (!t.lines.some(({ event }) => event === 'record_kept')) {
    if (performance.now() > end) throw new Error('The record was not kept')
    await Bun.sleep(20)
  }
  const said = t.lines.filter(({ event }) => event.startsWith('record_is'))
  expect(said).toEqual([expect.objectContaining({ level: 'warn', event: 'record_is_newer', area: 'finance', records: expect.any(Number), number: expect.any(Number) })])
  expect(await next.runtime.store.inArea('finance', (tx) => listTroubles(tx))).toEqual([])
  expect((await get(who.auditor, right.runId, '/check')).body).toMatchObject({ notListed: 0, problem: null })
  expect((await get(who.auditor, one.runId, '/check')).body).toMatchObject({ notListed: 3, problem: { code: 'newer' } })
  await next.stop()
}, 30_000)
