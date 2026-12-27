/**
 * What GitHub answers about issues, read into our own shape. An issue is known by its number, which it keeps as long as it is
 * in its repository; its key is `shop#12`.
 *
 * - **Types**: an organisation can have types of issues, and an issue can have none. An issue that holds others and is in none
 *   itself is what GitHub's teams use for an epic, so it is a type of its own here, unless its own type says more.
 * - **Statuses**: open, or closed for one of three reasons. Where GitHub's own statuses of issues are turned on (a preview in
 *   2026) those count instead.
 * - **Priority and due date** are fields of an organisation (`Priority`, `Target date`), where it has them.
 *
 * Nothing here trusts an answer (jira/fields.ts).
 */
import { TRACKER_LIMITS, type TrackerCategory, type TrackerChange, type TrackerFieldKind, type TrackerLevel } from '@nexgile/platform-client'
import type { ReadComment, ReadTicket, TrackerShape } from '../client.ts'
import { issueTextHere } from '../issue-texts.ts'
import { cut, idOf, isObject, lineOf, listOf, momentOf, numberIdOf, type Json } from '../jira/fields.ts'

interface NamedType {
  id: string
  name: string
  level: TrackerLevel
}
interface NamedStatus {
  id: string
  name: string
  category: TrackerCategory
  /** Closed without being built. */
  dropped: boolean
  /** An issue is closed as a duplicate only together with the one that it repeats. */
  duplicate: boolean
}
interface OwnField {
  id: string
  name: string
  kind: TrackerFieldKind
  /** The number by which it is written. */
  number: string | null
  options: string[]
}
export interface GithubShape {
  /** False: a server that knows no issues in issues. */
  nests: boolean
  types: NamedType[]
  /** GitHub's own statuses; empty where they are not turned on. */
  statuses: NamedStatus[]
  fields: OwnField[]
  priority: OwnField | null
  due: OwnField | null
}

const PLAIN: NamedType = { id: 'issue', name: 'Issue', level: 'item' }
/** An issue that holds others. */
const HOLDS: NamedType = { id: 'parent', name: 'Issue with sub-issues', level: 'epic' }
const EPIC = /^(?:epic|initiative)s?$/i
/** One of the three types that GitHub gives an organisation at the start, and the one that is broken up into others. */
const FEATURE = /^features?$/i

const OPEN: NamedStatus = { id: 'open', name: 'Open', category: 'todo', dropped: false, duplicate: false }
const CLOSED: Readonly<Record<string, NamedStatus>> = {
  COMPLETED: { id: 'completed', name: 'Completed', category: 'done', dropped: false, duplicate: false },
  NOT_PLANNED: { id: 'not_planned', name: 'Not planned', category: 'done', dropped: true, duplicate: false },
  DUPLICATE: { id: 'duplicate', name: 'Duplicate', category: 'done', dropped: true, duplicate: true },
}
const closedAs = (reason: unknown): NamedStatus => (typeof reason === 'string' && Object.hasOwn(CLOSED, reason) ? CLOSED[reason]! : CLOSED.COMPLETED!)
const DOING = /start|progress|review|doing/i

const nodesOf = (value: unknown): Json[] => listOf(isObject(value) ? value.nodes : null)

function statusOf(value: unknown): NamedStatus | null {
  if (!isObject(value)) return null
  const [id, name, of] = [idOf(value.id), lineOf(value.name), isObject(value.category) ? value.category : {}]
  if (!id || !name) return null
  const closed = of.state === 'CLOSED'
  return { id, name, category: closed ? 'done' : DOING.test(`${typeof of.key === 'string' ? of.key : ''} ${name}`) ? 'doing' : 'todo', dropped: closed && (of.stateReason === 'NOT_PLANNED' || of.stateReason === 'DUPLICATE'), duplicate: closed && of.stateReason === 'DUPLICATE' }
}

const FIELD_KINDS: Readonly<Record<string, TrackerFieldKind>> = { IssueFieldSingleSelect: 'choice', IssueFieldMultiSelect: 'choice', IssueFieldDate: 'date', IssueFieldNumber: 'number', IssueFieldText: 'text' }
function fieldOf(value: Json): OwnField[] {
  const [id, name] = [idOf(value.id), lineOf(value.name)]
  const kind = typeof value.__typename === 'string' && Object.hasOwn(FIELD_KINDS, value.__typename) ? FIELD_KINDS[value.__typename]! : null
  return id && name && kind ? [{ id, name, kind, number: numberIdOf(value.fullDatabaseId), options: value.__typename === 'IssueFieldSingleSelect' ? listOf(value.options).flatMap((o) => lineOf(o.name) ?? []) : [] }] : []
}

export function shapeOf(repository: Json): GithubShape {
  const fields = nodesOf(repository.issueFields).flatMap(fieldOf).slice(0, 200)
  const types = nodesOf(repository.issueTypes).flatMap((t): NamedType[] => {
    const [id, name] = [idOf(t.id), lineOf(t.name)]
    return id && name && t.isEnabled !== false ? [{ id, name, level: EPIC.test(name) ? 'epic' : 'item' }] : []
  })
  return {
    nests: repository.issueTypes !== undefined,
    types: types.slice(0, 100),
    statuses: nodesOf(repository.planningStatuses).flatMap((s) => statusOf(s) ?? []).slice(0, 100),
    fields,
    priority: fields.find((f) => f.options.length > 0 && /^priority$/i.test(f.name)) ?? null,
    due: fields.find((f) => f.kind === 'date' && /^(?:due|target)(?: date)?$/i.test(f.name)) ?? null,
  }
}

export const typesOf = (shape: GithubShape): NamedType[] => [...(shape.nests ? [HOLDS] : []), PLAIN, ...shape.types]
export const statusesOf = (shape: GithubShape): NamedStatus[] => (shape.statuses.length > 0 ? shape.statuses : [OPEN, ...Object.values(CLOSED)])

export const trackerShapeOf = (shape: GithubShape): TrackerShape => ({
  types: typesOf(shape),
  statuses: statusesOf(shape).map(({ id, name, category }) => ({ id, name, category })),
  dropped: statusesOf(shape).flatMap((s) => (s.dropped ? [s.id] : [])),
  notFromHere: statusesOf(shape).flatMap((s) => (s.duplicate ? [s.id] : [])),
  // the two that are read as priority and due date are no fields to pick
  fields: shape.fields.filter((f) => f !== shape.priority && f !== shape.due).map(({ id, name, kind }) => ({ id, name, kind })),
  linkTypes: shape.nests ? [{ name: 'Blocks', outward: 'blocks', inward: 'is blocked by' }] : [],
  epicField: null,
  sprintField: null,
})

function typeOf(issue: Json): NamedType {
  const own = isObject(issue.issueType) ? { id: idOf(issue.issueType.id), name: lineOf(issue.issueType.name) } : null
  const holds = isObject(issue.subIssuesSummary) && typeof issue.subIssuesSummary.total === 'number' && issue.subIssuesSummary.total > 0 && !isObject(issue.parent)
  if (holds && (!own?.name || FEATURE.test(own.name))) return HOLDS
  return own?.id && own.name ? { id: own.id, name: own.name, level: 'item' } : PLAIN
}

/** `shop#12`; null for an issue of another owner, whose address does not begin as those of this one do. */
export function keyOf(issue: unknown, owner: string): string | null {
  if (!isObject(issue) || !isObject(issue.repository) || !isObject(issue.repository.owner)) return null
  const [name, login, number] = [lineOf(issue.repository.name), lineOf(issue.repository.owner.login), numberIdOf(issue.number)]
  return name && number && login?.toLowerCase() === owner.toLowerCase() ? `${name}#${number}` : null
}

const loginOf = (value: unknown): string | null => (isObject(value) ? lineOf(value.login) : null)

/** The value of a field of the organisation. */
function valueOf(value: Json): { id: string; value: string | number } | null {
  const id = isObject(value.field) ? idOf(value.field.id) : null
  if (!id) return null
  if (typeof value.number === 'number' && Number.isFinite(value.number)) return { id, value: value.number }
  const words = value.__typename === 'IssueFieldTextValue' ? issueTextHere(value.text, TRACKER_LIMITS.fieldChars) : value.__typename === 'IssueFieldMultiSelectValue' ? listOf(value.options).flatMap((o) => lineOf(o.name) ?? []).join(', ') : (lineOf(value.name) ?? lineOf(value.date))
  return words ? { id, value: cut(words, TRACKER_LIMITS.fieldChars) } : null
}

function changeOf(event: Json): TrackerChange | null {
  const at = momentOf(event.createdAt)?.toISOString()
  if (!at) return null
  const nameOf = (type: unknown) => (isObject(type) ? lineOf(type.name) : null)
  switch (event.__typename) {
    case 'ClosedEvent':
      return { at, what: 'status', from: OPEN.name, to: closedAs(event.stateReason).name }
    case 'ReopenedEvent':
      return { at, what: 'status', from: null, to: OPEN.name }
    case 'IssueTypeAddedEvent':
      return { at, what: 'type', from: null, to: nameOf(event.issueType) }
    case 'IssueTypeChangedEvent':
      return { at, what: 'type', from: nameOf(event.prevIssueType), to: nameOf(event.issueType) }
    case 'IssueTypeRemovedEvent':
      return { at, what: 'type', from: nameOf(event.issueType), to: null }
    default:
      return null
  }
}

/** The comments that were read, oldest first, numbered from the first of all. */
export function commentsOf(nodes: readonly Json[], total: number): ReadTicket['comments'] {
  const kept = nodes.slice(-TRACKER_LIMITS.comments)
  const first = Math.max(total, kept.length) - kept.length
  return {
    total: Math.max(total, kept.length),
    read: kept.flatMap((c, i): ReadComment[] => {
      const [externalId, createdAt] = [numberIdOf(c.fullDatabaseId) ?? numberIdOf(c.databaseId), momentOf(c.createdAt)]
      if (!externalId || !createdAt) return []
      return [{ externalId, number: first + i + 1, author: loginOf(c.author), app: isObject(c.author) && c.author.__typename === 'Bot', limited: false, body: issueTextHere(c.body, TRACKER_LIMITS.commentChars), files: [], createdAt, changedAt: momentOf(c.updatedAt) ?? createdAt }]
    }),
  }
}

export interface IssueThere {
  issue: Json
  number: string
  /** How many comments it has, and the newest of them. */
  comments: { total: number; nodes: Json[]; before: string | null }
}
/** An issue of an answer; null when it is none. */
export function issueOf(value: unknown): IssueThere | null {
  if (!isObject(value)) return null
  const number = numberIdOf(value.number)
  if (!number) return null
  const { comments } = value
  const page = isObject(comments) && isObject(comments.pageInfo) ? comments.pageInfo : {}
  return { issue: value, number, comments: { total: isObject(comments) && typeof comments.totalCount === 'number' ? comments.totalCount : 0, nodes: nodesOf(comments), before: page.hasPreviousPage === true && typeof page.startCursor === 'string' ? page.startCursor : null } }
}

export function ticketOf(there: IssueThere, of: { shape: GithubShape; owner: string; repository: string; picked: readonly string[]; comments: readonly Json[] | null }): ReadTicket {
  const { issue, number } = there
  const { shape, owner } = of
  const key = `${of.repository}#${number}`
  const type = typeOf(issue)
  const status = statusOf(issue.status) ?? (issue.state === 'CLOSED' ? closedAs(issue.stateReason) : OPEN)
  const changedAt = momentOf(issue.updatedAt) ?? momentOf(issue.createdAt) ?? new Date(0)
  const values = new Map(nodesOf(issue.issueFieldValues).flatMap((v) => {
    const read = valueOf(v)
    return read ? [[read.id, read.value] as const] : []
  }))
  const due = shape.due && values.get(shape.due.id)
  const priority = shape.priority && values.get(shape.priority.id)
  const [assignee] = nodesOf(issue.assignees)
  const linked = (value: unknown, words: string) => nodesOf(value).flatMap((other) => {
    const at = keyOf(other, owner)
    return at ? [{ type: 'Blocks', words, key: at }] : []
  })
  return {
    externalId: number,
    key,
    title: lineOf(issue.title, 500) ?? key,
    typeId: type.id,
    type: type.name,
    statusId: status.id,
    status: status.name,
    category: status.category,
    // the reason why it was closed is a status of its own
    resolution: null,
    priority: typeof priority === 'string' ? priority : null,
    body: issueTextHere(issue.body),
    parentKey: keyOf(issue.parent, owner),
    links: [...linked(issue.blocking, 'blocks'), ...linked(issue.blockedBy, 'is blocked by')].slice(0, 200),
    labels: [...new Set(nodesOf(issue.labels).flatMap((l) => lineOf(l.name) ?? []))],
    components: [],
    fixVersions: [],
    affectsVersions: [],
    reporter: loginOf(issue.author),
    assignee: loginOf(assignee),
    assigneeId: loginOf(assignee) ? numberIdOf(assignee!.databaseId) : null,
    // what a team works towards next is a milestone there
    sprint: isObject(issue.milestone) ? lineOf(issue.milestone.title) : null,
    dueOn: typeof due === 'string' && /^\d{4}-\d{2}-\d{2}/.test(due) && momentOf(`${due.slice(0, 10)}T00:00:00Z`) ? due.slice(0, 10) : null,
    createdAt: momentOf(issue.createdAt) ?? changedAt,
    changedAt,
    resolvedAt: momentOf(issue.closedAt),
    fields: Object.fromEntries(of.picked.flatMap((id) => (values.has(id) ? [[id, values.get(id)!]] : []))),
    history: nodesOf(issue.timelineItems).flatMap((e) => changeOf(e) ?? []).reverse().slice(0, TRACKER_LIMITS.history),
    comments: of.comments && commentsOf(of.comments, there.comments.total),
    files: of.comments && [],
  }
}
