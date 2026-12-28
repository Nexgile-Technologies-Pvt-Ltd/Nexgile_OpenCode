/** Made-up runs for the tests of the picture: a workflow, and what its record says when its steps went as they are told here. */
import { type Picture, pictureOf, RunOnPicture } from '@nexgile/agent-picture'
import type { Json, RunEvent } from '@nexgile/agent-runtime/contracts'
import { NO_NAMES, type RunEventView, type RunNames } from '../../types.ts'
import type { ComparedRun } from '../compare.ts'
import { runSoFar, type RunTime } from '../run-times.ts'

const START = Date.parse('2026-12-04T09:00:00Z')

export interface Told {
  /** Its id, with the round of each loop around it: `check/3`. */
  key: string
  kind: string
  ms?: number
  output?: Json
  result?: 'done' | 'failed' | 'skipped' | 'canceled'
  problem?: { code: string; message: string }
  /** Why each try before the last one failed. */
  failed?: string[]
  /** The model of each call. */
  calls?: string[]
  /** A person of this role has to say yes. */
  asks?: string
  /** The person has not said it yet, or the step goes on. */
  isOpen?: boolean
  inside?: Told[]
}

const DIGEST = 'c'.repeat(64)
const LATER = '2027-12-31T10:00:00.000Z'

/** Each event with the milliseconds before it. */
function eventsOf({ key, kind, ms = 10, output = null, result = 'done', problem, failed = [], calls = [], asks, isOpen = false, inside = [] }: Told): Array<[number, RunEvent]> {
  const requestKey = `${key}/1`
  const isAsked = kind === 'read' || kind === 'action' || asks !== undefined
  const tool = { kind: kind === 'action' ? 'action' : 'read', id: 'ledger' } as const
  const each = ms / (failed.length + calls.length + 1)
  return ([
    [0, { type: 'step.started', v: 1, step: key, kind }],
    isAsked && [0, { type: 'action.asked', v: 1, requestKey, step: key, tool, agentId: null, forPerson: null, input: {}, undoes: null }],
    ...failed.map((code) => [each, { type: 'action.failed', v: 1, requestKey, attemptId: `${requestKey}/attempt`, problem: { code, message: `${code} of the ledger` }, saw: null }]),
    ...calls.map((model) => [each, { type: 'model.called', v: 1, step: key, role: 'main', model: { connection: 'own', model, version: null }, usage: { input: 100, output: 20, cacheRead: 5, cacheWrite: 1, estimated: false }, costUsd: '0.0015', failure: null }]),
    asks !== undefined && [0, { type: 'approval.asked', v: 1, approvalId: `${key}-yes`, requestKey, title: 'Pay back', digest: DIGEST, role: asks, deadline: LATER, askedBy: 'refund-allowed' }],
    asks !== undefined && !isOpen && [60_000, { type: 'approval.decided', v: 1, approvalId: `${key}-yes`, requestKey, result: 'given', people: ['person-1'], reason: null, askedBy: 'refund-allowed', decisions: [], saw: 'Pay back' }],
    ...inside.flatMap(eventsOf),
    !isOpen && [inside.length > 0 ? 0 : each, { type: 'step.finished', v: 1, step: key, result, output, problem: problem ?? null, observationIds: [] }],
  ] as Array<[number, RunEvent] | false>).filter((one) => one !== false)
}

export interface ToldRun {
  input?: Json
  /** It repeats another run, and has the results of these steps from it: their keys and kinds. */
  taken?: Array<{ key: string; kind: string; result?: 'done' | 'failed' | 'skipped' }>
  steps: Told[]
  /** Null: it goes on. */
  end?: 'done' | 'failed' | null
  values?: RunEventView['values']
}

export function record({ input = {}, taken, steps, end = 'done', values = 'shown' }: ToldRun): RunEventView[] {
  const all: Array<[number, RunEvent]> = [
    ...(taken ? [[0, { type: 'run.repeated', v: 1, run: 'run-1', as: 'run-2', from: [steps[0]?.key ?? 'read'], person: 'person-1', reason: 'The ledger answers again', changed: [], input: null }] as [number, RunEvent]] : []),
    [0, { type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'event', id: 'mailbox' }, input } as RunEvent],
    ...(taken ? [[0, { type: 'steps.taken', v: 1, run: 'run-1', steps: taken.map(({ key, kind, result = 'done' }) => ({ step: key, kind, result, observationIds: [] })) }] as [number, RunEvent]] : []),
    ...steps.flatMap(eventsOf),
    ...(end ? [[0, { type: 'run.finished', v: 1, result: end, output: null, problem: null, costUsd: '0.003' }] as [number, RunEvent]] : []),
  ]
  let at = START
  return all.map(([after, event], index) => ({ number: index + 1, at: new Date((at += after)).toISOString(), actor: { kind: 'workflow', id: 'refund' }, event, values }))
}

export const NAMES: RunNames = { ...NO_NAMES, release: 'refund 1.8.0', workflows: { refund: 'Refund a customer' } }

export const picture = (steps: object[], id = 'refund'): Picture => pictureOf('', { id, title: 'Refund a customer', steps })

/** A run on the picture of its workflow. `now`: a minute after its last event, when it goes on. */
export function toCompare(workflow: Picture, told: ToldRun): ComparedRun {
  const events = record(told)
  const run = runSoFar(events, NAMES)
  return { run, on: new RunOnPicture<RunTime>(workflow, run.times, run.overAt === null ? Date.parse(events.at(-1)!.at) + 60_000 : null) }
}
