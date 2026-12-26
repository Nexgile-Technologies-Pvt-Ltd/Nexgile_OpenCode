/**
 * RPL-5: the plan for a switch-over (docs/specs/switch-over.md): when each step begins and ends, the longest chain, whether
 * it fits the window, and what a run of the plan has reached. Pure: the server checks with it and the web app shows it.
 *
 * - The plan's times are what a clock on the wall says in the plan's time zone (`2027-03-28T01:30`), and a length is in
 *   real minutes. So a night with a change to or from summer time is an hour shorter or longer than the clock says, and
 *   a step still ends when it ends. A time the clock leaves out is taken as much later as the clock jumps; one it shows
 *   twice is the first. Both are said (`cutoverFindings`).
 * - A step begins when everything it waits for is over, not before its own planned start, and not before the plan's.
 * - A run is its log: `runOf` works out from the entries where each step stands. Nothing else is kept.
 */

export const CUTOVER_KINDS = ['work', 'check', 'decision', 'no_return'] as const
export type CutoverKind = (typeof CUTOVER_KINDS)[number]

export interface CutoverStepLike {
  id: string
  kind: CutoverKind
  /** The earliest it may begin, as the clock in the plan's time zone says it. */
  startsAt: string | null
  minutes: number
  waitsFor: readonly string[]
  /** Whether somebody is named to do it, and how to undo it is written. */
  owned: boolean
  undo: boolean
  /** What must be true for a decision to go on. */
  conditions: number
}

export interface CutoverPlanLike {
  timeZone: string
  startsAt: string
  endsAt: string
  steps: readonly CutoverStepLike[]
}

export const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

const formats = new Map<string, Intl.DateTimeFormat>()
/** How far the clock in `zone` is ahead of UTC at `ms`. */
function offsetAt(ms: number, zone: string): number {
  let format = formats.get(zone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
    formats.set(zone, format)
  }
  const part: Record<string, number> = {}
  for (const p of format.formatToParts(ms)) part[p.type] = Number(p.value)
  return Date.UTC(part.year!, part.month! - 1, part.day!, part.hour!, part.minute!, part.second!) - Math.floor(ms / 1000) * 1000
}

/** What the clock in `zone` says at `ms`: `2027-03-28T01:30`. */
export const localAt = (ms: number, zone: string): string => new Date(ms + offsetAt(ms, zone)).toISOString().slice(0, 16)

/** The same with how far that clock is ahead of UTC: `2027-10-31T02:30+02:00`, for a night in which a time alone may come twice. */
export function zonedAt(ms: number, zone: string): string {
  const minutes = Math.round(offsetAt(ms, zone) / MINUTE)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${localAt(ms, zone)}${minutes < 0 ? '-' : '+'}${two(Math.trunc(Math.abs(minutes) / 60))}:${two(Math.abs(minutes) % 60)}`
}

/** Whether the clock in `zone` is changed between two moments, so that a time alone may not say which one it is. */
export const clockChanges = (from: number, to: number, zone: string): boolean => offsetAt(from, zone) !== offsetAt(to, zone)

/** `skipped`: the clock jumps over the time; `twice`: it shows it two times that day. */
export type ClockChange = 'skipped' | 'twice'

/** The moment the clock in `zone` shows `local`. */
export function instantOf(local: string, zone: string): { at: number; clock: ClockChange | null } {
  const wall = Date.parse(`${local}:00Z`)
  const before = offsetAt(wall - DAY, zone)
  const after = offsetAt(wall + DAY, zone)
  const hits = [...new Set([before, after])].map((offset) => wall - offset).filter((at) => localAt(at, zone) === local)
  if (hits.length === 0) return { at: wall - before, clock: 'skipped' }
  return { at: Math.min(...hits), clock: hits.length > 1 ? 'twice' : null }
}

/** The steps of a circle, each of which waits for the next one, or null. */
export function circleOf(steps: ReadonlyArray<Pick<CutoverStepLike, 'id' | 'waitsFor'>>): string[] | null {
  const by = new Map(steps.map((s) => [s.id, s]))
  const state = new Map<string, 'open' | 'over'>()
  const path: string[] = []
  const visit = (id: string): string[] | null => {
    if (state.get(id) === 'over' || !by.has(id)) return null
    if (state.get(id) === 'open') return path.slice(path.indexOf(id))
    state.set(id, 'open')
    path.push(id)
    for (const next of by.get(id)!.waitsFor) {
      const found = visit(next)
      if (found) return found
    }
    path.pop()
    state.set(id, 'over')
    return null
  }
  for (const s of steps) {
    const found = visit(s.id)
    if (found) return found
  }
  return null
}

/** The steps, each after everything it waits for, else as they stand. A circle is cut where it closes. */
function inOrder<S extends Pick<CutoverStepLike, 'id' | 'waitsFor'>>(steps: readonly S[]): S[] {
  const by = new Map(steps.map((s) => [s.id, s]))
  const out = new Set<S>()
  const seen = new Set<string>()
  const visit = (s: S) => {
    if (seen.has(s.id)) return
    seen.add(s.id)
    for (const id of s.waitsFor) {
      const before = by.get(id)
      if (before) visit(before)
    }
    out.add(s)
  }
  steps.forEach(visit)
  return [...out]
}

/** A length as people say it: from two days on in days as well, since nobody counts 50 hours. */
export function partsOf(length: number): { days: number; hours: number; minutes: number } {
  const all = Math.abs(length)
  const days = all < 48 * 60 ? 0 : Math.floor(all / 1440)
  return { days, hours: Math.floor(all / 60) - days * 24, minutes: all % 60 }
}

export interface PlannedTime {
  start: number
  end: number
}

export interface CutoverSchedule {
  start: number
  windowEnd: number
  /** When the last step is over; the start of a plan without steps. */
  end: number
  steps: Map<string, PlannedTime>
  /** The steps that decide when it is over, the first one first: a minute more in one of them is a minute more in all. */
  chain: string[]
}

export function scheduleOf(plan: CutoverPlanLike): CutoverSchedule {
  const start = instantOf(plan.startsAt, plan.timeZone).at
  const steps = new Map<string, PlannedTime>()
  for (const s of inOrder(plan.steps)) {
    const own = s.startsAt === null ? start : instantOf(s.startsAt, plan.timeZone).at
    const begin = Math.max(start, own, ...s.waitsFor.map((id) => steps.get(id)?.end ?? start))
    steps.set(s.id, { start: begin, end: begin + s.minutes * MINUTE })
  }
  const end = Math.max(start, ...[...steps.values()].map((t) => t.end))
  return { start, windowEnd: instantOf(plan.endsAt, plan.timeZone).at, end, steps, chain: chainOf(plan.steps, steps, end) }
}

function chainOf(steps: readonly CutoverStepLike[], times: ReadonlyMap<string, PlannedTime>, end: number): string[] {
  const by = new Map(steps.map((s) => [s.id, s]))
  const chain: string[] = []
  let at = steps.find((s) => times.get(s.id)!.end === end)
  while (at && !chain.includes(at.id)) {
    chain.unshift(at.id)
    const { start } = times.get(at.id)!
    at = at.waitsFor.map((id) => by.get(id)).find((s) => s && times.get(s.id)!.end === start)
  }
  return chain
}

export type CutoverFinding =
  /** The plan is over after the window, by so many minutes. */
  | { kind: 'window'; minutes: number }
  /** What the step waits for is over so many minutes after its own planned start. */
  | { kind: 'start_missed'; step: string; minutes: number }
  /** A time the clock leaves out or shows twice: of a step, or the plan's start or end. */
  | { kind: ClockChange; step: string | null; at: 'start' | 'end' }
  | { kind: 'no_owner'; step: string }
  /** A step that can still be taken back, and nobody wrote how. */
  | { kind: 'no_undo'; step: string }
  | { kind: 'no_conditions'; step: string }
  /** A point of no return that waits for no decision, neither itself nor through another step. */
  | { kind: 'no_decision'; step: string }

/** Every step that `id` waits for, itself or through another. */
export function waitsForAll(steps: ReadonlyArray<Pick<CutoverStepLike, 'id' | 'waitsFor'>>, id: string): Set<string> {
  const by = new Map(steps.map((s) => [s.id, s]))
  const found = new Set<string>()
  const add = (of: string) => {
    for (const next of by.get(of)?.waitsFor ?? []) {
      if (found.has(next) || !by.has(next)) continue
      found.add(next)
      add(next)
    }
  }
  add(id)
  return found
}

/** What does not fit in the plan, in the order of its steps. */
export function cutoverFindings(plan: CutoverPlanLike, schedule: CutoverSchedule = scheduleOf(plan)): CutoverFinding[] {
  const out: CutoverFinding[] = []
  const over = Math.round((schedule.end - schedule.windowEnd) / MINUTE)
  if (over > 0) out.push({ kind: 'window', minutes: over })
  for (const [at, local] of [['start', plan.startsAt], ['end', plan.endsAt]] as const) {
    const { clock } = instantOf(local, plan.timeZone)
    if (clock) out.push({ kind: clock, step: null, at })
  }
  const points = plan.steps.filter((s) => s.kind === 'no_return')
  const kindOf = new Map(plan.steps.map((s) => [s.id, s.kind]))
  for (const s of plan.steps) {
    if (s.startsAt !== null) {
      const own = instantOf(s.startsAt, plan.timeZone)
      if (own.clock) out.push({ kind: own.clock, step: s.id, at: 'start' })
      const late = Math.round((schedule.steps.get(s.id)!.start - own.at) / MINUTE)
      if (late > 0) out.push({ kind: 'start_missed', step: s.id, minutes: late })
    }
    if (!s.owned) out.push({ kind: 'no_owner', step: s.id })
    const before = waitsForAll(plan.steps, s.id)
    if (s.kind === 'work' && !s.undo && !points.some((p) => before.has(p.id))) out.push({ kind: 'no_undo', step: s.id })
    if (s.kind === 'decision' && s.conditions === 0) out.push({ kind: 'no_conditions', step: s.id })
    if (s.kind === 'no_return' && ![...before].some((id) => kindOf.get(id) === 'decision')) out.push({ kind: 'no_decision', step: s.id })
  }
  return out
}

// ---------------------------------------------------------------------------------------------------------------------
// A run

/**
 * The entries of a run's log. `reopened`: a step that was pressed by mistake is one state back. `ticked` holds the
 * condition by its place in the plan's step.
 */
export const CUTOVER_ENTRIES = ['started', 'done', 'problem', 'solved', 'reopened', 'ticked', 'unticked', 'go', 'no_go', 'note', 'going_back', 'undone', 'finished', 'stopped'] as const
export type CutoverEntryKind = (typeof CUTOVER_ENTRIES)[number]

export interface CutoverEntryLike {
  kind: CutoverEntryKind
  step: string | null
  at: number
  condition?: number | null
}

export type CutoverStepState = 'waiting' | 'running' | 'problem' | 'done' | 'no_go'

export interface CutoverRunStep {
  state: CutoverStepState
  startedAt: number | null
  endedAt: number | null
  ticked: readonly number[]
  undoneAt: number | null
}

export interface CutoverRunState {
  phase: 'running' | 'going_back' | 'ended'
  /** How it ended: every step is done, taken back, or stopped before either. */
  outcome: 'done' | 'went_back' | 'stopped' | null
  steps: Map<string, CutoverRunStep>
  /** The point of no return that was passed: from its start on nobody goes back. */
  passed: string | null
}

const FRESH: CutoverRunStep = { state: 'waiting', startedAt: null, endedAt: null, ticked: [], undoneAt: null }

/** Where each step of a run stands after these entries. */
export function runOf(steps: ReadonlyArray<Pick<CutoverStepLike, 'id' | 'kind'>>, entries: readonly CutoverEntryLike[]): CutoverRunState {
  const run: CutoverRunState = { phase: 'running', outcome: null, steps: new Map(steps.map((s) => [s.id, FRESH])), passed: null }
  const kindOf = new Map(steps.map((s) => [s.id, s.kind]))
  for (const e of entries) {
    if (e.kind === 'going_back') run.phase = 'going_back'
    if (e.kind === 'finished' || e.kind === 'stopped') {
      run.outcome = e.kind === 'stopped' ? 'stopped' : run.phase === 'going_back' ? 'went_back' : 'done'
      run.phase = 'ended'
    }
    const now = e.step === null ? undefined : run.steps.get(e.step)
    if (!now || e.step === null) continue
    const next = after(now, e, kindOf.get(e.step)!)
    run.steps.set(e.step, next)
    if (kindOf.get(e.step) === 'no_return' && next.startedAt !== null) run.passed = e.step
  }
  return run
}

function after(now: CutoverRunStep, e: CutoverEntryLike, kind: CutoverKind): CutoverRunStep {
  switch (e.kind) {
    case 'started':
      return { ...now, state: 'running', startedAt: e.at }
    case 'done':
      return { ...now, state: 'done', endedAt: e.at }
    case 'problem':
      return { ...now, state: 'problem' }
    case 'solved':
      return { ...now, state: 'running' }
    case 'reopened':
      // a decision that is taken again keeps its ticks; a step that was done goes on, one that was started waits
      if (kind === 'decision') return { ...now, state: 'waiting', startedAt: null, endedAt: null }
      return now.state === 'done' ? { ...now, state: 'running', endedAt: null } : { ...now, state: 'waiting', startedAt: null }
    case 'ticked':
      return { ...now, ticked: [...new Set([...now.ticked, e.condition!])].sort((a, b) => a - b) }
    case 'unticked':
      return { ...now, ticked: now.ticked.filter((c) => c !== e.condition) }
    case 'go':
      return { ...now, state: 'done', startedAt: now.startedAt ?? e.at, endedAt: e.at }
    case 'no_go':
      return { ...now, state: 'no_go', startedAt: now.startedAt ?? e.at, endedAt: null }
    case 'undone':
      return { ...now, undoneAt: e.at }
    default:
      return now
  }
}

/** What the step waits for that is not over yet, as the plan names them. */
export const openBefore = (step: Pick<CutoverStepLike, 'waitsFor'>, run: Pick<CutoverRunState, 'steps'>): string[] => step.waitsFor.filter((id) => run.steps.has(id) && run.steps.get(id)!.state !== 'done')

/**
 * What is taken back when a run goes back, the last one that was begun first: every work step that was begun, and any
 * other whose way back is written. A decision has nothing to take back.
 */
export function toUndo<S extends Pick<CutoverStepLike, 'id' | 'kind' | 'undo'>>(steps: readonly S[], run: Pick<CutoverRunState, 'steps'>): S[] {
  const begun = steps.map((step, place) => ({ step, place, at: run.steps.get(step.id)?.startedAt ?? null })).filter((s) => s.at !== null && s.step.kind !== 'decision' && (s.step.kind === 'work' || s.step.undo))
  return begun.sort((a, b) => b.at! - a.at! || b.place - a.place).map((s) => s.step)
}

export interface CutoverForecast {
  /** The plan's times for this run: a rehearsal's begin when it began. */
  planned: CutoverSchedule
  /** When each step was or will be: what is over as it was, the rest from now on. */
  steps: Map<string, PlannedTime>
  end: number
  /** Minutes behind the plan; less than none: ahead of it. */
  behind: number
  /** Minutes left in the window when it is over; less than none: it does not hold. */
  spare: number
}

/** How a run stands against its plan at `now`. A rehearsal has the plan's times moved to when it began. */
export function forecastOf(plan: CutoverPlanLike, run: CutoverRunState, about: { startedAt: number; rehearsal: boolean; now: number }): CutoverForecast {
  const own = scheduleOf(plan)
  const shift = about.rehearsal ? about.startedAt - own.start : 0
  const planned: CutoverSchedule = {
    ...own,
    start: own.start + shift,
    end: own.end + shift,
    windowEnd: own.windowEnd + shift,
    steps: new Map([...own.steps].map(([id, t]) => [id, { start: t.start + shift, end: t.end + shift }])),
  }
  const steps = new Map<string, PlannedTime>()
  for (const s of inOrder(plan.steps)) {
    const is = run.steps.get(s.id) ?? FRESH
    const length = s.minutes * MINUTE
    if (is.state === 'done') steps.set(s.id, { start: is.startedAt ?? is.endedAt!, end: is.endedAt! })
    else if (is.startedAt !== null && is.state !== 'no_go') steps.set(s.id, { start: is.startedAt, end: Math.max(about.now, is.startedAt + length) })
    else {
      const first = s.startsAt === null ? about.now : instantOf(s.startsAt, plan.timeZone).at + shift
      const start = Math.max(about.now, first, ...s.waitsFor.map((id) => steps.get(id)?.end ?? about.now))
      steps.set(s.id, { start, end: start + length })
    }
  }
  const end = Math.max(about.startedAt, ...[...steps.values()].map((t) => t.end))
  const minutes = (ms: number) => Math.round(ms / MINUTE) + 0
  return { planned, steps, end, behind: minutes(end - planned.end), spare: minutes(planned.windowEnd - end) }
}
