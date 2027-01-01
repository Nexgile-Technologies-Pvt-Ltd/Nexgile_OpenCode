/**
 * What the pages of open points work out (REG-1, docs/specs/open-points.md): the filters in the address, the words for
 * states, sides and refusals, what a form still needs, and the bodies that are sent.
 */
import {
  isOddityKind,
  ODDITY_KINDS,
  OPEN_POINT_KINDS,
  OPEN_POINT_LIMITS,
  OPEN_POINT_STATES,
  OpenPoint,
  RULE_VERDICTS,
  type CreateOpenPointBody,
  type ListOpenPointsQuery,
  type OpenPointEvent,
  type OpenPointKind,
  type OpenPointSide,
  type OpenPointSideBody,
  type OpenPointState,
  type RequirementSourceProblem,
  type RuleVerdict,
} from '@nexgile/platform-client'
import { codeOf, detailNumber, detailsOf, reasonOf } from '../../shell/errors'
import { checkTarget, emptyValues, targetOf, type AddFaults, type AddValues, type TargetKind } from '../sources/add-source'
import { commentName, SOURCE_PROBLEM_KEYS, ticketName } from '../sources/model'
import { limitWords } from '../refusal-words'
import { specsProblem, type SpecsProblem } from '../specs-errors'

type Translate = (key: string, values?: Record<string, unknown>) => string
const L = OPEN_POINT_LIMITS
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ---- filters ----

export type PointStateFilter = OpenPointState | 'all'
/** The order of the page's tabs: what waits first. */
export const POINT_STATE_FILTERS: readonly PointStateFilter[] = ['open', 'proposed', 'decided', 'confirmed', 'wrong', 'dismissed', 'all']
/** The states a kind of point never has: their tabs go while only that kind is asked for. */
const NEVER: Record<OpenPointKind, readonly PointStateFilter[]> = { contradiction: ['confirmed', 'wrong'], assumption: ['decided'], behaviour: ['confirmed', 'wrong'], oddity: ['confirmed', 'wrong'] }
/** IMP-7: the page Oddities lists what looks wrong, and nothing else; null is the list of all points. */
export type PointView = 'oddities' | null
export const kindsOf = (view: PointView): readonly OpenPointKind[] => (view === 'oddities' ? ODDITY_KINDS : OPEN_POINT_KINDS)
export const statesOf = (kind: OpenPointKind | null, view: PointView = null): PointStateFilter[] => POINT_STATE_FILTERS.filter((s) => (kind ? [kind] : kindsOf(view)).some((k) => !NEVER[k].includes(s)))
/** Whether an answer can be asked for: only what looks wrong has one (keep, fix, not known). */
export const hasVerdict = (kind: OpenPointKind | null, view: PointView = null): boolean => (kind ? isOddityKind(kind) : view === 'oddities')

export interface PointFilters {
  state: PointStateFilter
  kind: OpenPointKind | null
  /** `me`, `none` or a person's id. */
  owner: string | null
  /** A spec's id. */
  spec: string | null
  /** RUL-4, IMP-7: what was said of what looks wrong; only where `hasVerdict`. */
  verdict: RuleVerdict | null
  /** Words of what a point says, or its key; empty for all. */
  q: string
}

export const NO_FILTERS: PointFilters = { state: 'open', kind: null, owner: null, spec: null, verdict: null, q: '' }

export function pointFiltersOf(search: string, view: PointView = null): PointFilters {
  const p = new URLSearchParams(search)
  const [state, owner, spec] = [p.get('state'), p.get('owner'), p.get('spec')]
  const kind = kindsOf(view).find((k) => k === p.get('kind')) ?? null
  return {
    state: POINT_STATE_FILTERS.find((s) => s === state) ?? 'open',
    kind,
    verdict: hasVerdict(kind, view) ? (RULE_VERDICTS.find((v) => v === p.get('verdict')) ?? null) : null,
    owner: owner === 'me' || owner === 'none' || (owner && UUID.test(owner)) ? owner : null,
    spec: spec && UUID.test(spec) ? spec : null,
    q: (p.get('q') ?? '').trim().slice(0, L.queryChars),
  }
}

export function pointFiltersSearch(f: PointFilters): string {
  const p = new URLSearchParams()
  if (f.state !== 'open') p.set('state', f.state)
  for (const key of ['kind', 'verdict', 'owner', 'spec', 'q'] as const) if (f[key]) p.set(key, f[key])
  const s = p.toString()
  return s ? `?${s}` : ''
}

/** Whether more than the state is asked for: an empty list then says that nothing matches. */
export const hasPointFilters = (f: PointFilters): boolean => f.kind !== null || f.owner !== null || f.spec !== null || f.verdict !== null || f.q !== ''

export const pointListQuery = (f: PointFilters, cursor?: string | null, view: PointView = null): ListOpenPointsQuery => ({
  state: f.state,
  limit: 25,
  ...(view ? { view } : {}),
  ...(f.kind ? { kind: f.kind } : {}),
  ...(f.verdict ? { verdict: f.verdict } : {}),
  ...(f.owner ? { owner: f.owner } : {}),
  ...(f.spec ? { specId: f.spec } : {}),
  ...(f.q ? { q: f.q } : {}),
  ...(cursor ? { cursor } : {}),
})

/** The filters with another kind: its states are others, and only what looks wrong has an answer to ask for. */
export const withKind = (f: PointFilters, kind: OpenPointKind | null, view: PointView = null): PointFilters => ({ ...f, kind, verdict: hasVerdict(kind, view) ? f.verdict : null, state: statesOf(kind, view).includes(f.state) ? f.state : 'open' })
/** With another answer: a rule that stays or is to be fixed is decided, one that nobody can judge is open. */
export const withVerdict = (f: PointFilters, verdict: RuleVerdict | null): PointFilters => ({ ...f, verdict, state: verdict === null || f.state === 'all' ? f.state : verdict === 'unknown' ? 'open' : 'decided' })

/** How many points a tab holds. */
export const countOf = (counts: Record<OpenPointState, number>, state: PointStateFilter): number => (state === 'all' ? OPEN_POINT_STATES.reduce((n, s) => n + counts[s], 0) : counts[state])

// ---- words ----

export const POINT_STATE_KEYS: Record<PointStateFilter, string> = {
  open: 'specs.openPoints.state.open',
  proposed: 'specs.openPoints.state.proposed',
  decided: 'specs.openPoints.state.decided',
  confirmed: 'specs.openPoints.state.confirmed',
  wrong: 'specs.openPoints.state.wrong',
  dismissed: 'specs.openPoints.state.dismissed',
  all: 'specs.openPoints.state.all',
}
export const POINT_KIND_KEYS: Record<OpenPointKind, string> = { contradiction: 'specs.openPoints.kind.contradiction', assumption: 'specs.openPoints.kind.assumption', behaviour: 'specs.openPoints.kind.behaviour', oddity: 'specs.oddities.kind' }
/**
 * A question for which nobody wrote yet what the team goes on with (from a meeting, or from a chat where the agent recommended nothing).
 * It is kept as an assumption, but there is nothing to confirm and nothing that was wrong: somebody answers it.
 */
export const isQuestion = (point: Pick<OpenPoint, 'kind' | 'assumed'>): boolean => point.kind === 'assumption' && !point.assumed
export const kindKey = (point: Pick<OpenPoint, 'kind' | 'assumed'>): string => (isQuestion(point) ? 'specs.openPoints.kind.question' : POINT_KIND_KEYS[point.kind])
export const stateKey = (point: Pick<OpenPoint, 'kind' | 'assumed' | 'state'>): string => (point.state === 'confirmed' && isQuestion(point) ? 'specs.openPoints.state.answered' : POINT_STATE_KEYS[point.state])
/** RUL-4, IMP-7: what was said of what looks wrong. */
export const VERDICT_KEYS: Record<RuleVerdict, string> = { keep: 'specs.openPoints.verdict.keep', fix: 'specs.openPoints.verdict.fix', unknown: 'specs.openPoints.verdict.unknown' }

/** Today where the reader is, as `YYYY-MM-DD`. */
export function today(now: number): string {
  const d = new Date(now)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** What is wrong with the day until which something stays, or by which it is settled: it is over, or further away than the platform takes. */
export const dueFault = (day: string, now: number): 'specs.openPoints.add.dueOver' | 'specs.openPoints.add.dueFar' | null =>
  day === '' ? null : day < today(now) ? 'specs.openPoints.add.dueOver' : day > today(now + (L.dueDays - 1) * 86_400_000) ? 'specs.openPoints.add.dueFar' : null

/** Whether a point that is still open should have been decided by now. */
export const isOverdue = (p: Pick<OpenPoint, 'state' | 'dueOn'>, now: number): boolean => p.dueOn !== null && (p.state === 'open' || p.state === 'proposed') && p.dueOn < today(now)

/** What a side is called: its file, page, item or document, or that the reader cannot open it. */
export function sideName(side: OpenPointSide, t: Translate): string {
  if (!side.readable) return t('specs.sources.notOpen')
  if (side.kind === 'comment') return side.name ? commentName(side.name, side.comment, t) : t('specs.sources.kind.comment')
  if (side.kind === 'statement') return t('specs.sources.kind.statement')
  if (side.kind === 'ticket' && side.name) return ticketName(side.name, t)
  if (side.kind === 'document' && !side.document) return t('specs.openPoints.side.documentGone', { name: side.name ?? '' })
  return side.name ?? side.url ?? t('specs.sources.fileNotHere')
}

const EVENT_KEYS = {
  confirmed: 'specs.openPoints.history.confirmed',
  wrong: 'specs.openPoints.history.wrong',
  accepted: 'specs.openPoints.history.accepted',
  edited: 'specs.openPoints.history.edited',
  comment: 'specs.openPoints.history.comment',
  dismissed: 'specs.openPoints.history.dismissed',
  reopened: 'specs.openPoints.history.reopened',
  keep: 'specs.openPoints.history.keep',
  fix: 'specs.openPoints.history.fix',
  wording: 'specs.openPoints.history.wording',
  side: 'specs.openPoints.history.side',
  code_changed: 'specs.openPoints.history.codeChanged',
  code_gone: 'specs.openPoints.history.codeGone',
} as const

/** IMP-7: the same of an oddity, which is no rule. */
const ODDITY_EVENT_KEYS = { keep: 'specs.oddities.history.keep', fix: 'specs.oddities.history.fix' } as const

/** One line of a point's history: its sentence and what it needs. */
export function eventWords(e: OpenPointEvent, sides: readonly OpenPointSide[], t: Translate, day: (ymd: string) => string, point?: Pick<OpenPoint, 'kind' | 'assumed'>): string {
  const who = e.source === 'agent' ? t('specs.openPoints.history.agent') : (e.byName ?? t('specs.project.activity.someone'))
  const side = e.sideId ? sides.findIndex((s) => s.id === e.sideId) : -1
  switch (e.event) {
    case 'created':
      return t(e.source === 'agent' ? 'specs.openPoints.history.proposed' : 'specs.openPoints.history.created', { who })
    case 'assigned':
      if (e.source === 'person' && e.by !== null && e.by === e.personId) return t('specs.openPoints.history.taken', { who })
      return e.personId || e.personName ? t('specs.openPoints.history.assigned', { who, person: e.personName ?? t('specs.project.activity.someone') }) : t('specs.openPoints.history.unassigned', { who })
    case 'due':
      return e.dueOn ? t('specs.openPoints.history.due', { who, day: day(e.dueOn) }) : t('specs.openPoints.history.noDue', { who })
    case 'decided':
      return side >= 0 ? t('specs.openPoints.history.decidedSide', { who, n: side + 1 }) : t('specs.openPoints.history.decided', { who })
    case 'unknown':
      return t('specs.openPoints.history.unknown', { who, person: e.personName ?? t('specs.project.activity.someone'), day: e.dueOn ? day(e.dueOn) : '' })
    case 'bug':
      return t('specs.openPoints.history.bug', { who, bug: e.body ?? '' })
    case 'test':
      return t('specs.oddities.history.test', { who, item: e.body ?? '' })
    case 'keep':
    case 'fix':
      return t((point?.kind === 'oddity' ? ODDITY_EVENT_KEYS : EVENT_KEYS)[e.event], { who })
    case 'confirmed':
      return t(point && isQuestion(point) ? 'specs.openPoints.history.answered' : EVENT_KEYS.confirmed, { who })
    case 'linked':
      return t('specs.openPoints.history.linked', { who, what: e.body ?? '' })
    case 'unlinked':
      return t('specs.openPoints.history.unlinked', { who, what: e.body ?? '' })
    default:
      return t(EVENT_KEYS[e.event], { who })
  }
}

/** The text under a line of the history: a comment, a decision and its reason, the words before they were changed, the lines a push changed. */
const WITH_TEXT: ReadonlySet<OpenPointEvent['event']> = new Set(['comment', 'decided', 'confirmed', 'wrong', 'edited', 'keep', 'fix', 'code_changed', 'code_gone'])
export const eventText = (e: OpenPointEvent): { body: string | null; before: boolean; reason: string | null } => ({ body: WITH_TEXT.has(e.event) ? e.body : null, before: e.event === 'edited', reason: e.reason })

// ---- rights ----

export interface PointRights {
  /** Adds points and comments, and changes the own ones. */
  comment: boolean
  /** Accepts, assigns, decides, dismisses and opens again. */
  edit: boolean
}

export const pointRights = (allowed: readonly string[]): PointRights => ({ comment: allowed.includes('document.comment'), edit: allowed.includes('document.edit') })
/** Whether the person may change this point's title, note, owner and date; the server checks it again. */
export const mayChangePoint = (rights: PointRights, me: string, p: Pick<OpenPoint, 'createdBy' | 'source' | 'state'>): boolean => (p.state === 'open' || p.state === 'proposed') && (rights.edit || (rights.comment && p.createdBy === me && p.source === 'person'))

/** IMP-7: who relies on it, where it is and until when stay open to editors after the decision. */
export const mayChangeAfter = (rights: PointRights, p: Pick<OpenPoint, 'kind' | 'state'>): boolean => p.state === 'decided' && isOddityKind(p.kind) && rights.edit

// ---- the form ----

/** What a person can name as a side; a comment is named by the agent or from its document. */
export const SIDE_KINDS = ['knowledge', 'document', 'web', 'work_item', 'statement', 'ticket'] as const satisfies readonly TargetKind[]

export interface SideValues {
  /** Tells one side from another while the form is open. */
  id: string
  target: AddValues
  /** What a work item says, in the person's words. */
  says: string
  datedOn: string
}
export interface PointValues {
  kind: OpenPointKind
  title: string
  note: string
  /** REG-4: of an assumption, which has these in place of the sides. */
  assumed: string
  howToCheck: string
  ifWrong: string
  sides: SideValues[]
  ownerId: string
  dueOn: string
  /** The spec it concerns, by its id; more can be added on the point's page. */
  specId: string
  /** RUL-4: the rule that looks wrong, by its id. */
  ruleId: string
}
export type SideFaults = AddFaults & { says?: { key: string; values?: Record<string, number> }; datedOn?: { key: string } }
export interface PointFaults {
  title?: { key: string; values?: Record<string, number> }
  note?: { key: string; values?: Record<string, number> }
  assumed?: { key: string; values?: Record<string, number> }
  howToCheck?: { key: string; values?: Record<string, number> }
  ifWrong?: { key: string; values?: Record<string, number> }
  dueOn?: { key: string }
  /** By the side's place in the form. */
  sides: Record<number, SideFaults>
}

/** What the form asks first. */
export const KIND_CHOICE_KEYS = { contradiction: 'specs.openPoints.add.kindContradiction', assumption: 'specs.openPoints.add.kindAssumption' } as const satisfies Partial<Record<OpenPointKind, string>>
/** What a person adds on the page Open points; a rule that looks wrong is named where the rule is, in the Rules tab of its feature. */
export type AddKindOfPoint = keyof typeof KIND_CHOICE_KEYS
export const ADDED_KINDS = ['contradiction', 'assumption'] as const satisfies readonly AddKindOfPoint[]

let made = 0
export const emptySide = (kind: TargetKind = 'knowledge'): SideValues => ({ id: `side-${++made}`, target: emptyValues(null, kind), says: '', datedOn: '' })
export const emptyPoint = (specId = '', kind: AddKindOfPoint = 'contradiction'): PointValues => ({ kind, title: '', ruleId: '', note: '', assumed: '', howToCheck: '', ifWrong: '', sides: [emptySide(), emptySide()], ownerId: '', dueOn: '', specId })

/** RUL-4: a rule that looks wrong, with one side: what speaks against it. */
export const pointAboutRule = (ruleId: string, title: string): PointValues => ({ ...emptyPoint(), kind: 'behaviour', title: Array.from(title).slice(0, L.titleChars).join(''), ruleId, sides: [emptySide('statement')] })
/** How many sides a point of this kind takes. */
export const sideLimits = (kind: OpenPointKind): { min: number; max: number } => (kind === 'behaviour' ? { min: L.ruleSidesMin, max: L.ruleSidesMax } : { min: L.sidesMin, max: L.sidesMax })

/** The texts of an assumption, in the order of the forms. */
export const ASSUMPTION_FIELDS = ['assumed', 'howToCheck', 'ifWrong'] as const
export type AssumptionField = (typeof ASSUMPTION_FIELDS)[number]
export const ASSUMPTION_LABELS: Record<AssumptionField, { label: string; hint: string }> = {
  assumed: { label: 'specs.openPoints.assumption.assumed', hint: 'specs.openPoints.assumption.assumedHint' },
  howToCheck: { label: 'specs.openPoints.assumption.howToCheck', hint: 'specs.openPoints.assumption.howToCheckHint' },
  ifWrong: { label: 'specs.openPoints.assumption.ifWrong', hint: 'specs.openPoints.assumption.ifWrongHint' },
}

const length = (text: string) => Array.from(text.trim()).length
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** What is missing or wrong, in the order of the form. */
export function checkPoint(values: PointValues, now: number): PointFaults {
  const faults: PointFaults = { sides: {} }
  if (length(values.title) === 0) faults.title = { key: 'specs.openPoints.add.titleMissing' }
  else if (length(values.title) > L.titleChars) faults.title = { key: 'specs.sources.add.tooLong', values: { max: L.titleChars } }
  if (length(values.note) > L.noteChars) faults.note = { key: 'specs.sources.add.tooLong', values: { max: L.noteChars } }
  const assumption = values.kind === 'assumption'
  if (assumption) {
    if (!values.assumed.trim()) faults.assumed = { key: 'specs.openPoints.assumption.assumedMissing' }
    for (const field of ASSUMPTION_FIELDS) if (length(values[field]) > L.assumptionChars) faults[field] = { key: 'specs.sources.add.tooLong', values: { max: L.assumptionChars } }
  }
  const due = values.dueOn && !DAY.test(values.dueOn) ? 'specs.openPoints.add.dueOver' : dueFault(values.dueOn, now)
  if (due) faults.dueOn = { key: due }
  if (assumption) return faults
  values.sides.forEach((side, i) => {
    const wrong: SideFaults = { ...checkTarget(side.target) }
    if (side.target.kind === 'web' && !wrong.webQuote && !side.target.webQuote.trim()) wrong.webQuote = { key: 'specs.openPoints.add.wordsMissing' }
    if (side.target.kind === 'work_item') {
      if (!side.says.trim()) wrong.says = { key: 'specs.openPoints.add.saysMissing' }
      else if (length(side.says) > L.saysChars) wrong.says = { key: 'specs.sources.add.tooLong', values: { max: L.saysChars } }
    }
    if (side.datedOn && !DAY.test(side.datedOn)) wrong.datedOn = { key: 'specs.openPoints.add.dayWrong' }
    if (Object.keys(wrong).length > 0) faults.sides[i] = wrong
  })
  return faults
}

export const isSound = (faults: PointFaults): boolean => !faults.title && !faults.note && !faults.dueOn && ASSUMPTION_FIELDS.every((f) => !faults[f]) && Object.keys(faults.sides).length === 0

const sideBody = (side: SideValues): OpenPointSideBody => ({ target: targetOf(side.target), ...(side.target.kind === 'work_item' ? { says: side.says.trim() } : {}), ...(side.datedOn ? { datedOn: side.datedOn } : {}) })

/** The request of values that `checkPoint` finds nothing wrong with. */
export const pointBody = (values: PointValues, evenIfThere = false): CreateOpenPointBody => ({
  title: values.title.trim().replace(/\s+/g, ' '),
  ...(values.kind === 'assumption'
    ? { kind: 'assumption' as const, ...Object.fromEntries(ASSUMPTION_FIELDS.flatMap((f) => (values[f].trim() ? [[f, values[f].trim()]] : []))) }
    : { ...(values.kind === 'behaviour' ? { kind: 'behaviour' as const, ruleId: values.ruleId } : {}), sides: values.sides.map(sideBody) }),
  ...(values.note.trim() ? { note: values.note.trim() } : {}),
  ...(values.ownerId ? { ownerId: values.ownerId } : {}),
  ...(values.dueOn ? { dueOn: values.dueOn } : {}),
  ...(values.specId ? { links: [{ specId: values.specId }] } : {}),
  ...(evenIfThere ? { evenIfThere: true } : {}),
})

// ---- refusals ----

export interface PointProblem extends SpecsProblem {
  /** Which sides were refused, and why, by their place in the form. */
  sides?: ReadonlyArray<{ index: number; key: string }>
  /** IMP-7: which places in the code were refused, and why, by their place in the form. */
  places?: ReadonlyArray<{ index: number; key: string }>
  /** The point about the same passages that is there already. */
  exists?: number
  /** Someone else changed or decided the point: how it is now. */
  current?: OpenPoint
  /** RUL-4: the rule, its bug or its code are not as the page shows them: it is read again. */
  stale?: boolean
}

const LIMIT_KEYS: Readonly<Record<string, string>> = { open_points: 'specs.openPoints.errors.limitPoints', open_point_links: 'specs.openPoints.errors.limitLinks', open_point_history: 'specs.openPoints.errors.limitHistory' }

/** RUL-4: why a decision about a rule, or its new words, cannot be stored as things are. */
const CONFLICT_KEYS: Readonly<Record<string, string>> = {
  reworded: 'specs.openPoints.errors.reworded',
  not_in_text: 'specs.openPoints.errors.notInText',
  has_criteria: 'specs.openPoints.errors.hasCriteria',
  bug_open: 'specs.openPoints.errors.bugOpen',
  code_unchanged: 'specs.openPoints.errors.codeUnchanged',
  overlap: 'specs.openPoints.errors.overlap',
  alike_changed: 'specs.openPoints.errors.alikeChanged',
  made_meanwhile: 'specs.tests.bugs.errors.itemMeanwhile',
}

/** What is said of each switch that is off; without one, open points are. */
const OFF_KEYS: Readonly<Record<string, string>> = { 'specs.rule_decisions': 'specs.openPoints.errors.rulesOff', 'specs.tests': 'specs.openPoints.errors.bugsOff', 'specs.oddities': 'specs.oddities.errors.off' }

export function pointProblem(error: unknown): PointProblem {
  const code = codeOf(error)
  const details = detailsOf(error)
  if (code === 'source_refused') {
    const refused = Array.isArray(details.sides) ? (details.sides as Array<{ index: number; problem: string }>) : []
    const places = Array.isArray(details.places) ? (details.places as Array<{ index: number; problem: string }>) : []
    const keyOf = (problem: unknown) => SOURCE_PROBLEM_KEYS[problem as RequirementSourceProblem] ?? 'specs.sources.errors.refused'
    if (places.length > 0) return { key: 'specs.oddities.errors.places', values: { count: places.length }, places: places.map((p) => ({ index: p.index, key: keyOf(p.problem) })) }
    return refused.length > 0 ? { key: 'specs.openPoints.errors.sides', values: { count: refused.length }, sides: refused.map((r) => ({ index: r.index, key: keyOf(r.problem) })) } : { key: keyOf(details.problem) }
  }
  if (code === 'open_point_exists') {
    const number = detailNumber(error, 'number') ?? 0
    return { key: 'specs.openPoints.errors.exists', exists: number }
  }
  if (code === 'version_conflict' || code === 'already_decided') {
    const current = OpenPoint.safeParse(details.current)
    const decided = code === 'already_decided' || (current.success && current.data.decision !== null)
    return { key: decided ? 'specs.openPoints.errors.decided' : 'specs.openPoints.errors.changed', ...(current.success ? { current: current.data } : {}) }
  }
  if (code === 'conflict') return { key: CONFLICT_KEYS[reasonOf(error) ?? ''] ?? 'specs.openPoints.errors.changed', stale: true }
  if (code === 'limit_reached') return limitWords(error) ?? { key: LIMIT_KEYS[String(details.limit)] ?? 'specs.project.errors.limitReached', values: { max: detailNumber(error, 'max') ?? 0 } }
  if (code === 'feature_disabled') return { key: OFF_KEYS[String(details.flag)] ?? 'specs.openPoints.errors.off' }
  if (code === 'validation_failed') return { key: 'specs.openPoints.errors.invalid' }
  return specsProblem(error)
}
