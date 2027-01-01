/**
 * The client of `TrackerClient` for GitHub Issues: github.com, a company's own GitHub in the cloud (`contoso.ghe.com`) and
 * GitHub Enterprise Server. A project is a repository, a ticket an issue of it; pull requests are no tickets.
 *
 * - **Everything is read through GraphQL**, a page of issues with all that belongs to them at once. A server that is older
 *   than statuses, types or issues in issues is asked for less (`fallingBack`).
 * - **The list** is in the order in which the issues were made (listing.ts).
 * - **Comments** come with the issue, the newest `COMMENTS`; for an issue with more, older ones are asked for by themselves.
 * - **Files** of an issue are only links in its text, which open with a person's sign-in: none is listed.
 *
 * Sources (read on 27 December 2026): https://docs.github.com/en/graphql/reference,
 * https://docs.github.com/en/rest/issues, https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api.
 */
import { TRACKER_LIMITS } from '@nexgile/platform-client'
import { ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import type { ConnectionSession } from '../../knowledge/connections/session.ts'
import { wordsStandIn } from '../../text-search/looked-for.ts'
import type { ReadTicket, TicketQuery, TrackerClient, TrackerProjectRef } from '../client.ts'
import { TrackerError } from '../errors.ts'
import { fallingBack, type GraphqlAnswer } from '../graphql.ts'
import { idOf, isObject, lineOf, listOf, numberIdOf, type Json } from '../jira/fields.ts'
import { allIds, ticketsBehind, type ListPages } from '../listing.ts'
import { issueOf, shapeOf, ticketOf, trackerShapeOf, type GithubShape, type IssueThere } from './fields.ts'

/** Comments that come with an issue. */
const COMMENTS = 50
const COMMENTS_PER_PAGE = 100
const PER_BATCH = 50
const REPOSITORIES_PER_PAGE = 100
const REPOSITORIES_MAX = 10_000

// ── the questions ────────────────────────────────────────────────────────────

/** What a server knows: everything of 2026, issues in issues with types (2025), or neither. */
const AGES = ['statuses', 'nesting', 'plain'] as const
type Age = (typeof AGES)[number]
const forEachAge = (question: (age: Age) => string) => fallingBack(AGES.map(question))

const FIELD = '__typename ... on IssueFieldSingleSelect { id } ... on IssueFieldMultiSelect { id } ... on IssueFieldDate { id } ... on IssueFieldNumber { id } ... on IssueFieldText { id }'
const PLACE = 'number repository { name owner { login } }'
const comment = (age: Age) => `${age === 'plain' ? 'databaseId' : 'fullDatabaseId'} body createdAt updatedAt author { __typename login }`
const EVENTS = { nesting: ', ISSUE_TYPE_ADDED_EVENT, ISSUE_TYPE_CHANGED_EVENT, ISSUE_TYPE_REMOVED_EVENT', plain: '' }

const ISSUE = (age: Age): string => `
fragment Whole on Issue {
  number title body state stateReason${age === 'plain' ? '' : '(enableDuplicate: true)'} createdAt updatedAt closedAt
  author { login }
  assignees(first: 1) { nodes { databaseId login } }
  labels(first: 100) { nodes { name } }
  milestone { title }
  timelineItems(last: ${TRACKER_LIMITS.history}, itemTypes: [CLOSED_EVENT, REOPENED_EVENT${EVENTS[age === 'plain' ? 'plain' : 'nesting']}]) {
    nodes {
      __typename
      ... on ClosedEvent { createdAt stateReason }
      ... on ReopenedEvent { createdAt }
      ${age === 'plain' ? '' : '... on IssueTypeAddedEvent { createdAt issueType { name } } ... on IssueTypeChangedEvent { createdAt issueType { name } prevIssueType { name } } ... on IssueTypeRemovedEvent { createdAt issueType { name } }'}
    }
  }
  comments(last: ${COMMENTS}) @include(if: $comments) { totalCount pageInfo { hasPreviousPage startCursor } nodes { ${comment(age)} } }
  ${age === 'plain' ? '' : `issueType { id name } parent { ${PLACE} } subIssuesSummary { total }`}
  ${
    age === 'statuses'
      ? `status { id name category { key state stateReason } }
  blocking(first: 20) { nodes { ${PLACE} } }
  blockedBy(first: 20) { nodes { ${PLACE} } }
  issueFieldValues(first: 50) {
    nodes {
      __typename
      ... on IssueFieldSingleSelectValue { name field { ${FIELD} } }
      ... on IssueFieldMultiSelectValue { options { name } field { ${FIELD} } }
      ... on IssueFieldDateValue { date: value field { ${FIELD} } }
      ... on IssueFieldNumberValue { number: value field { ${FIELD} } }
      ... on IssueFieldTextValue { text: value field { ${FIELD} } }
    }
  }`
      : ''
  }
}`

const LIST = (age: Age) => `query Issues($repository: ID!, $size: Int!, $cursor: String, $since: DateTime, $comments: Boolean!) {
  node(id: $repository) { ... on Repository { issues(first: $size, after: $cursor, orderBy: { field: CREATED_AT, direction: ASC }, filterBy: { since: $since }) { pageInfo { hasNextPage endCursor } nodes { ...Whole } } } }
}${ISSUE(age)}`
const NUMBERS = `query Numbers($repository: ID!, $size: Int!, $cursor: String, $since: DateTime) {
  node(id: $repository) { ... on Repository { issues(first: $size, after: $cursor, orderBy: { field: CREATED_AT, direction: ASC }, filterBy: { since: $since }) { pageInfo { hasNextPage endCursor } nodes { number } } } }
}`
const COUNT = 'query Count($repository: ID!) { node(id: $repository) { ... on Repository { issues { totalCount } } } }'
const SHAPE = (age: Age) => `query Shape($repository: ID!) {
  node(id: $repository) { ... on Repository {
    viewerPermission
    ${age === 'plain' ? '' : 'issueTypes(first: 100) { nodes { id name isEnabled } }'}
    ${
      age === 'statuses'
        ? `planningStatuses(first: 100) { nodes { id name category { key state stateReason } } }
    issueFields(first: 100) { nodes { __typename
      ... on IssueFieldSingleSelect { id name fullDatabaseId options { name } }
      ... on IssueFieldMultiSelect { id name fullDatabaseId }
      ... on IssueFieldDate { id name fullDatabaseId }
      ... on IssueFieldNumber { id name fullDatabaseId }
      ... on IssueFieldText { id name fullDatabaseId }
    } }`
        : ''
    }
  } }
}`
const OLDER = (age: Age) => `query Comments($repository: ID!, $number: Int!, $before: String) {
  node(id: $repository) { ... on Repository { issue(number: $number) { comments(last: ${COMMENTS_PER_PAGE}, before: $before) { pageInfo { hasPreviousPage startCursor } nodes { ${comment(age)} } } } } }
}`
const REPOSITORY = 'id name hasIssuesEnabled owner { login }'
const REPOSITORIES = `query Repositories($owner: String!, $cursor: String) {
  repositoryOwner(login: $owner) { login repositories(first: ${REPOSITORIES_PER_PAGE}, after: $cursor, ownerAffiliations: [OWNER], orderBy: { field: NAME, direction: ASC }) { pageInfo { hasNextPage endCursor } nodes { ${REPOSITORY} } } }
}`
const BY_ID = `query Repository($repository: ID!) { node(id: $repository) { ... on Repository { ${REPOSITORY} } } }`
const BY_NAME = `query Repository($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${REPOSITORY} } }`

// ── the answers ──────────────────────────────────────────────────────────────

/** The owner whose repositories a connection reads: the last part of its address. */
export const ownerOf = (session: Pick<ConnectionSession, 'config'>): string => new URL(session.config.address!).pathname.slice(1)

/** A part of an answer that has to be there; without it, why it is not. */
function there(answer: GraphqlAnswer, part: unknown): Json {
  if (isObject(part)) return part
  if (answer.errors.some((e) => e.type === 'FORBIDDEN')) throw new ConnectionProblem('places_closed', 'The account may not read this in GitHub.')
  throw new TrackerError('project_gone')
}
const isRepository = (value: unknown): value is Json => isObject(value) && idOf(value.id) !== null && lineOf(value.name) !== null
const refOf = (value: Json): TrackerProjectRef => ({ externalId: idOf(value.id)!, key: lineOf(value.name)!, name: lineOf(value.name)! })

export interface OwnerThere {
  /** As GitHub writes it. */
  login: string
  repositories: TrackerProjectRef[]
}
/** The owner and the repositories with issues that the account sees, by name; null: there is no such owner. */
export async function repositoriesOf(session: ConnectionSession): Promise<OwnerThere | null> {
  const ask = fallingBack([REPOSITORIES])
  const repositories: TrackerProjectRef[] = []
  let login = ''
  for (let cursor: string | null = null; repositories.length < REPOSITORIES_MAX; ) {
    const { data } = await ask(session, { owner: ownerOf(session), cursor })
    if (!isObject(data.repositoryOwner)) return null
    login = lineOf(data.repositoryOwner.login) ?? ''
    const page = isObject(data.repositoryOwner.repositories) ? data.repositoryOwner.repositories : {}
    repositories.push(...listOf(page.nodes).flatMap((r) => (isRepository(r) && r.hasIssuesEnabled !== false ? [refOf(r)] : [])))
    cursor = cursorOf(page)
    if (cursor === null) break
  }
  return { login, repositories }
}
function cursorOf(page: Json): string | null {
  const { pageInfo } = page
  return isObject(pageInfo) && pageInfo.hasNextPage === true && typeof pageInfo.endCursor === 'string' && pageInfo.endCursor.length <= 5_000 ? pageInfo.endCursor : null
}

/** By its id or its name; null: not there, not for this account, or somebody else's by now. */
export async function repositoryNamed(session: ConnectionSession, ref: string): Promise<TrackerProjectRef | null> {
  const owner = ownerOf(session)
  const byName = async () => (await fallingBack([BY_NAME])(session, { owner, name: ref })).data.repository
  // a name can look like an id, but no id is a name that somebody gave
  const byId = async () => (/^[\w-]{8,100}$/.test(ref) ? (await fallingBack([BY_ID])(session, { repository: ref })).data.node : null)
  for (const ask of /^R_/.test(ref) ? [byId, byName] : [byName, byId]) {
    const found = await ask()
    if (isRepository(found) && isObject(found.owner) && lineOf(found.owner.login)?.toLowerCase() === owner.toLowerCase()) return refOf(found)
  }
  return null
}

/** What issues of a repository are made of, and what the account may do there. */
export async function readShape(session: ConnectionSession, repository: string): Promise<{ shape: GithubShape; permission: string | null }> {
  const answer = await forEachAge(SHAPE)(session, { repository })
  const node = there(answer, answer.data.node)
  return { shape: shapeOf(node), permission: lineOf(node.viewerPermission) }
}

export function githubClient(session: ConnectionSession): TrackerClient {
  const owner = ownerOf(session)
  const [askList, askOlder] = [forEachAge(LIST), forEachAge(OLDER)]
  const askSome = new Map<number, ReturnType<typeof fallingBack>>()
  const shapes = new Map<string, Promise<GithubShape>>()
  const names = new Map<string, string>()
  const shapeIn = (repository: string) => {
    const known = shapes.get(repository) ?? readShape(session, repository).then((r) => r.shape)
    shapes.set(repository, known)
    return known
  }
  const nameOf = async (repository: string): Promise<string> => {
    const name = names.get(repository) ?? (await repositoryNamed(session, repository))?.key
    if (name === undefined) throw new TrackerError('project_gone')
    names.set(repository, name)
    return name
  }

  /** The comments of an issue, as many as are kept, oldest first. */
  async function commentsBehind(repository: string, { number, comments }: IssueThere): Promise<Json[]> {
    let nodes = comments.nodes
    for (let before = comments.before; before !== null && nodes.length < TRACKER_LIMITS.comments; ) {
      const { data } = await askOlder(session, { repository, number: Number(number), before })
      const page = isObject(data.node) && isObject(data.node.issue) && isObject(data.node.issue.comments) ? data.node.issue.comments : {}
      const older = listOf(page.nodes)
      if (older.length === 0) break
      nodes = [...older, ...nodes]
      const { pageInfo } = page
      before = isObject(pageInfo) && pageInfo.hasPreviousPage === true && typeof pageInfo.startCursor === 'string' ? pageInfo.startCursor : null
    }
    return nodes
  }
  async function whole(issues: readonly unknown[], q: Pick<TicketQuery, 'project' | 'fields' | 'comments'>): Promise<ReadTicket[]> {
    const [shape, repository] = [await shapeIn(q.project), await nameOf(q.project)]
    const out: ReadTicket[] = []
    for (const issue of issues.flatMap((i) => issueOf(i) ?? [])) out.push(ticketOf(issue, { shape, owner, repository, picked: q.fields, comments: q.comments ? await commentsBehind(q.project, issue) : null }))
    return out
  }

  const issuesIn = (answer: GraphqlAnswer): Json => {
    const { issues } = there(answer, answer.data.node)
    return isObject(issues) ? issues : there(answer, null)
  }
  const askNumbers = fallingBack([NUMBERS])
  const numbersIn = (repository: string, since: Date | null): ListPages<string> => async (cursor, size) => {
    const page = issuesIn(await askNumbers(session, { repository, size, cursor, since: since?.toISOString() ?? null }))
    const nodes = Array.isArray(page.nodes) ? page.nodes : []
    return { items: nodes.flatMap((n) => (isObject(n) ? (numberIdOf(n.number) ?? []) : [])), passed: nodes.length, cursor: cursorOf(page) }
  }

  return {
    // days and times are in UTC here
    open: () => Promise.resolve(),
    async projects(search, start) {
      const found = ((await repositoriesOf(session))?.repositories ?? []).filter((r) => wordsStandIn(search, r.name))
      const end = start + TRACKER_LIMITS.choices
      return { projects: found.slice(start, end), next: end < found.length ? end : null }
    },
    project: (ref) => repositoryNamed(session, ref),
    shape: async (project) => trackerShapeOf(await shapeIn(project)),
    async count(project) {
      const { totalCount } = issuesIn(await fallingBack([COUNT])(session, { repository: project }))
      return typeof totalCount === 'number' ? totalCount : null
    },
    tickets(q) {
      const pages: ListPages<ReadTicket> = async (cursor, size) => {
        const page = issuesIn(await askList(session, { repository: q.project, size: Math.min(size, 100), cursor, since: q.since?.toISOString() ?? null, comments: q.comments }))
        const nodes = Array.isArray(page.nodes) ? page.nodes : []
        return { items: await whole(nodes, q), passed: nodes.length, cursor: cursorOf(page) }
      }
      return ticketsBehind(q.from, q.size, pages, numbersIn(q.project, q.since))
    },
    /** All of them at once: the list is not in the order of the numbers. */
    async ids(project, after) {
      const ids = await allIds(numbersIn(project, null))
      return { ids: after === null ? ids : ids.filter((id) => BigInt(id) > BigInt(after)), next: null }
    },
    async some(ids, q) {
      const out: ReadTicket[] = []
      const numbers = ids.filter((id) => /^\d{1,9}$/.test(id))
      for (let i = 0; i < numbers.length; i += PER_BATCH) {
        const batch = numbers.slice(i, i + PER_BATCH)
        const ask = askSome.get(batch.length) ?? forEachAge((age) => `query Some($repository: ID!, $comments: Boolean!, ${batch.map((_, n) => `$n${n}: Int!`).join(', ')}) {
  node(id: $repository) { ... on Repository { ${batch.map((_, n) => `i${n}: issue(number: $n${n}) { ...Whole }`).join(' ')} } }
}${ISSUE(age)}`)
        askSome.set(batch.length, ask)
        const answer = await ask(session, { repository: q.project, comments: q.comments, ...Object.fromEntries(batch.map((id, n) => [`n${n}`, Number(id)])) })
        const node = there(answer, answer.data.node)
        out.push(...(await whole(batch.map((_, n) => node[`i${n}`]), q)))
      }
      return out
    },
    file: () => Promise.resolve(null),
  }
}
