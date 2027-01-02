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
 * - **The rest of GitHub** (`fake-github-more.ts`) is there for agents: lists, the search, labels, files, pull requests and checks.
 *
 * Read on 27 and 28 December 2026: https://docs.github.com/en/graphql/reference, https://docs.github.com/en/rest/issues and
 * https://docs.github.com/en/webhooks/webhook-events-and-payloads. It was not compared with a real one.
 */
import { writtenInPlace } from '../../../../infra/dev/exchanges.ts'
import { createHmac, randomUUID } from 'node:crypto'
import type { GraphQLSchema } from 'graphql'
import { type GithubCode, type GithubMore, moreOfGithub } from './fake-github-more.ts'
import { answerGraphql, pageOf, refusal, schemaOf, type Resolvers } from './graphql-source.ts'
import type { SourceAnswer, SourceFake, SourceRequest } from './source-server.ts'

/**
 * How much it knows. `statuses`: all of it, as github.com does. A version of GitHub Enterprise Server knows no statuses, and the older it is, the less.
 * `nesting` and `plain` are servers from before 3.19.
 */
export type GithubAge = 'statuses' | '3.23' | '3.22' | '3.21' | '3.19' | 'nesting' | 'plain'
const WITH_FIELDS: readonly GithubAge[] = ['statuses', '3.23', '3.22']
export type GithubRole = 'READ' | 'TRIAGE' | 'WRITE' | 'MAINTAIN' | 'ADMIN'
type Category = 'backlog' | 'planned' | 'started' | 'completed' | 'not_planned' | 'duplicate'
type Reason = 'completed' | 'not_planned' | 'duplicate'

/** What each older server does not have (graphql-source.ts). */
const NO_FIELD_EVENTS = [
  'IssueFieldAddedEvent', 'IssueFieldChangedEvent', 'IssueFieldRemovedEvent',
  'IssueTimelineItemsItemType.ISSUE_FIELD_ADDED_EVENT', 'IssueTimelineItemsItemType.ISSUE_FIELD_CHANGED_EVENT', 'IssueTimelineItemsItemType.ISSUE_FIELD_REMOVED_EVENT',
]
const NO_FIELDS = ['Issue.issueFieldValues', 'Repository.issueFields', 'Mutation.deleteIssueFieldValue', ...NO_FIELD_EVENTS]
const NO_STATUSES = ['Issue.status', 'Issue.blocking', 'Issue.blockedBy', 'Repository.planningStatuses', ...NO_FIELDS]
/** Held against the published schemas of the versions (https://docs.github.com/en/enterprise-server@3.23/graphql/overview/public-schema) on 30 December 2026. */
const NO_STATUS = ['Issue.status', 'Repository.planningStatuses']
const WITHOUT: Readonly<Record<GithubAge, readonly string[]>> = {
  statuses: [],
  '3.23': NO_STATUS,
  '3.22': [...NO_STATUS, 'IssueFieldAddedEvent.options', 'IssueFieldChangedEvent.previousOptions', 'IssueFieldChangedEvent.newOptions', 'IssueFieldRemovedEvent.options'],
  '3.21': [...NO_STATUS, ...NO_FIELD_EVENTS, 'IssueFieldMultiSelect', ...['Common', 'Date', 'Number', 'SingleSelect', 'Text'].map((one) => `IssueField${one}.fullDatabaseId`)],
  '3.19': [...NO_STATUS, ...NO_FIELDS, 'ProjectV2.items(query)'],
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
  /** They look after every repository that somebody makes there. */
  owners?: string[]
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
  type?: string | null
  /** Its number, or `repository#number` for one of another repository. */
  parent?: number | string
  labels?: string[]
  assignee?: string | null
  /** In place of `assignee`, for more than one. */
  assignees?: string[]
  milestone?: string | null
  /** Values by the name of the field. */
  fields?: Record<string, string | number | string[] | null>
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
  /** `acme/shop#2`, `acme/shop:docs/start.md` or `acme/shop@agent/new-price`. */
  issue: string
  what: 'create' | 'edit' | 'comment' | 'field' | 'nest' | 'uncomment' | 'file' | 'branch' | 'commit' | 'pull' | 'review' | 'remark' | 'release' | 'run' | 'repository' | 'discussion' | 'project'
  said: string
  by: string
}
export interface GithubMessage {
  url: string
  headers: Record<string, string>
  body: string
}

export interface GithubPerson {
  id: number
  login: string
  bot: boolean
  /** As they show it on their page. */
  name: string | null
}
export interface GithubComment {
  id: number
  body: string
  by: GithubPerson
  createdAt: number
  updatedAt: number
}
export interface GithubIssue {
  id: number
  repo: GithubRepo
  number: number
  pull: boolean
  title: string
  body: string
  state: 'open' | 'closed'
  reason: Reason | null
  status: string | null
  type: string | null
  parent: GithubIssue | null
  blocks: GithubIssue[]
  labels: string[]
  assignees: GithubPerson[]
  milestone: string | null
  fields: Record<string, string | number | string[]>
  by: GithubPerson
  createdAt: number
  updatedAt: number
  closedAt: number | null
  comments: GithubComment[]
  events: Array<{ __typename: string; id: string; at: number; by: GithubPerson; [field: string]: unknown }>
  /** When its text was written anew, and by whom. */
  edits: Array<{ id: string; at: number; by: GithubPerson }>
  isMade: boolean
}
export interface GithubRepo {
  id: string
  owner: GithubOwner
  name: string
  hasIssues: boolean
  people: Map<string, GithubRole>
  /** In the order in which they were made. */
  issues: GithubIssue[]
  labels: Set<string>
  milestones: Array<{ number: number; title: string }>
  next: number
  hooks: Array<{ url: string; secret: string; form: boolean }>
  code: GithubCode
}
export interface GithubOwner {
  login: string
  organisation: boolean
  owners: string[]
  types: string[]
  statuses: Array<{ name: string; category: Category }>
  fields: GithubField[]
}
export interface GithubToken {
  person: GithubPerson
  issues: 'read' | 'write' | 'none'
  scopes: string[] | null
  repositories: string[] | null
  sso: boolean
  /** What a fine-grained token may do beside the issues. */
  contents: 'read' | 'write' | 'none'
  pulls: 'read' | 'write' | 'none'
  checks: 'read' | 'none'
  actions: 'read' | 'write' | 'none'
  administration: 'read' | 'write' | 'none'
  discussions: 'read' | 'write' | 'none'
  projects: 'read' | 'write' | 'none'
  /** Of a GitHub App that is installed: it is nobody. */
  isInstalled: boolean
}

const MOST_OF_A_TEXT = 65_536
const ROLES: readonly GithubRole[] = ['READ', 'TRIAGE', 'WRITE', 'MAINTAIN', 'ADMIN']
const CLOSES: ReadonlySet<Category> = new Set(['completed', 'not_planned', 'duplicate'])
const stamp = (at: number) => new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z')

export interface FakeGithubIssues extends SourceFake {
  readonly address: string
  /** Every change that came by a call, in order. */
  readonly writes: GithubWrite[]
  person(login: string, options?: { bot?: boolean; name?: string }): number
  organisation(login: string, has?: GithubOrganisation): void
  /** `acme/reviewers`: a team of an organisation. */
  team(path: string): void
  /** `owner/name`; answers its id. */
  repository(path: string, people: Record<string, GithubRole>, options?: { issues?: boolean }): string
  has(path: string): boolean
  /** Every repository, also one that a call has made, as `owner/name`. */
  repositories(): string[]
  /** How a repository is called now, by a name that it has or had. */
  nameNow(path: string): string
  /** Somebody gives it another name. GitHub leads from the old one to the new one. */
  rename(path: string, name: string): void
  role(path: string, login: string, role: GithubRole | null): void
  token(value: string, token: { person: string; issues?: 'read' | 'write' | 'none'; contents?: 'read' | 'write' | 'none'; pulls?: 'read' | 'write' | 'none'; checks?: 'read' | 'none'; actions?: 'read' | 'write' | 'none'; administration?: 'read' | 'write' | 'none'; discussions?: 'read' | 'write' | 'none'; projects?: 'read' | 'write' | 'none'; scopes?: string[]; repositories?: string[]; sso?: boolean; isInstalled?: boolean }): void
  revoke(value: string): void
  /** Answers its number. */
  add(path: string, issue: AddGithubIssue): number
  /** Many in one call, a minute apart. */
  fill(path: string, count: number, text?: (index: number) => string): void
  /** A pull request, which takes a number. */
  pull(path: string, title: string): number
  /** `by`: who does it, for its history and its message. */
  change(path: string, number: number, change: ChangeGithubIssue, by?: string): void
  block(path: string, number: number, blocks: number | string): void
  /** Of an issue or a pull request, about which GitHub sends the same message. Answers its id. */
  comment(path: string, number: number, comment: { body: string; by?: string; at?: number }): number
  changeComment(path: string, number: number, comment: number, body: string): void
  remove(path: string, number: number): void
  /** To another repository of the owner, where it gets another number: the answer. */
  transfer(path: string, number: number, to: string): number
  view(path: string, number: number): GithubIssueView
  /** The issues and pull requests of a repository with all that somebody can see of them, in the order of their numbers. */
  all(path: string): Array<Omit<GithubIssueView, 'state' | 'assignee' | 'comments'> & { isPull: boolean; state: 'open' | 'closed'; reason: Reason | null; assignees: string[]; milestone: string | null; by: string; comments: Array<{ id: number; by: string; body: string }> }>
  /** Which ones it has: milestones by their titles, labels by their names. */
  labels(path: string, has: { labels?: string[]; milestones?: string[] }): void
  /** From now on this token of the app may do more, or less. */
  allow(value: string, may: Partial<Pick<GithubToken, 'issues' | 'contents' | 'pulls' | 'checks' | 'actions' | 'administration' | 'discussions' | 'projects'>>): void
  hook(path: string, hook: { url: string; secret: string; form?: boolean }): void
  /** Every webhook of the repository is gone. */
  unhook(path: string): void
  /** The messages that wait, and none after that. */
  messages(): GithubMessage[]
  /** Its files, pull requests and checks. */
  readonly more: GithubMore
}

export interface GithubStoreHosts {
  files: string
  logs: string
}
export interface GithubOptions {
  address?: string
  stores?: GithubStoreHosts
  age?: GithubAge
  now?: () => number
  /** Each change makes the message that GitHub has for it, such as `labeled`, with the whole issue in it. Without it, they are all called `edited`. */
  wholeMessages?: boolean
  /** So long the search does not know yet what is new. */
  searchBehindMs?: number
}
/** What the rest of GitHub (`fake-github-more.ts`) needs of the issues. */
export interface GithubInside {
  address: string
  api: string
  /** Null: github.com. Otherwise a server of a company, of this age. */
  own: GithubAge | null
  stores: GithubStoreHosts
  now(): number
  people: ReadonlyMap<string, GithubPerson>
  repos: Map<string, GithubRepo>
  /** `acme/reviewers`, in small letters. */
  teams: ReadonlySet<string>
  /** Also under a name that it had before. */
  found(path: string): GithubRepo | undefined
  person(login: string): GithubPerson
  repoAt(path: string): GithubRepo
  pathOf(repo: GithubRepo): string
  roleOf(repo: GithubRepo, who: GithubPerson): GithubRole | null
  mayTriage(repo: GithubRepo, who: GithubPerson): boolean
  ofToken(repo: GithubRepo, token: GithubToken): boolean
  issueBody(issue: GithubIssue): Record<string, unknown>
  commentBody(issue: GithubIssue, comment: GithubComment): Record<string, unknown>
  problem(status: number, message: string, errors?: unknown[]): SourceAnswer
  /** Changes an issue in the name of somebody, with its history and its messages. */
  change(issue: GithubIssue, change: ChangeGithubIssue, by: GithubPerson): void
  /** A pull request takes a number of the issues. */
  makePull(repo: GithubRepo, by: GithubPerson, at: number): GithubIssue
  makeRepository(owner: GithubOwner, name: string, by: GithubPerson): GithubRepo
  owners: ReadonlyMap<string, GithubOwner>
  /** As GraphQL shows somebody. */
  actor(who: GithubPerson): Record<string, unknown>
  /** An issue or a pull request, as GraphQL shows it. */
  contentNode(issue: GithubIssue, token: GithubToken): Record<string, unknown>
  tell(event: string, repo: GithubRepo, payload: object, by: GithubPerson): void
  wrote(issue: string, what: GithubWrite['what'], said: string, by: string): void
  searchBehindMs: number
}

export function createFakeGithubIssues(options: GithubOptions = {}): FakeGithubIssues {
  const address = options.address ?? 'https://github.com'
  const now = options.now ?? Date.now
  const cloud = new URL(address).hostname === 'github.com'
  const host = cloud ? 'api.github.com' : new URL(address).host
  /** Where it keeps files that people have uploaded, and what runs of workflows leave. A server of a company has a storage of the company for that. */
  const stores = options.stores ?? { files: 'release-assets.githubusercontent.com', logs: 'productionresultssa0.blob.core.windows.net' }
  const before = cloud ? '' : '/api/v3'
  const schema: GraphQLSchema = schemaOf('github-issues.graphql', WITHOUT[options.age ?? 'statuses'])
  const age = options.age ?? 'statuses'

  const people = new Map<string, GithubPerson>()
  const owners = new Map<string, GithubOwner>()
  const repos = new Map<string, GithubRepo>()
  const tokens = new Map<string, GithubToken>()
  const teams = new Set<string>()
  const writes: GithubWrite[] = []
  let waiting: GithubMessage[] = []
  let ids = 1_000

  const person = (login: string, bot = false, name: string | null = null): GithubPerson => {
    const known = people.get(login.toLowerCase()) ?? { id: ++ids, login, bot, name }
    people.set(login.toLowerCase(), known)
    return known
  }
  /** Who does what happens now. */
  let doer: GithubPerson | null = null
  function doneBy<T>(who: GithubPerson, run: () => T): T {
    const before = doer
    doer = who
    try {
      return run()
    } finally {
      doer = before
    }
  }
  /** By the names that they had before. */
  const renamed = new Map<string, GithubRepo>()
  const found = (path: string): GithubRepo | undefined => repos.get(path.toLowerCase()) ?? renamed.get(path.toLowerCase())
  const repoAt = (path: string): GithubRepo => {
    const repo = found(path)
    if (!repo) throw new Error(`there is no repository ${path}`)
    return repo
  }
  const pathOf = (repo: GithubRepo) => `${repo.owner.login}/${repo.name}`
  const issueAt = (path: string, number: number): GithubIssue => {
    const issue = repoAt(path).issues.find((i) => i.number === number && !i.pull)
    if (!issue) throw new Error(`there is no issue ${path}#${number}`)
    return issue
  }
  /** `12`, or `other#12` of the same owner, or `owner/other#12`. */
  const issueNamed = (repo: GithubRepo, ref: number | string): GithubIssue => {
    const [place, number] = typeof ref === 'number' ? [pathOf(repo), ref] : [ref.split('#')[0]!, Number(ref.split('#')[1])]
    return issueAt(place.includes('/') ? place : `${repo.owner.login}/${place}`, number)
  }
  const roleOf = (repo: GithubRepo, who: GithubPerson): GithubRole | null => repo.people.get(who.login.toLowerCase()) ?? null
  const mayTriage = (repo: GithubRepo, who: GithubPerson) => ROLES.indexOf(roleOf(repo, who) ?? 'READ') >= ROLES.indexOf('TRIAGE')
  const childrenOf = (issue: GithubIssue) => [...repos.values()].flatMap((r) => r.issues).filter((i) => i.parent === issue)

  // ── changes ────────────────────────────────────────────────────────────────

  function tell(event: string, repo: GithubRepo, payload: object): void {
    for (const hook of repo.hooks) {
      const json = JSON.stringify({ ...payload, repository: { id: 1, name: repo.name, full_name: pathOf(repo) }, organization: { login: repo.owner.login }, sender: { login: doer?.login ?? 'somebody' } })
      const body = hook.form ? new URLSearchParams({ payload: json }).toString() : json
      waiting.push({ url: hook.url, headers: { 'content-type': hook.form ? 'application/x-www-form-urlencoded' : 'application/json', 'x-github-event': event, 'x-hub-signature-256': `sha256=${createHmac('sha256', hook.secret).update(body).digest('hex')}`, 'user-agent': 'GitHub-Hookshot/made-up', 'x-github-delivery': randomUUID() }, body })
    }
  }
  const told = (issue: GithubIssue): Record<string, unknown> => (options.wholeMessages ? issueBody(issue) : { id: issue.id, number: issue.number, title: issue.title, state: issue.state, html_url: `${address}/${pathOf(issue.repo)}/issues/${issue.number}`, ...(issue.pull ? { pull_request: {} } : {}) })
  /** What happened to an issue, for the messages of `wholeMessages`. */
  let actions: Array<{ action: string; more?: object }> = []
  const happened = (issue: GithubIssue, __typename: string, more: Record<string, unknown> = {}): void => void issue.events.push({ __typename, id: `E_${++ids}`, at: now(), by: doer ?? issue.by, ...more })
  function changed(issue: GithubIssue, action: string): void {
    issue.updatedAt = Math.max(now(), issue.updatedAt)
    const said = options.wholeMessages && action !== 'opened' ? actions : [{ action }]
    actions = []
    for (const { action, more } of said) tell(issue.pull ? 'pull_request' : 'issues', issue.repo, { action, [issue.pull ? 'pull_request' : 'issue']: told(issue), ...more })
  }
  function close(issue: GithubIssue, reason: Reason | null): void {
    const state = reason === null ? 'open' : 'closed'
    if (issue.state === state) return
    if (reason === null) happened(issue, 'ReopenedEvent')
    else happened(issue, 'ClosedEvent', { stateReason: reason.toUpperCase() })
    actions.push({ action: reason === null ? 'reopened' : 'closed' })
    Object.assign(issue, { state, reason, closedAt: reason === null ? null : now() })
    if (issue.repo.owner.statuses.length > 0) issue.status = issue.repo.owner.statuses.find((s) => (reason === null ? !CLOSES.has(s.category) : s.category === reason))?.name ?? issue.status
  }
  function setStatus(issue: GithubIssue, name: string): boolean {
    const status = issue.repo.owner.statuses.find((s) => s.name.toLowerCase() === name.toLowerCase())
    if (!status) return false
    if (issue.status !== status.name) actions.push({ action: 'status_changed', more: { status, changes: { status: { from: issue.status } } } })
    close(issue, CLOSES.has(status.category) ? (status.category as Reason) : null)
    issue.status = status.name
    return true
  }
  function setType(issue: GithubIssue, name: string | null): void {
    if (issue.type === name) return
    const typed = (value: string | null) => (value === null ? null : { id: `IT_${value}`, name: value, isEnabled: true })
    if (issue.type === null) happened(issue, 'IssueTypeAddedEvent', { issueType: typed(name) })
    else if (name === null) happened(issue, 'IssueTypeRemovedEvent', { issueType: typed(issue.type) })
    else happened(issue, 'IssueTypeChangedEvent', { prevIssueType: typed(issue.type), issueType: typed(name) })
    actions.push({ action: name === null ? 'untyped' : 'typed' })
    issue.type = name
  }
  const fieldNamed = (issue: GithubIssue, name: string) => { const at = issue.repo.owner.fields.findIndex((f) => f.name === name); return fieldNode(issue.repo.owner.fields[at]!, at) }
  function setField(issue: GithubIssue, name: string, value: string | number | string[] | null): void {
    const before = issue.fields[name]
    if (JSON.stringify(before ?? null) === JSON.stringify(value)) return
    const plain = (one: string | number | string[] | null | undefined) => (one === undefined || one === null ? null : Array.isArray(one) ? one.join(', ') : String(one))
    const chosen = (one: string | number | string[] | null | undefined) => (Array.isArray(one) ? one.map((name) => ({ id: `IFSO_${name}`, name })) : null)
    const issueField = fieldNamed(issue, name)
    if (value === null) happened(issue, 'IssueFieldRemovedEvent', { issueField })
    else if (before === undefined) happened(issue, 'IssueFieldAddedEvent', { issueField, value: plain(value), options: chosen(value) })
    else happened(issue, 'IssueFieldChangedEvent', { issueField, previousValue: plain(before), newValue: plain(value), previousOptions: chosen(before), newOptions: chosen(value) })
    actions.push({ action: value === null ? 'field_removed' : 'field_added', more: { issue_field: { name } } })
    if (value === null) delete issue.fields[name]
    else issue.fields[name] = value
  }
  /** Each one that came and each one that went is a line of the history. */
  function setList<T>(before: readonly T[], after: readonly T[], [came, went]: [string, string], tell: (typename: string, one: T, isNew: boolean) => void): void {
    for (const one of after) if (!before.includes(one)) tell(came, one, true)
    for (const one of before) if (!after.includes(one)) tell(went, one, false)
  }
  function set(issue: GithubIssue, change: ChangeGithubIssue): void {
    if (change.title !== undefined && change.title !== issue.title) {
      if (issue.title !== '') {
        happened(issue, 'RenamedTitleEvent', { previousTitle: issue.title, currentTitle: change.title })
        actions.push({ action: 'edited', more: { changes: { title: { from: issue.title } } } })
      }
      issue.title = change.title
    }
    if (change.body !== undefined && change.body !== issue.body) {
      if (issue.isMade) {
        issue.edits.push({ id: `UCE_${++ids}`, at: now(), by: doer ?? issue.by })
        actions.push({ action: 'edited', more: { changes: { body: { from: issue.body } } } })
      }
      issue.body = change.body
    }
    if (change.labels !== undefined) {
      setList(issue.labels, change.labels, ['LabeledEvent', 'UnlabeledEvent'], (typename, name, isNew) => {
        happened(issue, typename, { label: { id: `LA_${name}`, name } })
        actions.push({ action: isNew ? 'labeled' : 'unlabeled', more: { label: { name } } })
      })
      issue.labels = [...change.labels]
    }
    for (const label of issue.labels) issue.repo.labels.add(label)
    const assignees = change.assignees ?? (change.assignee === undefined ? undefined : change.assignee === null ? [] : [change.assignee])
    if (assignees !== undefined) {
      const wanted = assignees.map((login) => person(login))
      setList(issue.assignees, wanted, ['AssignedEvent', 'UnassignedEvent'], (typename, who, isNew) => {
        happened(issue, typename, { assignee: actor(who) })
        actions.push({ action: isNew ? 'assigned' : 'unassigned', more: { assignee: { login: who.login } } })
      })
      issue.assignees = wanted
    }
    if (change.milestone !== undefined && change.milestone !== issue.milestone) {
      const { milestones } = issue.repo
      if (issue.milestone !== null) happened(issue, 'DemilestonedEvent', { milestoneTitle: issue.milestone })
      if (change.milestone !== null) happened(issue, 'MilestonedEvent', { milestoneTitle: change.milestone })
      if (change.milestone !== null && !milestones.some(({ title }) => title === change.milestone)) milestones.push({ number: milestones.length + 1, title: change.milestone })
      actions.push({ action: change.milestone === null ? 'demilestoned' : 'milestoned' })
      issue.milestone = change.milestone
    }
    if (change.fields !== undefined) for (const [name, value] of Object.entries(change.fields)) setField(issue, name, value)
    if (change.type !== undefined) setType(issue, change.type)
    if (change.status !== undefined && !setStatus(issue, change.status)) throw new Error(`there is no status ${change.status}`)
    if (change.closed !== undefined) close(issue, change.closed)
    if (change.parent !== undefined) {
      issue.parent = change.parent === null ? null : issueNamed(issue.repo, change.parent)
      if (issue.parent) tell('sub_issues', issue.repo, { action: 'parent_issue_added', sub_issue: told(issue), parent_issue: told(issue.parent) })
    }
  }
  function make(repo: GithubRepo, by: GithubPerson, at: number, pull = false): GithubIssue {
    const issue: GithubIssue = {
      id: 9_000_000 + ++ids, repo, number: repo.next++, pull, title: '', body: '', state: 'open', reason: null, status: repo.owner.statuses.find((s) => !CLOSES.has(s.category))?.name ?? null, type: null, parent: null, blocks: [], labels: [], assignees: [],
      milestone: null, fields: {}, by, createdAt: at, updatedAt: at, closedAt: null, comments: [], events: [], edits: [], isMade: false,
    }
    repo.issues.push(issue)
    return issue
  }
  /** What stood in it when it was made is no change of it. */
  function made(issue: GithubIssue): void {
    issue.isMade = true
    actions = []
    if (options.wholeMessages) issue.events = issue.events.filter(({ __typename }) => __typename === 'ClosedEvent')
  }
  function say(issue: GithubIssue, body: string, by: GithubPerson, at: number): GithubComment {
    const comment = { id: 70_000_000 + ++ids, body, by, createdAt: at, updatedAt: at }
    issue.comments.push(comment)
    issue.updatedAt = Math.max(issue.updatedAt, at)
    doneBy(by, () => tell('issue_comment', issue.repo, { action: 'created', issue: told(issue), comment: options.wholeMessages ? commentBody(issue, comment) : { id: comment.id, body } }))
    return comment
  }

  // ── questions ──────────────────────────────────────────────────────────────

  /** GraphQL calls a program without the "[bot]" that REST has behind it. */
  const actor = (who: GithubPerson) => ({ __typename: who.bot ? 'Bot' : 'User', id: `U_${who.id}`, databaseId: who.id, login: who.login.replace(/\[bot\]$/, ''), name: who.name })
  const fieldNode = (f: GithubField, n: number) => ({ __typename: `IssueField${f.kind}`, id: `IFS_${f.name.replaceAll(' ', '')}`, name: f.name, fullDatabaseId: String(501 + n), options: f.options?.map((name) => ({ id: `IFSO_${name}`, name })) })
  const statusNode = (owner: GithubOwner, name: string | null) => {
    const status = owner.statuses.find((s) => s.name === name)
    return status ? { id: `PS_${status.name.replaceAll(' ', '')}`, name: status.name, category: { key: status.category, state: CLOSES.has(status.category) ? 'CLOSED' : 'OPEN', stateReason: CLOSES.has(status.category) ? status.category.toUpperCase() : null } } : null
  }
  const ofToken = (repo: GithubRepo, token: GithubToken) => roleOf(repo, token.person) !== null && (token.repositories?.includes(repo.name) ?? true)
  function issueNode(issue: GithubIssue, token: GithubToken): Record<string, unknown> {
    const shown = (others: GithubIssue[]) => others.filter((i) => ofToken(i.repo, token)).map((i) => issueNode(i, token))
    return {
      __typename: 'Issue', projectItems: more.projects.ofContent(issue, token),
      id: `I_${issue.id}`, number: issue.number, title: issue.title, body: issue.body, state: issue.state.toUpperCase(),
      stateReason: () => issue.reason?.toUpperCase() ?? null,
      url: `${address}/${pathOf(issue.repo)}/issues/${issue.number}`, createdAt: stamp(issue.createdAt), updatedAt: stamp(issue.updatedAt), closedAt: issue.closedAt === null ? null : stamp(issue.closedAt), author: actor(issue.by),
      assignees: (a: object) => pageOf(issue.assignees.map(actor), a),
      labels: (a: object) => pageOf(issue.labels.map((name) => ({ id: `LA_${name}`, name })), a),
      milestone: issue.milestone === null ? null : { id: 'MI_1', title: issue.milestone },
      timelineItems: ({ itemTypes, since, ...a }: { itemTypes: string[]; since?: string }) => pageOf(issue.events.filter((e) => itemTypes.includes(e.__typename.replace(/(?<=[a-z])(?=[A-Z])/g, '_').toUpperCase()) && (since === undefined || e.at >= Date.parse(since))).map((e) => ({ ...e, actor: actor(e.by), createdAt: stamp(e.at) })), a),
      // the text with which it was made is the first of them, once there is another one
      userContentEdits: (a: object) => pageOf(issue.edits.length === 0 ? [] : [{ id: `UCE_${issue.id}`, at: issue.createdAt, by: issue.by }, ...issue.edits].map((e) => ({ id: e.id, editedAt: stamp(e.at), editor: actor(e.by) })).reverse(), a),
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
  function repoNode(repo: GithubRepo, token: GithubToken): Record<string, unknown> {
    const issues = () => {
      if (token.issues === 'none') throw refusal('FORBIDDEN', 'Resource not accessible by personal access token')
      return repo.issues.filter((i) => !i.pull)
    }
    return {
      __typename: 'Repository', id: repo.id, name: repo.name, nameWithOwner: pathOf(repo), description: repo.code.about, isPrivate: repo.code.isPrivate, hasIssuesEnabled: repo.hasIssues, ...more.nodes(repo, token),
      // "Will return null if authenticated as an GitHub App."
      viewerPermission: token.isInstalled ? null : roleOf(repo, token.person),
      labels: (a: object) => pageOf([...repo.labels].map((name) => ({ id: `LA_${name}`, name })), a),
      milestones: (a: object) => pageOf(repo.milestones.map(({ number, title }) => ({ id: `MI_${number}`, number, title })), a),
      assignableUsers: ({ query, ...a }: { query?: string | null }) => pageOf([...repo.people].filter(([, role]) => role !== 'READ').map(([login]) => people.get(login)!).filter((p) => `${p.login} ${p.name ?? ''}`.toLowerCase().includes((query ?? '').toLowerCase())).map(actor), a),
      owner: { __typename: repo.owner.organisation ? 'Organization' : 'User', id: `O_${repo.owner.login}`, login: repo.owner.login },
      issues: ({ filterBy, orderBy, ...a }: { filterBy?: { since?: string | null }; orderBy?: { field: string; direction: string } }) => {
        const since = filterBy?.since ? Date.parse(filterBy.since) : Number.NEGATIVE_INFINITY
        const all = issues().filter((i) => i.updatedAt >= since)
        if (orderBy?.field === 'UPDATED_AT') all.sort((x, y) => (x.updatedAt - y.updatedAt) * (orderBy.direction === 'DESC' ? -1 : 1))
        return pageOf(all.map((i) => issueNode(i, token)), a)
      },
      issue: ({ number }: { number: number }) => {
        const issue = issues().find((i) => i.number === number)
        if (!issue) throw refusal('NOT_FOUND', `Could not resolve to an Issue with the number of ${number}.`)
        return issueNode(issue, token)
      },
      issueOrPullRequest: ({ number }: { number: number }) => {
        const issue = repo.issues.find((i) => i.number === number)
        if (!issue) throw refusal('NOT_FOUND', `Could not resolve to an issue or pull request with the number of ${number}.`)
        return contentNode(issue, token)
      },
      issueTypes: (a: object) => (repo.owner.types.length === 0 ? null : pageOf(repo.owner.types.map((name) => ({ id: `IT_${name}`, name, isEnabled: true })), a)),
      planningStatuses: (a: object) => pageOf(repo.owner.statuses.map((s) => statusNode(repo.owner, s.name)), a),
      issueFields: (a: object) => pageOf(repo.owner.fields.map(fieldNode), a),
    }
  }
  function contentNode(issue: GithubIssue, token: GithubToken): Record<string, unknown> {
    if (!issue.pull && token.issues === 'none') throw refusal('FORBIDDEN', 'Resource not accessible by personal access token')
    return issue.pull ? more.pullNode(issue, token) : issueNode(issue, token)
  }
  const rootFor = (token: GithubToken): Resolvers => {
    const nodeAt = (id: string): Record<string, unknown> => {
      const repo = [...repos.values()].find((r) => r.id === id && ofToken(r, token))
      const node = repo ? repoNode(repo, token) : (more.talks.node(id, token) ?? more.projects.node(id, token))
      if (!node) throw refusal('NOT_FOUND', `Could not resolve to a node with the global id of '${id}'`)
      return node
    }
    const named = (path: string) => {
      const repo = found(path)
      return repo && ofToken(repo, token) ? repo : null
    }
    return {
      ...more.changes(token),
      deleteIssueFieldValue: ({ input }: { input: { issueId: string; fieldId: string; clientMutationId?: string } }) => {
        const issue = [...repos.values()].filter((repo) => ofToken(repo, token)).flatMap((repo) => repo.issues).find((one) => `I_${one.id}` === input.issueId)
        const field = issue?.repo.owner.fields.find((one, n) => fieldNode(one, n).id === input.fieldId)
        if (!issue || !field || issue.fields[field.name] === undefined) throw refusal('NOT_FOUND', `Could not resolve to a node with the global id of '${issue ? input.fieldId : input.issueId}'`)
        if (token.issues !== 'write' || !mayTriage(issue.repo, token.person)) throw refusal('FORBIDDEN', `${token.person.login} does not have the correct permissions to execute \`DeleteIssueFieldValue\``)
        doneBy(token.person, () => {
          setField(issue, field.name, null)
          changed(issue, 'field_removed')
        })
        writes.push({ issue: `${pathOf(issue.repo)}#${issue.number}`, what: 'field', said: `${field.name}=`, by: token.person.login })
        return { clientMutationId: input.clientMutationId ?? null }
      },
      viewer: () => actor(token.person),
      node: ({ id }: { id: string }) => nodeAt(id),
      search: ({ type, query, ...a }: { type: string; query: string }) => {
        if (type !== 'DISCUSSION') throw new Error(`the made-up GitHub does not play a search of ${type} here`)
        const all = more.talks.search(query, token)
        return { ...pageOf(all, a), discussionCount: all.length }
      },
      repository: ({ owner, name }: { owner: string; name: string }) => {
        const repo = named(`${owner}/${name}`)
        if (!repo) throw refusal('NOT_FOUND', `Could not resolve to a Repository with the name '${owner}/${name}'.`)
        return repoNode(repo, token)
      },
      repositoryOwner: ({ login }: { login: string }) => {
        const owner = owners.get(login.toLowerCase())
        return owner ? { __typename: owner.organisation ? 'Organization' : 'User', id: `O_${owner.login}`, login: owner.login, ...more.projects.ofOwner(owner, token), repositories: (a: object) => pageOf([...repos.values()].filter((r) => r.owner === owner && ofToken(r, token)).sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1)).map((r) => repoNode(r, token)), a) } : null
      },
    }
  }

  // ── REST ───────────────────────────────────────────────────────────────────

  const DOCS = 'https://docs.github.com/rest'
  const problem = (status: number, message: string, errors?: unknown[]): SourceAnswer => ({ status, body: { message, ...(errors ? { errors } : {}), documentation_url: DOCS, status: String(status) } })
  const api = `https://${host}${before}`
  const personBody = (who: GithubPerson) => ({ id: who.id, login: who.login, type: who.bot ? 'Bot' : 'User' })
  const fieldValue = (repo: GithubRepo, name: string, value: string | number | string[]) => {
    const at = repo.owner.fields.findIndex((f) => f.name === name)
    const field = repo.owner.fields[at]!
    const type = ({ SingleSelect: 'single_select', MultiSelect: 'multi_select', Date: 'date', Number: 'number', Text: 'text' } as const)[field.kind]
    const option = (one: string) => ({ id: 1 + field.options!.indexOf(one), name: one, color: 'gray' })
    return { issue_field_id: 501 + at, issue_field_name: name, node_id: `V_${at}`, data_type: type, value: Array.isArray(value) ? value.join(', ') : value, ...(type === 'single_select' && { single_select_option: option(String(value)) }), ...(type === 'multi_select' && { multi_select_options: (value as string[]).map(option) }) }
  }
  const issueBody = (i: GithubIssue): Record<string, unknown> => ({
    id: i.id, node_id: `I_${i.id}`, url: `${api}/repos/${pathOf(i.repo)}/issues/${i.number}`, repository_url: `${api}/repos/${pathOf(i.repo)}`, html_url: `${address}/${pathOf(i.repo)}/${i.pull ? 'pull' : 'issues'}/${i.number}`, number: i.number, state: i.state, state_reason: i.reason, title: i.title,
    body: i.body === '' ? null : i.body, user: personBody(i.by), labels: i.labels.map((name) => ({ id: 1, name })), assignees: i.assignees.map(personBody), milestone: i.milestone === null ? null : i.repo.milestones.find(({ title }) => title === i.milestone)!, comments: i.comments.length,
    locked: i.repo.code.care.locks.has(i.number), active_lock_reason: i.repo.code.care.locks.get(i.number) ?? null, created_at: stamp(i.createdAt), updated_at: stamp(i.updatedAt), closed_at: i.closedAt === null ? null : stamp(i.closedAt), ...(i.pull && i.repo.code.asIssue(i)), ...(age === 'plain' || i.pull ? {} : { sub_issues_summary: { total: childrenOf(i).length, completed: childrenOf(i).filter((c) => c.state === 'closed').length, percent_completed: 0 } }),
    ...(age === 'plain' ? {} : { type: i.type === null ? null : { id: 1, name: i.type } }),
    // a server that does not know the field leaves it out
    ...(age === 'statuses' ? { status: i.status === null || i.pull ? null : { id: 1, name: i.status, category: i.repo.owner.statuses.find((s) => s.name === i.status)!.category } } : {}),
    ...(age === 'nesting' || age === 'plain' ? {} : { ...(i.parent ? { parent_issue_url: `${api}/repos/${pathOf(i.parent.repo)}/issues/${i.parent.number}` } : {}), ...(WITH_FIELDS.includes(age) && { issue_field_values: Object.entries(i.fields).map(([name, value]) => fieldValue(i.repo, name, value)) }) }),
  })
  const commentBody = (i: GithubIssue, c: GithubComment): Record<string, unknown> => ({
    id: c.id, body: c.body, user: personBody(c.by), created_at: stamp(c.createdAt), updated_at: stamp(c.updatedAt), issue_url: `${api}/repos/${pathOf(i.repo)}/issues/${i.number}`, html_url: `${address}/${pathOf(i.repo)}/${i.pull ? 'pull' : 'issues'}/${i.number}#issuecomment-${c.id}`,
  })
  const fieldBy = (repo: GithubRepo, id: unknown) => repo.owner.fields[Number(id) - 501]

  function changeByCall(method: string, path: string, body: Record<string, unknown>, token: GithubToken): SourceAnswer {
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
    const wrote = (at: GithubIssue, what: GithubWrite['what'], said: string) => writes.push({ issue: `${pathOf(repo)}#${at.number}`, what, said, by: who.login })

    if (part === 'comments' && method === 'POST') {
      if (typeof body.body !== 'string' || body.body === '') return problem(422, 'Validation Failed', [{ resource: 'IssueComment', code: 'missing_field', field: 'body' }])
      if (body.body.length > MOST_OF_A_TEXT) return problem(422, 'Validation Failed', [{ resource: 'IssueComment', code: 'custom', field: 'body', message: `body is too long (maximum is ${MOST_OF_A_TEXT} characters)` }])
      if (repo.code.care.locks.has(issue!.number) && !['WRITE', 'MAINTAIN', 'ADMIN'].includes(roleOf(repo, who) ?? '')) return problem(403, 'Unable to create comment because issue is locked.')
      const comment = say(issue!, body.body, who, now())
      wrote(issue!, 'comment', body.body)
      return { status: 201, body: commentBody(issue!, comment) }
    }
    if (part === 'issue-field-values' && age === 'statuses' && cloud) {
      if (!may) return problem(403, 'You must have push access to the repository to set issue field values.')
      const all = method === 'DELETE' ? [{ field_id: more, value: undefined }] : (body.issue_field_values as Array<{ field_id: number; value: string | number }>)
      for (const { field_id, value } of all) {
        const field = fieldBy(repo, field_id)
        if (!field || (method === 'DELETE' && issue!.fields[field.name] === undefined)) return problem(404, 'Not Found')
        if (field.options && value !== undefined && !field.options.includes(String(value))) return problem(422, 'Validation Failed', [`${String(value)} is not an option of ${field.name}`])
        doneBy(who, () => setField(issue!, field.name, value ?? null))
        wrote(issue!, 'field', `${field.name}=${value ?? ''}`)
      }
      doneBy(who, () => changed(issue!, 'field_added'))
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

    const labels = Array.isArray(body.labels) ? body.labels.map((one: unknown) => (typeof one === 'object' && one !== null ? String((one as { name: unknown }).name) : String(one))) : undefined
    const assignees = Array.isArray(body.assignees) ? body.assignees.map(String) : undefined
    if (method === 'POST' && (typeof body.title !== 'string' || body.title.trim() === '')) return problem(422, 'Invalid request.\n\n"title" wasn\'t supplied.')
    if (typeof body.title === 'string' && body.title.length > 256) return problem(422, 'Validation Failed', [{ resource: 'Issue', code: 'custom', field: 'title', message: 'title is too long (maximum is 256 characters)' }])
    if (typeof body.body === 'string' && body.body.length > MOST_OF_A_TEXT) return problem(422, 'Validation Failed', [{ resource: 'Issue', code: 'custom', field: 'body', message: `body is too long (maximum is ${MOST_OF_A_TEXT} characters)` }])
    const long = labels?.find((l) => l.length > 50)
    if (may && long !== undefined) return problem(422, 'Validation Failed', [{ resource: 'Label', code: 'custom', field: 'name', message: 'name is too long (maximum is 50 characters)' }])
    if (method === 'PATCH' && !may && issue!.by !== who) return problem(403, 'Must have admin rights to Repository.')
    const invalid = (field: string) => problem(422, 'Validation Failed', [{ resource: 'Issue', code: 'invalid', field }])
    if (typeof body.type === 'string' && may && age !== 'plain' && !repo.owner.types.includes(body.type)) return invalid('type')
    const milestone = body.milestone === undefined || body.milestone === null ? (body.milestone as null | undefined) : repo.milestones.find(({ number }) => number === Number(body.milestone))?.title
    if (typeof body.milestone === 'number' && milestone === undefined && may) return invalid('milestone')
    const values = WITH_FIELDS.includes(age) && Array.isArray(body.issue_field_values) ? (body.issue_field_values as Array<{ field_id: number; value: string | number | string[] }>) : []
    for (const { field_id, value } of may ? values : []) {
      const field = fieldBy(repo, field_id)
      if (!field || (field.options && ![value].flat().every((one) => field.options!.includes(String(one)))) || (field.kind === 'Number' && typeof value !== 'number') || (field.kind === 'Date' && !/^\d{4}-\d\d-\d\d$/.test(String(value)))) return invalid('issue_field_values')
    }
    const all = () => [...repos.values()].flatMap((r) => r.issues)
    const twin = body.duplicate_issue_id === undefined ? null : all().find((i) => i.id === body.duplicate_issue_id && ofToken(i.repo, token))
    if (twin === undefined) return invalid('duplicate_issue_id')
    if (typeof body.status === 'string' && age === 'statuses' && !repo.owner.statuses.some((one) => one.name.toLowerCase() === String(body.status).toLowerCase())) return invalid('status')
    const above = typeof body.parent_issue_id === 'number' && !['nesting', 'plain'].includes(age) ? all().find((i) => i.id === body.parent_issue_id) : null
    return doneBy(who, () => {
      const at = issue ?? make(repo, who, now())
      const working = assignees?.filter((a) => { const p = people.get(a.toLowerCase()); return p && roleOf(repo, p) !== null && roleOf(repo, p) !== 'READ' })
      set(at, {
        ...(typeof body.title === 'string' ? { title: body.title } : {}), ...(typeof body.body === 'string' ? { body: body.body } : body.body === null ? { body: '' } : {}),
        // left out without a word when the account may not set them
        ...(labels && may ? { labels: [...new Set(labels.map((one) => [...repo.labels].find((there) => there.toLowerCase() === one.toLowerCase()) ?? one))] } : {}), ...(working && may ? { assignees: working.map((a) => people.get(a.toLowerCase())!.login) } : {}),
        ...((typeof body.type === 'string' || body.type === null) && may && age !== 'plain' ? { type: body.type as string | null } : {}), ...(above && may ? { parent: `${pathOf(above.repo)}#${above.number}` } : {}),
        ...(milestone !== undefined && may ? { milestone } : {}), ...(values.length > 0 && may ? { fields: Object.fromEntries(values.map(({ field_id, value }) => [fieldBy(repo, field_id)!.name, value])) } : {}),
      })
      if (typeof body.status === 'string' && age === 'statuses' && may) setStatus(at, body.status)
      // the reason of an issue that is closed already stays as it is
      if (body.state === 'closed') close(at, (body.state_reason as Reason | undefined) ?? 'completed')
      if (body.state === 'open') close(at, null)
      if (!issue) made(at)
      changed(at, issue ? 'edited' : 'opened')
      wrote(at, issue ? 'edit' : 'create', Object.keys(body).join(', '))
      return { status: issue ? 200 : 201, body: issueBody(at) }
    })
  }

  const inside: GithubInside = {
    address, api, own: cloud ? null : age, stores, now, people, repos, teams, found, person: (login) => person(login), repoAt, pathOf, roleOf, mayTriage, ofToken, issueBody, commentBody, problem, searchBehindMs: options.searchBehindMs ?? 0, owners, actor, contentNode,
    makeRepository: (owner, name, by) => {
      addRepository(`${owner.login}/${name}`, { [by.login]: 'ADMIN', ...Object.fromEntries(owner.owners.map((one) => [one, 'ADMIN' as const])) })
      return repoAt(`${owner.login}/${name}`)
    },
    change: (issue, change, by) => doneBy(by, () => {
      set(issue, change)
      changed(issue, 'edited')
    }),
    makePull: (repo, by, at) => make(repo, by, at, true),
    tell: (event, repo, payload, by) => doneBy(by, () => tell(event, repo, payload)),
    wrote: (issue, what, said, by) => void writes.push({ issue, what, said, by }),
  }
  const more = moreOfGithub(inside)

  function addRepository(path: string, roles: Record<string, GithubRole>, hasIssues = true): string {
    const [login, name] = path.split('/') as [string, string]
    const owner = owners.get(login.toLowerCase()) ?? { login, organisation: false, owners: [], types: [], statuses: [], fields: [] }
    owners.set(login.toLowerCase(), owner)
    const id = `R_kgDO${String(++ids).padStart(6, '0')}`
    for (const who of Object.keys(roles)) person(who)
    renamed.delete(path.toLowerCase())
    repos.set(path.toLowerCase(), { id, owner, name, hasIssues, people: new Map(Object.entries(roles).map(([who, role]) => [who.toLowerCase(), role])), issues: [], labels: new Set(), milestones: [], next: 1, hooks: [], code: more.codeFor(path) })
    return id
  }

  async function handle(request: SourceRequest): Promise<SourceAnswer> {
    const given = /^(?:bearer|token) (.+)$/i.exec(request.headers.authorization ?? '')?.[1]
    const token = given === undefined ? undefined : tokens.get(given)
    if (!token) return problem(401, 'Bad credentials')
    const headers: Record<string, string> = { 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '4999', 'x-ratelimit-reset': String(Math.floor(now() / 1000) + 3600), ...(token.scopes ? { 'x-oauth-scopes': token.scopes.join(', ') } : {}) }
    if (token.sso) return { ...problem(403, 'Resource protected by organization SAML enforcement. You must grant your Personal Access token access to this organization.'), headers: { ...headers, 'x-github-sso': `required; url=${address}/orgs/contoso/sso` } }
    const path = request.url.pathname
    if (!cloud) headers['x-github-enterprise-version'] = `${/^3/.test(age) ? age : '3.10'}.1`
    const version = request.headers['x-github-api-version']
    if (!cloud && version !== undefined && version !== '2022-11-28') return { ...problem(400, `Unsupported 'X-GitHub-Api-Version' header. Supported versions: 2022-11-28.`), headers }
    if (path === (cloud ? '/graphql' : '/api/graphql')) return { ...(await answerGraphql(schema, request.body, rootFor(token))), headers }
    // "https://HOSTNAME/api/uploads": a server has no host of its own for the files of a release
    const front = !cloud && path.startsWith('/api/uploads/') ? '/api/uploads' : before
    let below = path.startsWith(front) ? path.slice(front.length) : ''
    // "If the resource has moved": https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#follow-redirects
    const [, named = '', part = ''] = /^\/repos\/([^/]+\/[^/]+)(.*)$/.exec(below) ?? []
    const moved = repos.has(named.toLowerCase()) ? undefined : renamed.get(named.toLowerCase())
    if (moved && ofToken(moved, token)) {
      const isRead = request.method === 'GET'
      return { ...problem(isRead ? 301 : 307, isRead ? 'Moved Permanently' : 'Temporary Redirect'), headers: { ...headers, location: `${api}/repositories/${moved.id.replace(/\D/g, '')}${part}${request.url.search}` } }
    }
    const [, id, behind = ''] = /^\/repositories\/(\d+)(.*)$/.exec(below) ?? []
    const byId = id === undefined ? undefined : [...repos.values()].find((repo) => repo.id.replace(/\D/g, '') === id)
    if (byId) below = `/repos/${pathOf(byId)}${behind}`
    if (below === '/rate_limit') return { status: 200, headers, body: { resources: {}, rate: { limit: 5000, remaining: 4999, reset: 0, used: 1 } } }
    // "Resource not accessible by integration": an installed app is nobody
    if (below === '/user' && token.isInstalled) return { ...problem(403, 'Resource not accessible by integration'), headers }
    if (below === '/user') return { status: 200, headers, body: { id: token.person.id, login: token.person.login, email: token.person.bot ? null : `${token.person.login}@fabrikam.test` } }
    const rest = more.answer(request, below, token)
    if (rest) return { ...rest, headers: { ...headers, ...rest.headers } }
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
    address, writes, more,
    answersFor: (asked, path) => asked === host && (cloud || path === undefined || path.startsWith('/api/')),
    handle: writtenInPlace('github', { handle }).handle,
    failure: (status) => ({ ...problem(status, status === 403 || status === 429 ? 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.' : 'Server Error') }),
    person: (login, o = {}) => person(login, o.bot, o.name ?? null).id,
    organisation: (login, has = {}) => void owners.set(login.toLowerCase(), { login, organisation: true, owners: has.owners ?? [], types: has.types ?? [], statuses: has.statuses ?? [], fields: has.fields ?? [] }),
    team: (path) => void teams.add(path.toLowerCase()),
    repository: (path, roles, o = {}) => addRepository(path, roles, o.issues),
    repositories: () => [...repos.values()].map(pathOf),
    nameNow: (path) => pathOf(repoAt(path)),
    has: (path) => repos.has(path.toLowerCase()),
    rename(path, name) {
      const repo = repoAt(path)
      repos.delete(pathOf(repo).toLowerCase())
      renamed.set(pathOf(repo).toLowerCase(), repo)
      repo.name = name
      renamed.delete(pathOf(repo).toLowerCase())
      repos.set(pathOf(repo).toLowerCase(), repo)
    },
    role(path, login, role) {
      if (role === null) repoAt(path).people.delete(login.toLowerCase())
      else repoAt(path).people.set(person(login).login.toLowerCase(), role)
    },
    token: (value, t) => void tokens.set(value, { person: person(t.person), isInstalled: t.isInstalled ?? false, contents: t.contents ?? 'none', pulls: t.pulls ?? 'none', checks: t.checks ?? 'none', actions: t.actions ?? 'none', administration: t.administration ?? 'none', discussions: t.discussions ?? 'none', projects: t.projects ?? 'none', issues: t.issues ?? 'read', scopes: t.scopes ?? null, repositories: t.repositories ?? null, sso: t.sso ?? false }),
    revoke: (value) => void tokens.delete(value),
    add(path, { at = now(), closed, by = 'octavia', ...rest }) {
      const issue = make(repoAt(path), person(by), at)
      doneBy(issue.by, () => {
        set(issue, rest)
        if (closed) close(issue, closed)
        made(issue)
        changed(issue, 'opened')
      })
      issue.updatedAt = at
      return issue.number
    },
    fill(path, count, text = (n) => `Issue ${n}`) {
      const repo = repoAt(path)
      const by = person('octavia')
      for (let n = 1; n <= count; n++) Object.assign(make(repo, by, now() - (count - n) * 60_000), { title: text(n), isMade: true })
    },
    pull(path, title) {
      const pull = make(repoAt(path), person('octavia'), now(), true)
      pull.title = title
      return pull.number
    },
    change(path, number, change, by) {
      const issue = issueAt(path, number)
      inside.change(issue, change, by === undefined ? issue.by : person(by))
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
      const comment = issue.comments.find((c) => c.id === id)!
      tell('issue_comment', issue.repo, { action: 'edited', issue: told(issue), comment: options.wholeMessages ? commentBody(issue, comment) : { id, body } })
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
      return { number: i.number, title: i.title, body: i.body, state: i.reason ?? 'open', status: i.status, type: i.type, parent: i.parent ? `${i.parent.repo.name}#${i.parent.number}` : null, labels: [...i.labels], assignee: i.assignees[0]?.login ?? null, fields: { ...i.fields }, comments: i.comments.map((c) => c.body) }
    },
    all: (path) => repoAt(path).issues.map((i) => ({
      number: i.number, isPull: i.pull, title: i.title, body: i.body, state: i.state, reason: i.reason, status: i.status, type: i.type, parent: i.parent && `${pathOf(i.parent.repo)}#${i.parent.number}`, labels: [...i.labels], fields: { ...i.fields }, assignees: i.assignees.map(({ login }) => login), milestone: i.milestone, by: i.by.login, comments: i.comments.map(({ id, by, body }) => ({ id, by: by.login, body })),
    })),
    labels(path, { labels = [], milestones = [] }) {
      const repo = repoAt(path)
      for (const label of labels) repo.labels.add(label)
      for (const title of milestones) if (!repo.milestones.some((one) => one.title === title)) repo.milestones.push({ number: repo.milestones.length + 1, title })
    },
    allow: (value, may) => void Object.assign(tokens.get(value) ?? {}, may),
    hook: (path, { url, secret, form = false }) => void repoAt(path).hooks.push({ url, secret, form }),
    unhook: (path) => { repoAt(path).hooks.length = 0 },
    messages() {
      const all = waiting
      waiting = []
      return all
    },
  }
}
