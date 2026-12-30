/**
 * JSY-1.1 (#1087): what Jira answers, read into our own shape. Cloud and Data Center name the same things alike; where they
 * differ (the text's format, the level of a type, how a story names its epic) the caller says which one it is.
 *
 * Nothing here trusts an answer: a value of another kind than expected is as if it were not there, names are one line and
 * cut, and people are their names only: no address. Of the assignee the account's id is kept too, by which a person says
 * once who that is here (JSY-2.1): a name says it for nobody.
 */
import { wholeText } from '@nexgile/db'
import { TRACKER_LIMITS, type TrackerCategory, type TrackerChange, type TrackerFieldKind, type TrackerLevel, type TrackerLink } from '@nexgile/platform-client'
import type { ReadComment, ReadFile, ReadTicket, TrackerShape } from '../client.ts'
import { adfToMarkdown, renderedToMarkdown } from './adf.ts'

export type Json = Record<string, unknown>
export type Product = 'cloud' | 'datacenter'

const NAME_CHARS = 255
export const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
export const listOf = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isObject) : [])

/** Cut to `max` characters, never in the middle of one. */
export function cut(text: string, max: number): string {
  if (text.length <= max) return text
  const end = text.charCodeAt(max - 1)
  return text.slice(0, end >= 0xd800 && end <= 0xdbff ? max - 1 : max)
}
/** One line without control characters and lone surrogates; null when nothing is left. */
export function lineOf(value: unknown, max = NAME_CHARS): string | null {
  if (typeof value !== 'string') return null
  const line = cut(wholeText(value.slice(0, max * 4)).replace(/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]+/gu, ' ').replace(/\s+/g, ' ').trim(), max)
  return line || null
}
/** An id as Jira gives it, a number or a text with one. */
export const idOf = (value: unknown): string | null => {
  const id = typeof value === 'number' ? String(value) : value
  return typeof id === 'string' && /^[\w.:-]{1,100}$/.test(id) ? id : null
}
/** A ticket's or a project's own id: a whole number, so that lists are in its order. */
export const numberIdOf = (value: unknown): string | null => {
  const id = idOf(value)
  return id !== null && /^\d{1,18}$/.test(id) ? id : null
}
/** A person of Data Center has a `name` too, which is the sign-in name. */
const nameOf = (value: unknown): string | null => (isObject(value) ? (lineOf(value.displayName) ?? lineOf(value.name) ?? lineOf(value.value)) : null)
const namesOf = (value: unknown): string[] => (Array.isArray(value) ? [...new Set(value.flatMap((v) => (typeof v === 'string' ? lineOf(v) : nameOf(v)) ?? []))].slice(0, 100) : [])

/** `2026-01-09T02:02:12.000+0000`. */
export function momentOf(value: unknown): Date | null {
  if (typeof value !== 'string') return null
  const at = new Date(value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'))
  return Number.isNaN(at.getTime()) || at.getUTCFullYear() < 1 || at.getUTCFullYear() > 9999 ? null : at
}
/** Cloud's `accountId`, and the `key` of Data Center, which stays when the sign-in name changes. */
const accountOf = (value: unknown): string | null => (isObject(value) ? (lineOf(value.accountId) ?? lineOf(value.key)) : null)

/** Cloud gives a sprint as an object, Data Center as `…Sprint@1f[id=7,state=ACTIVE,name=Sprint 7,startDate=…]`. */
function sprintOf(value: unknown): string | null {
  const sprints = (Array.isArray(value) ? value : []).slice(0, 200).flatMap((s: unknown) => {
    const inText = (name: string) => (typeof s === 'string' ? new RegExp(`[[,]${name}=(.*?)(?=,[A-Za-z]+=|\\]$)`, 's').exec(s.slice(0, 5_000))?.[1] : isObject(s) ? s[name] : null)
    const [name, state] = [lineOf(inText('name')), lineOf(inText('state'))]
    return name ? [{ name, state: state?.toLowerCase() }] : []
  })
  return (sprints.find((s) => s.state === 'active') ?? sprints.find((s) => s.state === 'future') ?? sprints.at(-1))?.name ?? null
}
const dayOf = (value: unknown): string | null => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && momentOf(`${value}T00:00:00Z`) ? value : null)

/** Jira's four categories; `undefined` is one of them, for a status nobody sorted. */
const CATEGORIES: Readonly<Record<string, TrackerCategory>> = { new: 'todo', indeterminate: 'doing', done: 'done' }
const categoryOf = (status: unknown): TrackerCategory | null => {
  const key = isObject(status) && isObject(status.statusCategory) ? status.statusCategory.key : null
  return typeof key === 'string' && Object.hasOwn(CATEGORIES, key) ? CATEGORIES[key]! : null
}

/** Cloud says the level; Data Center only whether it is a sub-task, and its epics are the type Jira Software calls so. */
function levelOf(type: Json): TrackerLevel {
  if (typeof type.hierarchyLevel === 'number') return type.hierarchyLevel < 0 ? 'part' : type.hierarchyLevel > 0 ? 'epic' : 'item'
  return type.subtask === true ? 'part' : /^epic$/i.test(lineOf(type.name) ?? '') ? 'epic' : 'item'
}

const FIELD_KINDS: Readonly<Record<string, TrackerFieldKind>> = { string: 'text', number: 'number', option: 'choice', 'option-with-child': 'choice', user: 'person', date: 'date', datetime: 'date', version: 'choice', project: 'choice', group: 'choice' }
/** Fields of Jira's own apps that hold no words of a person. */
const NO_WORDS = /:(?:gh-lexo-rank|gh-global-rank|gh-epic-(?:link|color|status)|gh-sprint|jpo-custom-field-parent|devsummarycf|viewerscustomfield)$/
const EPIC_LINK = 'com.pyxis.greenhopper.jira:gh-epic-link'
const SPRINT = 'com.pyxis.greenhopper.jira:gh-sprint'

export function shapeOf(answers: { types: unknown; statuses: unknown; perType: unknown; fields: unknown; linkTypes: unknown }): TrackerShape {
  const inProject = new Set(listOf(answers.perType).flatMap((t) => listOf(t.statuses).flatMap((s) => idOf(s.id) ?? [])))
  const schemaOf = (f: Json) => (isObject(f.schema) ? f.schema : {})
  const customOf = (f: Json) => (typeof schemaOf(f).custom === 'string' ? (schemaOf(f).custom as string) : '')
  const own = listOf(answers.fields).filter((f) => f.custom === true && idOf(f.id) && lineOf(f.name))
  return {
    types: listOf(answers.types).flatMap((t) => (idOf(t.id) && lineOf(t.name) ? [{ id: idOf(t.id)!, name: lineOf(t.name)!, level: levelOf(t) }] : [])).slice(0, 500),
    statuses: listOf(answers.statuses).flatMap((s) => (idOf(s.id) && inProject.has(idOf(s.id)!) && lineOf(s.name) ? [{ id: idOf(s.id)!, name: lineOf(s.name)!, category: categoryOf(s) }] : [])).slice(0, 1000),
    fields: own
      .filter((f) => !NO_WORDS.test(customOf(f)))
      .map((f) => {
        const { type, items } = schemaOf(f)
        return { id: idOf(f.id)!, name: lineOf(f.name)!, kind: FIELD_KINDS[String(type === 'array' ? items : type)] ?? 'other' }
      })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .slice(0, 2000),
    linkTypes: listOf(isObject(answers.linkTypes) ? answers.linkTypes.issueLinkTypes : null).flatMap((l) => (lineOf(l.name) ? [{ name: lineOf(l.name)!, outward: lineOf(l.outward) ?? '', inward: lineOf(l.inward) ?? '' }] : [])).slice(0, 200),
    epicField: idOf(own.find((f) => customOf(f) === EPIC_LINK)?.id),
    sprintField: idOf(own.find((f) => customOf(f) === SPRINT)?.id),
  }
}

/** The fields every ticket is asked for; the picked own ones come besides. */
export const TICKET_FIELDS = ['summary', 'description', 'issuetype', 'status', 'resolution', 'priority', 'parent', 'issuelinks', 'labels', 'components', 'versions', 'fixVersions', 'reporter', 'assignee', 'created', 'updated', 'resolutiondate', 'duedate'] as const

/** JSY-3: the comments, of which a search of Cloud gives some, and the attached files. */
export const COMMENT_FIELDS = ['comment', 'attachment'] as const

const markdownOf = (product: Product, raw: unknown, rendered: unknown): string => (product === 'cloud' || typeof rendered !== 'string' ? adfToMarkdown(raw) : renderedToMarkdown(rendered))

/** An own field's value as words or a number; null when it is empty or holds nothing a person reads. */
export function fieldValue(product: Product, raw: unknown, rendered: unknown): string | number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
  if (typeof raw === 'string' || (isObject(raw) && raw.type === 'doc')) {
    const text = typeof raw === 'string' && typeof rendered !== 'string' ? raw.toWellFormed().replaceAll('\0', '').trim() : markdownOf(product, raw, rendered)
    return cut(text, TRACKER_LIMITS.fieldChars) || null
  }
  if (Array.isArray(raw)) return cut(namesOf(raw).join(', '), TRACKER_LIMITS.fieldChars) || null
  // a choice with a second one below it
  if (isObject(raw)) return isObject(raw.child) && nameOf(raw) ? [nameOf(raw), nameOf(raw.child)].filter(Boolean).join(' / ') : nameOf(raw)
  return null
}

function linksOf(value: unknown): TrackerLink[] {
  return listOf(value).flatMap((link): TrackerLink[] => {
    const other = isObject(link.outwardIssue) ? link.outwardIssue : isObject(link.inwardIssue) ? link.inwardIssue : null
    const type = isObject(link.type) ? link.type : {}
    const [key, name] = [lineOf(other?.key), lineOf(type.name)]
    return key && name ? [{ type: name, words: lineOf(other === link.outwardIssue ? type.outward : type.inward) ?? name, key }] : []
  }).slice(0, 200)
}

const KEPT_CHANGES: Readonly<Record<string, TrackerChange['what']>> = { status: 'status', resolution: 'resolution', issuetype: 'type', Key: 'key' }

/** Cloud gives the changes newest first, Data Center oldest first. */
function historyOf(changelog: unknown): TrackerChange[] {
  const changes = listOf(isObject(changelog) ? changelog.histories : null).flatMap((h) => {
    const at = momentOf(h.created)
    return at ? listOf(h.items).flatMap((i): TrackerChange[] => (typeof i.field === 'string' && Object.hasOwn(KEPT_CHANGES, i.field) ? [{ at: at.toISOString(), what: KEPT_CHANGES[i.field]!, from: lineOf(i.fromString), to: lineOf(i.toString) }] : [])) : []
  })
  return changes.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, TRACKER_LIMITS.history)
}

/** The names of the ticket's files in a text: pictures and files have theirs as `alt` in Cloud, and stand as `!name!` and `[^name]` in Data Center. */
function filesNamedIn(body: unknown): string[] {
  const names = new Set<string>()
  const add = (name: unknown) => {
    const line = lineOf(name)
    if (line && names.size < 100) names.add(line)
  }
  if (typeof body === 'string') for (const m of body.matchAll(/!([^!|\n]{1,255})(?:\|[^!\n]{0,255})?!|\[(?:[^\]|\n]{1,255}\|)?\^([^\]|\n]{1,255})[^\]\n]{0,255}\]/g)) add(m[1] ?? m[2])
  const walk = (node: unknown, depth: number): void => {
    if (!isObject(node) || depth > 60) return
    if ((node.type === 'media' || node.type === 'mediaInline') && isObject(node.attrs)) add(node.attrs.alt)
    for (const child of Array.isArray(node.content) ? node.content : []) walk(child, depth + 1)
  }
  walk(body, 0)
  return [...names]
}

/** A note for the team of a service desk, which its customers do not see: Cloud says so of the comment, Data Center in its properties. */
const isNote = (raw: Json): boolean =>
  raw.jsdPublic === false ||
  listOf(raw.properties).some(({ key, value }) => isObject(value) && (((key === 'sd.public.comment' || key === 'sd.comment.property') && String(value.internal) === 'true') || (key === 'sd.allow.public.comment' && (String(value.allow) === 'false' || String(value.internal) === 'true'))))

/** `shown`: Data Center's own HTML of it. A comment without an id or a day is none. */
function commentOf(product: Product, raw: Json, shown: unknown): Omit<ReadComment, 'number'> | null {
  const [externalId, createdAt] = [numberIdOf(raw.id), momentOf(raw.created)]
  if (!externalId || !createdAt) return null
  return {
    externalId,
    author: nameOf(raw.author),
    app: isObject(raw.author) && raw.author.accountType === 'app',
    limited: (raw.visibility !== undefined && raw.visibility !== null) || isNote(raw),
    body: cut(markdownOf(product, raw.body, shown), TRACKER_LIMITS.commentChars),
    files: filesNamedIn(raw.body),
    createdAt,
    changedAt: momentOf(raw.updated) ?? createdAt,
  }
}

/** The comments of a list in Jira's answer, the newest that are kept, numbered from the first of `total`. */
export function commentsOf(product: Product, list: unknown, rendered: unknown, total: unknown): NonNullable<ReadTicket['comments']> {
  const shown = new Map(listOf(isObject(rendered) ? rendered.comments : null).map((c) => [String(c.id), c.body]))
  const byId = new Map(listOf(list).flatMap((c) => {
    const read = commentOf(product, c, c.renderedBody ?? shown.get(String(c.id)))
    return read ? [[read.externalId, read]] : []
  }))
  const all = [...byId.values()].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (BigInt(a.externalId) < BigInt(b.externalId) ? -1 : 1))
  const read = all.slice(-TRACKER_LIMITS.comments)
  const count = Math.max(all.length, typeof total === 'number' && Number.isInteger(total) ? Math.min(total, 1_000_000) : 0)
  return { total: count, read: read.map((c, i) => ({ ...c, number: count - read.length + i + 1 })) }
}

function filesOf(value: unknown): ReadFile[] {
  return listOf(value)
    .flatMap((f): ReadFile[] => {
      const [externalId, name, createdAt] = [numberIdOf(f.id), lineOf(f.filename), momentOf(f.created)]
      return externalId && name && createdAt ? [{ externalId, name, type: lineOf(f.mimeType) ?? 'application/octet-stream', size: typeof f.size === 'number' && Number.isSafeInteger(f.size) && f.size >= 0 ? f.size : 0, by: nameOf(f.author), createdAt }] : []
    })
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (BigInt(a.externalId) < BigInt(b.externalId) ? 1 : -1))
    .slice(0, TRACKER_LIMITS.files)
}

/** A ticket of a search; null when it is none (no id, no key). `picked`: the own fields that are copied; `comments`: they were asked for. */
export function ticketOf(product: Product, issue: Json, picked: readonly string[], { epicField, sprintField, comments }: Pick<TrackerShape, 'epicField' | 'sprintField'> & { comments: boolean }): ReadTicket | null {
  const externalId = numberIdOf(issue.id)
  const key = lineOf(issue.key)
  if (!externalId || !key) return null
  const f = isObject(issue.fields) ? issue.fields : {}
  const rendered = isObject(issue.renderedFields) ? issue.renderedFields : {}
  const [type, status] = [isObject(f.issuetype) ? f.issuetype : {}, isObject(f.status) ? f.status : {}]
  const changedAt = momentOf(f.updated) ?? momentOf(f.created) ?? new Date(0)
  return {
    externalId,
    key,
    title: lineOf(f.summary, 500) ?? key,
    typeId: idOf(type.id) ?? '',
    type: lineOf(type.name) ?? '',
    statusId: idOf(status.id) ?? '',
    status: lineOf(status.name) ?? '',
    category: categoryOf(status),
    resolution: nameOf(f.resolution),
    priority: nameOf(f.priority),
    body: cut(markdownOf(product, f.description, rendered.description), TRACKER_LIMITS.bodyChars),
    parentKey: (isObject(f.parent) ? lineOf(f.parent.key) : null) ?? (epicField ? lineOf(f[epicField]) : null),
    links: linksOf(f.issuelinks),
    labels: namesOf(f.labels),
    components: namesOf(f.components),
    fixVersions: namesOf(f.fixVersions),
    affectsVersions: namesOf(f.versions),
    reporter: nameOf(f.reporter),
    assignee: nameOf(f.assignee),
    assigneeId: nameOf(f.assignee) ? accountOf(f.assignee) : null,
    sprint: sprintField ? sprintOf(f[sprintField]) : null,
    dueOn: dayOf(f.duedate),
    createdAt: momentOf(f.created) ?? changedAt,
    changedAt,
    resolvedAt: momentOf(f.resolutiondate),
    fields: Object.fromEntries(picked.flatMap((id) => {
      const value = fieldValue(product, f[id], rendered[id])
      return value === null ? [] : [[id, value]]
    })),
    history: historyOf(issue.changelog),
    comments: comments ? commentsOf(product, isObject(f.comment) ? f.comment.comments : null, rendered.comment, isObject(f.comment) ? f.comment.total : null) : null,
    files: comments ? filesOf(f.attachment) : null,
  }
}
