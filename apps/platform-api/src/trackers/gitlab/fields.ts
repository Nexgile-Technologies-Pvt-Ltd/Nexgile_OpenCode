/**
 * What GitLab answers about work items (issues, tasks, epics, incidents), read into our own shape. A work item is known by
 * its number among all of GitLab; people know it by the one of its project: `contoso/shop#12`. An epic belongs to a group and
 * not to a project (`contoso&5`), and only GitLab's paid plans have them.
 *
 * - **Statuses** are a list of each type where GitLab has them (paid plans, since version 18), else open and closed.
 * - **A priority** is a field of the group, where it made one with that name. The weight is offered as a field too.
 * - **A line that begins with a slash** is an order to GitLab in a text that comes from outside (`/close`), so ours are marked
 *   as text (`textThere`).
 *
 * Nothing here trusts an answer (jira/fields.ts).
 */
import { TRACKER_LIMITS, type TrackerCategory, type TrackerFieldKind, type TrackerLevel } from '@nexgile/platform-client'
import type { ReadComment, ReadTicket, TrackerShape } from '../client.ts'
import { issueTextHere, issueTextThere, outsideCode } from '../issue-texts.ts'
import { cut, isObject, lineOf, listOf, momentOf, numberIdOf, type Json } from '../jira/fields.ts'

const GID = 'gid://gitlab/'
/** The number at the end of a global id, such as `gid://gitlab/WorkItem/12`. */
export const numberOf = (gid: unknown): string | null => (typeof gid === 'string' && gid.startsWith(GID) ? numberIdOf(gid.slice(gid.lastIndexOf('/') + 1)) : null)
export const workItemId = (number: string): string => `${GID}WorkItem/${number}`
/** A global id as it is kept here, and back: `WorkItems::Statuses::Custom::Status.30`. */
const idHere = (gid: unknown): string | null => {
  const id = typeof gid === 'string' && gid.startsWith(GID) ? gid.slice(GID.length).replace(/\/(?=[^/]*$)/, '.') : null
  return id !== null && /^[\w:.-]{1,100}$/.test(id) ? id : null
}
export const idThere = (id: string): string => `${GID}${id.replace(/\.(?=[^.]*$)/, '/')}`

interface StatusThere {
  id: string
  name: string
  category: TrackerCategory
  /** Closed without being built. */
  dropped: boolean
}
export interface TypeThere {
  id: string
  name: string
  level: TrackerLevel
  /** Empty: it is open or closed. */
  statuses: StatusThere[]
}
interface FieldThere {
  id: string
  name: string
  kind: TrackerFieldKind
  options: Array<{ id: string; name: string }>
}
export interface GitlabShape {
  types: TypeThere[]
  fields: FieldThere[]
  priority: FieldThere | null
}

const OPEN: StatusThere = { id: 'open', name: 'Open', category: 'todo', dropped: false }
const CLOSED: StatusThere = { id: 'closed', name: 'Closed', category: 'done', dropped: false }
const CATEGORIES: Readonly<Record<string, TrackerCategory>> = { triage: 'todo', to_do: 'todo', in_progress: 'doing', done: 'done', canceled: 'done' }

const nodesOf = (value: unknown): Json[] => listOf(isObject(value) ? value.nodes : null)
const widgetsOf = (value: Json, name: 'widgets' | 'widgetDefinitions'): Map<string, Json> => new Map(listOf(value[name]).flatMap((w) => (typeof w.type === 'string' ? [[w.type, w]] : [])))

function statusOf(value: unknown): StatusThere | null {
  if (!isObject(value)) return null
  const [id, name, category] = [idHere(value.id), lineOf(value.name), typeof value.category === 'string' ? value.category.toLowerCase() : '']
  return id && name ? { id, name, category: Object.hasOwn(CATEGORIES, category) ? CATEGORIES[category]! : 'todo', dropped: category === 'canceled' } : null
}

const FIELD_KINDS: Readonly<Record<string, TrackerFieldKind>> = { SINGLE_SELECT: 'choice', MULTI_SELECT: 'choice', NUMBER: 'number', TEXT: 'text', DATE: 'date' }
/** No number of a field of a group looks like it. */
const WEIGHT: FieldThere = { id: 'weight', name: 'Weight', kind: 'number', options: [] }

/** `parts`: the types that can only be below another one; `epics`: those of the group. */
export function shapeOf(of: { types: unknown; parts: unknown; epics: unknown }): GitlabShape {
  const parts = new Set(nodesOf(of.parts).map((t) => t.id))
  const fields = new Map<string, FieldThere>()
  const typesOf = (value: unknown, level: (type: Json) => TrackerLevel) =>
    nodesOf(value).flatMap((t): TypeThere[] => {
      const [id, name, widgets] = [idHere(t.id), lineOf(t.name), widgetsOf(t, 'widgetDefinitions')]
      if (!id || !name) return []
      if (widgets.has('WEIGHT')) fields.set(WEIGHT.id, WEIGHT)
      for (const { customField: f } of listOf(widgets.get('CUSTOM_FIELDS')?.customFieldValues)) {
        const [own, named, kind] = isObject(f) ? [idHere(f.id), lineOf(f.name), typeof f.fieldType === 'string' && Object.hasOwn(FIELD_KINDS, f.fieldType) ? FIELD_KINDS[f.fieldType]! : null] : [null, null, null]
        if (own && named && kind) fields.set(own, { id: own, name: named, kind, options: isObject(f) && f.fieldType === 'SINGLE_SELECT' ? listOf(f.selectOptions).flatMap((o) => (idHere(o.id) && lineOf(o.value) ? [{ id: idHere(o.id)!, name: lineOf(o.value)! }] : [])) : [] })
      }
      return [{ id, name, level: level(t), statuses: listOf(widgets.get('STATUS')?.allowedStatuses).flatMap((s) => statusOf(s) ?? []) }]
    })
  const types = [...typesOf(of.epics, () => 'epic'), ...typesOf(of.types, (t) => (parts.has(t.id) ? 'part' : 'item'))].slice(0, 100)
  const all = [...fields.values()].slice(0, 200)
  return { types, fields: all, priority: all.find((f) => f.options.length > 0 && /^priority$/i.test(f.name)) ?? null }
}

export const statusesOf = (type: TypeThere | undefined): StatusThere[] => (type && type.statuses.length > 0 ? type.statuses : [OPEN, CLOSED])

const allStatusesOf = (shape: GitlabShape): StatusThere[] => [...new Map((shape.types.length > 0 ? shape.types : [undefined]).flatMap(statusesOf).map((s) => [s.id, s])).values()]
export const trackerShapeOf = (shape: GitlabShape): TrackerShape => ({
  types: shape.types.map(({ id, name, level }) => ({ id, name, level })),
  statuses: allStatusesOf(shape).map(({ id, name, category }) => ({ id, name, category })),
  dropped: allStatusesOf(shape).flatMap((s) => (s.dropped ? [s.id] : [])),
  // the one that is read as the priority is no field to pick
  fields: shape.fields.filter((f) => f !== shape.priority).map(({ id, name, kind }) => ({ id, name, kind })),
  linkTypes: [
    { name: 'Blocks', outward: 'blocks', inward: 'is blocked by' },
    { name: 'Relates', outward: 'relates to', inward: 'relates to' },
  ],
  epicField: null,
  sprintField: null,
})

/** `contoso/shop#12`, or `contoso&5` for one that belongs to a group. */
export function keyOf(item: unknown): string | null {
  if (!isObject(item)) return null
  const number = numberIdOf(item.iid)
  const [project, group] = [isObject(item.project) ? lineOf(item.project.fullPath, 1_000) : null, isObject(item.namespace) ? lineOf(item.namespace.fullPath, 1_000) : null]
  return number === null ? null : project ? `${project}#${number}` : group ? `${group}&${number}` : null
}
/** The number of the one above an item, when that one belongs to a group. */
export function groupParentOf(item: Json): string | null {
  const parent = widgetsOf(item, 'widgets').get('HIERARCHY')?.parent
  return isObject(parent) && !isObject(parent.project) ? numberOf(parent.id) : null
}

const nameOf = (value: unknown): string | null => (isObject(value) ? (lineOf(value.name) ?? lineOf(value.username)) : null)
const LINKS: Readonly<Record<string, { type: string; words: string }>> = { blocks: { type: 'Blocks', words: 'blocks' }, is_blocked_by: { type: 'Blocks', words: 'is blocked by' }, relates_to: { type: 'Relates', words: 'relates to' } }

function valueOf(value: Json): string | number | null {
  if (typeof value.number === 'number') return Number.isFinite(value.number) ? value.number : null
  if (typeof value.text === 'string') return textHere(value.text, TRACKER_LIMITS.fieldChars) || null
  return lineOf(value.date) ?? (cut(listOf(value.selectedOptions).flatMap((o) => lineOf(o.value) ?? []).join(', '), TRACKER_LIMITS.fieldChars) || null)
}

export interface CommentsThere {
  total: number
  nodes: Json[]
}
/** Oldest first, numbered from the first of all. */
export function commentsOf({ total, nodes }: CommentsThere): ReadTicket['comments'] {
  const kept = nodes.slice(-TRACKER_LIMITS.comments)
  const all = Math.max(total, kept.length)
  return {
    total: all,
    read: kept.flatMap((n, i): ReadComment[] => {
      const [externalId, createdAt] = [numberOf(n.id), momentOf(n.createdAt)]
      if (!externalId || !createdAt) return []
      return [{ externalId, number: all - kept.length + i + 1, author: nameOf(n.author), app: isObject(n.author) && n.author.bot === true, limited: n.internal === true, body: textHere(n.body, TRACKER_LIMITS.commentChars), files: [], createdAt, changedAt: momentOf(n.updatedAt) ?? createdAt }]
    }),
  }
}

/** A ticket of an answer; null when it is none. `comments`: null when they were not asked for. */
export function ticketOf(shape: GitlabShape, item: Json, picked: readonly string[], comments: CommentsThere | null): ReadTicket | null {
  const [externalId, key] = [numberOf(item.id), keyOf(item)]
  if (!externalId || !key) return null
  const widgets = widgetsOf(item, 'widgets')
  const of = (widget: string): Json => widgets.get(widget) ?? {}
  const type = isObject(item.workItemType) ? item.workItemType : {}
  const status = statusOf(of('STATUS').status) ?? (item.state === 'CLOSED' ? CLOSED : OPEN)
  const changedAt = momentOf(item.updatedAt) ?? momentOf(item.createdAt) ?? new Date(0)
  const values = new Map(listOf(of('CUSTOM_FIELDS').customFieldValues).flatMap((v) => {
    const [id, value] = [isObject(v.customField) ? idHere(v.customField.id) : null, valueOf(v)]
    return id && value !== null ? [[id, value] as const] : []
  }))
  const { weight } = of('WEIGHT')
  if (typeof weight === 'number') values.set(WEIGHT.id, weight)
  const priority = shape.priority && values.get(shape.priority.id)
  const [assignee] = nodesOf(of('ASSIGNEES').assignees)
  const titleOf = (value: unknown) => (isObject(value) ? lineOf(value.title) : null)
  const { dueDate } = of('START_AND_DUE_DATE')
  return {
    externalId,
    key,
    title: lineOf(item.title, 500) ?? key,
    typeId: idHere(type.id) ?? '',
    type: lineOf(type.name) ?? '',
    statusId: status.id,
    status: status.name,
    category: status.category,
    resolution: null,
    priority: typeof priority === 'string' ? priority : null,
    body: textHere(of('DESCRIPTION').description, TRACKER_LIMITS.bodyChars),
    parentKey: keyOf(of('HIERARCHY').parent),
    links: nodesOf(of('LINKED_ITEMS').linkedItems).flatMap((l) => {
      const [link, other] = [typeof l.linkType === 'string' && Object.hasOwn(LINKS, l.linkType) ? LINKS[l.linkType]! : null, keyOf(l.workItem)]
      return link && other ? [{ ...link, key: other }] : []
    }).slice(0, 200),
    labels: [...new Set(nodesOf(of('LABELS').labels).flatMap((l) => titleOf(l) ?? []))],
    components: [],
    fixVersions: [],
    affectsVersions: [],
    reporter: nameOf(item.author),
    assignee: nameOf(assignee),
    assigneeId: nameOf(assignee) ? numberOf(assignee!.id) : null,
    // an iteration of a cadence has no name of its own: the milestone says more then
    sprint: titleOf(of('ITERATION').iteration) ?? titleOf(of('MILESTONE').milestone),
    dueOn: typeof dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dueDate) && momentOf(`${dueDate}T00:00:00Z`) ? dueDate : null,
    createdAt: momentOf(item.createdAt) ?? changedAt,
    changedAt,
    resolvedAt: momentOf(item.closedAt),
    fields: Object.fromEntries(picked.flatMap((id) => (values.has(id) ? [[id, values.get(id)!]] : []))),
    // GitLab writes what happened into the talk of an issue, in the reader's language
    history: [],
    comments: comments && commentsOf(comments),
    files: comments && [],
  }
}

// ── texts ────────────────────────────────────────────────────────────────────

/** A line that GitLab takes for an order, and one that ours made text of. */
const ORDER = /^([ \t]*)\/(?=[a-z_])/gim
const MARKED = /^([ \t]*)\\\/(?=[a-z_])/gim
export const textThere = (markdown: string): string => outsideCode(issueTextThere(markdown), (words) => words.replace(ORDER, '$1\\/'))
const textHere = (value: unknown, max: number): string => outsideCode(issueTextHere(value, max), (words) => words.replace(MARKED, '$1/'))
/** What a text of ours reads like after it was there. */
export const thereAndBack = (markdown: string): string => textHere(textThere(markdown), TRACKER_LIMITS.bodyChars)
