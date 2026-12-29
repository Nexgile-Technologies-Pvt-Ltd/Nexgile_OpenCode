/** RUL-9: the words of **Old specs**, what its address names, and what a person types. Apart from React and requests. */
import {
  AGENT_JOB_ERRORS,
  OLD_SPEC_DIFFERENCE_KINDS,
  OLD_SPEC_DIFFERENCE_LIMITS,
  OLD_SPEC_DIFFERENCE_STATES,
  OLD_SPEC_LIMITS,
  OLD_SPEC_VERDICTS,
  type OldSpecDifferenceKind,
  type OldSpecDifferenceState,
  type OldSpecFile,
  type OldSpecFinding,
  type OldSpecLeftOut,
  type OldSpecPlace,
  type OldSpecPlan,
  type OldSpecPlanHead,
  type OldSpecPlanState,
  type OldSpecVerdict,
  RESTRICTED_SOURCES_REASON,
} from '@nexgile/platform-client'
import { codeOf, detailString, reasonOf } from '../../shell/errors'
import { agentProblem } from '../agent/model'
import { amountOf } from '../recovery/model'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export interface Words {
  key: string
  values?: Record<string, string | number>
}

// ---- what the address names ----

export const SHOWN = ['files', 'differs', 'only_old'] as const
export type Shown = (typeof SHOWN)[number]
export const CODE_STATES = ['found', 'otherwise', 'not_found', 'not_looked'] as const
export type CodeState = (typeof CODE_STATES)[number]

export interface OldSpecsQuery {
  show: Shown
  /** Of the files: those with this verdict. */
  verdict: OldSpecVerdict | null
  /** Of the statements: those of one file (`OldSpecFile.id`). */
  file: string | null
  /** Of what only the old files say: whether the code does it. */
  code: CodeState | null
  /** OLD-4, of the differences: those of this kind, and what became of them; null: those that wait for somebody. */
  kind: OldSpecDifferenceKind | null
  state: OldSpecDifferenceState | null
  /** Of the differences: those with these words, and those about this document of today (`none`: about none). */
  words: string | null
  document: string | null
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export function readOldSpecsQuery(search: string): OldSpecsQuery {
  const params = new URLSearchParams(search)
  const kind = OLD_SPEC_DIFFERENCE_KINDS.find((k) => k === params.get('kind')) ?? null
  const state = OLD_SPEC_DIFFERENCE_STATES.find((s) => s === params.get('state')) ?? null
  // an address of the platform (in a bug) names only the kind and the state
  const show = SHOWN.find((s) => s === params.get('show')) ?? (kind || state ? 'differs' : 'files')
  const file = params.get('file')
  const document = params.get('document')
  return {
    show,
    verdict: show === 'files' ? (OLD_SPEC_VERDICTS.find((v) => v === params.get('verdict')) ?? null) : null,
    file: show !== 'files' && file && UUID.test(file) ? file.toLowerCase() : null,
    code: show === 'only_old' ? (CODE_STATES.find((c) => c === params.get('code')) ?? null) : null,
    kind: show === 'differs' ? kind : null,
    state: show === 'differs' && state !== 'open' ? state : null,
    words: (show === 'differs' && params.get('q')?.trim().slice(0, OLD_SPEC_DIFFERENCE_LIMITS.search)) || null,
    document: show === 'differs' && document && (document === 'none' || UUID.test(document)) ? document.toLowerCase() : null,
  }
}

/** The query of the page's address; what is not this page's (`?chat=`) stays. */
export function oldSpecsSearch(q: Partial<OldSpecsQuery>, search = ''): string {
  const params = new URLSearchParams(search)
  for (const [name, value] of Object.entries({ show: q.show === 'files' ? null : q.show, verdict: q.verdict, file: q.file, code: q.code, kind: q.kind, state: q.state === 'open' ? null : q.state, q: q.words, document: q.document })) {
    if (value) params.set(name, value)
    else params.delete(name)
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

// ---- words ----

export const PLAN_STATE_KEYS = {
  draft: 'specs.oldSpecs.state.draft',
  running: 'specs.oldSpecs.state.running',
  paused: 'specs.oldSpecs.state.paused',
  stopped: 'specs.oldSpecs.state.stopped',
  done: 'specs.oldSpecs.state.done',
} as const satisfies Record<OldSpecPlanState, string>

export const VERDICT_KEYS = {
  differs: 'specs.oldSpecs.verdict.differs',
  agrees: 'specs.oldSpecs.verdict.agrees',
  nothing_covered: 'specs.oldSpecs.verdict.nothingCovered',
  copy: 'specs.oldSpecs.verdict.copy',
  left_out: 'specs.oldSpecs.verdict.leftOut',
  failed: 'specs.oldSpecs.verdict.failed',
  waiting: 'specs.oldSpecs.verdict.waiting',
} as const satisfies Record<OldSpecVerdict, string>

export const LEFT_OUT_KEYS = {
  empty: 'specs.oldSpecs.leftOut.empty',
  unreadable: 'specs.oldSpecs.leftOut.unreadable',
  not_ready: 'specs.oldSpecs.leftOut.notReady',
  label: 'specs.oldSpecs.leftOut.label',
} as const satisfies Record<OldSpecLeftOut, string>

export const CODE_KEYS = {
  found: 'specs.oldSpecs.code.found',
  otherwise: 'specs.oldSpecs.code.otherwise',
  not_found: 'specs.oldSpecs.code.notFound',
  not_looked: 'specs.oldSpecs.code.notLooked',
} as const satisfies Record<CodeState, string>

export const filesOf = (p: Pick<OldSpecPlanHead, 'counts'>): number => OLD_SPEC_VERDICTS.reduce((n, v) => n + p.counts[v], 0)
/** Files with which the agent is done, or that it does not have to read. */
export const doneOf = (p: Pick<OldSpecPlanHead, 'counts'>): number => filesOf(p) - p.counts.waiting

/** Codes that a run or a file ends with, where an agent job's own words do not fit. */
const ERROR_KEYS: Readonly<Record<string, string>> = {
  agent_not_ready: 'specs.oldSpecs.error.notReady',
  no_ai_connection: 'specs.oldSpecs.error.notReady',
  feature_disabled: 'specs.oldSpecs.error.turnedOff',
  forbidden: 'specs.oldSpecs.error.personLeft',
  no_person: 'specs.oldSpecs.error.personLeft',
  place_gone: 'specs.oldSpecs.error.placeGone',
  no_answer: 'specs.oldSpecs.error.noAnswer',
  no_verdict: 'specs.oldSpecs.error.noAnswer',
  quotes_missing: 'specs.oldSpecs.error.quotesMissing',
}

/** What a code of the server says; one the app does not know shows itself. */
export function errorWords(code: string): Words {
  if (Object.hasOwn(ERROR_KEYS, code)) return { key: ERROR_KEYS[code]! }
  if (Object.hasOwn(AGENT_JOB_ERRORS, code)) return { key: AGENT_JOB_ERRORS[code as keyof typeof AGENT_JOB_ERRORS] }
  return { key: 'specs.oldSpecs.error.other', values: { code } }
}

/** Where the comparison stands, in a sentence or two. */
export function planWords(plan: Pick<OldSpecPlan, 'state' | 'pause' | 'error' | 'counts' | 'newFiles'>): Words[] {
  if (plan.state === 'draft') return [{ key: 'specs.oldSpecs.now.draft' }]
  if (plan.state === 'running') return [{ key: 'specs.oldSpecs.now.running' }]
  if (plan.state === 'stopped') return [{ key: 'specs.oldSpecs.now.stopped' }]
  if (plan.state === 'done') return [{ key: plan.counts.failed > 0 ? 'specs.oldSpecs.now.donePartly' : 'specs.oldSpecs.now.done' }]
  switch (plan.pause) {
    case 'budget':
      return [{ key: 'specs.oldSpecs.pause.budget' }]
    case 'daily_limit':
      return [{ key: 'specs.oldSpecs.pause.dailyLimit' }]
    case 'points':
      return [{ key: 'specs.oldSpecs.pause.points' }]
    case 'failures':
      return [{ key: 'specs.oldSpecs.pause.failures' }, ...(plan.error ? [errorWords(plan.error)] : [])]
    default:
      return [{ key: 'specs.oldSpecs.pause.agentUnavailable' }, ...(plan.error ? [errorWords(plan.error)] : [])]
  }
}

/** What is left of the comparison: old files, then rules of the code that are looked for in them (OLD-4). */
export function leftWords(estimate: Pick<NonNullable<OldSpecPlan['estimate']>, 'files' | 'rules'>, number: (count: number) => string): Words[] {
  const n = (count: number) => ({ count, number: number(count) })
  const files: Words[] = estimate.files > 0 || estimate.rules === 0 ? [{ key: 'specs.oldSpecs.now.left', values: n(estimate.files) }] : []
  return estimate.rules > 0 ? [...files, { key: 'specs.oldSpecs.now.rulesLeft', values: n(estimate.rules) }] : files
}

/** What the sum of an estimate does not say: that it is a guess, and that it grows once there are rules to look for. */
export const costWords = (plan: Pick<OldSpecPlan, 'estimate' | 'rules'>): string[] => [
  ...(plan.estimate && !plan.estimate.measured ? ['specs.oldSpecs.now.costGuess'] : []),
  ...(plan.estimate && plan.rules?.all === 0 ? ['specs.oldSpecs.now.costNoRules'] : []),
]

/** The state of the open point of a difference that has none (yet). */
export function pointWords(point: NonNullable<OldSpecFinding['point']>): string {
  if (point.state === 'refused' && point.error === 'sentence_decided') return 'specs.oldSpecs.finding.pointOutdated'
  if (point.state === 'refused') return point.error === RESTRICTED_SOURCES_REASON ? 'specs.oldSpecs.finding.pointRestricted' : 'specs.oldSpecs.finding.pointRefused'
  // it was made and somebody deleted it since
  return point.state === 'made' ? 'specs.oldSpecs.finding.pointGone' : 'specs.oldSpecs.finding.pointWaiting'
}

export const placeName = (place: Pick<OldSpecPlace, 'path'>): string => place.path.join(' / ')
/** A place in a `<select>`: "folder:<id>". */
export const placeValue = (place: Pick<OldSpecPlace, 'kind' | 'id'>): string => `${place.kind}:${place.id}`

/** The places by where they are, for the groups of the list; each in the order of the server. */
export function placeGroups(places: readonly OldSpecPlace[]): Array<{ key: string; places: OldSpecPlace[] }> {
  const groups = [
    { key: 'specs.oldSpecs.place.folders', places: places.filter((p) => p.kind === 'folder' && !p.organisation) },
    { key: 'specs.oldSpecs.place.sources', places: places.filter((p) => p.kind === 'source' && !p.organisation) },
    { key: 'specs.oldSpecs.place.organisation', places: places.filter((p) => p.organisation) },
  ]
  return groups.filter((g) => g.places.length > 0)
}

// ---- the files ----

/** What needs a look comes first: the order of the verdicts, then the names as they are (the server's order). */
export function filesShown(files: readonly OldSpecFile[], verdict: OldSpecVerdict | null): OldSpecFile[] {
  if (verdict) return files.filter((f) => f.verdict === verdict)
  const rank = new Map(OLD_SPEC_VERDICTS.map((v, i) => [v, i]))
  return files.map((file, i) => ({ file, i })).sort((a, b) => rank.get(a.file.verdict)! - rank.get(b.file.verdict)! || a.i - b.i).map(({ file }) => file)
}

// ---- what it may cost ----

const { budgetMinUsd: MIN, budgetMaxUsd: MAX } = OLD_SPEC_LIMITS

/** The amount that the dialog offers: the one of before while it has room for what is left, else enough for that, in whole dollars. */
export function budgetOffered(plan: Pick<OldSpecPlan, 'budgetUsd' | 'spentUsd'> & { estimate: { highUsd: number } | null }): number {
  const needed = plan.spentUsd + (plan.estimate?.highUsd ?? 0)
  if (plan.budgetUsd !== null && plan.budgetUsd > plan.spentUsd && plan.budgetUsd >= needed) return plan.budgetUsd
  return Math.min(MAX, Math.max(MIN, Math.ceil(needed), Math.floor(plan.spentUsd) + 1))
}

export type BudgetFault = 'wrong' | 'below_spent'
export function budgetFault(typed: string, spentUsd: number): BudgetFault | null {
  const amount = amountOf(typed)
  if (amount === null || amount < MIN || amount > MAX) return 'wrong'
  return amount <= spentUsd ? 'below_spent' : null
}

// ---- what the API refuses ----

/** `stale`: what the page shows is not what is there any more, so it reads it again. `planId`: the comparison that is there already. */
export type OldSpecsProblem = SpecsProblem & { stale?: boolean; planId?: string }

export function oldSpecsProblem(error: unknown): OldSpecsProblem {
  const reason = reasonOf(error)
  if (reason === 'plan_exists') {
    const planId = detailString(error, 'planId')
    return { key: 'specs.oldSpecs.refused.exists', stale: true, ...(planId ? { planId } : {}) }
  }
  if (reason === 'plan_state') return { key: 'specs.oldSpecs.refused.state', stale: true }
  if (reason === 'too_many_plans') return { key: 'specs.oldSpecs.refused.tooMany', values: { max: OLD_SPEC_LIMITS.plans } }
  if (reason === 'no_files') return { key: 'specs.oldSpecs.refused.noFiles', stale: true }
  const code = codeOf(error)
  // it says what is missing: a connection, or the person's own
  if (code === 'agent_not_ready') return agentProblem(error)
  if (code === 'not_found') return { key: 'specs.oldSpecs.refused.gone', stale: true }
  if (code === 'feature_disabled') return { ...specsProblem(error), stale: true }
  return specsProblem(error)
}
