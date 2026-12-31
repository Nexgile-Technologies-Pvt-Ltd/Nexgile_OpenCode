/**
 * OLD-1: what each of the seven steps of an old system says of itself: its state, why, and its numbers. Pure: the facts are
 * read by facts.ts, from the services that the steps are of.
 *
 * - **going**: agents work, or it goes on by itself the next day. **needs you**: nothing goes on until a person does something.
 * - A step that has nothing to do yet has not begun, whatever the one before it is doing.
 * - Nobody is asked for what only an agent can go on with while the step is turned off, as in an organisation that uses no AI:
 *   it is done with what there is.
 */
import { OLD_SYSTEM_LIMITS, type CodeSortPause, type CodeSortState, type CodeSortUnknown, type OldSpecKindCounts, type OldSpecPause, type OldSpecPlanState, type OldSystemNumbers, type OldSystemReason, type OldSystemState, type OldSystemStepName, type OldSystemStepOf, type RecoveryPause, type RecoveryRunState } from '@nexgile/platform-client'
import { goalStand } from '@nexgile/spec-model/rule-samples'
import { unknownKinds } from '../code-sorts/unknown.ts'

const said = <N extends OldSystemStepName>(step: N, numbers: OldSystemNumbers<N> | null, state: OldSystemState, reason: OldSystemReason | null = null) => ({ step, state, reason, numbers }) as OldSystemStepOf<N>
const sum = <T>(rows: readonly T[], of: (row: T) => number) => rows.reduce((n, r) => n + of(r), 0)

/** Nothing could be read of it now: the others stand all the same. */
export const unavailable = <N extends OldSystemStepName>(step: N) => said(step, null, 'unavailable')

// ---- read ----

export interface LanguageCount {
  /** Empty: nothing says it. */
  language: string
  files: number
  lines: number
  programs: number
  jobs: number
}

export interface ReadFacts {
  /** The switch of the sorting (OLD-2), which reads the code. */
  isOn: boolean
  repositories: number
  /** Those whose code is cut into pieces, or will be. */
  sorted: ReadonlyArray<{ state: 'waiting' | 'reading' | 'read' | 'failed'; unreadable: number; truncated: boolean; unknown: readonly CodeSortUnknown[] }>
  languages: readonly LanguageCount[]
  /** Files that a recovery run found in repositories without a sorting. */
  planned: { files: number; repositories: number; truncated: boolean } | null
}

/** Those with the most lines, and the rest as one entry without a name. */
export function shownLanguages(rows: readonly LanguageCount[]): OldSystemNumbers<'read'>['languages'] {
  const named = rows.filter((r) => r.language !== '').sort((a, b) => b.lines - a.lines || (a.language < b.language ? -1 : 1))
  const rest = [...named.slice(OLD_SYSTEM_LIMITS.languages), ...rows.filter((r) => r.language === '')]
  const entry = (language: string | null, of: readonly LanguageCount[]) => ({ language, files: sum(of, (r) => r.files), lines: sum(of, (r) => r.lines) })
  return [...named.slice(0, OLD_SYSTEM_LIMITS.languages).map((r) => entry(r.language, [r])), ...(rest.length > 0 ? [entry(null, rest)] : [])]
}

export function readStep({ isOn, repositories, sorted, languages, planned }: ReadFacts): OldSystemStepOf<'read'> {
  const of = (state: ReadFacts['sorted'][number]['state']) => sorted.filter((r) => r.state === state).length
  // what no sorting reads, the plan of a recovery run has counted
  const byPlan = sorted.length < repositories ? planned : null
  const numbers = {
    files: sum(languages, (l) => l.files) + sum(sorted, (r) => r.unreadable) + (byPlan?.files ?? 0),
    programs: sum(languages, (l) => l.programs),
    jobs: sum(languages, (l) => l.jobs),
    lines: sum(languages, (l) => l.lines),
    unreadable: sum(sorted, (r) => r.unreadable),
    truncated: sorted.some((r) => r.truncated) || (byPlan?.truncated ?? false),
    unknown: unknownKinds(sorted.flatMap((r) => r.unknown)),
    languages: shownLanguages(languages),
    repositories: { all: repositories, read: of('read') + (byPlan?.repositories ?? 0), failed: of('failed') },
  }
  const step = (state: OldSystemState, reason: OldSystemReason | null = null) => said('read', numbers, state, reason)
  // the sorting reads the code: while it is turned off no repository gets its turn
  if (!isOn && numbers.repositories.read < repositories) return step(numbers.repositories.read > 0 ? 'done' : 'not_begun', 'switched_off')
  if (of('waiting') + of('reading') > 0) return step('going')
  if (numbers.repositories.failed > 0) return step('needs_you', 'repository_failed')
  if (numbers.repositories.read === 0) return step('not_begun')
  if (numbers.repositories.read < repositories) return step('needs_you')
  return step('done', numbers.files === 0 ? 'no_code' : null)
}

// ---- sort ----

export interface SortFacts {
  isOn: boolean
  sorts: ReadonlyArray<{ id: string; state: CodeSortState; pause: CodeSortPause | null; pieces: number; waiting: number; person: number; sorted: number; lines: { sorted: number; business: number } }>
}

/** What a sorting is about just now; the first of these that one of a system's has is the system's. */
const SORT_ORDER = ['going', 'daily_limit', 'budget', 'failures', 'agent_unavailable', 'stopped', 'not_begun', 'pieces_to_decide', 'done', 'nothing'] as const
function sortSays({ state, pause, pieces, waiting, person }: SortFacts['sorts'][number]): (typeof SORT_ORDER)[number] {
  if (state === 'running') return 'going'
  if (state === 'paused') return pause!
  if (waiting > 0) return state === 'stopped' ? 'stopped' : state === 'draft' ? 'not_begun' : 'going'
  return person > 0 ? 'pieces_to_decide' : pieces > 0 ? 'done' : 'nothing'
}

export function sortStep({ isOn, sorts }: SortFacts): OldSystemStepOf<'sort'> {
  const order = [...sorts].sort((a, b) => SORT_ORDER.indexOf(sortSays(a)) - SORT_ORDER.indexOf(sortSays(b)))
  const lines = sum(sorts, (s) => s.lines.sorted)
  const numbers = {
    pieces: sum(sorts, (s) => s.pieces),
    sorted: sum(sorts, (s) => s.sorted),
    waiting: sum(sorts, (s) => s.waiting),
    person: sum(sorts, (s) => s.person),
    businessShare: sum(sorts, (s) => s.sorted) === 0 ? null : lines === 0 ? 0 : Math.round((1_000 * sum(sorts, (s) => s.lines.business)) / lines) / 10,
    sortIds: order.map((s) => s.id),
  }
  const says = order[0] ? sortSays(order[0]) : 'nothing'
  const step = (state: OldSystemState, reason: OldSystemReason | null = null) => said('sort', numbers, state, reason)
  if (says === 'done') return step('done')
  if (!isOn) return step(numbers.sorted > 0 ? 'done' : 'not_begun', 'switched_off')
  if (says === 'going') return step('going')
  if (says === 'daily_limit') return step('going', says)
  if (says === 'not_begun' || says === 'nothing') return step('not_begun')
  return step('needs_you', says)
}

// ---- write ----

export interface WriteFacts {
  isOn: boolean
  rules: number
  features: number
  run: { id: string; state: RecoveryRunState; pause: RecoveryPause | null; /** WHL-2: its areas come with the approval of its tree. */ hasTree?: boolean; areas: { all: number; done: number; failed: number }; toReview: number; startedBy: OldSystemNumbers<'write'>['toReviewBy'] } | null
  /** Of the run's created documents, those whose text nobody accepted yet, and the rules that nobody accepted. */
  toAccept: Pick<OldSystemNumbers<'write'>, 'toAccept' | 'firstToAccept' | 'rulesWaiting'>
}

export function writeStep({ isOn, rules, features, run, toAccept }: WriteFacts): OldSystemStepOf<'write'> {
  const numbers = { rules, features, runId: run?.id ?? null, areas: run?.areas ?? { all: 0, done: 0, failed: 0 }, toReview: run?.toReview ?? 0, toReviewBy: run && run.toReview > 0 ? run.startedBy : null, ...toAccept }
  const step = (state: OldSystemState, reason: OldSystemReason | null = null) => said('write', numbers, state, reason)
  const toRunAgain = (reason: OldSystemReason | null) => (isOn ? step('needs_you', reason) : step(rules > 0 ? 'done' : 'not_begun', 'switched_off'))
  if (!run) return rules > 0 ? step('done', 'without_run') : step('not_begun', isOn ? null : 'switched_off')
  switch (run.state) {
    case 'planning':
    case 'planned':
      // everything is described already, or left out
      if (run.state === 'planned' && run.areas.all === 0 && !run.hasTree) return rules > 0 ? step('done') : toRunAgain('no_areas')
      // a run for what is left, once there are rules
      return rules > 0 && run.state === 'planned' ? toRunAgain('planned') : step('not_begun', isOn ? run.state : 'switched_off')
    case 'reading':
    case 'running':
      return step('going')
    case 'paused':
      return run.pause === 'daily_limit' && isOn ? step('going', 'daily_limit') : toRunAgain(run.pause)
    case 'failed':
      return toRunAgain('plan_failed')
    case 'stopped':
    case 'done':
      if (run.toReview > 0) return step('needs_you', 'documents_to_review')
      if (toAccept.toAccept > 0) return step('needs_you', 'texts_to_accept')
      if (run.state === 'stopped') return toRunAgain('stopped')
      return run.areas.failed > 0 ? toRunAgain('areas_failed') : step('done')
  }
}

// ---- check ----

export interface CheckFacts {
  /** The switch of the second look. */
  isOn: boolean
  /** OLD-3: null while its switch is off. */
  rules: OldSystemNumbers<'check'>['rules']
  /** The newest run that only checks rules. */
  run: { id: string; state: RecoveryRunState; pause: RecoveryPause | null } | null
  /** The run that writes the documents checks their rules now. */
  isWriting: boolean
  features: number
  looks: { looked: number; running: number; same: number; different: number; onlyDocument: number; onlyCode: number }
}

/**
 * With OLD-3 it is about the rules: each one read beside the lines of code it rests on. Rules without such lines, and all while
 * that is off, have the second look, which looks for what is missing altogether.
 */
export function checkStep({ isOn, rules, run, isWriting, features, looks: { running, ...found } }: CheckFacts): OldSystemStepOf<'check'> {
  const step = (state: OldSystemState, reason: OldSystemReason | null = null) => said('check', { rules, runId: run?.id ?? null, features, ...found }, state, reason)
  if (rules) {
    const checked = rules.withCode - rules.left
    if (isWriting || run?.state === 'running') return step('going')
    if (run?.state === 'paused') return run.pause === 'daily_limit' ? step('going', 'daily_limit') : step('needs_you', run.pause)
    if (run?.state === 'planned') return step(checked > 0 ? 'needs_you' : 'not_begun', 'planned')
    if (run?.state === 'stopped' && rules.left > 0) return step('needs_you', 'stopped')
    if (rules.person > 0) return step('needs_you', 'rules_to_decide')
    // a rule is not checked while its document still says what the code does not do
    if (rules.toAccept > 0) return step('needs_you', 'words_to_accept')
    if (rules.withCode > 0) return rules.left === 0 ? step('done') : checked > 0 ? step('needs_you', 'rules_left') : step('not_begun')
  }
  if (running > 0) return step('going')
  if (found.looked === 0) return step('not_begun', isOn ? null : 'switched_off')
  if (found.looked >= features) return step('done')
  return isOn ? step('needs_you', 'features_left') : step('done', 'switched_off')
}

// ---- compare ----

export interface CompareFacts {
  isOn: boolean
  plan: { id: string; name: string; state: OldSpecPlanState; pause: OldSpecPause | null; files: number; compared: number; rules: OldSystemNumbers<'compare'>['rules']; kinds: OldSpecKindCounts; same: number } | null
}

export function compareStep({ isOn, plan }: CompareFacts): OldSystemStepOf<'compare'> {
  const numbers = { planId: plan?.id ?? null, name: plan?.name ?? null, files: plan?.files ?? 0, compared: plan?.compared ?? 0, rules: plan?.rules ?? null, kinds: plan?.kinds ?? [], same: plan?.same ?? 0 }
  const step = (state: OldSystemState, reason: OldSystemReason | null = null) => said('compare', numbers, state, reason)
  const toDecide = numbers.kinds.some((k) => k.open > 0)
  const toRunAgain = (reason: OldSystemReason | null) => {
    if (isOn) return step('needs_you', reason)
    return toDecide ? step('needs_you', 'differences_to_decide') : step(numbers.compared > 0 ? 'done' : 'not_begun', 'switched_off')
  }
  if (!plan) return step('not_begun', isOn ? 'no_handbook' : 'switched_off')
  switch (plan.state) {
    case 'draft':
      return step('not_begun', isOn ? null : 'switched_off')
    case 'running':
      return step('going')
    case 'paused':
      return plan.pause === 'daily_limit' && isOn ? step('going', 'daily_limit') : toRunAgain(plan.pause)
    case 'stopped':
      return toRunAgain('stopped')
    case 'done':
      // rules that are newer than the comparison: what an agent can do comes before what people decide
      if (isOn && (plan.rules?.left ?? 0) > 0) return step('needs_you', 'rules_left')
      return toDecide ? step('needs_you', 'differences_to_decide') : step('done')
  }
}

// ---- experts, publish ----

export interface ExpertsFacts {
  isOn: boolean
  asked: number
  confirmed: number
  waiting: number
  toRead: number
  /** OLD-5: the newest sample of the rules. */
  sample: OldSystemNumbers<'experts'>['sample']
}

export function expertsStep({ isOn, ...numbers }: ExpertsFacts): OldSystemStepOf<'experts'> {
  const step = (state: OldSystemState, reason: OldSystemReason | null = null) => said('experts', numbers, state, reason)
  const { sample } = numbers
  if (sample?.state === 'open') return step('going')
  // it says how sure the team can be; one that a person ended says nothing
  const isGraded = sample !== null && sample.state !== 'ended'
  if (isGraded && sample.figure !== null && goalStand(sample.figure, sample.goal) === 'missed') return step('needs_you', 'below_goal')
  if (numbers.asked === 0 && isGraded) return step('done')
  if (numbers.asked === 0) return step('not_begun', isOn ? null : 'switched_off')
  if (numbers.toRead > 0) return step('needs_you', 'answers_to_read')
  return step(numbers.waiting > 0 ? 'going' : 'done')
}

export interface PublishFacts {
  isOn: boolean
  /** Files are being made. */
  isMaking: boolean
  newest: OldSystemNumbers<'publish'>['newest']
}

export function publishStep({ isOn, isMaking, newest }: PublishFacts): OldSystemStepOf<'publish'> {
  if (isMaking) return said('publish', { newest }, 'going')
  if (newest) return said('publish', { newest }, 'done')
  return said('publish', { newest }, 'not_begun', isOn ? null : 'switched_off')
}

// ---- what is next ----

export interface Steps {
  read: OldSystemStepOf<'read'>
  sort: OldSystemStepOf<'sort'>
  write: OldSystemStepOf<'write'>
  check: OldSystemStepOf<'check'>
  compare: OldSystemStepOf<'compare'>
  experts: OldSystemStepOf<'experts'>
  publish: OldSystemStepOf<'publish'>
}

export interface Next {
  step: 'sort' | 'write' | 'check' | 'compare'
  action: 'plan' | 'start' | 'continue'
  id: string | null
  /** Nobody ever stopped it, and it did not fail: it may begin without a person who looks at it first. */
  mayStartItself: boolean
}

/** Pauses that end when somebody starts the step again. */
const AGAIN: ReadonlySet<OldSystemReason | null> = new Set(['person', 'stopped', 'budget', 'failures', 'agent_unavailable', 'model_away'])

/** Whether the newest run is one that a person planned by hand, beside what the steps plan themselves: they were told that nothing starts before they look at it. */
export interface ByHand {
  /** It also goes on by a person only: what it may cost was theirs to say. */
  write: boolean
  check: boolean
}
const NOT_BY_HAND: ByHand = { write: false, check: false }

/** What {@link nextOf} says when the sorting or the writing decide it; `later`: the steps after them do. */
export function nextOfWriting({ read, sort, write }: Pick<Steps, 'read' | 'sort' | 'write'>, on: { sort: boolean; write: boolean }, byHand: Pick<ByHand, 'write'> = NOT_BY_HAND): Next | null | 'later' {
  if ([read, sort, write].some((s) => s.state === 'unavailable')) return null
  if (on.sort) {
    const { all, read: done, failed } = read.numbers!.repositories
    if (read.state !== 'going' && sort.numbers!.sortIds.length === 0 && all > 0) return { step: 'sort', action: 'plan', id: null, mayStartItself: true }
    if (read.state === 'going' || sort.state === 'going') return null
    if (done + failed < all && read.reason !== 'switched_off') return { step: 'sort', action: 'plan', id: null, mayStartItself: true }
    const isNew = sort.state === 'not_begun' && sort.numbers!.waiting > 0
    if (isNew || (sort.state === 'needs_you' && AGAIN.has(sort.reason))) return { step: 'sort', action: 'start', id: sort.numbers!.sortIds[0]!, mayStartItself: isNew || sort.reason === 'budget' }
  }
  if (on.write) {
    const { runId, rules, toReview, toAccept } = write.numbers!
    if (write.state === 'going' || write.reason === 'planning') return null
    if (write.reason === 'planned') return { step: 'write', action: 'start', id: runId, mayStartItself: !byHand.write }
    if (runId === null && rules === 0) return { step: 'write', action: 'plan', id: null, mayStartItself: true }
    // a run that was stopped is over: another one plans what no document describes yet
    if (write.reason === 'stopped' || write.reason === 'plan_failed') return { step: 'write', action: 'plan', id: null, mayStartItself: false }
    if (write.state === 'needs_you' && AGAIN.has(write.reason)) return { step: 'write', action: 'continue', id: runId, mayStartItself: write.reason === 'budget' && !byHand.write }
    if (toReview + toAccept > 0) return null
  }
  return 'later'
}

/**
 * The step to go on with, in their order; null while the one before it works, or waits for something else than a start.
 * `on`: the switches of the steps; one that is off is passed over.
 */
export function nextOf(steps: Steps, on: { sort: boolean; write: boolean; check: boolean; compare: boolean }, byHand: ByHand = NOT_BY_HAND): Next | null {
  const { write, check, compare } = steps
  if (compare.state === 'unavailable') return null
  const first = nextOfWriting(steps, on, byHand)
  if (first !== 'later') return first
  if (on.check) {
    if (check.state === 'going' || check.numbers === null) return null
    const { runId, rules } = check.numbers
    if (check.reason === 'planned') return { step: 'check', action: 'start', id: runId, mayStartItself: !byHand.check }
    // a run that was stopped is over: another one reads the rules that are left, and a person says so
    const isStopped = check.reason === 'stopped'
    if (check.state === 'needs_you' && AGAIN.has(check.reason) && !isStopped) return { step: 'check', action: 'continue', id: runId, mayStartItself: check.reason === 'budget' }
    if (rules && rules.left > 0) return { step: 'check', action: 'plan', id: null, mayStartItself: !isStopped }
  }
  // compared in the words that the code does not bear out, a rule would differ from a handbook that is right
  if (check.numbers?.rules && check.numbers.rules.toAccept > 0) return null
  if (on.compare && compare.numbers!.planId !== null && write.numbers!.rules > 0) {
    const isNew = compare.state === 'not_begun' || compare.reason === 'rules_left'
    if (isNew || (compare.state === 'needs_you' && AGAIN.has(compare.reason))) return { step: 'compare', action: 'start', id: compare.numbers!.planId, mayStartItself: isNew || compare.reason === 'budget' }
  }
  return null
}
