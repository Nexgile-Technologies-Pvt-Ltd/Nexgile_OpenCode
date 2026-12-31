/**
 * What Linear answers about issues, read into our own shape. A project is a team, a ticket an issue of it. An issue is known by
 * its number in the team; its key is `ENG-12`. One that goes to another team gets a new number and a new key there, so it is
 * another ticket of another project here, which knows its former keys.
 *
 * - **Types**: Linear has none. An issue with sub-issues that is no sub-issue itself is what an epic is elsewhere, and one with the
 *   label Bug, which every new workspace has, is a bug.
 * - **Statuses** are the team's own, each of one of seven kinds; the kind says what it means.
 * - **Priorities** are the same four for everybody, **a cycle** is a sprint, **a project** of Linear a component, and its
 *   milestone a version.
 * - **A comment** has a UUID there and a whole number here: 56 of its random bits, of which the first 32 are in its address.
 *
 * Nothing here trusts an answer (jira/fields.ts).
 */
import { TRACKER_LIMITS, type TrackerCategory, type TrackerChange, type TrackerFieldRef, type TrackerLevel, type WorkItemPriority } from '@nexgile/platform-client'
import type { ReadComment, ReadTicket, TrackerShape } from '../client.ts'
import { issueTextHere } from '../issue-texts.ts'
import { idOf, isObject, lineOf, listOf, momentOf, numberIdOf, type Json } from '../jira/fields.ts'

interface NamedType {
  id: string
  name: string
  level: TrackerLevel
}
export interface LinearStatus {
  id: string
  name: string
  category: TrackerCategory
  dropped: boolean
  /**
   * An issue does not get it from here: it becomes a duplicate only together with the one that it repeats, and what waits for a
   * first look (triage) was never taken by the team.
   */
  closed: boolean
}
export interface LinearLabel {
  id: string
  name: string
  /** The group it is in, of which an issue has only one label. */
  group: string | null
  /** Null: of the whole workspace. */
  team: string | null
}
export interface LinearShape {
  statuses: LinearStatus[]
  /** Those that an issue of the team can have, by their ids; and the names of all, as an issue moved in may have another. */
  labels: ReadonlyMap<string, LinearLabel>
  /** False: the team gives no estimates. */
  estimates: boolean
}

export const PLAIN: NamedType = { id: 'issue', name: 'Issue', level: 'item' }
/** An issue that holds others. */
export const HOLDS: NamedType = { id: 'parent', name: 'Issue with sub-issues', level: 'epic' }
export const BUG: NamedType = { id: 'bug', name: 'Bug', level: 'item' }
const isBug = (name: string): boolean => /^bugs?$/i.test(name)
const ESTIMATE: TrackerFieldRef = { id: 'estimate', name: 'Estimate', kind: 'number' }

/** The seven kinds of status (https://linear.app/developers/graphql, `WorkflowState.type`), in the order of a board. */
const KINDS: Readonly<Record<string, { place: number; category: TrackerCategory; dropped?: true; closed?: true }>> = {
  triage: { place: 0, category: 'todo', closed: true },
  backlog: { place: 1, category: 'todo' },
  unstarted: { place: 2, category: 'todo' },
  started: { place: 3, category: 'doing' },
  completed: { place: 4, category: 'done' },
  canceled: { place: 5, category: 'done', dropped: true },
  duplicate: { place: 6, category: 'done', dropped: true, closed: true },
}
const kindOf = (state: Json) => (typeof state.type === 'string' && Object.hasOwn(KINDS, state.type) ? KINDS[state.type]! : null)

/** By their numbers, 0 is none. */
export const PRIORITIES = ['No priority', 'Urgent', 'High', 'Medium', 'Low'] as const
const MEANS = { 'No priority': 'none', Urgent: 'urgent', High: 'high', Medium: 'medium', Low: 'low' } as const satisfies Record<(typeof PRIORITIES)[number], WorkItemPriority>

export const nodesOf = (value: unknown): Json[] => listOf(isObject(value) ? value.nodes : null)
export const hasMore = (value: unknown): boolean => isObject(value) && isObject(value.pageInfo) && value.pageInfo.hasNextPage === true

function statusOf(state: unknown): LinearStatus | null {
  if (!isObject(state)) return null
  const [id, name, kind] = [idOf(state.id), lineOf(state.name), kindOf(state)]
  // a kind that came after this was written is one that has not begun
  return id && name ? { id, name, category: kind?.category ?? 'todo', dropped: kind?.dropped ?? false, closed: kind?.closed ?? false } : null
}

export const labelOf = (label: Json): LinearLabel | null => {
  const [id, name] = [idOf(label.id), lineOf(label.name)]
  return id && name && label.isGroup !== true ? { id, name, group: isObject(label.parent) ? idOf(label.parent.id) : null, team: isObject(label.team) ? idOf(label.team.id) : null } : null
}

export function shapeOf(team: Json, labels: readonly Json[]): LinearShape {
  const states = nodesOf(team.states).map((state) => ({ status: statusOf(state), at: [kindOf(state)?.place ?? 0, typeof state.position === 'number' ? state.position : 0] as const }))
  return {
    statuses: states.sort((a, b) => a.at[0] - b.at[0] || a.at[1] - b.at[1]).flatMap((s) => s.status ?? []),
    labels: new Map(labels.flatMap((l) => labelOf(l) ?? []).map((l) => [l.id, l])),
    estimates: typeof team.issueEstimationType === 'string' && team.issueEstimationType !== 'notUsed',
  }
}

/** The labels that an issue of the team can get. */
export const labelsOfTeam = (shape: LinearShape, team: string): LinearLabel[] => [...shape.labels.values()].filter((l) => l.team === null || l.team === team)
export const typesOf = (labels: Iterable<LinearLabel>): NamedType[] => [HOLDS, PLAIN, ...([...labels].some((l) => isBug(l.name)) ? [BUG] : [])]
export const bugLabelOf = (labels: readonly LinearLabel[]): LinearLabel | null => labels.find((l) => isBug(l.name)) ?? null

export const trackerShapeOf = (shape: LinearShape): TrackerShape => ({
  types: typesOf(shape.labels.values()),
  statuses: shape.statuses.map(({ id, name, category }) => ({ id, name, category })),
  dropped: shape.statuses.flatMap((s) => (s.dropped ? [s.id] : [])),
  notFromHere: shape.statuses.flatMap((s) => (s.closed ? [s.id] : [])),
  // the one value of its own that an issue has is copied without being picked
  fields: [],
  linkTypes: Object.values(RELATIONS).map(({ name, outward, inward }) => ({ name, outward, inward })),
  epicField: null,
  sprintField: null,
  noPriority: true,
  ready: { name: 'Linear', version: 1, types: { [BUG.id]: 'bug' }, statuses: {}, priorities: MEANS, dropped: [], fields: { acceptance: null, estimate: shape.estimates ? ESTIMATE : null } },
})

/** Linear's words for a relation. One that it only guessed (`similar`) is none. */
const RELATIONS: Readonly<Record<string, { name: string; outward: string; inward: string }>> = {
  blocks: { name: 'Blocks', outward: 'blocks', inward: 'is blocked by' },
  duplicate: { name: 'Duplicate', outward: 'duplicates', inward: 'is duplicated by' },
  related: { name: 'Related', outward: 'relates to', inward: 'relates to' },
}

const KEY = /^[\p{L}\p{N}]{1,40}-\d{1,9}$/u
export const keyOf = (issue: unknown): string | null => {
  const key = isObject(issue) ? lineOf(issue.identifier) : null
  return key && KEY.test(key) ? key : null
}

const nameOf = (person: unknown): string | null => (isObject(person) ? (lineOf(person.name) ?? lineOf(person.displayName)) : null)

/** The number by which a comment is known here; null for what is no UUID. */
export function commentNumberOf(id: unknown): string | null {
  const hex = typeof id === 'string' ? id.toLowerCase().replaceAll('-', '') : ''
  // the thirteenth digit says the version of the UUID, and is the same for all
  return /^[0-9a-f]{32}$/.test(hex) ? BigInt(`0x${hex.slice(0, 12)}${hex.slice(13, 15)}`).toString() : null
}
/** The end of a comment's address: the first eight digits of its UUID. */
export const commentAnchorOf = (number: string): string => `comment-${(BigInt(number) >> 24n).toString(16).padStart(8, '0')}`

/** Who is mentioned stands in a text as the address of their page (https://linear.app/developers/graphql#creating-and-editing-issues). */
const PROFILE = /(?<!\]\()https:\/\/linear\.app\/[\w-]{1,100}\/profiles\/([\p{L}\p{N}._-]{1,100})/gu
export const withNames = (text: string): string => text.replace(PROFILE, '@$1')
/** Whom a text names: by the end of the address of their page. */
export function namedIn(text: string): string[] {
  const found = new Set<string>()
  for (const [, name] of withNames(text).matchAll(/(?<![\p{L}\p{N}_./])@([\p{L}\p{N}._-]{1,100})/gu)) found.add(name!.replace(/[.-]+$/, ''))
  return [...found].filter(Boolean).slice(0, 100)
}

/** The comments that were read, numbered from the first of all; `nodes` in any order. */
export function commentsOf(nodes: readonly Json[]): NonNullable<ReadTicket['comments']> {
  const all = nodes.flatMap((c) => {
    const [externalId, createdAt] = [commentNumberOf(c.id), momentOf(c.createdAt)]
    return externalId && createdAt ? [{ externalId, createdAt, c }] : []
  })
  all.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (BigInt(a.externalId) < BigInt(b.externalId) ? -1 : 1))
  const first = Math.max(0, all.length - TRACKER_LIMITS.comments)
  return {
    total: all.length,
    read: all.slice(first).map(({ externalId, createdAt, c }, i): ReadComment => ({
      externalId,
      number: first + i + 1,
      author: nameOf(c.user) ?? nameOf(c.externalUser) ?? nameOf(c.botActor),
      app: isObject(c.user) ? c.user.app === true : isObject(c.botActor),
      limited: false,
      body: withNames(issueTextHere(c.body, TRACKER_LIMITS.commentChars)),
      files: [],
      createdAt,
      changedAt: momentOf(c.updatedAt) ?? createdAt,
    })),
  }
}

/** The keys that the issue had in other teams, each with the next. When it left which one is not told but for the last. */
function formerKeys(issue: Json, key: string): TrackerChange[] {
  const at = momentOf(issue.addedToTeamAt)?.toISOString()
  const former = Array.isArray(issue.previousIdentifiers) ? issue.previousIdentifiers.flatMap((id: unknown) => keyOf({ identifier: id }) ?? []) : []
  return at ? former.map((from, i): TrackerChange => ({ at, what: 'key', from, to: former[i + 1] ?? key })).reverse() : []
}
function changesOf(issue: Json): TrackerChange[] {
  return nodesOf(issue.history).flatMap((change): TrackerChange[] => {
    const at = momentOf(change.createdAt)?.toISOString()
    const [from, to] = [nameOf(change.fromState), nameOf(change.toState)]
    return at && (from || to) ? [{ at, what: 'status', from, to }] : []
  })
}

export interface IssueThere {
  issue: Json
  /** Its UUID. */
  id: string
  number: string
  key: string
  /** It is in the trash: gone, until somebody takes it out again. */
  trashed: boolean
}
/** An issue of an answer; null when it is none. */
export function issueOf(value: unknown): IssueThere | null {
  if (!isObject(value)) return null
  const [id, number, key] = [idOf(value.id), numberIdOf(value.number), keyOf(value)]
  return id && number && key ? { issue: value, id, number, key, trashed: value.trashed === true } : null
}

export function ticketOf(there: IssueThere, of: { shape: LinearShape; picked: readonly string[]; comments: readonly Json[] | null }): ReadTicket {
  const { issue, number, key } = there
  const labels = (Array.isArray(issue.labelIds) ? issue.labelIds : []).flatMap((id: unknown) => (typeof id === 'string' ? (of.shape.labels.get(id) ?? []) : []))
  const parentKey = keyOf(issue.parent)
  const type = parentKey === null && nodesOf(issue.children).length > 0 ? HOLDS : labels.some((l) => isBug(l.name)) ? BUG : PLAIN
  const status = statusOf(issue.state)
  const changedAt = momentOf(issue.updatedAt) ?? momentOf(issue.createdAt) ?? new Date(0)
  const priority = typeof issue.priority === 'number' ? PRIORITIES[issue.priority] : undefined
  const { cycle } = issue
  const cycleNumber = isObject(cycle) ? numberIdOf(cycle.number) : null
  const linked = (value: unknown, side: 'outward' | 'inward', other: 'issue' | 'relatedIssue') => nodesOf(value).flatMap((relation) => {
    const kind = typeof relation.type === 'string' && Object.hasOwn(RELATIONS, relation.type) ? RELATIONS[relation.type]! : null
    const at = keyOf(relation[other])
    return kind && at ? [{ type: kind.name, words: kind[side], key: at }] : []
  })
  const assignee = isObject(issue.assignee) ? issue.assignee : null
  return {
    externalId: number,
    key,
    title: lineOf(issue.title, 500) ?? key,
    typeId: type.id,
    type: type.name,
    statusId: status?.id ?? 'unknown',
    status: status?.name ?? 'Unknown',
    category: status?.category ?? null,
    // why it was closed is a status of its own
    resolution: null,
    priority: priority === undefined || priority === PRIORITIES[0] ? null : priority,
    body: issueTextHere(issue.description),
    parentKey,
    links: [...linked(issue.relations, 'outward', 'relatedIssue'), ...linked(issue.inverseRelations, 'inward', 'issue')].slice(0, 200),
    labels: [...new Set(labels.map((l) => l.name))],
    components: [nameOf(issue.project)].filter((name) => name !== null),
    fixVersions: [nameOf(issue.projectMilestone)].filter((name) => name !== null),
    affectsVersions: [],
    reporter: nameOf(issue.creator),
    assignee: nameOf(assignee),
    assigneeId: assignee && idOf(assignee.id),
    agentId: isObject(issue.delegate) ? idOf(issue.delegate.id) : null,
    sprint: nameOf(cycle) ?? (cycleNumber && `Cycle ${cycleNumber}`),
    dueOn: typeof issue.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(issue.dueDate) && momentOf(`${issue.dueDate}T00:00:00Z`) ? issue.dueDate : null,
    createdAt: momentOf(issue.createdAt) ?? changedAt,
    changedAt,
    resolvedAt: momentOf(issue.completedAt) ?? momentOf(issue.canceledAt),
    fields: of.picked.includes(ESTIMATE.id) && typeof issue.estimate === 'number' && Number.isFinite(issue.estimate) ? { [ESTIMATE.id]: issue.estimate } : {},
    history: [...changesOf(issue), ...formerKeys(issue, key)].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, TRACKER_LIMITS.history),
    comments: of.comments && commentsOf(of.comments),
    files: of.comments && [],
  }
}
