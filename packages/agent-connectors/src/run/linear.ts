/**
 * Linear: issues, comments, links and files, the teams with their states, and how a change of ours is found again.
 *
 * - The API: https://linear.app/developers/graphql
 * - Filters: https://linear.app/developers/filtering
 * - The schema, with what each field takes: https://github.com/linear/linear/blob/master/packages/sdk/src/schema.graphql
 *
 * Everything is one question in GraphQL. What we make has a number of our own, so it is there once, however often we ask. Linear takes no version of
 * an issue: it is read right before a change. It keeps a text in a form of its own, so a text comes back with other signs than it was written with.
 */
import { markdownOf, treeOf } from '@nexgile/agent-spec/text-tree'
import { BadInput, ChangedThere } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import { type ChoicesOf, eachOnce, mayBeWithin, MOST_CHOICES } from './choices.ts'
import { filled, inAnswer, isText, textOrNull } from './common.ts'
import { MOST_OF_A_FILE, sizeOf } from './files.ts'
import type { AppFunction, FunctionParts } from './index.ts'
import { decoded, outsideOfCode, withMentions } from './mentions.ts'
import { LETTERS_ONLY, meantMarkdown } from './texts/there.ts'

type Asks = Pick<FunctionParts, 'ask'>
/** What a filter of Linear says, or a value of one of its fields. */
type Filter = JsonObject

/** "The maximum" of one page is 250, and one question may cost 10,000 points: an issue with its labels costs about 50. */
const PAGE = 100
const MOST_PAGES = 100
const FILES = 'https://uploads.linear.app/'
const list = <T>(value: Json | undefined): T[] => (Array.isArray(value) ? (value as T[]) : [])
const textsIn = (value: Json | undefined): string[] => list<string>(value).filter(isText).map((one) => one.trim())
const partOf = (one: Json | undefined, field: string): Json => (isObject(one) ? (one[field] ?? null) : null)
const nodesIn = (value: Json | undefined): JsonObject[] => list<JsonObject>(partOf(value, 'nodes'))
/** The number of a record, where a question or a change needs it: without one, a filter would mean all of them. */
const itsId = (one: Json | undefined): string => String(inAnswer(partOf(one, 'id'), 'the number of a record'))
const namesIn = (all: readonly JsonObject[]): string[] => all.flatMap(({ name }) => (isText(name) ? [name] : []))
const named = (names: readonly string[]): string => names.slice(0, 30).map((one) => `"${one}"`).join(', ') + (names.length > 30 ? ` and ${names.length - 30} more` : '')

// ── Asking ────────────────────────────────────────────────────────────────────

const BODY = { query: '${input.query}', variables: '${input.variables}' }
/** Answers without GraphQL's envelope. What it refuses is known by the description of the system. */
async function graph({ ask }: Asks, query: string, variables: JsonObject = {}): Promise<JsonObject> {
  const { value } = await ask({ method: 'POST', path: '/graphql', body: BODY }, { query, variables }, { prepares: true, mayRepeat: true })
  return dataOf(value)
}
/** Sent once. Who did not hear the answer looks for it, and so a deletion does not hear that its own work is not there any more. */
async function change({ ask }: Asks, query: string, variables: JsonObject): Promise<JsonObject> {
  const { value } = await ask({ method: 'POST', path: '/graphql', body: BODY }, { query, variables })
  return dataOf(value)
}
function dataOf(value: Json | undefined): JsonObject {
  const data = partOf(value, 'data')
  if (!isObject(data)) throw new TypeError('Linear gave no answer to the question.')
  return data
}

interface Paging {
  most: number
  /** Whether something after this page can still count. */
  goesOn?(page: readonly JsonObject[]): boolean
  /** Not everything was read. */
  onCut?(): void
}
/** `ask`: gives one page after the place that is named, with `nodes` and `pageInfo`. */
async function pagesOf(ask: (after: Json) => Promise<Json>, { most, goesOn = () => true, onCut }: Paging): Promise<JsonObject[]> {
  const all: JsonObject[] = []
  let after: Json = null
  for (let page = 1; ; page++) {
    const answer = await ask(after)
    const entries = nodesIn(answer)
    all.push(...entries)
    const next = partOf(partOf(answer, 'pageInfo'), 'hasNextPage') === true ? partOf(partOf(answer, 'pageInfo'), 'endCursor') : null
    if (next === null || next === after || all.length >= most || !goesOn(entries)) return all
    if (page === MOST_PAGES) {
      onCut?.()
      return all
    }
    after = next
  }
}
const PAGE_INFO = 'pageInfo { hasNextPage endCursor }'

// ── Texts ─────────────────────────────────────────────────────────────────────

/** `https://linear.app/acme/profiles/mia`: this is how a text of Linear names somebody. */
const PROFILE = String.raw`https:\/\/linear\.app\/[\w-]+\/profiles\/(?<person>[\w.%-]*[\w%-])`
const PROFILES = [String.raw`\[(?<name>(?:\\.|[^\]\\])*)\]\(${PROFILE}\)`, String.raw`<${PROFILE}>`, String.raw`(?<!\]\()${PROFILE}`]
/** A text of Linear, with the people in it named as everywhere here. */
const fromThere = (text: Json | undefined): string | null =>
  isText(text) ? PROFILES.reduce((all, pattern) => outsideOfCode(all, pattern, ({ person }) => `[@${decoded(person!)}](mention:${person})`), text) : null
/** Whom a text names. */
function peopleIn(text: string): string[] {
  const all = new Set<string>()
  withMentions(text, (id) => (all.add(id), ''))
  return [...all]
}
/** Linear reads Markdown itself, but only by the rules. */
const forThere = (text: string, people: ReadonlyMap<string, Person>): string => withMentions(meantMarkdown(text, LETTERS_ONLY), (id) => inAnswer(people.get(keyOf(id))!.url, 'the address of somebody who is named in the text'))
/** The same text, whichever signs it was written with. Whoever is named stands in it with the name that they have over there. */
const formOf = (text: string): string => markdownOf(treeOf(fromThere(text) ?? '')).trim()

// ── Names ─────────────────────────────────────────────────────────────────────

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const keyOf = (name: string): string => name.trim().replace(/^@/, '').toLowerCase()
const like = (name: string): Filter => ({ eqIgnoreCase: name.trim() })
const isLike = (one: Json | undefined, name: string): boolean => typeof one === 'string' && one.toLowerCase() === name.trim().toLowerCase()
/** A team has a key, a name and a number inside of Linear. */
const teamLike = (team: string): Filter => ({ or: [{ key: like(team) }, { name: like(team) }, ...(UUID.test(team) ? [{ id: { eq: team.toLowerCase() } }] : [])] })
const personLike = (person: string): Filter => {
  const name = person.trim().replace(/^@/, '')
  return { or: [{ displayName: like(name) }, { email: like(name) }, { name: like(name) }, ...(UUID.test(name) ? [{ id: { eq: name.toLowerCase() } }] : [])] }
}
const cycleLike = (cycle: string): Filter =>
  cycle === 'current' ? { isActive: { eq: true } } : cycle === 'next' ? { isNext: { eq: true } } : /^\d{1,6}$/.test(cycle) ? { number: { eq: Number(cycle) } } : { name: like(cycle) }

interface Person { id: string | null; person: string | null; name: string | null; url: string | null }
interface Wanted {
  /** The team in which the rest is looked for. Null: in all of them. */
  team: Filter | null
  state?: Json
  labels?: readonly string[]
  project?: Json
  cycle?: Json
  people?: readonly string[]
  /** Somebody who has left can have written something, and gets nothing any more. */
  alsoGone?: boolean
}
interface Found { team: JsonObject | null; states: JsonObject[]; labels: JsonObject[]; projects: Json[]; cycles: Json[]; people: Map<string, Person> }

/** Asks with one question for everything that has a name in the input. Whatever is not there is refused, with the names of what is. */
async function lookUp(parts: Asks, { team, state, labels = [], project, cycle, people = [], alsoGone = false }: Wanted): Promise<Found> {
  const inTeam: Filter = team ? { team } : {}
  const names = labels.flatMap((label) => [label, ...(label.includes('/') ? [label.slice(label.lastIndexOf('/') + 1)] : [])])
  const asked: Array<[string, string, string, Filter]> = [
    ...(team ? [['team', 'TeamFilter', 'teams(filter: $team, first: 10) { nodes { id key name } }', team] as [string, string, string, Filter]] : []),
    ...(isText(state) ? [['state', 'WorkflowStateFilter', 'workflowStates(filter: $state, first: 100) { nodes { id name type } }', { ...inTeam, name: like(state) }] as [string, string, string, Filter]] : []),
    ...(names.length > 0 ? [['label', 'IssueLabelFilter', 'issueLabels(filter: $label, first: 250) { nodes { id name isGroup parent { id name } } }', labelsLike(names, team)] as [string, string, string, Filter]] : []),
    ...(isText(project) ? [['project', 'ProjectFilter', 'projects(filter: $project, first: 250) { nodes { id name } }', { name: like(project), ...(team && { accessibleTeams: { some: team } }) }] as [string, string, string, Filter]] : []),
    ...(isText(cycle) ? [['cycle', 'CycleFilter', 'cycles(filter: $cycle, first: 250) { nodes { id number } }', { ...inTeam, ...cycleLike(cycle.trim()) }] as [string, string, string, Filter]] : []),
    ...(people.length > 0 ? [['person', 'UserFilter', `users(filter: $person, first: 100${alsoGone ? ', includeDisabled: true' : ''}) { nodes { id displayName name email url } }`, { or: people.map(personLike) }] as [string, string, string, Filter]] : []),
  ]
  const answer = asked.length === 0 ? {} : await graph(parts, `query (${asked.map(([name, type]) => `$${name}: ${type}`).join(', ')}) { ${asked.map(([, , what]) => what).join(' ')} }`, Object.fromEntries(asked.map(([name, , , filter]) => [name, filter])))

  const teams = nodesIn(answer.teams)
  const inside = (team?.or as Filter[] | undefined)?.flatMap(({ key }) => (isObject(key) ? [String(key.eqIgnoreCase)] : []))[0]
  // the key of one team can be the name of another one
  const thisTeam = teams.find(({ key }) => inside !== undefined && isLike(key, inside)) ?? teams[0] ?? null
  if (team && !thisTeam) throw new BadInput(`There is no team "${inside ?? ''}" that this account sees. There are ${named(nodesIn((await graph(parts, '{ teams(first: 100) { nodes { key } } }')).teams).flatMap(({ key }) => (isText(key) ? [key] : [])))}.`)
  if (isText(state) && nodesIn(answer.workflowStates).length === 0) {
    const all = nodesIn((await graph(parts, 'query ($in: WorkflowStateFilter) { workflowStates(filter: $in, first: 100) { nodes { name } } }', { in: inTeam })).workflowStates)
    throw new BadInput(`There is no state "${state}"${inWhich(thisTeam)}. There are ${named([...new Set(namesIn(all))])}.`)
  }
  const isAll = nodesIn(answer.issueLabels)
  const chosen: JsonObject[] = []
  const missing: string[] = []
  for (const label of labels) {
    const found = isAll.find(({ name }) => isLike(name, label)) ?? isAll.find(({ name, parent }) => isObject(parent) && isLike(filled`${parent.name}/${name}`, label))
    if (!found) missing.push(label)
    else if (found.isGroup === true) throw new BadInput(`"${label}" is a group of labels. Name one of the labels in it.`)
    else if (!chosen.includes(found)) chosen.push(found)
  }
  if (missing.length > 0) {
    const all = nodesIn((await graph(parts, 'query ($in: IssueLabelFilter) { issueLabels(filter: $in, first: 100) { nodes { name isGroup } } }', { in: labelsIn(team) })).issueLabels).filter(({ isGroup }) => isGroup !== true)
    throw new BadInput(`There is no label ${named(missing)}${inWhich(thisTeam)}. There are ${named(namesIn(all))}.`)
  }
  const [projects, cycles] = [nodesIn(answer.projects).map(itsId), nodesIn(answer.cycles).map(itsId)]
  if (isText(project) && projects.length === 0) throw new BadInput(`There is no project "${project}"${inWhich(thisTeam)}. The action that finds projects shows their names.`)
  if (isText(cycle) && cycles.length === 0) throw new BadInput(`There is no cycle "${cycle}"${inWhich(thisTeam)}. Name its number, "current" or "next".`)

  const everybody = nodesIn(answer.users)
  const found = new Map(people.map((person) => {
    const name = keyOf(person)
    const byName = everybody.filter((one) => isLike(one.name, name))
    const one = everybody.find(({ id, displayName, email }) => [id, displayName, email].some((value) => isLike(value, name))) ?? (byName.length === 1 ? byName[0] : undefined)
    if (!one) throw new BadInput(byName.length > 1 ? `More than one person is called "${person}". Name one of ${named(byName.flatMap(({ displayName }) => (isText(displayName) ? [displayName] : [])))}.` : `There is nobody called "${person}". The action that finds people shows their names.`)
    return [name, { id: textOrNull(one.id), person: textOrNull(one.displayName), name: textOrNull(one.name), url: textOrNull(one.url) }] as const
  }))
  return { team: thisTeam, states: nodesIn(answer.workflowStates), labels: chosen, projects, cycles, people: found }
}
const inWhich = (team: JsonObject | null): string => (isText(partOf(team, 'key')) ? ` in the team ${String(team!.key)}` : '')
/** A label belongs to one team, or to all of them. */
const labelsIn = (team: Filter | null): Filter => (team ? { or: [{ team: { null: true } }, { team }] } : {})
const labelsLike = (names: readonly string[], team: Filter | null): Filter => ({ and: [{ or: names.map((name) => ({ name: like(name) })) }, ...(team ? [labelsIn(team)] : [])] })

// ── An issue in our words ─────────────────────────────────────────────────────

const PRIORITIES = ['none', 'urgent', 'high', 'medium', 'low'] as const
const STAGES: Readonly<Record<string, readonly string[]>> = { triage: ['triage'], backlog: ['backlog'], open: ['unstarted'], doing: ['started'], done: ['completed'], canceled: ['canceled', 'duplicate'] }
const stageOf = (state: Json | undefined): string | null => Object.keys(STAGES).find((stage) => STAGES[stage]!.includes(String(partOf(state, 'type')))) ?? null
const WHO = 'displayName name'
/** The program that wrote it has no name with which somebody can be called. */
const whoIs = (person: Json | undefined, bot?: Json): { person: string | null; name: string | null } => ({ person: (partOf(person, 'displayName') as string | null) ?? null, name: ((partOf(person, 'name') ?? partOf(bot, 'name')) as string | null) ?? null })

/** `labels`: how many labels of each issue are asked for. */
const ISSUE = (labels: number, text = true): string =>
  `id identifier title ${text ? 'description' : ''} priority estimate dueDate url createdAt updatedAt completedAt canceledAt state { name type } team { key name } assignee { ${WHO} } creator { ${WHO} } botActor { name } labels(first: ${labels}) { nodes { name } pageInfo { hasNextPage } } project { name } cycle { number } parent { identifier }`
function issueFrom(one: JsonObject): JsonObject {
  const [assignee, author] = [whoIs(one.assignee), whoIs(one.creator, one.botActor)]
  return {
    issue: one.identifier!, id: one.id!, team: partOf(one.team, 'key'), title: one.title!, text: fromThere(one.description), state: partOf(one.state, 'name'), stage: stageOf(one.state), priority: PRIORITIES[Number(one.priority)] ?? 'none', estimate: one.estimate ?? null,
    due: one.dueDate ?? null, labels: nodesIn(one.labels).map(({ name }) => name!), assignee: assignee.person, assigneeName: assignee.name, author: author.person, authorName: author.name, project: partOf(one.project, 'name'), cycle: partOf(one.cycle, 'number'),
    parent: partOf(one.parent, 'identifier'), madeAt: one.createdAt!, changedAt: one.updatedAt!, closedAt: one.completedAt ?? one.canceledAt ?? null, link: one.url!,
  }
}

const ISSUE_KEY = /^[A-Za-z][A-Za-z0-9]{0,9}-\d{1,9}$/
/** `ENG-12`, also out of the address of its page. */
function issueKey(value: Json | undefined, field = 'issue'): string {
  const given = isText(value) ? value.trim() : ''
  const key = /^https:\/\/linear\.app\/[^/]+\/issue\/([^/?#]+)/.exec(given)?.[1] ?? given
  if (!ISSUE_KEY.test(key) && !UUID.test(key)) throw new BadInput(`"${field}" has to be the key of an issue, such as ENG-12.`)
  return UUID.test(key) ? key.toLowerCase() : key.toUpperCase()
}
/** What a change has to know of the issue as it is. */
const BEFORE = 'id identifier updatedAt title description priority estimate dueDate trashed team { id key } state { id } assignee { id } project { id } cycle { id } parent { id } labels(first: 250) { nodes { id name parent { id } } }'
const issueAt = async (parts: Asks, value: Json | undefined): Promise<JsonObject> => (await graph(parts, `query ($issue: String!) { issue(id: $issue) { ${BEFORE} } }`, { issue: issueKey(value) })).issue as JsonObject
const teamOfIssue = (issue: JsonObject): Filter => ({ id: { eq: partOf(issue.team, 'id') } })
function checkVersion({ run }: Pick<FunctionParts, 'run'>, issue: JsonObject): void {
  if (isText(run.version) && Date.parse(String(issue.updatedAt)) !== Date.parse(run.version)) throw new ChangedThere('Somebody has changed this issue since it was read. Read it again.')
}

const find: AppFunction = async ({ input, ask, limit, note }) => {
  const names = await lookUp({ ask }, { team: isText(input.team) ? teamLike(input.team) : null, state: input.state!, labels: textsIn(input.labels), project: input.project!, cycle: input.cycle!, people: [input.assignee, input.author].filter(isText), alsoGone: true })
  const person = (value: Json | undefined): Filter => ({ id: { eq: itsId(names.people.get(keyOf(String(value))) as unknown as JsonObject) } })
  const stages = textsIn(input.stage).flatMap((stage) => STAGES[stage]!)
  const time = (field: string): Filter => (isText(input[field]) ? { gte: input[field] } : {})
  const filter: Filter = {
    ...(names.team && { team: { id: { eq: itsId(names.team) } } }),
    ...((isText(input.state) || stages.length > 0) && { state: { ...(isText(input.state) && { id: { in: names.states.map(({ id }) => id!) } }), ...(stages.length > 0 && { type: { in: stages } }) } }),
    ...(names.labels.length > 0 && { and: names.labels.map(({ id }) => ({ labels: { some: { id: { eq: id! } } } })) }),
    ...(names.projects.length > 0 && { project: { id: { in: names.projects } } }),
    ...(names.cycles.length > 0 && { cycle: { id: { in: names.cycles } } }),
    ...(isText(input.assignee) && { assignee: person(input.assignee) }),
    ...(isText(input.author) && { creator: person(input.author) }),
    ...(isText(input.priority) && { priority: { eq: PRIORITIES.indexOf(input.priority as (typeof PRIORITIES)[number]) } }),
    ...(isText(input.parent) && { parent: { id: { eq: itsId((await graph({ ask }, 'query ($issue: String!) { issue(id: $issue) { id } }', { issue: issueKey(input.parent, 'parent') })).issue) } } }),
    ...(isText(input.dueBefore) && { dueDate: { lte: input.dueBefore } }),
    ...(isText(input.changedSince) && { updatedAt: time('changedSince') }),
    ...(isText(input.madeSince) && { createdAt: time('madeSince') }),
  }
  const words = isText(input.words) ? input.words.trim() : null
  const from = words === null ? 'issues(' : 'searchIssues(term: $words, includeComments: true, '
  const query = `query ($filter: IssueFilter, $after: String, $first: Int!${words === null ? '' : ', $words: String!'}) { found: ${from}filter: $filter, first: $first, after: $after, orderBy: updatedAt) { nodes { ${ISSUE(25)} } ${PAGE_INFO} } }`
  const all = await pagesOf(async (after) => (await graph({ ask }, query, { filter, after, first: Math.min(PAGE, limit + 1), ...(words !== null && { words }) })).found!, { most: limit + 1, onCut: () => note('There are more issues than were read.') })
  if (all.some(({ labels }) => partOf(partOf(labels, 'pageInfo'), 'hasNextPage') === true)) note('An issue has more than 25 labels, and only these stand here. Read the issue for all of them.')
  return { issues: all.slice(0, limit + 1).map(issueFrom) }
}

const RELATED = 'identifier title state { name type }'
const LINKS = `attachments(first: 100) { nodes { id title subtitle url createdAt } ${PAGE_INFO} }`
const relatedFrom = (relation: JsonObject, kind: string | null, other: Json | undefined): JsonObject => ({ relation: relation.id!, kind, issue: partOf(other, 'identifier'), title: partOf(other, 'title'), state: partOf(partOf(other, 'state'), 'name') })
/** From the other side, `blocks` is `blocked_by`. The rest is called the same. */
const KINDS_BACK: Readonly<Record<string, string>> = { blocks: 'blocked_by', duplicate: 'duplicated_by' }
const read: AppFunction = async ({ input, ask, note }) => {
  const query = `query ($issue: String!) { issue(id: $issue) { ${ISSUE(250)} trashed children(first: 100) { nodes { ${RELATED} } ${PAGE_INFO} } ${LINKS} relations(first: 100) { nodes { id type relatedIssue { ${RELATED} } } } inverseRelations(first: 100) { nodes { id type issue { ${RELATED} } } } } }`
  const issue = (await graph({ ask }, query, { issue: issueKey(input.issue) })).issue as JsonObject
  if ([issue.children, issue.attachments].some((one) => partOf(partOf(one, 'pageInfo'), 'hasNextPage') === true)) note('It has more than 100 issues below it or links, and only the newest stand here.')
  return {
    ...issueFrom(issue), isInTrash: issue.trashed === true, parts: nodesIn(issue.children).map((one) => ({ issue: one.identifier!, title: one.title!, state: partOf(one.state, 'name') })),
    links: nodesIn(issue.attachments).map((one) => ({ link: one.url!, number: one.id!, title: one.title!, about: isText(one.subtitle) ? one.subtitle : null })),
    relations: [...nodesIn(issue.relations).map((one) => relatedFrom(one, textOrNull(one.type), one.relatedIssue)), ...nodesIn(issue.inverseRelations).map((one) => relatedFrom(one, KINDS_BACK[String(one.type)] ?? textOrNull(one.type), one.issue))],
  }
}

const COMMENT = `id body createdAt updatedAt url parentId user { ${WHO} } botActor { name } externalUser { name }`
function commentFrom(one: JsonObject): JsonObject {
  const by = whoIs(one.user, one.botActor)
  return { comment: one.id!, answerTo: one.parentId ?? null, by: by.person, byName: by.name ?? partOf(one.externalUser, 'name'), text: fromThere(one.body) ?? '', at: one.createdAt!, changedAt: one.updatedAt!, link: one.url! }
}
const readComments: AppFunction = async ({ input, ask, limit, note }) => {
  const query = `query ($issue: String!, $after: String) { issue(id: $issue) { comments(first: ${PAGE}, after: $after) { nodes { ${COMMENT} } ${PAGE_INFO} } } }`
  // Linear gives the newest first, and no other order
  const isNewest = input.newestFirst === true
  const all = await pagesOf(async (after) => partOf((await graph({ ask }, query, { issue: issueKey(input.issue), after })).issue, 'comments'), { most: isNewest ? limit + 1 : MOST_PAGES * PAGE, onCut: () => note('There are more comments than were read, and the oldest are missing.') })
  const sorted = [...all].sort((a, b) => (Date.parse(String(a.createdAt)) - Date.parse(String(b.createdAt))) * (isNewest ? -1 : 1))
  return { comments: sorted.slice(0, limit + 1).map(commentFrom) }
}

const readFile: AppFunction = async ({ input, ask, keep }) => {
  const link = String(input.link).trim()
  if (!link.startsWith(FILES) || /[\s?#]/.test(link)) throw new BadInput(`"link" has to be the address of a file at Linear, such as ${FILES}…, as it stands in a text.`)
  const parts = link.slice(FILES.length).split('/').filter((one) => one !== '').map(decoded)
  if (parts.length === 0) throw new BadInput('"link" names no file.')
  const { file, status } = await ask({ at: 'files', method: 'GET', path: parts.map((_, at) => `/{part_${at}}`).join('') }, Object.fromEntries(parts.map((one, at) => [`part_${at}`, one])), { asFile: MOST_OF_A_FILE, goesOn: (said) => ({ name: isText(input.name) ? input.name.trim() : (said.name ?? decoded(link.slice(link.lastIndexOf('/') + 1))) }) })
  if (status === 204) throw new TypeError('Linear gave no file.')
  return { name: file!.name, bytes: sizeOf(file!), content: keep(file!) }
}

const findPeople: AppFunction = async ({ input, ask, limit }) => {
  const words = textsIn(isText(input.words) ? input.words.split(/\s+/) : [])
  const filter: Filter = { active: { eq: true }, ...(words.length > 0 && { and: words.map((word) => ({ or: ['displayName', 'name', 'email'].map((field) => ({ [field]: { containsIgnoreCase: word } })) })) }) }
  const users = `(filter: $filter, first: ${PAGE}, after: $after) { nodes { ${WHO} email app } ${PAGE_INFO} }`
  const team = isText(input.team) ? itsId((await lookUp({ ask }, { team: teamLike(input.team) })).team) : null
  const all = await pagesOf(async (after) => {
    const answer = await graph({ ask }, team === null ? `query ($filter: UserFilter, $after: String) { users${users} }` : `query ($filter: UserFilter, $after: String, $team: String!) { team(id: $team) { members${users} } }`, { filter, after, ...(team !== null && { team }) })
    return team === null ? answer.users! : partOf(answer.team, 'members')
  }, { most: limit + 1 })
  return { people: all.slice(0, limit + 1).map((one) => ({ person: one.displayName!, name: one.name!, mail: one.app === true ? null : one.email!, isProgram: one.app === true })) }
}

const findTeams: AppFunction = async ({ input, ask, limit }) => {
  const filter: Filter = isText(input.words) ? { or: [{ name: { containsIgnoreCase: input.words.trim() } }, { key: like(input.words) }] } : {}
  const query = `query ($filter: TeamFilter, $after: String) { teams(filter: $filter, first: ${PAGE}, after: $after) { nodes { key name description private } ${PAGE_INFO} } }`
  const all = await pagesOf(async (after) => (await graph({ ask }, query, { filter, after })).teams!, { most: limit + 1 })
  return { teams: all.slice(0, limit + 1).map((one) => ({ team: one.key!, name: one.name!, about: isText(one.description) ? one.description : null, isPrivate: one.private! })) }
}

const readTeam: AppFunction = async ({ input, ask, note }) => {
  const team = itsId((await lookUp({ ask }, { team: teamLike(String(input.team)) })).team)
  const query = `query ($team: String!, $labels: IssueLabelFilter, $projects: ProjectFilter) { team(id: $team) { key name description private triageEnabled issueEstimationType states(first: 100) { nodes { name type position } } cycles(first: 20) { nodes { number name startsAt endsAt isActive } } }
    issueLabels(filter: $labels, first: 250) { nodes { name isGroup parent { name } team { key } } ${PAGE_INFO} } projects(filter: $projects, first: 100) { nodes { name status { type } } ${PAGE_INFO} } }`
  const answer = await graph({ ask }, query, { team, labels: labelsIn({ id: { eq: team } }), projects: { accessibleTeams: { some: { id: { eq: team } } } } })
  if (partOf(partOf(answer.issueLabels, 'pageInfo'), 'hasNextPage') === true) note('There are more labels than the 250 that stand here.')
  if (partOf(partOf(answer.projects, 'pageInfo'), 'hasNextPage') === true) note('There are more projects than the 100 of which the open ones stand here. The action that finds projects shows them.')
  const found = answer.team as JsonObject
  return {
    team: found.key!, name: found.name!, about: isText(found.description) ? found.description : null, isPrivate: found.private!,
    states: nodesIn(found.states).sort((a, b) => Number(a.position) - Number(b.position)).map((one) => ({ state: one.name!, stage: stageOf(one) })),
    labels: nodesIn(answer.issueLabels).filter(({ isGroup }) => isGroup !== true).map((one) => ({ label: one.name!, group: partOf(one.parent, 'name') })),
    projects: nodesIn(answer.projects).filter(({ status }) => !['completed', 'canceled'].includes(String(partOf(status, 'type')))).map(({ name }) => name!),
    cycles: nodesIn(found.cycles).map((one) => ({ cycle: one.number!, name: one.name ?? null, from: one.startsAt!, to: one.endsAt!, isCurrent: one.isActive! })),
    estimates: found.issueEstimationType === 'notUsed' ? null : found.issueEstimationType!,
  }
}

const findProjects: AppFunction = async ({ input, ask, limit }) => {
  const { team } = isText(input.team) ? await lookUp({ ask }, { team: teamLike(input.team) }) : { team: null }
  const filter: Filter = { ...(isText(input.words) && { name: { containsIgnoreCase: input.words.trim() } }), ...(team && { accessibleTeams: { some: { id: { eq: itsId(team) } } } }) }
  const query = `query ($filter: ProjectFilter, $after: String) { projects(filter: $filter, first: 50, after: $after, orderBy: updatedAt) { nodes { name url targetDate status { name type } lead { ${WHO} } teams(first: 20) { nodes { key } } } ${PAGE_INFO} } }`
  const all = await pagesOf(async (after) => (await graph({ ask }, query, { filter, after })).projects!, { most: limit + 1 })
  return { projects: all.slice(0, limit + 1).map((one) => ({ project: one.name!, state: partOf(one.status, 'name'), lead: whoIs(one.lead).person, due: one.targetDate ?? null, teams: nodesIn(one.teams).map(({ key }) => key!), link: one.url! })) }
}

/** What a company has set up. Teams have states and labels of their own, and projects can belong to several. */
export const CHOICES: ChoicesOf = {
  async team({ ask }) {
    const query = `query ($after: String) { teams(first: ${PAGE}, after: $after) { nodes { key name } ${PAGE_INFO} } }`
    return (await pagesOf(async (after) => (await graph({ ask }, query, { after })).teams!, { most: MOST_CHOICES })).flatMap(({ key, name }) => (isText(key) ? [{ value: key, title: isText(name) ? name : key }] : []))
  },
  async state(parts) {
    const query = `query ($filter: WorkflowStateFilter, $after: String) { workflowStates(filter: $filter, first: ${PAGE}, after: $after) { nodes { name type position } ${PAGE_INFO} } }`
    const all = await pagesOf(async (after) => (await graph(parts, query, { filter: teamOf(parts), after })).workflowStates!, { most: MOST_CHOICES })
    // in the order in which work goes through them
    const stage = ({ type }: JsonObject) => Object.values(STAGES).flat().indexOf(String(type))
    return eachOnce(all.sort((a, b) => stage(a) - stage(b) || Number(a.position) - Number(b.position)).map(({ name }) => ({ name: textOrNull(name) })))
  },
  async label(parts) {
    const { team } = teamOf(parts)
    const query = `query ($filter: IssueLabelFilter, $after: String) { issueLabels(filter: $filter, first: ${PAGE}, after: $after) { nodes { name isGroup parent { name } } ${PAGE_INFO} } }`
    const all = await pagesOf(async (after) => (await graph(parts, query, { filter: team === undefined ? {} : labelsIn(team as Filter), after })).issueLabels!, { most: MOST_CHOICES })
    const labels = all.filter(({ isGroup }) => isGroup !== true)
    // two groups can have a label with the same name
    const isTwice = (name: Json | undefined) => labels.filter((one) => isLike(one.name, String(name))).length > 1
    return eachOnce(labels.map(({ name, parent }) => ({ name: isObject(parent) && isTwice(name) ? filled`${parent.name}/${name}` : textOrNull(name), ...(isObject(parent) && isText(parent.name) && { about: parent.name }) })))
  },
  async project(parts) {
    const { team } = teamOf(parts)
    const query = `query ($filter: ProjectFilter, $after: String) { projects(filter: $filter, first: 50, after: $after, orderBy: updatedAt) { nodes { id name status { type } } ${PAGE_INFO} } }`
    const all = await pagesOf(async (after) => (await graph(parts, query, { filter: team === undefined ? {} : { accessibleTeams: { some: team } }, after })).projects!, { most: MOST_CHOICES })
    return eachOnce(all.filter(({ status }) => !['completed', 'canceled'].includes(String(partOf(status, 'type')))).map(({ name }) => ({ name: textOrNull(name) })))
  },
}
const teamOf = (parts: Parameters<ChoicesOf[string]>[0]): Filter => { const team = mayBeWithin(parts, 'team'); return team === null ? {} : { team: teamLike(team) } }

// ── Changes ───────────────────────────────────────────────────────────────────

/** What we have made has a number of our own. A second creation with it is refused, so whoever is refused looks first whether it is there. */
async function made<T extends JsonObject>(make: () => Promise<T>, there: () => Promise<T | null>): Promise<T> {
  try {
    return await make()
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'not_possible')) throw error
    const found = await there()
    if (!found) throw error
    return found
  }
}
const idOf = ({ run }: Pick<FunctionParts, 'run'>): string => run.uuid4!

/** The fields of an issue as Linear wants them. `null` empties one. */
function valuesOf(input: JsonObject, names: Found): JsonObject {
  const one = (field: string, there: string, value: (given: Json) => Json): JsonObject => (input[field] === undefined ? {} : { [there]: input[field] === null ? null : value(input[field]) })
  return {
    ...(isText(input.title) && { title: input.title.trim() }),
    ...(names.states[0] && { stateId: itsId(names.states[0]) }),
    ...one('assignee', 'assigneeId', (person) => itsId(names.people.get(keyOf(String(person))) as unknown as JsonObject)),
    ...one('priority', 'priority', (priority) => PRIORITIES.indexOf(priority as (typeof PRIORITIES)[number])),
    ...one('estimate', 'estimate', (estimate) => estimate),
    ...one('due', 'dueDate', (due) => due),
    ...one('project', 'projectId', () => names.projects[0]!),
    ...one('cycle', 'cycleId', () => names.cycles[0]!),
  }
}
const makeIssue: AppFunction = async (parts) => {
  const { input, ask } = parts
  const text = isText(input.text) ? input.text : null
  const [parent, names] = [isText(input.parent) ? issueKey(input.parent, 'parent') : null, await lookUp({ ask }, { team: teamLike(String(input.team)), state: input.state!, labels: textsIn(input.labels), project: input.project!, cycle: input.cycle!, people: [...(isText(input.assignee) ? [input.assignee] : []), ...peopleIn(text ?? '')] })]
  const { id } = parent === null ? { id: null } : ((await graph({ ask }, 'query ($issue: String!) { issue(id: $issue) { id } }', { issue: parent })).issue as JsonObject)
  const values = { id: idOf(parts), teamId: itsId(names.team), ...valuesOf(input, names), ...(text !== null && { description: forThere(text, names.people) }), ...(names.labels.length > 0 && { labelIds: names.labels.map(itsId) }), ...(id != null && { parentId: id }) }
  return made(async () => {
    const { issue } = (await change({ ask }, 'mutation ($input: IssueCreateInput!) { issueCreate(input: $input) { issue { identifier url } } }', { input: values })).issueCreate as JsonObject
    return { issue: partOf(issue, 'identifier'), link: partOf(issue, 'url') }
  }, () => issueOfOurs(parts))
}
/** Also when somebody has put it into the trash already. */
async function issueOfOurs(parts: Pick<FunctionParts, 'ask' | 'run'>): Promise<JsonObject | null> {
  const [one] = nodesIn((await graph(parts, 'query ($id: ID!) { issues(filter: { id: { eq: $id } }, first: 1, includeArchived: true) { nodes { identifier url } } }', { id: idOf(parts) })).issues)
  return one ? { issue: one.identifier!, link: one.url! } : null
}
const madeIssue: AppFunction = async (parts) => ({ found: [await issueOfOurs(parts)].filter((one) => one !== null) })

const addedTo = (before: string, text: string): string => (before.trim() === '' ? text : `${before.trimEnd()}\n\n${text}`)
const namesOf = async (parts: Asks, input: JsonObject, team: Filter): Promise<Found> =>
  lookUp(parts, { team, state: input.state!, labels: [...textsIn(input.labels), ...textsIn(input.addLabels)], project: input.project!, cycle: input.cycle!, people: [...(isText(input.assignee) ? [input.assignee] : []), ...[input.text, input.addText].filter(isText).flatMap(peopleIn)] })
/** Which labels an issue has afterwards. Of a group it can have one, so a new one takes the place of the one before. */
function labelsAfter(input: JsonObject, names: Found, before: JsonObject): { ids: string[]; replaced: string[] } | null {
  const [set, add, remove] = [input.labels !== undefined, textsIn(input.addLabels), textsIn(input.removeLabels)]
  if (set && add.length + remove.length > 0) throw new BadInput('Give "labels" for all labels, or "addLabels" and "removeLabels", and not both.')
  if (!set && add.length + remove.length === 0) return null
  if (set) return { ids: names.labels.map(itsId), replaced: [] }
  const there = nodesIn(before.labels)
  const groups = new Set(names.labels.map(({ parent }) => partOf(parent, 'id')).filter((id) => id !== null))
  const isNew = (id: Json) => names.labels.some((one) => one.id === id)
  const replaced = there.filter(({ id, parent = null }) => !isNew(id!) && isObject(parent) && groups.has(parent.id!))
  const stays = there.filter((one) => !replaced.includes(one) && !remove.some((name) => isLike(one.name, name)))
  return { ids: [...new Set([...stays, ...names.labels].map(itsId))], replaced: namesIn(replaced) }
}
const changeIssue: AppFunction = async (parts) => {
  const { input, ask, note, known, writeDown } = parts
  if (Object.keys(input).every((name) => name === 'issue' || input[name] === undefined || (Array.isArray(input[name]) && input[name].length === 0 && name !== 'labels'))) throw new BadInput('Say what to change: nothing here does.')
  if (isText(input.addText) && input.text !== undefined) throw new BadInput('Give "text" or "addText", and not both.')
  const before = await issueAt({ ask }, input.issue)
  checkVersion(parts, before)
  const names = await namesOf({ ask }, input, isText(input.team) ? teamLike(input.team) : teamOfIssue(before))
  const labels = labelsAfter(input, names, before)
  if (labels && labels.replaced.length > 0) note(`An issue has one label of a group. The new one takes the place of ${named(labels.replaced)}.`)
  const text = isText(input.addText) ? addedTo(String(before.description ?? ''), forThere(input.addText, names.people)) : input.text === undefined ? null : isText(input.text) ? forThere(input.text, names.people) : ''
  const parent = input.parent === undefined ? undefined : input.parent === null ? null : itsId((await graph({ ask }, 'query ($issue: String!) { issue(id: $issue) { id } }', { issue: issueKey(input.parent, 'parent') })).issue)
  const values = { ...(names.team!.id !== partOf(before.team, 'id') && { teamId: itsId(names.team) }), ...valuesOf(input, names), ...(text !== null && { description: text }), ...(labels && { labelIds: labels.ids }), ...(parent !== undefined && { parentId: parent }) }
  // Linear takes the nearest size of the team in place of the one that was asked for
  if (input.estimate !== undefined && known === null) await writeDown({ estimate: before.estimate ?? null })
  if (Object.keys(values).length === 0) return { issue: before.identifier! }
  const { issue } = (await change({ ask }, 'mutation ($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { issue { identifier estimate } } }', { id: itsId(before), input: values })).issueUpdate as JsonObject
  const size = partOf(issue, 'estimate')
  if (typeof input.estimate === 'number' && size !== null && size !== input.estimate) note(`The team has other sizes, and Linear has taken the nearest one: ${String(size)}.`)
  return { issue: partOf(issue, 'identifier') }
}
const changedIssue: AppFunction = async (parts) => {
  const { input, ask, known } = parts
  const there = await issueAt({ ask }, input.issue)
  const names = await namesOf({ ask }, input, isText(input.team) ? teamLike(input.team) : teamOfIssue(there))
  const wanted = valuesOf(input, names)
  const isSame: Readonly<Record<string, Json | undefined>> = {
    title: there.title, stateId: partOf(there.state, 'id'), assigneeId: partOf(there.assignee, 'id'), priority: there.priority, dueDate: there.dueDate ?? null, projectId: partOf(there.project, 'id'), cycleId: partOf(there.cycle, 'id'),
    // another size than before is ours, although it is not the one that was asked for
    estimate: known && (there.estimate ?? null) !== known.estimate && wanted.estimate !== null ? wanted.estimate! : (there.estimate ?? null),
  }
  const [now, labels] = [nodesIn(there.labels).map(({ id }) => textOrNull(id)), names.labels.map(itsId)]
  const text = formOf(String(there.description ?? ''))
  const written = (field: 'text' | 'addText') => formOf(forThere(String(input[field] ?? ''), names.people))
  const isThere = names.team!.id === partOf(there.team, 'id') && Object.entries(wanted).every(([field, value]) => value === isSame[field])
    && (input.text === undefined || text === written('text')) && (!isText(input.addText) || text.endsWith(written('addText')))
    && labels.every((id) => now.includes(id)) && (input.labels === undefined || now.length === labels.length) && !textsIn(input.removeLabels).some((name) => nodesIn(there.labels).some((one) => isLike(one.name, name)))
    && (input.parent === undefined || (input.parent === null ? there.parent === null : ((await graph({ ask }, 'query ($issue: String!) { issue(id: $issue) { id } }', { issue: issueKey(input.parent, 'parent') })).issue as JsonObject).id === partOf(there.parent, 'id')))
  return { found: isThere ? [{ issue: there.identifier! }] : [] }
}

const moveIssue: AppFunction = async (parts) => {
  const { input, ask } = parts
  const before = await issueAt({ ask }, input.issue)
  const { states } = await lookUp({ ask }, { team: teamOfIssue(before), state: input.to! })
  if (partOf(before.state, 'id') !== states[0]!.id) await change({ ask }, 'mutation ($id: String!, $state: String!) { issueUpdate(id: $id, input: { stateId: $state }) { success } }', { id: itsId(before), state: itsId(states[0]) })
  return { state: states[0]!.name!, stage: stageOf(states[0]) }
}
const movedTo: AppFunction = async ({ input, ask }) => {
  const { issue } = await graph({ ask }, 'query ($issue: String!) { issue(id: $issue) { state { name type } } }', { issue: issueKey(input.issue) })
  const state = partOf(issue, 'state')
  return { found: isLike(partOf(state, 'name') ?? undefined, String(input.to)) ? [{ state: partOf(state, 'name'), stage: stageOf(state) }] : [] }
}

const inTrash = (isIn: boolean): AppFunction => async (parts) => {
  const before = await issueAt(parts, parts.input.issue)
  if (isIn) checkVersion(parts, before)
  if ((before.trashed === true) !== isIn) await change(parts, `mutation ($id: String!) { ${isIn ? 'issueDelete' : 'issueUnarchive'}(id: $id) { success } }`, { id: itsId(before) })
  return {}
}
const isInTrash = (isIn: boolean): AppFunction => async (parts) => ({ found: ((await issueAt(parts, parts.input.issue)).trashed === true) === isIn ? [{}] : [] })

const writeComment: AppFunction = async (parts) => {
  const { input, ask } = parts
  const text = String(input.text)
  const people = peopleIn(text)
  const names = people.length === 0 ? new Map<string, Person>() : (await lookUp({ ask }, { team: null, people })).people
  // only the first comment of a thread takes answers
  const answered = isText(input.answerTo) ? (nodesIn((await graph({ ask }, 'query ($id: ID!) { comments(filter: { id: { eq: $id } }, first: 1) { nodes { id parentId issue { id identifier } } } }', { id: uuidIn(input.answerTo, 'answerTo') })).comments)[0] ?? null) : undefined
  if (answered === null) throw new BadInput('There is no comment with the number in "answerTo".')
  const issue = issueKey(input.issue)
  if (answered && ![partOf(answered.issue, 'identifier'), partOf(answered.issue, 'id')].includes(issue)) throw new BadInput('The comment in "answerTo" belongs to another issue.')
  return made(async () => {
    const { comment } = (await change({ ask }, 'mutation ($input: CommentCreateInput!) { commentCreate(input: $input) { comment { id url } } }', { input: { id: idOf(parts), issueId: issue, body: forThere(text, names), ...(answered && { parentId: answered.parentId ?? answered.id! }) } })).commentCreate as JsonObject
    return { comment: partOf(comment, 'id'), link: partOf(comment, 'url') }
  }, () => commentOfOurs(parts))
}
function uuidIn(value: Json | undefined, field: string): string {
  if (typeof value !== 'string' || !UUID.test(value.trim())) throw new BadInput(`"${field}" has to be the number of one that was read, such as 2174add1-f7c8-44e3-bbf3-2d60b5ea8bc9.`)
  return value.trim().toLowerCase()
}
async function commentOfOurs(parts: Pick<FunctionParts, 'ask' | 'run'>, id = idOf(parts)): Promise<JsonObject | null> {
  const [one] = nodesIn((await graph(parts, 'query ($id: ID!) { comments(filter: { id: { eq: $id } }, first: 1, includeArchived: true) { nodes { id url } } }', { id })).comments)
  return one ? { comment: one.id!, link: one.url! } : null
}
const commented: AppFunction = async (parts) => ({ found: [await commentOfOurs(parts)].filter((one) => one !== null) })
const deleteComment: AppFunction = async (parts) => {
  const id = uuidIn(parts.input.comment, 'comment')
  const [one] = nodesIn((await graph(parts, 'query ($id: ID!) { comments(filter: { id: { eq: $id } }, first: 1) { nodes { id } } }', { id })).comments)
  if (!one) throw new BadInput('There is no comment with this number any more.')
  await change(parts, 'mutation ($id: String!) { commentDelete(id: $id) { success } }', { id })
  return {}
}
const goneComment: AppFunction = async (parts) => ({ found: (await commentOfOurs(parts, uuidIn(parts.input.comment, 'comment'))) === null ? [{}] : [] })

const addLink: AppFunction = async (parts) => {
  const { input, ask } = parts
  const [issue, link] = [issueKey(input.issue), String(input.link).trim()]
  // Linear would change the one that is there, and nobody could take back which name it had
  const there = await pagesOf(async (after) => partOf((await graph({ ask }, `query ($issue: String!, $after: String) { issue(id: $issue) { attachments(first: ${PAGE}, after: $after) { nodes { id url } ${PAGE_INFO} } } }`, { issue, after })).issue, 'attachments'), { most: Number.POSITIVE_INFINITY })
  const same = there.find(({ url }) => url === link)
  if (same && same.id !== idOf(parts)) throw new BadInput('This issue has this link already.')
  return made(async () => {
    const { attachment } = (await change({ ask }, 'mutation ($id: String, $issue: String!, $link: String!, $title: String) { attachmentLinkURL(id: $id, issueId: $issue, url: $link, title: $title) { attachment { id } } }', { id: idOf(parts), issue, link, title: isText(input.title) ? input.title.trim() : null })).attachmentLinkURL as JsonObject
    return { number: partOf(attachment, 'id') }
  }, () => linkOfOurs(parts))
}
async function linkOfOurs(parts: Pick<FunctionParts, 'ask' | 'run'>, id = idOf(parts)): Promise<JsonObject | null> {
  const [one] = nodesIn((await graph(parts, 'query ($id: ID!) { attachments(filter: { id: { eq: $id } }, first: 1) { nodes { id } } }', { id })).attachments)
  return one ? { number: one.id! } : null
}
const linked: AppFunction = async (parts) => ({ found: [await linkOfOurs(parts)].filter((one) => one !== null) })
const removeLink: AppFunction = async (parts) => {
  const id = uuidIn(parts.input.number, 'number')
  if ((await linkOfOurs(parts, id)) === null) throw new BadInput('There is no link with this number any more.')
  await change(parts, 'mutation ($id: String!) { attachmentDelete(id: $id) { success } }', { id })
  return {}
}
const goneLink: AppFunction = async (parts) => ({ found: (await linkOfOurs(parts, uuidIn(parts.input.number, 'number'))) === null ? [{}] : [] })

const relationsOf = async (parts: Asks, issue: Json | undefined): Promise<{ id: string; all: JsonObject[] }> => {
  const found = (await graph(parts, 'query ($issue: String!) { issue(id: $issue) { id relations(first: 250) { nodes { id type relatedIssue { id } } } inverseRelations(first: 250) { nodes { id type issue { id } } } } }', { issue: issueKey(issue) })).issue as JsonObject
  return {
    id: itsId(found),
    all: [...nodesIn(found.relations).map((one) => ({ id: one.id!, kind: one.type!, other: partOf(one.relatedIssue, 'id') })), ...nodesIn(found.inverseRelations).map((one) => ({ id: one.id!, kind: KINDS_BACK[String(one.type)] ?? one.type!, other: partOf(one.issue, 'id') }))],
  }
}
const relate: AppFunction = async (parts) => {
  const { input, ask } = parts
  const { id: issue, all } = await relationsOf({ ask }, input.issue)
  const other = itsId((await graph({ ask }, 'query ($issue: String!) { issue(id: $issue) { id } }', { issue: issueKey(input.to, 'to') })).issue)
  if (issue === other) throw new BadInput('An issue cannot be related to itself.')
  if (all.some((one) => one.other === other && one.kind === input.kind && one.id !== idOf(parts))) throw new BadInput('These two issues are related in this way already.')
  const isBack = input.kind === 'blocked_by'
  const values = { id: idOf(parts), issueId: isBack ? other : issue, relatedIssueId: isBack ? issue : other, type: isBack ? 'blocks' : input.kind! }
  return made(async () => {
    const { issueRelation } = (await change({ ask }, 'mutation ($input: IssueRelationCreateInput!) { issueRelationCreate(input: $input) { issueRelation { id } } }', { input: values })).issueRelationCreate as JsonObject
    return { issue: input.issue!, relation: partOf(issueRelation, 'id') }
  }, () => relationOfOurs(parts))
}
async function relationOfOurs(parts: Pick<FunctionParts, 'ask' | 'run' | 'input'>, id = idOf(parts)): Promise<JsonObject | null> {
  const { all } = await relationsOf(parts, parts.input.issue)
  return all.some((one) => one.id === id) ? { issue: parts.input.issue!, relation: id } : null
}
const related: AppFunction = async (parts) => ({ found: [await relationOfOurs(parts)].filter((one) => one !== null) })
const unrelate: AppFunction = async (parts) => {
  const id = uuidIn(parts.input.relation, 'relation')
  if ((await relationOfOurs(parts, id)) === null) throw new BadInput('This issue has no relation with this number any more.')
  await change(parts, 'mutation ($id: String!) { issueRelationDelete(id: $id) { success } }', { id })
  return {}
}
const goneRelation: AppFunction = async (parts) => ({ found: (await relationOfOurs(parts, uuidIn(parts.input.relation, 'relation'))) === null ? [{}] : [] })

// ── What is new ──────────────────────────────────────────────────────────────

const isBetween = (at: Json | undefined, { since, until }: FunctionParts['run']): boolean => Date.parse(String(at)) >= Date.parse(since!) && Date.parse(String(at)) <= Date.parse(until!)
/** Which team is asked for, and who we are: without `alsoOwn`, an agent would begin work because of what it has done itself. */
async function starting({ input, ask }: Pick<FunctionParts, 'input' | 'ask'>): Promise<{ team: Filter; isWanted(...by: Json[]): boolean }> {
  const { team } = isText(input.team) ? await lookUp({ ask }, { team: teamLike(input.team) }) : { team: null }
  const me = input.alsoOwn === true ? null : partOf((await graph({ ask }, '{ viewer { id } }')).viewer, 'id')
  return { team: team ? { team: { id: { eq: itsId(team) } } } : {}, isWanted: (...by) => me === null || !by.includes(me) }
}
const newIssues: AppFunction = async (parts) => {
  const { run, ask } = parts
  const { team, isWanted } = await starting(parts)
  const query = `query ($filter: IssueFilter, $after: String) { issues(filter: $filter, first: ${PAGE}, after: $after) { nodes { ${ISSUE(25).replace('creator {', 'creator { id').replace('botActor {', 'botActor { id')} } ${PAGE_INFO} } }`
  const all = await pagesOf(async (after) => (await graph({ ask }, query, { filter: { ...team, createdAt: { gte: run.since!, lte: run.until! } }, after })).issues!, { most: Number.POSITIVE_INFINITY })
  return { issues: all.filter(({ creator, botActor }) => isWanted(partOf(creator, 'id'), partOf(botActor, 'id'))).map(issueFrom) }
}
const newComments: AppFunction = async (parts) => {
  const { run, ask } = parts
  const { team, isWanted } = await starting(parts)
  const filter = { createdAt: { gte: run.since!, lte: run.until! }, ...(Object.keys(team).length > 0 ? { issue: team } : { issue: { null: false } }) }
  const query = `query ($filter: CommentFilter, $after: String) { comments(filter: $filter, first: ${PAGE}, after: $after) { nodes { ${COMMENT.replace('user {', 'user { id').replace('botActor {', 'botActor { id')} issue { identifier title team { key } } } ${PAGE_INFO} } }`
  const all = await pagesOf(async (after) => (await graph({ ask }, query, { filter, after })).comments!, { most: Number.POSITIVE_INFINITY })
  return { comments: all.filter(({ user, botActor }) => isWanted(partOf(user, 'id'), partOf(botActor, 'id'))).map((one) => ({ issue: partOf(one.issue, 'identifier'), title: partOf(one.issue, 'title'), team: partOf(partOf(one.issue, 'team'), 'key'), ...commentFrom(one) })) }
}

const priorityOf = (value: Json): Json => (value === null ? null : (PRIORITIES[Number(value)] ?? String(value)))
const wordsOf = (value: Json): Json => (value === null ? null : String(value))
/** What a line of the history can change: how it is asked for, our name for the field, and how its value is shown. */
const HISTORY: ReadonlyArray<{ of: string; ask: string; field: string; shown(value: Json): Json }> = [
  { of: 'State', ask: ' { name type }', field: 'state', shown: (one) => partOf(one, 'name') }, { of: 'Title', ask: '', field: 'title', shown: wordsOf }, { of: 'Assignee', ask: ' { displayName }', field: 'assignee', shown: (one) => partOf(one, 'displayName') },
  { of: 'Priority', ask: '', field: 'priority', shown: priorityOf }, { of: 'Estimate', ask: '', field: 'estimate', shown: wordsOf }, { of: 'DueDate', ask: '', field: 'due', shown: wordsOf }, { of: 'Project', ask: ' { name }', field: 'project', shown: (one) => partOf(one, 'name') },
  { of: 'Cycle', ask: ' { number }', field: 'cycle', shown: (one) => wordsOf(partOf(one, 'number')) }, { of: 'Parent', ask: ' { identifier }', field: 'parent', shown: (one) => partOf(one, 'identifier') }, { of: 'Team', ask: ' { key }', field: 'team', shown: (one) => partOf(one, 'key') },
]
const LINE = `id createdAt actorId actor { ${WHO} } botActor { id name } ${HISTORY.map(({ of, ask }) => `from${of}${ask} to${of}${ask}`).join(' ')} addedLabels { name } removedLabels { name } updatedDescription trashed`
const historyOf = (first: number, after = ''): string => `history(first: ${first}${after}) { nodes { ${LINE} } ${PAGE_INFO} }`
function changesIn(line: JsonObject): JsonObject[] {
  const fields = HISTORY.flatMap(({ of, field, shown }) => {
    const [from, to] = [shown(line[`from${of}`] ?? null), shown(line[`to${of}`] ?? null)]
    return from === to ? [] : [{ field, from, to }]
  })
  const labels = [...list<JsonObject>(line.removedLabels).map(({ name }) => ({ field: 'labels', from: name!, to: null })), ...list<JsonObject>(line.addedLabels).map(({ name }) => ({ field: 'labels', from: null, to: name! }))]
  return [...fields, ...labels, ...(line.updatedDescription === true ? [{ field: 'text', from: null, to: null }] : [])]
}
interface Touched { issue: JsonObject; lines: JsonObject[] }
/** The issues that somebody touched since then, each with the lines of its history from this time. */
async function touched(parts: FunctionParts, team: Filter): Promise<Touched[]> {
  const { run, ask } = parts
  // twenty issues with twenty lines each are as much as one question may cost
  const query = `query ($filter: IssueFilter, $after: String) { issues(filter: $filter, first: 20, after: $after, orderBy: updatedAt) { nodes { identifier id title url state { name type } team { key } ${historyOf(20)} } ${PAGE_INFO} } }`
  const issues = await pagesOf(async (after) => (await graph({ ask }, query, { filter: { ...team, updatedAt: { gte: run.since! } }, after })).issues!, { most: Number.POSITIVE_INFINITY })
  // the newest line comes first, so after one that is older nothing counts any more
  const goesOn = (page: readonly JsonObject[]) => Date.parse(String(page.at(-1)?.createdAt)) >= Date.parse(run.since!) || Date.parse(String(page[0]?.createdAt)) < Date.parse(String(page.at(-1)?.createdAt))
  const all: Touched[] = []
  for (const issue of issues) {
    const first = issue.history as JsonObject
    const lines = await pagesOf(async (after) => (after === null ? first : partOf((await graph({ ask }, `query ($issue: String!, $after: String) { issue(id: $issue) { ${historyOf(100, ', after: $after')} } }`, { issue: itsId(issue), after })).issue, 'history')), { most: Number.POSITIVE_INFINITY, goesOn })
    all.push({ issue, lines: lines.filter(({ createdAt }) => isBetween(createdAt, run)) })
  }
  return all
}
const lineFrom = ({ issue }: Touched, line: JsonObject): JsonObject => {
  const by = whoIs(line.actor, line.botActor)
  return { issue: issue.identifier!, team: partOf(issue.team, 'key'), title: issue.title!, change: line.id!, by: by.person, byName: by.name, at: line.createdAt!, link: issue.url! }
}
const inOrder = (all: JsonObject[]): JsonObject[] => all.sort((a, b) => Date.parse(String(a.at)) - Date.parse(String(b.at)))
const changedIssues: AppFunction = async (parts) => {
  const { team, isWanted } = await starting(parts)
  const all = await touched(parts, team)
  return {
    changes: inOrder(all.flatMap((one) => one.lines.filter(({ actorId, botActor }) => isWanted(actorId ?? null, partOf(botActor, 'id'))).flatMap((line) => {
      // that it was moved has a start of its own
      const changes = changesIn(line).filter(({ field }) => field !== 'state')
      return changes.length === 0 ? [] : [{ ...lineFrom(one, line), state: partOf(one.issue.state, 'name'), changes }]
    }))),
  }
}
const movedIssues: AppFunction = async (parts) => {
  const { team, isWanted } = await starting(parts)
  const all = await touched(parts, team)
  return {
    moves: inOrder(all.flatMap((one) => one.lines.filter(({ actorId, botActor, toState }) => isObject(toState) && isWanted(actorId ?? null, partOf(botActor, 'id'))).map((line) => ({ ...lineFrom(one, line), from: partOf(line.fromState, 'name'), state: partOf(line.toState, 'name'), stage: stageOf(line.toState) })))),
  }
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-issues': find, 'read-issue': read, 'read-comments': readComments, 'read-file': readFile, 'find-people': findPeople, 'find-teams': findTeams, 'read-team': readTeam, 'find-projects': findProjects,
  'make-issue': makeIssue, 'made-issue': madeIssue, 'change-issue': changeIssue, 'changed-issue': changedIssue, 'move-issue': moveIssue, 'moved-issue': movedTo,
  'delete-issue': inTrash(true), 'deleted-issue': isInTrash(true), 'restore-issue': inTrash(false), 'restored-issue': isInTrash(false),
  'write-comment': writeComment, commented, 'delete-comment': deleteComment, 'gone-comment': goneComment, 'add-link': addLink, linked, 'remove-link': removeLink, 'gone-link': goneLink,
  'relate-issues': relate, related, 'unrelate-issues': unrelate, 'gone-relation': goneRelation,
  'new-issues': newIssues, 'changed-issues': changedIssues, 'moved-issues': movedIssues, 'new-comments': newComments,
}
