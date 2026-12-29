/**
 * What the page of a project's demands shows (SCP-1), without React: what the address says (which list, which view, the
 * filters, the demand that is open), the words of a failed call, what an answer still needs, a change of many demands
 * with what takes it back, and the form for the customer's Excel file. SCP-2: how far a clause of a contract is, and what
 * stands outside the contract. SCP-7: the matrix and the gaps of a regulation (`../controls`).
 */
import {
  CLAUSE_DELIVERIES,
  CONTROL_GAP_REASONS,
  CONTROL_LIMITS,
  CONTROL_STATES,
  CONTRACT_SCOPE_MARKS,
  CONTRACT_SCOPE_TYPES,
  DEMAND_FILL_FIELDS,
  DEMAND_KINDS,
  DEMAND_LIMITS,
  DEMAND_SOURCE_PROBLEMS,
  DEMAND_STATES,
  type ChangeDemandsBody,
  type ChangeDemandsResult,
  type ClauseDelivery,
  type ContractScopeItem,
  type ContractScopeMark,
  type ContractScopeType,
  type ControlGapReason,
  type ControlQuery,
  type ControlState,
  type Demand,
  type DemandFillField,
  type DemandList,
  type DemandListKind,
  type DemandQuery,
  type DemandSection,
  type DemandSourceProblem,
  type DemandState,
  type DemandWorkbook,
  type DemandWorkbookSheet,
  type FillDemandWorkbookBody,
} from '@nexgile/platform-client'
import { serverNow } from '../../server-clock'
import { codeOf, invalidFields, reasonOf } from '../../shell/errors'
import { byName } from '../by-name'
import { demandsPath, featurePath, specPath, workItemPath } from '../paths'
import { specsProblem, type SpecsProblem } from '../specs-errors'

// ---- words ----

export type DemandKind = Demand['kind']

export const LIST_KIND_KEYS: Readonly<Record<DemandListKind, string>> = {
  tender: 'specs.demands.listKind.tender',
  contract: 'specs.demands.listKind.contract',
  regulation: 'specs.demands.listKind.regulation',
  other: 'specs.demands.listKind.other',
}
export const STATE_KEYS: Readonly<Record<DemandState, string>> = {
  open: 'specs.demands.state.open',
  met: 'specs.demands.state.met',
  partly_met: 'specs.demands.state.partlyMet',
  refused: 'specs.demands.state.refused',
  not_a_demand: 'specs.demands.state.notADemand',
}
/** What a person can say about a control of a regulation (SCP-7): its state is worked out, not typed. */
const CONTROL_STATE_KEYS: Partial<Record<DemandState, string>> = { open: 'specs.controls.answer.relevant', not_a_demand: 'specs.controls.answer.notRelevant' }
export const stateKey = (state: DemandState, isControls: boolean): string => (isControls ? CONTROL_STATE_KEYS[state] : undefined) ?? STATE_KEYS[state]
/** The states a person can choose for the demands of a list. */
export const statesOf = (isControls: boolean): readonly DemandState[] => (isControls ? ['open', 'not_a_demand'] : DEMAND_STATES)
export const KIND_KEYS: Readonly<Record<DemandKind, string>> = {
  must: 'specs.demands.kind.must',
  should: 'specs.demands.kind.should',
  information: 'specs.demands.kind.information',
}
export const CHANGE_KEYS: Readonly<Record<NonNullable<Demand['change']>, string>> = {
  new: 'specs.demands.change.new',
  changed: 'specs.demands.change.changed',
  renumbered: 'specs.demands.change.renumbered',
  dropped: 'specs.demands.change.dropped',
}
export const PENDING_KEYS: Readonly<Record<NonNullable<Demand['pending']>, string>> = {
  add: 'specs.demands.pending.add',
  change: 'specs.demands.pending.change',
  number: 'specs.demands.pending.number',
  drop: 'specs.demands.pending.drop',
}
export const NOTE_KEYS: Readonly<Record<NonNullable<Demand['note']>, string>> = {
  demand_changed: 'specs.demands.note.demandChanged',
  requirement_gone: 'specs.demands.note.requirementGone',
}
/** What the text beside a state is: why, or what is missing. */
export const REASON_KEYS: Readonly<Record<DemandState, string>> = {
  open: 'specs.demands.answer.reason.open',
  met: 'specs.demands.answer.reason.met',
  partly_met: 'specs.demands.answer.reason.partlyMet',
  refused: 'specs.demands.answer.reason.refused',
  not_a_demand: 'specs.demands.answer.reason.open',
}
export const FILL_KEYS: Readonly<Record<DemandFillField, string>> = {
  state: 'specs.demands.export.columns.state',
  answer: 'specs.demands.export.columns.answer',
  requirement: 'specs.demands.export.columns.requirements',
  reason: 'specs.demands.export.columns.reason',
}
export const DELIVERY_KEYS: Readonly<Record<ClauseDelivery, string>> = {
  not_started: 'specs.demands.delivery.notStarted',
  in_work: 'specs.demands.delivery.inWork',
  done: 'specs.demands.delivery.done',
  accepted: 'specs.demands.delivery.accepted',
}
export const MARK_KEYS: Readonly<Record<ContractScopeMark, string>> = {
  goodwill: 'specs.demands.outside.mark.goodwill',
  change_request: 'specs.demands.outside.mark.changeRequest',
  internal: 'specs.demands.outside.mark.internal',
}
export const SCOPE_TYPE_KEYS: Readonly<Record<ContractScopeType, string>> = {
  feature: 'specs.demands.outside.type.feature',
  spec: 'specs.demands.outside.type.spec',
  work_item: 'specs.demands.outside.type.workItem',
}

// ---- failed calls ----

const REFUSED_KEYS: Readonly<Record<DemandSourceProblem, string>> = {
  not_found: 'specs.demands.errors.notFound',
  no_text: 'specs.demands.errors.noText',
  too_long: 'specs.demands.errors.tooLong',
  changed: 'specs.demands.errors.changed',
  waiting: 'specs.demands.errors.waiting',
  nothing_new: 'specs.demands.errors.nothingNew',
  quote_not_found: 'specs.demands.errors.quoteNotFound',
  number_not_found: 'specs.demands.errors.numberNotFound',
  not_excel: 'specs.demands.errors.notExcel',
  none_taken: 'specs.demands.errors.noneTaken',
  too_large: 'specs.demands.errors.tooLarge',
  source_away: 'specs.demands.errors.sourceAway',
  file_shared: 'specs.demands.errors.fileShared',
  file_limited: 'specs.demands.errors.fileLimited',
  organisations_list: 'specs.controls.errors.organisationsList',
}

const LIMIT_KEYS: Readonly<Record<string, string>> = {
  demand_lists_per_project: 'specs.demands.errors.lists',
  demands_per_list: 'specs.demands.errors.demands',
  requirements_per_demand: 'specs.demands.errors.requirements',
  proofs_per_control: 'specs.controls.errors.proofs',
  control_lists_per_project: 'specs.controls.errors.usedLists',
  projects_per_control_list: 'specs.controls.errors.usingProjects',
}

export interface DemandsProblem extends SpecsProblem {
  /** Somebody else changed it: what is shown is old. */
  stale?: boolean
  /** The state needs a reason. */
  needsReason?: boolean
}

export function demandsProblem(error: unknown): DemandsProblem {
  const code = codeOf(error)
  const details = (error as { details?: unknown } | null)?.details as Record<string, unknown> | undefined
  const max = typeof details?.max === 'number' ? details.max : 0
  if (code === 'demands_refused') {
    const problem = String(details?.problem ?? '')
    if (!(DEMAND_SOURCE_PROBLEMS as readonly string[]).includes(problem)) return { key: 'specs.demands.errors.refused' }
    if (problem === 'too_large') return { key: REFUSED_KEYS.too_large, values: { max: Math.floor(max / 1024 / 1024) } }
    return { key: REFUSED_KEYS[problem as DemandSourceProblem], ...(problem === 'too_long' ? { values: { max: DEMAND_LIMITS.perList } } : {}) }
  }
  if (code === 'stale_revision') return { key: 'specs.demands.errors.stale', stale: true }
  if (code === 'name_taken' && reasonOf(error) === 'demand_taken') return { key: 'specs.demands.errors.taken' }
  if (code === 'feature_disabled') return { key: details?.flag === 'specs.controls' ? 'specs.controls.errors.turnedOff' : 'specs.demands.errors.turnedOff' }
  if (code === 'conflict' && reasonOf(error) === 'not_a_control') return { key: 'specs.controls.errors.notAControl', stale: true }
  if (code === 'limit_reached') {
    const limit = String(details?.limit ?? '')
    if (Object.hasOwn(LIMIT_KEYS, limit)) return { key: LIMIT_KEYS[limit]!, values: { max } }
  }
  if (code === 'validation_failed') {
    const fields = invalidFields(error)
    if (fields.includes('reason')) return { key: 'specs.demands.errors.needsReason', needsReason: true }
    if (fields.includes('ownerUserId')) return { key: 'specs.demands.errors.owner' }
    if (fields.some((f) => f === 'anchor' || f === 'documentId')) return { key: 'specs.demands.errors.place' }
    if (fields.includes('goodUntil')) return { key: 'specs.controls.errors.goodUntil', values: { years: CONTROL_LIMITS.proofYears } }
    if (fields.includes('url') || fields.includes('sourceUrl')) return { key: 'specs.controls.errors.url' }
    if (fields.includes('accepted')) return { key: 'specs.demands.errors.acceptedLater' }
    if (fields.some((f) => f.startsWith('people'))) return { key: 'specs.demands.errors.people' }
    if (fields.includes('changeRequest')) return { key: 'specs.demands.errors.changeRequest' }
    // never the words of a project's form ("the key is not valid")
    return { key: 'specs.project.errors.invalidText' }
  }
  return specsProblem(error)
}

// ---- the address ----

export const LIST_VIEWS = ['demands', 'matrix', 'gaps', 'waiting', 'sections', 'declined', 'dropped'] as const
export type ListView = (typeof LIST_VIEWS)[number]
/** SCP-7: the views of a regulation that show the state of each control. */
export type ControlView = 'matrix' | 'gaps'
export const isControlView = (view: ListView): view is ControlView => view === 'matrix' || view === 'gaps'
export type RowsView = Exclude<ListView, ControlView | 'sections'>

/**
 * The views a list has: the matrix and the gaps only for a regulation (SCP-7); on the organisation's page no gaps, since
 * they belong to the projects. What a later version left out is a view once there is one, or when the address asks for it.
 */
export function viewsOf({ isControls, isOrganisations, edition, asked }: { isControls: boolean; isOrganisations: boolean; edition: number; asked: ListView }): ListView[] {
  return LIST_VIEWS.filter((v) => (v === 'matrix' ? isControls : v === 'gaps' ? isControls && !isOrganisations : v !== 'dropped' || v === asked || edition > 1))
}

export interface DemandFilters {
  q: string
  state: DemandState | null
  kind: DemandKind | null
  requirement: NonNullable<DemandQuery['requirement']> | null
  change: NonNullable<DemandQuery['change']> | null
  /** A person's id. */
  owner: string | null
  /** A section's id. */
  section: string | null
  /** Clauses of a contract that hand something over, how far they are; `named`: all of them. */
  delivery: DeliveryFilter | null
  /** Of the matrix: the state Nexgile worked out. */
  control: ControlState | null
  /** Of the gaps: why a control is not proved. */
  gap: ControlGapReason | null
}
export interface DemandsPlace {
  /** Null: the project's lists, or with `outside` what no clause of its contracts asks for. */
  list: string | null
  outside: OutsideView | null
  /** Of `outside`: specs, features or work items alone. */
  type: ContractScopeType | null
  view: ListView
  filters: DemandFilters
  /** The demand that is open. */
  demand: string | null
}

export const NO_FILTERS: DemandFilters = { q: '', state: null, kind: null, requirement: null, change: null, owner: null, section: null, delivery: null, control: null, gap: null }
export const DELIVERY_FILTERS = ['named', ...CLAUSE_DELIVERIES] as const
export type DeliveryFilter = (typeof DELIVERY_FILTERS)[number]
/** What stands outside the contract: what nobody marked yet, then by its mark. */
export const OUTSIDE_VIEWS = ['open', ...CONTRACT_SCOPE_MARKS] as const
export type OutsideView = (typeof OUTSIDE_VIEWS)[number]
export const REQUIREMENT_FILTERS = ['none', 'proposed', 'linked'] as const satisfies ReadonlyArray<NonNullable<DemandQuery['requirement']>>
export const CHANGE_FILTERS = ['new', 'changed', 'renumbered'] as const satisfies ReadonlyArray<NonNullable<DemandQuery['change']>>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const oneOf = <T extends string>(all: readonly T[], value: string | null): T | null => (value !== null && (all as readonly string[]).includes(value) ? (value as T) : null)
const idOf = (value: string | null) => (value !== null && UUID.test(value) ? value.toLowerCase() : null)
/** The longest search the API takes. */
export const SEARCH_CHARS = 200

/** What an address shows; anything the API would refuse is left out. */
export function placeOf(search: string): DemandsPlace {
  const p = new URLSearchParams(search)
  const list = idOf(p.get('list'))
  return {
    list,
    outside: list === null ? oneOf(OUTSIDE_VIEWS, p.get('outside')) : null,
    type: oneOf(CONTRACT_SCOPE_TYPES, p.get('type')),
    view: oneOf(LIST_VIEWS, p.get('view')) ?? 'demands',
    filters: {
      q: [...(p.get('q') ?? '')].slice(0, SEARCH_CHARS).join(''),
      state: oneOf(DEMAND_STATES, p.get('state')),
      kind: oneOf(DEMAND_KINDS, p.get('kind')),
      requirement: oneOf(REQUIREMENT_FILTERS, p.get('requirement')),
      change: oneOf(CHANGE_FILTERS, p.get('change')),
      owner: idOf(p.get('owner')),
      section: idOf(p.get('section')),
      delivery: oneOf(DELIVERY_FILTERS, p.get('delivery')),
      control: oneOf(CONTROL_STATES, p.get('control')),
      gap: oneOf(CONTROL_GAP_REASONS, p.get('gap')),
    },
    demand: idOf(p.get('demand')),
  }
}

/** The address's query of a place, with its `?`; what is not set is left out. */
export function placeSearch(place: { list: string | null; outside?: OutsideView | null; type?: ContractScopeType | null; view?: ListView; filters?: Partial<DemandFilters>; demand?: string | null }): string {
  const p = new URLSearchParams()
  if (place.list) p.set('list', place.list)
  else if (place.outside) p.set('outside', place.outside)
  if (place.type) p.set('type', place.type)
  if (place.view && place.view !== 'demands') p.set('view', place.view)
  for (const [name, value] of Object.entries(place.filters ?? {})) if (value) p.set(name, value)
  if (place.demand) p.set('demand', place.demand)
  const s = p.toString()
  return s ? `?${s}` : ''
}

/** The address of a place of the page. */
export const demandsHref = (orgSlug: string, key: string, place: Parameters<typeof placeSearch>[0]): string => demandsPath(orgSlug, key, placeSearch(place))

export const hasFilters = (f: DemandFilters): boolean => Object.values(f).some((v) => (typeof v === 'string' ? v.trim() !== '' : v !== null))

const EMPTY_KEYS: Readonly<Record<RowsView, string>> = {
  demands: 'specs.demands.rows.none',
  waiting: 'specs.demands.rows.noneWaiting',
  declined: 'specs.demands.rows.noneDeclined',
  dropped: 'specs.demands.rows.noneDropped',
}
/** What a view without rows says. A list made without a file has no sections to read: its demands are added by hand. */
export const emptyRowsKey = (view: RowsView, list: { isFiltered: boolean; hasFiles: boolean }): string =>
  list.isFiltered ? 'specs.demands.rows.noMatch' : view === 'demands' && !list.hasFiles ? 'specs.demands.rows.noneByHand' : EMPTY_KEYS[view]

/** The demands of a view, as the API is asked for them. */
export function demandQuery(view: RowsView, f: DemandFilters, cursor?: string | null): Partial<DemandQuery> {
  const q = f.q.trim()
  return {
    view: view === 'demands' ? 'listed' : view,
    limit: DEMAND_LIMITS.page,
    ...(q ? { q } : {}),
    // what waits, was declined or is gone has no answer to look for
    ...(view === 'demands' && f.state ? { state: f.state } : {}),
    ...(view === 'demands' && f.requirement ? { requirement: f.requirement } : {}),
    ...(view === 'demands' && f.change ? { change: f.change } : {}),
    ...(view === 'demands' && f.owner ? { ownerUserId: f.owner } : {}),
    // the numbers above the rows count the clauses that hand something over, and so do the rows they lead to
    ...(view === 'demands' && f.delivery ? { deliverable: 'named' as const, ...(f.delivery === 'named' ? {} : { delivery: f.delivery }) } : {}),
    ...(f.kind ? { kind: f.kind } : {}),
    ...(f.section ? { sectionId: f.section } : {}),
    ...(cursor ? { cursor } : {}),
  }
}

/** The controls of the matrix or the gaps, as the API is asked for them (SCP-7). */
export function controlQuery(view: ControlView, f: DemandFilters, cursor?: string | null): Partial<ControlQuery> {
  const q = f.q.trim()
  return {
    view: view === 'gaps' ? 'gaps' : 'all',
    ...(q ? { q } : {}),
    ...(f.owner ? { ownerUserId: f.owner } : {}),
    ...(view === 'matrix' && f.control ? { state: f.control } : {}),
    ...(view === 'gaps' && f.gap ? { reason: f.gap } : {}),
    ...(cursor ? { cursor } : {}),
  }
}

// ---- answers ----

export const characters = (text: string): number => [...text].length

/** Whether a state can be stored: met needs a requirement or a reason, partly met and refused a reason, and so does a control that is not relevant. */
export function needsReason(state: DemandState, reason: string, isLinked: boolean, isControls = false): boolean {
  if (reason.trim() !== '') return false
  if (isControls && state === 'not_a_demand') return true
  return state === 'partly_met' || state === 'refused' || (state === 'met' && !isLinked)
}

export interface BulkChange {
  state?: DemandState
  kind?: DemandKind
  reason?: string
  ownerUserId?: string | null
  dueOn?: string | null
}

/** One request takes `changeMany` demands; more are several requests, and one undo takes all of them back. */
export function changeBatches(demands: ReadonlyArray<Pick<Demand, 'id' | 'revision'>>, change: BulkChange): ChangeDemandsBody[] {
  const out: ChangeDemandsBody[] = []
  for (let i = 0; i < demands.length; i += DEMAND_LIMITS.changeMany) {
    out.push({ changes: demands.slice(i, i + DEMAND_LIMITS.changeMany).map((d) => ({ demandId: d.id, revision: d.revision, ...change })), isUndo: false })
  }
  return out
}

export function undoBatches(changed: ChangeDemandsResult['changed']): ChangeDemandsBody[] {
  const out: ChangeDemandsBody[] = []
  for (let i = 0; i < changed.length; i += DEMAND_LIMITS.changeMany) out.push({ changes: changed.slice(i, i + DEMAND_LIMITS.changeMany), isUndo: true })
  return out
}

/** How many demands a change left out, by reason. */
export function skippedBy(skipped: ChangeDemandsResult['skipped']): Partial<Record<ChangeDemandsResult['skipped'][number]['why'], number>> {
  const out: Partial<Record<ChangeDemandsResult['skipped'][number]['why'], number>> = {}
  for (const s of skipped) out[s.why] = (out[s.why] ?? 0) + 1
  return out
}

/**
 * Who an answer can belong to. Of a list for named people it is they and nobody else, also somebody who has the project
 * through the organisation alone and is not one of its members.
 */
export const ownersFor = (named: DemandList['people'], members: ReadonlyArray<{ userId: string; name: string }>, unnamed: string): ReadonlyArray<{ userId: string; name: string }> =>
  named ? byName(named, (p) => p.name).map((p) => ({ userId: p.userId, name: p.name ?? unnamed })) : members

/** The demand after `id` in `order`, the last order on the screen that had it, that is still `shown`. */
export function nextOf<T extends { id: string }>(id: string | null, order: readonly string[], shown: readonly T[]): T | undefined {
  const at = id === null ? -1 : order.indexOf(id)
  if (at < 0) return undefined
  const byId = new Map(shown.map((d) => [d.id, d]))
  const next = order.slice(at + 1).find((x) => byId.has(x))
  return next === undefined ? undefined : byId.get(next)
}

/** The demands a change left out only because they need a reason: they stay ticked, so that the reason is all that is left to write. */
export const withoutReason = (skipped: ChangeDemandsResult['skipped']): string[] => skipped.filter((s) => s.why === 'needs_reason').map((s) => s.demandId)

/** Why a list to choose from is empty: what was found is chosen already, the words find nothing, or there is nothing at all. */
export const whyEmpty = (query: string, found: number): 'taken' | 'nothing' | 'none' => (found > 0 ? 'taken' : query.trim() ? 'nothing' : 'none')

// ---- sections ----

/** Places that look like a demand and that nobody named: the ones a person should look at. */
export const unnamedPlaces = (s: Pick<DemandSection, 'places' | 'found' | 'declined'>): number => Math.max(0, s.places - s.found - s.declined)

export type SectionFilter = 'all' | 'unread' | 'gaps'

export function sectionsShown(sections: readonly DemandSection[], filter: SectionFilter): DemandSection[] {
  if (filter === 'unread') return sections.filter((s) => s.readBy === null)
  if (filter === 'gaps') return sections.filter((s) => s.readBy !== null && unnamedPlaces(s) > 0)
  return [...sections]
}

// ---- lists ----

/** Sections nobody read: the agent or the rules go on there. */
export const unread = (list: Pick<DemandList, 'sections'>): number => list.sections.total - list.sections.read


// ---- contracts ----

/** Today in UTC, as the API counts days that are due. */
export const todayOf = (now: number = serverNow()): string => new Date(now).toISOString().slice(0, 10)

/** Whether a clause should have been handed over and is not. */
export const isOverdue = (d: Pick<Demand, 'clause' | 'dueOn'>, today: string): boolean => d.clause !== null && d.dueOn !== null && d.dueOn < today && d.clause.delivery !== 'done' && d.clause.delivery !== 'accepted'

/** Whether a clause says more than its words: then its row shows what. */
export const saysMore = ({ clause }: Pick<Demand, 'clause'>): boolean => clause !== null && (clause.deliverable !== null || clause.accepted !== null || clause.hasPenalty === true || clause.delivery !== 'not_started')

/** The page of something outside the contract. */
export const outsideHref = (orgSlug: string, key: string, item: Pick<ContractScopeItem, 'type' | 'ref'>): string =>
  item.type === 'spec' ? specPath(orgSlug, key, item.ref) : item.type === 'feature' ? featurePath(orgSlug, key, item.ref) : workItemPath(orgSlug, key, item.ref)

export const outsideKey = (item: Pick<ContractScopeItem, 'type' | 'id'>): string => `${item.type} ${item.id}`

// ---- the customer's own file ----

export type FillForm = Pick<FillDemandWorkbookBody, 'sheets' | 'words'>

/** The form as the file suggests it. */
export const fillFormOf = (book: Pick<DemandWorkbook, 'sheets' | 'words'>): FillForm => ({
  sheets: book.sheets.map((s) => ({ name: s.name, columns: { ...s.suggested } })),
  words: { ...book.words },
})

/** The letters of a column: 1 is A, 27 is AA. */
export function columnName(column: number): string {
  let out = ''
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out
  return out
}

export type FillFault = { sheet: string; kind: 'twice'; column: number } | { sheet: null; kind: 'nothing' }

/** Why the form cannot be sent: a column named twice in one sheet, or no column at all. */
export function fillFault(form: FillForm): FillFault | null {
  for (const s of form.sheets) {
    const seen = new Set<number>()
    for (const field of DEMAND_FILL_FIELDS) {
      const column = s.columns[field]
      if (column === null) continue
      if (seen.has(column)) return { sheet: s.name, kind: 'twice', column }
      seen.add(column)
    }
  }
  return form.sheets.some((s) => DEMAND_FILL_FIELDS.some((f) => s.columns[f] !== null)) ? null : { sheet: null, kind: 'nothing' }
}

/** Cells with something in them that the form writes over; a formula is never written over. */
export function writtenOver(sheet: DemandWorkbookSheet, columns: FillForm['sheets'][number]['columns']): { filled: number; formulas: number } {
  const chosen = new Set(DEMAND_FILL_FIELDS.flatMap((f) => columns[f] ?? []))
  const named = sheet.columns.filter((c) => chosen.has(c.column))
  return { filled: named.reduce((n, c) => n + Math.max(0, c.filled - c.formulas), 0), formulas: named.reduce((n, c) => n + c.formulas, 0) }
}

/** The sheets that get something: one without a column stays as it is. */
export const fillBody = (fileId: string, form: FillForm): FillDemandWorkbookBody => ({ fileId, sheets: form.sheets.filter((s) => DEMAND_FILL_FIELDS.some((f) => s.columns[f] !== null)), words: form.words })

/** The file name an answer gives, or `fallback`: only a plain name. */
export function fileNameOf(disposition: string | null, fallback: string): string {
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition ?? '')?.[1]
  let name = /filename="([^"]+)"/.exec(disposition ?? '')?.[1] ?? ''
  if (star) {
    try {
      name = decodeURIComponent(star)
    } catch {
      // the plain one
    }
  }
  return name.replace(/[\\/\p{Cc}]/gu, '_').trim() || fallback
}
