/**
 * Runs of a small refund and of a list with rounds, at times that a test can name (#2048): what the pages show that draw a run on its workflow and
 * set two of them beside each other. No engine has done them. That a picture shows what the interpreter writes is tested with its own records.
 */
import type { Json, JsonObject, RunEvent } from '@nexgile/agent-runtime/contracts'
import { StoredRunRecord } from '@nexgile/agent-runtime/record'
import { addRun, getRelease, moveRun, startStep, takeCase } from '@nexgile/agent-runtime/store'
import type { SQL } from 'bun'
import type { Program } from '../program.ts'
import { installedRelease } from './installed-release.ts'

/** One time that a step was done, with the steps inside of it. */
export interface ToldStep {
  /** Its id, with the round of each loop around it: `check/3`. */
  key: string
  kind: string
  ms?: number
  /** What it was given. */
  input?: Json
  output?: Json
  result?: 'done' | 'failed' | 'skipped' | 'canceled'
  problem?: { code: string; message: string }
  /** It asked this read or action. */
  asks?: string
  /** Why each try before the last one failed, and how long it took. */
  failed?: Array<{ code: string; message: string; ms: number }>
  /** Each call of a model. */
  calls?: Array<{ model?: string; input: number; output: number; usd: string }>
  /** It waits for this role, for ever. */
  waitsFor?: string
  inside?: ToldStep[]
  /** It has not ended. */
  isOpen?: boolean
}

export interface ToldRun {
  area: string
  caseKey: string
  release: { id: string; package: string }
  workflow: string
  input?: JsonObject
  steps: ToldStep[]
  /** Null: it goes on. */
  end?: 'done' | 'failed' | null
  /** When it began. */
  at?: Date
}

/** The events of a step, each with the milliseconds that went by before it. */
function eventsOf({ key, kind, ms = 0, input = {}, output = null, result = 'done', problem, asks, failed = [], calls = [], waitsFor, inside = [], isOpen = waitsFor !== undefined }: ToldStep): Array<[number, RunEvent]> {
  const requestKey = `${key}/1`
  const own = Math.max(0, ms - failed.reduce((sum, one) => sum + one.ms, 0))
  const tool = { kind: kind === 'action' ? 'action' : 'read', id: asks ?? '' } as const
  return [
    [0, { type: 'step.started', v: 1, step: key, kind }],
    ...calls.map(({ model = 'made-up', input: read, output: wrote, usd }): [number, RunEvent] => [ms / (calls.length + 1), { type: 'model.called', v: 1, step: key, role: 'main', model: { connection: 'own', model, version: null }, usage: { input: read, output: wrote, cacheRead: 0, cacheWrite: 0, estimated: false }, costUsd: usd, failure: null }]),
    ...(asks ? [[0, { type: 'action.asked', v: 1, requestKey, step: key, tool, agentId: null, forPerson: null, input: input as JsonObject, undoes: null }] as [number, RunEvent]] : []),
    ...failed.map(({ code, message, ms: took }): [number, RunEvent] => [took, { type: 'action.failed', v: 1, requestKey, attemptId: `${requestKey}/attempt`, problem: { code, message }, saw: null }]),
    ...(waitsFor ? [[0, { type: 'approval.asked', v: 1, approvalId: `${key}-approval`, requestKey, title: 'Pay back 500.01 EUR', digest: 'c'.repeat(64), role: waitsFor, deadline: '2027-12-31T10:00:00.000Z', askedBy: 'refund-allowed' }] as [number, RunEvent]] : []),
    ...inside.flatMap(eventsOf),
    ...(isOpen
      ? []
      : ([
          ...(asks && result === 'done' ? [[own, { type: 'action.done', v: 1, requestKey, receipt: `R-${key}`, output, allowedBy: [], saw: null }]] : []),
          [(asks && result === 'done') || inside.length > 0 ? 0 : calls.length > 0 ? ms / (calls.length + 1) : own, { type: 'step.finished', v: 1, step: key, result, output, problem: problem ?? null, observationIds: [] }],
        ] as Array<[number, RunEvent]>)),
  ]
}

/** Returns the id of the run. `owner`: of the database, whose clock has not seen how long the run has worked. */
export async function toldRun(program: Program, owner: SQL, { area, caseKey, release, workflow, input = {}, steps, end = 'done', at: began = new Date(Date.now() - 3_600_000) }: ToldRun): Promise<string> {
  const { store, settings } = program.runtime
  const [runId, startedBy] = [Bun.randomUUIDv7(), { kind: 'event', id: 'from-mailbox' } as const]
  let at = began
  const { caseId, digest } = await store.inArea(area, async (tx) => {
    const { caseId } = await takeCase(tx, { package: release.package, workflow, key: caseKey, caseId: Bun.randomUUIDv7(), runId, until: at, at })
    await addRun(tx, { id: runId, caseId, releaseId: release.id, package: release.package, workflow, state: 'running', startedBy, input: { inline: input }, at })
    return { caseId, digest: (await getRelease(tx, release.id))!.digest }
  })
  const record = new StoredRunRecord({ store, clock: { now: () => at }, keys: settings.encryptionKeys })
  const events: Array<[number, RunEvent]> = [[0, { type: 'run.started', v: 1, workflow, startedBy, input }], ...steps.flatMap(eventsOf)]
  const all = steps.flatMap(function inside(one): ToldStep[] { return [one, ...(one.inside ?? []).flatMap(inside)] })
  const failed = steps.find(({ result }) => result === 'failed')
  const usd = steps.flatMap(({ calls = [] }) => calls).reduce((sum, one) => sum + Number(one.usd), 0)
  if (end) events.push([0, { type: 'run.finished', v: 1, result: end, output: null, problem: end === 'failed' ? (failed?.problem ?? null) : null, costUsd: usd.toFixed(3) }])
  for (const [number, [after, event]] of events.entries()) {
    at = new Date(at.getTime() + after)
    const actor = event.type === 'model.called' ? { kind: 'agent' as const, id: 'letter-reader' } : { kind: 'workflow' as const, id: workflow }
    await record.append({ scope: { areaId: area, runId, caseId, releaseDigest: digest }, eventKey: event.type === 'action.asked' ? `${event.requestKey}/asked` : `event ${number}`, actor, event })
  }
  await store.inArea(area, async (tx) => {
    // only a step that was given something: a page asks for it one by one
    for (const { key, kind, input: given } of all) if (given !== undefined) await startStep(tx, { runId, key, step: key.split('/')[0]!, kind, input: { inline: given }, at: began })
    if (end) await moveRun(tx, runId, { from: ['running'], to: end, at, ...(end === 'done' ? { output: { inline: null } } : { error: { ...(failed?.problem ?? { code: 'step_failed', message: 'It failed.' }), step: failed?.key ?? '' } }) })
    else if (all.some(({ waitsFor }) => waitsFor)) await moveRun(tx, runId, { from: ['running'], to: 'waiting', at })
  })
  await owner`update run_facts set worked_ms = ${at.getTime() - began.getTime()} where area_id = ${area} and run_id = ${runId}`
  return runId
}

const refund = (invoiceId: string, amount: string) => ({ invoiceId, amount })
const slowly = (ms: number) => ({ code: 'timeout', message: `ledgerly did not answer within ${ms / 1000} seconds.`, ms })

/**
 * Three runs of "Refund a customer": `slow` of the release 1.8.0, whose lookup was slow, whose model was asked twice and which waits for a yes;
 * `quick` of 1.7.2, which is done; and `broken`, whose refund could not be booked. The newer release has one step more, `thanks`.
 */
export async function refundsToCompare(program: Program, owner: SQL, area: string): Promise<Record<'slow' | 'quick' | 'broken', string>> {
  const older = { id: await installedRelease(program, { version: '1.7.2' }, area), package: 'refund' }
  const newer = {
    id: await installedRelease(program, { version: '1.8.0', change: { 'workflows/refund.yaml': ['          - id: booked\n', '          - id: thanks\n            title: Write a thank-you\n            kind: data\n            results: { text: "${input.invoiceId}" }\n          - id: booked\n'] } }, area),
    package: 'refund',
  }
  const input = (invoiceId: string) => ({ invoiceId, letter: 'I want my money back.' })
  const slow = await toldRun(program, owner, {
    area, caseKey: 'letter-106', release: newer, workflow: 'refund', input: input('inv-1012'), end: null,
    steps: [
      { key: 'read-letter', kind: 'agent', ms: 3100, input: input('inv-1012'), output: { ...refund('inv-1012', '500.01'), reason: 'one box too many' }, calls: [{ input: 700, output: 60, usd: '0.021' }, { input: 400, output: 44, usd: '0.02' }] },
      { key: 'invoice', kind: 'read', asks: 'get-invoice', ms: 11_200, input: { invoiceId: 'inv-1012' }, output: { status: 'paid', total: '900.00' }, failed: [slowly(5000), slowly(5000)] },
      { key: 'decide', kind: 'rule', ms: 4, input: { amount: '500.01', status: 'paid' }, output: { allowed: true, approval: true, reason: 'Over the limit of 500: a person is asked.' } },
      { key: 'allowed', kind: 'choose', isOpen: true, inside: [{ key: 'book', kind: 'action', asks: 'book-refund', input: refund('inv-1012', '500.01'), waitsFor: 'finance-lead' }] },
    ],
  })
  const quick = await toldRun(program, owner, {
    area, caseKey: 'letter-104', release: older, workflow: 'refund', input: input('inv-1001'), at: new Date(Date.now() - 86_400_000),
    steps: [
      { key: 'read-letter', kind: 'agent', ms: 2800, input: input('inv-1001'), output: { ...refund('inv-1001', '480.00'), reason: 'never came' }, calls: [{ input: 1100, output: 80, usd: '0.029' }] },
      { key: 'invoice', kind: 'read', asks: 'get-invoice', ms: 100, input: { invoiceId: 'inv-1001' }, output: { status: 'paid', total: '480.00' } },
      { key: 'decide', kind: 'rule', ms: 4, input: { amount: '480.00', status: 'paid' }, output: { allowed: true, approval: false, reason: 'Allowed.' } },
      { key: 'allowed', kind: 'choose', inside: [{ key: 'book', kind: 'action', asks: 'book-refund', ms: 100, input: refund('inv-1001', '480.00'), output: { refundId: 'R-7' } }, { key: 'booked', kind: 'end', ms: 2 }] },
    ],
  })
  const problem = { code: 'server_error', message: 'ledgerly answered with a failure of its own (HTTP 503).' }
  const broken = await toldRun(program, owner, {
    area, caseKey: 'letter-097', release: newer, workflow: 'refund', input: input('inv-1005'), end: 'failed',
    steps: [
      { key: 'read-letter', kind: 'agent', ms: 3100, input: input('inv-1005'), output: { ...refund('inv-1005', '1999.99'), reason: 'never came' }, calls: [{ input: 1000, output: 90, usd: '0.03' }] },
      { key: 'invoice', kind: 'read', asks: 'get-invoice', ms: 27_900, input: { invoiceId: 'inv-1005' }, output: { status: 'paid' }, failed: [slowly(10_000), slowly(10_000)] },
      { key: 'decide', kind: 'rule', ms: 3, input: { amount: '1999.99', status: 'paid' }, output: { allowed: true, approval: false } },
      { key: 'allowed', kind: 'choose', result: 'failed', problem, inside: [{ key: 'book', kind: 'action', asks: 'book-refund', ms: 900, input: refund('inv-1005', '1999.99'), result: 'failed', problem, failed: [{ ...problem, ms: 300 }, { ...problem, ms: 300 }, { ...problem, ms: 300 }] }] },
    ],
  })
  return { slow, quick, broken }
}

/**
 * A run of "Go through a list", whose loop has so many rounds with two steps each, and which has so many steps after it. In the round `fails` its
 * second step failed at the first try, and in `isOpen` it is still at work in the last round. `title`: of the loop and of what comes after it.
 */
export async function runWithRounds(program: Program, owner: SQL, { area, rounds, steps = 1, fails = 2, isOpen = false, caseKey = 'list-1', title }: { area: string; rounds: number; steps?: number; fails?: number; isOpen?: boolean; caseKey?: string; title?: string }): Promise<string> {
  const after = Array.from({ length: steps }, (_, index) => `count-${index + 1}`)
  const workflow = `id: go-through
title: Go through a list
time_zone: Europe/Berlin
case: { key: "\${input.list}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { list: { type: string }, lines: { type: array, items: { type: object, properties: { invoiceId: { type: string } } } } } }
steps:
  - id: each-line
    title: ${JSON.stringify(title ?? 'For each line')}
    kind: each
    items: \${input.lines}
    at_once: 1
    max: 1000
    steps:
      - { id: look, title: Look at the invoice, kind: read, read: get-invoice, with: { invoiceId: "\${item.invoiceId}" } }
      - { id: keep, title: Keep its state, kind: data, results: { status: "\${steps.look.output.status}" } }
    output: { status: "\${steps.keep.output.status}" }
${after.map((id, index) => `  - { id: ${id}, title: ${JSON.stringify(title ?? `Count ${index + 1}`)}, kind: data, results: { list: "\${input.list}" } }`).join('\n')}
output: {}
deadline: 10d
`
  const release = { id: await installedRelease(program, { version: `2.${title ? 1 : 0}.${rounds}${steps}`, add: { 'workflows/go-through.yaml': workflow, 'policies/go-through.cedar': 'permit (principal == Workflow::"go-through", action == Action::"get-invoice", resource);\n' } }, area), package: 'refund' }
  const round = (number: number): ToldStep[] => [
    { key: `look/${number}`, kind: 'read', asks: 'get-invoice', ms: 20 + number, output: { status: number % 2 ? 'paid' : 'open' }, ...(number <= 3 && { input: { invoiceId: `inv-${number}` } }), ...(number === fails && { failed: [{ code: 'server_error', message: 'ledgerly answered with a failure of its own (HTTP 502).', ms: 10 }] }) },
    { key: `keep/${number}`, kind: 'data', ms: 1, output: { status: number % 2 ? 'paid' : 'open' }, isOpen: isOpen && number === rounds },
  ]
  return toldRun(program, owner, {
    area, caseKey, release, workflow: 'go-through', input: { list: caseKey }, end: isOpen ? null : 'done',
    steps: [{ key: 'each-line', kind: 'each', isOpen, inside: Array.from({ length: rounds }, (_, index) => round(index + 1)).flat() }, ...(isOpen ? [] : after.map((id): ToldStep => ({ key: id, kind: 'data', ms: 1, output: { list: caseKey } })))],
  })
}
