/**
 * The client of `TrackerClient` for Linear (DOR-8, #2313). Everything is asked through GraphQL at one address; the credential says
 * which workspace it is about. A project is a team, a ticket an issue of it.
 *
 * - **The list** is in the order in which the issues were made (listing.ts), with the archived ones: Linear puts away by itself what
 *   was closed some months ago. One in the trash is archived too, and is gone here (`gone`), until somebody takes it out.
 * - **A question may cost 10,000 points** at most, and an hour 2 million of an app and 3 million of a key: a connection inside of
 *   another one counts with all it could answer. So an issue comes with few of its changes and relations, its labels as ids, and
 *   the comments of a page of issues are one question of their own. An issue with more relations is asked for them alone.
 * - **What has changed since** is asked by the time of the issue and of its comments: no page says that a comment changes the first.
 * - **Files** of an issue are only links in its text, which open with a person's sign-in: none is listed.
 *
 * Sources (read on 31 December 2026): https://linear.app/developers/graphql, https://linear.app/developers/pagination,
 * https://linear.app/developers/filtering, https://linear.app/developers/rate-limiting,
 * https://github.com/linear/linear/blob/master/packages/sdk/src/schema.graphql.
 */
import { TRACKER_LIMITS } from '@nexgile/platform-client'
import { ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import type { ConnectionSession } from '../../knowledge/connections/session.ts'
import type { ReadTicket, TicketQuery, TrackerClient, TrackerProjectRef } from '../client.ts'
import { TrackerError } from '../errors.ts'
import { askGraphql, type GraphqlAnswer } from '../graphql.ts'
import { idOf, isObject, lineOf, listOf, numberIdOf, type Json } from '../jira/fields.ts'
import { allIds, ticketsBehind, type ListPages } from '../listing.ts'
import { hasMore, issueOf, nodesOf, shapeOf, ticketOf, trackerShapeOf, type IssueThere, type LinearShape } from './fields.ts'

/** The most that Linear gives on one page. */
const MOST = 250
/** Issues of one page with all that belongs to them: about 70 points each. */
const ISSUES_PER_PAGE = 50
const TEAMS_PER_PAGE = 100
/** Changes, and relations of each direction, that come with an issue. */
const CHANGES = 10
const RELATIONS = 5
const RELATIONS_ALONE = 100
/** Comments on the first page of a question; nearly always it is the only one. */
const COMMENTS_FIRST = 100
/** Pages of one list that is read to its end. */
const PAGES_MAX = 200

// ── the questions ────────────────────────────────────────────────────────────

const RELATED = 'pageInfo { hasNextPage } nodes { type relatedIssue { identifier } }'
const RELATING = 'pageInfo { hasNextPage } nodes { type issue { identifier } }'
const ISSUE = `
fragment Whole on Issue {
  id number identifier title description priority estimate dueDate createdAt updatedAt completedAt canceledAt addedToTeamAt trashed previousIdentifiers labelIds
  state { id name type }
  creator { name displayName }
  assignee { id name displayName }
  delegate { id }
  project { name }
  projectMilestone { name }
  cycle { number name }
  parent { identifier }
  children(first: 1) { nodes { id } }
  history(first: ${CHANGES}) { nodes { createdAt fromState { name } toState { name } } }
  relations(first: ${RELATIONS}) { ${RELATED} }
  inverseRelations(first: ${RELATIONS}) { ${RELATING} }
}`
const PAGE = 'pageInfo { hasNextPage endCursor }'
/** Without `sort` the newest one comes first. */
const LIST = (of: string) => `query Issues($filter: IssueFilter!, $size: Int!, $cursor: String) {
  issues(filter: $filter, first: $size, after: $cursor, includeArchived: true, sort: [{ createdAt: { order: Ascending } }]) { ${PAGE} nodes { ${of} } }
}`
const WHOLE = `${LIST('...Whole')}${ISSUE}`
const NUMBERS = LIST('number trashed')
const COMMENTS = `query Comments($issues: [ID!]!, $size: Int!, $cursor: String) {
  comments(filter: { issue: { id: { in: $issues } } }, first: $size, after: $cursor, includeArchived: true) {
    ${PAGE} nodes { id body createdAt updatedAt issueId user { name displayName app } externalUser { name } botActor { name } }
  }
}`
const RELATIONS_OF = `query Relations($issue: String!) { issue(id: $issue) { relations(first: ${RELATIONS_ALONE}) { ${RELATED} } inverseRelations(first: ${RELATIONS_ALONE}) { ${RELATING} } } }`
const SHAPE = `query Shape($team: ID!) { teams(filter: { id: { eq: $team } }, first: 1) { nodes { issueEstimationType states(first: ${MOST}) { nodes { id name type position } } } } }`
const LABELS = `query Labels($cursor: String) { issueLabels(first: ${MOST}, after: $cursor) { ${PAGE} nodes { id name isGroup parent { id } team { id } } } }`
const COUNT = 'query Count($team: ID!) { teams(filter: { id: { eq: $team } }, first: 1) { nodes { issueCount(includeArchived: true) } } }'
const TEAMS = `query Teams($filter: TeamFilter, $size: Int!, $cursor: String) { teams(filter: $filter, first: $size, after: $cursor) { ${PAGE} nodes { id key name } } }`
const WORKSPACE = 'query Workspace { viewer { id name displayName email app url } organization { id name urlKey } }'

// ── the answers ──────────────────────────────────────────────────────────────

/** A part of an answer that has to be there; without it, why it is not. */
function there(answer: GraphqlAnswer, part: unknown): Json {
  if (isObject(part)) return part
  if (answer.errors.some((e) => e.code === 'FORBIDDEN')) throw new ConnectionProblem('places_closed', 'The account may not read this in Linear.')
  throw new TrackerError('not_understood')
}
function cursorOf({ pageInfo }: Json): string | null {
  return isObject(pageInfo) && pageInfo.hasNextPage === true && typeof pageInfo.endCursor === 'string' && pageInfo.endCursor.length <= 5_000 ? pageInfo.endCursor : null
}
async function allOf(ask: (cursor: string | null, page: number) => Promise<Json>): Promise<Json[]> {
  const out: Json[] = []
  for (let cursor: string | null = null, page = 0; page < PAGES_MAX; page++) {
    const answer = await ask(cursor, page)
    out.push(...nodesOf(answer))
    cursor = cursorOf(answer)
    if (cursor === null) return out
  }
  throw new TrackerError('not_understood')
}

export interface WorkspaceThere {
  id: string
  name: string
  /** The part of its address behind `linear.app/`. */
  urlKey: string
  account: AccountThere
}
export interface AccountThere {
  id: string
  name: string
  /** What people type to mention it. */
  displayName: string
  /** The end of the address of its page, by which a text names it. */
  handle: string
  email: string | null
  /** An app, and no person. */
  app: boolean
}
/** Whose credential it is, and of which workspace. */
export async function workspaceOf(session: ConnectionSession): Promise<WorkspaceThere> {
  const answer = await askGraphql(session, WORKSPACE, {})
  const [organization, viewer] = [there(answer, answer.data.organization), there(answer, answer.data.viewer)]
  const [id, urlKey, account] = [idOf(organization.id), idOf(organization.urlKey), idOf(viewer.id)]
  if (!id || !urlKey || !account) throw new TrackerError('not_understood')
  const name = lineOf(viewer.name) ?? account
  const displayName = lineOf(viewer.displayName) ?? name
  const [, handle = displayName] = /\/profiles\/([^/?#\s]{1,100})$/.exec(typeof viewer.url === 'string' ? viewer.url : '') ?? []
  return { id, name: lineOf(organization.name) ?? urlKey, urlKey, account: { id: account, name, displayName, handle, email: lineOf(viewer.email, 320), app: viewer.app === true } }
}

const refsOf = (nodes: readonly Json[]): TrackerProjectRef[] => nodes.flatMap((team) => {
  const [externalId, key, name] = [idOf(team.id), lineOf(team.key), lineOf(team.name)]
  return externalId && key ? [{ externalId, key, name: name ?? key }] : []
})
/** The teams that the account sees, by name. */
export async function teamsOf(session: ConnectionSession): Promise<TrackerProjectRef[]> {
  const nodes = await allOf(async (cursor) => {
    const answer = await askGraphql(session, TEAMS, { size: TEAMS_PER_PAGE, cursor })
    return there(answer, answer.data.teams)
  })
  return refsOf(nodes).sort((a, b) => a.name.localeCompare(b.name, 'en'))
}
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** By its id or its key; null: not there, or not for this account. */
export async function teamNamed(session: ConnectionSession, ref: string): Promise<TrackerProjectRef | null> {
  const answer = await askGraphql(session, TEAMS, { filter: UUID.test(ref) ? { id: { eq: ref } } : { key: { eqIgnoreCase: ref } }, size: 1 })
  return refsOf(nodesOf(there(answer, answer.data.teams)))[0] ?? null
}

/** What issues of a team are made of. */
export async function readShape(session: ConnectionSession, team: string): Promise<LinearShape> {
  const answer = await askGraphql(session, SHAPE, { team })
  const [found] = nodesOf(there(answer, answer.data.teams))
  if (!found) throw new TrackerError('project_gone')
  const labels = await allOf(async (cursor) => {
    const page = await askGraphql(session, LABELS, { cursor })
    return there(page, page.data.issueLabels)
  })
  return shapeOf(found, labels)
}

export function linearClient(session: ConnectionSession): TrackerClient {
  const shapes = new Map<string, Promise<LinearShape>>()
  const shapeIn = (team: string, again = false) => {
    const known = (!again && shapes.get(team)) || readShape(session, team)
    shapes.set(team, known)
    return known
  }

  /** The comments of these issues, by the issue's id. */
  async function commentsOfAll(issues: readonly IssueThere[]): Promise<Map<string, Json[]>> {
    const nodes = issues.length === 0 ? [] : await allOf(async (cursor, page) => {
      const answer = await askGraphql(session, COMMENTS, { issues: issues.map((i) => i.id), size: page === 0 ? COMMENTS_FIRST : MOST, cursor })
      return there(answer, answer.data.comments)
    })
    return Map.groupBy(nodes, (c) => String(c.issueId))
  }
  async function whole(nodes: readonly unknown[], q: Pick<TicketQuery, 'project' | 'fields' | 'comments'>): Promise<ReadTicket[]> {
    const issues = nodes.flatMap((n) => issueOf(n) ?? []).filter((i) => !i.trashed)
    let shape = await shapeIn(q.project)
    const isKnown = (id: unknown) => typeof id !== 'string' || shape.labels.has(id)
    // a label that was made after the labels were read
    if (issues.some(({ issue }) => Array.isArray(issue.labelIds) && !issue.labelIds.every(isKnown))) shape = await shapeIn(q.project, true)
    const comments = q.comments ? await commentsOfAll(issues) : null
    const out: ReadTicket[] = []
    for (const there of issues) {
      if (hasMore(there.issue.relations) || hasMore(there.issue.inverseRelations)) {
        const { data } = await askGraphql(session, RELATIONS_OF, { issue: there.id })
        if (isObject(data.issue)) Object.assign(there.issue, { relations: data.issue.relations, inverseRelations: data.issue.inverseRelations })
      }
      out.push(ticketOf(there, { shape, picked: q.fields, comments: comments && (comments.get(there.id) ?? []) }))
    }
    return out
  }

  const filterOf = (team: string, since: Date | null, numbers?: readonly number[]): Json => {
    const at = since && { gte: since.toISOString() }
    return { team: { id: { eq: team } }, ...(numbers ? { number: { in: numbers } } : {}), ...(at ? { or: [{ updatedAt: at }, { comments: { some: { updatedAt: at } } }] } : {}) }
  }
  async function issues(question: string, variables: Json): Promise<Json> {
    const answer = await askGraphql(session, question, variables)
    return there(answer, answer.data.issues)
  }
  const numbersIn = (team: string, since: Date | null): ListPages<string> => async (cursor, size) => {
    const page = await issues(NUMBERS, { filter: filterOf(team, since), size, cursor })
    const nodes = nodesOf(page)
    return { items: nodes.flatMap((n) => (n.trashed === true ? [] : (numberIdOf(n.number) ?? []))), passed: nodes.length, cursor: cursorOf(page) }
  }

  return {
    countsDeleted: true,
    // days and times are in UTC here
    open: () => Promise.resolve(),
    async projects(search, start) {
      const wanted = search.toLowerCase()
      const found = (await teamsOf(session)).filter((t) => !wanted || t.name.toLowerCase().includes(wanted) || t.key.toLowerCase().includes(wanted))
      const end = start + TRACKER_LIMITS.choices
      return { projects: found.slice(start, end), next: end < found.length ? end : null }
    },
    project: (ref) => teamNamed(session, ref),
    shape: async (project) => trackerShapeOf(await shapeIn(project, true)),
    async count(project) {
      const answer = await askGraphql(session, COUNT, { team: project })
      const [team] = nodesOf(there(answer, answer.data.teams))
      if (!team) throw new ConnectionProblem('places_closed', 'The account may not read this team in Linear.')
      return typeof team.issueCount === 'number' ? team.issueCount : null
    },
    async tickets(q) {
      const gone: string[] = []
      const pages: ListPages<ReadTicket> = async (cursor, size) => {
        const page = await issues(WHOLE, { filter: filterOf(q.project, q.since), size: Math.min(size, ISSUES_PER_PAGE), cursor })
        const nodes = listOf(page.nodes)
        gone.push(...nodes.flatMap((n) => (n.trashed === true ? (numberIdOf(n.number) ?? []) : [])))
        return { items: await whole(nodes, q), passed: nodes.length, cursor: cursorOf(page) }
      }
      return { ...(await ticketsBehind(q.from, q.size, pages, numbersIn(q.project, q.since))), gone }
    },
    /** All of them at once: the list is not in the order of the numbers. */
    async ids(project, after) {
      const ids = await allIds(numbersIn(project, null), MOST)
      return { ids: after === null ? ids : ids.filter((id) => BigInt(id) > BigInt(after)), next: null }
    },
    async some(ids, q) {
      const out: ReadTicket[] = []
      const numbers = ids.filter((id) => /^\d{1,9}$/.test(id)).map(Number)
      for (let i = 0; i < numbers.length; i += ISSUES_PER_PAGE) {
        const batch = numbers.slice(i, i + ISSUES_PER_PAGE)
        out.push(...(await whole(nodesOf(await issues(WHOLE, { filter: filterOf(q.project, null, batch), size: batch.length })), q)))
      }
      return out
    },
    file: () => Promise.resolve(null),
  }
}
