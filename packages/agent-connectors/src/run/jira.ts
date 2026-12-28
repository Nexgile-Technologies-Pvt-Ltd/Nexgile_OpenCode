/**
 * Jira, in Atlassian's cloud and in a data center of the company: its search language, texts as Markdown, the fields that a company has made, the
 * ways between the states, and how a change of ours is found again.
 *
 * - The search: https://support.atlassian.com/jira-software-cloud/docs/use-advanced-search-with-jira-query-language-jql/
 * - What a new issue and a change need: https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/
 * - The ways between the states: https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-issueidorkey-transitions-get
 * - The marks: https://developer.atlassian.com/cloud/jira/platform/jira-entity-properties/
 * - Data Center: https://docs.atlassian.com/software/jira/docs/api/REST/latest/
 *
 * Jira knows no key against repeats and no version. The number of the attempt goes with each change into a property of the issue or of the comment,
 * in the same request, and nobody sees it on a page. The search of the cloud is behind by some seconds or minutes. So a new issue is also looked for
 * by its key: Jira counts them, and the next ones are read without the search.
 */
import { BadInput, ChangedThere, NotAllowed } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import { fieldNameOf } from '../names.ts'
import { attemptAt, CLOCKS_MS, isNotThere, isText, isTooEarly, squeezed } from './common.ts'
import { type FieldType, noKind, type RecordField, type RecordKind, seenFields, writtenFields } from './fields.ts'
import type { AppFunction, FieldReader, FunctionParts, Prepare, PrepareParts } from './index.ts'
import { readAdf, writeAdf } from './texts/adf.ts'
import { type Block, losesNothing, markdownOf, type There, treeOf } from './texts/there.ts'
import { readWiki, writeWiki } from './texts/wiki.ts'

type Asks = Pick<PrepareParts, 'ask'>

/** Where the two differ. */
interface Way {
  system: string
  isCloud: boolean
  /** A text of Jira as Markdown, and the other way round. */
  read(value: Json | undefined): string
  written(markdown: string): Json
  /** In place of the text that is there. Whatever Markdown cannot say goes back to where it was. */
  instead(before: Json | undefined, markdown: string, mayLose: boolean): Json
  behind(before: Json | undefined, markdown: string): Json
  /** The number of a person: in the cloud the one of their account, and the name with which they sign in elsewhere. */
  person: 'accountId' | 'name'
}

const MAY_LOSE = 'Write "addText" to add something to it, or "mayLose: true" when it may go.'
function replaced<Raw>({ there, markdown, mayLose, write }: { there: There<Raw>; markdown: string; mayLose: boolean; write(blocks: Block[]): Json }): Json {
  const blocks = treeOf(markdown)
  losesNothing(there, blocks, { isAllowed: mayLose, instead: MAY_LOSE })
  return write(blocks)
}

const CLOUD_WAY: Way = {
  system: 'Jira', isCloud: true, person: 'accountId',
  read: (value) => markdownOf(readAdf(value).blocks),
  written: (markdown) => writeAdf(treeOf(markdown)),
  instead: (before, markdown, mayLose) => {
    const { there } = readAdf(before)
    return replaced({ there, markdown, mayLose, write: (blocks) => writeAdf(blocks, there.parts) })
  },
  behind: (before, markdown) => {
    const added = writeAdf(treeOf(markdown))
    return isObject(before) && Array.isArray(before.content) ? { ...before, content: [...before.content, ...(added.content as Json[])] } : added
  },
}
const OWN_WAY: Way = {
  system: 'Jira Data Center', isCloud: false, person: 'name',
  read: (value) => markdownOf(readWiki(value as string | null).blocks),
  written: (markdown) => writeWiki(treeOf(markdown)),
  instead: (before, markdown, mayLose) => {
    const { there } = readWiki(before as string | null)
    return replaced({ there, markdown, mayLose, write: (blocks) => writeWiki(blocks, there.parts) })
  },
  behind: (before, markdown) => (isText(before) ? `${before.replace(/\s+$/, '')}\n\n${writeWiki(treeOf(markdown))}` : writeWiki(treeOf(markdown))),
}

// ── What an answer has ──────────────────────────────────────────────────────────

interface Issue { id: string; key: string; fields: JsonObject; properties?: JsonObject; editmeta?: { fields?: Record<string, Meta> }; changelog?: { histories?: History[]; total?: number } }
interface History { id: string; author?: JsonObject; created: string; items: Array<{ field: string; fieldId?: string; fromString: string | null; toString: string | null }> }
/** What Jira says of a field on the screen for a new issue, or for a change. */
interface Meta {
  name: string
  fieldId?: string
  key?: string
  required?: boolean
  hasDefaultValue?: boolean
  schema: { type: string; items?: string; custom?: string; system?: string }
  allowedValues?: JsonObject[]
}

/** The marks of ours, beside an issue or a comment. */
const MARK = 'nexgile'
const KEPT_MARKS = 20
const attemptsIn = (properties: JsonObject | undefined): string[] => {
  const own = properties?.[MARK]
  return isObject(own) && Array.isArray(own.attempts) ? own.attempts.filter((one) => typeof one === 'string') : []
}
/** Jira keeps one value for each name, so ours has the last attempts. The one of this call stands at the end. */
const marked = (before: readonly string[], { attempt }: FunctionParts['run']): JsonObject[] => [{ key: MARK, value: { attempts: [...before.filter((one) => one !== attempt), attempt!].slice(-KEPT_MARKS) } }]

const wordOf = (value: Json | undefined): string | null => (isObject(value) && typeof value.name === 'string' ? value.name : null)
const STAGES: Readonly<Record<string, string>> = { new: 'open', indeterminate: 'doing', done: 'done' }
const stageOf = (state: Json | undefined): string | null => (isObject(state) && isObject(state.statusCategory) ? (STAGES[String(state.statusCategory.key)] ?? null) : null)

const USUAL = ['summary', 'description', 'issuetype', 'status', 'priority', 'assignee', 'reporter', 'labels', 'components', 'parent', 'duedate', 'resolution', 'created', 'updated', 'project']

/** What an answer has beside the usual fields. */
interface Wanted {
  own: readonly RecordField[]
  /** The field of a data center that names the epic of an issue. */
  epic: string | null
}
/** An issue in our words. A field that the account may not see is not in the answer, and stays missing. */
function issueFrom(way: Way, { key, fields: f }: Issue, { own, epic }: Wanted): JsonObject {
  const person = (value: Json | undefined) => (isObject(value) ? ((value[way.person] ?? null) as Json) : null)
  const named = (value: Json | undefined) => (isObject(value) ? ((value.displayName ?? null) as Json) : null)
  const has = (field: string, made: JsonObject): JsonObject => (f[field] === undefined ? {} : made)
  const state = f.status!
  return {
    issue: key, project: (f.project as JsonObject).key!, title: f.summary ?? '', kind: wordOf(f.issuetype), state: wordOf(state), stage: stageOf(state),
    ...has('description', { text: f.description === null ? null : way.read(f.description) }),
    ...has('priority', { priority: wordOf(f.priority) }), ...has('labels', { labels: f.labels! }), ...has('components', { components: (f.components as Json[] | null ?? []).map((one) => wordOf(one)!) }),
    ...has('assignee', { assignee: person(f.assignee), assigneeName: named(f.assignee) }), ...has('reporter', { reporter: person(f.reporter), reporterName: named(f.reporter) }),
    // Jira leaves it out when there is none
    parent: isObject(f.parent) ? f.parent.key! : epic !== null && isText(f[epic]) ? f[epic] : null,
    ...has('duedate', { due: f.duedate! }), ...has('resolution', { resolution: wordOf(f.resolution) }), madeAt: f.created!, changedAt: f.updated!,
    more: Object.fromEntries(own.flatMap((field): Array<[string, Json]> => { const value = f[field.key ?? field.name]; return value === undefined ? [] : [[field.name, isLong(field) && isText(value) ? way.read(value) : plainValue(way, value)]] })),
  }
}

/** A field with a whole text in it, which a data center gives in its own way of writing. `fieldFrom` says so for a line, a person and a fixed one. */
const isLong = ({ type, most, isFixed }: RecordField): boolean => type === 'text' && most === undefined && isFixed !== true
/** A value of a field that a company has made, as a package can hold it. */
function plainValue(way: Way, value: Json): Json {
  if (Array.isArray(value)) return value.map((one) => plainValue(way, one))
  if (typeof value === 'string') return /^com\.atlassian\.greenhopper\.service\.sprint\.Sprint@/.test(value) ? (/[[,]name=([^,\]]*)/.exec(value)?.[1] ?? value) : value
  if (!isObject(value)) return value
  if (value.type === 'doc') return way.read(value)
  if (typeof value.value === 'string') return isObject(value.child) && typeof value.child.value === 'string' ? `${value.value}${BELOW}${value.child.value}` : value.value
  return (value[way.person] ?? value.name ?? value.key ?? value.id ?? null) as Json
}
/** Between the two levels of a choice. */
const BELOW = ' / '

// ── A question ────────────────────────────────────────────────────────────────

const quoted = (text: string): string => `"${text.replace(/[\\"]/g, '\\$&').replace(/\s+/g, ' ')}"`
/** A sign of its text search would mean something else there: `*`, `~`, `(`. They count for nothing in a word anyway. */
function wordsOf(text: string): string {
  const words = squeezed(text.replace(/[^\p{L}\p{N}\p{M}_.@']+/gu, ' '))
  if (!/[\p{L}\p{N}]/u.test(words)) throw new BadInput('"words" has no letter and no digit.')
  return quoted(words)
}
/** So long ago, which means the same in every time zone. A bare date would be one in the zone of the account. */
function since(value: string, what: string, now: Date): string {
  const at = Date.parse(value)
  if (Number.isNaN(at)) throw new BadInput(`"${what}" is no time.`)
  return `"-${Math.max(1, Math.ceil((now.getTime() - at) / 60_000) + 1)}m"`
}

/** A question of somebody's own and its order. It stays one condition beside the others, whatever stands in it. */
function ownJql(jql: string): { where: string; order: string | null } {
  let [depth, quote]: [number, string | null] = [0, null]
  for (let at = 0; at < jql.length; at++) {
    const sign = jql[at]!
    if (quote !== null) {
      if (sign === '\\') at++
      else if (sign === quote) quote = null
    } else if (sign === '"' || sign === "'") quote = sign
    else if (sign === '(') depth++
    else if (sign === ')') {
      if (--depth < 0) break
    } else if (depth === 0 && /^order\s+by\s/i.test(jql.slice(at, at + 20)) && (at === 0 || /[\s)"']/.test(jql[at - 1]!))) return { where: jql.slice(0, at).trim(), order: jql.slice(at).trim() }
  }
  if (depth !== 0 || quote !== null) throw new BadInput('"jql" has a parenthesis or a quote that is not closed.')
  return { where: jql.trim(), order: null }
}

const PLAIN_KEY = /^[A-Za-z][A-Za-z0-9_]*-\d+$/
/** The key of an issue. A path or another word would ask for something else. */
function issueIn(input: JsonObject, name = 'issue'): string {
  const value = input[name]
  if (typeof value !== 'string' || !(PLAIN_KEY.test(value) || /^\d+$/.test(value))) throw new BadInput(`"${name}" has to be the key of an issue, such as "PAY-12".`)
  return value
}
const CATEGORIES: Readonly<Record<string, number>> = { open: 2, doing: 4, done: 3 }

/** Somebody by their number, or by their mail address when exactly one person has it. */
async function personIn(way: Way, value: string, { ask }: Asks): Promise<string> {
  if (!value.includes('@')) return value
  const found = await peopleBy(way, value, { ask })
  const exact = found.filter((one) => typeof one.emailAddress === 'string' && one.emailAddress.toLowerCase() === value.toLowerCase())
  // who hides their address is found by it all the same, and the answer does not show it
  const all = exact.length > 0 ? exact : found.filter((one) => typeof one.emailAddress !== 'string' || one.emailAddress === '')
  if (all.length !== 1) throw new BadInput(all.length === 0 ? `${way.system} knows nobody with this mail address, or the account may not see them.` : `${way.system} knows more than one person with this mail address. Take the number of the right one.`)
  return String(all[0]![way.person])
}
async function peopleBy(way: Way, words: string, { ask }: Asks, most = 50): Promise<JsonObject[]> {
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

const oneOrMore = (field: string, values: readonly string[]): string => (values.length === 1 ? `${field} = ${quoted(values[0]!)}` : `${field} in (${values.map(quoted).join(', ')})`)
const textsIn = (value: Json | undefined): string[] => (Array.isArray(value) ? value : [value]).filter(isText).map((one) => one.trim())

/** A data center knows a part of an issue and an issue in an epic apart. */
const belowIt = (key: string, epic: string | null): string => (epic === null ? `parent = ${key}` : `(parent = ${key} OR cf[${epic.replace(/\D/g, '')}] = ${key})`)

async function questionOf(way: Way, { input, now, ask }: Pick<FunctionParts, 'input' | 'now'> & Asks, epic: string | null): Promise<string> {
  const { words, project, kind, state, stage, assignee, label, parent, changedSince, madeSince, jql } = input
  const own = isText(jql) ? ownJql(jql) : null
  const all = [
    ...(textsIn(project).length > 0 ? [oneOrMore('project', textsIn(project))] : []), ...(isText(kind) ? [`issuetype = ${quoted(kind)}`] : []),
    ...(textsIn(state).length > 0 ? [oneOrMore('status', textsIn(state))] : []), ...(isText(stage) ? [`statusCategory = ${CATEGORIES[stage]}`] : []),
    ...(isText(assignee) ? [`assignee = ${quoted(await personIn(way, assignee, { ask }))}`] : []), ...(isText(label) ? [`labels = ${quoted(label)}`] : []), ...(isText(parent) ? [belowIt(issueIn(input, 'parent'), epic)] : []),
    ...(isText(words) ? [`text ~ ${wordsOf(words)}`] : []),
    ...(isText(changedSince) ? [`updated >= ${since(changedSince, 'changedSince', now())}`] : []), ...(isText(madeSince) ? [`created >= ${since(madeSince, 'madeSince', now())}`] : []),
    ...(own && own.where !== '' ? [`(${own.where})`] : []),
  ]
  if (all.length === 0) throw new BadInput('Say what to look for: nothing here narrows the search.')
  return `${all.join(' AND ')} ${own?.order ?? 'ORDER BY updated DESC'}`
}

/** The issues of a search, page by page. */
async function searched(way: Way, { ask }: Asks, wanted: { jql: string; fields: readonly string[]; most: number; expand?: string; properties?: readonly string[]; /** Nothing that comes now would count any more. */ isEnough?: (all: readonly Issue[]) => boolean }): Promise<{ all: Issue[]; isWhole: boolean }> {
  const { jql, fields, most, expand, properties, isEnough = () => false } = wanted
  const all: Issue[] = []
  let token: Json | undefined
  while (all.length < most) {
    const maxResults = Math.min(100, most - all.length)
    // the search of the cloud says what comes next, and the other one counts
    const { value } = await ask(way.isCloud
      ? { method: 'POST', path: '/search/jql', body: '${input.question}' }
      : { method: 'POST', path: '/search', body: '${input.question}' }, { question: { jql, fields: [...fields], maxResults, ...(expand && { expand: way.isCloud ? expand : [expand] }), ...(way.isCloud ? { ...(token !== undefined && { nextPageToken: token }), ...(properties && { properties: [...properties] }) } : { startAt: all.length }) } })
    const page = value as unknown as { issues: Issue[]; isLast?: boolean; nextPageToken?: string; total?: number }
    all.push(...page.issues)
    if (way.isCloud ? !isText(page.nextPageToken) : page.issues.length === 0 || all.length >= page.total!) return { all, isWhole: true }
    if (isEnough(all)) return { all, isWhole: true }
    if (way.isCloud && page.nextPageToken === token) throw new TypeError('the same page again')
    token = page.nextPageToken
  }
  return { all, isWhole: false }
}

/** The fields that the package wants back, by their names over there. One that this company has not is left out, and the answer says so. */
async function wantedOnes(way: Way, { own, fields }: Pick<FunctionParts, 'own' | 'fields'>): Promise<Wanted> {
  if (own.length === 0 && way.isCloud) return { own: [], epic: null }
  const there = await fields('issue', own)
  return { own: seenFields(there, own), epic: way.isCloud ? null : epicFieldOf(there) }
}
const epicFieldOf = ({ fields }: RecordKind): string | null => { const found = fields.find(({ to }) => to !== undefined); return found ? (found.key ?? found.name) : null }
const idsOf = ({ own, epic }: Wanted): string[] => [...own.map(({ name, key = name }) => key), ...(epic === null ? [] : [epic])]

const findIssues = (way: Way): AppFunction => async (parts) => {
  const { input: { changedSince, madeSince }, limit } = parts
  const wanted = await wantedOnes(way, parts)
  const jql = await questionOf(way, parts, wanted.epic)
  const { all } = await searched(way, parts, { jql, fields: [...USUAL, ...idsOf(wanted)], most: limit + 1 })
  // the question is a minute wider than what was asked for
  const isIn = (at: Json | undefined, from: Json | undefined) => !isText(from) || Date.parse(String(at)) >= Date.parse(from)
  return { issues: all.filter(({ fields: f }) => isIn(f.updated, changedSince) && isIn(f.created, madeSince)).map((one) => issueFrom(way, one, wanted)) }
}

const readIssue = (way: Way): AppFunction => async (parts) => {
  const { input, ask } = parts
  const wanted = await wantedOnes(way, parts)
  const { value } = await ask({ method: 'GET', path: '/issue/{issue}', query: { fields: '${input.fields}' } }, { issue: issueIn(input), fields: [...USUAL, 'issuelinks', 'attachment', ...idsOf(wanted)].join(',') })
  const issue = value as unknown as Issue
  const { issuelinks: links = [], attachment: files = [] } = issue.fields as { issuelinks?: JsonObject[]; attachment?: JsonObject[] }
  return {
    ...issueFrom(way, issue, wanted),
    links: links.flatMap((link) => {
      const type = link.type as { inward: string; outward: string }
      return (['outwardIssue', 'inwardIssue'] as const).flatMap((side) => {
        const other = link[side] as unknown as Issue | undefined
        return other ? [{ relation: side === 'outwardIssue' ? type.outward : type.inward, issue: other.key, title: other.fields.summary ?? '', state: wordOf(other.fields.status) }] : []
      })
    }),
    files: files.map(({ id, filename, mimeType, size, created }) => ({ file: String(id), name: filename!, type: mimeType ?? null, bytes: size!, addedAt: created! })),
    version: issue.fields.updated!,
  }
}

// ── Comments ─────────────────────────────────────────────────────────────────

interface Comment { id: string; author?: JsonObject; body: Json; created: string; updated: string; jsdPublic?: boolean; visibility?: { value: string }; properties?: Array<{ key: string; value: Json }> }
const propertyOf = ({ properties = [] }: Comment, key: string): Json | undefined => properties.find((one) => one.key === key)?.value
/** Of a service project: only colleagues see it. */
const INTERNAL = 'sd.public.comment'
const isInternal = (comment: Comment): boolean => comment.jsdPublic === false || (propertyOf(comment, INTERNAL) as JsonObject | undefined)?.internal === true
const commentFrom = (way: Way, one: Comment): JsonObject => ({
  comment: one.id, by: (one.author?.[way.person] ?? null) as Json, byName: (one.author?.displayName ?? null) as Json, text: way.read(one.body), at: one.created, changedAt: one.updated, isInternal: isInternal(one), onlyFor: one.visibility?.value ?? null,
})
/** `goesOn`: whether the page after this one is wanted too. */
async function commentsOf({ ask }: Asks, issue: string, { most, isNewestFirst, goesOn = () => true }: { most: number; isNewestFirst: boolean; goesOn?(page: readonly Comment[]): boolean }): Promise<Comment[]> {
  const all: Comment[] = []
  while (all.length < most) {
    const { value } = await ask({ method: 'GET', path: '/issue/{issue}/comment', query: { startAt: all.length, maxResults: Math.min(100, most - all.length), orderBy: isNewestFirst ? '-created' : 'created', expand: 'properties' } }, { issue })
    const { comments, total } = value as unknown as { comments: Comment[]; total: number }
    all.push(...comments)
    if (comments.length === 0 || all.length >= total || !goesOn(comments)) break
  }
  return all
}
const readComments = (way: Way): AppFunction => async ({ input, limit, ask }) => {
  const all = await commentsOf({ ask }, issueIn(input), { most: limit + 1, isNewestFirst: input.newestFirst === true })
  return { comments: all.map((one) => commentFrom(way, one)) }
}

/** `isNote`: only for colleagues. A project without customers has no such notes, and everybody would see it. */
const comment = (way: Way, isNote: boolean): Prepare => async ({ input, run, ask }) => {
  if (!isText(input.text)) throw new BadInput('The text is empty.')
  const issue = issueIn(input)
  if (isNote) {
    const { value } = await ask({ method: 'GET', path: '/issue/{issue}', query: { fields: 'project' } }, { issue })
    const { projectTypeKey: type } = (value as unknown as Issue).fields.project as JsonObject
    if (type !== 'service_desk') throw new BadInput('Only an issue of a service project has internal notes. Here, everybody who sees the issue would read it. Write a comment, if that is right.')
  }
  return { comment: { body: way.written(input.text), properties: [...marked([], run), ...(isNote ? [{ key: INTERNAL, value: { internal: true } }] : [])] } }
}
const commented: AppFunction = async ({ input, run, ask }) => {
  const from = Date.parse(attemptAt(run)) - CLOCKS_MS
  const all = await commentsOf({ ask }, issueIn(input), { most: 5_000, isNewestFirst: true, goesOn: (page) => Date.parse(page.at(-1)!.created) >= from })
  return { found: all.filter((one) => attemptsIn({ [MARK]: propertyOf(one, MARK) ?? null }).includes(run.attempt!)).map(({ id }) => ({ comment: id })) }
}
const goneComment: AppFunction = async ({ input, ask }) => {
  const comments = await commentsOf({ ask }, issueIn(input), { most: 5_000, isNewestFirst: true })
  return { found: comments.some(({ id }) => id === input.comment) ? [] : [{}] }
}
function numberIn(input: JsonObject, name: string, what: string): string {
  const value = input[name]
  if (typeof value !== 'string' || !/^\d+$/.test(value)) throw new BadInput(`"${name}" has to be the number of ${what}, with digits only.`)
  return value
}

// ── The fields of a company ────────────────────────────────────────────────────────

const CUSTOM = 'com.atlassian.jira.plugin.system.customfieldtypes:'
const EPIC_LINK = 'com.pyxis.greenhopper.jira:gh-epic-link'
const EPIC_NAME = 'com.pyxis.greenhopper.jira:gh-epic-label'
/** The fields that an action has an input of its own for, by their names over there. */
const INPUTS: Readonly<Record<string, string>> = { summary: 'title', description: 'text', priority: 'priority', labels: 'labels', assignee: 'assignee', duedate: 'due', parent: 'parent', components: 'components' }
/** What Jira fills in by itself, or what is said in another way. */
const NOT_ASKED: ReadonlySet<string> = new Set(['project', 'issuetype', 'reporter', 'attachment', 'issuelinks', 'comment', 'worklog', 'status'])

const wordsOfChoice = (one: JsonObject): string => String(one.value ?? one.name ?? one.key ?? one.id)
/** The choices of a field, and those that stand below one of them. */
const choicesOf = ({ allowedValues = [], schema }: Meta): string[] =>
  allowedValues.flatMap((one) => [wordsOfChoice(one), ...(schema.type === 'option-with-child' ? ((one.children as JsonObject[] | undefined) ?? []).map((below) => `${wordsOfChoice(one)}${BELOW}${wordsOfChoice(below)}`) : [])])

/** How Jira takes the value of a field. */
type Form = 'text' | 'long' | 'number' | 'day' | 'moment' | 'choice' | 'below' | 'choices' | 'named' | 'nameds' | 'person' | 'people' | 'words' | 'raw' | 'none'
function formOf({ schema: { type, items, custom } }: Meta): Form {
  if (type === 'array') return items === 'option' ? 'choices' : items === 'user' ? 'people' : items === 'string' ? 'words' : ['component', 'version', 'group'].includes(items ?? '') ? 'nameds' : 'none'
  switch (type) {
    case 'string': return custom === `${CUSTOM}textarea` ? 'long' : 'text'
    case 'number': return 'number'
    case 'date': return 'day'
    case 'datetime': return 'moment'
    case 'option': return 'choice'
    case 'option-with-child': return 'below'
    case 'user': return 'person'
    case 'priority': case 'version': case 'group': case 'resolution': case 'securitylevel': return 'named'
    case 'any': return custom === EPIC_LINK ? 'raw' : 'none'
    default: return 'none'
  }
}
const TYPES: Readonly<Record<Form, FieldType>> = { text: 'text', long: 'text', number: 'decimal', day: 'date', moment: 'date-time', choice: 'choice', below: 'choice', choices: 'choices', named: 'choice', nameds: 'choices', person: 'text', people: 'text', words: 'text', raw: 'record', none: 'other' }
const MOST_OF_A_LINE = 255

function fieldFrom(id: string, meta: Meta): RecordField {
  const [form, name, choices] = [formOf(meta), fieldNameOf(id), choicesOf(meta)]
  const isChosen = ['choice', 'below', 'choices', 'named', 'nameds'].includes(form)
  return {
    name, ...(name !== id && { key: id }), title: meta.name, type: isChosen && choices.length === 0 ? 'text' : TYPES[form],
    ...(isChosen && choices.length > 0 && { choices: choices.map((one) => ({ value: one, title: one })) }), ...(form === 'text' && { most: MOST_OF_A_LINE }),
    ...(meta.required === true && meta.hasDefaultValue !== true && { isNeeded: true as const }), ...(form === 'none' && { isFixed: true as const }), ...(meta.schema.custom === EPIC_LINK && { to: [{ kind: 'issue', key: 'issue' }] }),
  }
}

/** The value of one field as Jira takes it. `BadInput` names the field, and never the value. */
async function writtenValue(way: Way, id: string, meta: Meta, value: Json, parts: Asks): Promise<Json> {
  const [form, field] = [formOf(meta), fieldFrom(id, meta)]
  const bad = (what: string) => new BadInput(`"${field.name}" (${meta.name}) ${what}.`)
  if (value === null) return ['choices', 'nameds', 'people', 'words'].includes(form) ? [] : null
  if (form === 'words' || form === 'people') {
    const all = Array.isArray(value) ? value : [value]
    if (!all.every(isText)) throw bad('takes a list of texts')
    if (form === 'people') return Promise.all(all.map(async (one) => ({ [way.person]: await personIn(way, one, parts) })))
    if (all.some((one) => /\s/.test(one))) throw bad('takes words without a space in them')
    return all
  }
  const isOf = (word: string) => (one: JsonObject) => wordsOfChoice(one) === word
  // checked in the words that a person sees, and sent as the number behind them
  const [plain] = Object.values(writtenFields({ kind: '', title: meta.name, fields: [{ ...field, key: field.name }] }, { [field.name]: value }, { isNew: false }))
  const refer = (word: Json): JsonObject => {
    const found = meta.allowedValues?.find(isOf(String(word)))
    return found?.id !== undefined ? { id: found.id } : { [form === 'choice' || form === 'choices' ? 'value' : 'name']: word }
  }
  switch (form) {
    case 'long': return way.written(String(plain))
    case 'choice': case 'named': return refer(plain!)
    case 'choices': case 'nameds': return (Array.isArray(plain) ? plain : [plain!]).map(refer)
    case 'below': {
      const [above, below] = meta.allowedValues?.flatMap((one): Array<[JsonObject, JsonObject | null]> => [[one, null], ...((one.children as JsonObject[] | undefined) ?? []).map((inner): [JsonObject, JsonObject] => [one, inner])]).find(([one, inner]) => plain === (inner ? `${wordsOfChoice(one)}${BELOW}${wordsOfChoice(inner)}` : wordsOfChoice(one))) ?? []
      if (!above) throw bad('has no such choice')
      return { id: above.id!, ...(below && { child: { id: below.id! } }) }
    }
    case 'moment': return new Date(String(plain)).toISOString().replace('Z', '+0000')
    case 'person': return { [way.person]: await personIn(way, String(plain), parts) }
    default: return plain!
  }
}

type Metas = Readonly<Record<string, Meta>>
const known = (metas: Metas, more: Json | undefined): Array<[string, Meta, Json]> =>
  Object.entries(isObject(more) ? more : {}).map(([name, value]) => {
    const id = Object.keys(metas).find((one) => one === name || fieldNameOf(one) === name)
    if (id !== undefined && !Object.hasOwn(INPUTS, id)) return [id, metas[id]!, value]
    if (id !== undefined) throw new BadInput(`"${name}" stands in "${INPUTS[id]}" here, and not among the fields of the company.`)
    const meant = Object.entries(metas).find(([, meta]) => bare(meta.name) === bare(name))
    throw new BadInput(`The screen has no field "${name}" for this issue, or the account may not write it.${meant ? ` Did you mean "${fieldNameOf(meant[0])}"?` : ''}`)
  })
const bare = (text: string): string => text.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, '')

/** The fields of the input that every issue has, as Jira takes them. One that is not given is not among them. */
async function usualFields(way: Way, metas: Metas, input: JsonObject, parts: Asks): Promise<JsonObject> {
  const made: JsonObject = {}
  const put = async (id: string, make: (meta: Meta) => Json | Promise<Json>) => {
    const name = INPUTS[id]!
    if (input[name] === undefined) return
    if (!metas[id]) throw new BadInput(`"${name}" cannot be written here: the screen for this kind of issue has no such field, or the account may not change it.`)
    made[id] = await make(metas[id])
  }
  await put('summary', () => {
    if (!isText(input.title) || /[\r\n]/.test(input.title)) throw new BadInput('"title" has to be one line with something in it.')
    if (input.title.trim().length > MOST_OF_A_LINE) throw new BadInput(`"title" has at most ${MOST_OF_A_LINE} characters.`)
    return input.title.trim()
  })
  await put('priority', (meta) => writtenValue(way, 'priority', meta, input.priority!, parts))
  await put('labels', () => {
    const labels = input.labels as string[]
    labelsAreRight(labels)
    return labels
  })
  await put('assignee', async () => (isText(input.assignee) ? { [way.person]: await personIn(way, input.assignee, parts) } : null))
  await put('duedate', () => input.due!)
  await put('components', (meta) => writtenValue(way, 'components', meta, input.components!, parts))
  return made
}
const labelsAreRight = (labels: readonly string[]): void => {
  if (labels.some((one) => /\s/.test(one) || one === '')) throw new BadInput('A label has no space in it.')
}

/** `PAY/Bug`: a type of issue in a project. */
const partedKind = (kind: string): [project: string, type: string] | null => {
  const [, project, type] = /^([^/]+)\/(.+)$/s.exec(kind) ?? []
  return project && type ? [project, type] : null
}
/** All pages of a list that counts. `no`: what it means when there is nothing at this address, for a system that says it in words that mean something else. */
async function pagesOf<T>({ ask }: Asks, path: string, values: JsonObject, names: readonly string[], no?: () => Promise<never>): Promise<T[]> {
  const all: T[] = []
  for (;;) {
    const { value, status } = await ask({ method: 'GET', path, query: { startAt: all.length, maxResults: 200 } }, values, no && { takes: [400, 404] })
    if (no && status >= 400) await no()
    const answer = value as unknown as Record<string, T[]> & { total: number }
    const page = names.map((name) => answer[name]).find((one) => one !== undefined)!
    all.push(...page)
    if (page.length === 0 || all.length >= answer.total) return all
  }
}
/** The type and what its screen for a new issue has. */
async function screenOf(parts: Asks, project: string, kind: string): Promise<{ type: { id: string; name: string }; metas: Metas }> {
  // "no project with that key" is also what an account hears that may look at it and make nothing in it
  const types = await pagesOf<{ id: string; name: string }>(parts, '/issue/createmeta/{project}/issuetypes', { project }, ['issueTypes', 'values'], async () => {
    await parts.ask({ method: 'GET', path: '/project/{project}' }, { project })
    throw new NotAllowed(`The account may not make an issue in the project "${project}".`)
  })
  const type = types.find(({ id, name }) => name.toLowerCase() === kind.toLowerCase() || id === kind)
  if (!type) throw new BadInput(`The project "${project}" has no type "${kind}". It has: ${types.map(({ name }) => `"${name}"`).join(', ')}.`)
  const metas = await pagesOf<Meta>(parts, '/issue/createmeta/{project}/issuetypes/{type}', { project, type: type.id }, ['fields', 'values'])
  return { type, metas: Object.fromEntries(metas.map((one) => [(one.fieldId ?? one.key)!, one])) }
}

export const fieldReader = (way: Way): FieldReader => ({
  async kinds({ ask }) {
    const all = [{ kind: 'issue', title: 'Issue' }]
    const projects = await projectsOf(way, { ask }, null, MOST_PROJECTS)
    if (projects.length === 0) throw new NotAllowed(`The account of the connection sees no project in ${way.system}.`)
    for (const { key, name, issueTypes } of projects) {
      const types = issueTypes ?? ((await ask({ method: 'GET', path: '/project/{project}' }, { project: key })).value as { issueTypes?: Array<{ name: string }> }).issueTypes ?? []
      all.push(...types.map((type) => ({ kind: `${key}/${type.name}`, title: `${type.name} (${name})` })))
    }
    return all
  },
  async of(kind, { ask }): Promise<RecordKind> {
    if (kind === 'issue') {
      const { value } = await ask({ method: 'GET', path: '/field' })
      const all = value as unknown as Array<Meta & { id: string; custom: boolean }>
      // it has fields of its own, whatever a company has made
      if (all.length === 0) throw new TypeError('no field at all')
      // which choices one has is said for each project
      return { kind, title: 'Issue', fields: all.filter(({ custom, schema }) => custom && schema).map((one) => fieldFrom(one.id, one)) }
    }
    const [project, type] = partedKind(kind) ?? []
    if (project === undefined) throw noKind(way.system, kind)
    const screen = await screenOf({ ask }, project, type!)
    return { kind, title: screen.type.name, fields: Object.entries(screen.metas).filter(([id]) => !Object.hasOwn(INPUTS, id) && !NOT_ASKED.has(id)).map(([id, meta]) => fieldFrom(id, meta)) }
  },
})

// ── A new issue, and a change ──────────────────────────────────────────────────────

/** The fields of the company as Jira takes them, and what a new issue still needs. */
async function ownFields(way: Way, metas: Metas, more: Json | undefined, parts: Asks): Promise<JsonObject> {
  const all: JsonObject = {}
  for (const [id, meta, value] of known(metas, more)) all[id] = await writtenValue(way, id, meta, value, parts)
  return all
}
function allIsThere(metas: Metas, fields: JsonObject, what: string): void {
  const isEmpty = (value: Json | undefined) => value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)
  const missing = Object.entries(metas).filter(([id, { required, hasDefaultValue }]) => required === true && hasDefaultValue !== true && !NOT_ASKED.has(id) && isEmpty(fields[id]))
  if (missing.length === 0) return
  const words = missing.map(([id, meta]) => {
    const choices = choicesOf(meta)
    return `"${INPUTS[id] ?? fieldNameOf(id)}"${Object.hasOwn(INPUTS, id) ? '' : ` (${meta.name})`}${choices.length > 0 ? `, one of ${choices.slice(0, 20).map((one) => `"${one}"`).join(', ')}${choices.length > 20 ? ` and ${choices.length - 20} more` : ''}` : ''}`
  })
  throw new BadInput(`${what} needs ${words.join('; ')}.`)
}

const projectIn = ({ project }: JsonObject): string => {
  if (typeof project !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*$/.test(project)) throw new BadInput('"project" has to be the key of a project, such as "PAY".')
  return project
}

const idOfKind = (metas: Metas, custom: string): string | undefined => Object.keys(metas).find((id) => metas[id]!.schema.custom === custom)
/** The place below another issue. A data center has a field of its own for the epic. */
function below(metas: Metas, parent: string | null, what: string): JsonObject {
  if (metas.parent) return { parent: parent === null ? null : { key: parent } }
  const link = idOfKind(metas, EPIC_LINK)
  if (link === undefined) throw new BadInput(`${what} stands below no other one here.`)
  return { [link]: parent }
}

const newIssue = (way: Way): Prepare => async ({ input, run, ask }) => {
  const [project, kind] = [projectIn(input), String(input.kind).trim()]
  const { type, metas } = await screenOf({ ask }, project, kind)
  const { parent, ...usual } = input
  const fields = { ...(await usualFields(way, metas, usual, { ask })), ...(await ownFields(way, metas, input.more, { ask })) }
  if (isText(input.text)) {
    if (!metas.description) throw new BadInput('"text" cannot be written here: the screen for this kind of issue has no description.')
    fields.description = way.written(input.text)
  }
  if (isText(parent)) Object.assign(fields, below(metas, issueIn(input, 'parent'), `An issue of the type "${type.name}"`))
  const name = idOfKind(metas, EPIC_NAME)
  // an epic of a data center has its name twice
  if (name !== undefined && fields[name] === undefined) fields[name] = fields.summary!
  allIsThere(metas, fields, `A new "${type.name}" in "${project}"`)
  return { issue: { fields: { project: { key: project }, issuetype: { id: type.id }, ...fields }, properties: marked([], run) } }
}

/** An issue right before its change. `ChangedThere`: somebody was faster. */
async function beforeChange(way: Way, { input, run, ask }: Pick<PrepareParts, 'input' | 'run' | 'ask'>, fields: readonly string[], expand?: string): Promise<Issue> {
  const { value } = await ask({ method: 'GET', path: '/issue/{issue}', query: { fields: '${input.fields}', properties: MARK, ...(expand && { expand }) } }, { issue: issueIn(input), fields: ['updated', ...fields].join(',') })
  const issue = value as unknown as Issue
  if (isText(run.version) && issue.fields.updated !== run.version) throw new ChangedThere(`The issue in ${way.system} has changed since it was read. Nothing was written.`)
  return issue
}

const changedIssue = (way: Way): Prepare => async (parts) => {
  const { input, run, ask } = parts
  const { text, addText, labels, addLabels = [], removeLabels = [], parent, mayLose, more } = input
  const changesText = text !== undefined || addText !== undefined
  if (text !== undefined && addText !== undefined) throw new BadInput('Write "text" or "addText", not both.')
  const [added, removed] = [addLabels as string[], removeLabels as string[]]
  if (labels !== undefined && added.length + removed.length > 0) throw new BadInput('Write "labels" for all of them, or "addLabels" and "removeLabels". Not both.')
  labelsAreRight(added)
  const issue = await beforeChange(way, parts, changesText ? ['description'] : [], 'editmeta')
  const metas = issue.editmeta?.fields ?? {}
  if (Object.keys(metas).length === 0) throw new NotAllowed('The account may not change this issue, or its state does not let anybody change it.')
  const fields = { ...(await usualFields(way, metas, input, { ask })), ...(await ownFields(way, metas, more, { ask })) }
  if (changesText) {
    if (!metas.description) throw new BadInput('The text of this issue cannot be changed: its screen has no description, or the account may not write it.')
    const before = issue.fields.description
    fields.description = addText !== undefined ? way.behind(before, String(addText)) : text === null ? null : way.instead(before, String(text), mayLose === true)
  }
  if (parent !== undefined) Object.assign(fields, below(metas, parent === null ? null : issueIn(input, 'parent'), 'This issue'))
  const update = [...added.map((add) => ({ add })), ...removed.map((remove) => ({ remove }))]
  if (update.length > 0 && !metas.labels) throw new BadInput('The labels of this issue cannot be changed.')
  if (Object.keys(fields).length + update.length === 0) throw new BadInput('Say what to change: the input has nothing beside the issue.')
  return { change: { fields, ...(update.length > 0 && { update: { labels: update } }), properties: marked(attemptsIn(issue.properties), run) } }
}

// ── The ways between the states ───────────────────────────────────────────────────────

interface Move { id: string; name: string; to: JsonObject; fields?: Metas }
async function movesOf({ ask }: Asks, issue: string): Promise<Move[]> {
  const { value } = await ask({ method: 'GET', path: '/issue/{issue}/transitions', query: { expand: 'transitions.fields' } }, { issue })
  return (value as unknown as { transitions: Move[] }).transitions
}
const needsOf = ({ fields = {} }: Move): Array<[string, Meta]> => Object.entries(fields).filter(([, { required, hasDefaultValue }]) => required === true && hasDefaultValue !== true)
const readMoves: AppFunction = async ({ input, ask }) => ({
  moves: (await movesOf({ ask }, issueIn(input))).map((move) => ({
    move: move.id, name: move.name, to: wordOf(move.to), stage: stageOf(move.to),
    needs: needsOf(move).map(([id, meta]) => ({ field: id === 'resolution' ? 'resolution' : fieldNameOf(id), title: meta.name, choices: choicesOf(meta) })),
  })),
})

const moved = (way: Way): Prepare => async (parts) => {
  const { input, run, ask } = parts
  const wanted = String(input.to).trim().toLowerCase()
  const issue = await beforeChange(way, parts, ['status'])
  const now = wordOf(issue.fields.status)
  const moves = await movesOf({ ask }, issueIn(input))
  const fits = moves.filter((move) => move.id === wanted || move.name.toLowerCase() === wanted || wordOf(move.to)?.toLowerCase() === wanted)
  // more than one can lead there: the one that asks for the least
  const move = fits.sort((a, b) => needsOf(a).length - needsOf(b).length)[0]
  if (!move) {
    if (now?.toLowerCase() === wanted) throw new BadInput(`The issue is in the state "${now}" already.`)
    const names = [...new Set(moves.map((one) => wordOf(one.to)!))]
    throw new BadInput(`From the state "${now}", nobody can move this issue to "${String(input.to)}". ${names.length === 0 ? 'Its workflow leads nowhere from here, or the account may not move it.' : `It can go to: ${names.map((one) => `"${one}"`).join(', ')}.`}`)
  }
  const metas = move.fields ?? {}
  const more: JsonObject = { ...(isObject(input.more) ? input.more : {}), ...(isText(input.resolution) && { resolution: input.resolution }) }
  const fields = await ownFields(way, metas, more, { ask })
  allIsThere(metas, fields, `The way to "${wordOf(move.to)}"`)
  return { move: { transition: { id: move.id }, ...(Object.keys(fields).length > 0 && { fields }), properties: marked(attemptsIn(issue.properties), run) } }
}

// ── What is found again ───────────────────────────────────────────────────────────

const hasMark = ({ properties }: Issue, { attempt }: FunctionParts['run']): boolean => attemptsIn(properties).includes(attempt!)
async function withMarks({ input, ask }: Pick<FunctionParts, 'input' | 'ask'>, fields: string): Promise<Issue> {
  const { value } = await ask({ method: 'GET', path: '/issue/{issue}', query: { fields, properties: MARK } }, { issue: issueIn(input) })
  return value as unknown as Issue
}
const changedNow: AppFunction = async (parts) => ({ found: hasMark(await withMarks(parts, 'updated'), parts.run) ? [{}] : [] })
/** Another change of ours may have taken the place of the mark. When the issue stands where it should be, once more would be wrong all the same. */
const movedNow: AppFunction = async (parts) => {
  const issue = await withMarks(parts, 'status')
  const state = wordOf(issue.fields.status)
  return { found: hasMark(issue, parts.run) || state?.toLowerCase() === String(parts.input.to).trim().toLowerCase() ? [{ state }] : [] }
}
const goneIssue: AppFunction = async ({ input, ask }) => {
  try {
    await ask({ method: 'GET', path: '/issue/{issue}', query: { fields: 'updated' } }, { issue: issueIn(input) })
    return { found: [] }
  } catch (error) {
    if (isNotThere(error)) return { found: [{}] }
    throw error
  }
}

/** The search of a data center is a part of it, and only its other machines hear of a new issue a moment later. */
const BEHIND_MS = 60_000
/** So many keys behind the last one that the search knows. */
const NEXT_KEYS = 100
const MOST_LOOKED_AT = 500
const madeIssue = (way: Way): AppFunction => async (parts) => {
  const { input, run, now, ask } = parts
  const project = projectIn(input)
  const from = since(new Date(Date.parse(attemptAt(run)) - CLOCKS_MS).toISOString(), 'attempt', now())
  // it may have been moved into another project since then
  const { all, isWhole } = await searched(way, parts, { jql: `creator = currentUser() AND created >= ${from} ORDER BY created DESC`, fields: ['summary'], properties: [MARK], most: MOST_LOOKED_AT })
  const ours = (issues: readonly Issue[]) => issues.filter((one) => hasMark(one, run)).map(({ key }) => ({ issue: key }))
  const read = way.isCloud ? all : await eachWithMark({ ask }, all.filter(({ fields: f }) => squeezed(String(f.summary)) === squeezed(String(input.title))))
  const found = ours(read)
  if (found.length > 0) return { found }
  if (!isWhole) throw new BadInput('So many issues were made since then that nobody can say yet whether this one is among them.')
  if (!way.isCloud) {
    if (isTooEarly(parts, BEHIND_MS)) throw new BadInput('The search of Jira may not know the issue yet.')
    return { found }
  }
  const { all: [last] } = await searched(way, parts, { jql: `project = ${quoted(project)} ORDER BY key DESC`, fields: ['summary'], most: 1 })
  const [, prefix = `${project.toUpperCase()}-`, count = '0'] = /^(.+-)(\d+)$/.exec(last?.key ?? '') ?? []
  for (let next = Number(count) + 1; ; next += NEXT_KEYS) {
    const { value } = await ask({ method: 'POST', path: '/issue/bulkfetch', body: { issueIdsOrKeys: '${input.keys}', fields: ['summary'], properties: [MARK] } }, { keys: Array.from({ length: NEXT_KEYS }, (_, index) => `${prefix}${next + index}`) })
    const { issues } = value as unknown as { issues: Issue[] }
    const [one] = ours(issues)
    if (one) return { found: [one] }
    if (issues.length === 0) return { found: [] }
  }
}
/** A search of a data center gives no properties, so each one is read. */
async function eachWithMark({ ask }: Asks, issues: readonly Issue[]): Promise<Issue[]> {
  const all: Issue[] = []
  for (const { key } of issues) all.push((await ask({ method: 'GET', path: '/issue/{issue}', query: { fields: 'summary', properties: MARK } }, { issue: key })).value as unknown as Issue)
  return all
}

// ── Files, people and projects ───────────────────────────────────────────────────────

const MOST_BYTES = 50 * 1024 * 1024
const readFile = (way: Way): AppFunction => async ({ input, ask, keep }) => {
  const file = numberIn(input, 'file', 'a file')
  const { value } = await ask({ method: 'GET', path: '/attachment/{file}' }, { file })
  const { filename, mimeType, size, content } = value as { filename: string; mimeType?: string; size: number; content: string }
  if (size > MOST_BYTES) throw new BadInput('The file is larger than 50 MB.')
  const got = way.isCloud
    ? await ask({ method: 'GET', path: '/attachment/content/{file}', query: { redirect: false } }, { file }, { asFile: MOST_BYTES })
    : await ask({ method: 'GET', at: 'site', path: '/' }, {}, { asFile: MOST_BYTES, link: content })
  return { file, name: filename, content: keep({ name: filename, type: mimeType ?? got.file!.type, bytes: got.file!.bytes }) }
}
/** The same file by its name and its size, and younger than the attempt. */
const addedFile: AppFunction = async ({ input, run, ask, file }) => {
  const { name, size } = file(input.file)
  const { value } = await ask({ method: 'GET', path: '/issue/{issue}', query: { fields: 'attachment' } }, { issue: issueIn(input) })
  const from = Date.parse(attemptAt(run)) - CLOCKS_MS
  const files = (value as unknown as Issue).fields.attachment as Array<{ id: string; filename: string; size: number; created: string }>
  return { found: files.filter((one) => one.filename === name && one.size === size && Date.parse(one.created) >= from).slice(-1).map(({ id }) => ({ file: String(id) })) }
}
const goneFile: AppFunction = async ({ input, ask }) => {
  try {
    await ask({ method: 'GET', path: '/attachment/{file}' }, { file: numberIn(input, 'file', 'a file') })
    return { found: [] }
  } catch (error) {
    if (isNotThere(error)) return { found: [{}] }
    throw error
  }
}

const findPeople = (way: Way): AppFunction => async ({ input: { words }, limit, ask }) => {
  if (!isText(words)) throw new BadInput('Give a name or a mail address to look for.')
  const all = await peopleBy(way, words.trim(), { ask }, limit + 1)
  return { people: all.map((one) => ({ person: String(one[way.person]), name: (one.displayName ?? '') as Json, mail: isText(one.emailAddress) ? one.emailAddress : null })) }
}

interface Project { key: string; name: string; projectTypeKey?: string; issueTypes?: Array<{ name: string }> }
const MOST_PROJECTS = 50
async function projectsOf(way: Way, { ask }: Asks, words: string | null, most: number): Promise<Project[]> {
  if (!way.isCloud) {
    const { value } = await ask({ method: 'GET', path: '/project' })
    const wanted = words?.toLowerCase()
    return (value as unknown as Project[]).filter(({ key, name }) => wanted === undefined || key.toLowerCase().includes(wanted) || name.toLowerCase().includes(wanted)).slice(0, most)
  }
  const all: Project[] = []
  while (all.length < most) {
    const { value } = await ask({ method: 'GET', path: '/project/search', query: { startAt: all.length, maxResults: Math.min(100, most - all.length), expand: 'issueTypes', ...(words !== null && { query: '${input.words}' }) } }, words === null ? {} : { words })
    const { values, isLast } = value as unknown as { values: Project[]; isLast: boolean }
    all.push(...values)
    if (isLast || values.length === 0) break
  }
  return all
}
const findProjects = (way: Way): AppFunction => async ({ input: { words }, limit, ask }) => ({
  projects: (await projectsOf(way, { ask }, isText(words) ? words.trim() : null, limit + 1)).map(({ key, name, projectTypeKey }) => ({ project: key, name, isService: projectTypeKey === 'service_desk' })),
})
const readProject: AppFunction = async ({ input, ask }) => {
  const { value } = await ask({ method: 'GET', path: '/project/{project}/statuses' }, { project: projectIn(input) })
  return { project: input.project!, kinds: (value as unknown as Array<{ name: string; subtask: boolean; statuses: Array<{ name: string }> }>).map(({ name, subtask, statuses }) => ({ kind: name, isPart: subtask, states: statuses.map((one) => one.name) })) }
}

// ── What has happened ─────────────────────────────────────────────────────────────

/** The time in which something happened, for the search. It is a minute wider on both sides, and each entry is held against the exact one. */
const inTime = (field: 'created' | 'updated', { run, now }: Pick<FunctionParts, 'run' | 'now'>): string => {
  const ago = (at: string, more: number) => Math.ceil((now().getTime() - Date.parse(at)) / 60_000) + more
  const end = ago(run.until!, -2)
  // a change moves "updated", so one that came later hides nothing
  return `${field} >= "-${Math.max(1, ago(run.since!, 1))}m"${field === 'created' && end > 0 ? ` AND created <= "-${end}m"` : ''}`
}
const isInTime = (at: string, { since: from, until }: FunctionParts['run']): boolean => Date.parse(at) >= Date.parse(from!) && Date.parse(at) <= Date.parse(until!)
const chosenBy = (input: JsonObject): string => `${isText(input.project) ? `project = ${quoted(input.project)} AND ` : ''}${isText(input.kind) ? `issuetype = ${quoted(input.kind)} AND ` : ''}`

/** What this connection has done itself would start work that does the same again. */
async function byOthers(way: Way, { input, ask }: Pick<FunctionParts, 'input' | 'ask'>): Promise<(author: Json | undefined) => boolean> {
  if (input.alsoOwn === true) return () => true
  const { value } = await ask({ method: 'GET', path: '/myself' }, {})
  const me = (value as JsonObject)[way.person]
  return (author) => !isObject(author) || author[way.person] !== me
}

/** Those of this connection count too until they are read. */
const MOST_MADE = 5_000
const newIssues = (way: Way): AppFunction => async (parts) => {
  const { input, run, limit } = parts
  const isOther = await byOthers(way, parts)
  const wanted = await wantedOnes(way, { own: [], fields: parts.fields })
  const counting = (all: readonly Issue[]) => all.filter(({ fields: f }) => isInTime(String(f.created), run) && isOther(f.creator))
  const { all, isWhole } = await searched(way, parts, {
    jql: `${chosenBy(input)}${inTime('created', parts)} ORDER BY created ASC`, fields: [...USUAL, 'creator', ...idsOf(wanted)], most: MOST_MADE,
    isEnough: (seen) => Date.parse(String(seen.at(-1)?.fields.created)) > Date.parse(run.until!) || counting(seen).length > limit,
  })
  return { issues: allOrMore(counting(all).map((one) => issueFrom(way, one, wanted)), isWhole, limit) }
}

const SEEN_CHANGES = 40
/** So many issues that have changed since then are looked at. */
const MOST_CHANGED = 5_000
/** Each change of an issue in this time. The search gives the last ones with it, and the others are read when there are more. */
const changes = (way: Way, pick: (history: History, issue: Issue) => JsonObject[]): AppFunction => async (parts) => {
  const { input, run, limit } = parts
  const isOther = await byOthers(way, parts)
  const { all, isWhole } = await searched(way, parts, { jql: `${chosenBy(input)}${inTime('updated', parts)} ORDER BY updated ASC`, fields: ['summary', 'status', 'issuetype', 'project', 'updated'], expand: 'changelog', most: MOST_CHANGED })
  const entries: JsonObject[] = []
  for (const issue of all) {
    const { histories = [], total = 0 } = issue.changelog ?? {}
    const oldest = histories.reduce((least, { created }) => Math.min(least, Date.parse(created)), Infinity)
    const whole = way.isCloud && total > histories.length && histories.length >= SEEN_CHANGES && oldest >= Date.parse(run.since!) ? await historyOf(parts, issue) : histories
    entries.push(...whole.filter(({ created, author }) => isInTime(created, run) && isOther(author)).flatMap((one) => pick(one, issue).map((made) => ({
      issue: issue.key, project: (issue.fields.project as JsonObject).key!, kind: wordOf(issue.fields.issuetype), title: issue.fields.summary ?? '', change: one.id, by: (one.author?.[way.person] ?? null) as Json, byName: (one.author?.displayName ?? null) as Json, at: one.created, ...made,
    }))))
  }
  return { changes: allOrMore(entries, isWhole, limit) }
}
/** Who asks takes one more than the limit for "there are more", and asks again for a shorter time. */
const allOrMore = (entries: JsonObject[], isWhole: boolean, limit: number): JsonObject[] => (isWhole || entries.length > limit ? entries : [...entries, ...Array.from({ length: limit + 1 - entries.length }, () => entries.at(-1) ?? {})])
async function historyOf({ ask, run }: Pick<FunctionParts, 'ask' | 'run'>, { key }: Issue): Promise<History[]> {
  const all: History[] = []
  for (;;) {
    const { value } = await ask({ method: 'GET', path: '/issue/{issue}/changelog', query: { startAt: all.length, maxResults: 100 } }, { issue: key })
    const { values, isLast } = value as unknown as { values: History[]; isLast?: boolean }
    all.push(...values)
    if (isLast !== false || values.length === 0) return all.filter(({ created }) => Date.parse(created) >= Date.parse(run.since!))
  }
}
const movedIssues = (way: Way): AppFunction => changes(way, ({ items }) => items.filter(({ field }) => field === 'status').map(({ fromString, toString }) => ({ from: fromString, state: toString })))
const changedIssues = (way: Way): AppFunction => changes(way, ({ items }) => [{ changes: items.map(({ field, fromString, toString }) => ({ field, from: shortened(fromString), to: shortened(toString) })) }])
const MOST_OF_A_CHANGE = 2_000
const shortened = (value: string | null): string | null => (value !== null && value.length > MOST_OF_A_CHANGE ? `${value.slice(0, MOST_OF_A_CHANGE)}…` : value)

const newComments = (way: Way): AppFunction => async (parts) => {
  const { input, run, limit } = parts
  const isOther = await byOthers(way, parts)
  const { all, isWhole } = await searched(way, parts, { jql: `${chosenBy(input)}${inTime('updated', parts)} ORDER BY updated ASC`, fields: ['summary', 'project', 'issuetype', 'updated'], most: MOST_CHANGED })
  const from = Date.parse(run.since!)
  const entries: JsonObject[] = []
  for (const issue of all) {
    const comments = await commentsOf(parts, issue.key, { most: 5_000, isNewestFirst: true, goesOn: (page) => Date.parse(page.at(-1)!.created) >= from })
    entries.push(...comments.filter(({ created, author }) => isInTime(created, run) && isOther(author)).map((one) => ({ issue: issue.key, project: (issue.fields.project as JsonObject).key!, kind: wordOf(issue.fields.issuetype), title: issue.fields.summary ?? '', ...commentFrom(way, one) })))
  }
  return { comments: allOrMore(entries, isWhole, limit) }
}

const functionsOf = (way: Way): Readonly<Record<string, AppFunction>> => ({
  'find-issues': findIssues(way), 'read-issue': readIssue(way), 'read-comments': readComments(way), 'read-moves': readMoves, 'read-file': readFile(way), 'find-people': findPeople(way), 'find-projects': findProjects(way), 'read-project': readProject,
  'made-issue': madeIssue(way), 'changed-issue': changedNow, 'moved-issue': movedNow, commented, 'gone-issue': goneIssue, 'gone-comment': goneComment, 'added-file': addedFile, 'gone-file': goneFile,
  'new-issues': newIssues(way), 'changed-issues': changedIssues(way), 'moved-issues': movedIssues(way), 'new-comments': newComments(way),
})
const preparesOf = (way: Way): Readonly<Record<string, Prepare>> => ({ 'new-issue': newIssue(way), 'changed-issue': changedIssue(way), 'moved-issue': moved(way), comment: comment(way, false), note: comment(way, true) })

export const [RUN, PREPARE, FIELDS] = [functionsOf(CLOUD_WAY), preparesOf(CLOUD_WAY), fieldReader(CLOUD_WAY)]
export const [OWN_RUN, OWN_PREPARE, OWN_FIELDS] = [functionsOf(OWN_WAY), preparesOf(OWN_WAY), fieldReader(OWN_WAY)]
