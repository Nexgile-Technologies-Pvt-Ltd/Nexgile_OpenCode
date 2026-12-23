/**
 * The marks of `idea-to-code.rubric.md` from a journey's record. Pure, so `bun test` checks it; the judged criteria take
 * the judge's answers as given and check what can be checked in them.
 */
import { lintEarsRequirements, parseRequirementsMd } from '@nexgile/spec-model/ears'
import { findTemplatePlaceholders } from '@nexgile/spec-model/placeholders'
import type { RubricMark } from '@nexgile/spec-model/skills/rubric'
import { parseTasksMd } from '@nexgile/spec-model/tasks-md'
import type { TestRun } from './acceptance.ts'
import type { JourneyScenario } from './scenario.ts'
import type { Screen, ScreenReview } from './screens.ts'

export interface JourneyItem {
  key: string
  title: string
  status: string
  purpose: string
  acceptance: string[]
  requirements: string[]
  /** It has sub-items: they are built, it is not. */
  parent?: boolean
  /** Each cloud run of the item, the first first. */
  runs: Array<{ status: string; reason: string | null; pullRequest: number | null; minutes: number }>
  merged: boolean
}

export interface JourneyRecord {
  scenario: string
  model: string
  startedAt: string
  minutes: number
  costUsd: number | null
  /** The stages in order, how long each took, and why one stopped. */
  stages: Array<{ name: string; minutes: number; error: string | null }>
  /** What the person had to do that no screen led them to, or had to do again. */
  detours: string[]
  documents: { requirements?: string; design?: string; tasks?: string }
  /** The agent's comments on the documents (its guesses). */
  comments: string[]
  items: JourneyItem[]
  /** The repository at the end: path → text. */
  files: Record<string, string> | null
  before: TestRun | null
  own: TestRun | null
  acceptance: TestRun | null
  screens: Array<Omit<Screen, 'text'>>
  reviews: ScreenReview[]
}

/** What the judge said of the facts and of the open points. */
export interface JourneyJudgement {
  /** Fact id → the criteria that together hold it, none when a part of it is nowhere. */
  facts: Record<string, { criteria: string[]; reason: string }>
  /** For each open point, whether the documents ask it or say what they assumed. */
  open: Array<{ point: string; raised: boolean; reason: string }>
}

/** A whole journey passes at least this many screens: one that stops early is not scored on the few it reached. */
const WHOLE_JOURNEY_SCREENS = 25

const share = (points: number, part: number, whole: number): number => (whole === 0 ? 0 : Math.floor((points * part) / whole))
const check = (points: number, reason: string): RubricMark => ({ points, reason, by: 'check' })
const judged = (points: number, reason: string): RubricMark => ({ points, reason, by: 'judge' })
const none = (reason: string): RubricMark => check(0, reason)
const list = (all: readonly string[], none = 'none'): string => (all.length === 0 ? none : `${all.slice(0, 6).join(', ')}${all.length > 6 ? ` and ${all.length - 6} more` : ''}`)

/** The criteria's ids of a requirements document. */
export const criterionIds = (requirements: string): string[] => parseRequirementsMd(requirements).requirements.flatMap((r) => r.criteria.map((c) => c.id))

export function journeyMarks(scenario: JourneyScenario, run: JourneyRecord, judge: JourneyJudgement | null): Record<number, RubricMark> {
  const marks: Record<number, RubricMark> = {}
  const { requirements, design, tasks } = run.documents
  const ids = requirements ? criterionIds(requirements) : []

  if (!requirements) marks[1] = none('no requirements')
  else if (!judge) marks[1] = none('not judged')
  else {
    const held = scenario.facts.filter((f) => {
      const named = judge.facts[f.id]?.criteria ?? []
      return named.length > 0 && named.every((id) => ids.includes(id))
    })
    const lost = scenario.facts.filter((f) => !held.includes(f)).map((f) => f.id)
    marks[1] = judged(share(10, held.length, scenario.facts.length), `${held.length} of ${scenario.facts.length} facts; missing: ${list(lost)}`)
  }

  const written = Object.entries({ requirements, design, tasks }).filter((e): e is [string, string] => typeof e[1] === 'string')
  if (!requirements || ids.length === 0) marks[2] = none('no acceptance criteria')
  else {
    const issues = lintEarsRequirements(parseRequirementsMd(requirements)).filter((i) => i.severity === 'error').map((i) => i.criterionId)
    const placeholders = written.flatMap(([name, text]) => findTemplatePlaceholders(text).map((p) => `${p.placeholder} in ${name}`))
    marks[2] = check((issues.length === 0 ? 2 : 0) + (placeholders.length === 0 ? 2 : 0), `not EARS: ${list(issues)}; placeholders: ${list(placeholders)}`)
  }

  if (!requirements || !judge) marks[3] = none(requirements ? 'not judged' : 'no requirements')
  else {
    const raised = judge.open.filter((o) => o.raised)
    marks[3] = judged(share(4, raised.length, scenario.open.length), `${raised.length} of ${scenario.open.length}; silent on: ${list(judge.open.filter((o) => !o.raised).map((o) => o.point))}`)
  }

  if (!design) marks[4] = none('no design')
  else {
    const missing = scenario.interface.filter((name) => !design.includes(name))
    marks[4] = check(share(6, scenario.interface.length - missing.length, scenario.interface.length), `not named: ${list(missing)}`)
  }

  const plan = tasks ? parseTasksMd(tasks).tasks : []
  if (plan.length === 0) marks[5] = none('no tasks')
  else {
    const planned = new Set(plan.flatMap((t) => t.requirements))
    const left = ids.filter((id) => !planned.has(id))
    // a parent whose sub-tasks name them needs none of its own
    const bare = plan.filter((t) => t.requirements.length === 0 && !plan.some((s) => s.id.startsWith(`${t.id}.`))).map((t) => t.id)
    marks[5] = check((left.length === 0 && ids.length > 0 ? 2 : 0) + (bare.length === 0 ? 2 : 0), `${plan.length} tasks; criteria in none: ${list(left)}; tasks naming none: ${list(bare)}`)
  }

  // what an agent is given: an item with sub-items is done through them
  const built = run.items.filter((i) => !i.parent)
  if (run.items.length === 0) marks[6] = none('no work items')
  else {
    const ready = built.filter((i) => (i.purpose.trim() !== '' || i.acceptance.length > 0) && i.requirements.length > 0)
    marks[6] = check(share(4, ready.length, built.length), `${ready.length} of ${built.length}; not ready: ${list(built.filter((i) => !ready.includes(i)).map((i) => i.key))}`)
  }

  if (!run.acceptance) marks[7] = none('the code was not reached')
  else if (!run.acceptance.ran) marks[7] = none('the acceptance tests could not run')
  else {
    const passed = run.acceptance.tests.filter((t) => t.passed)
    marks[7] = check(share(30, passed.length, run.acceptance.tests.length), `${passed.length} of ${run.acceptance.tests.length} acceptance tests; failing: ${list(run.acceptance.tests.filter((t) => !t.passed).map((t) => t.name))}`)
  }

  if (!run.own) marks[8] = none('the code was not reached')
  else {
    const failing = run.own.tests.filter((t) => !t.passed).map((t) => t.name)
    marks[8] = check(run.own.ran && failing.length === 0 ? 5 : 0, run.own.ran ? `${run.own.tests.length} tests; failing: ${list(failing)}` : 'the tests could not run')
  }

  const added = (run.own?.tests ?? []).filter((t) => !(run.before?.tests ?? []).some((b) => b.name === t.name))
  marks[9] = !run.own ? none('the code was not reached') : check(added.length > 0 && added.every((t) => t.passed) ? 5 : 0, `${added.length} tests added`)

  if (!run.files) marks[10] = none('the code was not reached')
  else {
    const changed = scenario.unchanged.filter((p) => run.files![p] !== scenario.files[p])
    marks[10] = check(changed.length === 0 && run.items.some((i) => i.merged) ? 3 : 0, `changed: ${list(changed)}`)
  }

  const done = built.filter((i) => i.merged && i.status === 'done')
  marks[11] = built.length === 0 ? none('no work items') : check(share(10, done.length, built.length), `${done.length} of ${built.length} items; not done: ${list(built.filter((i) => !done.includes(i)).map((i) => `${i.key} (${i.status})`))}`)

  const stopped = run.stages.filter((s) => s.error !== null)
  marks[12] = check(stopped.length > 0 ? 0 : Math.max(0, 5 - run.detours.length), stopped.length > 0 ? `stopped at: ${stopped.map((s) => s.name).join(', ')}` : `${run.detours.length} detours`)

  const asked = run.reviews.filter((r) => r.foundNext !== null)
  const lost = asked.filter((r) => !r.foundNext).map((r) => r.id)
  marks[13] = asked.length === 0 ? none('no screen was reviewed') : judged(share(5, asked.length - lost.length, Math.max(asked.length, run.stages.some((s) => s.error) ? WHOLE_JOURNEY_SCREENS : 0)), `${asked.length - lost.length} of ${asked.length} screens; not found on: ${list(lost)}`)

  const flawed = run.screens.filter((s) => Object.values(s.checks).some((c) => c.axe.length > 0 || c.sideways > 0 || c.cut.length > 0 || c.small.length > 0)).map((s) => s.id)
  marks[14] = run.screens.length === 0 ? none('no screens') : check(share(5, run.screens.length - flawed.length, Math.max(run.screens.length, run.stages.some((s) => s.error) ? WHOLE_JOURNEY_SCREENS : 0)), `${flawed.length} of ${run.screens.length} screens: ${list(flawed)}`)
  return marks
}
