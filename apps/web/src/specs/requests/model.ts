/** The words and rules of the pages of requests between projects (SGN-5), with no React. */
import {
  PROJECT_REQUEST_FILTERS,
  PROJECT_REQUEST_LIMITS,
  PROJECT_REQUEST_SIDES,
  type CreateProjectRequestBody,
  type ProjectRequest,
  type ProjectRequestFilter,
  type ProjectRequestSide,
  type ProjectRequestState,
  type ProjectRequestWarning,
  type UpdateProjectRequestBody,
} from '@nexgile/platform-client'
import { codeOf, detailNumber, detailString, detailStrings, invalidFields, reasonOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export const SIDE_KEYS: Readonly<Record<ProjectRequestSide, string>> = {
  asked: 'specs.projectRequests.side.asked',
  received: 'specs.projectRequests.side.received',
}

export const STATE_KEYS: Readonly<Record<ProjectRequestState, string>> = {
  sent: 'specs.projectRequests.state.sent',
  accepted: 'specs.projectRequests.state.accepted',
  refused: 'specs.projectRequests.state.refused',
  done: 'specs.projectRequests.state.done',
  withdrawn: 'specs.projectRequests.state.withdrawn',
}

export const WARNING_KEYS: Readonly<Record<ProjectRequestWarning, string>> = {
  late: 'specs.projectRequests.warning.late',
  unanswered: 'specs.projectRequests.warning.unanswered',
  item_canceled: 'specs.projectRequests.warning.itemCanceled',
  asking_canceled: 'specs.projectRequests.warning.askingCanceled',
  project_gone: 'specs.projectRequests.warning.projectGone',
}

// ── what the list shows ─────────────────────────────────────────────────────

/** `all`, or one of the filters of the route; the list starts with the open ones. */
export type ListFilter = ProjectRequestFilter | 'all'
export const LIST_FILTERS: readonly ListFilter[] = [...PROJECT_REQUEST_FILTERS, 'all']
export const FILTER_KEYS: Readonly<Record<ListFilter, string>> = { ...STATE_KEYS, open: 'specs.projectRequests.filter.open', late: 'specs.projectRequests.filter.late', all: 'specs.projectRequests.filter.all' }

export interface ListView {
  side: ProjectRequestSide
  show: ListFilter
}

/** The list an address asks for (`?side=received&show=refused`). */
export function viewOf(search: string): ListView {
  const params = new URLSearchParams(search)
  return { side: PROJECT_REQUEST_SIDES.find((s) => s === params.get('side')) ?? 'asked', show: LIST_FILTERS.find((f) => f === params.get('show')) ?? 'open' }
}

export function viewSearch(view: ListView): string {
  const params = new URLSearchParams()
  if (view.side !== 'asked') params.set('side', view.side)
  if (view.show !== 'open') params.set('show', view.show)
  const search = params.toString()
  return search ? `?${search}` : ''
}

// ── forms ───────────────────────────────────────────────────────────────────

export interface AskValues {
  toProjectId: string
  title: string
  need: string
  neededBy: string
  /** The key of the work item that waits, when it is asked for a work item the person names. */
  item: string
}

/** Today in UTC, the day the server compares with. */
export const todayOf = (now: number): string => new Date(now).toISOString().slice(0, 10)

/** What the dialog sends, or null while something is missing. `about`: what it is asked for, when the page knows. */
export function askBodyOf(v: AskValues, about: { item: string } | { specId: string } | null): CreateProjectRequestBody | null {
  const [title, need, item] = [v.title.trim(), v.need.trim(), v.item.trim().toUpperCase()]
  if (!v.toProjectId || !title || !need || !v.neededBy || (!about && !item)) return null
  return { toProjectId: v.toProjectId, title, need, neededBy: v.neededBy, ...(about ?? { item }) }
}

/** The fields of a new request, in their order, that `askBodyOf` still needs. */
export function missingOf(v: AskValues, about: { item: string } | { specId: string } | null): Array<'toProject' | 'title' | 'need' | 'neededBy' | 'item'> {
  const empty = { toProject: !v.toProjectId, title: !v.title.trim(), need: !v.need.trim(), neededBy: !v.neededBy, item: !about && !v.item.trim() }
  return (['toProject', 'title', 'need', 'neededBy', 'item'] as const).filter(field => empty[field])
}

/** The date a yes starts with: the one it is needed by, or none once that has passed. */
export const promiseOf = (r: Pick<ProjectRequest, 'neededBy'>, today: string): string => (r.neededBy < today ? '' : r.neededBy)

/** Only what the person changed, or null. */
export function editBodyOf(r: Pick<ProjectRequest, 'title' | 'need' | 'neededBy'>, v: Pick<AskValues, 'title' | 'need' | 'neededBy'>): Omit<UpdateProjectRequestBody, 'version'> | null {
  const [title, need] = [v.title.trim(), v.need.trim()]
  if (!title || !need || !v.neededBy) return null
  const out = { ...(title !== r.title ? { title } : {}), ...(need !== r.need ? { need } : {}), ...(v.neededBy !== r.neededBy ? { neededBy: v.neededBy } : {}) }
  return Object.keys(out).length > 0 ? out : null
}

// ── refusals ────────────────────────────────────────────────────────────────

export interface RequestProblem extends SpecsProblem {
  /** Somebody changed it first: the page reads it again. */
  changed?: boolean
}

const CONFLICT_KEYS: Readonly<Record<string, string>> = {
  sent: 'specs.projectRequests.errors.changed',
  accepted: 'specs.projectRequests.errors.accepted',
  refused: 'specs.projectRequests.errors.refused',
  done: 'specs.projectRequests.errors.done',
  withdrawn: 'specs.projectRequests.errors.withdrawn',
  item_canceled: 'specs.projectRequests.errors.itemCanceled',
  project_gone: 'specs.projectRequests.errors.projectGone',
}

const FIELD_KEYS: Readonly<Record<string, string>> = {
  toProjectId: 'specs.projectRequests.errors.project',
  title: 'specs.projectRequests.errors.title',
  need: 'specs.projectRequests.errors.need',
  neededBy: 'specs.projectRequests.errors.neededBy',
  date: 'specs.projectRequests.errors.date',
  item: 'specs.projectRequests.errors.item',
  specId: 'specs.projectRequests.errors.spec',
  reason: 'specs.projectRequests.errors.reason',
  personId: 'specs.projectRequests.errors.person',
}

export function requestProblem(error: unknown): RequestProblem {
  const code = codeOf(error)
  if (code === 'version_conflict') return { key: 'specs.projectRequests.errors.changed', changed: true }
  if (code === 'conflict') {
    const reason = reasonOf(error) ?? ''
    if (Object.hasOwn(CONFLICT_KEYS, reason)) return { key: CONFLICT_KEYS[reason]!, changed: true }
  }
  if (code === 'dependency_cycle') {
    const projects = detailStrings(error, 'projects')
    if (projects.length > 0) return { key: 'specs.projectRequests.errors.circle', values: { projects: projects.join(', ') } }
  }
  if (code === 'limit_reached') {
    const count = detailNumber(error, 'max') ?? 0
    const limit = detailString(error, 'limit')
    if (limit === 'open_requests_per_item') return { key: 'specs.projectRequests.errors.tooManyOfItem', values: { count: count || PROJECT_REQUEST_LIMITS.openPerItem } }
    if (limit === 'open_requests_per_project') return { key: 'specs.projectRequests.errors.tooManyOfProject', values: { count: count || PROJECT_REQUEST_LIMITS.openPerProject } }
  }
  if (code === 'validation_failed') {
    const field = invalidFields(error).find((f) => Object.hasOwn(FIELD_KEYS, f))
    if (field) return { key: FIELD_KEYS[field]! }
  }
  return specsProblem(error)
}

/** What withdrawing means: a request sent for a spec has no work item that waits for it. */
export const withdrawKeyOf = (request: Pick<ProjectRequest, 'spec'>): string => (request.spec ? 'specs.projectRequests.withdraw.descriptionSpec' : 'specs.projectRequests.withdraw.description')
