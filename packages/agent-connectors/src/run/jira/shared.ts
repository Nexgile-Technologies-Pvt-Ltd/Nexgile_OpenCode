/** What every function for Jira needs: how the two kinds of it differ, an issue in our words, the search, and in which projects the connection may work. */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, KeptClosed, NotAllowed, NotDone } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { ADF, minutesSince, oneOrMore, plainWords, quoted, type TextWay, WIKI } from '../atlassian.ts'
import { inAnswer, isText } from '../common.ts'
import { type RecordField, type RecordKind, seenFields } from '../fields.ts'
import type { AppFunction, AskedAnswer, AskHow, FunctionParts, PrepareParts } from '../index.ts'

export type Asks = Pick<PrepareParts, 'ask'>
/** For whoever has to know where the connection may work. */
export type Held = Pick<PrepareParts, 'ask' | 'settings'>

/** Where the two differ. */
export interface Way {
  system: string
  isCloud: boolean
  texts: TextWay
  /** The number of a person: in the cloud the one of their account, and the name with which they sign in elsewhere. */
  person: 'accountId' | 'name'
}

export const CLOUD_WAY: Way = { system: 'Jira', isCloud: true, person: 'accountId', texts: ADF }
export const OWN_WAY: Way = { system: 'Jira Data Center', isCloud: false, person: 'name', texts: WIKI }

// ── What an answer has ──────────────────────────────────────────────────────────

export interface Issue { id: string; key: string; fields: JsonObject; properties?: JsonObject; editmeta?: { fields?: Record<string, Meta> }; changelog?: { histories?: History[]; total?: number } }
export interface History { id: string; author?: JsonObject; created: string; items: Array<{ field: string; fieldId?: string; fromString: string | null; toString: string | null }> }
/** What Jira says of a field on the screen for a new issue, or for a change. */
export interface Meta {
  name: string
  fieldId?: string
  key?: string
  required?: boolean
  hasDefaultValue?: boolean
  schema: { type: string; items?: string; custom?: string; system?: string }
  allowedValues?: JsonObject[]
}

/** The marks of ours, beside an issue or a comment. */
export const MARK = 'nexgile'
export const KEPT_MARKS = 20
export const attemptsIn = (properties: JsonObject | undefined): string[] => {
  const own = properties?.[MARK]
  return isObject(own) && Array.isArray(own.attempts) ? own.attempts.filter((one) => typeof one === 'string') : []
}
/** Jira keeps one value for each name, so ours has the last attempts. The one of this call stands at the end. */
export const marked = (before: readonly string[], { attempt }: FunctionParts['run']): JsonObject[] => [{ key: MARK, value: { attempts: [...before.filter((one) => one !== attempt), attempt!].slice(-KEPT_MARKS) } }]

export const wordOf = (value: Json | undefined): string | null => (isObject(value) && typeof value.name === 'string' ? value.name : null)
export const STAGES: Readonly<Record<string, string>> = { new: 'open', indeterminate: 'doing', done: 'done' }
export const stageOf = (state: Json | undefined): string | null => (isObject(state) && isObject(state.statusCategory) ? (STAGES[String(state.statusCategory.key)] ?? null) : null)

export const USUAL = ['summary', 'description', 'issuetype', 'status', 'priority', 'assignee', 'reporter', 'labels', 'components', 'parent', 'duedate', 'resolution', 'created', 'updated', 'project']

/** What an answer has beside the usual fields. */
export interface Wanted {
  own: readonly RecordField[]
  /** The field of a data center that names the epic of an issue. */
  epic: string | null
}
/** An issue in our words. A field that the account may not see is not in the answer, and stays missing. */
export function issueFrom(way: Way, { key, fields: f }: Issue, { own, epic }: Wanted): JsonObject {
  const person = (value: Json | undefined) => (isObject(value) ? ((value[way.person] ?? null) as Json) : null)
  const named = (value: Json | undefined) => (isObject(value) ? ((value.displayName ?? null) as Json) : null)
  const has = (field: string, made: JsonObject): JsonObject => (f[field] === undefined ? {} : made)
  const state = f.status!
  return {
    issue: key, project: (f.project as JsonObject).key!, title: f.summary ?? '', kind: wordOf(f.issuetype), state: wordOf(state), stage: stageOf(state),
    ...has('description', { text: f.description === null ? null : way.texts.read(f.description) }),
    ...has('priority', { priority: wordOf(f.priority) }), ...has('labels', { labels: f.labels! }), ...has('components', { components: (f.components as Json[] | null ?? []).flatMap((one) => wordOf(one) ?? []) }),
    ...has('assignee', { assignee: person(f.assignee), assigneeName: named(f.assignee) }), ...has('reporter', { reporter: person(f.reporter), reporterName: named(f.reporter) }),
    // Jira leaves it out when there is none
    parent: isObject(f.parent) ? f.parent.key! : epic !== null && isText(f[epic]) ? f[epic] : null,
    ...has('duedate', { due: f.duedate! }), ...has('resolution', { resolution: wordOf(f.resolution) }), madeAt: f.created!, changedAt: f.updated!,
    more: Object.fromEntries(own.flatMap((field): Array<[string, Json]> => { const value = f[field.key ?? field.name]; return value === undefined ? [] : [[field.name, isLong(field) && isText(value) ? way.texts.read(value) : plainValue(way, value)]] })),
  }
}

/** A field with a whole text in it, which a data center gives in its own way of writing. `fieldFrom` says so for a line, a person and a fixed one. */
export const isLong = ({ type, most, isFixed }: RecordField): boolean => type === 'text' && most === undefined && isFixed !== true
/** A value of a field that a company has made, as a package can hold it. */
export function plainValue(way: Way, value: Json): Json {
  if (Array.isArray(value)) return value.map((one) => plainValue(way, one))
  if (typeof value === 'string') return /^com\.atlassian\.greenhopper\.service\.sprint\.Sprint@/.test(value) ? (/[[,]name=([^,\]]*)/.exec(value)?.[1] ?? value) : value
  if (!isObject(value)) return value
  if (value.type === 'doc') return way.texts.read(value)
  if (typeof value.value === 'string') return isObject(value.child) && typeof value.child.value === 'string' ? `${value.value}${BELOW}${value.child.value}` : value.value
  return (value[way.person] ?? value.name ?? value.key ?? value.id ?? null) as Json
}
/** Between the two levels of a choice. */
export const BELOW = ' / '

// ── A question ────────────────────────────────────────────────────────────────

export const wordsOf = (text: string): string => quoted(plainWords(text))
/** So long ago, which means the same in every time zone. A bare date would be one in the zone of the account. */
export const since = (value: string, what: string, now: Date): string => `"-${minutesSince(value, what, now)}m"`

export const PLAIN_KEY = /^[A-Za-z][A-Za-z0-9_]*-\d+$/
/** The key of an issue. A path or another word would ask for something else. */
export function issueIn(input: JsonObject, name = 'issue'): string {
  const value = input[name]
  if (typeof value !== 'string' || !(PLAIN_KEY.test(value) || /^\d+$/.test(value))) throw new BadInput(`"${name}" has to be the key of an issue, such as "PAY-12".`)
  return value
}
export const CATEGORIES: Readonly<Record<string, number>> = { open: 2, doing: 4, done: 3 }

/** The key that Jira gives with an issue, where the next question or a change needs it. */
export const keyOf = ({ key }: Pick<Issue, 'key'>): string => inAnswer(key, 'the key of an issue')
/** The number of a board, a sprint, a version or a work log. */
export const idOf = ({ id }: { id: number | string | null }): string => String(inAnswer(id, 'the number of what was asked for'))

/** Somebody by their number, or by their mail address when exactly one person has it. */
export async function personIn(way: Way, value: string, { ask }: Asks): Promise<string> {
  if (!value.includes('@')) return value
  const found = await peopleBy(way, value, { ask })
  const exact = found.filter((one) => typeof one.emailAddress === 'string' && one.emailAddress.toLowerCase() === value.toLowerCase())
  // who hides their address is found by it all the same, and the answer does not show it
  const all = exact.length > 0 ? exact : found.filter((one) => typeof one.emailAddress !== 'string' || one.emailAddress === '')
  if (all.length !== 1) throw new BadInput(all.length === 0 ? `${way.system} knows nobody with this mail address, or the account may not see them.` : `${way.system} knows more than one person with this mail address. Take the number of the right one.`)
  return inAnswer(all[0]![way.person], 'the number of the person') as string
}
export async function peopleBy(way: Way, words: string, { ask }: Asks, most = 50): Promise<JsonObject[]> {
  const all: JsonObject[] = []
  for (let startAt = 0; all.length < most; startAt += 100) {
    const { value } = await ask({ method: 'GET', path: '/user/search', query: { [way.isCloud ? 'query' : 'username']: '${input.words}', startAt, maxResults: 100 } as never }, { words })
    const page = value as JsonObject[]
    // a program has an account too, and so has a customer of a service desk
    all.push(...page.filter((one) => one.active !== false && one.accountType !== 'app'))
    // a data center gives the first hundred, and no more
    if (page.length < 100 || !way.isCloud) break
  }
  return all.slice(0, most)
}

/** A data center knows a part of an issue and an issue in an epic apart. */
export const belowIt = (key: string, epic: string | null): string => (epic === null ? `parent = ${key}` : `(parent = ${key} OR cf[${epic.replace(/\D/g, '')}] = ${key})`)

/** The issues of a search, page by page. */
export async function searched(way: Way, { ask }: Asks, wanted: { jql: string; fields: readonly string[]; most: number; expand?: string; properties?: readonly string[]; /** Nothing that comes now would count any more. */ isEnough?: (all: readonly Issue[]) => boolean }): Promise<{ all: Issue[]; isWhole: boolean }> {
  const { jql, fields, most, expand, properties, isEnough = () => false } = wanted
  const all: Issue[] = []
  let token: Json | undefined
  while (all.length < most) {
    const maxResults = Math.min(100, most - all.length)
    // the search of the cloud says what comes next, and the other one counts. Both are a POST, and change nothing
    const { value } = await ask(way.isCloud
      ? { method: 'POST', path: '/search/jql', body: '${input.question}' }
      : { method: 'POST', path: '/search', body: '${input.question}' }, { question: { jql, fields: [...fields], maxResults, ...(expand && { expand: way.isCloud ? expand : [expand] }), ...(way.isCloud ? { ...(token !== undefined && { nextPageToken: token }), ...(properties && { properties: [...properties] }) } : { startAt: all.length }) } }, { prepares: true, mayRepeat: true })
    const page = value as unknown as { issues: Issue[]; isLast?: boolean; nextPageToken?: string; total?: number }
    all.push(...page.issues)
    if (way.isCloud ? !isText(page.nextPageToken) : page.issues.length === 0 || all.length >= page.total!) return { all, isWhole: true }
    if (isEnough(all)) return { all, isWhole: true }
    if (way.isCloud && page.nextPageToken === token) throw new TypeError('the same page again')
    token = page.nextPageToken
  }
  return { all, isWhole: false }
}

/** Also by the name that people see, such as "Story points", when one field alone has it. It comes back under the name that the package uses. */
function seenNamed(there: RecordKind, names: readonly string[]): RecordField[] {
  return names.flatMap((name) => {
    const [one] = seenFields(there, [name])
    if (one) return [one]
    const titled = there.fields.filter(({ title }) => bare(title) === bare(name))
    return titled.length === 1 ? [{ ...titled[0]!, key: titled[0]!.key ?? titled[0]!.name, name }] : []
  })
}
export const bare = (text: string): string => text.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, '')
/** The fields that the package wants back, by their names over there. One that this company has not is left out, and the answer says so. */
export async function wantedOnes(way: Way, { own, fields }: Pick<FunctionParts, 'own' | 'fields'>): Promise<Wanted> {
  if (own.length === 0 && way.isCloud) return { own: [], epic: null }
  const there = await fields('issue', own)
  return { own: seenNamed(there, own), epic: way.isCloud ? null : epicFieldOf(there) }
}
export const epicFieldOf = ({ fields }: RecordKind): string | null => { const found = fields.find(({ to }) => to !== undefined); return found ? (found.key ?? found.name) : null }
export const idsOf = ({ own, epic }: Wanted): string[] => [...own.map(({ name, key = name }) => key), ...(epic === null ? [] : [epic])]

/** Jira writes "2027-01-04T09:00:00.000+0000", or with the time zone of the account, and we write each time in one way. */
export const asTime = (value: string | null | undefined): string | null => (value === undefined || value === null || value === '' ? null : new Date(value).toISOString())

/** The project that a key names. An issue that was moved has another one, so this counts only for a key that Jira gives now. */
export const projectOf = (key: string): string => key.replace(/-\d+$/, '')
export const projectIn = ({ project }: JsonObject): string => {
  if (typeof project !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*$/.test(project)) throw new BadInput('"project" has to be the key of a project, such as "PAY".')
  return project
}

// ── Asking ────────────────────────────────────────────────────────────────────

type Values = Readonly<Record<string, Json | undefined>>
interface Where { at?: string; takes?: readonly number[] }
/** What somebody wrote goes in as a value, and never as a part of the request. */
export async function get<T>({ ask }: Asks, path: string, values: JsonObject = {}, query: Values = {}, { at, takes }: Where = {}): Promise<T> {
  return (await getWith({ ask }, path, values, query, { at, takes })).value as unknown as T
}
export function getWith({ ask }: Asks, path: string, values: JsonObject = {}, query: Values = {}, { at, takes }: Where = {}): Promise<AskedAnswer> {
  const given = Object.entries(query).filter(([, value]) => value !== undefined && value !== null) as Array<[string, Json]>
  return ask({ method: 'GET', ...(at !== undefined && { at }), path, query: Object.fromEntries(given.map(([name], index) => [name, `\${input.q${index}}`])) }, { ...values, ...Object.fromEntries(given.map(([, value], index) => [`q${index}`, value])) }, takes && { takes })
}
/** The parts that a change has and a question before it has not. */
type Changes = Pick<FunctionParts, 'ask'>
/** `data` goes as it is. A null in it empties something, so it stays there. */
type SentWith = [method: 'POST' | 'PUT' | 'DELETE', path: string, values: JsonObject, data?: Json, how?: AskHow & { at?: string; query?: Readonly<Record<string, string>> }]
export const send = async ({ ask }: Changes, method: 'POST' | 'PUT' | 'DELETE', path: string, values: JsonObject, data?: Json, { at, query, ...how }: AskHow & { at?: string; query?: Readonly<Record<string, string>> } = {}): Promise<AskedAnswer> =>
  ask({ method, ...(at !== undefined && { at }), path, ...(query && { query: Object.fromEntries(Object.keys(query).map((name, index) => [name, `\${input.q${index}}`])) }), ...(data !== undefined && { body: '${input.data}' }) }, { ...values, ...(query && Object.fromEntries(Object.values(query).map((value, index) => [`q${index}`, value]))), ...(data !== undefined && { data }) }, how)
const NO_RIGHT = /no link issue permission|not allowed|do not have (the )?permission|administrator rights/i
/**
 * A change of something that was there a moment ago. When the account lacks the right for it, a data center says 401, as if nobody had signed in, and the cloud
 * 404 for a link, and 400 for work and versions:
 * https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-worklogs/#api-rest-api-3-issue-issueidorkey-worklog-post
 */
export async function sendAllowed(right: string, parts: Changes, ...[method, path, values, data, how = {}]: SentWith): Promise<AskedAnswer> {
  const answer = await send(parts, method, path, values, data, { ...how, takes: [400, 401, 404] })
  const { status, value } = answer
  if (status < 400) return answer
  // an access that has ended says so here
  if (status === 401) await get(parts, '/myself')
  const said = refusal(value)
  if (status === 401 || NO_RIGHT.test(said)) throw new NotAllowed(`The account of the connection needs the right "${right}" for this. Jira says: ${said}`)
  throw new NotDone(`Jira refused it, and nothing was changed. It says: ${said}`)
}
/** All pages of a list that says where it begins. Jira gives as many at once as it likes. */
export async function eachPage<T>(parts: Asks, path: string, values: JsonObject = {}, query: Values = {}, { at, name = 'values', most = Number.POSITIVE_INFINITY, page = 50 }: Where & { name?: string; most?: number; page?: number } = {}): Promise<T[]> {
  const all: T[] = []
  while (all.length < most) {
    const answer = await get<Record<string, T[]> & { isLast?: boolean; total?: number }>(parts, path, values, { ...query, startAt: all.length, maxResults: page }, { at })
    const found = answer[name]
    if (!Array.isArray(found)) throw new TypeError(`no "${name}"`)
    all.push(...found)
    if (found.length === 0 || answer.isLast === true || (answer.isLast === undefined && all.length >= (answer.total ?? 0))) break
  }
  return all
}

// ── Where this connection may work ────────────────────────────────────────────

/** The projects that the setting "projects" names. Null: all that the account sees. */
export function keptTo({ settings }: Pick<Held, 'settings'>): ReadonlySet<string> | null {
  const said = (settings.projects ?? '').split(',').map((one) => one.trim().toUpperCase()).filter((one) => one !== '')
  return said.length === 0 ? null : new Set(said)
}
export const isWithin = (parts: Pick<Held, 'settings'>, project: string): boolean => keptTo(parts)?.has(project.toUpperCase()) ?? true
const OUTSIDE = 'This connection works only in the projects that its setting "projects" names'
export function within(parts: Pick<Held, 'settings'>, project: string): string {
  if (!isWithin(parts, project)) throw new KeptClosed(`${OUTSIDE}, and ${project} is not one of them.`)
  return project
}
/** For what belongs to no project, or to all of them. */
export function onlyOpen(parts: Pick<Held, 'settings'>, what: string): void {
  if (keptTo(parts) !== null) throw new KeptClosed(`${OUTSIDE}, and ${what}.`)
}
/** The same for a search. */
export const keptWhere = (parts: Pick<Held, 'settings'>): string[] => { const kept = keptTo(parts); return kept === null ? [] : [oneOrMore('project', [...kept])] }
/** What was asked about an issue in one call is not asked again. */
const ASKED = new WeakMap<object, Map<string, Promise<unknown>>>()
/** Whether the connection may work on this issue. One that was moved keeps its old key as a way to it, so the key alone does not say in which project it is. */
export async function opened(parts: Held, issue: string): Promise<string> {
  if (keptTo(parts) === null) return issue
  const asked = ASKED.get(parts.ask) ?? new Map<string, Promise<unknown>>()
  ASKED.set(parts.ask, asked)
  if (!asked.has(issue)) asked.set(issue, get<Issue>(parts, '/issue/{issue}', { issue }, { fields: 'project' }).then(({ fields }) => placed(parts, fields)))
  await asked.get(issue)
  return issue
}
/** Many at once, with one question. One that the search does not find is new, or has moved to another project, and is read by itself. */
export async function placedAll(way: Way, parts: Held, issues: readonly string[]): Promise<void> {
  if (keptTo(parts) === null) return
  const { all } = await searched(way, parts, { jql: `key IN (${issues.map(quoted).join(', ')})`, fields: ['project'], most: issues.length })
  for (const { fields } of all) placed(parts, fields)
  for (const issue of issues) if (!all.some(({ id, key }) => id === issue || key.toUpperCase() === issue.toUpperCase())) await opened(parts, issue)
}
/** The same when the fields of the issue are there. */
export const placed = (parts: Pick<Held, 'settings'>, { project }: JsonObject): void => { if (keptTo(parts) !== null) within(parts, inAnswer((project as JsonObject).key, 'the project of an issue') as string) }

// ── Small things ──────────────────────────────────────────────────────────────

/** The functions of one file, for each kind of Jira. */
export type Many = (way: Way) => Readonly<Record<string, AppFunction>>
export const named = (names: readonly string[]): string => names.slice(0, 30).map((one) => `"${one}"`).join(', ') + (names.length > 30 ? ` and ${names.length - 30} more` : '')
/** The account of the connection: its number, and the time zone in which its person reads a day. */
export async function myself(way: Way, parts: Asks): Promise<{ me: string; zone: string }> {
  const found = await get<JsonObject>(parts, '/myself')
  return { me: inAnswer(found[way.person], 'the number of our own account') as string, zone: isText(found.timeZone) ? found.timeZone : 'UTC' }
}
/** Issues, as a person reads them before a yes. */
const MOST_LINES = 50
export const inLines = (issues: ReadonlyArray<Pick<Issue, 'key' | 'fields'>>): { text?: string } => (issues.length === 0 ? {} : { text: [...issues.slice(0, MOST_LINES).map(({ key, fields }) => `- ${[key, fields.summary].filter(isText).join(' ')}${fields.status === undefined ? '' : ` (${wordOf(fields.status) ?? ''})`}`), ...(issues.length > MOST_LINES ? [`- … (${issues.length - MOST_LINES})`] : [])].join('\n') })
/** The page on which people see an issue. */
export const linkTo = ({ isCloud }: Way, { site, host }: Held['settings'], issue: string): string => `https://${isCloud ? `${site}.atlassian.net` : host}/browse/${issue}`
/** What Jira says is wrong, in its own words. */
export function refusal(value: Json | undefined): string {
  const { errorMessages = [], errors = {}, message } = (isObject(value) ? value : {}) as { errorMessages?: string[]; errors?: Record<string, string>; message?: string }
  return startOf([...errorMessages, ...(message === undefined ? [] : [message]), ...Object.entries(errors).map(([field, words]) => (/\s/.test(field) ? words : `${field}: ${words}`))].join(' '), 500) || 'Jira did not say why.'
}
