/**
 * RPL-5: rehearsing and running a switch-over (docs/specs/switch-over.md). A run follows its own copy of the plan, so a
 * rehearsal never changes the plan and a change of the plan never changes a run.
 *
 * - Every button writes one entry of the log, under the lock of the run's row; where each step stands is worked out from
 *   the entries (`runOf`). A button whose effect is there already writes nothing and answers the run as it is: two people
 *   who press Done at once leave one entry.
 * - Who edits the project's documents may press every button but a decision's. The owner and the deputy of a step press
 *   those of their step, whatever their role. A decision is taken by its owner or deputy only.
 * - A step begins when everything it waits for is over, or with an exception that says why. No exception passes a decision
 *   that is not taken, or was no. After a point of no return began, nobody goes back.
 * - A run ends when every step is over or taken back, or somebody stops it with a reason. From then on two triggers of the
 *   database keep it as it is. The record of a real run becomes a document of the project that nobody can change.
 */
import type { OrgTx } from '@nexgile/db'
import { CUTOVER_LIMITS, type CutoverActionBody, type CutoverRun, type CutoverRunKind } from '@nexgile/platform-client'
import { forecastOf, openBefore, runOf, toUndo, waitsForAll, type CutoverEntryLike, type CutoverPlanLike, type CutoverRunState } from '@nexgile/spec-model/cutover'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { effectiveRole, findLiveProject, refuseReadOnly } from '../authz.ts'
import { peopleOf } from '../parity/reads.ts'
import { limitReached, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { accountsOf, invalid, openPlan, personJson, refused, stepJson } from './plans.ts'
import { writeRecord } from './record.ts'
import { asPlan, endRun, insertEntry, insertRun, readEntries, readRecord, readRun, readRuns, setRunDocument, type EntryRow, type RunRow, type StepRow } from './store.ts'

const forModel = (entries: readonly EntryRow[]): CutoverEntryLike[] => entries.map((e) => ({ kind: e.kind, step: e.step, at: e.at.getTime(), condition: e.condition }))

/** Whether `userId` is the owner or the deputy of the step. */
const names = (s: StepRow, userId: string): boolean => [s.owner, s.deputy].some((w) => w !== null && 'userId' in w && w.userId === userId)

export async function startRun(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, kind: CutoverRunKind): Promise<string> {
  const { plan, steps, at } = await openPlan(tx, ctx, projectId, planId)
  const runs = await readRuns(tx, [plan.id])
  const going = runs.find((r) => r.endedAt === null)
  if (going) throw refused('cutover_running', 'A run of the plan is going on.', { runId: going.id })
  if (steps.length === 0) throw refused('cutover_no_steps', 'The plan has no steps.')
  const project = await findLiveProject(tx, projectId)
  const undecided: string[] = []
  for (const s of steps.filter((s) => s.kind === 'decision')) {
    const people = accountsOf([s])
    const roles = await Promise.all(people.map((userId) => effectiveRole(tx, { userId }, project!)))
    if (roles.every((role) => role === null)) undecided.push(s.id)
  }
  if (undecided.length > 0) throw refused('cutover_no_decider', 'Each decision needs a person with a role on this project who takes it.', { steps: undecided })
  if (runs.length >= CUTOVER_LIMITS.runs) throw limitReached(ctx, 'cutover_runs', CUTOVER_LIMITS.runs)
  const { name, timeZone, startsAt, endsAt, contacts } = plan
  const run = { id: Bun.randomUUIDv7(), planId: plan.id, projectId, kind, plan: { name, timeZone, startsAt, endsAt, contacts, steps }, startedAt: at, startedBy: actor.userId }
  await insertRun(tx, run)
  await said(tx, ctx, actor, run, 'specs.cutover.run_started', { project_id: projectId, run_id: run.id, kind, steps: steps.length })
  return run.id
}

async function said<V extends 'specs.cutover.run_started' | 'specs.cutover.entered' | 'specs.cutover.run_ended'>(
  tx: OrgTx,
  ctx: SpecsContext,
  actor: SpecsChangeActor,
  run: Pick<RunRow, 'planId' | 'projectId'>,
  verb: V,
  data: Parameters<typeof recordSpecsEvent<V>>[2]['data'],
): Promise<void> {
  await recordSpecsEvent(tx, ctx, { projectId: run.projectId, verb, objectType: 'cutover_plan', objectId: run.planId, ...eventActor(actor), data, meta: actor.meta })
}

export async function runJson(tx: OrgTx, run: RunRow, viewer: { userId: string; enabled: boolean; mayRun: boolean }, now: Date): Promise<CutoverRun> {
  const entries = await readEntries(tx, run.id)
  const { steps, ...plan } = run.plan
  const people = await peopleOf(tx, [run.startedBy, ...accountsOf(steps), ...entries.map((e) => e.by)])
  return {
    id: run.id,
    planId: run.planId,
    kind: run.kind,
    plan: { ...plan, steps: steps.map((s) => stepJson(s, people)) },
    startedAt: run.startedAt.toISOString(),
    startedBy: personJson(people, run.startedBy),
    endedAt: run.endedAt?.toISOString() ?? null,
    outcome: run.outcome,
    entries: entries.map((e) => ({ n: e.n, at: e.at.toISOString(), by: personJson(people, e.by), kind: e.kind, stepId: e.step, condition: e.condition, text: e.text, open: e.open })),
    now: now.toISOString(),
    enabled: viewer.enabled,
    mayRun: viewer.mayRun,
    mine: steps.filter((s) => names(s, viewer.userId)).map((s) => s.id),
    document: await readRecord(tx, run.documentId),
  }
}

/** What a button writes; null: what it asks for is there already. */
type Written = Pick<EntryRow, 'kind'> & Partial<Pick<EntryRow, 'step' | 'condition' | 'text' | 'open'>>

const doesNotFit = (state: string) => refused('cutover_state', 'The step does not stand where this button leads on.', { state })

/** What `body` writes into the log of a run that stands at `state`, or a refusal. */
export function entryFor(steps: readonly StepRow[], plan: CutoverPlanLike, state: CutoverRunState, entries: readonly EntryRow[], by: string, body: CutoverActionBody): Written | null {
  const last = entries.at(-1)
  if (body.action === 'note') {
    const step = body.stepId === undefined ? null : steps.find((s) => s.id === body.stepId!.toLowerCase())
    if (step === undefined) throw new ApiError('not_found', 'The run has no such step.')
    // a second press on the same button, not a second note
    const again = last?.kind === 'note' && last.by === by && last.text === body.text && last.step === (step?.id ?? null)
    return again ? null : { kind: 'note', step: step?.id ?? null, text: body.text }
  }
  if (body.action === 'go_back') {
    if (state.phase === 'going_back') return null
    if (state.passed) throw refused('cutover_passed', 'The run is past the point of no return.', { steps: [state.passed] })
    return { kind: 'going_back', text: body.text }
  }
  if (body.action === 'stop') return { kind: 'stopped', text: body.text }
  if (body.action === 'finish') {
    const open = state.phase === 'going_back' ? toUndo(plan.steps, state).filter((s) => state.steps.get(s.id)!.undoneAt === null) : steps.filter((s) => state.steps.get(s.id)!.state !== 'done')
    if (open.length > 0) throw refused('cutover_not_done', 'Not every step is over.', { steps: open.map((s) => s.id) })
    return { kind: 'finished' }
  }

  const step = steps.find((s) => s.id === body.stepId.toLowerCase())
  if (!step) throw new ApiError('not_found', 'The run has no such step.')
  const now = state.steps.get(step.id)!
  if (body.action === 'undone') {
    if (state.phase !== 'going_back' || !toUndo(plan.steps, state).some((s) => s.id === step.id)) throw doesNotFit(now.state)
    return now.undoneAt === null ? { kind: 'undone', step: step.id } : null
  }
  if (state.phase === 'going_back') throw refused('cutover_going_back', 'The run is going back.')
  const decision = step.kind === 'decision'

  switch (body.action) {
    case 'start': {
      if (decision) throw doesNotFit(now.state)
      if (now.state !== 'waiting') return null
      const open = openBefore(step, state)
      const before = waitsForAll(steps, step.id)
      const undecided = steps.filter((s) => s.kind === 'decision' && before.has(s.id) && state.steps.get(s.id)!.state !== 'done')
      if (undecided.length > 0) throw refused('cutover_not_decided', 'It waits for a decision to go on.', { steps: undecided.map((s) => s.id) })
      if (open.length > 0 && body.exception === undefined) throw refused('cutover_waits', 'It waits for steps that are not over. Say why it begins all the same.', { steps: open })
      return { kind: 'started', step: step.id, ...(open.length > 0 ? { text: body.exception!, open } : {}) }
    }
    case 'done':
      if (now.state === 'done') return null
      if (decision || now.state === 'waiting') throw doesNotFit(now.state)
      return { kind: 'done', step: step.id }
    case 'problem': {
      if (now.state !== 'running' && now.state !== 'problem') throw doesNotFit(now.state)
      const before = entries.findLast((e) => e.step === step.id && e.kind === 'problem')
      return now.state === 'problem' && before?.text === body.text ? null : { kind: 'problem', step: step.id, text: body.text }
    }
    case 'solved':
      if (now.state === 'running') return null
      if (now.state !== 'problem') throw doesNotFit(now.state)
      return { kind: 'solved', step: step.id, text: body.text ?? null }
    case 'reopen': {
      // two people who take the same button back take it back once
      if (now.state !== body.from) return null
      if (step.kind === 'no_return') throw refused('cutover_passed', 'The run is past the point of no return.', { steps: [step.id] })
      const begun = steps.filter((s) => s.waitsFor.includes(step.id) && state.steps.get(s.id)!.startedAt !== null).map((s) => s.id)
      if (begun.length > 0) throw refused('cutover_later_begun', 'A step that waits for it has begun.', { steps: begun })
      return { kind: 'reopened', step: step.id }
    }
    case 'tick':
      if (!decision || now.state === 'done') throw doesNotFit(now.state)
      if (body.condition >= step.conditions.length) throw invalid('body.condition', 'is not a condition of the step')
      return now.ticked.includes(body.condition) === body.on ? null : { kind: body.on ? 'ticked' : 'unticked', step: step.id, condition: body.condition }
    case 'decide': {
      if (!decision) throw doesNotFit(now.state)
      if (now.state === (body.go ? 'done' : 'no_go')) return null
      if (now.state === 'done') throw doesNotFit(now.state)
      const open = openBefore(step, state)
      if (open.length > 0) throw refused('cutover_waits', 'The decision waits for steps that are not over.', { steps: open })
      const missing = step.conditions.flatMap((_, n) => (now.ticked.includes(n) ? [] : [n]))
      if (body.go && missing.length > 0) throw refused('cutover_conditions', 'Not every condition is ticked.', { conditions: missing })
      return { kind: body.go ? 'go' : 'no_go', step: step.id, text: body.text ?? null }
    }
  }
}

/** Whether the person may press this button, for one who does not edit the project's documents. */
function mayPress(steps: readonly StepRow[], userId: string, body: CutoverActionBody): boolean {
  // whoever decides whether it goes on may also say that it goes back
  if (body.action === 'go_back') return steps.some((s) => s.kind === 'decision' && names(s, userId))
  if (!('stepId' in body) || body.stepId === undefined) return false
  const step = steps.find((s) => s.id === body.stepId!.toLowerCase())
  return step !== undefined && names(step, userId)
}

const ENDS: ReadonlySet<EntryRow['kind']> = new Set(['finished', 'stopped'])

export async function act(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, mayRun: boolean, projectId: string, planId: string, runId: string, body: CutoverActionBody): Promise<void> {
  const run = await readRun(tx, projectId, planId, runId, { lock: true })
  if (!run) throw new ApiError('not_found')
  await refuseReadOnly(tx, projectId)
  const { steps } = run.plan
  if (!mayRun && !mayPress(steps, actor.userId, body)) throw new ApiError('forbidden')
  const step = 'stepId' in body && body.stepId !== undefined ? steps.find((s) => s.id === body.stepId!.toLowerCase()) : undefined
  // ticking says that a condition holds; the decision itself, and taking it back, is its people's alone
  if (step?.kind === 'decision' && (body.action === 'decide' || body.action === 'reopen') && !names(step, actor.userId)) throw new ApiError('forbidden', 'Only the person named for the decision, or their deputy, takes it.')
  if (run.endedAt) {
    if (body.action === 'finish' || body.action === 'stop') return
    throw refused('cutover_ended', 'The run is over. Its record cannot be changed.')
  }
  const entries = await readEntries(tx, run.id)
  const plan = asPlan(run.plan, steps)
  const written = entryFor(steps, plan, runOf(plan.steps, forModel(entries)), entries, actor.userId, body)
  if (!written) return
  const ends = ENDS.has(written.kind)
  if (entries.length >= CUTOVER_LIMITS.entries && !ends && written.kind !== 'going_back' && written.kind !== 'undone') throw limitReached(ctx, 'cutover_entries', CUTOVER_LIMITS.entries)
  // the log goes forward, also when the server's clock was set back
  const at = new Date(Math.max(ctx.now(), entries.at(-1)?.at.getTime() ?? run.startedAt.getTime()))
  const entry: EntryRow = { n: entries.length + 1, at, by: actor.userId, step: null, condition: null, text: null, open: [], ...written }
  await insertEntry(tx, run.id, entry)
  if (!ends) {
    await said(tx, ctx, actor, run, 'specs.cutover.entered', { project_id: projectId, run_id: run.id, kind: run.kind, entry: entry.kind })
    return
  }
  const all = [...entries, entry]
  const state = runOf(plan.steps, forModel(all))
  const outcome = state.outcome!
  const lateMinutes = outcome === 'done' ? forecastOf(plan, state, { startedAt: run.startedAt.getTime(), rehearsal: run.kind === 'rehearsal', now: at.getTime() }).behind : null
  await endRun(tx, run.id, { at, outcome, lateMinutes })
  if (run.kind === 'real') {
    const ended = await runJson(tx, { ...run, endedAt: at, outcome, lateMinutes }, { userId: actor.userId, enabled: true, mayRun }, at)
    const document = await writeRecord(tx, ctx, actor, projectId, ended)
    if (document) await setRunDocument(tx, run.id, document)
  }
  await said(tx, ctx, actor, run, 'specs.cutover.run_ended', { project_id: projectId, run_id: run.id, kind: run.kind, outcome, entries: all.length, ...(lateMinutes === null ? {} : { late_minutes: lateMinutes }) })
}
