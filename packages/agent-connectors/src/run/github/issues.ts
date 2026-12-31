import { BadInput, ChangedThere, NotAllowed } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import type { AppRequest } from '../../schema/index.ts'
import { type ChoicesOf, eachOnce, MOST_CHOICES, withinOne } from '../choices.ts'
import { attemptAt, CLOCKS_MS, inAnswer, isSameText, isText, textOrNull } from '../common.ts'
import { type FieldType, type RecordField, seenFields, writtenFields } from '../fields.ts'
import type { AppFunction, FieldReader, FunctionParts } from '../index.ts'
import { type Asks, commentFrom, graph, isAfter, isPull, isSamePerson, ISSUE_PATH, labelsOf, list, loginOf, madeSince, MOST_PAGES, named, nameOf, namesIn, nodesIn, noteLast, numberIn, ownLogin, PAGE, pagesOf, personFor, refIn, type Repo, REPO_PATH, repoIn, repoOf, since, textOf, textsIn, titleOf, wordOf } from './common.ts'
import { mergeLabelIn, noMergeLabels, noOrders } from './guard.ts'
import { inPlaceOf, ownServer, part } from './server.ts'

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
export const issueFrom = (one: JsonObject, own: readonly RecordField[] = []): JsonObject => ({
  ...sharedFrom(one), issue: one.number!, state: one.state!, reason: one.state === 'closed' ? (one.state_reason ?? null) : null, status: wordOf(one.status), kind: wordOf(one.type), parent: refIn(one.parent_issue_url),
  parts: isObject(one.sub_issues_summary) ? one.sub_issues_summary.total! : 0, more: ownFields(one, own),
})
const mergedAt = (one: JsonObject): Json => one.merged_at ?? (isObject(one.pull_request) ? (one.pull_request.merged_at ?? null) : null)
export const pullFrom = (one: JsonObject): JsonObject => ({ ...sharedFrom(one), pull: one.number!, state: mergedAt(one) !== null ? 'merged' : one.state!, isDraft: one.draft === true, mergedAt: mergedAt(one) })

const wantedFields = async ({ own, fields }: Pick<FunctionParts, 'own' | 'fields'>): Promise<RecordField[]> => (own.length === 0 ? [] : seenFields(await fields('issue', own), own))

// ── Finding ──────────────────────────────────────────────────────────────────

/** GitHub takes at most five AND, OR and NOT in one question. */
const MOST_REPOS = 6
/** The search gives its first thousand, and no more. */
export const MOST_FOUND = 1_000

/** A value in the language of the search. It knows no way to write a quotation mark inside of one. */
export function quoted(value: string, field: string): string {
  if (/["\r\n]/.test(value)) throw new BadInput(`"${field}" holds a quotation mark or a new line, and the search of GitHub cannot look for one.`)
  return `"${value.trim()}"`
}
/** Each word by itself, so that "is:open", "-old" and "OR" are words and no orders. */
export const wordsIn = (value: string): string[] => value.replaceAll('"', ' ').split(/\s+/).filter((one) => /[\p{L}\p{N}]/u.test(one)).map((one) => `"${one}"`)
const inSearch = (login: string): string => (login.endsWith('[bot]') ? `app/${login.slice(0, -5)}` : login)

type What = 'issue' | 'pull'
const STATES: Readonly<Record<string, string>> = { open: 'is:open', closed: 'is:closed', merged: 'is:merged' }

/** Which repositories somebody means, for a search. */
export function whereIn(input: JsonObject): { repos: string[]; owner: string[] } {
  const repos = textsIn(input.repos).map((one) => nameOf(repoOf(one, 'repos')))
  if (repos.length > MOST_REPOS) throw new BadInput(`"repos" has at most ${MOST_REPOS} repositories: GitHub takes no more at once. Name their "owner", or ask again for the others.`)
  if (repos.length === 0 && !isText(input.owner)) throw new BadInput('Say where to look: in "repos", or in all repositories of an "owner". Without one of them, GitHub would look in everything that is public.')
  return { repos, owner: isText(input.owner) ? [`user:${personFor(input.owner, 'owner')}`] : [] }
}
function questionOf(input: JsonObject, what: What): string {
  const { words, labels, kind, status, assignee, author, milestone, changedSince, madeSince, state, query } = input
  const { repos, owner } = whereIn(input)
  const all = [
    `is:${what === 'issue' ? 'issue' : 'pr'}`,
    ...(repos.length > 0 ? [repos.length === 1 ? `repo:${repos[0]!}` : `(${repos.map((one) => `repo:${one}`).join(' OR ')})`] : []), ...owner,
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
  const { input, ask, note, limit, settings } = parts
  if (isText(input.status) && ownServer(settings) !== null) throw new BadInput('"status" cannot narrow the search here: only github.com gives issues a status, and a GitHub Enterprise Server has none. Leave it out, or ask for "state".')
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
  milestones: Array<{ number: Json; title: string }>
  kinds: string[]
  statuses: string[]
  fields: RecordField[]
}
export const FIELD_PARTS = '__typename ... on IssueFieldSingleSelect { fullDatabaseId name description options { name } } ... on IssueFieldMultiSelect { fullDatabaseId name description options { name } } ... on IssueFieldText { fullDatabaseId name description } ... on IssueFieldNumber { fullDatabaseId name description } ... on IssueFieldDate { fullDatabaseId name description }'
const FIELDS_PART = part('fields', `issueFields(first: 100) { nodes { ${FIELD_PARTS} } }`)
const THERE = `query ($owner: String!, $name: String!, $after: String) { repository(owner: $owner, name: $name) {
  nameWithOwner description isPrivate hasIssuesEnabled viewerPermission defaultBranchRef { name }
  labels(first: 100, after: $after) { nodes { name } pageInfo { hasNextPage endCursor } } milestones(first: 100, states: [OPEN]) { nodes { number title } }
  issueTypes(first: 100) { nodes { name isEnabled } } ${part('statuses', 'planningStatuses(first: 100) { nodes { name } }')} ${FIELDS_PART} } }`
const FIELDS_THERE = `query ($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${FIELDS_PART}${inPlaceOf('fields', 'id')} } }`

const FIELD_TYPES: Readonly<Record<string, FieldType>> = { IssueFieldText: 'text', IssueFieldNumber: 'decimal', IssueFieldDate: 'date', IssueFieldSingleSelect: 'choice', IssueFieldMultiSelect: 'choices' }
function fieldFrom(one: JsonObject): RecordField[] {
  const type = FIELD_TYPES[String(one.__typename)]
  const id = textOrNull(one.fullDatabaseId)
  if (!type || id === null) return []
  return [{
    name: `field_${id}`, key: id, title: isText(one.name) ? one.name : `field_${id}`, type, ...(isText(one.description) && { about: one.description }),
    ...(one.options !== undefined && { choices: namesIn(list<JsonObject>(one.options)).map((name) => ({ value: name, title: name })) }),
  }]
}

/** Everything that somebody can choose for an issue there. */
const fieldsIn = (repository: JsonObject): RecordField[] => nodesIn(repository.issueFields).flatMap(fieldFrom)
async function thereIn(parts: Asks, repo: Repo): Promise<There> {
  const labels: string[] = []
  for (let after: Json = null; ; ) {
    const one = (await graph(parts, THERE, { ...repo, after })).repository as JsonObject
    labels.push(...namesIn(nodesIn(one.labels)))
    const { hasNextPage, endCursor } = (one.labels as JsonObject | null)?.pageInfo as { hasNextPage: boolean; endCursor: string } ?? { hasNextPage: false }
    if (hasNextPage && endCursor !== after) {
      after = endCursor
      continue
    }
    return {
      repo: isText(one.nameWithOwner) ? one.nameWithOwner : nameOf(repo), about: isText(one.description) ? one.description : null, branch: wordOf(one.defaultBranchRef), isPrivate: one.isPrivate === true, hasIssues: one.hasIssuesEnabled === true,
      role: isText(one.viewerPermission) ? one.viewerPermission : null, labels, milestones: nodesIn(one.milestones).flatMap(({ number, title }) => (isText(title) ? [{ number: number ?? null, title }] : [])),
      kinds: namesIn(nodesIn(one.issueTypes).filter(({ isEnabled }) => isEnabled !== false)), statuses: namesIn(nodesIn(one.planningStatuses)), fields: fieldsIn(one),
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
  repo: async ({ ask }) => (await reposOf({ ask }, MOST_CHOICES, ({ archived }) => archived !== true)).flatMap((one) => (isText(one.full_name) ? [{ value: one.full_name, title: one.full_name, ...(isText(one.description) && { about: one.description }) }] : [])),
  kind: inRepo(({ kinds }) => kinds),
  status: inRepo(({ statuses }) => statuses),
  label: inRepo(({ labels }) => labels),
  milestone: inRepo(({ milestones }) => milestones.map(({ title }) => title)),
}

// ── Making and changing an issue ─────────────────────────────────────────────

/** The one with these letters, as it is written over there. */
function chosen(value: string, all: readonly string[], field: string, repo: string): string {
  const one = all.find((there) => there.toLowerCase() === value.trim().toLowerCase())
  if (one === undefined) throw new BadInput(all.length === 0 ? `"${field}" cannot be chosen: ${repo} has none.` : `${repo} does not have "${value}" for "${field}". It has: ${named(all)}.`)
  return one
}

/** What only somebody with a role may set, by the name of the input and of GitHub's field. */
const SET: Readonly<Record<string, string>> = { labels: 'labels', addLabels: 'labels', removeLabels: 'labels', assignees: 'assignees', milestone: 'milestone', kind: 'type', status: 'status', more: 'issue_field_values', parent: 'parent_issue_id' }
export const isGiven = (value: Json | undefined): boolean => value !== undefined && !(isObject(value) && Object.keys(value).length === 0)

const moreIn = (input: JsonObject): JsonObject => (isObject(input.more) ? input.more : {})
/** A field that nobody has is refused before anything is asked. Whether the organisation of this repository has it comes afterwards. */
async function checkFields({ input, fields }: Pick<FunctionParts, 'input' | 'fields'>): Promise<void> {
  const more = moreIn(input)
  if (Object.keys(more).length > 0) writtenFields(await fields('issue', Object.keys(more)), more, { isNew: false })
}
/** The part of an issue that only somebody with a role may set. `gone`: the fields that the change empties, by their numbers. */
export async function setBy(parts: Asks, input: JsonObject, repo: Repo, before: JsonObject | null): Promise<{ body: JsonObject; gone: string[] }> {
  const given = Object.keys(SET).filter((one) => isGiven(input[one]))
  if (given.length === 0) return { body: {}, gone: [] }
  const there = await thereIn(parts, repo)
  if (there.role === 'READ') throw new NotAllowed(`The account may not set ${named(given)} in ${there.repo}: this takes the role "Triage" there, or more. Nothing was changed.`)
  const body: JsonObject = {}
  if (isGiven(input.labels) || isGiven(input.addLabels) || isGiven(input.removeLabels)) {
    const gone = new Set(textsIn(input.removeLabels).map((one) => one.toLowerCase()))
    const kept = input.labels === undefined ? (before ? labelsOf(before) : []) : []
    const wanted = [...textsIn(input.labels), ...textsIn(input.addLabels)].map((one) => chosen(one, there.labels, 'labels', there.repo))
    if (before && isPull(before)) noMergeLabels(wanted)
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
    body.milestone = title === null ? null : inAnswer(there.milestones.find((one) => one.title === title)!.number, `the number of the milestone "${title}"`)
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
export function leftOut(body: JsonObject, there: JsonObject): string[] {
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
export const tellLeftOut = (note: FunctionParts['note'], body: JsonObject, there: JsonObject): void => {
  const names = leftOut(body, there)
  if (names.length > 0) note(`GitHub has done it without ${named(names)}: the account may not set this.`)
}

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
const madeIssue: AppFunction = async ({ input, run, ask, known }) => {
  const repo = repoOf(input.repo)
  const me = await ownLogin({ ask })
  const all = await madeSince({ ask }, `${REPO_PATH}/issues`, { ...repo }, Date.parse(attemptAt(run)) - CLOCKS_MS, { state: 'all' })
  const [title, text] = [titleOf(input.title), isText(input.text) ? textOf(input.text) : '']
  return { found: all.filter(isAfter({ known, run }, 'number')).filter((one) => !isPull(one) && isSamePerson(loginOf(one.user), me) && one.title === title && isSameText('text', text, one.body)).map((one) => ({ repo: nameOf(repo), issue: one.number!, link: one.html_url! })) }
}

export async function issueAt({ ask }: Asks, input: JsonObject): Promise<JsonObject> {
  return (await ask({ method: 'GET', path: ISSUE_PATH }, { ...repoOf(input.repo), issue: numberIn(input, 'issue') })).value as JsonObject
}
const addedTo = (before: string, text: string): string => (before.trim() === '' ? text : `${before.trimEnd()}\n\n${text}`)

/** The fields of a change that need no role, as whoever has made the issue may write them. */
export function plainChange(input: JsonObject, before: JsonObject): JsonObject {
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
  if (isPull(before)) for (const field of ['text', 'addText'] as const) if (isText(input[field])) noOrders(input[field], field)
  const { body: set, gone } = await setBy({ ask }, input, repo, before)
  const body = { ...plainChange(input, before), ...set }
  if (Object.keys(body).length > 0) {
    const { value } = await ask({ method: 'PATCH', path: ISSUE_PATH, body: '${input.body}' }, { ...repo, issue: inAnswer(before.number, 'the number of the issue'), body })
    tellLeftOut(note, set, value as JsonObject)
  }
  for (const id of gone) await ask({ method: 'DELETE', path: `${ISSUE_PATH}/issue-field-values/{id}` }, { ...repo, issue: inAnswer(before.number, 'the number of the issue'), id }, { takes: [404] })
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
export const squeezedEnd = (text: string, end: string): boolean => text.replaceAll('\r\n', '\n').trimEnd().endsWith(end.replaceAll('\r\n', '\n').trimEnd())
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
  if (mergeLabelIn(add) !== undefined && isPull(await issueAt({ ask }, input))) noMergeLabels(add)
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
export const commentOf = (input: JsonObject): string => {
  if (!/^\d+$/.test(String(input.comment))) throw new BadInput('"comment" has to be the number of a comment.')
  return String(input.comment)
}
const writeComment: AppFunction = async ({ input, ask, writeDown }) => {
  if (!isText(input.text)) throw new BadInput('The text is empty.')
  const [repo, issue, text] = [repoOf(input.repo), numberIn(input, 'issue'), noOrders(textOf(input.text))]
  await noteLast({ ask, writeDown }, `${REPO_PATH}/issues/comments`, repo, 'id')
  const { value } = await ask({ method: 'POST', path: `${ISSUE_PATH}/comments`, body: { body: '${input.text}' } }, { ...repo, issue, text })
  return { repo: nameOf(repo), comment: textOrNull((value as JsonObject).id), link: (value as JsonObject).html_url! }
}
const commented: AppFunction = async ({ input, run, ask, known }) => {
  const from = Date.parse(attemptAt(run)) - CLOCKS_MS
  const [repo, me] = [repoOf(input.repo), await ownLogin({ ask })]
  const all = await pagesOf((page) => ask({ method: 'GET', path: `${ISSUE_PATH}/comments`, query: { since: new Date(from).toISOString().replace(/\.\d{3}Z$/, 'Z'), per_page: PAGE, page } }, { ...repo, issue: numberIn(input, 'issue') }), { most: 100 * PAGE })
  return { found: all.filter(isAfter({ known, run }, 'id')).filter((one) => isSamePerson(loginOf(one.user), me) && isSameText('text', textOf(String(input.text)), one.body)).map((one) => ({ repo: nameOf(repo), comment: textOrNull(one.id), link: one.html_url! })) }
}
const deleteComment: AppFunction = async ({ input, ask }) => {
  await ask({ method: 'DELETE', path: `${REPO_PATH}/issues/comments/{comment}` }, { ...repoOf(input.repo), comment: commentOf(input) })
  return {}
}
const goneComment: AppFunction = async ({ input, ask }) => {
  const { status } = await ask({ method: 'GET', path: `${REPO_PATH}/issues/comments/{comment}` }, { ...repoOf(input.repo), comment: commentOf(input) }, { takes: [404, 410] })
  return { found: status < 400 ? [] : [{}] }
}

export const ISSUES: Readonly<Record<string, AppFunction>> = {
  'find-issues': found('issue'), 'find-pulls': found('pull'), 'read-issue': readIssue, 'read-comments': readComments, 'find-repositories': findRepositories, 'read-repository': readRepository, 'find-people': findPeople,
  'make-issue': makeIssue, 'made-issue': madeIssue, 'change-issue': changeIssue, 'changed-issue': changedIssue, 'label-issue': labelIssue, 'labelled-issue': labelledIssue, 'close-issue': closeIssue, 'closed-issue': isInState('closed'),
  'reopen-issue': reopenIssue, 'open-issue': isInState('open'), 'write-comment': writeComment, commented, 'delete-comment': deleteComment, 'gone-comment': goneComment,
}
