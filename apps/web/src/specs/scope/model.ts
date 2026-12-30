/**
 * SCP-11: the Scope board as its page shows it (docs/specs/scope.md). What fits is the server's word (`ScopeBoard.cut`);
 * this puts the requirements into their columns, in the order in which they are taken, with the line where it falls.
 */
import { SCOPE_LIMITS, type RequirementDecision, type ScopeBoard, type ScopeEffort, type ScopeFields, type ScopeImportance, type ScopePlan, type ScopeRequirement, type ScopeSettings, type SetScopeBody } from '@nexgile/platform-client'
import { plainRuleText } from '@nexgile/spec-model/feature-rules'
import { scopeMoves, scopeSums, type ScopeItem, type ScopeMove, type ScopeSums } from '@nexgile/spec-model/scope'
import { codeOf } from '../../shell/errors'
import { holdsWords } from '../../shell/find-words'
import { typedNumber } from '../../format'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export const SCOPE_FLAG = 'specs.scope'

/** The columns of the board; `unsorted`: nobody said anything of its importance yet. */
export const SCOPE_COLUMNS = ['unsorted', 'must', 'should', 'could', 'not_now'] as const
export type ScopeColumnId = (typeof SCOPE_COLUMNS)[number]

export const COLUMN_KEYS: Readonly<Record<ScopeColumnId, string>> = {
  unsorted: 'specs.scope.column.unsorted',
  must: 'specs.scope.column.must',
  should: 'specs.scope.column.should',
  could: 'specs.scope.column.could',
  not_now: 'specs.scope.column.notNow',
}
export const columnOf = (importance: ScopeImportance | null): ScopeColumnId => importance ?? 'unsorted'
export const importanceOf = (column: ScopeColumnId): ScopeImportance | null => (column === 'unsorted' ? null : column)

type Translate = (key: string, values?: Record<string, unknown>) => string

/** Days as people write them: `1`, `2.5`, `0.25`. */
export const daysText = (days: number, format: (n: number) => string): string => format(Math.round(days * 100) / 100)

/** "M, 3 days", "2.5 days"; null without an effort. */
export function effortText(effort: ScopeEffort | null, days: number | null, t: Translate, format: (n: number) => string): string | null {
  if (!effort || days === null) return null
  const text = t('specs.scope.days', { count: days, days: daysText(days, format) })
  return 'size' in effort ? t('specs.scope.size', { size: effort.size, days: text }) : text
}

/** "Must, value 4, M, 3 days", for the places that show a decision in one line. */
export function decisionText(d: RequirementDecision, t: Translate, format: (n: number) => string): string {
  const parts = [t(COLUMN_KEYS[columnOf(d.importance)]), d.value === null ? null : t('specs.scope.value', { value: d.value }), effortText(d.effort, d.days, t, format)]
  return parts.filter(Boolean).join(' · ')
}

export const itemsOf = (requirements: readonly ScopeRequirement[]): ScopeItem[] => requirements.map((r) => ({ key: r.key, importance: r.importance, value: r.value, days: r.days, needs: r.needs }))

export type CardState = 'in' | 'also' | 'out'

export interface ScopeCard {
  requirement: ScopeRequirement
  /** Null where nothing is worked out: without an effort, not sorted, "not now", or no days said. */
  state: CardState | null
  /** It comes back, or stands where it stands, because this one needs it. */
  neededBy: string | null
  returns: boolean
}

export interface ScopeColumnView {
  id: ScopeColumnId
  /** Those with an effort, in the order in which they are taken. */
  cards: ScopeCard[]
  /** How many of `cards` are above the line; all of them where no line falls into this column. */
  above: number
  /** Those without an effort: counted nowhere. */
  apart: ScopeCard[]
  /** The days of `cards`. */
  days: number
}

/** The five columns. A requirement whose move is on its way (`moving`) stands where it is going. */
export function columnsOf(board: Pick<ScopeBoard, 'requirements' | 'cut' | 'plan'>, moving: ReadonlyMap<string, ScopeImportance | null> = new Map()): ScopeColumnView[] {
  const requirements = moving.size === 0 ? board.requirements : board.requirements.map((r) => (moving.has(r.key) ? { ...r, importance: moving.get(r.key)! } : r))
  const isPlanned = board.plan.capacityDays !== null
  const rows = new Map(board.cut.rows.map((row, at) => [row.key, { ...row, at }]))
  const uncounted = new Map(board.cut.uncounted.map((u) => [u.key, u]))
  const cardOf = (r: ScopeRequirement): ScopeCard => {
    // the line that was worked out says nothing of one that just moved
    if (moving.has(r.key)) return { requirement: r, state: null, neededBy: null, returns: false }
    const row = rows.get(r.key)
    if (row) return { requirement: r, state: isPlanned ? row.state : null, neededBy: row.neededBy, returns: row.returns }
    const need = uncounted.get(r.key)
    return { requirement: r, state: null, neededBy: need?.neededBy ?? null, returns: need?.returns ?? false }
  }
  const sums = scopeSums(itemsOf(requirements))
  const order = new Map(requirements.map((r, at) => [r.key, rows.get(r.key)?.at ?? rows.size + at]))
  return SCOPE_COLUMNS.map((id) => {
    const mine = requirements.filter((r) => columnOf(r.importance) === id).sort((a, b) => order.get(a.key)! - order.get(b.key)!)
    const cards = mine.filter((r) => r.days !== null).map(cardOf)
    const isCounted = id !== 'unsorted' && id !== 'not_now'
    const first = isCounted ? cards.findIndex((c) => c.state === 'also' || c.state === 'out') : -1
    return { id, cards, above: first < 0 ? cards.length : first, apart: mine.filter((r) => r.days === null).map(cardOf), days: id === 'unsorted' ? mine.reduce((n, r) => n + Math.round((r.days ?? 0) * 100), 0) / 100 : sums.days[id] }
  })
}

export const sumsOf = (board: Pick<ScopeBoard, 'requirements'>): ScopeSums => scopeSums(itemsOf(board.requirements))

/** "Must" is more than the project wants of the effort: its share in percent, else null. */
export function tooMuchMust(sums: ScopeSums, settings: Pick<ScopeSettings, 'mustShare'>): number | null {
  return sums.mustShare !== null && sums.mustShare > settings.mustShare ? sums.mustShare : null
}

/** What taking the proposal changes, as the server works it out from the same answer. */
export const movesOf = (board: Pick<ScopeBoard, 'requirements' | 'cut'>, takeAlso: boolean): ScopeMove[] => scopeMoves(itemsOf(board.requirements), board.cut, takeAlso)

/** `REQ-CHK-003`, or "Requirement 3" for a numbered one. */
export const requirementName = (anchor: string, t: Translate): string => (/^\d/.test(anchor) ? t('specs.scope.requirement', { id: anchor }) : anchor)

/** A requirement's title as it reads: the text of its document has marks and escapes in it (`Pay \\[later\\]`). */
export const titleWords = (title: string): string => plainRuleText(title)

/** How a requirement is called. `full` also says its document where the board has several: each of them may have a "Requirement 1". */
export interface ScopeName {
  name: string
  full: string
  title: string
  spec: string | null
}

/** Every requirement of a board and those it needs from elsewhere, by key, with how it is called. */
export function namesOf(board: Pick<ScopeBoard, 'requirements' | 'elsewhere' | 'specs'>, t: Translate): Map<string, ScopeName> {
  const called = (anchor: string, title: string, spec: string | null): ScopeName => {
    const name = requirementName(anchor, t)
    return { name, full: spec ? t('specs.scope.nameIn', { name, spec }) : name, title: titleWords(title), spec }
  }
  const specs = new Map(board.specs.map((s) => [s.id, s.title]))
  const many = board.specs.length > 1
  return new Map([
    ...board.elsewhere.map((e) => [e.key, called(e.anchor, e.title, e.specTitle)] as const),
    ...board.requirements.map((r) => [r.key, called(r.anchor, r.title, many ? (specs.get(r.specId) ?? null) : null)] as const),
  ])
}

/** The requirements whose cards hold every word of `query`, by key: their number, title, document and who said it. Null while nothing is looked for. */
export function foundOn(board: Pick<ScopeBoard, 'requirements' | 'elsewhere' | 'specs'>, query: string, t: Translate): ReadonlySet<string> | null {
  if (query.trim() === '') return null
  const names = namesOf(board, t)
  const holds = (r: ScopeRequirement) => {
    const name = names.get(r.key)
    return holdsWords(query, r.anchor, name?.name ?? '', name?.title ?? '', name?.spec ?? '', r.saidBy ?? '')
  }
  return new Set(board.requirements.filter(holds).map((r) => r.key))
}

/** What a column shows of its cards while something is looked for; the line stays where it falls. */
export function columnFound({ cards, above, apart }: Pick<ScopeColumnView, 'cards' | 'above' | 'apart'>, found: ReadonlySet<string> | null): Pick<ScopeColumnView, 'cards' | 'above' | 'apart'> {
  if (!found) return { cards, above, apart }
  const isFound = (card: ScopeCard) => found.has(card.requirement.key)
  return { cards: cards.filter(isFound), above: cards.slice(0, above).filter(isFound).length, apart: apart.filter(isFound) }
}

// ---- the forms ----

/** What is wrong with a field, in words, with its numbers as people write them. */
export const faultText = (fault: { key: string; values?: Record<string, number> }, t: Translate, format: (n: number) => string): string =>
  t(fault.key, Object.fromEntries(Object.entries(fault.values ?? {}).map(([name, n]) => [name, format(n)])))

/** A field of days: what is typed, or what is wrong with it. An empty field is null. */
export function parseDays(text: string, max: number, min = 0.01): { days: number | null } | { fault: string; values?: Record<string, number> } {
  const clean = typedNumber(text).replace(',', '.')
  if (clean === '') return { days: null }
  if (!/^\d{1,7}(\.\d+)?$/.test(clean)) return { fault: 'specs.scope.form.notDays' }
  const days = Number(clean)
  if (days < min) return { fault: 'specs.scope.form.tooFew' }
  if (days > max) return { fault: 'specs.scope.form.tooMany', values: { max } }
  if (/\.\d{3,}$/.test(clean)) return { fault: 'specs.scope.form.twoDecimals' }
  return { days }
}

/** The form of one requirement, as text where a person types. */
export interface RequirementForm {
  importance: ScopeImportance | null
  value: number | null
  effort: 'none' | 'S' | 'M' | 'L' | 'days'
  days: string
  saidBy: string
  /** The keys of those it needs. */
  needs: string[]
}

export const formOf = (r: ScopeRequirement): RequirementForm => ({
  importance: r.importance,
  value: r.value,
  effort: r.effort === null ? 'none' : 'size' in r.effort ? r.effort.size : 'days',
  days: r.effort && 'days' in r.effort ? String(r.effort.days) : '',
  saidBy: r.saidBy ?? '',
  needs: [...r.needs],
})

/** The form after somebody else changed the same requirement: what this person did not touch is as it is now, the rest stays theirs. */
export function rebaseForm(form: RequirementForm, seen: ScopeRequirement, now: ScopeRequirement): RequirementForm {
  const [before, current] = [formOf(seen), formOf(now)]
  const isEffortMine = form.effort !== before.effort || form.days !== before.days
  const added = form.needs.filter((k) => !before.needs.includes(k) && !current.needs.includes(k))
  return {
    importance: form.importance === before.importance ? current.importance : form.importance,
    value: form.value === before.value ? current.value : form.value,
    effort: isEffortMine ? form.effort : current.effort,
    days: isEffortMine ? form.days : current.days,
    saidBy: form.saidBy === before.saidBy ? current.saidBy : form.saidBy,
    needs: [...current.needs.filter((k) => form.needs.includes(k) || !before.needs.includes(k)), ...added],
  }
}

/** The fields that another person changed too, and what they wrote there; this person's own words stay in the form. */
export function theirWords(form: RequirementForm, seen: ScopeRequirement, now: ScopeRequirement, t: Translate, format: (n: number) => string): Partial<Record<'importance' | 'value' | 'effort' | 'saidBy', string>> {
  const [before, current] = [formOf(seen), formOf(now)]
  const isBoth = (...fields: Array<keyof RequirementForm>) => [before, current].every((other) => fields.some((f) => form[f] !== other[f])) && fields.some((f) => before[f] !== current[f])
  const notSaid = t('specs.scope.form.notSaid')
  return {
    ...(isBoth('importance') ? { importance: t(COLUMN_KEYS[columnOf(now.importance)]) } : {}),
    ...(isBoth('value') ? { value: now.value === null ? notSaid : String(now.value) } : {}),
    ...(isBoth('effort', 'days') ? { effort: effortText(now.effort, now.days, t, format) ?? notSaid } : {}),
    ...(isBoth('saidBy') ? { saidBy: now.saidBy ?? notSaid } : {}),
  }
}

export type RequirementFaults = Partial<Record<'days' | 'saidBy', { key: string; values?: Record<string, number> }>>

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** What a form changes against what the page shows; `body` is null when that is nothing. */
export function changeOf(r: ScopeRequirement, form: RequirementForm, places: ReadonlyMap<string, { documentId: string; anchor: string; title: string }>): { body: SetScopeBody | null; faults: RequirementFaults } {
  const faults: RequirementFaults = {}
  let effort: ScopeEffort | null = null
  if (form.effort === 'days') {
    const parsed = parseDays(form.days, SCOPE_LIMITS.effortDaysMax)
    if ('fault' in parsed) faults.days = { key: parsed.fault, ...(parsed.values ? { values: parsed.values } : {}) }
    else if (parsed.days === null) faults.days = { key: 'specs.scope.form.daysMissing' }
    else effort = { days: parsed.days }
  } else if (form.effort !== 'none') effort = { size: form.effort }
  const saidBy = form.saidBy.replace(/\s+/g, ' ').trim()
  if (saidBy.length > SCOPE_LIMITS.saidByChars) faults.saidBy = { key: 'specs.scope.form.saidByLong', values: { max: SCOPE_LIMITS.saidByChars } }
  if (Object.keys(faults).length > 0) return { body: null, faults }

  const wanted = { importance: form.importance, value: form.value, effort, saidBy: saidBy === '' ? null : saidBy }
  const now = { importance: r.importance, value: r.value, effort: r.effort, saidBy: r.saidBy }
  const fields = (Object.keys(wanted) as Array<keyof typeof wanted>).filter((f) => !same(wanted[f], now[f]))
  const pick = (from: typeof wanted | typeof now): ScopeFields => Object.fromEntries(fields.map((f) => [f, from[f]]))
  const placesOf = (keys: string[]) => keys.flatMap((k) => places.get(k) ?? [])
  const addNeeds = placesOf(form.needs.filter((k) => !r.needs.includes(k)))
  const removeNeeds = placesOf(r.needs.filter((k) => !form.needs.includes(k)))
  if (fields.length + addNeeds.length + removeNeeds.length === 0) return { body: null, faults }
  return { body: { documentId: r.documentId, anchor: r.anchor, title: r.title, set: pick(wanted), was: pick(now), addNeeds, removeNeeds }, faults }
}

/** Where each requirement stands, as a change names it. */
export const placesOf = (board: Pick<ScopeBoard, 'requirements' | 'elsewhere'>) =>
  new Map([...board.elsewhere, ...board.requirements].map((r) => [r.key, { documentId: r.documentId, anchor: r.anchor, title: r.title }]))

export interface PlanForm {
  days: string
  until: string
}
export const planFormOf = (plan: ScopePlan): PlanForm => ({ days: plan.capacityDays === null ? '' : String(plan.capacityDays), until: plan.until ?? '' })

/** The plan a form means; `fault` is of its days. */
export function planOf(form: PlanForm): { plan: ScopePlan } | { fault: string; values?: Record<string, number> } {
  const parsed = parseDays(form.days, SCOPE_LIMITS.capacityDaysMax, 0)
  return 'fault' in parsed ? parsed : { plan: { capacityDays: parsed.days, until: form.until === '' ? null : form.until } }
}
export const samePlan = (a: ScopePlan, b: ScopePlan): boolean => a.capacityDays === b.capacityDays && a.until === b.until

// ---- what stops a change ----

export type ScopeProblem = SpecsProblem & {
  /** Somebody else was first, or the text changed: the board is read again. */
  stale?: boolean
  /** The board is of a release that was frozen since: the release itself shows what was decided. */
  frozen?: boolean
}

export function scopeProblem(error: unknown): ScopeProblem {
  const code = codeOf(error)
  const details = ((error as { details?: unknown } | null)?.details ?? {}) as { reason?: unknown; limit?: unknown; max?: unknown }
  if (code === 'stale_revision') return { key: details.reason === 'requirement_gone' ? 'specs.scope.errors.gone' : 'specs.scope.errors.stale', stale: true }
  if (code === 'scope_need_invalid') return { key: details.reason === 'itself' ? 'specs.scope.errors.itself' : 'specs.scope.errors.loop', stale: true }
  if (code === 'limit_reached' && details.limit === 'needs_per_requirement') return { key: 'specs.scope.errors.manyNeeds', values: { max: SCOPE_LIMITS.needs } }
  if (code === 'limit_reached' && details.limit === 'requirements_per_scope') return { key: 'specs.scope.errors.manyRequirements', values: { max: SCOPE_LIMITS.requirements } }
  if (code === 'release_frozen') return { key: 'specs.releases.errors.frozen', frozen: true }
  return specsProblem(error)
}

// ---- which board ----

export type BoardOf = { type: 'spec' | 'release'; id: string }

/** `?spec=…` or `?release=…` of the page's address; null: neither. */
export function boardIn(search: string): BoardOf | null {
  const query = new URLSearchParams(search)
  for (const type of ['release', 'spec'] as const) {
    const id = query.get(type)
    if (id) return { type, id }
  }
  return null
}
export const queryOf = (of: BoardOf): { specId: string } | { releaseId: string } => (of.type === 'spec' ? { specId: of.id } : { releaseId: of.id })
