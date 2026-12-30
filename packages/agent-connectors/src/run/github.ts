/**
 * GitHub: issues, their comments and labels, the files of a repository, pull requests, and how a change of ours is found again.
 *
 * - Issues: https://docs.github.com/en/rest/issues/issues
 * - The search: https://docs.github.com/en/search-github/searching-on-github/searching-issues-and-pull-requests
 * - Files: https://docs.github.com/en/rest/repos/contents
 * - What a repository lets somebody choose, and what was changed: https://docs.github.com/en/graphql/reference
 *
 * GitHub knows no key against repeats and takes no version of an issue. A text of ours is found by who wrote it, when, and what it says. Whoever has
 * no role to set labels, people, a milestone or a type gets no refusal: GitHub leaves them out and says yes. So the role is read before, and what
 * was left out all the same is told.
 */
import { BadInput, ChangedThere, NotAllowed } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import { type ChoicesOf, eachOnce, MOST_CHOICES, withinOne } from './choices.ts'
import { attemptAt, CLOCKS_MS, isSameText, isText } from './common.ts'
import { type FieldType, type RecordField, seenFields, writtenFields } from './fields.ts'
import type { AppRequest } from '../schema/index.ts'
import type { AppFunction, AskedAnswer, FieldReader, FunctionParts } from './index.ts'
import { withMentions } from './mentions.ts'

type Asks = Pick<FunctionParts, 'ask'>
type Repo = { owner: string; name: string }

const PAGE = 100
/** GitHub keeps a text of at most so many characters. */
const MOST_OF_A_TEXT = 65_536
const MOST_OF_A_TITLE = 256
/** The largest file that a case takes. GitHub gives up to 100 MB. */
const MOST_BYTES = 50_000_000
const list = <T>(value: Json | undefined): T[] => (Array.isArray(value) ? (value as T[]) : [])
const textsIn = (value: Json | undefined): string[] => list<string>(value).filter(isText).map((one) => one.trim())
const loginOf = (value: Json | undefined): string | null => (isObject(value) && isText(value.login) ? value.login : null)
/** The account of a program is called `robot[bot]` in one answer and `robot` in another one. */
const isSamePerson = (one: string | null, other: string | null): boolean => one !== null && other !== null && one.replace(/\[bot\]$/, '').toLowerCase() === other.replace(/\[bot\]$/, '').toLowerCase()
const named = (names: readonly string[]): string => names.slice(0, 30).map((one) => `"${one}"`).join(', ') + (names.length > 30 ? ` and ${names.length - 30} more` : '')

// ── What an input names ───────────────────────────────────────────────────────

const REPO = /^[\w-]+\/[\w.-]+$/
/** `acme/shop`. Another word in the address would ask for something else. */
function repoOf(value: Json | undefined, field = 'repo'): Repo {
  if (typeof value !== 'string' || !REPO.test(value) || /\/\.{1,2}$/.test(value)) throw new BadInput(`"${field}" has to be the name of a repository with its owner, such as "acme/shop".`)
  const [owner, name] = value.split('/') as [string, string]
  return { owner, name }
}
const nameOf = ({ owner, name }: Repo): string => `${owner}/${name}`
function numberIn(input: JsonObject, field: 'issue' | 'pull'): number {
  const value = input[field]
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw new BadInput(`"${field}" has to be a number, such as 12.`)
  return value
}
const REPO_PATH = '/repos/{owner}/{name}'
const ISSUE_PATH = `${REPO_PATH}/issues/{issue}`

/** Answers without GraphQL's envelope. What it refuses is known by the description of the system. */
async function graph({ ask }: Asks, query: string, variables: JsonObject = {}): Promise<JsonObject> {
  const { value } = await ask({ method: 'POST', path: '/graphql', body: { query: '${input.query}', variables: '${input.variables}' } }, { query, variables }, { prepares: true, mayRepeat: true })
  return (value as JsonObject).data as JsonObject
}
/** Whose account this is. A program that is installed has one too, and only this way of asking tells it. */
const ownLogin = async (parts: Asks): Promise<string> => loginOf((await graph(parts, '{ viewer { login } }')).viewer)!

/** So many pages are read at most, which is ten thousand entries. */
const MOST_PAGES = 100
interface Paging {
  most: number
  /** Whether something after this page can still count. */
  goesOn?(page: readonly JsonObject[]): boolean
  /** Which entries count. */
  isWanted?(one: JsonObject): boolean
  /** Not everything was read. */
  onCut?(): void
}
async function pagesOf(ask: (page: number) => Promise<AskedAnswer>, { most, goesOn = () => true, isWanted = () => true, onCut }: Paging, listIn = (value: Json | undefined) => value): Promise<JsonObject[]> {
  const all: JsonObject[] = []
  for (let page = 1; all.length < most; page++) {
    const answer = await ask(page)
    const entries = listIn(answer.value)
    if (!Array.isArray(entries)) throw new TypeError('GitHub gave no list.')
    all.push(...(entries as JsonObject[]).filter(isWanted))
    // a page can be shorter than it was asked to be, and only the header says whether another one follows
    if (entries.length === 0 || !/rel="next"/.test(answer.headerOf('link') ?? '') || !goesOn(entries as JsonObject[])) break
    if (page === MOST_PAGES) {
      onCut?.()
      break
    }
  }
  return all
}

// ── An issue in our words ─────────────────────────────────────────────────────

const repoIn = (one: JsonObject): string => {
  const at = String(one.repository_url ?? one.issue_url ?? one.url)
  return /\/repos\/([^/]+\/[^/]+)/.exec(at)![1]!
}
const isPull = (one: JsonObject): boolean => isObject(one.pull_request)
/** `https://api.github.com/repos/acme/shop/issues/3` is `acme/shop#3`. */
const refIn = (address: Json | undefined): string | null => {
  const [, repo, number] = /\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)$/.exec(String(address ?? '')) ?? []
  return repo ? `${repo}#${number}` : null
}
const wordOf = (value: Json | undefined): string | null => (isObject(value) && isText(value.name) ? value.name : null)
const labelsOf = (one: JsonObject): string[] => list<string | JsonObject>(one.labels).map((label) => (typeof label === 'string' ? label : String(label.name)))

function ownFields(one: JsonObject, own: readonly RecordField[]): JsonObject {
  const values = new Map(list<JsonObject>(one.issue_field_values).map((value) => [String(value.issue_field_id), value]))
  return Object.fromEntries(own.map(({ name, key }) => {
    const value = values.get(key!)
    if (!value) return [name, null]
    return [name, value.data_type === 'multi_select' ? list<JsonObject>(value.multi_select_options).map((option) => option.name!) : value.data_type === 'single_select' ? wordOf(value.single_select_option) : value.value!]
  }))
}
/** What an issue and a pull request have in common. */
const sharedFrom = (one: JsonObject): JsonObject => ({
  repo: repoIn(one), title: one.title!, text: isText(one.body) ? one.body : null, author: loginOf(one.user), labels: labelsOf(one), assignees: list<JsonObject>(one.assignees).map((person) => loginOf(person)!),
  milestone: isObject(one.milestone) ? one.milestone.title! : null, comments: one.comments ?? 0, madeAt: one.created_at!, changedAt: one.updated_at!, closedAt: one.closed_at ?? null, link: one.html_url!,
})
const issueFrom = (one: JsonObject, own: readonly RecordField[] = []): JsonObject => ({
  ...sharedFrom(one), issue: one.number!, state: one.state!, reason: one.state === 'closed' ? (one.state_reason ?? null) : null, status: wordOf(one.status), kind: wordOf(one.type), parent: refIn(one.parent_issue_url),
  parts: isObject(one.sub_issues_summary) ? one.sub_issues_summary.total! : 0, more: ownFields(one, own),
})
const mergedAt = (one: JsonObject): Json => one.merged_at ?? (isObject(one.pull_request) ? (one.pull_request.merged_at ?? null) : null)
const pullFrom = (one: JsonObject): JsonObject => ({ ...sharedFrom(one), pull: one.number!, state: mergedAt(one) !== null ? 'merged' : one.state!, isDraft: one.draft === true, mergedAt: mergedAt(one) })

const wantedFields = async ({ own, fields }: Pick<FunctionParts, 'own' | 'fields'>): Promise<RecordField[]> => (own.length === 0 ? [] : seenFields(await fields('issue', own), own))

// ── Finding ──────────────────────────────────────────────────────────────────

/** GitHub takes at most five AND, OR and NOT in one question. */
const MOST_REPOS = 6
/** The search gives its first thousand, and no more. */
const MOST_FOUND = 1_000

/** A value in the language of the search. It knows no way to write a quotation mark inside of one. */
function quoted(value: string, field: string): string {
  if (/["\r\n]/.test(value)) throw new BadInput(`"${field}" holds a quotation mark or a new line, and the search of GitHub cannot look for one.`)
  return `"${value.trim()}"`
}
/** Each word by itself, so that "is:open", "-old" and "OR" are words and no orders. */
const wordsIn = (value: string): string[] => value.replaceAll('"', ' ').split(/\s+/).filter((one) => /[\p{L}\p{N}]/u.test(one)).map((one) => `"${one}"`)
const LOGIN = /^[A-Za-z0-9][\w-]*(?:\[bot\])?$/
/** The account of a program is written in another way in the search. */
function personFor(value: Json | undefined, field: string): string {
  const login = String(value).replace(/^@/, '')
  if (!LOGIN.test(login)) throw new BadInput(`"${field}" has to be the name with which somebody signs in to GitHub, such as "octocat".`)
  return login
}
const inSearch = (login: string): string => (login.endsWith('[bot]') ? `app/${login.slice(0, -5)}` : login)
const since = (value: string, field: string): string => {
  if (Number.isNaN(Date.parse(value))) throw new BadInput(`"${field}" is no time.`)
  return new Date(value).toISOString().replace(/\.\d{3}Z$/, 'Z')
}

type What = 'issue' | 'pull'
const STATES: Readonly<Record<string, string>> = { open: 'is:open', closed: 'is:closed', merged: 'is:merged' }

function questionOf(input: JsonObject, what: What): string {
  const { words, owner, labels, kind, status, assignee, author, milestone, changedSince, madeSince, state, query } = input
  const repos = textsIn(input.repos).map((one) => nameOf(repoOf(one, 'repos')))
  if (repos.length > MOST_REPOS) throw new BadInput(`"repos" has at most ${MOST_REPOS} repositories: GitHub takes no more at once. Name their "owner", or ask again for the others.`)
  if (repos.length === 0 && !isText(owner)) throw new BadInput('Say where to look: in "repos", or in all repositories of an "owner". Without one of them, GitHub would look in everything that is public.')
  const all = [
    `is:${what === 'issue' ? 'issue' : 'pr'}`,
    ...(repos.length > 0 ? [repos.length === 1 ? `repo:${repos[0]!}` : `(${repos.map((one) => `repo:${one}`).join(' OR ')})`] : []), ...(isText(owner) ? [`user:${personFor(owner, 'owner')}`] : []),
    // GitHub also calls a merged one closed
    ...(isText(state) ? [what === 'pull' && state === 'closed' ? 'is:closed is:unmerged' : STATES[state]!] : []),
    ...textsIn(labels).map((one) => `label:${quoted(one, 'labels')}`), ...(isText(kind) ? [`type:${quoted(kind, 'kind')}`] : []), ...(isText(status) ? [`status:${quoted(status, 'status')}`] : []),
    ...(isText(assignee) ? [`assignee:${inSearch(personFor(assignee, 'assignee'))}`] : []), ...(isText(author) ? [`author:${inSearch(personFor(author, 'author'))}`] : []), ...(isText(milestone) ? [`milestone:${quoted(milestone, 'milestone')}`] : []),
    ...(isText(changedSince) ? [`updated:>=${since(changedSince, 'changedSince')}`] : []), ...(isText(madeSince) ? [`created:>=${since(madeSince, 'madeSince')}`] : []),
    ...(isText(query) ? [`(${ownQuery(query)})`] : []), ...(isText(words) ? wordsIn(words) : []),
  ]
  return all.join(' ')
}
/** It stands in brackets, so it narrows the question and cannot widen it. */
function ownQuery(query: string): string {
  let depth = 0
  for (const [sign] of query.replaceAll(/"[^"]*"/g, '').matchAll(/[()]/g)) {
    depth += sign === '(' ? 1 : -1
    if (depth < 0) break
  }
  if (depth !== 0 || (query.match(/"/g)?.length ?? 0) % 2 === 1) throw new BadInput('"query" has a bracket or a quotation mark without the other one.')
  return query.trim()
}

/** What the list of one repository can answer. It knows at once what was changed, and the search is some seconds or minutes behind. */
const byList = ({ words, owner, status, milestone, madeSince, query, repos, labels }: JsonObject): boolean =>
  textsIn(repos).length === 1 && ![words, owner, status, milestone, madeSince, query].some(isText) && !textsIn(labels).some((one) => one.includes(','))

const found = (what: What): AppFunction => async (parts) => {
  const { input, ask, note, limit } = parts
  const [most, own] = [limit + 1, what === 'issue' ? await wantedFields(parts) : []]
  const shown = (all: readonly JsonObject[]): JsonObject => ({ found: all.map((one) => (what === 'issue' ? issueFrom(one, own) : pullFrom(one))) })
  const question = questionOf(input, what)
  if (byList(input)) {
    const { state, labels, kind, assignee, author, changedSince } = input
    const isWanted = (one: JsonObject) => isPull(one) === (what === 'pull') && (state !== 'merged' || mergedAt(one) !== null) && (state !== 'closed' || what === 'issue' || mergedAt(one) === null)
    const query = {
      state: isText(state) ? (state === 'open' ? 'open' : 'closed') : 'all', sort: 'updated', direction: 'desc', per_page: PAGE, ...(textsIn(labels).length > 0 && { labels: textsIn(labels).join(',') }), ...(isText(kind) && { type: kind }),
      ...(isText(assignee) && { assignee: personFor(assignee, 'assignee') }), ...(isText(author) && { creator: personFor(author, 'author') }), ...(isText(changedSince) && { since: since(changedSince, 'changedSince') }),
    }
    // issues and pull requests stand in one list, so a page can hold few of those that are wanted
    const all = await pagesOf((page) => ask({ method: 'GET', path: `${REPO_PATH}/issues`, query: { ...query, page } }, { ...repoOf(textsIn(input.repos)[0]) }), { most, isWanted, onCut: () => note(`Only the ${MOST_PAGES * PAGE} newest issues and pull requests were read. Ask for less at once.`) })
    return shown(all.slice(0, most))
  }
  let [total, isCut] = [0, false]
  const all = await pagesOf((page) => ask({ method: 'GET', path: '/search/issues', query: { q: '${input.question}', advanced_search: true, sort: 'updated', order: 'desc', per_page: PAGE, page } }, { question }), { most: Math.min(most, MOST_FOUND) }, (value) => {
    const answer = value as { total_count: number; incomplete_results: boolean; items: JsonObject[] }
    total = answer.total_count
    isCut ||= answer.incomplete_results
    return answer.items
  })
  if (isCut) note('GitHub did not finish the search in its time, so there may be more. Ask for less at once.')
  return { ...shown(all.slice(0, most)), ...(all.length < most && total > all.length && all.length >= MOST_FOUND && { more: true }) }
}

const readIssue: AppFunction = async (parts) => {
  const { input, ask } = parts
  const own = await wantedFields(parts)
  const { value } = await ask({ method: 'GET', path: ISSUE_PATH }, { ...repoOf(input.repo), issue: numberIn(input, 'issue') })
  const one = value as JsonObject
  if (isPull(one)) throw new BadInput(`${input.issue} is a pull request, and not an issue. There is an action of its own for it.`)
  return issueFrom(one, own)
}

// ── What a repository has ────────────────────────────────────────────────────

interface There {
  repo: string
  about: string | null
  branch: string | null
  isPrivate: boolean
  hasIssues: boolean
  /** Null: the account is a program, and GitHub does not say it. */
  role: string | null
  labels: string[]
  milestones: Array<{ number: number; title: string }>
  kinds: string[]
  statuses: string[]
  fields: RecordField[]
}
const FIELD_PARTS = '__typename ... on IssueFieldSingleSelect { fullDatabaseId name description options { name } } ... on IssueFieldMultiSelect { fullDatabaseId name description options { name } } ... on IssueFieldText { fullDatabaseId name description } ... on IssueFieldNumber { fullDatabaseId name description } ... on IssueFieldDate { fullDatabaseId name description }'
const FIELDS_PART = `issueFields(first: 100) { nodes { ${FIELD_PARTS} } }`
const THERE = `query ($owner: String!, $name: String!, $after: String) { repository(owner: $owner, name: $name) {
  nameWithOwner description isPrivate hasIssuesEnabled viewerPermission defaultBranchRef { name }
  labels(first: 100, after: $after) { nodes { name } pageInfo { hasNextPage endCursor } } milestones(first: 100, states: [OPEN]) { nodes { number title } }
  issueTypes(first: 100) { nodes { name isEnabled } } planningStatuses(first: 100) { nodes { name } } ${FIELDS_PART} } }`
const FIELDS_THERE = `query ($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${FIELDS_PART} } }`
const nodesIn = (value: Json | undefined): JsonObject[] => (isObject(value) ? list<JsonObject | null>(value.nodes).filter((one) => one !== null) : [])

const FIELD_TYPES: Readonly<Record<string, FieldType>> = { IssueFieldText: 'text', IssueFieldNumber: 'decimal', IssueFieldDate: 'date', IssueFieldSingleSelect: 'choice', IssueFieldMultiSelect: 'choices' }
function fieldFrom(one: JsonObject): RecordField[] {
  const type = FIELD_TYPES[String(one.__typename)]
  if (!type) return []
  const id = String(one.fullDatabaseId)
  return [{
    name: `field_${id}`, key: id, title: String(one.name), type, ...(isText(one.description) && { about: one.description }),
    ...(one.options !== undefined && { choices: list<JsonObject>(one.options).map(({ name }) => ({ value: String(name), title: String(name) })) }),
  }]
}

/** Everything that somebody can choose for an issue there. */
const fieldsIn = (repository: JsonObject): RecordField[] => nodesIn(repository.issueFields).flatMap(fieldFrom)
async function thereIn(parts: Asks, repo: Repo): Promise<There> {
  const labels: string[] = []
  for (let after: Json = null; ; ) {
    const one = (await graph(parts, THERE, { ...repo, after })).repository as JsonObject
    labels.push(...nodesIn(one.labels).map(({ name }) => String(name)))
    const { hasNextPage, endCursor } = (one.labels as JsonObject | null)?.pageInfo as { hasNextPage: boolean; endCursor: string } ?? { hasNextPage: false }
    if (hasNextPage && endCursor !== after) {
      after = endCursor
      continue
    }
    return {
      repo: String(one.nameWithOwner), about: isText(one.description) ? one.description : null, branch: wordOf(one.defaultBranchRef), isPrivate: one.isPrivate === true, hasIssues: one.hasIssuesEnabled === true,
      role: isText(one.viewerPermission) ? one.viewerPermission : null, labels, milestones: nodesIn(one.milestones).map(({ number, title }) => ({ number: Number(number), title: String(title) })),
      kinds: nodesIn(one.issueTypes).filter(({ isEnabled }) => isEnabled !== false).map(({ name }) => String(name)), statuses: nodesIn(one.planningStatuses).map(({ name }) => String(name)), fields: fieldsIn(one),
    }
  }
}
const readRepository: AppFunction = async ({ input, ask }) => {
  const { milestones, fields, role: _role, ...there } = await thereIn({ ask }, repoOf(input.repo))
  return { ...there, milestones: milestones.map(({ title }) => title), fields: fields.map(({ name, title, choices = [] }) => ({ field: name, title, choices: choices.map(({ value }) => value) })) } as unknown as JsonObject
}

const OWN_REPOS: AppRequest = { method: 'GET', path: '/user/repos', query: { sort: 'pushed', per_page: PAGE, page: '${input.page}' } }
/** Every repository that the account has been given. A program that is installed is not somebody, and has a list of its own. */
async function reposOf({ ask }: Asks, most: number, isWanted: (one: JsonObject) => boolean): Promise<JsonObject[]> {
  let isProgram = false
  const all = await pagesOf(async (page) => {
    if (!isProgram) {
      const answer = await ask(OWN_REPOS, { page }, { takes: page === 1 ? [403] : [] })
      if (answer.status < 400) return answer
      // any other refusal, such as one of a limit, is one for whoever asks
      if (!/by integration/i.test(JSON.stringify(answer.value) ?? '')) return ask(OWN_REPOS, { page })
      isProgram = true
    }
    return ask({ method: 'GET', path: '/installation/repositories', query: { per_page: PAGE, page } })
  }, { most, isWanted }, (value) => (Array.isArray(value) ? value : (value as JsonObject).repositories))
  return all.slice(0, most)
}
const findRepositories: AppFunction = async ({ input, ask, limit }) => {
  const words = isText(input.words) ? input.words.toLowerCase().split(/\s+/) : []
  const all = await reposOf({ ask }, limit + 1, (one) => { const text = `${String(one.full_name)} ${String(one.description ?? '')}`.toLowerCase(); return words.every((word) => text.includes(word)) })
  return { repos: all.map((one) => ({ repo: one.full_name!, about: one.description ?? null, isPrivate: one.private === true, isArchived: one.archived === true, language: one.language ?? null, changedAt: one.pushed_at ?? one.updated_at!, link: one.html_url! })) }
}

const PEOPLE = 'query ($owner: String!, $name: String!, $words: String, $first: Int!, $after: String) { repository(owner: $owner, name: $name) { assignableUsers(first: $first, after: $after, query: $words) { nodes { login name } pageInfo { hasNextPage endCursor } } } }'
const findPeople: AppFunction = async ({ input, ask, limit }) => {
  const people: JsonObject[] = []
  for (let after: Json = null; people.length <= limit; ) {
    const { assignableUsers } = (await graph({ ask }, PEOPLE, { ...repoOf(input.repo), words: isText(input.words) ? input.words : null, first: Math.min(PAGE, limit + 1 - people.length), after })).repository as JsonObject
    people.push(...nodesIn(assignableUsers).map(({ login, name }) => ({ person: login!, name: isText(name) ? name : null })))
    const { hasNextPage, endCursor } = (assignableUsers as JsonObject).pageInfo as { hasNextPage: boolean; endCursor: string }
    if (!hasNextPage || endCursor === after) break
    after = endCursor
  }
  return { people }
}

/** Fields of issues belong to an organisation, so all of its repositories have the same ones. */
export const FIELDS: FieldReader = {
  async of(kind, { ask }) {
    if (kind !== 'issue') return null
    const owners = new Map<string, Repo>()
    for (const { full_name: name, owner } of await reposOf({ ask }, 5 * PAGE, (one) => (one.owner as JsonObject).type === 'Organization')) if (!owners.has(loginOf(owner)!)) owners.set(loginOf(owner)!, repoOf(name))
    if (owners.size === 0) throw new NotAllowed('GitHub shows this account no repository of an organisation, and only an organisation has fields of its own.')
    const all: Array<{ owner: string; fields: RecordField[] }> = []
    for (const [owner, repo] of [...owners].slice(0, 20)) all.push({ owner, fields: fieldsIn((await graph({ ask }, FIELDS_THERE, { ...repo })).repository as JsonObject) })
    const having = all.filter(({ fields }) => fields.length > 0)
    return { kind, title: 'Issue', fields: having.flatMap(({ owner, fields }) => fields.map((one) => (having.length > 1 ? { ...one, title: `${one.title} (${owner})` } : one))) }
  },
}

/** What a repository has for its issues. The repository itself comes first: each has other labels. */
const inRepo = (names: (there: There) => readonly string[]): ChoicesOf[string] => async (parts) => eachOnce(names(await thereIn(parts, repoOf(withinOne(parts, 'repo')))).map((name) => ({ name })))
export const CHOICES: ChoicesOf = {
  repo: async ({ ask }) => (await reposOf({ ask }, MOST_CHOICES, ({ archived }) => archived !== true)).map((one) => ({ value: String(one.full_name), title: String(one.full_name), ...(isText(one.description) && { about: one.description }) })),
  kind: inRepo(({ kinds }) => kinds),
  status: inRepo(({ statuses }) => statuses),
  label: inRepo(({ labels }) => labels),
  milestone: inRepo(({ milestones }) => milestones.map(({ title }) => title)),
}

// ── Making and changing an issue ─────────────────────────────────────────────

const PERSON = /^[A-Za-z0-9][\w-]*(?:\[bot\])?(?:\/[\w.-]+)?$/
/** A text as GitHub has it: somebody is named with "@" and the name with which they sign in, and a team with its organisation before it. */
function textOf(value: string, field = 'text'): string {
  const text = withMentions(value, (id) => {
    if (!PERSON.test(id)) throw new BadInput(`"${field}" names somebody with "mention:${id}", and that is no name on GitHub, such as "octocat".`)
    return `@${id}`
  })
  if (text.length > MOST_OF_A_TEXT) throw new BadInput(`"${field}" has at most ${MOST_OF_A_TEXT} characters.`)
  return text
}
function titleOf(value: Json | undefined): string {
  if (!isText(value) || /[\r\n]/.test(value)) throw new BadInput('"title" has to be one line with something in it.')
  if ([...value.trim()].length > MOST_OF_A_TITLE) throw new BadInput(`"title" has at most ${MOST_OF_A_TITLE} characters.`)
  return value.trim()
}
/** The one with these letters, as it is written over there. */
function chosen(value: string, all: readonly string[], field: string, repo: string): string {
  const one = all.find((there) => there.toLowerCase() === value.trim().toLowerCase())
  if (one === undefined) throw new BadInput(all.length === 0 ? `"${field}" cannot be chosen: ${repo} has none.` : `${repo} does not have "${value}" for "${field}". It has: ${named(all)}.`)
  return one
}

/** What only somebody with a role may set, by the name of the input and of GitHub's field. */
const SET: Readonly<Record<string, string>> = { labels: 'labels', addLabels: 'labels', removeLabels: 'labels', assignees: 'assignees', milestone: 'milestone', kind: 'type', status: 'status', more: 'issue_field_values', parent: 'parent_issue_id' }
const isGiven = (value: Json | undefined): boolean => value !== undefined && !(isObject(value) && Object.keys(value).length === 0)

const moreIn = (input: JsonObject): JsonObject => (isObject(input.more) ? input.more : {})
/** A field that nobody has is refused before anything is asked. Whether the organisation of this repository has it comes afterwards. */
async function checkFields({ input, fields }: Pick<FunctionParts, 'input' | 'fields'>): Promise<void> {
  const more = moreIn(input)
  if (Object.keys(more).length > 0) writtenFields(await fields('issue', Object.keys(more)), more, { isNew: false })
}
/** The part of an issue that only somebody with a role may set. `gone`: the fields that the change empties, by their numbers. */
async function setBy(parts: Asks, input: JsonObject, repo: Repo, before: JsonObject | null): Promise<{ body: JsonObject; gone: string[] }> {
  const given = Object.keys(SET).filter((one) => isGiven(input[one]))
  if (given.length === 0) return { body: {}, gone: [] }
  const there = await thereIn(parts, repo)
  if (there.role === 'READ') throw new NotAllowed(`The account may not set ${named(given)} in ${there.repo}: this takes the role "Triage" there, or more. Nothing was changed.`)
  const body: JsonObject = {}
  if (isGiven(input.labels) || isGiven(input.addLabels) || isGiven(input.removeLabels)) {
    const gone = new Set(textsIn(input.removeLabels).map((one) => one.toLowerCase()))
    const kept = input.labels === undefined ? (before ? labelsOf(before) : []) : []
    const wanted = [...textsIn(input.labels), ...textsIn(input.addLabels)].map((one) => chosen(one, there.labels, 'labels', there.repo))
    body.labels = [...new Set([...kept.filter((one) => !gone.has(one.toLowerCase())), ...wanted])]
  }
  if (isGiven(input.assignees)) {
    const people = textsIn(input.assignees).map((one) => personFor(one, 'assignees'))
    if (people.length > 10) throw new BadInput('"assignees" has at most 10 people: GitHub takes no more.')
    for (const person of people) {
      const { status } = await parts.ask({ method: 'GET', path: `${REPO_PATH}/assignees/{person}` }, { ...repo, person }, { takes: [404] })
      if (status === 404) throw new BadInput(`"${person}" cannot have an issue of ${there.repo}: GitHub knows nobody with this name who works there.`)
    }
    body.assignees = people
  }
  if (input.milestone !== undefined) {
    const title = isText(input.milestone) ? chosen(input.milestone, there.milestones.map((one) => one.title), 'milestone', there.repo) : null
    body.milestone = title === null ? null : there.milestones.find((one) => one.title === title)!.number
  }
  if (input.kind !== undefined) body.type = isText(input.kind) ? chosen(input.kind, there.kinds, 'kind', there.repo) : null
  if (isText(input.status)) body.status = chosen(input.status, there.statuses, 'status', there.repo)
  const values = writtenFields({ kind: 'issue', title: 'Issue', fields: there.fields }, moreIn(input), { isNew: false })
  const gone = Object.keys(values).filter((id) => values[id] === null || (Array.isArray(values[id]) && values[id].length === 0))
  const written = Object.entries(values).filter(([id]) => !gone.includes(id)).map(([id, value]) => ({ field_id: Number(id), value }))
  if (written.length > 0) body.issue_field_values = written
  if (isText(input.parent)) body.parent_issue_id = await numberOver(parts, input.parent, repo)
  return { body, gone }
}
/** `#12` in the same repository, or `acme/shop#12`: the number that GitHub has for it everywhere. */
async function numberOver({ ask }: Asks, ref: string, repo: Repo, field = 'parent'): Promise<number> {
  const [, place, number] = /^(?:([\w-]+\/[\w.-]+)?#)?(\d+)$/.exec(ref.trim()) ?? []
  if (number === undefined) throw new BadInput(`"${field}" has to be the number of an issue, such as "#12", or "acme/shop#12" in another repository.`)
  const { value } = await ask({ method: 'GET', path: ISSUE_PATH }, { ...(place === undefined ? repo : repoOf(place, field)), issue: Number(number) })
  return Number((value as JsonObject).id)
}

/** What GitHub has left out although it said yes. */
function leftOut(body: JsonObject, there: JsonObject): string[] {
  const has = (field: string): boolean => {
    const wanted = body[field]!
    switch (field) {
      case 'labels': return list<string>(wanted).every((one) => labelsOf(there).some((label) => label.toLowerCase() === one.toLowerCase()))
      case 'assignees': return list<string>(wanted).every((one) => list<JsonObject>(there.assignees).some((person) => isSamePerson(loginOf(person), one)))
      case 'milestone': return (isObject(there.milestone) ? there.milestone.number : null) === wanted
      case 'type': return wordOf(there.type) === wanted
      case 'status': return there.status === undefined || wordOf(there.status) === wanted
      case 'issue_field_values': return there.issue_field_values === undefined || list<JsonObject>(wanted).every(({ field_id: id }) => list<JsonObject>(there.issue_field_values).some((one) => one.issue_field_id === id))
      default: return true
    }
  }
  const names = Object.keys(body).filter((field) => !has(field))
  return [...new Set(names.map((field) => (field === 'issue_field_values' ? 'more' : field === 'type' ? 'kind' : field)))]
}
const tellLeftOut = (note: FunctionParts['note'], body: JsonObject, there: JsonObject): void => {
  const names = leftOut(body, there)
  if (names.length > 0) note(`GitHub has done it without ${named(names)}: the account may not set this.`)
}

/** What was there before our call, written down so that no other one with the same words is taken for ours. A number that is not there yet is a newer one. */
async function noteLast({ ask, writeDown }: Pick<FunctionParts, 'ask' | 'writeDown'>, path: string, repo: Repo, number: 'id' | 'number'): Promise<void> {
  const { value } = await ask({ method: 'GET', path, query: { ...(number === 'number' && { state: 'all' }), sort: 'created', direction: 'desc', per_page: 1 } }, { ...repo }, { prepares: true, mayRepeat: true })
  await writeDown({ after: Number(list<JsonObject>(value)[0]?.[number] ?? 0) })
}
/** Whether it can be ours: it came after what was there before. If that was not written down, its time has to do. */
const isAfter = ({ known, run }: Pick<FunctionParts, 'known' | 'run'>, number: 'id' | 'number') => (one: JsonObject): boolean =>
  typeof known?.after === 'number' ? Number(one[number]) > known.after : Date.parse(String(one.created_at)) >= Date.parse(attemptAt(run)) - CLOCKS_MS

const makeIssue: AppFunction = async ({ input, ask, note, fields, writeDown }) => {
  await checkFields({ input, fields })
  const repo = repoOf(input.repo)
  const { body: set } = await setBy({ ask }, input, repo, null)
  const body = { title: titleOf(input.title), ...(isText(input.text) && { body: textOf(input.text) }), ...set }
  await noteLast({ ask, writeDown }, `${REPO_PATH}/issues`, repo, 'number')
  const { value } = await ask({ method: 'POST', path: `${REPO_PATH}/issues`, body: '${input.body}' }, { ...repo, body })
  tellLeftOut(note, set, value as JsonObject)
  return { repo: nameOf(repo), issue: (value as JsonObject).number!, link: (value as JsonObject).html_url! }
}
/** The newest first, until they are older than our attempt. */
async function madeSince({ ask }: Asks, path: string, values: JsonObject, from: number, query: Record<string, string> = {}): Promise<JsonObject[]> {
  const all = await pagesOf((page) => ask({ method: 'GET', path, query: { ...query, sort: 'created', direction: 'desc', per_page: PAGE, page } }, values), { most: 100 * PAGE, goesOn: (page) => Date.parse(String(page.at(-1)!.created_at)) >= from })
  return all.filter((one) => Date.parse(String(one.created_at)) >= from)
}
const madeIssue: AppFunction = async ({ input, run, ask, known }) => {
  const repo = repoOf(input.repo)
  const me = await ownLogin({ ask })
  const all = await madeSince({ ask }, `${REPO_PATH}/issues`, { ...repo }, Date.parse(attemptAt(run)) - CLOCKS_MS, { state: 'all' })
  const [title, text] = [titleOf(input.title), isText(input.text) ? textOf(input.text) : '']
  return { found: all.filter(isAfter({ known, run }, 'number')).filter((one) => !isPull(one) && isSamePerson(loginOf(one.user), me) && one.title === title && isSameText('text', text, one.body)).map((one) => ({ repo: nameOf(repo), issue: one.number!, link: one.html_url! })) }
}

async function issueAt({ ask }: Asks, input: JsonObject): Promise<JsonObject> {
  return (await ask({ method: 'GET', path: ISSUE_PATH }, { ...repoOf(input.repo), issue: numberIn(input, 'issue') })).value as JsonObject
}
const addedTo = (before: string, text: string): string => (before.trim() === '' ? text : `${before.trimEnd()}\n\n${text}`)

/** The fields of a change that need no role, as whoever has made the issue may write them. */
function plainChange(input: JsonObject, before: JsonObject): JsonObject {
  if (isText(input.addText) && input.text !== undefined) throw new BadInput('Give "text" or "addText", and not both.')
  const text = isText(input.addText) ? textOf(addedTo(String(before.body ?? ''), textOf(input.addText, 'addText')), 'addText') : input.text === undefined ? null : isText(input.text) ? textOf(input.text) : ''
  return { ...(input.title !== undefined && { title: titleOf(input.title) }), ...(text !== null && { body: text }) }
}
const changeIssue: AppFunction = async ({ input, run, ask, note, fields }) => {
  await checkFields({ input, fields })
  const repo = repoOf(input.repo)
  if (Object.keys(input).every((name) => name === 'repo' || name === 'issue' || !isGiven(input[name]))) throw new BadInput('Say what to change: nothing here does.')
  const before = await issueAt({ ask }, input)
  if (isText(run.version) && before.updated_at !== run.version) throw new ChangedThere('Somebody has changed this issue since it was read, or written a comment. Read it again.')
  const { body: set, gone } = await setBy({ ask }, input, repo, before)
  const body = { ...plainChange(input, before), ...set }
  if (Object.keys(body).length > 0) {
    const { value } = await ask({ method: 'PATCH', path: ISSUE_PATH, body: '${input.body}' }, { ...repo, issue: before.number!, body })
    tellLeftOut(note, set, value as JsonObject)
  }
  for (const id of gone) await ask({ method: 'DELETE', path: `${ISSUE_PATH}/issue-field-values/{id}` }, { ...repo, issue: before.number!, id }, { takes: [404] })
  return {}
}
const changedIssue: AppFunction = async ({ input, ask, fields }) => {
  await checkFields({ input, fields })
  const repo = repoOf(input.repo)
  const there = await issueAt({ ask }, input)
  const { addText, ...rest } = input
  const { body: set, gone } = await setBy({ ask }, input, repo, there)
  const plain = plainChange(rest, there)
  const isThere = (plain.title === undefined || plain.title === there.title) && (plain.body === undefined || isSameText('text', String(plain.body), there.body))
    && (!isText(addText) || squeezedEnd(String(there.body ?? ''), textOf(addText, 'addText')))
    // in place of those that were there, so nothing else may stand beside them
    && (set.labels === undefined || list<string>(set.labels).length === labelsOf(there).length) && (set.assignees === undefined || list<string>(set.assignees).length === list(there.assignees).length)
    && leftOut(set, there).length === 0 && valuesAre(set, there) && !list<JsonObject>(there.issue_field_values).some((one) => gone.includes(String(one.issue_field_id)))
  return { found: isThere ? [{}] : [] }
}
const squeezedEnd = (text: string, end: string): boolean => text.replaceAll('\r\n', '\n').trimEnd().endsWith(end.replaceAll('\r\n', '\n').trimEnd())
function valuesAre(set: JsonObject, there: JsonObject): boolean {
  const wanted = list<{ field_id: number; value: Json }>(set.issue_field_values)
  const now = ownFields(there, wanted.map(({ field_id: id }) => ({ name: String(id), key: String(id), title: '', type: 'text' })))
  const same = (one: Json | undefined) => JSON.stringify(Array.isArray(one) ? [...one].sort() : one)
  return wanted.every(({ field_id: id, value }) => same(now[String(id)]) === same(value))
}

const labelIssue: AppFunction = async ({ input, ask }) => {
  const values = { ...repoOf(input.repo), issue: numberIn(input, 'issue') }
  const [add, remove] = [textsIn(input.add), textsIn(input.remove)]
  if (add.length + remove.length === 0) throw new BadInput('Say which labels to add ("add") or to take away ("remove").')
  const { body } = await setBy({ ask }, { addLabels: add }, repoOf(input.repo), null)
  if (add.length > 0) await ask({ method: 'POST', path: `${ISSUE_PATH}/labels`, body: { labels: '${input.labels}' } }, { ...values, labels: body.labels! })
  for (const label of remove) await ask({ method: 'DELETE', path: `${ISSUE_PATH}/labels/{label}` }, { ...values, label }, { takes: [404] })
  return {}
}
const labelledIssue: AppFunction = async ({ input, ask }) => {
  const there = labelsOf(await issueAt({ ask }, input)).map((one) => one.toLowerCase())
  return { found: textsIn(input.add).every((one) => there.includes(one.toLowerCase())) && !textsIn(input.remove).some((one) => there.includes(one.toLowerCase())) ? [{}] : [] }
}

const closeIssue: AppFunction = async ({ input, ask }) => {
  const repo = repoOf(input.repo)
  if ((input.reason === 'duplicate') !== isText(input.duplicateOf)) throw new BadInput('"reason" is "duplicate" together with "duplicateOf", which names the issue that stays.')
  const twin = isText(input.duplicateOf) ? await numberOver({ ask }, input.duplicateOf, repo, 'duplicateOf') : null
  await ask({ method: 'PATCH', path: ISSUE_PATH, body: '${input.body}' }, { ...repo, issue: numberIn(input, 'issue'), body: { state: 'closed', state_reason: input.reason ?? 'completed', ...(twin !== null && { duplicate_issue_id: twin }) } })
  return {}
}
const isInState = (state: 'open' | 'closed'): AppFunction => async ({ input, ask }) => ({ found: (await issueAt({ ask }, input)).state === state ? [{}] : [] })
const reopenIssue: AppFunction = async ({ input, ask }) => {
  await ask({ method: 'PATCH', path: ISSUE_PATH, body: { state: 'open' } }, { ...repoOf(input.repo), issue: numberIn(input, 'issue') })
  return {}
}

// ── Comments ─────────────────────────────────────────────────────────────────

const commentFrom = (one: JsonObject): JsonObject => ({ comment: String(one.id), by: loginOf(one.user), text: String(one.body ?? ''), at: one.created_at!, changedAt: one.updated_at!, link: one.html_url! })
const readComments: AppFunction = async ({ input, ask, limit }) => {
  const values = { ...repoOf(input.repo), issue: numberIn(input, 'issue') }
  const pageOf = (page: number) => ask({ method: 'GET', path: `${ISSUE_PATH}/comments`, query: { per_page: PAGE, page } }, values)
  if (input.newestFirst !== true) return { comments: (await pagesOf(pageOf, { most: limit + 1 })).slice(0, limit + 1).map(commentFrom) }
  // GitHub gives them with the oldest first, and the issue says how many there are
  const { comments: count } = await issueAt({ ask }, input)
  const all: JsonObject[] = []
  for (let page = Math.max(1, Math.ceil(Number(count) / PAGE)); page > 0 && all.length <= limit; page--) all.push(...list<JsonObject>((await pageOf(page)).value).reverse())
  return { comments: all.slice(0, limit + 1).map(commentFrom) }
}
const commentOf = (input: JsonObject): string => {
  if (!/^\d+$/.test(String(input.comment))) throw new BadInput('"comment" has to be the number of a comment.')
  return String(input.comment)
}
const writeComment: AppFunction = async ({ input, ask, writeDown }) => {
  if (!isText(input.text)) throw new BadInput('The text is empty.')
  const [repo, issue, text] = [repoOf(input.repo), numberIn(input, 'issue'), textOf(input.text)]
  await noteLast({ ask, writeDown }, `${REPO_PATH}/issues/comments`, repo, 'id')
  const { value } = await ask({ method: 'POST', path: `${ISSUE_PATH}/comments`, body: { body: '${input.text}' } }, { ...repo, issue, text })
  return { repo: nameOf(repo), comment: String((value as JsonObject).id), link: (value as JsonObject).html_url! }
}
const commented: AppFunction = async ({ input, run, ask, known }) => {
  const from = Date.parse(attemptAt(run)) - CLOCKS_MS
  const [repo, me] = [repoOf(input.repo), await ownLogin({ ask })]
  const all = await pagesOf((page) => ask({ method: 'GET', path: `${ISSUE_PATH}/comments`, query: { since: new Date(from).toISOString().replace(/\.\d{3}Z$/, 'Z'), per_page: PAGE, page } }, { ...repo, issue: numberIn(input, 'issue') }), { most: 100 * PAGE })
  return { found: all.filter(isAfter({ known, run }, 'id')).filter((one) => isSamePerson(loginOf(one.user), me) && isSameText('text', textOf(String(input.text)), one.body)).map((one) => ({ repo: nameOf(repo), comment: String(one.id), link: one.html_url! })) }
}
const deleteComment: AppFunction = async ({ input, ask }) => {
  await ask({ method: 'DELETE', path: `${REPO_PATH}/issues/comments/{comment}` }, { ...repoOf(input.repo), comment: commentOf(input) })
  return {}
}
const goneComment: AppFunction = async ({ input, ask }) => {
  const { status } = await ask({ method: 'GET', path: `${REPO_PATH}/issues/comments/{comment}` }, { ...repoOf(input.repo), comment: commentOf(input) }, { takes: [404, 410] })
  return { found: status < 400 ? [] : [{}] }
}

// ── The files of a repository ────────────────────────────────────────────────

/** The way to a file with each of its folders by itself, so that a slash stays one. */
function wayTo(value: Json | undefined, isNeeded = true): { path: string; values: JsonObject; way: string } {
  const way = String(value ?? '').replaceAll(/^\/+|(?<!\/)\/+$/g, '')
  const parts = way === '' ? [] : way.split('/')
  if ((isNeeded && parts.length === 0) || parts.some((one) => one === '' || one === '.' || one === '..')) throw new BadInput('"path" has to be the way to a file in the repository, such as "docs/start.md".')
  return { way, path: parts.map((_, at) => `/{part${at}}`).join(''), values: Object.fromEntries(parts.map((one, at) => [`part${at}`, one])) }
}
const branchIn = (input: JsonObject): Record<string, string> => (isText(input.branch) ? { ref: '${input.branch}' } : {})
const contents = ({ ask }: Asks, input: JsonObject, to: ReturnType<typeof wayTo>, how: Parameters<FunctionParts['ask']>[2] = {}, headers?: Record<string, string>): Promise<AskedAnswer> =>
  ask({ method: 'GET', path: `${REPO_PATH}/contents${to.path}`, query: branchIn(input), ...(headers && { headers }) }, { ...repoOf(input.repo), ...to.values, branch: input.branch ?? null }, how)

const KINDS: Readonly<Record<string, string>> = { file: 'file', dir: 'folder', symlink: 'link', submodule: 'repository', blob: 'file', tree: 'folder', commit: 'repository' }
const findFiles: AppFunction = async ({ input, ask, note, limit }) => {
  const to = wayTo(input.folder, false)
  const from = (one: JsonObject): JsonObject => ({ path: one.path!, kind: KINDS[String(one.type)] ?? 'file', bytes: one.size ?? null })
  if (!isText(input.words)) {
    const { value } = await contents({ ask }, input, to)
    if (!Array.isArray(value)) throw new BadInput(`"${to.way}" is a file, and not a folder.`)
    if (value.length >= MOST_FOUND) note('GitHub gives the first 1,000 entries of a folder. Look for a part of the name to find others.')
    return { files: (value as JsonObject[]).slice(0, limit + 1).map(from) }
  }
  const branch = isText(input.branch) ? input.branch : ((await ask({ method: 'GET', path: REPO_PATH }, { ...repoOf(input.repo) })).value as JsonObject).default_branch!
  const { value } = await ask({ method: 'GET', path: `${REPO_PATH}/git/trees/{branch}`, query: { recursive: 1 } }, { ...repoOf(input.repo), branch })
  const { tree, truncated } = value as unknown as { tree: JsonObject[]; truncated: boolean }
  if (truncated) note('The repository has too many files for one answer of GitHub, so some were not looked at. Name a folder.')
  const words = input.words.toLowerCase().split(/\s+/).filter((one) => one !== '')
  return { files: tree.filter((one) => one.type !== 'tree' && (to.way === '' || String(one.path).startsWith(`${to.way}/`)) && words.every((word) => String(one.path).toLowerCase().includes(word))).slice(0, limit + 1).map(from) }
}

const bytesOf = (base64: string): Uint8Array => Uint8Array.from(atob(base64.replaceAll(/\s/g, '')), (sign) => sign.charCodeAt(0))
function base64Of(bytes: Uint8Array): string {
  let text = ''
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(text)
}
/** Null: it is no text, or too long to stand in an answer. */
function plainText(bytes: Uint8Array): string | null {
  if (bytes.length > 200_000 || bytes.includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}
/** What stands at the path. Null: nothing. A folder and a link into another repository are no files. */
async function fileAt(parts: Asks, input: JsonObject): Promise<JsonObject | null> {
  const to = wayTo(input.path)
  const { value, status } = await contents(parts, input, to, { takes: [404] })
  if (status === 404) return null
  if (Array.isArray(value)) throw new BadInput(`"${to.way}" is a folder, and not a file.`)
  if ((value as JsonObject).type === 'submodule') throw new BadInput(`"${to.way}" is another repository, and not a file.`)
  return value as JsonObject
}
const readFile: AppFunction = async ({ input, ask, keep }) => {
  // "not found" is for whoever reads it, with the words of GitHub
  const to = wayTo(input.path)
  const one = (await contents({ ask }, input, to)).value as JsonObject | JsonObject[]
  if (Array.isArray(one)) throw new BadInput(`"${to.way}" is a folder, and not a file.`)
  if (one.type === 'submodule') throw new BadInput(`"${to.way}" is another repository, and not a file.`)
  // over 1 MB, the answer holds no content
  const bytes = one.encoding === 'base64' && (isText(one.content) || one.size === 0) ? bytesOf(String(one.content)) : (await contents({ ask }, input, to, { asFile: MOST_BYTES }, { Accept: 'application/vnd.github.raw+json' })).file!.bytes
  const text = plainText(bytes)
  // GitHub does not say what a file is
  return { path: one.path!, name: one.name!, bytes: bytes.length, text, content: keep({ name: String(one.name), type: text === null ? null : 'text/plain', bytes }), link: one.html_url ?? null, version: one.sha! }
}

async function newBytes({ input, file }: Pick<FunctionParts, 'input' | 'file'>): Promise<Uint8Array> {
  if ((input.text === undefined) === (input.file === undefined)) throw new BadInput('Give the content as "text", or as a "file": one of the two.')
  if (typeof input.text === 'string') return new TextEncoder().encode(input.text)
  const from = file(input.file)
  if (from.size > MOST_BYTES) throw new BadInput(`The file has more than ${MOST_BYTES / 1_000_000} MB.`)
  const all = new Uint8Array(from.size)
  let at = 0
  for await (const part of from.read()) {
    all.set(part, at)
    at += part.length
  }
  return all
}
/** The name that Git gives to this content. */
async function gitName(bytes: Uint8Array): Promise<string> {
  const head = new TextEncoder().encode(`blob ${bytes.length}\0`)
  const all = new Uint8Array(head.length + bytes.length)
  all.set(head)
  all.set(bytes, head.length)
  return [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-1', all))].map((one) => one.toString(16).padStart(2, '0')).join('')
}
/** The version that is there now, held against the one that the agent has read. */
async function nowThere(parts: Asks, input: JsonObject, version: string | null | undefined): Promise<JsonObject | null> {
  const there = await fileAt(parts, input)
  if (isText(version) && there?.sha !== version) throw new ChangedThere('This file is not the one that was read: somebody has changed it, or it is another one in this branch. Read it again.')
  return there
}
const commitIn = (value: Json | undefined): JsonObject => { const { commit } = value as { commit: JsonObject }; return { commit: commit.sha!, link: commit.html_url! } }

const writeFile: AppFunction = async (parts) => {
  const { input, run, ask } = parts
  const bytes = await newBytes(parts)
  if (!isText(input.message)) throw new BadInput('"message" is empty: say in a few words what was changed.')
  const to = wayTo(input.path)
  const there = await nowThere({ ask }, input, run.version)
  if (there && there.type !== 'file') throw new BadInput(`"${to.way}" is a link to another file, and not a file.`)
  const { value } = await ask({ method: 'PUT', path: `${REPO_PATH}/contents${to.path}`, body: '${input.body}' }, {
    ...repoOf(input.repo), ...to.values, body: { message: input.message, content: base64Of(bytes), ...(there && { sha: there.sha! }), ...(isText(input.branch) && { branch: input.branch }) },
  })
  return { path: to.way, isNew: there === null, ...commitIn(value) }
}
const writtenFile: AppFunction = async (parts) => {
  const { input, ask } = parts
  const there = await fileAt({ ask }, input)
  if (there?.sha !== (await gitName(await newBytes(parts)))) return { found: [] }
  const last = await lastCommit({ ask }, input)
  return { found: [{ path: wayTo(input.path).way, ...last }] }
}
/** The last commit that touched the file. */
async function lastCommit({ ask }: Asks, input: JsonObject): Promise<JsonObject> {
  const { value } = await ask({ method: 'GET', path: `${REPO_PATH}/commits`, query: { path: '${input.path}', ...(isText(input.branch) && { sha: '${input.branch}' }), per_page: 2 } }, { ...repoOf(input.repo), path: wayTo(input.path).way, branch: input.branch ?? null })
  const [one, ...more] = list<JsonObject>(value)
  return { isNew: more.length === 0, commit: one!.sha!, link: one!.html_url! }
}
const deleteFile: AppFunction = async ({ input, run, ask }) => {
  if (!isText(input.message)) throw new BadInput('"message" is empty: say in a few words why.')
  const to = wayTo(input.path)
  const there = await nowThere({ ask }, input, run.version)
  if (!there) throw new BadInput(`There is no file "${to.way}" here.`)
  const { value } = await ask({ method: 'DELETE', path: `${REPO_PATH}/contents${to.path}`, body: '${input.body}' }, { ...repoOf(input.repo), ...to.values, body: { message: input.message, sha: there.sha!, ...(isText(input.branch) && { branch: input.branch }) } })
  return commitIn(value)
}
const goneFile: AppFunction = async ({ input, ask }) => {
  // a branch that is not there would look like a file that is gone
  if (await fileAt({ ask }, input)) return { found: [] }
  return { found: [await lastCommit({ ask }, input)] }
}

// ── Pull requests ────────────────────────────────────────────────────────────

const PULL_PATH = `${REPO_PATH}/pulls/{pull}`
const pullAt = async ({ ask }: Asks, input: JsonObject): Promise<JsonObject> => (await ask({ method: 'GET', path: PULL_PATH }, { ...repoOf(input.repo), pull: numberIn(input, 'pull') })).value as JsonObject
const refOf = (value: Json | undefined): JsonObject => value as JsonObject
const readPull: AppFunction = async ({ input, ask }) => {
  const one = await pullAt({ ask }, input)
  return {
    ...pullFrom({ ...one, repository_url: one.url! }), from: refOf(one.head).label!, into: refOf(one.base).ref!, commit: refOf(one.head).sha!, canMerge: one.mergeable ?? null, mergedBy: loginOf(one.merged_by),
    commits: one.commits!, files: one.changed_files!, added: one.additions!, removed: one.deletions!, askedForReview: [...list<JsonObject>(one.requested_reviewers).map((person) => loginOf(person)!), ...list<JsonObject>(one.requested_teams).map((team) => String(team.slug))],
  }
}
const CHANGES: Readonly<Record<string, string>> = { added: 'added', removed: 'removed', renamed: 'renamed', copied: 'added', modified: 'changed', changed: 'changed', unchanged: 'unchanged' }
const readChanges: AppFunction = async ({ input, ask, limit }) => {
  const all = await pagesOf((page) => ask({ method: 'GET', path: `${PULL_PATH}/files`, query: { per_page: PAGE, page } }, { ...repoOf(input.repo), pull: numberIn(input, 'pull') }), { most: limit + 1 })
  return { files: all.slice(0, limit + 1).map((one) => ({ path: one.filename!, was: one.previous_filename ?? null, change: CHANGES[String(one.status)] ?? 'changed', added: one.additions!, removed: one.deletions!, lines: one.patch ?? null })) }
}
const VERDICTS: Readonly<Record<string, string>> = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes_wanted', COMMENTED: 'commented', DISMISSED: 'dismissed' }
/** Reviews, and what they say to single lines, in the order of their time. One that nobody has sent yet is seen by its author only, and has no time. */
const readReviews: AppFunction = async ({ input, ask, limit }) => {
  const values = { ...repoOf(input.repo), pull: numberIn(input, 'pull') }
  const all = (what: 'reviews' | 'comments') => pagesOf((page) => ask({ method: 'GET', path: `${PULL_PATH}/${what}`, query: { per_page: PAGE, page } }, values), { most: 30 * PAGE })
  const reviews = (await all('reviews')).filter((one) => isText(one.submitted_at)).map((one) => ({ by: loginOf(one.user), verdict: VERDICTS[String(one.state)] ?? 'commented', text: String(one.body ?? ''), path: null, line: null, at: one.submitted_at!, link: one.html_url! }))
  // a review without words that holds only remarks to lines says nothing by itself
  const lines = (await all('comments')).map((one) => ({ by: loginOf(one.user), verdict: null, text: String(one.body ?? ''), path: one.path!, line: one.line ?? one.original_line ?? null, at: one.created_at!, link: one.html_url! }))
  return { reviews: [...reviews.filter(({ verdict, text }) => verdict !== 'commented' || text !== ''), ...lines].sort((a, b) => Date.parse(String(a.at)) - Date.parse(String(b.at))).slice(0, limit + 1) }
}

const RESULTS: Readonly<Record<string, string>> = { success: 'passed', neutral: 'passed', skipped: 'skipped', failure: 'failed', error: 'failed', timed_out: 'failed', startup_failure: 'failed', cancelled: 'cancelled', action_required: 'waits', stale: 'cancelled', pending: 'runs' }
const readChecks: AppFunction = async ({ input, ask }) => {
  const commit = refOf((await pullAt({ ask }, input)).head).sha!
  const values = { ...repoOf(input.repo), commit }
  const runs = await pagesOf((page) => ask({ method: 'GET', path: `${REPO_PATH}/commits/{commit}/check-runs`, query: { per_page: PAGE, page } }, values), { most: 10 * PAGE }, (value) => (value as JsonObject).check_runs)
  // the older way, which some services still use beside the other one
  const { statuses } = (await ask({ method: 'GET', path: `${REPO_PATH}/commits/{commit}/status`, query: { per_page: PAGE } }, values)).value as JsonObject
  const checks = [
    ...runs.map((one) => ({ name: one.name!, result: one.status === 'completed' ? (RESULTS[String(one.conclusion)] ?? 'failed') : 'runs', at: one.completed_at ?? one.started_at ?? null, link: one.html_url ?? null })),
    ...list<JsonObject>(statuses).map((one) => ({ name: one.context!, result: RESULTS[String(one.state)] ?? 'failed', at: one.updated_at ?? null, link: isText(one.target_url) ? one.target_url : null })),
  ]
  const has = (...results: string[]) => checks.some(({ result }) => results.includes(result))
  return { commit, result: checks.length === 0 ? 'none' : has('failed', 'cancelled') ? 'failed' : has('runs', 'waits') ? 'runs' : 'passed', checks }
}

// ── What is new ──────────────────────────────────────────────────────────────

const isBetween = (at: Json | undefined, { since: from, until }: FunctionParts['run']): boolean => Date.parse(String(at)) >= Date.parse(from!) && Date.parse(String(at)) <= Date.parse(until!)
/** Without `alsoOwn`, an agent would begin work because of what it has done itself. */
async function isOthers(parts: Asks, { alsoOwn }: JsonObject): Promise<(by: string | null) => boolean> {
  if (alsoOwn === true) return () => true
  const me = await ownLogin(parts)
  return (by) => !isSamePerson(by, me)
}
const newIssues: AppFunction = async ({ input, run, ask }) => {
  const isWanted = await isOthers({ ask }, input)
  const all = await madeSince({ ask }, `${REPO_PATH}/issues`, { ...repoOf(input.repo) }, Date.parse(run.since!), { state: 'all' })
  return { issues: all.filter((one) => !isPull(one) && isBetween(one.created_at, run) && isWanted(loginOf(one.user))).map((one) => issueFrom(one)) }
}
const newPulls: AppFunction = async ({ input, run, ask }) => {
  const isWanted = await isOthers({ ask }, input)
  const all = await madeSince({ ask }, `${REPO_PATH}/pulls`, { ...repoOf(input.repo) }, Date.parse(run.since!), { state: 'all' })
  return { pulls: all.filter((one) => isBetween(one.created_at, run) && isWanted(loginOf(one.user))).map((one) => ({ ...pullFrom({ ...one, repository_url: one.url! }), from: refOf(one.head).label!, into: refOf(one.base).ref! })) }
}
const newComments: AppFunction = async ({ input, run, ask }) => {
  const isWanted = await isOthers({ ask }, input)
  const all = await madeSince({ ask }, `${REPO_PATH}/issues/comments`, { ...repoOf(input.repo) }, Date.parse(run.since!))
  return { comments: all.filter((one) => isBetween(one.created_at, run) && isWanted(loginOf(one.user))).map((one) => ({ repo: repoIn(one), issue: Number(/\/issues\/(\d+)$/.exec(String(one.issue_url))![1]), isPull: /\/pull\/\d+#/.test(String(one.html_url)), ...commentFrom(one) })) }
}

/** What each line of the history of an issue changes: its name for us, and what was there before and is there now. */
const HISTORY: Readonly<Record<string, { ask: string; says(one: JsonObject): JsonObject }>> = {
  LabeledEvent: { ask: 'label { name }', says: (one) => ({ field: 'labels', from: null, to: wordOf(one.label) }) },
  UnlabeledEvent: { ask: 'label { name }', says: (one) => ({ field: 'labels', from: wordOf(one.label), to: null }) },
  AssignedEvent: { ask: 'assignee { ... on User { login } ... on Bot { login } ... on Mannequin { login } }', says: (one) => ({ field: 'assignees', from: null, to: loginOf(one.assignee) }) },
  UnassignedEvent: { ask: 'assignee { ... on User { login } ... on Bot { login } ... on Mannequin { login } }', says: (one) => ({ field: 'assignees', from: loginOf(one.assignee), to: null }) },
  MilestonedEvent: { ask: 'milestoneTitle', says: (one) => ({ field: 'milestone', from: null, to: one.milestoneTitle! }) },
  DemilestonedEvent: { ask: 'milestoneTitle', says: (one) => ({ field: 'milestone', from: one.milestoneTitle!, to: null }) },
  RenamedTitleEvent: { ask: 'previousTitle currentTitle', says: (one) => ({ field: 'title', from: one.previousTitle!, to: one.currentTitle! }) },
  IssueTypeAddedEvent: { ask: 'issueType { name }', says: (one) => ({ field: 'kind', from: null, to: wordOf(one.issueType) }) },
  IssueTypeChangedEvent: { ask: 'issueType { name } prevIssueType { name }', says: (one) => ({ field: 'kind', from: wordOf(one.prevIssueType), to: wordOf(one.issueType) }) },
  IssueTypeRemovedEvent: { ask: 'issueType { name }', says: (one) => ({ field: 'kind', from: wordOf(one.issueType), to: null }) },
  IssueFieldAddedEvent: { ask: `value options { name } issueField { ${FIELD_PARTS} }`, says: (one) => ({ field: fieldIn(one), from: null, to: valueIn(one.value, one.options) }) },
  IssueFieldChangedEvent: { ask: `previousValue newValue previousOptions { name } newOptions { name } issueField { ${FIELD_PARTS} }`, says: (one) => ({ field: fieldIn(one), from: valueIn(one.previousValue, one.previousOptions), to: valueIn(one.newValue, one.newOptions) }) },
  IssueFieldRemovedEvent: { ask: `issueField { ${FIELD_PARTS} }`, says: (one) => ({ field: fieldIn(one), from: null, to: null }) },
}
const fieldIn = ({ issueField }: JsonObject): string => wordOf(issueField) ?? 'more'
const valueIn = (value: Json | undefined, options: Json | undefined): string | null => (list(options).length > 0 ? list<JsonObject>(options).map((one) => String(one.name)).join(', ') : value === null || value === undefined ? null : String(value))
const itemType = (name: string): string => name.replace(/(?<=[a-z])(?=[A-Z])/g, '_').toUpperCase()

/** The issues that somebody touched since then, each with the lines of its history that `types` name. */
async function histories({ ask }: Asks, { input, run }: Pick<FunctionParts, 'input' | 'run'>, types: Readonly<Record<string, string>>, more = ''): Promise<{ all: JsonObject[]; more: boolean }> {
  const query = `query ($owner: String!, $name: String!, $since: DateTime!, $after: String) { repository(owner: $owner, name: $name) { nameWithOwner
    issues(first: 50, after: $after, filterBy: { since: $since }, orderBy: { field: UPDATED_AT, direction: ASC }) { pageInfo { hasNextPage endCursor }
    nodes { number title url createdAt status { name } issueType { name } ${more} timelineItems(first: 100, since: $since, itemTypes: [${Object.keys(types).map(itemType).join(', ')}]) { pageInfo { hasNextPage } nodes { __typename ${Object.entries(types).map(([name, parts]) => `... on ${name} { id createdAt actor { login } ${parts} }`).join(' ')} } } } } } }`
  const all: JsonObject[] = []
  // it has more lines than were read, and one of those can lie in this time: a shorter time is asked for then
  const isCut = ({ timelineItems }: JsonObject) => ((timelineItems as JsonObject).pageInfo as JsonObject).hasNextPage === true && Date.parse(String(nodesIn(timelineItems).at(-1)?.createdAt)) <= Date.parse(run.until!)
  let after: Json = null
  for (let page = 1; ; page++) {
    const { issues, nameWithOwner } = (await graph({ ask }, query, { ...repoOf(input.repo), since: run.since!, after })).repository as JsonObject
    all.push(...nodesIn(issues).map((one) => ({ ...one, repo: nameWithOwner! })))
    const { hasNextPage, endCursor } = (issues as JsonObject).pageInfo as { hasNextPage: boolean; endCursor: string }
    const goesOn = hasNextPage && endCursor !== after
    if (!goesOn || page === MOST_PAGES) return { all, more: goesOn || all.some(isCut) }
    after = endCursor
  }
}
const headOf = (one: JsonObject): JsonObject => ({ repo: one.repo!, issue: one.number!, title: one.title!, kind: wordOf(one.issueType), link: one.url! })
const changedIssues: AppFunction = async (parts) => {
  const { input, run } = parts
  const isWanted = await isOthers(parts, input)
  const { all, more } = await histories(parts, parts, Object.fromEntries(Object.entries(HISTORY).map(([name, { ask }]) => [name, ask])), 'userContentEdits(first: 100) { nodes { id editedAt editor { login } } }')
  const lines = (one: JsonObject): Line[] => [
    ...nodesIn(one.timelineItems).map((line) => ({ change: String(line.id), at: String(line.createdAt), by: loginOf(line.actor), changes: [HISTORY[String(line.__typename)]!.says(line)] })),
    // the first one is the text with which it was made
    ...nodesIn(one.userContentEdits).filter(({ editedAt }) => Date.parse(String(editedAt)) > Date.parse(String(one.createdAt))).map((edit) => ({ change: String(edit.id), at: String(edit.editedAt), by: loginOf(edit.editor), changes: [{ field: 'text', from: null, to: null }] })),
  ]
  return { changes: all.flatMap((one) => together(lines(one).filter(({ at, by }) => isBetween(at, run) && isWanted(by))).map((change) => ({ ...headOf(one), ...change }))) as unknown as Json[], more }
}
interface Line { change: string; at: string; by: string | null; changes: JsonObject[] }
/**
 * GitHub writes a line for each label and each field, although somebody has saved them at once: what one person did in the same second is one change.
 * It has the number of its last line. If somebody asks in the middle of it, the whole change comes with the next question, and nothing of it is lost.
 */
function together(lines: readonly Line[]): Line[] {
  const all = new Map<string, Line>()
  for (const line of lines) {
    const key = `${line.at} ${line.by}`
    const before = all.get(key)
    all.set(key, { ...line, changes: [...(before?.changes ?? []), ...line.changes] })
  }
  return [...all.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
}
const movedIssues: AppFunction = async (parts) => {
  const { input, run } = parts
  const isWanted = await isOthers(parts, input)
  const { all, more } = await histories(parts, parts, { ClosedEvent: 'stateReason', ReopenedEvent: '' })
  return {
    more,
    moves: all.flatMap((one) => nodesIn(one.timelineItems).filter((line) => isBetween(line.createdAt, run) && isWanted(loginOf(line.actor))).map((line) => ({
      ...headOf(one), change: line.id!, state: line.__typename === 'ClosedEvent' ? 'closed' : 'open', reason: isText(line.stateReason) && line.__typename === 'ClosedEvent' ? line.stateReason.toLowerCase() : null, status: wordOf(one.status), at: line.createdAt!, by: loginOf(line.actor),
    }))),
  }
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-issues': found('issue'), 'read-issue': readIssue, 'read-comments': readComments, 'find-repositories': findRepositories, 'read-repository': readRepository, 'find-people': findPeople, 'find-files': findFiles, 'read-file': readFile,
  'find-pulls': found('pull'), 'read-pull': readPull, 'read-changes': readChanges, 'read-reviews': readReviews, 'read-checks': readChecks,
  'make-issue': makeIssue, 'made-issue': madeIssue, 'change-issue': changeIssue, 'changed-issue': changedIssue, 'label-issue': labelIssue, 'labelled-issue': labelledIssue, 'close-issue': closeIssue, 'closed-issue': isInState('closed'),
  'reopen-issue': reopenIssue, 'open-issue': isInState('open'), 'write-comment': writeComment, commented, 'delete-comment': deleteComment, 'gone-comment': goneComment,
  'write-file': writeFile, 'written-file': writtenFile, 'delete-file': deleteFile, 'gone-file': goneFile,
  'new-issues': newIssues, 'changed-issues': changedIssues, 'moved-issues': movedIssues, 'new-comments': newComments, 'new-pulls': newPulls,
}

