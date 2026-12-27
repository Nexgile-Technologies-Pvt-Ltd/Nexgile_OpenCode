/**
 * The client of `TrackerClient` for GitLab Issues: gitlab.com and a GitLab of one's own. A project is a project there, a
 * ticket a work item: an issue, a task, an incident, or an epic of the group above it.
 *
 * - **Everything is read through GraphQL.** A server that is older than statuses and fields of a group is asked for less
 *   (`fallingBack`). A page has at most `PER_PAGE` items, because GitLab gives a question only so much to do.
 * - **The list** is in the order in which the items were made (listing.ts). GitLab has numbers for a project's issues that are
 *   not of the project alone, so a ticket is known by its number among all of GitLab, as an epic is.
 * - **Epics** are in no list of a project. The ones above its issues are read with them, and looked at again at the end of
 *   each reading (`outside`).
 * - **Comments** are asked for by themselves, for the items that have some.
 *
 * Sources (read on 27 December 2026): https://docs.gitlab.com/api/graphql/reference/, https://docs.gitlab.com/api/graphql/#limits,
 * and gitlab.com's own description of the interface.
 */
import { TRACKER_LIMITS } from '@nexgile/platform-client'
import { ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import type { ConnectionSession } from '../../knowledge/connections/session.ts'
import type { ReadTicket, TicketQuery, TrackerClient, TrackerProjectRef } from '../client.ts'
import { TrackerError } from '../errors.ts'
import { fallingBack, type GraphqlAnswer } from '../graphql.ts'
import { isObject, lineOf, listOf, type Json } from '../jira/fields.ts'
import { allIds, ticketsBehind, type ListPages } from '../listing.ts'
import { groupParentOf, numberOf, shapeOf, ticketOf, trackerShapeOf, workItemId, type CommentsThere, type GitlabShape } from './fields.ts'

const PER_PAGE = 50
/** Items whose comments are asked for at once. */
const TALKS = 20
const COMMENTS_PER_PAGE = 100
const PROJECTS_PER_PAGE = 100
const PROJECTS_MAX = 10_000
/** Epics can be in epics, up to seven deep. */
const EPICS_DEEP = 8

// ── the questions ────────────────────────────────────────────────────────────

/** What a server knows: statuses and fields of a group (version 18), or neither. */
const AGES = ['statuses', 'plain'] as const
type Age = (typeof AGES)[number]
const forEachAge = (question: (age: Age) => string) => fallingBack(AGES.map(question))

const PLACE = 'id iid project { fullPath } namespace { fullPath }'
const ITEM = (age: Age) => `
fragment Whole on WorkItem {
  ${PLACE} title state createdAt updatedAt closedAt userDiscussionsCount
  author { name username }
  workItemType { id name }
  widgets(onlyTypes: [DESCRIPTION, ASSIGNEES, LABELS, START_AND_DUE_DATE, MILESTONE, HIERARCHY, ITERATION, LINKED_ITEMS, WEIGHT${age === 'statuses' ? ', STATUS, CUSTOM_FIELDS' : ''}]) {
    type
    ... on WorkItemWidgetDescription { description }
    ... on WorkItemWidgetAssignees { assignees(first: 1) { nodes { id name username } } }
    ... on WorkItemWidgetLabels { labels(first: 100) { nodes { title } } }
    ... on WorkItemWidgetStartAndDueDate { dueDate }
    ... on WorkItemWidgetMilestone { milestone { title } }
    ... on WorkItemWidgetHierarchy { parent { ${PLACE} } }
    ... on WorkItemWidgetIteration { iteration { title } }
    ... on WorkItemWidgetLinkedItems { linkedItems(first: 20) { nodes { linkType workItem { ${PLACE} } } } }
    ... on WorkItemWidgetWeight { weight }
    ${
      age === 'statuses'
        ? `... on WorkItemWidgetStatus { status { id name category } }
    ... on WorkItemWidgetCustomFields { customFieldValues {
      customField { id }
      ... on WorkItemSelectFieldValue { selectedOptions { value } }
      ... on WorkItemTextFieldValue { text: value }
      ... on WorkItemNumberFieldValue { number: value }
      ... on WorkItemDateFieldValue { date: value }
    } }`
        : ''
    }
  }
}`
const PAGE = 'pageInfo { hasNextPage endCursor }'
const LIST = (age: Age) => `query Issues($project: ID!, $size: Int!, $cursor: String, $since: Time) {
  project(fullPath: $project) { workItems(first: $size, after: $cursor, sort: CREATED_ASC, updatedAfter: $since) { ${PAGE} nodes { ...Whole } } }
}${ITEM(age)}`
const PARENT = 'widgets(onlyTypes: [HIERARCHY]) { type ... on WorkItemWidgetHierarchy { parent { id project { id } } } }'
const NUMBERS = `query Numbers($project: ID!, $size: Int!, $cursor: String, $since: Time) {
  project(fullPath: $project) { workItems(first: $size, after: $cursor, sort: CREATED_ASC, updatedAfter: $since) { ${PAGE} nodes { id ${PARENT} } } }
}`
const SOME = (age: Age) => `query Some($project: ID!, $ids: [WorkItemID!]) { project(fullPath: $project) { workItems(ids: $ids, first: ${PER_PAGE}) { nodes { ...Whole } } } }${ITEM(age)}`
/** Epics of the group of the project and of those above it. */
const EPICS = 'workItems(ids: $ids, updatedAfter: $since, first: 50, includeAncestors: true, excludeProjects: true)'
const SOME_EPICS = (age: Age) => `query Epics($group: ID!, $ids: [WorkItemID!], $since: Time) { group(fullPath: $group) { ${EPICS} { nodes { ...Whole } } } }${ITEM(age)}`
const EPIC_NUMBERS = `query EpicNumbers($group: ID!, $ids: [WorkItemID!], $since: Time) { group(fullPath: $group) { ${EPICS} { nodes { id ${PARENT} } } } }`
const NOTES = `notes(filter: ONLY_COMMENTS, last: ${COMMENTS_PER_PAGE}, before: $before) { count pageInfo { hasPreviousPage startCursor } nodes { id body internal createdAt updatedAt author { name username bot } } }`
const TALK = (where: 'project' | 'group') => `query Talk($at: ID!, $ids: [WorkItemID!], $before: String) {
  ${where}(fullPath: $at) { workItems(ids: $ids, first: ${TALKS}${where === 'group' ? ', includeAncestors: true, excludeProjects: true' : ''}) { nodes { id widgets(onlyTypes: [NOTES]) { type ... on WorkItemWidgetNotes { ${NOTES} } } } } }
}`
const COUNT = 'query Count($project: ID!) { project(fullPath: $project) { workItemStateCounts { all } } }'
const TYPES = (age: Age) => `nodes { id name widgetDefinitions { type${
  age === 'statuses' ? ' ... on WorkItemWidgetDefinitionStatus { allowedStatuses { id name category } } ... on WorkItemWidgetDefinitionCustomFields { customFieldValues { customField { id name fieldType selectOptions { id value } } } }' : ''
} } }`
const SHAPE = (age: Age) => `query Shape($project: ID!) {
  project(fullPath: $project) {
    userPermissions { createWorkItem adminIssue createLabel }
    workItemTypes(onlyAvailable: true) { ${TYPES(age)} }
    parts: workItemTypes(name: TASK) { nodes { id } }
    group { fullPath workItemTypes(name: EPIC, onlyAvailable: true) { ${TYPES(age)} } }
  }
}`
const PROJECT = 'id name fullPath'
const PROJECTS = `query Projects($cursor: String) { projects(membership: true, withIssuesEnabled: true, first: ${PROJECTS_PER_PAGE}, after: $cursor) { ${PAGE} nodes { ${PROJECT} } } }`
const BY_ID = `query Project($ids: [ID!]) { projects(ids: $ids) { nodes { ${PROJECT} } } }`
const BY_PATH = `query Project($project: ID!) { project(fullPath: $project) { ${PROJECT} } }`

// ── the answers ──────────────────────────────────────────────────────────────

/** GitLab gives nothing for what an account may not see, without saying why. */
function there(part: unknown): Json {
  if (isObject(part)) return part
  throw new TrackerError('project_gone')
}
function refOf(value: unknown): TrackerProjectRef | null {
  if (!isObject(value)) return null
  const [externalId, key, name] = [numberOf(value.id), lineOf(value.fullPath, 1_000), lineOf(value.name)]
  return externalId && key && name ? { externalId, key, name } : null
}
function cursorOf(page: Json): string | null {
  const { pageInfo } = page
  return isObject(pageInfo) && pageInfo.hasNextPage === true && typeof pageInfo.endCursor === 'string' && pageInfo.endCursor.length <= 5_000 ? pageInfo.endCursor : null
}
const connectionOf = (value: unknown): Json => {
  if (isObject(value)) return value
  throw new ConnectionProblem('places_closed', 'The account may not read the issues of this project.')
}

/** The projects with issues that the account is a member of, by their paths. */
export async function projectsOf(session: ConnectionSession): Promise<TrackerProjectRef[]> {
  const ask = fallingBack([PROJECTS])
  const all: TrackerProjectRef[] = []
  for (let cursor: string | null = null; all.length < PROJECTS_MAX; ) {
    const page = connectionOf((await ask(session, { cursor })).data.projects)
    all.push(...listOf(page.nodes).flatMap((p) => refOf(p) ?? []))
    cursor = cursorOf(page)
    if (cursor === null) break
  }
  return all.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

/** By its number or its path; null: not there, or not for this account. */
export async function projectNamed(session: ConnectionSession, ref: string): Promise<TrackerProjectRef | null> {
  if (/^\d{1,18}$/.test(ref)) return refOf(listOf(connectionOf((await fallingBack([BY_ID])(session, { ids: [`gid://gitlab/Project/${ref}`] })).data.projects).nodes)[0])
  return refOf((await fallingBack([BY_PATH])(session, { project: ref })).data.project)
}

export interface ProjectThere {
  shape: GitlabShape
  /** The group that the project is in; null: it is a person's own. */
  group: string | null
  may: { create: boolean; edit: boolean; labels: boolean }
}
export async function readShape(session: ConnectionSession, path: string): Promise<ProjectThere> {
  const project = there((await forEachAge(SHAPE)(session, { project: path })).data.project)
  const group = isObject(project.group) ? project.group : {}
  const may = isObject(project.userPermissions) ? project.userPermissions : {}
  return { shape: shapeOf({ types: project.workItemTypes, parts: project.parts, epics: group.workItemTypes }), group: lineOf(group.fullPath, 1_000), may: { create: may.createWorkItem === true, edit: may.adminIssue === true, labels: may.createLabel === true } }
}

/** Reads work items by their numbers, whoever they belong to. */
export function gitlabReader(session: ConnectionSession) {
  const [askSome, askEpics] = [forEachAge(SOME), forEachAge(SOME_EPICS)]
  const gids = (numbers: readonly string[]) => numbers.map(workItemId)
  const byNumber = (nodes: unknown) => listOf(nodes).sort((a, b) => Number(numberOf(a.id)) - Number(numberOf(b.id)))
  return {
    /** Those of the project; at most `PER_PAGE`. */
    async items(project: string, numbers: readonly string[]): Promise<Json[]> {
      const { workItems } = there((await askSome(session, { project, ids: gids(numbers) })).data.project)
      return byNumber(connectionOf(workItems).nodes)
    },
    /** Those of the group and of the groups above it, that changed since. */
    async epics(group: string, numbers: readonly string[], since: Date | null = null): Promise<Json[]> {
      const found: Json[] = []
      for (let i = 0; i < numbers.length; i += PER_PAGE) {
        const { data } = await askEpics(session, { group, ids: gids(numbers.slice(i, i + PER_PAGE)), since: since?.toISOString() ?? null })
        // a group that the account does not see has no epics for it
        if (isObject(data.group) && isObject(data.group.workItems)) found.push(...listOf(data.group.workItems.nodes))
      }
      return byNumber(found)
    },
  }
}

export function gitlabClient(session: ConnectionSession): TrackerClient {
  const read = gitlabReader(session)
  const [askList, askNumbers, askEpicNumbers] = [forEachAge(LIST), fallingBack([NUMBERS]), fallingBack([EPIC_NUMBERS])]
  const shapes = new Map<string, Promise<ProjectThere>>()
  const paths = new Map<string, string>()
  /** Epics that this client gave already. */
  const given = new Set<string>()
  const pathOf = async (project: string): Promise<string> => {
    const path = paths.get(project) ?? (await projectNamed(session, project))?.key
    if (path === undefined) throw new TrackerError('project_gone')
    paths.set(project, path)
    return path
  }
  const projectIn = async (project: string): Promise<ProjectThere> => {
    const known = shapes.get(project) ?? readShape(session, await pathOf(project))
    shapes.set(project, known)
    return known
  }

  /** The comments of these items, which are all of the project or all of its groups. */
  async function talksOf(where: 'project' | 'group', at: string, items: readonly Json[]): Promise<Map<string, CommentsThere>> {
    const ask = fallingBack([TALK(where)])
    const talks = new Map<string, CommentsThere>()
    const page = async (ids: readonly string[], before: string | null) => {
      const place = (await ask(session, { at, ids: ids.map(workItemId), before })).data[where]
      const found = isObject(place) && isObject(place.workItems) ? listOf(place.workItems.nodes) : []
      return found.flatMap((item) => {
        const [id, notes] = [numberOf(item.id), listOf(item.widgets).find((w) => w.type === 'NOTES')?.notes]
        if (!id || !isObject(notes)) return []
        const info = isObject(notes.pageInfo) ? notes.pageInfo : {}
        return [{ id, total: typeof notes.count === 'number' ? notes.count : 0, nodes: listOf(notes.nodes), before: info.hasPreviousPage === true && typeof info.startCursor === 'string' ? info.startCursor : null }]
      })
    }
    const talking = items.flatMap((item) => (item.userDiscussionsCount === 0 ? [] : (numberOf(item.id) ?? [])))
    for (let i = 0; i < talking.length; i += TALKS) {
      for (const { id, total, nodes, before } of await page(talking.slice(i, i + TALKS), null)) {
        const talk = { total, nodes }
        for (let from = before; from !== null && talk.nodes.length < TRACKER_LIMITS.comments; ) {
          const [older] = await page([id], from)
          if (!older || older.nodes.length === 0) break
          talk.nodes = [...older.nodes, ...talk.nodes]
          from = older.before
        }
        talks.set(id, talk)
      }
    }
    return talks
  }

  async function whole(where: 'project' | 'group', items: readonly Json[], q: Pick<TicketQuery, 'project' | 'fields' | 'comments'>): Promise<ReadTicket[]> {
    const { shape, group } = await projectIn(q.project)
    const at = where === 'group' ? group : await pathOf(q.project)
    const talks = q.comments && at !== null ? await talksOf(where, at, items) : null
    return items.flatMap((item) => ticketOf(shape, item, q.fields, talks && (talks.get(numberOf(item.id) ?? '') ?? { total: 0, nodes: [] })) ?? [])
  }

  /** The epics above these items that nobody has yet, and those above them. */
  async function epicsAbove(items: readonly Json[], q: Pick<TicketQuery, 'project' | 'fields' | 'comments' | 'outside'>): Promise<ReadTicket[]> {
    const { group } = await projectIn(q.project)
    const [known, out] = [new Set(q.outside), [] as Json[]]
    let below = items
    for (let deep = 0; group !== null && deep < EPICS_DEEP; deep++) {
      const wanted = [...new Set(below.flatMap((item) => groupParentOf(item) ?? []))].filter((id) => !known.has(id) && !given.has(id))
      if (wanted.length === 0) break
      for (const id of wanted) given.add(id)
      below = await read.epics(group, wanted)
      out.push(...below)
    }
    return out.length === 0 ? [] : whole('group', out, q)
  }

  const itemsIn = async (answer: Promise<GraphqlAnswer>): Promise<Json> => connectionOf(there((await answer).data.project).workItems)
  const numbersIn = (project: string, since: Date | null, parents?: Set<string>): ListPages<string> => async (cursor, size) => {
    const page = await itemsIn(askNumbers(session, { project: await pathOf(project), size, cursor, since: since?.toISOString() ?? null }))
    const nodes = Array.isArray(page.nodes) ? page.nodes.filter(isObject) : []
    for (const node of nodes) {
      const parent = groupParentOf(node)
      if (parent) parents?.add(parent)
    }
    return { items: nodes.flatMap((n) => numberOf(n.id) ?? []), passed: Array.isArray(page.nodes) ? page.nodes.length : 0, cursor: cursorOf(page) }
  }

  return {
    outside: true,
    // days and times are in UTC here
    open: () => Promise.resolve(),
    async projects(search, start) {
      const wanted = search.toLowerCase()
      const found = (await projectsOf(session)).filter((p) => !wanted || p.key.toLowerCase().includes(wanted) || p.name.toLowerCase().includes(wanted))
      const end = start + TRACKER_LIMITS.choices
      return { projects: found.slice(start, end), next: end < found.length ? end : null }
    },
    project: (ref) => projectNamed(session, ref),
    shape: async (project) => trackerShapeOf((await projectIn(project)).shape),
    async count(project) {
      const { workItemStateCounts: counts } = there((await fallingBack([COUNT])(session, { project: await pathOf(project) })).data.project)
      return isObject(counts) && typeof counts.all === 'number' ? counts.all : null
    },
    async tickets(q) {
      const pages: ListPages<ReadTicket> = async (cursor, size) => {
        const page = await itemsIn(askList(session, { project: await pathOf(q.project), size: Math.min(size, PER_PAGE), cursor, since: q.since?.toISOString() ?? null }))
        const nodes = listOf(page.nodes)
        return { items: [...(await whole('project', nodes, q)), ...(await epicsAbove(nodes, q))], passed: Array.isArray(page.nodes) ? page.nodes.length : 0, cursor: cursorOf(page) }
      }
      const { tickets, next } = await ticketsBehind(q.from, q.size, pages, numbersIn(q.project, q.since))
      const { group } = await projectIn(q.project)
      if (next !== null || group === null || !q.outside?.length) return { tickets, next }
      const changed = await read.epics(group, q.outside, q.since)
      return { tickets: [...tickets, ...(await whole('group', changed, q)), ...(await epicsAbove(changed, q))], next }
    },
    /** All of them at once: the list is not in the order of the numbers. */
    async ids(project, after, outside = []) {
      const parents = new Set<string>(outside)
      const ids = new Set(await allIds(numbersIn(project, null, parents)))
      const { group } = await projectIn(project)
      const seen = new Set<string>()
      for (let deep = 0, wanted = [...parents]; group !== null && wanted.length > 0 && deep < EPICS_DEEP; deep++) {
        const above = new Set<string>()
        for (let i = 0; i < wanted.length; i += PER_PAGE) {
          const { data } = await askEpicNumbers(session, { group, ids: wanted.slice(i, i + PER_PAGE).map(workItemId), since: null })
          for (const epic of isObject(data.group) && isObject(data.group.workItems) ? listOf(data.group.workItems.nodes) : []) {
            const [id, parent] = [numberOf(epic.id), groupParentOf(epic)]
            if (id) ids.add(id)
            if (parent) above.add(parent)
          }
        }
        for (const id of wanted) seen.add(id)
        wanted = [...above].filter((id) => !seen.has(id))
      }
      const all = [...ids].sort((a, b) => Number(BigInt(a) - BigInt(b)))
      return { ids: after === null ? all : all.filter((id) => BigInt(id) > BigInt(after)), next: null }
    },
    async some(ids, q) {
      const { group } = await projectIn(q.project)
      const out: ReadTicket[] = []
      for (let i = 0; i < ids.length; i += PER_PAGE) {
        const batch = ids.slice(i, i + PER_PAGE)
        const items = await read.items(await pathOf(q.project), batch)
        const found = new Set(items.map((item) => numberOf(item.id)))
        const rest = batch.filter((id) => !found.has(id))
        const epics = group !== null && rest.length > 0 ? await read.epics(group, rest) : []
        out.push(...(await whole('project', items, q)), ...(epics.length > 0 ? await whole('group', epics, q) : []))
      }
      return out
    },
    // what an issue shows is a link that opens with a person's sign-in
    file: () => Promise.resolve(null),
  }
}
