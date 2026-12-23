/**
 * RPL-5: what the switch-over page works out for itself (docs/specs/switch-over.md): its address, what does not fit in a
 * plan as sentences, which buttons fit where a step of a run stands, and the sentences for what the API refuses. No React.
 */
import { CUTOVER_LIMITS, type CutoverEntryKind, type CutoverKind, type CutoverOutcome, type CutoverPerson, type CutoverPlan, type CutoverRefusal, type CutoverRun, type CutoverStep } from '@nexgile/platform-client'
import { openBefore, runOf, toUndo, waitsForAll, type CutoverFinding, type CutoverPlanLike, type CutoverRunState, type CutoverStepState } from '@nexgile/spec-model/cutover'
import { codeOf, detailsOf, invalidFields, reasonOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

// ---- the address ----

export interface CutoverQuery {
  plan: string | null
  run: string | null
  /** The parity plan a new plan belongs to, when the page was opened from there. */
  parity: string | null
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const idOf = (value: string | null) => (value && UUID.test(value) ? value.toLowerCase() : null)

export function readCutoverQuery(search: string): CutoverQuery {
  const params = new URLSearchParams(search)
  const plan = idOf(params.get('plan'))
  return { plan, run: plan && idOf(params.get('run')), parity: idOf(params.get('parity')) }
}

/** The query of the page's address; what is not this page's (`?chat=`) stays. */
export function cutoverSearch(q: Partial<CutoverQuery>, search = ''): string {
  const params = new URLSearchParams(search)
  for (const [name, value] of Object.entries({ plan: q.plan, run: q.run, parity: q.parity })) {
    if (value) params.set(name, value)
    else params.delete(name)
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

// ---- words ----

export const KIND_KEYS = {
  work: 'specs.cutover.kind.work',
  check: 'specs.cutover.kind.check',
  decision: 'specs.cutover.kind.decision',
  no_return: 'specs.cutover.kind.noReturn',
} as const satisfies Record<CutoverKind, string>

export const KIND_HINT_KEYS = {
  work: 'specs.cutover.kind.workHint',
  check: 'specs.cutover.kind.checkHint',
  decision: 'specs.cutover.kind.decisionHint',
  no_return: 'specs.cutover.kind.noReturnHint',
} as const satisfies Record<CutoverKind, string>

export const STATE_KEYS = {
  waiting: 'specs.cutover.state.waiting',
  running: 'specs.cutover.state.running',
  problem: 'specs.cutover.state.problem',
  done: 'specs.cutover.state.done',
  no_go: 'specs.cutover.state.noGo',
} as const satisfies Record<CutoverStepState, string>

export const OUTCOME_KEYS = {
  done: 'specs.cutover.outcome.done',
  went_back: 'specs.cutover.outcome.wentBack',
  stopped: 'specs.cutover.outcome.stopped',
} as const satisfies Record<CutoverOutcome, string>

export const ENTRY_KEYS = {
  started: 'specs.cutover.entry.started',
  done: 'specs.cutover.entry.done',
  problem: 'specs.cutover.entry.problem',
  solved: 'specs.cutover.entry.solved',
  reopened: 'specs.cutover.entry.reopened',
  ticked: 'specs.cutover.entry.ticked',
  unticked: 'specs.cutover.entry.unticked',
  go: 'specs.cutover.entry.go',
  no_go: 'specs.cutover.entry.noGo',
  note: 'specs.cutover.entry.note',
  going_back: 'specs.cutover.entry.goingBack',
  undone: 'specs.cutover.entry.undone',
  finished: 'specs.cutover.entry.finished',
  stopped: 'specs.cutover.entry.stopped',
} as const satisfies Record<CutoverEntryKind, string>

/** The sentences of what does not fit in a plan. One about several steps names them all. */
const FINDING_KEYS = {
  window: 'specs.cutover.finding.window',
  start_missed: 'specs.cutover.finding.startMissed',
  skipped: 'specs.cutover.finding.skipped',
  twice: 'specs.cutover.finding.twice',
  no_owner: 'specs.cutover.finding.noOwner',
  no_undo: 'specs.cutover.finding.noUndo',
  no_conditions: 'specs.cutover.finding.noConditions',
  no_decision: 'specs.cutover.finding.noDecision',
} as const satisfies Record<CutoverFinding['kind'], string>
const WINDOW_CLOCK_KEYS = {
  skipped: { start: 'specs.cutover.finding.startSkipped', end: 'specs.cutover.finding.endSkipped' },
  twice: { start: 'specs.cutover.finding.startTwice', end: 'specs.cutover.finding.endTwice' },
} as const

export interface FindingLine {
  kind: CutoverFinding['kind']
  key: string
  /** The steps it is about; none: the plan itself. */
  steps: string[]
  minutes: number | null
}

/** The findings as lines: those of one kind that differ only in their step are one line. */
export function findingLines(findings: readonly CutoverFinding[]): FindingLine[] {
  const lines: FindingLine[] = []
  for (const f of findings) {
    const step = 'step' in f ? f.step : null
    const minutes = 'minutes' in f ? f.minutes : null
    const key = (f.kind === 'skipped' || f.kind === 'twice') && step === null ? WINDOW_CLOCK_KEYS[f.kind][f.at] : FINDING_KEYS[f.kind]
    const same = step !== null && minutes === null ? lines.find((l) => l.key === key) : undefined
    if (same) same.steps.push(step!)
    else lines.push({ kind: f.kind, key, steps: step === null ? [] : [step], minutes })
  }
  return lines
}

/** A length as somebody types it: minutes (`90`), or hours and minutes (`1:30`); null when it is neither. */
export function minutesOf(typed: string): number | null {
  const [, hours, minutes] = /^\s*(?:(\d{1,3}):(?=[0-5]\d\s*$))?(\d{1,5})\s*$/.exec(typed) ?? []
  if (minutes === undefined) return null
  const all = Number(hours ?? 0) * 60 + Number(minutes)
  return all <= CUTOVER_LIMITS.stepMinutes ? all : null
}

// ---- a plan and a run as the model reads them ----

type PlanWords = Pick<CutoverPlan, 'timeZone' | 'startsAt' | 'endsAt'> & { steps: readonly CutoverStep[] }
export const modelOf = (plan: PlanWords): CutoverPlanLike => ({
  timeZone: plan.timeZone,
  startsAt: plan.startsAt,
  endsAt: plan.endsAt,
  steps: plan.steps.map((s) => ({ id: s.id, kind: s.kind, startsAt: s.startsAt, minutes: s.minutes, waitsFor: s.waitsFor, owned: s.owner !== null, undo: s.undo !== null, conditions: s.conditions.length })),
})
export const stateOf = (run: Pick<CutoverRun, 'plan' | 'entries'>): CutoverRunState => runOf(run.plan.steps, run.entries.map((e) => ({ kind: e.kind, step: e.stepId, at: Date.parse(e.at), condition: e.condition })))

// ---- which buttons fit ----

export type StepButton = 'start' | 'start_anyway' | 'done' | 'problem' | 'solved' | 'go' | 'no_go' | 'undone' | 'reopen'
/** Why a step cannot begin, or a decision not be taken: the steps it waits for, a decision, conditions nobody ticked. */
export type Closed = { why: 'steps' | 'decision'; steps: string[] } | { why: 'conditions'; missing: number }

export interface StepNow {
  /** Where the page lists it: what somebody does now, what comes later, what is over. */
  place: 'now' | 'later' | 'over'
  buttons: StepButton[]
  closed: Closed | null
  /** Whether the person may tick the conditions of this decision. */
  ticks: boolean
}

type Viewer = Pick<CutoverRun, 'enabled' | 'mayRun' | 'mine'>

/** Where a step of a run stands for the person who looks. The server decides the same again (`runs.ts`). */
export function stepNow(steps: readonly CutoverStep[], state: CutoverRunState, step: CutoverStep, viewer: Viewer): StepNow {
  const is = state.steps.get(step.id)!
  const mine = viewer.mine.includes(step.id)
  const may = viewer.enabled && (viewer.mayRun || mine) && state.phase !== 'ended'
  const nothing = { buttons: [], closed: null, ticks: false }
  if (state.phase === 'going_back') {
    const back = toUndo(modelSteps(steps), state).some((s) => s.id === step.id)
    if (!back) return { place: 'later', ...nothing }
    return { ...nothing, place: is.undoneAt === null ? 'now' : 'over', buttons: may && is.undoneAt === null ? ['undone'] : [] }
  }
  const begun = steps.some((s) => s.waitsFor.includes(step.id) && state.steps.get(s.id)!.startedAt !== null)
  const open = openBefore(step, state)

  if (step.kind === 'decision') {
    if (is.state === 'done') return { ...nothing, place: 'over', buttons: may && mine && !begun ? ['reopen'] : [] }
    const missing = step.conditions.length - is.ticked.length
    const closed: Closed | null = open.length > 0 ? { why: 'steps', steps: open } : missing > 0 ? { why: 'conditions', missing } : null
    return { place: open.length > 0 ? 'later' : 'now', buttons: may && mine && open.length === 0 ? (is.state === 'no_go' ? ['go'] : ['go', 'no_go']) : [], closed, ticks: may }
  }
  switch (is.state) {
    case 'done':
      return { ...nothing, place: 'over', buttons: may && !begun && step.kind !== 'no_return' ? ['reopen'] : [] }
    case 'running':
      return { ...nothing, place: 'now', buttons: may ? ['done', 'problem', ...(step.kind === 'no_return' || begun ? [] : (['reopen'] as const))] : [] }
    case 'problem':
      return { ...nothing, place: 'now', buttons: may ? ['solved', 'done', 'problem'] : [] }
    default: {
      const before = waitsForAll(steps, step.id)
      const undecided = steps.filter((s) => s.kind === 'decision' && before.has(s.id) && state.steps.get(s.id)!.state !== 'done').map((s) => s.id)
      if (undecided.length > 0) return { ...nothing, place: 'later', closed: { why: 'decision', steps: undecided } }
      if (open.length > 0) return { ...nothing, place: 'later', closed: { why: 'steps', steps: open }, buttons: may ? ['start_anyway'] : [] }
      return { ...nothing, place: 'now', buttons: may ? ['start'] : [] }
    }
  }
}
const modelSteps = (steps: readonly CutoverStep[]) => steps.map((s) => ({ id: s.id, kind: s.kind, undo: s.undo !== null }))

/** The steps to undo, the last one that was begun first. */
export const undoList = (steps: readonly CutoverStep[], state: CutoverRunState): CutoverStep[] => {
  const by = new Map(steps.map((s) => [s.id, s]))
  return toUndo(modelSteps(steps), state).map((s) => by.get(s.id)!)
}

export interface RunNow {
  mayGoBack: boolean
  /** The point of no return the run is past. */
  passed: CutoverStep | null
  mayFinish: boolean
  /** Steps that keep the run from its end. */
  left: number
  mayStop: boolean
  mayNote: boolean
}
export function runNow(run: Pick<CutoverRun, 'plan' | 'enabled' | 'mayRun' | 'mine'>, state: CutoverRunState): RunNow {
  const { steps } = run.plan
  const on = run.enabled && state.phase !== 'ended'
  const left = state.phase === 'going_back' ? undoList(steps, state).filter((s) => state.steps.get(s.id)!.undoneAt === null).length : steps.filter((s) => state.steps.get(s.id)!.state !== 'done').length
  const decides = steps.some((s) => s.kind === 'decision' && run.mine.includes(s.id))
  return {
    mayGoBack: on && state.phase === 'running' && state.passed === null && (run.mayRun || decides),
    passed: steps.find((s) => s.id === state.passed) ?? null,
    mayFinish: on && run.mayRun && left === 0,
    left,
    mayStop: on && run.mayRun,
    mayNote: on && run.mayRun,
  }
}

/** Whether two answers name the same person: one with an account by the account, a typed name by itself. */
export const samePerson = (a: CutoverPerson | null, b: CutoverPerson | null): boolean => (a?.userId ?? null) === (b?.userId ?? null) && (a?.userId ? true : (a?.name ?? null) === (b?.name ?? null))

/** The place after which a step stands: '' is the first place. */
export const placeOf = (steps: readonly Pick<CutoverStep, 'id'>[], id: string): string => steps[steps.findIndex((s) => s.id === id) - 1]?.id ?? ''

// ---- what the API refuses ----

/** `stale`: what the page shows is not what is there any more, so it reads it again. */
export type CutoverProblem = SpecsProblem & { stale?: boolean }

const REFUSAL_KEYS = {
  cutover_circle: 'specs.cutover.errors.circle',
  cutover_has_record: 'specs.cutover.errors.hasRecord',
  cutover_no_steps: 'specs.cutover.errors.noSteps',
  cutover_no_decider: 'specs.cutover.errors.noDecider',
  cutover_running: 'specs.cutover.errors.running',
  cutover_ended: 'specs.cutover.errors.ended',
  cutover_waits: 'specs.cutover.errors.waits',
  cutover_not_decided: 'specs.cutover.errors.notDecided',
  cutover_conditions: 'specs.cutover.errors.conditions',
  cutover_passed: 'specs.cutover.errors.passed',
  cutover_going_back: 'specs.cutover.errors.goingBack',
  cutover_not_done: 'specs.cutover.errors.notDone',
  cutover_state: 'specs.cutover.errors.state',
  cutover_later_begun: 'specs.cutover.errors.laterBegun',
  cutover_proposal_gone: 'specs.cutover.errors.proposalGone',
} as const satisfies Record<CutoverRefusal, string>
/** Refusals about the plan as the person sees it; every other one means that somebody else was faster. */
const NOT_STALE: ReadonlySet<string> = new Set(['cutover_circle', 'cutover_has_record', 'cutover_no_steps', 'cutover_no_decider'])

const LIMIT_KEYS: Readonly<Record<string, { key: string; max: number }>> = {
  cutover_plans: { key: 'specs.cutover.errors.tooManyPlans', max: CUTOVER_LIMITS.plans },
  cutover_steps: { key: 'specs.cutover.errors.tooManySteps', max: CUTOVER_LIMITS.steps },
  cutover_runs: { key: 'specs.cutover.errors.tooManyRuns', max: CUTOVER_LIMITS.runs },
  cutover_entries: { key: 'specs.cutover.errors.tooManyEntries', max: CUTOVER_LIMITS.entries },
}

/** While a form was open, somebody else changed one of the fields that this person changes too (`body`), to something else. */
export function bothChanged(was: object, live: object, body: object): boolean {
  const at = (of: object, field: string) => JSON.stringify((of as Record<string, unknown>)[field])
  return Object.keys(body).some((field) => field in was && at(live, field) !== at(was, field) && at(live, field) !== at(body, field))
}

export function cutoverProblem(error: unknown): CutoverProblem {
  const reason = reasonOf(error)
  if (reason && Object.hasOwn(REFUSAL_KEYS, reason)) return { key: REFUSAL_KEYS[reason as CutoverRefusal], ...(NOT_STALE.has(reason) ? {} : { stale: true }) }
  const code = codeOf(error)
  if (code === 'version_conflict') return { key: 'specs.cutover.errors.changed', stale: true }
  if (code === 'limit_reached') {
    const limit = (detailsOf(error) as { limit?: unknown } | null)?.limit
    if (typeof limit === 'string' && Object.hasOwn(LIMIT_KEYS, limit)) return { key: LIMIT_KEYS[limit]!.key, values: { max: LIMIT_KEYS[limit]!.max } }
  }
  if (code === 'validation_failed') {
    const fields = invalidFields(error)
    if (fields.some((f) => f.endsWith('owner') || f.endsWith('deputy'))) return { key: 'specs.cutover.errors.notMember' }
    if (fields.some((f) => f.endsWith('waitsFor') || f.endsWith('after'))) return { key: 'specs.cutover.errors.stepGone', stale: true }
  }
  if (code === 'not_found') return { key: 'specs.cutover.errors.gone', stale: true }
  if (code === 'feature_disabled' && (detailsOf(error) as { flag?: unknown } | null)?.flag === 'specs.cutover') return { key: 'specs.cutover.off', stale: true }
  return specsProblem(error)
}
