/**
 * A made-up GitHub with issues, for the tests and the local stack: github.com, or a GitHub Enterprise Server at an address
 * of its own.
 *
 * - **What it holds:** people, organisations with their types of issues, statuses and fields, repositories, and issues with
 *   labels, comments, issues in issues, and which one blocks which. Pull requests share the numbers of issues.
 * - **Questions** (GraphQL) are answered from a part of GitHub's own schema (`github-issues.graphql`). `age` makes it an older
 *   server: `nesting` knows no statuses and fields, `plain` no types and issues in issues either.
 * - **Changes** come by REST. What an account may not set is left out of an answer with 200 or 201, as GitHub says of its labels,
 *   people and types; a token without `Issues: Read and write` is refused with 403.
 * - **Tokens** are fine-grained, or of the older kind with scopes, which are named in `x-oauth-scopes`.
 * - **Webhooks:** each change of an issue makes a message for each webhook of its repository, which waits in `messages()`: the
 *   caller brings it to its address, loses it or brings it twice.
 *
 * Read on 27 December 2026: https://docs.github.com/en/graphql/reference, https://docs.github.com/en/rest/issues and
 * https://docs.github.com/en/webhooks/webhook-events-and-payloads. It was not compared with a real one.
 */
import { createHmac } from 'node:crypto'
import type { GraphQLSchema } from 'graphql'
import { answerGraphql, pageOf, refusal, schemaOf, type Resolvers } from './graphql-source.ts'
import type { SourceAnswer, SourceFake, SourceRequest } from './source-server.ts'

export type GithubAge = 'statuses' | 'nesting' | 'plain'
export type GithubRole = 'READ' | 'TRIAGE' | 'WRITE' | 'MAINTAIN' | 'ADMIN'
type Category = 'backlog' | 'planned' | 'started' | 'completed' | 'not_planned' | 'duplicate'
type Reason = 'completed' | 'not_planned' | 'duplicate'

/** What each older server does not have (graphql-source.ts). */
const NO_STATUSES = ['Issue.status', 'Issue.blocking', 'Issue.blockedBy', 'Issue.issueFieldValues', 'Repository.planningStatuses', 'Repository.issueFields']
const WITHOUT: Readonly<Record<GithubAge, readonly string[]>> = {
  statuses: [],
  nesting: NO_STATUSES,
  plain: [
    ...NO_STATUSES, 'Issue.issueType', 'Issue.parent', 'Issue.subIssuesSummary', 'Issue.stateReason(enableDuplicate)', 'Repository.issueTypes', 'IssueComment.fullDatabaseId', 'IssueTypeAddedEvent', 'IssueTypeChangedEvent', 'IssueTypeRemovedEvent',
    'IssueTimelineItemsItemType.ISSUE_TYPE_ADDED_EVENT', 'IssueTimelineItemsItemType.ISSUE_TYPE_CHANGED_EVENT', 'IssueTimelineItemsItemType.ISSUE_TYPE_REMOVED_EVENT',
  ],
}

export interface GithubField {
  name: string
  kind: 'SingleSelect' | 'MultiSelect' | 'Date' | 'Number' | 'Text'
  options?: string[]
}
export interface GithubOrganisation {
  types?: string[]
  statuses?: Array<{ name: string; category: Category }>
  fields?: GithubField[]
}
export interface AddGithubIssue {
  title: string
  body?: string
  /** Closed with this reason. */
  closed?: Reason
  status?: string
  type?: string
  /** Its number, or `repository#number` for one of another repository. */
  parent?: number | string
  labels?: string[]
  assignee?: string | null
  milestone?: string
  /** Values by the name of the field. */
  fields?: Record<string, string | number | string[]>
  by?: string
  /** Milliseconds; the fake's clock without it. */
  at?: number
}
export type ChangeGithubIssue = Partial<Omit<AddGithubIssue, 'at' | 'closed' | 'parent'>> & { closed?: Reason | null; parent?: number | string | null }
/** An issue as a person sees it. */
export interface GithubIssueView {
  number: number
  title: string
  body: string
  state: 'open' | Reason
  status: string | null
  type: string | null
  parent: string | null
  labels: string[]
  assignee: string | null
  fields: Record<string, string | number | string[]>
  comments: string[]
}
export interface GithubWrite {
  issue: string
  what: 'create' | 'edit' | 'comment' | 'field' | 'nest'
  said: string
  by: string
}
export interface GithubMessage {
  url: string
  headers: Record<string, string>
  body: string
}

interface Person {
  id: number
  login: string
  bot: boolean
}
interface Comment {
  id: number
  body: string
  by: Person
  createdAt: number
  updatedAt: number
}
interface Issue {
  id: number
  repo: Repo
  number: number
  pull: boolean
  title: string
  body: string
  state: 'open' | 'closed'
  reason: Reason | null
  status: string | null
  type: string | null
  parent: Issue | null
  blocks: Issue[]
  labels: string[]
  assignee: Person | null
  milestone: string | null
  fields: Record<string, string | number | string[]>
  by: Person
  createdAt: number
  updatedAt: number
  closedAt: number | null
  comments: Comment[]
  events: Array<{ __typename: string; at: number; [field: string]: unknown }>
}
interface Repo {
  id: string
  owner: Owner
  name: string
  hasIssues: boolean
  people: Map<string, GithubRole>
  /** In the order in which they were made. */
  issues: Issue[]
  labels: Set<string>
  next: number
  hooks: Array<{ url: string; secret: string; form: boolean }>
}
interface Owner {
  login: string
  organisation: boolean
  types: string[]
  statuses: Array<{ name: string; category: Category }>
  fields: GithubField[]
}
interface Token {
  person: Person
  issues: 'read' | 'write' | 'none'
  scopes: string[] | null
  repositories: string[] | null
  sso: boolean
}

const ROLES: readonly GithubRole[] = ['READ', 'TRIAGE', 'WRITE', 'MAINTAIN', 'ADMIN']
const CLOSES: ReadonlySet<Category> = new Set(['completed', 'not_planned', 'duplicate'])
const stamp = (at: number) => new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z')

export interface FakeGithubIssues extends SourceFake {
  readonly address: string
  /** Every change that came by a call, in order. */
  readonly writes: GithubWrite[]
  person(login: string, options?: { bot?: boolean }): number
  organisation(login: string, has?: GithubOrganisation): void
  /** `owner/name`; answers its id. */
  repository(path: string, people: Record<string, GithubRole>, options?: { issues?: boolean }): string
  has(path: string): boolean
  role(path: string, login: string, role: GithubRole | null): void
  token(value: string, token: { person: string; issues?: 'read' | 'write' | 'none'; scopes?: string[]; repositories?: string[]; sso?: boolean }): void
  /** Answers its number. */
  add(path: string, issue: AddGithubIssue): number
  /** Many in one call, a minute apart. */
  fill(path: string, count: number, text?: (index: number) => string): void
  /** A pull request, which takes a number. */
  pull(path: string, title: string): number
  change(path: string, number: number, change: ChangeGithubIssue): void
  block(path: string, number: number, blocks: number | string): void
  /** Of an issue or a pull request, about which GitHub sends the same message. Answers its id. */
  comment(path: string, number: number, comment: { body: string; by?: string; at?: number }): number
  changeComment(path: string, number: number, comment: number, body: string): void
  remove(path: string, number: number): void
  /** To another repository of the owner, where it gets another number: the answer. */
  transfer(path: string, number: number, to: string): number
  view(path: string, number: number): GithubIssueView
  hook(path: string, hook: { url: string; secret: string; form?: boolean }): void
  /** The messages that wait, and none after that. */
  messages(): GithubMessage[]
}

export function createFakeGithubIssues(options: { address?: string; age?: GithubAge; now?: () => number } = {}): FakeGithubIssues {
  const address = options.address ?? 'https://github.com'
  const now = options.now ?? Date.now
  const cloud = new URL(address).hostname === 'github.com'
  const host = cloud ? 'api.github.com' : new URL(address).host
  const rest = cloud ? '' : '/api/v3'
  const schema: GraphQLSchema = schemaOf('github-issues.graphql', WITHOUT[options.age ?? 'statuses'])
  const age = options.age ?? 'statuses'

  const people = new Map<string, Person>()
  const owners = new Map<string, Owner>()
  const repos = new Map<string, Repo>()
  const tokens = new Map<string, Token>()
  const writes: GithubWrite[] = []
  let waiting: GithubMessage[] = []
  let ids = 1_000

  const person = (login: string, bot = false): Person => {
    const known = people.get(login.toLowerCase()) ?? { id: ++ids, login, bot }
    people.set(login.toLowerCase(), known)
    return known
  }
  const repoAt = (path: string): Repo => {
    const repo = repos.get(path.toLowerCase())
    if (!repo) throw new Error(`there is no repository ${path}`)
    return repo
  }
  const pathOf = (repo: Repo) => `${repo.owner.login}/${repo.name}`
  const issueAt = (path: string, number: number): Issue => {
    const issue = repoAt(path).issues.find((i) => i.number === number && !i.pull)
    if (!issue) throw new Error(`there is no issue ${path}#${number}`)
    return issue
  }
  /** `12`, or `other#12` of the same owner, or `owner/other#12`. */
  const issueNamed = (repo: Repo, ref: number | string): Issue => {
    const [place, number] = typeof ref === 'number' ? [pathOf(repo), ref] : [ref.split('#')[0]!, Number(ref.split('#')[1])]
    return issueAt(place.includes('/') ? place : `${repo.owner.login}/${place}`, number)
  }
  const roleOf = (repo: Repo, who: Person): GithubRole | null => repo.people.get(who.login.toLowerCase()) ?? null
  const mayTriage = (repo: Repo, who: Person) => ROLES.indexOf(roleOf(repo, who) ?? 'READ') >= ROLES.indexOf('TRIAGE')
  const childrenOf = (issue: Issue) => [...repos.values()].flatMap((r) => r.issues).filter((i) => i.parent === issue)

  // ── changes ────────────────────────────────────────────────────────────────

  function tell(event: string, repo: Repo, payload: object): void {
    for (const hook of repo.hooks) {
      const json = JSON.stringify({ ...payload, repository: { id: 1, name: repo.name, full_name: pathOf(repo) }, organization: { login: repo.owner.login }, sender: { login: 'somebody' } })
      const body = hook.form ? new URLSearchParams({ payload: json }).toString() : json
      waiting.push({ url: hook.url, headers: { 'content-type': hook.form ? 'application/x-www-form-urlencoded' : 'application/json', 'x-github-event': event, 'x-hub-signature-256': `sha256=${createHmac('sha256', hook.secret).update(body).digest('hex')}`, 'user-agent': 'GitHub-Hookshot/made-up' }, body })
    }
  }
  const told = (issue: Issue) => ({ id: issue.id, number: issue.number, title: issue.title, state: issue.state, html_url: `${address}/${pathOf(issue.repo)}/issues/${issue.number}`, ...(issue.pull ? { pull_request: {} } : {}) })
  function changed(issue: Issue, action: string): void {
    issue.updatedAt = Math.max(now(), issue.updatedAt)
    tell('issues', issue.repo, { action, issue: told(issue) })
  }
  function close(issue: Issue, reason: Reason | null): void {
    const state = reason === null ? 'open' : 'closed'
    if (issue.state === state) return
    issue.events.push(reason === null ? { __typename: 'ReopenedEvent', at: now() } : { __typename: 'ClosedEvent', at: now(), stateReason: reason.toUpperCase() })
    Object.assign(issue, { state, reason, closedAt: reason === null ? null : now() })
    if (issue.repo.owner.statuses.length > 0) issue.status = issue.repo.owner.statuses.find((s) => (reason === null ? !CLOSES.has(s.category) : s.category === reason))?.name ?? issue.status
  }
  function setStatus(issue: Issue, name: string): boolean {
    const status = issue.repo.owner.statuses.find((s) => s.name.toLowerCase() === name.toLowerCase())
    if (!status) return false
    close(issue, CLOSES.has(status.category) ? (status.category as Reason) : null)
    issue.status = status.name
    return true
  }
  function setType(issue: Issue, name: string | null): void {
    if (issue.type === name) return
    const typed = (value: string | null) => (value === null ? null : { id: `IT_${value}`, name: value, isEnabled: true })
    if (issue.type === null) issue.events.push({ __typename: 'IssueTypeAddedEvent', at: now(), issueType: typed(name) })
    else if (name === null) issue.events.push({ __typename: 'IssueTypeRemovedEvent', at: now(), issueType: typed(issue.type) })
    else issue.events.push({ __typename: 'IssueTypeChangedEvent', at: now(), prevIssueType: typed(issue.type), issueType: typed(name) })
    issue.type = name
  }
  function set(issue: Issue, change: ChangeGithubIssue): void {
    if (change.title !== undefined) issue.title = change.title
    if (change.body !== undefined) issue.body = change.body
    if (change.labels !== undefined) issue.labels = [...change.labels]
    for (const label of issue.labels) issue.repo.labels.add(label)
    if (change.assignee !== undefined) issue.assignee = change.assignee === null ? null : person(change.assignee)
    if (change.milestone !== undefined) issue.milestone = change.milestone
    if (change.fields !== undefined) issue.fields = { ...issue.fields, ...change.fields }
    if (change.type !== undefined) setType(issue, change.type)
    if (change.status !== undefined && !setStatus(issue, change.status)) throw new Error(`there is no status ${change.status}`)
    if (change.closed !== undefined) close(issue, change.closed)
    if (change.parent !== undefined) {
      issue.parent = change.parent === null ? null : issueNamed(issue.repo, change.parent)
      if (issue.parent) tell('sub_issues', issue.repo, { action: 'parent_issue_added', sub_issue: told(issue), parent_issue: told(issue.parent) })
    }
  }
  function make(repo: Repo, by: Person, at: number, pull = false): Issue {
    const issue: Issue = {
      id: 9_000_000 + ++ids, repo, number: repo.next++, pull, title: '', body: '', state: 'open', reason: null, status: repo.owner.statuses.find((s) => !CLOSES.has(s.category))?.name ?? null, type: null, parent: null, blocks: [], labels: [], assignee: null,
      milestone: null, fields: {}, by, createdAt: at, updatedAt: at, closedAt: null, comments: [], events: [],
    }
    repo.issues.push(issue)
    return issue
  }
  function say(issue: Issue, body: string, by: Person, at: number): Comment {
    const comment = { id: 70_000_000 + ++ids, body, by, createdAt: at, updatedAt: at }
    issue.comments.push(comment)
    issue.updatedAt = Math.max(issue.updatedAt, at)
    tell('issue_comment', issue.repo, { action: 'created', issue: told(issue), comment: { id: comment.id, body } })
    return comment
  }

  // ── questions ──────────────────────────────────────────────────────────────

  const actor = (who: Person) => ({ __typename: who.bot ? 'Bot' : 'User', id: `U_${who.id}`, databaseId: who.id, login: who.login })
  const fieldNode = (f: GithubField, n: number) => ({ __typename: `IssueField${f.kind}`, id: `IFS_${f.name.replaceAll(' ', '')}`, name: f.name, fullDatabaseId: String(501 + n), options: f.options?.map((name) => ({ id: `IFSO_${name}`, name })) })
  const statusNode = (owner: Owner, name: string | null) => {
    const status = owner.statuses.find((s) => s.name === name)
    return status ? { id: `PS_${status.name.replaceAll(' ', '')}`, name: status.name, category: { key: status.category, state: CLOSES.has(status.category) ? 'CLOSED' : 'OPEN', stateReason: CLOSES.has(status.category) ? status.category.toUpperCase() : null } } : null
  }
  const ofToken = (repo: Repo, token: Token) => roleOf(repo, token.person) !== null && (token.repositories?.includes(repo.name) ?? true)
  function issueNode(issue: Issue, token: Token): Record<string, unknown> {
    const shown = (others: Issue[]) => others.filter((i) => ofToken(i.repo, token)).map((i) => issueNode(i, token))
    return {
      id: `I_${issue.id}`, number: issue.number, title: issue.title, body: issue.body, state: issue.state.toUpperCase(),
      stateReason: () => issue.reason?.toUpperCase() ?? null,
      createdAt: stamp(issue.createdAt), updatedAt: stamp(issue.updatedAt), closedAt: issue.closedAt === null ? null : stamp(issue.closedAt), author: actor(issue.by),
      assignees: (a: object) => pageOf(issue.assignee ? [actor(issue.assignee)] : [], a),
      labels: (a: object) => pageOf(issue.labels.map((name) => ({ id: `LA_${name}`, name })), a),
      milestone: issue.milestone === null ? null : { id: 'MI_1', title: issue.milestone },
      timelineItems: ({ itemTypes, ...a }: { itemTypes: string[] }) => pageOf(issue.events.filter((e) => itemTypes.includes(e.__typename.replace(/(?<=[a-z])(?=[A-Z])/g, '_').toUpperCase())).map((e, n) => ({ ...e, id: `E_${n}`, createdAt: stamp(e.at) })), a),
      comments: (a: object) => pageOf(issue.comments.map((c) => ({ id: `IC_${c.id}`, databaseId: c.id, fullDatabaseId: String(c.id), body: c.body, createdAt: stamp(c.createdAt), updatedAt: stamp(c.updatedAt), author: actor(c.by) })), a),
      issueType: issue.type === null ? null : { id: `IT_${issue.type}`, name: issue.type, isEnabled: true },
      parent: () => (issue.parent && ofToken(issue.parent.repo, token) ? issueNode(issue.parent, token) : null),
      repository: () => repoNode(issue.repo, token),
      subIssuesSummary: () => ({ total: childrenOf(issue).length }),
      status: statusNode(issue.repo.owner, issue.status),
      blocking: (a: object) => pageOf(shown(issue.blocks), a),
      blockedBy: (a: object) => pageOf(shown([...repos.values()].flatMap((r) => r.issues).filter((i) => i.blocks.includes(issue))), a),
      issueFieldValues: (a: object) => pageOf(issue.repo.owner.fields.flatMap((f, n) => {
        const value = issue.fields[f.name]
        if (value === undefined) return []
        const said = f.kind === 'SingleSelect' ? { name: value } : f.kind === 'MultiSelect' ? { options: (value as string[]).map((name) => ({ id: `IFSO_${name}`, name })) } : { value }
        return [{ __typename: `IssueField${f.kind}Value`, id: `V_${issue.id}_${n}`, field: fieldNode(f, n), ...said }]
      }), a),
    }
  }
  function repoNode(repo: Repo, token: Token): Record<string, unknown> {
    const issues = () => {
      if (token.issues === 'none') throw refusal('FORBIDDEN', 'Resource not accessible by personal access token')
      return repo.issues.filter((i) => !i.pull)
    }
    return {
      __typename: 'Repository', id: repo.id, name: repo.name, hasIssuesEnabled: repo.hasIssues, viewerPermission: roleOf(repo, token.person),
      owner: { __typename: repo.owner.organisation ? 'Organization' : 'User', id: `O_${repo.owner.login}`, login: repo.owner.login },
      issues: ({ filterBy, ...a }: { filterBy?: { since?: string | null } }) => {
        const since = filterBy?.since ? Date.parse(filterBy.since) : Number.NEGATIVE_INFINITY
        return pageOf(issues().filter((i) => i.updatedAt >= since).map((i) => issueNode(i, token)), a)
      },
      issue: ({ number }: { number: number }) => {
        const issue = issues().find((i) => i.number === number)
        if (!issue) throw refusal('NOT_FOUND', `Could not resolve to an Issue with the number of ${number}.`)
        return issueNode(issue, token)
      },
      issueTypes: (a: object) => (repo.owner.types.length === 0 ? null : pageOf(repo.owner.types.map((name) => ({ id: `IT_${name}`, name, isEnabled: true })), a)),
      planningStatuses: (a: object) => pageOf(repo.owner.statuses.map((s) => statusNode(repo.owner, s.name)), a),
      issueFields: (a: object) => pageOf(repo.owner.fields.map(fieldNode), a),
    }
  }
  const rootFor = (token: Token): Resolvers => {
    const named = (path: string) => {
      const repo = repos.get(path.toLowerCase())
      return repo && ofToken(repo, token) ? repo : null
    }
    return {
      node: ({ id }: { id: string }) => {
        const repo = [...repos.values()].find((r) => r.id === id)
        if (!repo || !ofToken(repo, token)) throw refusal('NOT_FOUND', `Could not resolve to a node with the global id of '${id}'`)
        return repoNode(repo, token)
      },
      repository: ({ owner, name }: { owner: string; name: string }) => {
        const repo = named(`${owner}/${name}`)
        if (!repo) throw refusal('NOT_FOUND', `Could not resolve to a Repository with the name '${owner}/${name}'.`)
        return repoNode(repo, token)
      },
      repositoryOwner: ({ login }: { login: string }) => {
        const owner = owners.get(login.toLowerCase())
        return owner ? { __typename: owner.organisation ? 'Organization' : 'User', id: `O_${owner.login}`, login: owner.login, repositories: (a: object) => pageOf([...repos.values()].filter((r) => r.owner === owner && ofToken(r, token)).sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1)).map((r) => repoNode(r, token)), a) } : null
      },
    }
  }

  // ── REST ───────────────────────────────────────────────────────────────────

  const DOCS = 'https://docs.github.com/rest'
  const problem = (status: number, message: string, errors?: unknown[]): SourceAnswer => ({ status, body: { message, ...(errors ? { errors } : {}), documentation_url: DOCS, status: String(status) } })
  const api = `https://${host}${rest}`
  const issueBody = (i: Issue) => ({
    id: i.id, node_id: `I_${i.id}`, url: `${api}/repos/${pathOf(i.repo)}/issues/${i.number}`, html_url: `${address}/${pathOf(i.repo)}/issues/${i.number}`, number: i.number, state: i.state, state_reason: i.reason, title: i.title, body: i.body,
    user: { id: i.by.id, login: i.by.login }, labels: i.labels.map((name) => ({ id: 1, name })), assignees: i.assignee ? [{ id: i.assignee.id, login: i.assignee.login }] : [], comments: i.comments.length, created_at: stamp(i.createdAt), updated_at: stamp(i.updatedAt), closed_at: i.closedAt === null ? null : stamp(i.closedAt),
    ...(age === 'plain' ? {} : { type: i.type === null ? null : { id: 1, name: i.type } }),
    // a server that does not know the field leaves it out
    ...(age === 'statuses' ? { status: i.status === null ? null : { id: 1, name: i.status, category: i.repo.owner.statuses.find((s) => s.name === i.status)!.category }, ...(i.parent ? { parent_issue_url: `${api}/repos/${pathOf(i.parent.repo)}/issues/${i.parent.number}` } : {}) } : {}),
  })
  const fieldBy = (repo: Repo, id: unknown) => repo.owner.fields[Number(id) - 501]

  function changeByCall(method: string, path: string, body: Record<string, unknown>, token: Token): SourceAnswer {
    const [, owner = '', name = '', tail = ''] = /^\/repos\/([^/]+)\/([^/]+)\/issues(.*)$/.exec(path) ?? []
    const repo = repos.get(`${decodeURIComponent(owner)}/${decodeURIComponent(name)}`.toLowerCase())
    if (!repo || !ofToken(repo, token)) return problem(404, 'Not Found')
    if (!repo.hasIssues) return problem(410, 'Issues are disabled for this repo')
    const [, number, part, more] = /^\/(\d+)(?:\/([a-z_-]+)(?:\/(\d+))?)?$/.exec(tail) ?? []
    const issue = number === undefined ? null : repo.issues.find((i) => i.number === Number(number))
    if (tail !== '' && !issue) return problem(404, 'Not Found')
    if (method === 'GET') return token.issues === 'none' ? problem(403, 'Resource not accessible by personal access token') : { status: 200, body: issueBody(issue!) }
    if (token.scopes ? !token.scopes.includes('repo') : token.issues !== 'write') return problem(403, 'Resource not accessible by personal access token')
    const who = token.person
    const may = mayTriage(repo, who)
    const wrote = (at: Issue, what: GithubWrite['what'], said: string) => writes.push({ issue: `${pathOf(repo)}#${at.number}`, what, said, by: who.login })

    if (part === 'comments' && method === 'POST') {
      if (typeof body.body !== 'string' || body.body === '') return problem(422, 'Validation Failed', [{ resource: 'IssueComment', code: 'missing_field', field: 'body' }])
      const comment = say(issue!, body.body, who, now())
      wrote(issue!, 'comment', body.body)
      return { status: 201, body: { id: comment.id, body: comment.body, user: { id: who.id, login: who.login }, created_at: stamp(comment.createdAt), updated_at: stamp(comment.updatedAt) } }
    }
    if (part === 'issue-field-values' && age === 'statuses') {
      if (!may) return problem(403, 'You must have push access to the repository to set issue field values.')
      const all = method === 'DELETE' ? [{ field_id: more, value: undefined }] : (body.issue_field_values as Array<{ field_id: number; value: string | number }>)
      for (const { field_id, value } of all) {
        const field = fieldBy(repo, field_id)
        if (!field || (method === 'DELETE' && issue!.fields[field.name] === undefined)) return problem(404, 'Not Found')
        if (field.options && value !== undefined && !field.options.includes(String(value))) return problem(422, 'Validation Failed', [`${String(value)} is not an option of ${field.name}`])
        if (value === undefined) delete issue!.fields[field.name]
        else issue!.fields[field.name] = value
        wrote(issue!, 'field', `${field.name}=${value ?? ''}`)
      }
      changed(issue!, 'field_added')
      return method === 'DELETE' ? { status: 204 } : { status: 200, body: [] }
    }
    if (part === 'sub_issues' && method === 'POST' && age !== 'plain') {
      const child = [...repos.values()].flatMap((r) => r.issues).find((i) => i.id === body.sub_issue_id)
      if (!child) return problem(404, 'Not Found')
      if (child.parent) return problem(422, 'Issue may only have one parent')
      set(child, { parent: `${pathOf(repo)}#${issue!.number}` })
      wrote(child, 'nest', `${pathOf(repo)}#${issue!.number}`)
      return { status: 201, body: issueBody(issue!) }
    }
    if (part !== undefined) return problem(404, 'Not Found')

    const labels = Array.isArray(body.labels) ? body.labels.map(String) : undefined
    const assignees = Array.isArray(body.assignees) ? body.assignees.map(String) : undefined
    if (method === 'POST' && (typeof body.title !== 'string' || body.title.trim() === '')) return problem(422, 'Invalid request.\n\n"title" wasn\'t supplied.')
    if (typeof body.title === 'string' && body.title.length > 256) return problem(422, 'Validation Failed', [{ resource: 'Issue', code: 'custom', field: 'title', message: 'title is too long (maximum is 256 characters)' }])
    const long = labels?.find((l) => l.length > 50)
    if (may && long !== undefined) return problem(422, 'Validation Failed', [{ resource: 'Label', code: 'custom', field: 'name', message: 'name is too long (maximum is 50 characters)' }])
    if (method === 'PATCH' && !may && issue!.by !== who) return problem(403, 'Must have admin rights to Repository.')
    if (method === 'POST' && typeof body.type === 'string' && may && !repo.owner.types.includes(body.type)) return problem(422, 'Validation Failed', [{ resource: 'Issue', code: 'invalid', field: 'type' }])
    const above = typeof body.parent_issue_id === 'number' && age === 'statuses' ? [...repos.values()].flatMap((r) => r.issues).find((i) => i.id === body.parent_issue_id) : null
    const at = issue ?? make(repo, who, now())
    const assignee = assignees?.map((a) => people.get(a.toLowerCase())).find((p) => p && roleOf(repo, p))
    set(at, {
      ...(typeof body.title === 'string' ? { title: body.title } : {}), ...(typeof body.body === 'string' ? { body: body.body } : {}),
      // left out without a word when the account may not set them
      ...(labels && may ? { labels } : {}), ...(assignees && may ? { assignee: assignee?.login ?? null } : {}), ...(typeof body.type === 'string' && may && age !== 'plain' ? { type: body.type } : {}), ...(above ? { parent: `${pathOf(above.repo)}#${above.number}` } : {}),
    })
    if (typeof body.status === 'string' && age === 'statuses' && !setStatus(at, body.status)) return problem(422, 'Validation Failed', [{ resource: 'Issue', code: 'invalid', field: 'status' }])
    // the reason of an issue that is closed already stays as it is
    if (body.state === 'closed') close(at, (body.state_reason as Reason | undefined) ?? 'completed')
    if (body.state === 'open') close(at, null)
    changed(at, issue ? 'edited' : 'opened')
    wrote(at, issue ? 'edit' : 'create', Object.keys(body).join(', '))
    return { status: issue ? 200 : 201, body: issueBody(at) }
  }

  async function handle(request: SourceRequest): Promise<SourceAnswer> {
    const given = /^(?:bearer|token) (.+)$/i.exec(request.headers.authorization ?? '')?.[1]
    const token = given === undefined ? undefined : tokens.get(given)
    if (!token) return problem(401, 'Bad credentials')
    const headers: Record<string, string> = { 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '4999', 'x-ratelimit-reset': String(Math.floor(now() / 1000) + 3600), ...(token.scopes ? { 'x-oauth-scopes': token.scopes.join(', ') } : {}) }
    if (token.sso) return { ...problem(403, 'Resource protected by organization SAML enforcement. You must grant your Personal Access token access to this organization.'), headers: { ...headers, 'x-github-sso': `required; url=${address}/orgs/contoso/sso` } }
    const path = request.url.pathname
    if (path === (cloud ? '/graphql' : '/api/graphql')) return { ...(await answerGraphql(schema, request.body, rootFor(token))), headers }
    const below = path.startsWith(rest) ? path.slice(rest.length) : ''
    if (below === '/rate_limit') return { status: 200, headers, body: { resources: {}, rate: { limit: 5000, remaining: 4999, reset: 0, used: 1 } } }
    if (below === '/user') return { status: 200, headers, body: { id: token.person.id, login: token.person.login, email: token.person.bot ? null : `${token.person.login}@fabrikam.test` } }
    const user = /^\/user\/(\d+)$/.exec(below)?.[1]
    if (user) {
      const found = [...people.values()].find((p) => String(p.id) === user)
      return found ? { status: 200, headers, body: { id: found.id, login: found.login } } : problem(404, 'Not Found')
    }
    if (!below.startsWith('/repos/')) return problem(404, 'Not Found')
    const body = request.body.length === 0 ? {} : (JSON.parse(new TextDecoder().decode(request.body)) as Record<string, unknown>)
    return { headers, ...changeByCall(request.method, below, body, token) }
  }

  return {
    address, writes,
    answersFor: (asked, path) => asked === host && (cloud || path === undefined || path.startsWith('/api/')),
    handle,
    failure: (status) => ({ ...problem(status, status === 403 || status === 429 ? 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.' : 'Server Error') }),
    person: (login, o = {}) => person(login, o.bot).id,
    organisation: (login, has = {}) => void owners.set(login.toLowerCase(), { login, organisation: true, types: has.types ?? [], statuses: has.statuses ?? [], fields: has.fields ?? [] }),
    repository(path, roles, o = {}) {
      const [login, name] = path.split('/') as [string, string]
      const owner = owners.get(login.toLowerCase()) ?? { login, organisation: false, types: [], statuses: [], fields: [] }
      owners.set(login.toLowerCase(), owner)
      const id = `R_kgDO${String(++ids).padStart(6, '0')}`
      for (const who of Object.keys(roles)) person(who)
      repos.set(path.toLowerCase(), { id, owner, name, hasIssues: o.issues ?? true, people: new Map(Object.entries(roles).map(([who, role]) => [who.toLowerCase(), role])), issues: [], labels: new Set(), next: 1, hooks: [] })
      return id
    },
    has: (path) => repos.has(path.toLowerCase()),
    role(path, login, role) {
      if (role === null) repoAt(path).people.delete(login.toLowerCase())
      else repoAt(path).people.set(person(login).login.toLowerCase(), role)
    },
    token: (value, t) => void tokens.set(value, { person: person(t.person), issues: t.issues ?? 'read', scopes: t.scopes ?? null, repositories: t.repositories ?? null, sso: t.sso ?? false }),
    add(path, { at = now(), closed, by = 'octavia', ...rest }) {
      const issue = make(repoAt(path), person(by), at)
      set(issue, rest)
      if (closed) close(issue, closed)
      changed(issue, 'opened')
      issue.updatedAt = at
      return issue.number
    },
    fill(path, count, text = (n) => `Issue ${n}`) {
      const repo = repoAt(path)
      const by = person('octavia')
      for (let n = 1; n <= count; n++) make(repo, by, now() - (count - n) * 60_000).title = text(n)
    },
    pull(path, title) {
      const pull = make(repoAt(path), person('octavia'), now(), true)
      pull.title = title
      return pull.number
    },
    change(path, number, change) {
      const issue = issueAt(path, number)
      set(issue, change)
      changed(issue, 'edited')
    },
    block(path, number, blocks) {
      const issue = issueAt(path, number)
      issue.blocks.push(issueNamed(issue.repo, blocks))
      changed(issue, 'edited')
    },
    comment: (path, number, { body, by = 'octavia', at = now() }) => say(repoAt(path).issues.find((i) => i.number === number)!, body, person(by), at).id,
    changeComment(path, number, id, body) {
      const issue = issueAt(path, number)
      Object.assign(issue.comments.find((c) => c.id === id)!, { body, updatedAt: now() })
      issue.updatedAt = now()
      tell('issue_comment', issue.repo, { action: 'edited', issue: told(issue), comment: { id, body } })
    },
    remove(path, number) {
      const repo = repoAt(path)
      const issue = issueAt(path, number)
      repo.issues = repo.issues.filter((i) => i !== issue)
      for (const child of childrenOf(issue)) child.parent = null
      tell('issues', repo, { action: 'deleted', issue: told(issue) })
    },
    transfer(path, number, to) {
      const [issue, repo] = [issueAt(path, number), repoAt(to)]
      issue.repo.issues = issue.repo.issues.filter((i) => i !== issue)
      tell('issues', issue.repo, { action: 'transferred', issue: told(issue) })
      Object.assign(issue, { repo, number: repo.next++ })
      repo.issues.push(issue)
      return issue.number
    },
    view(path, number) {
      const i = issueAt(path, number)
      return { number: i.number, title: i.title, body: i.body, state: i.reason ?? 'open', status: i.status, type: i.type, parent: i.parent ? `${i.parent.repo.name}#${i.parent.number}` : null, labels: [...i.labels], assignee: i.assignee?.login ?? null, fields: { ...i.fields }, comments: i.comments.map((c) => c.body) }
    },
    hook: (path, { url, secret, form = false }) => void repoAt(path).hooks.push({ url, secret, form }),
    messages() {
      const all = waiting
      waiting = []
      return all
    },
  }
}
