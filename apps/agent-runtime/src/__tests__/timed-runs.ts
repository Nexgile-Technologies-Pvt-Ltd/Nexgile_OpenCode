/**
 * Runs whose record says how long everything took (SEE-1, #2194), at times that a test can name: what the page "Agents and costs" shows of them.
 * No engine has done them. That the program measures its models so is tested where it calls them.
 */
import type { ModelMeasured, RunEvent } from '@nexgile/agent-runtime/contracts'
import { StoredRunRecord } from '@nexgile/agent-runtime/record'
import { addRun, getRelease, moveRun, takeCase } from '@nexgile/agent-runtime/store'
import { innerRunId } from '@nexgile/agent-runtime/runs'
import type { SQL } from 'bun'
import type { Program } from '../program.ts'
import { installedRelease } from './installed-release.ts'

type ModelCalled = Extract<RunEvent, { type: 'model.called'; v: 4 }>
/** Milliseconds since the run began, and what was written then. */
export type Told = [ms: number, event: RunEvent]

export interface TimedCallTold {
  step: string
  from: number
  ms: number
  model?: string
  /** After the request went out, 20 ms after the call began. Null: it wrote no word. */
  firstWord?: number | null
  words?: number
  input?: number
  /** Null: the vendor does not tell it. */
  cached?: number | null
  output?: number
  thinking?: number | null
  thinkingUsd?: string | null
  usd?: string | null
  /** The vendor told no numbers, such as for a call that was broken off. */
  estimated?: boolean
  stopped?: string | null
  failure?: ModelCalled['failure']
  tries?: ModelMeasured['tries']
  passedOver?: ModelCalled['passedOver']
}

/** A call that was measured, written when it was over. `began`: when the run did. */
export function calledAt(began: Date, { step, from, ms, model = 'made-up', firstWord = 780, words = 120, input = 2104, cached = 1820, output = 188, thinking = 412, thinkingUsd = '0.0041', usd = '0.0123', estimated = false, stopped = 'end_turn', failure = null, tries, passedOver }: TimedCallTold): Told {
  const sentMs = 20
  const writingMs = firstWord === null ? null : ms - sentMs - firstWord
  return [from + ms, {
    type: 'model.called', v: 4, step, role: 'main', model: { connection: 'own', model, version: null }, failure, costUsd: usd,
    usage: { input: input - (cached ?? 0), output, cacheRead: cached ?? 0, cacheWrite: 0, estimated },
    measured: {
      beganAt: new Date(began.getTime() + from).toISOString(), ms, sentMs, firstPieceMs: firstWord, firstWordMs: firstWord, writingMs, words: firstWord === null ? 0 : words, thinking, thinkingUsd: thinking === null ? null : thinkingUsd, cached, stopped,
      tries: tries ?? [{ connection: 'own', model, failure }],
    },
    ...(passedOver && { passedOver }),
  } as ModelCalled]
}
/** The same as the versions before have written it. */
export const calledBefore = (step: string, at: number): Told =>
  [at, { type: 'model.called', v: 1, step, role: 'main', model: { connection: 'own', model: 'made-up', version: null }, usage: { input: 900, output: 80, cacheRead: 0, cacheWrite: 0, estimated: false }, costUsd: '0.0039', failure: null }]
export const stepAt = (from: number, to: number, step: string, kind: string, result: 'done' | 'canceled' = 'done'): Told[] => [[from, { type: 'step.started', v: 1, step, kind }], [to, { type: 'step.finished', v: 1, step, result, output: null, problem: null, observationIds: [] }]]
export const askedAt = (from: number, to: number, step: string, id: string, kind: 'read' | 'action' = 'read', requestKey = `${step}/1`): Told[] => [
  [from, { type: 'action.asked', v: 1, requestKey, step, tool: { kind, id }, agentId: null, forPerson: null, input: {}, undoes: null }],
  [to, { type: 'action.done', v: 1, requestKey, receipt: `receipt of ${requestKey}`, output: null, allowedBy: [], saw: null }],
]

export interface TimedRunTold {
  area: string
  caseKey: string
  release: { id: string; package: string }
  began: Date
  /** When it had waited in the queue. */
  startedMs?: number
  /** Null: it goes on. */
  endMs: number | null
  /** `done` without it. */
  result?: 'done' | 'canceled'
  events: Told[]
  /** In the case of this run, started by its step. */
  inside?: { runId: string; step: string }
}

/** Returns the id of the run. */
export async function timedRun(program: Program, owner: SQL, { area, caseKey, release, began, startedMs = 0, endMs, result = 'done', events, inside }: TimedRunTold): Promise<string> {
  const { store, settings } = program.runtime
  const runId = inside ? innerRunId(inside.runId, inside.step) : Bun.randomUUIDv7()
  const startedBy = inside ? ({ kind: 'workflow', id: inside.runId } as const) : ({ kind: 'event', id: 'from-mailbox' } as const)
  const at = (ms: number): Date => new Date(began.getTime() + ms)
  const { caseId, digest } = await store.inArea(area, async (tx) => {
    const { caseId } = await takeCase(tx, { package: release.package, workflow: 'refund', key: caseKey, caseId: Bun.randomUUIDv7(), runId, until: began, at: began })
    await addRun(tx, { id: runId, caseId, releaseId: release.id, package: release.package, workflow: 'refund', state: 'queued', startedBy, input: { inline: {} }, at: began, ...(inside && { parentRunId: inside.runId }) })
    await moveRun(tx, runId, { from: ['queued'], to: 'running', at: at(startedMs) })
    return { caseId, digest: (await getRelease(tx, release.id))!.digest }
  })
  let now = began
  const record = new StoredRunRecord({ store, clock: { now: () => now }, keys: settings.encryptionKeys })
  const all: Told[] = [[0, { type: 'run.started', v: 1, workflow: 'refund', startedBy, input: {} }], ...events.toSorted(([a], [b]) => a - b)]
  if (endMs !== null) all.push([endMs, { type: 'run.finished', v: 1, result, output: null, problem: null, costUsd: '0.02' }])
  for (const [number, [ms, event]] of all.entries()) {
    now = at(ms)
    const actor = event.type.startsWith('model.') ? { kind: 'agent' as const, id: 'letter-reader' } : { kind: 'workflow' as const, id: 'refund' }
    await record.append({ scope: { areaId: area, runId, caseId, releaseDigest: digest }, eventKey: event.type === 'action.asked' ? `${event.requestKey}/asked` : `event ${number}`, actor, event })
  }
  if (endMs !== null) await store.inArea(area, (tx) => moveRun(tx, runId, { from: ['running'], to: result, at: at(endMs), ...(result === 'done' && { output: { inline: null } }) }))
  await owner`update run_facts set worked_ms = ${endMs ?? 0} where area_id = ${area} and run_id = ${runId}`
  return runId
}

/** With one step more than the example: `write-answer`, which writes to the customer. */
export async function refundWithAnswer(program: Program, area: string): Promise<{ id: string; package: string }> {
  const step = '          - id: write-answer\n            title: Write the answer\n            kind: data\n            results: { text: "${input.invoiceId}" }\n'
  return { id: await installedRelease(program, { version: '1.9.0', change: { 'workflows/refund.yaml': ['          - id: booked\n', `${step}          - id: booked\n`] } }, area), package: 'refund' }
}

export const TIMED_KINDS = ['letter', 'before', 'both', 'many', 'inside', 'open', 'thought', 'cut', 'again'] as const
export type TimedKind = (typeof TIMED_KINDS)[number]

/**
 * `letter`: the run of the picture of SEE-1: 14.2 seconds, of which a model took 7.4 and a person 5.4, and whose second call the reserve answered. `before`: nobody
 * has measured its calls. `both`: an update came in the middle. `many`: 1,000 calls in as many rounds. `inside`: one of its steps has started another run. `open`: it goes on.
 * `thought`: the area keeps what the model has thought. `cut`: somebody canceled it while two calls were on their way, and the program of one of them was killed.
 * `again`: a model took no more requests, so its step asked again after 3 seconds, and once more after 5.
 */
export async function timedStory(program: Program, owner: SQL, { area, kind, release, began = new Date(Date.now() - 3_600_000), caseKey = kind === 'letter' ? 'letter-118' : `letter-${kind}` }: { area: string; kind: TimedKind; release: { id: string; package: string }; began?: Date; caseKey?: string }): Promise<string> {
  const told = (more: Pick<TimedRunTold, 'events'> & Partial<TimedRunTold>) => timedRun(program, owner, { area, caseKey, release, began, startedMs: 100, endMs: 14_200, ...more })
  const read = calledAt(began, { step: 'read-letter', from: 100, ms: 4400, words: 224 })
  const letter: Told[] = [
    ...stepAt(100, 4500, 'read-letter', 'agent'), read,
    ...stepAt(4500, 4950, 'invoice', 'read'), ...askedAt(4500, 4950, 'invoice', 'get-invoice'),
    ...stepAt(4950, 4960, 'decide', 'rule'), [4955, { type: 'rule.decided', v: 1, step: 'decide', rule: 'refund-allowed', by: 'table', row: 'over-250', person: null, input: {}, output: { allowed: true } }],
    ...stepAt(4960, 11_200, 'book', 'action'), ...askedAt(4960, 11_200, 'book', 'book-refund', 'action'),
    [4960, { type: 'approval.asked', v: 1, approvalId: `approval of ${caseKey}`, requestKey: 'book/1', title: 'Pay back 500.01 EUR', digest: 'c'.repeat(64), role: 'finance-head', deadline: '2027-12-31T10:00:00.000Z', askedBy: 'refund-allowed' }],
    [10_360, { type: 'approval.decided', v: 1, approvalId: `approval of ${caseKey}`, requestKey: 'book/1', result: 'given', people: ['person-1'], reason: null, askedBy: 'refund-allowed', decisions: [{ person: 'person-1', answer: 'yes', reason: null, wanted: null, at: new Date(began.getTime() + 10_360).toISOString() }], saw: 'Pay back 500.01 EUR' }],
    ...stepAt(11_200, 14_200, 'write-answer', 'agent'),
    calledAt(began, {
      step: 'write-answer', from: 11_200, ms: 3000, model: 'made-up-reserve', firstWord: 680, words: 163, input: 2611, output: 240, thinking: null, thinkingUsd: null, usd: '0.0088', stopped: 'stop',
      tries: [{ connection: 'own', model: 'made-up', failure: 'rate_limited' }, { connection: 'own', model: 'made-up-reserve', failure: null }], passedOver: [{ connection: 'own', model: 'made-up', reason: 'limit', since: null }],
    }),
  ]
  switch (kind) {
    case 'letter':
      return told({ events: letter })
    case 'before':
      return told({ events: [...stepAt(100, 9000, 'read-letter', 'agent'), calledBefore('read-letter', 8900), ...stepAt(9000, 14_200, 'write-answer', 'agent'), calledBefore('write-answer', 14_100)] })
    case 'both':
      return told({ events: [...stepAt(100, 4500, 'read-letter', 'agent'), calledBefore('read-letter', 4400), calledAt(began, { step: 'write-answer', from: 5000, ms: 9000 })] })
    case 'many': {
      // a letter in a hundred steps, each asked ten times
      const events = Array.from({ length: 1000 }, (_, n): Told[] => [
        calledAt(began, { step: n % 2 === 0 ? `read-letter/${n + 1}` : `write-answer/${n + 1}`, from: n * 100, ms: 60, firstWord: 20, words: 5, thinking: n % 3 === 0 ? null : n, usd: '0.0001', thinkingUsd: '0.00001' }),
        ...askedAt(n * 100 + 60, n * 100 + 95, `look-${n % 150}`, 'get-invoice', 'read', `look-${n % 150}/${n}`),
      ]).flat()
      return told({ startedMs: 0, endMs: 100_000, events })
    }
    case 'inside': {
      const runId = await told({ events: [...stepAt(100, 4500, 'read-letter', 'agent'), read, ...stepAt(4500, 14_000, 'invoice', 'workflow')] })
      await timedRun(program, owner, { area, caseKey: `${caseKey} inside`, release, began: new Date(began.getTime() + 4500), endMs: 9000, inside: { runId, step: 'invoice' }, events: [calledAt(new Date(began.getTime() + 4500), { step: 'read-letter', from: 100, ms: 8000 })] })
      return runId
    }
    case 'open': {
      const since = new Date(Date.now() - 20_000)
      return timedRun(program, owner, { area, caseKey, release, began: since, startedMs: 100, endMs: null, events: [[100, { type: 'step.started', v: 1, step: 'read-letter', kind: 'agent' }], calledAt(since, { step: 'read-letter', from: 100, ms: 4400 }), ...askedAt(4500, 4950, 'invoice', 'get-invoice').slice(0, 1)] })
    }
    case 'cut':
      return told({
        result: 'canceled',
        events: [
          ...stepAt(100, 4500, 'read-letter', 'agent'), read,
          ...stepAt(4500, 14_100, 'write-answer', 'agent', 'canceled'),
          calledAt(began, { step: 'write-answer', from: 4500, ms: 9500, words: 61, input: 2611, cached: null, output: 96, thinking: null, usd: '0.0061', estimated: true, stopped: null, failure: 'canceled' }),
          [14_050, { ...calledBefore('read-letter', 0)[1], failure: 'canceled', costUsd: '0.0104', usage: { input: 2104, output: 4096, cacheRead: 0, cacheWrite: 0, estimated: true } } as ModelCalled],
        ],
      })
    case 'again': {
      const refused = (from: number) => calledAt(began, { step: 'write-answer', from, ms: 50, firstWord: null, input: 0, cached: 0, output: 0, thinking: null, usd: '0', stopped: null, failure: 'rate_limited' })
      return told({ events: [...stepAt(100, 4500, 'read-letter', 'agent'), read, ...stepAt(4500, 14_200, 'write-answer', 'agent'), refused(4500), refused(7550), calledAt(began, { step: 'write-answer', from: 12_600, ms: 1600 })] })
    }
    case 'thought':
      return told({ events: [...stepAt(100, 4500, 'read-letter', 'agent'), read, [4500, { type: 'model.thought', v: 1, step: 'read-letter', role: 'main', text: 'The customer names INV-1.\nThe amount fits.', isCut: true }]] })
  }
}
