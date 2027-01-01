/**
 * RPO-7.3: what the page of a long recovery run works out for itself (docs/specs/recovery-runs.md): its address, which
 * areas a filter shows, how long and how much in words, who may create what an area proposes, and the sentences for what
 * the API refuses. No React.
 */
import {
  CODE_OWNER_LIMITS,
  RECOVERY_ENDED,
  RECOVERY_LIMITS,
  type RecoveryArea,
  type RecoveryAreaState,
  type RecoveryDocument,
  type RecoveryError,
  type RecoveryLeftOut,
  type RecoveryPageKind,
  type RecoveryPause,
  type RecoveryRefusal,
  type RecoveryRun,
  type RecoveryRunState,
  type RecoveryTimeLeft,
} from '@nexgile/platform-client'
import { formatDollars, formatNumber, typedNumber } from '../../format'
import { codeOf, detailsOf, reasonOf, retryAfterOf } from '../../shell/errors'
import { applyProblem } from '../agent/chat/model'
import { leftOutPhrase } from '../code/left-out'
import { isOwnedBy } from '../code-owners/model'
import { missingLines, type RunLine } from '../design-map/map-run'
import { limitWords } from '../refusal-words'
import { specsProblem, type SpecsProblem } from '../specs-errors'

// ---- the address ----

/** What of the areas shows: one state, or those with documents that nobody created yet. */
export const AREA_FILTERS = ['all', 'review', 'running', 'waiting', 'done', 'failed', 'left_out'] as const
export type AreaFilter = (typeof AREA_FILTERS)[number]

/** OLD-3: which of the rules that a run read beside their code; those that wait for somebody first, to decide or to accept new words. */
export const RULE_SHOWN = ['person', 'to_accept', 'agrees', 'open', 'decided', 'skipped', 'all'] as const
export type RuleShown = (typeof RULE_SHOWN)[number]

export interface RecoveryQuery {
  /** WHL-7: Get started leads here to begin the whole product. */
  plan?: 'new'
  run: string | null
  show: AreaFilter
  repository: string | null
  /** RPO-12: only the areas with code of this owner (`NO_OWNER`: of nobody). */
  owner: string | null
  /** OLD-3: which of its rules the page shows; null: those that wait for a person. */
  rules: RuleShown | null
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const idOf = (value: string | null) => (value && UUID.test(value) ? value.toLowerCase() : null)

export function readRecoveryQuery(search: string): RecoveryQuery {
  const params = new URLSearchParams(search)
  const show = params.get('show')
  return { ...(params.get('plan') === 'new' ? { plan: 'new' as const } : {}), run: idOf(params.get('run')), show: AREA_FILTERS.find((f) => f === show) ?? 'all', repository: idOf(params.get('repository')), owner: params.get('owner')?.trim().slice(0, CODE_OWNER_LIMITS.nameChars) || null, rules: RULE_SHOWN.find((s) => s === params.get('rules')) ?? null }
}

/** #2231: the address names a run with what no run can have, such as a link that an email cut off: the newest run is not the one it means. */
export function namesLostRun(search: string): boolean {
  const run = new URLSearchParams(search).get('run')
  return Boolean(run) && idOf(run) === null
}

/** The query of the page's address; what is not this page's (`?chat=`) stays. */
export function recoverySearch(q: Partial<RecoveryQuery>, search = ''): string {
  const params = new URLSearchParams(search)
  for (const [name, value] of Object.entries({ plan: q.plan, run: q.run, show: q.show === 'all' ? null : q.show, repository: q.repository, owner: q.owner, rules: q.rules })) {
    if (value) params.set(name, value)
    else params.delete(name)
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

// ---- words ----

export const RUN_STATE_KEYS = {
  planning: 'specs.recovery.state.planning',
  reading: 'specs.recovery.state.reading',
  planned: 'specs.recovery.state.planned',
  running: 'specs.recovery.state.running',
  paused: 'specs.recovery.state.paused',
  done: 'specs.recovery.state.done',
  stopped: 'specs.recovery.state.stopped',
  failed: 'specs.recovery.state.failed',
} as const satisfies Record<RecoveryRunState, string>

/** A plan that somebody discarded: the run ended before it started, and nothing was read or proposed. */
export const wasDiscarded = (run: Pick<RecoveryRun, 'state' | 'startedAt'>): boolean => run.state === 'stopped' && run.startedAt === null

/** WHL-7: every feature of its tree had a page already, so it ended with the approval. */
export const wroteNothing = (run: Pick<RecoveryRun, 'state' | 'startedAt'>): boolean => run.state === 'done' && run.startedAt === null

/** OLD-3: it writes nothing, and checks rules that are there. */
export const isCheckRun = (run: Pick<RecoveryRun, 'kind'>): boolean => run.kind === 'check'
/** What ending a run is called: the button and the question that follows have the same words, for what there is until then. */
export function stopWords(run: Pick<RecoveryRun, 'kind' | 'state' | 'startedAt' | 'treeVersion'>) {
  if (run.state === 'reading') return { title: 'specs.recovery.stop.titleReading', text: 'specs.recovery.stop.textReading', save: 'specs.recovery.stop.reading' } as const
  if (run.startedAt === null && run.treeVersion !== undefined) return { title: 'specs.recovery.stop.titleTree', text: 'specs.recovery.stop.textTree', save: 'specs.recovery.tree.discard' } as const
  const isCheck = isCheckRun(run)
  if (run.startedAt === null) return { title: 'specs.recovery.stop.titlePlanned', text: isCheck ? 'specs.recovery.check.stop.planned' : 'specs.recovery.stop.textPlanned', save: 'specs.recovery.stop.discard' } as const
  return { title: 'specs.recovery.stop.title', text: isCheck ? 'specs.recovery.check.stop.text' : 'specs.recovery.stop.text', save: 'specs.recovery.stop.save' } as const
}

/** WHL-1: it has no areas and no tree yet: it is planned, or it reads, or it was paused while it did. */
export const isBeforePlan = (run: Pick<RecoveryRun, 'state' | 'reading'>): boolean => run.state === 'planning' || run.reading !== undefined

/** The run the page opens with, of the newest first: the one that goes on, if one does; a discarded plan hides no run that did something. */
export const openedRun = (runs: ReadonlyArray<Pick<RecoveryRun, 'id' | 'state' | 'startedAt'>>): string | null => (runs.find((r) => !wasDiscarded(r)) ?? runs[0])?.id ?? null

type Money = Pick<RecoveryRun, 'state' | 'pause' | 'budgetUsd' | 'leastBudgetUsd'>
/** WLK-2: it paused because its budget was used up. `lacks`: what is left is too little for its next part, so to go on would only pause it again; `raised`: somebody allowed more since. Null: neither. */
export function moneyOfPause({ state, pause, budgetUsd, leastBudgetUsd }: Money): 'lacks' | 'raised' | null {
  if (state !== 'paused' || pause !== 'budget' || budgetUsd === null || leastBudgetUsd === undefined) return null
  return budgetUsd < leastBudgetUsd ? 'lacks' : 'raised'
}

/** What a run that lacks money is offered: what the whole of it is expected to cost at most, in whole dollars. */
export const raiseOffered = (run: Pick<RecoveryRun, 'leastBudgetUsd' | 'estimate'>): number => Math.min(RECOVERY_LIMITS.budgetMaxUsd, Math.ceil(Math.max(run.leastBudgetUsd ?? 0, run.estimate?.highUsd ?? 0)))

export const PAUSE_KEYS = {
  person: 'specs.recovery.pause.person',
  budget: 'specs.recovery.pause.budget',
  daily_limit: 'specs.recovery.pause.dailyLimit',
  failures: 'specs.recovery.pause.failures',
  agent_unavailable: 'specs.recovery.pause.agentUnavailable',
  part: 'specs.recovery.pause.part',
  model_away: 'specs.recovery.pause.modelAway',
} as const satisfies Record<RecoveryPause, string>

export const AREA_STATE_KEYS = {
  waiting: 'specs.recovery.area.waiting',
  running: 'specs.recovery.area.running',
  done: 'specs.recovery.area.done',
  failed: 'specs.recovery.area.failed',
  left_out: 'specs.recovery.area.leftOut',
} as const satisfies Record<RecoveryAreaState, string>

/** What an area is called; in a run that is over nobody comes to one that waits. */
export const areaStateKey = (state: RecoveryAreaState, over: boolean) => (over && state === 'waiting' ? 'specs.recovery.area.unfinished' : AREA_STATE_KEYS[state])

export const FILTER_KEYS = {
  all: 'specs.recovery.show.all',
  review: 'specs.recovery.show.review',
  running: 'specs.recovery.show.running',
  waiting: 'specs.recovery.show.waiting',
  done: 'specs.recovery.show.done',
  failed: 'specs.recovery.show.failed',
  left_out: 'specs.recovery.show.leftOut',
} as const satisfies Record<AreaFilter, string>

export const filterKey = (filter: AreaFilter, over: boolean) => (over && filter === 'waiting' ? 'specs.recovery.show.unfinished' : FILTER_KEYS[filter])

/**
 * A place of an area as people read it. The plan writes `src/` for a folder with everything below it, `src/*` for the files
 * that stand in the folder itself, `*` for those at the root and `/` for the whole repository. `path`: what is a path.
 */
export function placeWords(path: string): { key: string | null; path: string | null } {
  if (path === '/') return { key: 'specs.recovery.area.wholeRepository', path: null }
  if (path === '*') return { key: 'specs.designDocs.coverage.rootFiles', path: null }
  return path.endsWith('/*') ? { key: 'specs.recovery.area.ownFiles', path: path.slice(0, -1) } : { key: null, path }
}

/** Why files are in no area, in words: those that are no code as the code coverage names them. */
export function leftOutWords({ reason, files }: Pick<RecoveryLeftOut, 'reason' | 'files'>): { key: string; values: Record<string, string | number> } {
  const values = { count: files, files: formatNumber(files) }
  if (reason === 'tests') return { key: 'specs.recovery.leftOut.tests', values }
  if (reason === 'covered') return { key: 'specs.recovery.leftOut.covered', values }
  if (reason === 'unused') return { key: 'specs.recovery.leftOut.unused', values }
  if (reason === 'plan_full') return { key: 'specs.recovery.leftOut.planFull', values: { ...values, max: formatNumber(RECOVERY_LIMITS.areas) } }
  return leftOutPhrase({ reason, label: null, files })
}

/** Why the last try of an area failed; another code has the general sentence. */
const AREA_ERROR_KEYS: Readonly<Record<string, string>> = {
  timeout: 'specs.recovery.failed.timeout',
  cost_limit: 'specs.recovery.failed.costLimit',
  lost: 'specs.recovery.failed.lost',
  no_documents: 'specs.recovery.failed.noDocuments',
  page_not_whole: 'specs.recovery.failed.pageNotWhole',
  tools_unreachable: 'specs.recovery.failed.toolsUnreachable',
  code_unavailable: 'specs.recovery.failed.codeUnavailable',
  context_full: 'specs.recovery.failed.contextFull',
  repository_removed: 'specs.recovery.failed.repositoryRemoved',
  running_limit: 'specs.recovery.failed.runningLimit',
  budget_ended: 'specs.recovery.failed.budgetEnded',
  mistakes: 'specs.recovery.failed.mistakes',
  canceled: 'specs.recovery.failed.canceled',
}
/** The same for a page of the design, which nobody can split. */
const PAGE_ERROR_KEYS: Readonly<Record<string, string>> = {
  cost_limit: 'specs.recovery.failed.pageCostLimit',
  context_full: 'specs.recovery.failed.pageContextFull',
  // no try failed: the program left it out (WLK-3)
  unchanged: 'specs.recovery.failed.pageUnchanged',
}
/** WHL-3: the same of a branch of a tree, which nobody divides and which goes on where it stopped. */
const BRANCH_ERROR_KEYS: Readonly<Record<string, string>> = {
  cost_limit: 'specs.recovery.branch.failed.costLimit',
  context_full: 'specs.recovery.branch.failed.contextFull',
  canceled: 'specs.recovery.branch.failed.canceled',
  branch_budget: 'specs.recovery.branch.failed.limit',
}
/** `mayTakeBack`: false where nobody can take it back in from here, as in a run that ended: then the words name the way that is left. */
export function areaErrorKey(code: string, of: 'area' | 'branch' | 'page' = 'area', mayTakeBack = true): string {
  if (code === 'unchanged' && of === 'page' && !mayTakeBack) return 'specs.recovery.failed.pageUnchangedThen'
  const own = of === 'page' ? PAGE_ERROR_KEYS : of === 'branch' ? BRANCH_ERROR_KEYS : AREA_ERROR_KEYS
  if (Object.hasOwn(own, code)) return own[code]!
  return Object.hasOwn(AREA_ERROR_KEYS, code) ? AREA_ERROR_KEYS[code]! : 'specs.recovery.failed.other'
}

/** DGN-2: what a page of the system's design is about. */
export const PAGE_KIND_KEYS = {
  overview: 'specs.recovery.pages.overview',
  part: 'specs.recovery.pages.part',
  piece: 'specs.recovery.pages.piece',
  features: 'specs.recovery.pages.features',
} as const satisfies Record<RecoveryPageKind, string>

/** WHL-3: what a branch writes now, or writes next. */
export const BRANCH_NOW_KEYS = {
  running: { feature: 'specs.recovery.branch.now.page', system_design: 'specs.recovery.branch.now.design', product: 'specs.recovery.branch.now.product' },
  waiting: { feature: 'specs.recovery.branch.next.page', system_design: 'specs.recovery.branch.next.design', product: 'specs.recovery.branch.next.product' },
} as const

/** How far the reading before the tree is; once the tree is made, how much of it is compared with what was read (WLK-1). The words of `text` take `count`, `read` and `parts`. */
export const readProgress = ({ read, parts, compared }: NonNullable<RecoveryRun['reading']>): { done: number; of: number; label: string; text: string } =>
  compared
    ? { ...compared, label: 'specs.recovery.readCompareLabel', text: 'specs.recovery.readCompare' }
    : { done: read, of: parts, label: 'specs.recovery.readProgressLabel', text: 'specs.recovery.readProgress' }

/** Why fewer agents write at the same time than could; null where so few have something left to write that nobody waits for that (WLK-1). */
export const fewerAtOnce = ({ state, atOnce, areas }: Pick<RecoveryRun, 'state' | 'atOnce' | 'areas'>): keyof typeof FEWER_KEYS | null =>
  state === 'running' && atOnce?.why && areas.waiting + areas.running > atOnce.now ? atOnce.why : null

/** WHL-3: why fewer branches write at the same time than could. */
export const FEWER_KEYS = { plan: 'specs.recovery.atOnce.plan', organisation: 'specs.recovery.atOnce.organisation' } as const

/** The area whose agent stopped last for no reason of its own: what the provider of the AI connection said then may be why. */
export const lastStopped = (areas: readonly RecoveryArea[]): RecoveryArea | null =>
  areas.reduce<RecoveryArea | null>((last, area) => (area.lastError === 'turn_failed' && (area.startedAt ?? '') >= (last?.startedAt ?? '') ? area : last), null)

/** Pauses that come from how the agents' work ended. */
const PAUSES_OF_WORK: ReadonlySet<string | null> = new Set(['agent_unavailable', 'failures'])

/**
 * The work of a run that ended without a reason of its own, for `JobTrouble`: of an area, or of the reading before there is one. Of that only the
 * run says that it failed, so what the provider said since the run began may be why. Null: nothing of the kind.
 */
export function endedWithoutReason(run: Pick<RecoveryRun, 'state' | 'pause' | 'createdAt' | 'restsUntil'>, areas: readonly RecoveryArea[]): { errorCode: string | null; at: string | null } | null {
  const area = lastStopped(areas)
  if (area) return { errorCode: area.lastError, at: area.startedAt }
  if (areas.length > 0) return null
  return run.restsUntil !== undefined || (run.state === 'paused' && PAUSES_OF_WORK.has(run.pause)) ? { errorCode: null, at: run.createdAt } : null
}

/** What the commit of an area says: that its files were read there, or only that they were counted for the plan. */
export const commitKey = (area: Pick<RecoveryArea, 'startedAt'>) => (area.startedAt ? 'specs.recovery.area.commit' : 'specs.recovery.area.planned')

/** Why a repository could not be read. */
export const REPOSITORY_ERROR_KEYS = {
  paused: 'specs.recovery.repository.paused',
  not_supported: 'specs.recovery.repository.notSupported',
  github_unavailable: 'specs.recovery.repository.unavailable',
  host_unavailable: 'specs.recovery.repository.unavailable',
  rate_limited: 'specs.recovery.repository.rateLimited',
  installation_suspended: 'specs.recovery.repository.connection',
  installation_removed: 'specs.recovery.repository.connection',
  access_refused: 'specs.recovery.repository.connection',
  missing_scope: 'specs.recovery.repository.connection',
  repository_removed: 'specs.recovery.repository.gone',
  reading_files: 'specs.recovery.repository.readingFiles',
  no_code: 'specs.recovery.repository.noCode',
  no_source: 'specs.recovery.repository.noSource',
  internal: 'specs.recovery.repository.internal',
} as const satisfies Record<RecoveryError, string>

/** US dollars, to the cent. */
export const usd = (amount: number): string => formatDollars(amount)
/** The text for what a step costs about, with its values: from one amount to another, or one amount when both are the same to the cent. */
export function aboutCost({ lowUsd, highUsd }: { lowUsd: number; highUsd: number }): [key: string, values: { low: string; high: string }] {
  const [low, high] = [usd(lowUsd), usd(highUsd)]
  return [low === high ? 'specs.oldSystem.next.costOne' : 'specs.oldSystem.next.cost', { low, high }]
}

/** A range of time in the largest unit that says something: "3 to 5 hours". */
export interface TimeWords {
  key: string
  low: number
  high: number
}
const RANGE_KEYS = {
  minutes: { about: 'specs.recovery.time.aboutMinutes', range: 'specs.recovery.time.rangeMinutes', upTo: 'specs.recovery.time.upToMinutes' },
  hours: { about: 'specs.recovery.time.aboutHours', range: 'specs.recovery.time.rangeHours', upTo: 'specs.recovery.time.upToHours' },
  days: { about: 'specs.recovery.time.aboutDays', range: 'specs.recovery.time.rangeDays', upTo: 'specs.recovery.time.upToDays' },
} as const

export function timeWords({ lowMinutes, highMinutes }: Pick<RecoveryTimeLeft, 'lowMinutes' | 'highMinutes'>): TimeWords {
  const [unit, size] = highMinutes <= 90 ? (['minutes', highMinutes <= 10 ? 1 : 5] as const) : highMinutes <= 36 * 60 ? (['hours', 60] as const) : (['days', 24 * 60] as const)
  // minutes stay minutes, in steps of five; the others are counted in their own size
  const count = (steps: number) => (unit === 'minutes' ? steps * size : steps)
  const low = count(Math.floor(lowMinutes / size))
  const high = count(Math.ceil(highMinutes / size))
  return { key: RANGE_KEYS[unit][low === 0 ? 'upTo' : low === high ? 'about' : 'range'], low, high }
}

/** How long a run took, in the largest unit: hours below two days, else days; at least a minute. */
export function tookWords(startedAt: string, endedAt: string): { key: string; count: number } {
  const minutes = Math.max(1, Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 60_000))
  if (minutes <= 90) return { key: 'specs.recovery.time.aboutMinutes', count: minutes }
  return minutes <= 48 * 60 ? { key: 'specs.recovery.time.aboutHours', count: Math.round(minutes / 60) } : { key: 'specs.recovery.time.aboutDays', count: Math.round(minutes / 60 / 24) }
}

// ---- the run ----

export const isOver = (run: Pick<RecoveryRun, 'state'>): boolean => RECOVERY_ENDED.includes(run.state)
/** What somebody presses at a run: it is so already when a colleague pressed the same a moment before, and then there is nothing to say. */
export function isAsPressed(run: Pick<RecoveryRun, 'state' | 'startedAt'>, press: 'pause' | 'goOn' | 'start' | 'stop'): boolean {
  if (press === 'pause') return run.state === 'paused'
  if (press === 'stop') return run.state === 'stopped'
  return run.state !== 'paused' && !isOver(run) && (press === 'goOn' || run.startedAt !== null)
}
/** Every area has ended, and the rules of the documents are read beside their code (OLD-3). */
export const isCheckingRules = ({ state, areas, rules }: Pick<RecoveryRun, 'state' | 'areas' | 'rules'>): boolean => state === 'running' && areas.waiting === 0 && areas.running === 0 && (rules?.open ?? 0) > 0
/** Every area has ended, and the run looks for features that describe the same thing. */
export const isComparing = (run: Pick<RecoveryRun, 'kind' | 'state' | 'areas' | 'rules' | 'pages'>): boolean => !isCheckRun(run) && run.state === 'running' && run.areas.waiting === 0 && run.areas.running === 0 && !isCheckingRules(run) && !isWritingPages(run)
/** DGN-2: the pages of the system's design are written, which come after everything else. */
export const isWritingPages = ({ state, areas, pages }: Pick<RecoveryRun, 'state' | 'areas' | 'pages'>): boolean =>
  state === 'running' && areas.waiting === 0 && areas.running === 0 && pages !== undefined && (pages.running > 0 || (pages.waiting > 0 && pages.done + pages.failed > 0))
/** The pages that the run writes: those that are left out are not; how many of them are written, or cannot be. */
export const pagesOf = ({ pages }: Pick<RecoveryRun, 'pages'>): { total: number; ended: number } =>
  pages ? { total: pages.waiting + pages.running + pages.done + pages.failed, ended: pages.done + pages.failed } : { total: 0, ended: 0 }
/** What the time that is left was worked out from: pages once no area is left and one of them has ended. */
export const isTimeOfPages = (run: Pick<RecoveryRun, 'areas' | 'pages'>): boolean => run.areas.waiting + run.areas.running === 0 && pagesOf(run).ended > 0
/** DGN-1: nothing is worked on yet but the map of the system. */
export const isDrawingMap = ({ state, map, areas }: Pick<RecoveryRun, 'state' | 'map' | 'areas'>): boolean => state === 'running' && areas.running === 0 && (map?.state === 'found' || map?.state === 'drawing')
/** What the run says of the map of the system, a sentence each: where it is, what the agent concluded, what waits, and what may be missing. */
export function mapLines(run: Pick<RecoveryRun, 'state' | 'startedAt'>, map: NonNullable<RecoveryRun['map']>): RunLine[] {
  const missing = missingLines(map)
  if (map.state === 'failed') return [{ key: 'specs.recovery.map.failed' }, ...missing]
  if (map.state !== 'drawn') {
    if (isOver(run)) return [{ key: 'specs.recovery.map.notDrawn' }]
    if (map.state === 'drawing') return [{ key: 'specs.recovery.map.drawing' }]
    if (run.startedAt !== null) return [{ key: 'specs.recovery.map.looking' }]
    return [map.parts > 0 ? { key: 'specs.recovery.map.found', values: { count: map.parts } } : { key: 'specs.recovery.map.foundNothing' }, ...missing]
  }
  const lines: Array<RunLine | false> = [
    map.parts > 0 ? { key: 'specs.recovery.map.drawn', values: { count: map.parts } } : { key: 'specs.recovery.map.nothing' },
    map.concluded > 0 && { key: 'specs.recovery.map.concluded', values: { count: map.concluded } },
    map.suggested > 0 && { key: 'specs.recovery.map.suggested', values: { count: map.suggested } },
    ...missing,
  ]
  return lines.filter((line) => line !== false)
}
/** The areas that the run is about: those that are left out are not. */
export const areasOf = ({ areas }: Pick<RecoveryRun, 'areas'>): number => areas.waiting + areas.running + areas.done + areas.failed
/** The agent worked, and nobody says what that cost: a model without a known price. */
export const withoutPrice = ({ areas, rules, spentUsd }: Pick<RecoveryRun, 'areas' | 'rules' | 'spentUsd'>): boolean => (areas.done > 0 || (rules !== undefined && rules.agree + rules.person + rules.decided > 0)) && spentUsd === 0

/** Nothing works on the area any more, so that what it proposed can be created. */
export const canReview = (run: Pick<RecoveryRun, 'state'>, area: Pick<RecoveryArea, 'state'>): boolean => isOver(run) || area.state === 'done' || area.state === 'failed'
export const waitsForReview = (run: Pick<RecoveryRun, 'state'>, area: Pick<RecoveryArea, 'state' | 'documents' | 'created'>): boolean => canReview(run, area) && area.documents > area.created

export function shownAreas(run: Pick<RecoveryRun, 'state'>, areas: readonly RecoveryArea[], { show, repository, owner }: Pick<RecoveryQuery, 'show' | 'repository' | 'owner'>): RecoveryArea[] {
  return areas.filter((a) => (show === 'all' || (show === 'review' ? waitsForReview(run, a) : a.state === show)) && (repository === null || a.repository.id === repository) && (owner === null || isOwnedBy(a, owner)))
}

/** An area whose plan a person may still change. */
export const canChange = (area: Pick<RecoveryArea, 'state'>): boolean => area.state === 'waiting' || area.state === 'failed' || area.state === 'left_out'
/** The areas that `area` can become one with. */
export const canJoin = (area: RecoveryArea, areas: readonly RecoveryArea[]): RecoveryArea[] =>
  areas.filter((a) => a.id !== area.id && !a.page && canChange(a) && a.repository.id === area.repository.id && a.repository.fullName === area.repository.fullName && a.files + area.files <= RECOVERY_LIMITS.filesPerAreaMax)

/** An area after its page was read again: the same object while it did not change, so that a row of 400 is not drawn again. */
export function kept(before: readonly RecoveryArea[] | null, now: readonly RecoveryArea[]): RecoveryArea[] {
  const known = new Map((before ?? []).map((a) => [a.id, a]))
  return now.map((a) => {
    const was = known.get(a.id)
    return was && was.version === a.version && was.position === a.position && was.created === a.created && was.changedFiles === a.changedFiles && was.chatId === a.chatId && was.page?.documentId === a.page?.documentId ? was : a
  })
}

/**
 * The areas as a person saw them when they opened a dialog. The page behind it is read again while they decide, and with the
 * newest version their change would take back what somebody else changed meanwhile without a word. Once they were told, `forget`:
 * the next press is about the areas of now.
 */
export function versionsSeen(areas: readonly RecoveryArea[]): { of(area: Pick<RecoveryArea, 'id' | 'version'>): number; forget(): void } {
  const seen = new Map(areas.map((a) => [a.id, a.version]))
  return { of: (area) => seen.get(area.id) ?? area.version, forget: () => seen.clear() }
}

// ---- creating the documents of an area ----

/** A document of the list. A feature and a system design can have the same name. */
export const documentKey = (d: Pick<RecoveryDocument, 'messageId' | 'proposalId'>): string => `${d.messageId}:${d.proposalId}`
/**
 * What "Create all" makes at first: every document that is not there, but one that the run would put together with another, and one
 * whose rules are still checked against the code: what is corrected after it is created no longer goes into it by itself.
 */
export const chosenFirst = (documents: readonly RecoveryDocument[], userId: string): string[] => documents.filter((d) => mayCreate(d, userId) && d.sameAs === null && d.rulesOpen === 0).map(documentKey)
/** The choice once the documents are read again: what somebody chose or left stays, and one whose rules are checked meanwhile is made too. */
export function chosenAfter(chosen: ReadonlySet<string>, touched: ReadonlySet<string>, before: readonly RecoveryDocument[], now: readonly RecoveryDocument[], userId: string): ReadonlySet<string> {
  const waited = new Set(before.filter((d) => d.rulesOpen > 0).map(documentKey))
  return new Set([...chosen, ...chosenFirst(now, userId).filter((key) => waited.has(key) && !touched.has(key))])
}
/** Only the person whose chat proposes it creates a document. */
export const mayCreate = (d: Pick<RecoveryDocument, 'created' | 'chatId' | 'chatOf'>, userId: string): boolean => !d.created && d.chatId !== null && d.chatOf?.id === userId

/** By their keys. */
export interface CreateResult {
  created: string[]
  /** What could not be created, though the others could: its name is in use. */
  refused: string[]
  /** What was created without all of its text: how many sections are missing in it. */
  short: Record<string, number>
}

/** How many of what somebody had created here are there, also those whose answer was lost on its way and that the list names as created since. */
export const createdHere = (documents: readonly RecoveryDocument[], made: ReadonlySet<string>, tried: ReadonlySet<string>): number =>
  documents.filter((d) => made.has(documentKey(d)) || (d.created && tried.has(documentKey(d)))).length

const RATE_WAITS = 5
const sleep = (seconds: number) => new Promise<void>((resolve) => setTimeout(resolve, seconds * 1000))

/**
 * Creates documents one after another, each from its proposal, in the order of the list, until `going` says no. One that
 * somebody created meanwhile counts as created; one whose name is in use by now is left out; a rate limit is waited out.
 * Anything else ends it with what is there until then, and the same call goes on from there.
 */
export async function createDocuments(documents: readonly RecoveryDocument[], { create, onStep, going = () => true, wait = sleep }: { /** Answers how many sections of its text did not arrive in the document. */ create(d: RecoveryDocument): Promise<number>; onStep(result: CreateResult): void; going?(): boolean; wait?(seconds: number): Promise<void> }): Promise<CreateResult> {
  const result: CreateResult = { created: [], refused: [], short: {} }
  for (const d of documents) {
    for (let waits = 0; going(); waits++) {
      try {
        const missing = await create(d)
        result.created.push(documentKey(d))
        if (missing > 0) result.short[documentKey(d)] = missing
      } catch (error) {
        const code = codeOf(error)
        if (code === 'rate_limited' && waits < RATE_WAITS) {
          await wait(retryAfterOf(error))
          continue
        }
        if (code === 'proposal_applied') result.created.push(documentKey(d))
        else if (code === 'name_taken' || code === 'export_path_taken') result.refused.push(documentKey(d))
        else throw error
      }
      break
    }
    if (!going()) break
    onStep({ created: [...result.created], refused: [...result.refused], short: { ...result.short } })
  }
  return result
}

// ---- what the API refuses ----

/** `stale`: what the page shows is not what is there any more, so it reads it again. */
export type RecoveryProblem = SpecsProblem & { stale?: boolean }

const REFUSAL_KEYS = {
  recovery_active: 'specs.recovery.errors.active',
  recovery_no_repository: 'specs.recovery.errors.noRepository',
  recovery_no_budget: 'specs.recovery.errors.noBudget',
  recovery_no_areas: 'specs.recovery.errors.noAreas',
  recovery_budget_spent: 'specs.recovery.errors.budgetSpent',
  recovery_budget_below_spent: 'specs.recovery.errors.belowSpent',
  recovery_state: 'specs.recovery.errors.state',
  recovery_area_started: 'specs.recovery.errors.areaStarted',
  recovery_other_repository: 'specs.recovery.errors.otherRepository',
  recovery_area_too_large: 'specs.recovery.errors.tooLarge',
  recovery_no_rules: 'specs.recovery.errors.noRules',
  recovery_tree: 'specs.recovery.errors.tree',
  recovery_page: 'specs.recovery.errors.page',
  recovery_model_away: 'specs.recovery.errors.modelAway',
  recovery_model_changed: 'specs.recovery.errors.modelChanged',
  recovery_branch_budget: 'specs.recovery.errors.branchBudget',
} as const satisfies Record<RecoveryRefusal, string>
/** Refusals about what the person sees; every other one means that somebody else was faster. */
const NOT_STALE: ReadonlySet<string> = new Set(['recovery_branch_budget', 'recovery_no_repository', 'recovery_no_budget', 'recovery_no_areas', 'recovery_other_repository', 'recovery_area_too_large', 'recovery_no_rules', 'recovery_tree', 'recovery_page', 'recovery_model_away'])

/** Why a document could not be created, and so the ones after it. */
export function createProblem(error: unknown): SpecsProblem {
  const limit = codeOf(error) === 'limit_reached' ? (detailsOf(error) as { limit?: unknown; max?: unknown } | null) : null
  if (typeof limit?.max === 'number') {
    if (limit.limit === 'features_per_project') return { key: 'specs.recovery.errors.tooManyFeatures', values: { max: formatNumber(limit.max) } }
    if (limit.limit === 'design_documents_per_project') return { key: 'specs.recovery.errors.tooManyDesigns', values: { max: formatNumber(limit.max) } }
  }
  return applyProblem(error)
}

export function recoveryProblem(error: unknown): RecoveryProblem {
  const reason = reasonOf(error)
  if (reason && Object.hasOwn(REFUSAL_KEYS, reason)) return { key: REFUSAL_KEYS[reason as RecoveryRefusal], values: { max: RECOVERY_LIMITS.filesPerAreaMax }, ...(NOT_STALE.has(reason) ? {} : { stale: true }) }
  const code = codeOf(error)
  if (code === 'version_conflict') return { key: 'specs.recovery.errors.changed', stale: true }
  if (code === 'agent_not_ready') return { key: 'specs.recovery.errors.agentNotReady' }
  if (code === 'not_found') return { key: 'specs.recovery.errors.gone', stale: true }
  if (code === 'limit_reached') return limitWords(error) ?? { key: 'specs.recovery.errors.tooManyAreas', values: { max: RECOVERY_LIMITS.areas } }
  return { ...specsProblem(error), ...(code === 'feature_disabled' ? { stale: true } : {}) }
}

// ---- what a person types ----

/** An amount of money as typed, with a point or a comma before the cents ("120", "12.50", "12,5"); null: it is none. */
export function amountOf(typed: string): number | null {
  const text = typedNumber(typed).replace(/^\$\s*/, '')
  return /^\d{1,9}(?:[.,]\d{1,2})?$/.test(text) ? Number(text.replace(',', '.')) : null
}

export function wholeOf(typed: string): number | null {
  const text = typed.trim()
  return /^\d{1,9}$/.test(text) ? Number(text) : null
}
