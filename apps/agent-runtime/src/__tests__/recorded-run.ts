/** A run with a record, made in the store without an engine: what the pages about runs read. */
import type { Actor, JsonObject, RunEvent, RunScope } from '@nexgile/agent-runtime/contracts'
import { StoredRunRecord } from '@nexgile/agent-runtime/record'
import { addRun, getRun, moveRun, takeCase, type StarterKind } from '@nexgile/agent-runtime/store'
import { addTestRelease } from '@nexgile/agent-runtime/store/testing'
import { getRelease } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'

const releases = new WeakMap<Program, Map<string, Promise<string>>>()

/** A small refund for the customer Ada Example, from its start to its end. */
export const refundEvents = (startedBy: { kind: StarterKind; id: string }, approver: string): Array<RunEvent | [Actor, RunEvent]> => {
  const input = { invoiceId: 'INV-1', customer: 'Ada Example' }
  const step = (type: 'started' | 'finished', id: string, kind: string): RunEvent =>
    type === 'started' ? { type: 'step.started', v: 1, step: id, kind } : { type: 'step.finished', v: 1, step: id, result: 'done', output: null, problem: null, observationIds: [] }
  return [
    { type: 'run.started', v: 1, workflow: 'refund', startedBy, input },
    step('started', 'decide', 'rule'),
    { type: 'rule.decided', v: 1, step: 'decide', rule: 'refund-allowed', by: 'table', row: 'over-250', person: null, input: { amount: '300.00', customer: 'Ada Example' }, output: { allowed: true } },
    step('finished', 'decide', 'rule'),
    step('started', 'book', 'action'),
    { type: 'action.asked', v: 1, requestKey: 'book/1', step: 'book', tool: { kind: 'action', id: 'book-refund' }, agentId: null, forPerson: null, input, undoes: null },
    { type: 'approval.asked', v: 1, approvalId: 'approval-1', requestKey: 'book/1', title: 'Pay back 300 EUR to Ada Example', digest: 'c'.repeat(64), role: 'finance-lead', deadline: '2026-12-31T10:00:00.000Z', askedBy: 'refund-allowed' },
    { type: 'approval.decided', v: 1, approvalId: 'approval-1', requestKey: 'book/1', result: 'given', people: [approver], reason: 'Ada Example is right', askedBy: 'refund-allowed', decisions: [{ person: approver, answer: 'yes', reason: 'Ada Example is right', wanted: null, at: '2026-12-30T10:00:00.000Z' }], saw: 'Pay back 300 EUR to Ada Example' },
    { type: 'action.done', v: 1, requestKey: 'book/1', receipt: 'R-1', output: { to: 'Ada Example' }, allowedBy: ['approval-1'], saw: null },
    step('finished', 'book', 'action'),
    { type: 'run.finished', v: 1, result: 'done', output: { refundId: 'R-1' }, problem: null, costUsd: '0.01' },
  ]
}

export interface RecordedOptions {
  area?: string
  caseKey?: string
  events?: ReadonlyArray<RunEvent | [Actor, RunEvent]>
  startedBy?: { kind: StarterKind; id: string }
  /** Such as that of a run inside another one. */
  id?: string
  parentRunId?: string
  /** With `parentRunId`: what it is about, in the case of that run. */
  subject?: string
  input?: JsonObject
  /** It was begun by an email, and nothing proves who has sent that. */
  mailSender?: 'not_proven' | 'failed' | 'passed_on' | 'through_colleague'
  mailInCopy?: boolean
  /** A release of `installed-release.ts`, with the workflow `refund`. Without it, one that only has a row. */
  release?: { id: string; package: string }
  /** It is over: its state is that of its last event. */
  isOver?: boolean
  /** `done` without it. */
  end?: 'done' | 'failed'
  at?: Date
  /** With `at`: its events were written down then too, and not now. */
  isWrittenThen?: boolean
}

function rowOfRelease(program: Program, area: string): Promise<string> {
  const made = releases.get(program) ?? new Map<string, Promise<string>>()
  releases.set(program, made)
  // test-runs.ts may have installed the version 1.0.0
  if (!made.has(area)) made.set(area, addTestRelease(program.runtime.store, area, '1.4.0'))
  return made.get(area)!
}

/** Returns the id of the run. */
export async function recordedRun(program: Program, options: RecordedOptions = {}): Promise<string> {
  const { store, clock } = program.runtime
  const { area = 'finance', startedBy = { kind: 'person', id: 'person-1' }, isOver = true, end = 'done' } = options
  const events = options.events ?? refundEvents(startedBy, 'person-2')
  const { id: releaseId, package: name } = options.release ?? { id: await rowOfRelease(program, area), package: 'refunds' }
  const runId = options.id ?? Bun.randomUUIDv7()
  const at = options.at ?? clock.now()
  const { caseId, digest } = await store.inArea(area, async (tx) => {
    const caseId = options.subject === undefined ? undefined : (await getRun(tx, options.parentRunId!))!.caseId
    const taken = caseId === undefined ? await takeCase(tx, { package: name, workflow: 'refund', key: options.caseKey ?? `INV-${runId}`, caseId: Bun.randomUUIDv7(), runId, until: at, at }) : { caseId }
    await addRun(tx, { id: runId, caseId: taken.caseId, releaseId, package: name, workflow: 'refund', state: 'running', startedBy, input: { inline: options.input ?? { customer: 'Ada Example' } }, at, ...(options.parentRunId && { parentRunId: options.parentRunId }), ...(options.mailSender && { mailSender: options.mailSender }), ...(options.mailInCopy && { mailInCopy: options.mailInCopy }), ...(options.subject && { subject: options.subject }) })
    return { caseId: taken.caseId, digest: (await getRelease(tx, releaseId))!.digest }
  })
  await addEvents(program, { areaId: area, runId, caseId, releaseDigest: digest }, events, options.isWrittenThen ? new StoredRunRecord({ store, clock: { now: () => at }, keys: program.runtime.settings.encryptionKeys }) : undefined)
  if (isOver) await store.inArea(area, (tx) => moveRun(tx, runId, { from: ['running'], to: end, at, ...(end === 'done' ? { output: { inline: null } } : { error: { code: 'step_failed', message: 'It failed.', step: 'book' } }) }))
  return runId
}

let count = 0
export async function addEvents(program: Program, scope: RunScope, events: ReadonlyArray<RunEvent | [Actor, RunEvent]>, record: Pick<StoredRunRecord, 'append'> = program.runtime.record): Promise<void> {
  for (const each of events) {
    const [actor, event] = Array.isArray(each) ? each : [{ kind: 'workflow', id: 'refund' } as Actor, each]
    count++
    // the end of a call finds its beginning by this key
    await record.append({ scope, eventKey: event.type === 'action.asked' ? `${event.requestKey}/asked` : `event ${count}`, actor, event })
  }
}

/** Where the events of a run that is there go. */
export async function scopeOf(program: Program, runId: string, area = 'finance'): Promise<RunScope> {
  const [event] = await program.runtime.record.read({ areaId: area, runId, after: 0, limit: 1 })
  return { areaId: area, runId, caseId: event!.caseId, releaseDigest: event!.releaseDigest }
}
