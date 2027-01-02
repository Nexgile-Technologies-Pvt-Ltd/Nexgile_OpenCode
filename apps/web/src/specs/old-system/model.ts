/**
 * OLD-1: the words and numbers of **What the old system does**, its address, and what a person types there. Apart from React and
 * requests.
 */
import {
  CODE_SORT_LIMITS,
  OLD_SYSTEM_LIMITS,
  OLD_SYSTEM_STEPS,
  type CodePieceDecider,
  type CodeSort,
  type CodeSortKind,
  type OldSystem,
  type OldSystemAutoError,
  type OldSystemNumbers,
  type OldSystemReason,
  type OldSystemState,
  type OldSystemStep,
  type OldSystemStepName,
  type OldSystemStepOf,
  type RecoveryError,
} from '@nexgile/platform-client'
import { formatDate, formatList, formatNumber, formatPercent, numberFormat } from '../../format'
import { codeOf, detailString, reasonOf } from '../../shell/errors'
import { CHANGED_MEANWHILE } from '../components/SavedMeanwhile'
import { agentProblem } from '../agent/model'
import { countsOf } from '../old-specs/differences-model'
import { errorWords, type Words } from '../old-specs/model'
import { amountOf, recoveryProblem, REPOSITORY_ERROR_KEYS, usd } from '../recovery/model'
import { figureWords, gradedPercent, isCertain } from '../rule-samples/model'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { compareNames } from '../by-name'

export type Translate = (key: string, values?: Record<string, string | number>) => string

// ---- the address ----

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export interface OldSystemQuery {
  /** Null: the first one by its name. */
  system: string | null
  /** The step whose work shows; null: the one that somebody has to look at. */
  step: OldSystemStepName | null
}

export function readOldSystemQuery(search: string): OldSystemQuery {
  const params = new URLSearchParams(search)
  const system = params.get('system')
  return { system: system && UUID.test(system) ? system.toLowerCase() : null, step: OLD_SYSTEM_STEPS.find((s) => s === params.get('step')) ?? null }
}

/** What the steps keep in the address for themselves: it goes with the step. */
const OF_A_STEP = ['show', 'repository', 'owner', 'rules', 'pieces', 'sheet', 'sample'] as const

/** The query of the page with another system or step; what is not the page's (`?chat=`) stays. */
export function oldSystemSearch(q: OldSystemQuery, search = ''): string {
  const params = new URLSearchParams(search)
  for (const name of OF_A_STEP) params.delete(name)
  for (const [name, value] of Object.entries(q)) {
    if (value) params.set(name, value)
    else params.delete(name)
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

// ---- the steps ----

export const STEP_KEYS = {
  read: 'specs.oldSystem.step.read',
  sort: 'specs.oldSystem.step.sort',
  write: 'specs.oldSystem.step.write',
  check: 'specs.oldSystem.step.check',
  compare: 'specs.oldSystem.step.compare',
  experts: 'specs.oldSystem.step.experts',
  publish: 'specs.oldSystem.step.publish',
} as const satisfies Record<OldSystemStepName, string>

/** What all steps that are left cost together, with their names, and that a comparison is not in it while no old handbook is chosen. Empty when only one of them has a price. */
export function wholeWords({ next, steps }: Pick<OldSystem, 'next' | 'steps'>, t: Translate, locale: string): string {
  const whole = next?.whole
  if (!whole) return ''
  const names = formatList(whole.steps.map((step) => t(STEP_KEYS[step])), { locale })
  const compare = steps.find((s) => s.step === 'compare')
  const isWithout = compare?.step === 'compare' && compare.state !== 'unavailable' && compare.numbers !== null && compare.numbers.planId === null
  return [t('specs.oldSystem.next.whole', { steps: names, low: usd(whole.lowUsd), high: usd(whole.highUsd) }), ...(isWithout ? [t('specs.oldSystem.next.wholeWithout')] : [])].join(' ')
}

const STATE_KEYS = {
  not_begun: 'specs.oldSystem.state.notBegun',
  going: 'specs.oldSystem.state.going',
  needs_you: 'specs.oldSystem.state.needsYou',
  done: 'specs.oldSystem.state.done',
  unavailable: 'specs.oldSystem.state.unavailable',
} as const satisfies Record<OldSystemState, string>
/** Who may only read is not the one that a step waits for. */
export const stateKey = (state: OldSystemState, mayAct: boolean): string => (state === 'needs_you' && !mayAct ? 'specs.oldSystem.state.needsSomebody' : STATE_KEYS[state])

/** Why a step is where it is, in a sentence; nothing to say where the state says all. */
const REASON_KEYS = {
  repository_failed: 'specs.oldSystem.reason.repositoryFailed',
  no_code: 'specs.oldSystem.reason.noCode',
  switched_off: 'specs.oldSystem.reason.switchedOff',
  pieces_to_decide: 'specs.oldSystem.reason.piecesToDecide',
  planning: 'specs.oldSystem.reason.planning',
  planned: 'specs.oldSystem.reason.planned',
  no_areas: 'specs.oldSystem.reason.noAreas',
  plan_failed: 'specs.oldSystem.reason.planFailed',
  documents_to_review: 'specs.oldSystem.reason.documentsToReview',
  texts_to_accept: 'specs.oldSystem.reason.textsToAccept',
  areas_failed: 'specs.oldSystem.reason.areasFailed',
  without_run: 'specs.oldSystem.reason.withoutRun',
  rules_to_decide: 'specs.oldSystem.reason.rulesToDecide',
  words_to_accept: 'specs.oldSystem.reason.wordsToAccept',
  rules_left: 'specs.oldSystem.reason.rulesLeft',
  features_left: 'specs.oldSystem.reason.featuresLeft',
  no_handbook: 'specs.oldSystem.reason.noHandbook',
  points: 'specs.oldSystem.reason.points',
  differences_to_decide: 'specs.oldSystem.reason.differencesToDecide',
  answers_to_read: 'specs.oldSystem.reason.answersToRead',
  below_goal: 'specs.oldSystem.reason.belowGoal',
  person: 'specs.oldSystem.reason.person',
  stopped: 'specs.oldSystem.reason.stopped',
  budget: 'specs.oldSystem.reason.budget',
  daily_limit: 'specs.oldSystem.reason.dailyLimit',
  failures: 'specs.oldSystem.reason.failures',
  agent_unavailable: 'specs.oldSystem.reason.agentUnavailable',
  model_away: 'specs.oldSystem.reason.modelAway',
  part: 'specs.oldSystem.reason.part',
} as const satisfies Record<OldSystemReason, string>

/** The number that the sentence of a reason is about. */
function numberOf(step: OldSystemStep): number {
  if (step.step === 'read') return step.numbers?.repositories.failed ?? 0
  if (step.step === 'sort') return step.numbers?.person ?? 0
  if (step.step === 'write') return (step.reason === 'areas_failed' ? step.numbers?.areas.failed : step.reason === 'texts_to_accept' ? step.numbers?.toAccept : step.numbers?.toReview) ?? 0
  if (step.step === 'check') return (step.reason === 'rules_to_decide' ? step.numbers?.rules?.person : step.reason === 'words_to_accept' ? step.numbers?.rules?.toAccept : step.reason === 'rules_left' ? step.numbers?.rules?.left : step.numbers && step.numbers.features - step.numbers.looked) ?? 0
  if (step.step === 'compare') return step.reason === 'rules_left' ? (step.numbers?.rules?.left ?? 0) : countsOf(step.numbers?.kinds ?? [], null).open
  return step.step === 'experts' ? (step.numbers?.toRead ?? 0) : 0
}
/** The one person who can go on with this step, when that is somebody else: the documents of a run are created by whom it worked for. */
export function whoseTurn(step: OldSystemStep, userId: string | undefined): NonNullable<OldSystemNumbers<'write'>['toReviewBy']> | null {
  const by = step.step === 'write' && step.reason === 'documents_to_review' ? step.numbers?.toReviewBy : null
  return by && by.id !== userId ? by : null
}

export function reasonWords(step: OldSystemStep, userId?: string): Words | null {
  if (step.state === 'unavailable') return { key: 'specs.oldSystem.reason.unavailable' }
  if (step.reason === null) return null
  const count = numberOf(step)
  const name = whoseTurn(step, userId)?.name
  return name ? { key: 'specs.oldSystem.reason.documentsToReviewBy', values: { count, number: formatNumber(count), name } } : { key: step.step === 'compare' && step.reason === 'rules_left' ? 'specs.oldSystem.reason.rulesToCompare' : REASON_KEYS[step.reason], values: { count, number: formatNumber(count) } }
}

export interface Card {
  main: string
  line: string
}

/** The number of a step and the line under it. A step without a number says what it will bring. */
export function cardOf(step: OldSystemStep, t: Translate): Card {
  const n = (count: number) => ({ count, number: formatNumber(count) })
  const notYet = (line: string): Card => ({ main: t('specs.oldSystem.card.notYet'), line: t(line) })
  if (step.state === 'unavailable' || step.numbers === null) return { main: '–', line: t('specs.oldSystem.card.unavailable') }
  switch (step.step) {
    case 'read': {
      const { files, programs, jobs } = step.numbers
      if (programs + jobs > 0) return { main: formatNumber(programs + jobs), line: t('specs.oldSystem.card.programs', n(programs + jobs)) }
      return files > 0 || step.reason === 'no_code' ? { main: formatNumber(files), line: t('specs.oldSystem.card.files', n(files)) } : notYet('specs.oldSystem.card.readLater')
    }
    case 'sort': {
      const { businessShare, person } = step.numbers
      if (businessShare === null) return notYet('specs.oldSystem.card.sortLater')
      return { main: formatPercent(businessShare), line: person > 0 ? t('specs.oldSystem.card.businessAndPerson', n(person)) : t('specs.oldSystem.card.business') }
    }
    case 'write': {
      const { rules, toReview, toAccept, rulesWaiting } = step.numbers
      if (rules + toReview + toAccept + rulesWaiting === 0) return notYet('specs.oldSystem.card.writeLater')
      // "0 rules" alone reads as if nothing had been written, while the documents that wait hold many
      const said = rulesWaiting > 0 ? t('specs.oldSystem.card.rulesOf', { all: formatNumber(rules + rulesWaiting) }) : t('specs.oldSystem.card.rules', n(rules))
      const line = toReview > 0 ? t('specs.oldSystem.card.rulesAndReview', { ...n(toReview), rules: said }) : toAccept > 0 ? t('specs.oldSystem.card.rulesAndAccept', { ...n(toAccept), rules: said }) : said
      return { main: formatNumber(rules), line }
    }
    case 'check': {
      const { rules, looked, same, different, onlyDocument, onlyCode } = step.numbers
      if (rules && rules.withCode > rules.left) {
        // the rules that wait for somebody say more than those that are settled
        const line = rules.person > 0 ? t('specs.oldSystem.card.agreeAndPerson', n(rules.person)) : rules.toAccept > 0 ? t('specs.oldSystem.card.agreeAndAccept', n(rules.toAccept)) : rules.again > 0 ? t('specs.oldSystem.card.agreeWrittenAgain', n(rules.again)) : t('specs.oldSystem.card.agree', n(rules.agree))
        return { main: formatNumber(rules.agree), line }
      }
      if (rules && rules.withCode > 0) return notYet('specs.oldSystem.card.checkRulesLater')
      const again = different + onlyDocument + onlyCode
      if (looked === 0) return notYet('specs.oldSystem.card.checkLater')
      return { main: formatNumber(same), line: again > 0 ? t('specs.oldSystem.card.agreeAndAgain', n(again)) : t('specs.oldSystem.card.agree', n(same)) }
    }
    case 'compare': {
      const { planId, compared, kinds } = step.numbers
      const { open, asked, decided } = countsOf(kinds, null)
      const settled = asked + decided
      if (step.reason === 'no_handbook') return notYet('specs.oldSystem.card.noHandbook')
      if (planId === null || (compared === 0 && open + settled === 0)) return notYet('specs.oldSystem.card.compareLater')
      // the number is the sum of the bars: those that wait for somebody
      return { main: formatNumber(open), line: settled > 0 ? t('specs.oldSystem.card.differAndSettled', { ...n(open), settled: formatNumber(settled) }) : t('specs.oldSystem.card.differ', n(open)) }
    }
    case 'experts': {
      const { asked, confirmed, sample } = step.numbers
      if (sample && sample.state === 'open') return { main: formatPercent(gradedPercent(sample)), line: t('specs.oldSystem.card.sampleGraded') }
      if (sample?.figure) {
        const { share, from, to } = figureWords(sample.figure)
        return { main: share, line: isCertain(sample.figure) ? t('specs.oldSystem.card.sampleAll') : t('specs.oldSystem.card.sampleRight', { from, to }) }
      }
      return asked === 0 ? notYet('specs.oldSystem.card.expertsLater') : { main: formatNumber(confirmed), line: t('specs.oldSystem.card.confirmed', n(asked)) }
    }
    case 'publish': {
      const { newest } = step.numbers
      return newest ? { main: formatNumber(newest.rules), line: t('specs.oldSystem.card.published', { count: newest.rules, date: formatDate(newest.at) }) } : notYet('specs.oldSystem.card.publish')
    }
  }
}

export const stepOf = <N extends OldSystemStepName>(system: Pick<OldSystem, 'steps'>, name: N): OldSystemStepOf<N> => system.steps.find((s) => s.step === name) as OldSystemStepOf<N>

/** There are rules, and nobody published them. */
export const isToPublish = (system: Pick<OldSystem, 'steps'>): boolean => {
  const { state, reason } = stepOf(system, 'publish')
  return state === 'not_begun' && reason === null && hasRules(system)
}
export const hasRules = (system: Pick<OldSystem, 'steps'>): boolean => (stepOf(system, 'write').numbers?.rules ?? 0) > 0

/** The step that the page opens with: the next one, else what waits for a person, what goes on, or the last one that is done. */
export function stepInFocus({ steps, next }: Pick<OldSystem, 'steps' | 'next'>): OldSystemStepName {
  if (next) return next.step === 'sort' && next.action === 'plan' ? 'read' : next.step
  const first = (state: OldSystemState) => steps.find((s) => s.state === state)?.step
  return first('needs_you') ?? first('going') ?? steps.findLast((s) => s.state === 'done')?.step ?? 'read'
}

/** Where the whole of it stands, for the bar of the page. */
export function standsAt(system: Pick<OldSystem, 'steps' | 'next'>, mayAct: boolean, userId?: string): { step: OldSystemStepName | null; state: string; tone: 'neutral' | 'accent' | 'good' | 'wait' } {
  // where nothing may be published, publishing is not what is missing
  const known = system.steps.filter((s) => s.step !== 'publish' || s.reason !== 'switched_off')
  if (known.every((s) => s.state === 'done')) return { step: null, state: 'specs.oldSystem.state.allDone', tone: 'good' }
  const going = known.find((s) => s.state === 'going')
  const waits = known.find((s) => s.state === 'needs_you')
  // with nothing to go on with: what nobody has begun, before the last one that is done
  const left = system.next === null ? known.find((s) => s.state === 'not_begun' && s.reason === null) : undefined
  const step = waits ?? going ?? left ?? known.find((s) => s.step === stepInFocus(system))!
  return { step: step.step, state: stateKey(step.state, mayAct && !whoseTurn(step, userId)), tone: step === waits ? 'wait' : step === going ? 'accent' : 'neutral' }
}

// ---- the system ----

/** "1.8 million": a number of lines as people say it. */
const roughly = (count: number, locale: string): string => numberFormat(locale, count < 10_000 ? {} : { notation: 'compact', compactDisplay: 'long', maximumSignificantDigits: 2 }).format(count)

/** "COBOL and Assembly, 1.8 million lines"; nothing before the code is read. */
export function sizeOf(system: Pick<OldSystem, 'steps'>, t: Translate, { locale, list }: { locale: string; list(names: string[]): string }): string | null {
  const read = stepOf(system, 'read').numbers
  if (!read || read.files === 0) return null
  const named = read.languages.flatMap((l) => (l.language === null ? [] : [l.language]))
  const names = named.slice(0, named.length === LANGUAGES_NAMED + 1 ? named.length : LANGUAGES_NAMED)
  const size = read.lines > 0 ? t('specs.oldSystem.lines', { count: read.lines, number: roughly(read.lines, locale) }) : t('specs.oldSystem.files', { count: read.files, number: formatNumber(read.files, { locale }) })
  if (names.length === 0) return size
  const more = named.length > names.length
  return t('specs.oldSystem.size', { languages: more ? list([...names, t('specs.oldSystem.moreLanguages', { count: named.length - names.length })]) : list(names), size })
}
/** So many languages stand in the line at the top; Read names the others. */
const LANGUAGES_NAMED = 3

export const nameFault = (name: string): 'missing' | 'too_long' | null => (name.trim() === '' ? 'missing' : [...name.trim()].length > OLD_SYSTEM_LIMITS.nameChars ? 'too_long' : null)
/** An amount for the steps that go on by themselves. */
export const autoFault = (typed: string): boolean => {
  const amount = amountOf(typed)
  return amount === null || amount < OLD_SYSTEM_LIMITS.autoMinUsd || amount > OLD_SYSTEM_LIMITS.autoMaxUsd
}

export const AUTO_ERROR_KEYS = {
  budget: 'specs.oldSystem.auto.error.budget',
  not_allowed: 'specs.oldSystem.auto.error.notAllowed',
  agent_unavailable: 'specs.oldSystem.auto.error.agentUnavailable',
} as const satisfies Record<OldSystemAutoError, string>
/** What goes on by itself: the next step now, once a person has done something, or only new code. The second: no amount stops it. */
export const AUTO_KEYS = { on: 'specs.oldSystem.auto.on', after: 'specs.oldSystem.auto.after', none: 'specs.oldSystem.auto.none' } as const
export const AUTO_WITHOUT_PRICE_KEYS = { on: 'specs.oldSystem.auto.withoutPrice.on', after: 'specs.oldSystem.auto.withoutPrice.after', none: 'specs.oldSystem.auto.withoutPrice.none' } as const

// ---- the code that is sorted ----

export const KIND_KEYS = {
  business: 'specs.codeSort.kind.business',
  technical: 'specs.codeSort.kind.technical',
  mixed: 'specs.codeSort.kind.mixed',
} as const satisfies Record<CodeSortKind, string>

/** What a piece is called in its language; one that the app does not know is "code". */
const WHAT_KEYS: Readonly<Record<string, string>> = {
  function: 'specs.codeSort.what.function',
  paragraph: 'specs.codeSort.what.paragraph',
  section: 'specs.codeSort.what.section',
  step: 'specs.codeSort.what.step',
  rule: 'specs.codeSort.what.rule',
  declarations: 'specs.codeSort.what.declarations',
  lines: 'specs.codeSort.what.lines',
}
export const whatKey = (what: string): string => (Object.hasOwn(WHAT_KEYS, what) ? WHAT_KEYS[what]! : WHAT_KEYS.lines!)
export const DECIDER_KEYS = { two: 'specs.codeSort.by.two', three: 'specs.codeSort.by.three', person: 'specs.codeSort.by.person' } as const satisfies Record<CodePieceDecider, string>

/** Which pieces the list shows. */
export const PIECE_FILTERS = ['all', 'business', 'technical', 'mixed', 'person', 'waiting'] as const
export type PieceFilter = (typeof PIECE_FILTERS)[number]
export const FILTER_KEYS = {
  all: 'specs.codeSort.show.all',
  ...KIND_KEYS,
  person: 'specs.codeSort.show.person',
  waiting: 'specs.codeSort.show.waiting',
} as const satisfies Record<PieceFilter, string>
export const readPieceFilter = (search: string): PieceFilter => PIECE_FILTERS.find((f) => f === new URLSearchParams(search).get('pieces')) ?? 'all'
export function pieceFilterSearch(filter: PieceFilter, search: string): string {
  const params = new URLSearchParams(search)
  if (filter === 'all') params.delete('pieces')
  else params.set('pieces', filter)
  const text = params.toString()
  return text ? `?${text}` : ''
}
export const pieceQuery = (filter: PieceFilter) => (filter === 'all' ? {} : filter === 'person' || filter === 'waiting' ? { state: filter } : { kind: filter })
export const numberOfPieces = (sort: Pick<CodeSort, 'all' | 'kinds' | 'person' | 'waiting'>, filter: PieceFilter): number => (filter === 'all' || filter === 'person' || filter === 'waiting' ? sort[filter] : sort.kinds[filter]).pieces

/** Where the sorting stands, in a sentence or two. */
export function sortWords(sort: Pick<CodeSort, 'state' | 'pause' | 'error' | 'waiting' | 'person' | 'all'>): Words[] {
  const waiting = { count: sort.waiting.pieces, number: formatNumber(sort.waiting.pieces) }
  const person = { count: sort.person.pieces, number: formatNumber(sort.person.pieces) }
  const left: Words[] = sort.person.pieces > 0 ? [{ key: 'specs.codeSort.now.person', values: person }] : []
  if (sort.state === 'draft') return [{ key: sort.all.pieces === 0 ? 'specs.codeSort.now.empty' : 'specs.codeSort.now.draft', values: waiting }, ...left]
  if (sort.state === 'running') return [{ key: 'specs.codeSort.now.running', values: waiting }, ...left]
  if (sort.state === 'stopped') return [{ key: 'specs.codeSort.now.stopped', values: waiting }, ...left]
  // what waits for a person stands above it, in the reason of the step
  if (sort.state === 'done') return [{ key: sort.waiting.pieces > 0 ? 'specs.codeSort.now.newCode' : left.length > 0 ? 'specs.codeSort.now.doneOthers' : 'specs.codeSort.now.done', values: waiting }]
  switch (sort.pause) {
    case 'budget':
      return [{ key: 'specs.codeSort.pause.budget', values: waiting }, ...left]
    case 'daily_limit':
      return [{ key: 'specs.codeSort.pause.dailyLimit' }, ...left]
    case 'failures':
      return [{ key: 'specs.codeSort.pause.failures' }, ...(sort.error ? [errorWords(sort.error)] : []), ...left]
    default:
      return [{ key: sort.error === 'no_access' ? 'specs.codeSort.pause.noAccess' : 'specs.codeSort.pause.agentUnavailable' }, ...(sort.error && sort.error !== 'no_access' ? [errorWords(sort.error)] : []), ...left]
  }
}

/** Why a repository's code could not be read. */
export const repositoryErrorKey = (error: string | null): string => (error !== null && Object.hasOwn(REPOSITORY_ERROR_KEYS, error) ? REPOSITORY_ERROR_KEYS[error as RecoveryError] : REPOSITORY_ERROR_KEYS.internal)

// ---- what the API refuses ----

/** `stale`: what the page shows is not what is there any more, so it reads it again. `isGone`: the system itself. */
export type OldSystemProblem = SpecsProblem & { stale?: boolean; isGone?: boolean }

/**
 * The repositories that the dialog of a system offers, by name: its own, the free ones, and those that were `asked` for when no answer
 * came. The system may be made by then, so that they are no longer free: the same press once more has to send the same.
 */
export function repositoryChoices<R extends { id: string; fullName: string }>(own: readonly R[], free: readonly R[], asked: readonly R[]): R[] {
  return [...new Map([...asked, ...free, ...own].map((r) => [r.id, r])).values()].toSorted((a, b) => compareNames(a.fullName, b.fullName))
}

export function oldSystemProblem(error: unknown): OldSystemProblem {
  const reason = reasonOf(error)
  // by another system, or by a sorting that is there already
  if (reason === 'repository_taken') return { key: detailString(error, 'systemId') ? 'specs.oldSystem.error.repositoryTaken' : 'specs.codeSort.error.repositoryTaken', stale: true }
  if (reason === 'no_repository') return { key: 'specs.oldSystem.error.noRepository', stale: true }
  if (reason === 'too_many_systems') return { key: 'specs.oldSystem.error.tooMany', values: { max: OLD_SYSTEM_LIMITS.systems }, stale: true }
  if (reason === 'too_many_sorts') return { key: 'specs.codeSort.error.tooMany', values: { max: CODE_SORT_LIMITS.sorts }, stale: true }
  if (reason === 'changed_meanwhile') return CHANGED_MEANWHILE
  if (reason === 'sort_state') return { key: 'specs.codeSort.error.state', stale: true }
  if (reason?.startsWith('recovery_')) return recoveryProblem(error)
  const code = codeOf(error)
  // it says what is missing: a connection, or the person's own
  if (code === 'agent_not_ready') return agentProblem(error)
  if (code === 'not_found') return { key: 'specs.oldSystem.error.gone', stale: true, isGone: true }
  if (code === 'feature_disabled') return { ...specsProblem(error), stale: true }
  return specsProblem(error)
}
