/**
 * ClickUp: tasks with their checklists, subtasks, comments and files, the lists with their states, tags, people and own fields, and how a change of ours is
 * found again.
 *
 * - The API: https://developer.clickup.com/reference
 * - Own fields: https://developer.clickup.com/docs/customfields
 * - Comments and how they look: https://developer.clickup.com/docs/comment-formatting
 *
 * ClickUp knows no key against repeats. What we have made there already is written down before something new is made, and so only a newer one is taken for
 * ours. A task says when somebody has touched it last, and it is read right before a change. The text of a task is Markdown on both sides, and a comment is
 * made of pieces (./texts/clickup.ts).
 */
import { BadInput, ChangedThere, NotAllowed } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import { fieldNameOf } from '../names.ts'
import { type ChoicesOf, eachOnce, withinOne } from './choices.ts'
import { attemptAt, CLOCKS_MS, filled, inAnswer, isNotThere, isText } from './common.ts'
import { fits, MOST_OF_A_FILE } from './files.ts'
import { type FieldType, type RecordField, type RecordKind, seenFields, writtenFields } from './fields.ts'
import type { AppFunction, AskedAnswer, FieldReader, FunctionParts } from './index.ts'
import { outsideOfCode, withMentions } from './mentions.ts'
import { lettersIn, namedIn, readClickup, writeClickup } from './texts/clickup.ts'
import { LETTERS_ONLY, markdownOf, meantMarkdown, meantTree } from './texts/there.ts'

type Asks = Pick<FunctionParts, 'ask'>
/** For whatever belongs to the workspace of the connection. */
type Here = Pick<FunctionParts, 'ask' | 'settings'>
/** For whoever may be named with "me". */
type Named = Pick<FunctionParts, 'ask' | 'settings' | 'me'>

/** "Responses are limited to 100 tasks per page". The API has no search for words, so tasks are read until enough of them fit. */
const MOST_PAGES = 20
const MOST_COMMENT_PAGES = 100
/** "task_ids: … up to 100" */
const PER_ASK = 100
/** Own fields belong to a list, a folder or a space, and a list knows all of them. More lists than these are not asked: "100 requests per minute". */
const MOST_LISTS = 30
/** What happens to a task right after somebody has made it belongs to its making. */
const MAKING_MS = 2_000
const FILE_HOSTS = [['files', /^https:\/\/[^/]+\.clickup-attachments\.com\//], ['old-files', /^https:\/\/attachments\.clickup\.com\//]] as const

const list = <T>(value: Json | undefined): T[] => (Array.isArray(value) ? (value as T[]) : [])
const textsIn = (value: Json | undefined): string[] => list<string>(value).filter(isText).map((one) => one.trim())
const partOf = (one: Json | undefined, field: string): Json => (isObject(one) ? (one[field] ?? null) : null)
/** Null: the answer comes without it. */
const idOf = (one: Json | undefined): string | null => filled`${partOf(one, 'id')}`
/** `what`: "the number of the list". */
const itsId = (one: Json | undefined, what: string): string => inAnswer(idOf(one), what)
const taskId = (task: JsonObject): string => itsId(task, 'the number of the task')
/** `me`: null takes everybody. */
const isOther = (who: Json | undefined, me: string | null): boolean => me === null || idOf(who) !== me
const nameIn = (one: Json | undefined): string | null => (isObject(one) && isText(one.name) ? one.name : null)
const named = (names: readonly string[]): string => names.slice(0, 30).map((one) => `"${one}"`).join(', ') + (names.length > 30 ? ` and ${names.length - 30} more` : '')
const isLike = (one: Json | undefined, name: string): boolean => isText(one) && one.trim().toLowerCase() === name.trim().toLowerCase()
/** Times are milliseconds in a text. */
const timeIn = (value: Json | undefined): string | null => (value === null || value === undefined || value === '' ? null : new Date(Number(value)).toISOString())
const msOf = (value: Json | undefined): number | null => (isText(value) ? Date.parse(value) : null)

// ── Asking ────────────────────────────────────────────────────────────────────

/** `of: 'team'` or `'workspace'`: below the workspace of the connection, in the older or the newer part of the API. */
interface Place { path: string; of?: 'team' | 'workspace'; values?: JsonObject }
type Query = Readonly<Record<string, Json | undefined>>
function get({ ask }: Asks, { path, of: at, values = {} }: Place, query: Query = {}): Promise<AskedAnswer> {
  const given = Object.entries(query).filter(([, value]) => value !== undefined && value !== null)
  // what somebody wrote goes in as a value, and never as a part of the request
  return ask({ method: 'GET', ...(at && { at }), path, query: Object.fromEntries(given.map(([name], index) => [name, `\${input.q${index}}`])) }, { ...values, ...Object.fromEntries(given.map(([, value], index) => [`q${index}`, value as Json])) })
}
/** It goes once: whoever did not hear the answer looks for it. */
const send = async ({ ask }: Asks, method: 'POST' | 'PUT', { path, of: at, values = {} }: Place, data: JsonObject): Promise<JsonObject> =>
  // whole, because a null in it empties something, and a value of its own that is null would be left out
  one(await ask({ method, ...(at && { at }), path, body: '${input.data}' }, { ...values, data }))
const remove = async ({ ask }: Asks, { path, of: at, values = {} }: Place): Promise<void> => void (await ask({ method: 'DELETE', ...(at && { at }), path }, values))
function one({ value }: AskedAnswer): JsonObject {
  if (!isObject(value)) throw new TypeError('ClickUp gave no record.')
  return value
}
/** What was asked for. An answer without it is no answer. */
function listOf(value: Json | undefined, field: string): JsonObject[] {
  const found = partOf(value, field)
  if (!Array.isArray(found)) throw new TypeError(`ClickUp gave no "${field}".`)
  return found as JsonObject[]
}
interface Paging {
  most?: number
  /** Which entries count. */
  isWanted?(one: JsonObject): boolean
  /** Not everything was read. */
  onCut?(): void
}
/** The newest ones first: what comes in between moves the others to a later page, and never past the one that we read. */
async function tasksOf(parts: Asks, place: Place, query: Query, { most = Number.POSITIVE_INFINITY, isWanted = () => true, onCut }: Paging = {}): Promise<JsonObject[]> {
  const all = new Map<string | null, JsonObject>()
  for (let page = 0; ; page++) {
    const { value } = await get(parts, place, { ...query, page })
    const tasks = listOf(value, 'tasks')
    for (const task of tasks) if (isWanted(task)) all.set(idOf(task), task)
    if (tasks.length === 0 || partOf(value, 'last_page') === true || all.size >= most) return [...all.values()]
    if (page + 1 === MOST_PAGES) {
      onCut?.()
      return [...all.values()]
    }
  }
}
const where = (id: string | null): Place => (id === null ? { of: 'team', path: '/task' } : { path: '/list/{list}/task', values: { list: id } })

// ── Names ─────────────────────────────────────────────────────────────────────

const NUMBER = /^\d{1,30}$/
const TASK = /^[a-z0-9]{5,20}$/
/** The number that people see, such as DEV-12. */
const OWN_NUMBER = /^[\p{L}\p{N}_]{1,40}-\d{1,15}$/u
const PAGE_OF = {
  task: /^https:\/\/app\.clickup\.com\/t\/(?:(\d+)\/)?([^/?#]+)/,
  list: /^https:\/\/app\.clickup\.com\/(\d+)\/v\/(?:(?:li|l\/li)\/|\w+\/6-)(\d+)(?![^-/?#])/,
}
/** An account can be in another workspace too, and the connection does not reach into that. */
const elsewhere = (what: string): NotAllowed => new NotAllowed(`This ${what} is in another workspace than the one of the connection.`)
/** The number of what the address of a page shows. Without an address: null. */
function numberOnPage({ settings }: Pick<FunctionParts, 'settings'>, what: keyof typeof PAGE_OF, given: string): string | null {
  const [, workspace, number] = PAGE_OF[what].exec(given) ?? []
  if (workspace !== undefined && workspace !== settings.workspace) throw elsewhere(what)
  return number ?? null
}
const isOwnNumber = (value: string): boolean => !TASK.test(value) && OWN_NUMBER.test(value)
function taskIn({ input, settings }: Pick<FunctionParts, 'input' | 'settings'>, field = 'task'): string {
  const given = isText(input[field]) ? input[field].trim() : ''
  const found = numberOnPage({ settings }, 'task', given) ?? given
  if (!TASK.test(found) && !isOwnNumber(found)) throw new BadInput(`"${field}" has to be the number of a task, such as 86abc1234 or DEV-12, or the address of its page.`)
  return found
}
function numberIn(input: JsonObject, field: string, what: string, isRight: RegExp): string {
  const given = isText(input[field]) ? input[field].trim() : ''
  if (!isRight.test(given)) throw new BadInput(`"${field}" has to be ${what}.`)
  return given
}
const commentIn = (input: JsonObject, field = 'comment'): string => numberIn(input, field, 'the number of a comment, such as 90150012345678', NUMBER)
const fileIn = (input: JsonObject): string => numberIn(input, 'file', 'the number of a file, as "read-task" shows it', /^[\w-]{1,80}(?:\.\w{1,20})?$/)

const isElsewhere = ({ settings }: Pick<FunctionParts, 'settings'>, task: JsonObject): boolean => isText(task.team_id) && task.team_id !== settings.workspace
/** A task of this workspace. */
async function taskAt({ ask, settings }: Here, task: string, query: Query = {}): Promise<JsonObject> {
  const found = one(await get({ ask }, { path: '/task/{task}', values: { task } }, { ...query, ...(isOwnNumber(task) && { custom_task_ids: true, team_id: settings.workspace! }) }))
  if (!isText(found.id)) throw new TypeError('ClickUp gave a task without a number.')
  if (isElsewhere({ settings }, found)) throw elsewhere('task')
  return found
}

interface Listed { id: string | null; name: string; folder: string | null; folderName: string | null; space: string; spaceName: string; about: string | null; tasks: number | null }
/** All lists that the account sees, as they stand at the side: the spaces, in each its folders, and the lists that are in no folder. `query`: for the reader of the fields. */
async function allLists(parts: Asks, query: Query = {}): Promise<Listed[]> {
  const all: Listed[] = []
  for (const space of listOf((await get(parts, { of: 'team', path: '/space' }, query)).value, 'spaces')) {
    const at = { path: '/space/{space}/folder', values: { space: itsId(space, 'the number of a space') } }
    const listed = (each: JsonObject, folder: JsonObject | null): Listed => ({ id: idOf(each), name: nameIn(each) ?? '', folder: folder && idOf(folder), folderName: folder && nameIn(folder), space: at.values.space, spaceName: nameIn(space) ?? '', about: isText(each.content) ? each.content : null, tasks: each.task_count === null || each.task_count === undefined ? null : Number(each.task_count) })
    for (const folder of listOf((await get(parts, at, query)).value, 'folders')) all.push(...list<JsonObject>(folder.lists).map((each) => listed(each, folder)))
    all.push(...listOf((await get(parts, { ...at, path: '/space/{space}/list' }, query)).value, 'lists').map((each) => listed(each, null)))
  }
  return all
}
const pathOf = ({ spaceName, folderName, name }: Listed): string => [spaceName, ...(folderName === null ? [] : [folderName]), name].join(' / ')
/** A number, the address of its page, or a name. Where two lists have one name, the space or the folder stands before it. */
async function listIn(parts: Here, value: Json | undefined): Promise<string> {
  const given = String(value).trim()
  const known = numberOnPage(parts, 'list', given) ?? (NUMBER.test(given) ? given : null)
  if (known !== null) return known
  const [all, path] = [await allLists(parts), given.split(/(?<!\s)\s+\/\s+/)]
  const same = all.filter((each) => {
    if (isLike(each.name, given)) return true
    const before = [each.spaceName, ...(each.folderName === null ? [] : [each.folderName])]
    // "Website / Shop" and "Product / Shop" both name the list "Shop" there
    return path.length > 1 && isLike(each.name, path.at(-1)!) && path.slice(0, -1).every((name) => { const at = before.findIndex((one) => isLike(one, name)); return at >= 0 && before.splice(0, at + 1).length > 0 })
  })
  if (same.length === 1) return inAnswer(same[0]!.id, 'the number of the list')
  if (same.length > 1) throw new BadInput(`There is more than one list "${given}". Say which one: ${named(same.map(pathOf))}, or give its number: ${same.slice(0, 10).map(({ id }) => id).filter(isText).join(', ')}.`)
  throw new BadInput(`The account of the connection sees no list "${given}". There is ${named(all.map(pathOf))}.`)
}

/** A list with its states. */
interface TaskList { id: string; name: string; folder: Json; space: string | null; states: JsonObject[]; raw: JsonObject }
async function listAt(parts: Asks, id: string): Promise<TaskList> {
  const found = one(await get(parts, { path: '/list/{list}', values: { list: id } }))
  return { id: idOf(found) ?? id, name: nameIn(found) ?? '', folder: found.folder ?? null, space: idOf(found.space), states: listOf(found, 'statuses'), raw: found }
}
/** The list that somebody has named, and it is one of this workspace: what a list says about itself does not hold that. */
async function listHere(parts: Here, value: Json | undefined): Promise<TaskList & { space: string }> {
  const found = await listAt(parts, await listIn(parts, value))
  const space = inAnswer(found.space, 'the number of the space of the list')
  if (!listOf((await get(parts, { of: 'team', path: '/space' })).value, 'spaces').some((each) => idOf(each) === space)) throw elsewhere('list')
  return { ...found, space }
}
const stateName = (state: Json | undefined): string => String(partOf(state, 'status') ?? '')
/** The state as the list writes it. */
function stateIn({ name: at, states }: TaskList, value: Json | undefined): string {
  const name = String(value).trim()
  const found = states.find((each) => isLike(stateName(each), name))
  if (!found) throw new BadInput(`The list "${at}" has no state "${name}". There is ${named(states.map(stateName))}.`)
  return stateName(found)
}
const tagsOf = async (parts: Asks, space: string): Promise<string[]> => listOf((await get(parts, { path: '/space/{space}/tag', values: { space } })).value, 'tags').map((each) => nameIn(each) ?? '')
/** ClickUp makes a tag that it does not know, and then a slip of the pen stays there for everybody. */
async function tagsIn(parts: Asks, space: string, names: readonly string[]): Promise<string[]> {
  if (names.length === 0) return []
  const all = await tagsOf(parts, space)
  return [...new Set(names.map((name) => {
    const found = all.find((each) => isLike(each, name))
    if (found === undefined) throw new BadInput(`The space of this list has no tag "${name}". There is ${named(all)}. Somebody has to make a new one in ClickUp first.`)
    return found
  }))]
}

/** Everybody in the workspace. */
async function peopleOf({ ask, settings }: Here): Promise<JsonObject[]> {
  const team = listOf((await get({ ask }, { path: '/team' })).value, 'teams').find((each) => idOf(each) === settings.workspace)
  if (!team) throw new NotAllowed(`The account of the connection is not in the workspace ${settings.workspace}.`)
  return listOf(team, 'members').flatMap(({ user }) => (isObject(user) ? [user] : []))
}
const calledIn = (person: JsonObject): string => (isText(person.username) ? person.username : inAnswer(isText(person.email) ? person.email : idOf(person), 'the name of a person'))
/** The number of somebody, by a mail address, a name, the number itself, or "me". */
async function personIn(parts: Named, people: () => Promise<JsonObject[]>, value: string): Promise<number> {
  const name = value.trim().replace(/^@/, '')
  if (name === 'me') return Number(await parts.me())
  const all = await people()
  const same = all.filter((each) => idOf(each) === name || isLike(each.email, name))
  const found = same.length > 0 ? same : all.filter((each) => isLike(each.username, name))
  if (found.length === 1) return Number(itsId(found[0], 'the number of a person'))
  if (found.length > 1) throw new BadInput(`There is more than one "${name}" in the workspace. Give the mail address: ${named(found.map((each) => each.email).filter(isText))}.`)
  throw new BadInput(`Nobody "${name}" is in the workspace. There is ${named(all.map(calledIn))}.`)
}
/** Who is there is asked for once, and only when something needs it. */
function once<T>(make: () => Promise<T>): () => Promise<T> {
  let made: Promise<T> | null = null
  return () => (made ??= make())
}
async function numbersOf(parts: Named, people: () => Promise<JsonObject[]>, values: readonly string[]): Promise<number[]> {
  const all: number[] = []
  for (const value of values) all.push(await personIn(parts, people, value))
  return [...new Set(all)]
}

// ── Texts ─────────────────────────────────────────────────────────────────────

const READ_NAME = String.raw`\[@?(?<name>(?:\\.|[^\]\\])*)\]\(#user_mention#(?<id>\d+)\)`
const textFrom = (task: JsonObject): string | null => {
  const text = isText(task.markdown_description) ? task.markdown_description : isText(task.description) ? task.description : null
  return text === null ? null : outsideOfCode(text, READ_NAME, ({ id, name }) => `[@${name ?? ''}](mention:${id})`).trimEnd()
}
/** ClickUp reads Markdown itself, but only by the rules. */
const asMeant = (text: string): string => meantMarkdown(text, LETTERS_ONLY)
/** The text of a task names nobody in a way that they hear of it. The words stay, and whoever reads the answer is told. */
function writtenText({ note }: Pick<FunctionParts, 'note'>, text: string): string {
  let names = false
  const written = withMentions(asMeant(text), (id, name) => { names = true; return `@${name || id}` })
  if (names) note('ClickUp tells nobody who is only named in the text of a task. Give them the task, or write a comment.')
  return written
}
/** ClickUp writes Markdown of its own, so only the letters and digits say whether it is the same text. */
const lettersOf = (text: Json | undefined): string => String(text ?? '').replaceAll(/\]\([^)\s]*\)/g, ']').replaceAll(/[^\p{L}\p{N}]+/gu, '').toLowerCase()
const isSameTextAs = (task: JsonObject, text: string): boolean => lettersOf(textFrom(task)) === lettersOf(text)
function titleOf(value: Json | undefined): string {
  const title = isText(value) ? value.trim() : ''
  if (title === '') throw new BadInput('"title" must not be empty.')
  return title
}
/** A comment names people, and they hear of it. */
async function piecesOf(parts: Named, text: string): Promise<JsonObject[]> {
  const [blocks, people] = [meantTree(text, LETTERS_ONLY), once(() => peopleOf(parts))]
  const numbers = new Map<string, number>()
  for (const id of namedIn(blocks)) numbers.set(id, await personIn(parts, people, id))
  const pieces = writeClickup(blocks, numbers)
  if (pieces.length === 0) throw new BadInput('"text" has no word in it.')
  return pieces
}

// ── Fields of the company ─────────────────────────────────────────────────────

const TYPES: Readonly<Record<string, FieldType>> = {
  short_text: 'text', text: 'text', url: 'text', email: 'text', phone: 'text', number: 'decimal', currency: 'decimal', manual_progress: 'decimal', date: 'date-time', checkbox: 'boolean', drop_down: 'choice', labels: 'choices', emoji: 'integer',
  // these say in words who or what is meant, and only ClickUp writes them
  users: 'text', tasks: 'text', list_relationship: 'text', location: 'text',
}
const ONLY_READ = new Set(['users', 'tasks', 'list_relationship', 'location'])
const optionsOf = (field: JsonObject): JsonObject[] => list(partOf(field.type_config, 'options'))
/** Labels have a "label", and the choices of a list a "name". */
const optionName = (option: JsonObject): string => String(option.label ?? option.name ?? '')

/** The list with the most tasks of each folder and each space, then the second one of each. So nobody's fields are missing because somebody else has many lists. */
function inTurn(all: readonly Listed[]): Listed[] {
  const seen = new Map<string, number>()
  return all.toSorted((a, b) => (b.tasks ?? 0) - (a.tasks ?? 0)).map((each) => {
    const at = `${each.space} ${each.folder}`
    const turn = seen.get(at) ?? 0
    seen.set(at, turn + 1)
    return { each, turn }
  }).toSorted((a, b) => a.turn - b.turn).map(({ each }) => each)
}
/** Every list has fields of its own. Those with one name and one type are one field here, with the numbers of all of them in `key`. */
export const FIELDS: FieldReader = {
  async of(kind, { ask }) {
    if (kind !== 'task') return null
    const parts = { ask: ask as FunctionParts['ask'] }
    const all = await allLists(parts, { archived: false })
    if (all.length === 0) throw new NotAllowed('The account of the connection sees no list.')
    const groups = new Map<string, JsonObject[]>()
    for (const { id } of inTurn(all).slice(0, MOST_LISTS)) for (const field of listOf((await get(parts, { path: '/list/{list}/field', values: { list: inAnswer(id, 'the number of a list') } }, { include_applied_objects: false })).value, 'fields')) {
      if (!isText(field.name) || idOf(field) === null) continue
      const key = `${String(field.type)} ${fieldNameOf(field.name)}`
      const same = groups.get(key) ?? []
      // a field of a space stands at each of its lists
      if (!same.some((each) => idOf(each) === idOf(field))) groups.set(key, [...same, field])
    }
    const taken = new Set<string>()
    const fields = [...groups.values()].map((same): RecordField => {
      const [first] = same as [JsonObject]
      const plain = fieldNameOf(String(first.name))
      // the same name for a text and for a choice: both are there, and the later one says what it holds
      const name = taken.has(plain) ? `${plain}_${String(first.type)}` : plain
      taken.add(name)
      const type = TYPES[String(first.type)] ?? 'other'
      const choices = [...new Set(same.flatMap(optionsOf).map(optionName))]
      return { name, key: same.map(idOf).join(' '), title: String(first.name), type, ...((type === 'choice' || type === 'choices') && { choices: choices.map((choice) => ({ value: choice, title: choice })) }), ...((type === 'other' || ONLY_READ.has(String(first.type))) && { isFixed: true as const }) }
    })
    return { kind: 'task', title: 'Task', fields }
  },
}
/** Which of the fields of a list is meant. */
const fieldAt = (there: readonly JsonObject[], { key, name, type }: RecordField): JsonObject | undefined =>
  there.find((field) => key!.split(' ').includes(String(idOf(field)))) ?? there.find((field) => isText(field.name) && fieldNameOf(field.name) === name && TYPES[String(field.type)] === type)
/** Only a field with a value has a "value". */
function valueIn(field: JsonObject | undefined): Json {
  const value = field?.value ?? null
  if (!field || value === null || value === '') return null
  switch (field.type) {
    case 'checkbox': return value === true || value === 'true'
    case 'date': return timeIn(value)
    case 'emoji': return Number(value)
    case 'number':
    case 'currency': return String(value)
    case 'manual_progress': return String(partOf(value, 'current') ?? value)
    // a choice is told by its place among the others, and in some answers by its number
    case 'drop_down': { const found = optionsOf(field).find((option) => option.id === value || Number(option.orderindex) === Number(value)); return found ? optionName(found) : null }
    case 'labels': return list<Json>(value).flatMap((id) => { const found = optionsOf(field).find((option) => option.id === (isObject(id) ? id.id : id)); return found ? [optionName(found)] : [] })
    case 'users': return list<JsonObject>(value).map(calledIn).join(', ')
    case 'tasks':
    case 'list_relationship': return list<JsonObject>(value).map((each) => nameIn(each) ?? idOf(each) ?? '').join(', ')
    case 'location': return (partOf(value, 'formatted_address') as string | null) ?? null
    default: return typeof value === 'string' ? value : JSON.stringify(value)
  }
}
const wantedFields = async ({ own, fields }: Pick<FunctionParts, 'own' | 'fields'>): Promise<RecordField[]> => (own.length === 0 ? [] : seenFields(await fields('task', own), own))
const moreFrom = (own: readonly RecordField[], task: JsonObject): JsonObject => Object.fromEntries(own.map((field) => [field.name, valueIn(fieldAt(list(task.custom_fields), field))]))

interface Written { field: RecordField; value: Json }
/** The values of "more" as somebody wrote them, held against the fields of all lists before anything else is asked. */
async function checkedMore({ input, fields }: Pick<FunctionParts, 'input' | 'fields'>, isNew: boolean): Promise<Written[]> {
  const more = isObject(input.more) ? input.more : {}
  const names = Object.keys(more)
  if (names.length === 0) return []
  const kind: RecordKind = await fields('task', names)
  const written = writtenFields(kind, more, { isNew })
  return names.map((name) => { const field = kind.fields.find((each) => each.name === name)!; return { field, value: written[field.key!]! } })
}
/** The same value as ClickUp wants it, for the list in which the task is. `value` null: it is emptied. */
function valueFor(at: string, there: readonly JsonObject[], { field, value }: Written): { id: string; data: JsonObject | null } {
  const found = fieldAt(there, field)
  if (!found) throw new BadInput(`The list "${at}" has no field "${field.name}".${there.length > 0 ? ` There is ${named(there.map(nameIn).filter(isText).map(fieldNameOf))}.` : ''}`)
  const option = (name: Json): string => {
    const same = optionsOf(found).find((each) => optionName(each) === name)
    if (!same) throw new BadInput(`"${field.name}" has no such choice in this list. There is ${named(optionsOf(found).map(optionName))}.`)
    return itsId(same, `the number of the choice "${name}"`)
  }
  const id = itsId(found, 'the number of the field')
  if (value === null || (Array.isArray(value) && value.length === 0)) return { id, data: null }
  switch (found.type) {
    case 'date': return { id, data: { value: Date.parse(String(value)), value_options: { time: true } } }
    case 'drop_down': return { id, data: { value: option(value) } }
    case 'labels': return { id, data: { value: list<Json>(value).map(option) } }
    case 'manual_progress': return { id, data: { value: { current: value } } }
    default: return { id, data: { value } }
  }
}
function isFilled({ field, value }: Written, task: JsonObject): boolean {
  const now = valueIn(fieldAt(list(task.custom_fields), field))
  if (value === null || (Array.isArray(value) && value.length === 0)) return now === null || (Array.isArray(now) && now.length === 0)
  if (now === null) return false
  if (Array.isArray(value)) return Array.isArray(now) && now.length === value.length && value.every((each) => now.includes(each))
  if (field.type === 'date-time') return Date.parse(String(now)) === Date.parse(String(value))
  return field.type === 'decimal' ? Number(now) === Number(value) : now === value
}

// ── A task in our words ───────────────────────────────────────────────────────

const PRIORITIES = ['urgent', 'high', 'normal', 'low'] as const
const priorityFor = (value: Json): Json => (value === null ? null : PRIORITIES.indexOf(value as (typeof PRIORITIES)[number]) + 1)
const priorityIn = (task: JsonObject): Json => partOf(task.priority, 'priority')
const personFrom = (person: JsonObject): JsonObject => ({ person: idOf(person), name: person.username ?? null, mail: person.email ?? null })
const isDoneIn = (state: Json | undefined): boolean => ['done', 'closed'].includes(String(partOf(state, 'type')))
const folderOf = (one: Json | undefined): JsonObject | null => (isObject(one) && one.hidden !== true ? one : null)
const tagNames = (task: JsonObject): string[] => list<JsonObject>(task.tags).map((tag) => nameIn(tag) ?? '')
const peopleOn = (task: JsonObject): number[] => list<JsonObject>(task.assignees).map((each) => Number(itsId(each, 'the number of a person')))
const changedAtOf = (task: JsonObject): string => {
  const at = timeIn(task.date_updated) ?? timeIn(task.date_created)
  if (at === null) throw new TypeError('ClickUp gave a task without a time.')
  return at
}
const taskFrom = (task: JsonObject): JsonObject => ({
  task: idOf(task), number: isText(task.custom_id) ? task.custom_id : null, title: task.name ?? '', text: textFrom(task), state: stateName(task.status), isDone: isDoneIn(task.status), list: idOf(task.list), listName: nameIn(task.list), folderName: nameIn(folderOf(task.folder)), people: list<JsonObject>(task.assignees).map(personFrom),
  tags: tagNames(task), priority: priorityIn(task), start: timeIn(task.start_date), due: timeIn(task.due_date), parent: task.parent ?? null, isArchived: task.archived === true, by: isObject(task.creator) ? idOf(task.creator) : null, byName: partOf(task.creator, 'username'), madeAt: timeIn(task.date_created)!, changedAt: changedAtOf(task), doneAt: timeIn(task.date_done) ?? timeIn(task.date_closed), link: task.url!,
})
const WITH_TEXT = { include_markdown_description: true } as const

// ── Finding ──────────────────────────────────────────────────────────────────

const find: AppFunction = async (parts) => {
  const { input, limit, note } = parts
  const own = await wantedFields(parts)
  if (input.isArchived === true && !isText(input.list)) throw new BadInput('"isArchived" needs a list beside it: only a list says which of its tasks are put away.')
  const at = isText(input.list) ? await listIn(parts, input.list) : null
  const person = isText(input.person) ? await personIn(parts, once(() => peopleOf(parts)), input.person) : null
  const words = isText(input.words) ? input.words.toLowerCase().split(/\s+/).filter((word) => word !== '') : []
  const [dueBefore, changedSince, madeSince] = [msOf(input.dueBefore), msOf(input.changedSince), msOf(input.madeSince)]
  const isWanted = (task: JsonObject): boolean => {
    if (at !== null && isElsewhere(parts, task)) throw elsewhere('list')
    const said = `${String(task.name ?? '')}\n${textFrom(task) ?? ''}\n${String(task.custom_id ?? '')}`.toLowerCase()
    return words.every((word) => said.includes(word)) && (typeof input.isDone !== 'boolean' || isDoneIn(task.status) === input.isDone)
  }
  const found = await tasksOf(parts, where(at), {
    ...WITH_TEXT, subtasks: input.withoutSubtasks !== true, include_closed: input.isDone !== false, ...(input.isArchived === true && { archived: true }), ...(isText(input.state) && { 'statuses[]': input.state.trim() }), ...(isText(input.tag) && { 'tags[]': input.tag.trim() }), 'assignees[]': person,
    // "greater than" and "less than", and the time itself counts for us
    due_date_lt: dueBefore === null ? null : dueBefore + 1, date_updated_gt: changedSince === null ? null : changedSince - 1, date_created_gt: madeSince === null ? null : madeSince - 1,
  }, { most: limit + 1, isWanted, onCut: () => note(`Only the newest ${MOST_PAGES * 100} tasks were read, because ClickUp has no search for words. Name a list, a state or a time.`) })
  return { tasks: found.slice(0, limit + 1).map((task) => ({ ...taskFrom(task), ...(own.length > 0 && { more: moreFrom(own, task) }) })) }
}

const itemsIn = (all: readonly JsonObject[]): JsonObject[] => all.flatMap((item) => [{ item: idOf(item), title: item.name ?? '', isDone: item.resolved === true, person: isObject(item.assignee) ? idOf(item.assignee) : null, personName: partOf(item.assignee, 'username') }, ...itemsIn(list<Json>(item.children).filter(isObject))])
const read: AppFunction = async (parts) => {
  const task = taskIn(parts)
  const own = await wantedFields(parts)
  const found = await taskAt(parts, task, { ...WITH_TEXT, include_subtasks: true })
  return {
    ...taskFrom(found), ...(own.length > 0 && { more: moreFrom(own, found) }),
    checklists: list<JsonObject>(found.checklists).map((each) => ({ checklist: idOf(each), title: each.name ?? '', items: itemsIn(list(each.items)) })),
    subtasks: list<JsonObject>(found.subtasks).map((each) => ({ task: idOf(each), title: each.name ?? '', state: stateName(each.status), isDone: isDoneIn(each.status) })),
    files: filesIn(found).map((file) => ({ file: idOf(file), name: file.title ?? '', type: file.mimetype ?? null, bytes: file.size === null || file.size === undefined ? null : Number(file.size), at: timeIn(file.date)! })),
  }
}
const filesIn = (task: JsonObject): JsonObject[] => listOf(task, 'attachments').filter((file) => file.deleted !== true)

const commentFrom = (comment: JsonObject): JsonObject => ({ comment: idOf(comment), by: isObject(comment.user) ? idOf(comment.user) : null, byName: partOf(comment.user, 'username'), text: Array.isArray(comment.comment) ? markdownOf(readClickup(comment.comment)) : String(comment.comment_text ?? ''), at: timeIn(comment.date)!, answers: Number(comment.reply_count ?? 0), isDone: comment.resolved === true })
/** "By default, the request returns the 25 most recent comments", and the next ones begin behind the last one. */
async function commentsOf(parts: Asks, task: string, { most = Number.POSITIVE_INFINITY, isWanted = () => true, isOver, onCut }: Paging & { isOver?(one: JsonObject): boolean } = {}): Promise<JsonObject[]> {
  const all = new Map<string | null, JsonObject>()
  let last: JsonObject | null = null
  for (let page = 1; ; page++) {
    const found = listOf((await get(parts, { path: '/task/{task}/comment', values: { task } }, last === null ? {} : { start: Number(inAnswer(last.date, 'the time of a comment')), start_id: itsId(last, 'the number of a comment') })).value, 'comments')
    for (const comment of found) if (isWanted(comment)) all.set(idOf(comment), comment)
    const end = found.at(-1)
    if (!end || (last && idOf(end) === idOf(last)) || all.size >= most || isOver?.(end)) return [...all.values()]
    if (page === MOST_COMMENT_PAGES) {
      onCut?.()
      return [...all.values()]
    }
    last = end
  }
}
const answersTo = async (parts: Asks, comment: string): Promise<JsonObject[]> => listOf((await get(parts, { path: '/comment/{comment}/reply', values: { comment } })).value, 'comments')
/** A comment of this task, for whoever answers it: what it stands at is nowhere in the answers to a comment. */
async function checkComment(parts: Asks, task: string, comment: string): Promise<void> {
  if ((await commentsOf(parts, task, { most: 1, isWanted: (one) => idOf(one) === comment })).length === 0) throw new BadInput(`The task has no comment with the number ${comment}. An answer to an answer goes to the comment itself.`)
}
const inTime = (all: readonly JsonObject[]): JsonObject[] => all.toSorted((a, b) => Number(a.date) - Number(b.date) || Number(a.id) - Number(b.id))
const readComments: AppFunction = async (parts) => {
  const { input, limit, note } = parts
  const [isNewestFirst, task] = [input.newestFirst === true, taskIn(parts)]
  const of = isText(input.answersTo) ? commentIn(input, 'answersTo') : null
  const id = taskId(await taskAt(parts, task))
  if (of !== null) await checkComment(parts, id, of)
  const all = inTime(of !== null ? await answersTo(parts, of) : await commentsOf(parts, id, { ...(isNewestFirst && { most: limit + 1 }), onCut: () => note('There are more comments than were read.') }))
  return { comments: (isNewestFirst ? all.toReversed() : all).slice(0, limit + 1).map(commentFrom) }
}

const readFile: AppFunction = async (parts) => {
  const { input, ask, keep } = parts
  const [task, number] = [taskIn(parts), fileIn(input)]
  const file = filesIn(await taskAt(parts, task)).find((each) => idOf(each) === number)
  if (!file) throw new BadInput('The task has no file with this number.')
  fits(Number(file.size ?? 0))
  const link = String(file.url)
  const at = FILE_HOSTS.find(([, pattern]) => pattern.test(link))?.[0]
  if (!at) throw new BadInput('This is a link to something at another place, and ClickUp has only the link.')
  const name = isText(file.title) ? file.title : number
  const { file: there } = await ask({ at, method: 'GET', path: '/' }, {}, { link, asFile: MOST_OF_A_FILE, goesOn: () => ({ name, ...(isText(file.mimetype) && { type: file.mimetype }) }) })
  return { file: number, name, content: keep(there!) }
}

const listLink = ({ settings }: Pick<FunctionParts, 'settings'>, id: string | null): string | null => filled`https://app.clickup.com/${settings.workspace}/v/li/${id}`
const findLists: AppFunction = async (parts) => {
  const { input, limit } = parts
  const wanted = isText(input.words) ? input.words.toLowerCase().split(/\s+/).filter((word) => word !== '') : []
  return { lists: (await allLists(parts)).filter((each) => wanted.every((word) => pathOf(each).toLowerCase().includes(word))).slice(0, limit + 1).map(({ id, name, folder, folderName, space, spaceName, about }) => ({ list: id, name, folder, folderName, space, spaceName, about, link: listLink(parts, id) })) }
}
const readList: AppFunction = async (parts) => {
  const { id, name, folder, space, states, raw } = await listHere(parts, parts.input.list)
  const [tags, people, fields] = [await tagsOf(parts, space), await peopleOf(parts), listOf((await get(parts, { path: '/list/{list}/field', values: { list: id } })).value, 'fields')]
  return {
    list: id, name, folder: folderOf(folder) && idOf(folder), folderName: nameIn(folderOf(folder)), space, spaceName: nameIn(raw.space) ?? '', about: isText(raw.content) ? raw.content : null, link: listLink(parts, id),
    states: states.map((each) => ({ name: stateName(each), isDone: isDoneIn(each) })), tags, people: people.map(personFrom), fields: fields.filter(({ name: called }) => isText(called)).map((field) => ({ field: fieldNameOf(String(field.name)), name: field.name!, choices: optionsOf(field).map(optionName) })),
  }
}

// ── What we make ──────────────────────────────────────────────────────────────

const numbersIn = (known: JsonObject | null): string[] => list<string>(partOf(known, 'before'))
const sinceAttempt = (run: FunctionParts['run']): number => Date.parse(attemptAt(run)) - CLOCKS_MS
/** The tasks with this title that our account has made since our attempt, in whichever list they are by now. */
async function newestMade(parts: Pick<FunctionParts, 'ask' | 'run' | 'me'>, title: string): Promise<JsonObject[]> {
  const me = await parts.me()
  return tasksOf(parts, where(null), { ...WITH_TEXT, subtasks: true, include_closed: true, date_created_gt: sinceAttempt(parts.run) }, { isWanted: (task) => task.name === title && idOf(task.creator) === me })
}
const timesIn = (input: JsonObject): JsonObject => Object.fromEntries((['due', 'start'] as const).flatMap((field) => (input[field] === undefined ? [] : input[field] === null ? [[`${field}_date`, null]] : [[`${field}_date`, msOf(input[field])], [`${field}_date_time`, true]])))

const makeTask: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  const [title, more] = [titleOf(input.title), await checkedMore(parts, true)]
  const at = await listHere(parts, input.list)
  const status = isText(input.state) ? stateIn(at, input.state) : null
  const assignees = await numbersOf(parts, once(() => peopleOf(parts)), textsIn(input.people))
  const tags = await tagsIn(parts, at.space, textsIn(input.tags))
  const parent = isText(input.parent) ? await taskAt(parts, taskIn(parts, 'parent')) : null
  if (parent && idOf(parent.list) !== at.id) throw new BadInput(`A subtask is in the list of its task. That one is in ${filled`"${nameIn(parent.list)}"` ?? 'another one'}.`)
  const there = more.length > 0 ? listOf((await get(parts, { path: '/list/{list}/field', values: { list: at.id } })).value, 'fields') : []
  const custom_fields = more.map((each) => valueFor(at.name, there, each)).flatMap(({ id, data }) => (data ? [{ id, ...data }] : []))
  const text = isText(input.text) ? writtenText(parts, input.text) : null
  await writeDown({ before: (await newestMade(parts, title)).map(idOf) })
  const made = await send(parts, 'POST', { path: '/list/{list}/task', values: { list: at.id } }, {
    name: title, ...(text !== null && { markdown_content: text }), ...(status !== null && { status }), ...(assignees.length > 0 && { assignees }), ...(tags.length > 0 && { tags }), ...(isText(input.priority) && { priority: priorityFor(input.priority) }), ...timesIn(input), ...(parent && { parent: taskId(parent) }), ...(custom_fields.length > 0 && { custom_fields }),
  })
  return { task: idOf(made), link: made.url! }
}
const madeTask: AppFunction = async (parts) => {
  const { input, known } = parts
  const [title, before] = [titleOf(input.title), new Set(numbersIn(known))]
  const text = isText(input.text) ? withMentions(asMeant(input.text), (id, name) => `@${name || id}`) : ''
  return { found: (await newestMade(parts, title)).filter((task) => !before.has(idOf(task) ?? '') && isSameTextAs(task, text)).map((task) => ({ task: idOf(task), link: task.url! })) }
}

/** The task right before a change. Whoever has read an older one does not write over what somebody else did since. */
async function taskNow(parts: Pick<FunctionParts, 'input' | 'ask' | 'settings' | 'run'>, query: Query = {}): Promise<JsonObject> {
  const found = await taskAt(parts, taskIn(parts), query)
  if (isText(parts.run.version) && Date.parse(changedAtOf(found)) !== Date.parse(parts.run.version)) throw new ChangedThere('Somebody has changed this task since it was read. Read it again.')
  return found
}
/** People as they shall be: all of them, or some more and some fewer. */
interface Wanted { all: number[] | null; more: number[]; fewer: number[] }
const without = (input: JsonObject, name: string): boolean => name === 'task' || input[name] === undefined || (['addPeople', 'removePeople'].includes(name) && textsIn(input[name]).length === 0)
async function wantedPeople(parts: Named & Pick<FunctionParts, 'input'>): Promise<Wanted | null> {
  const { input } = parts
  if (['people', 'addPeople', 'removePeople'].every((name) => without(input, name))) return null
  if (input.people !== undefined && ['addPeople', 'removePeople'].some((name) => !without(input, name))) throw new BadInput('Give "people", or "addPeople" and "removePeople", and not both.')
  const people = once(() => peopleOf(parts))
  return { all: input.people === undefined ? null : await numbersOf(parts, people, textsIn(input.people)), more: await numbersOf(parts, people, textsIn(input.addPeople)), fewer: await numbersOf(parts, people, textsIn(input.removePeople)) }
}
const isAs = ({ all, more, fewer }: Wanted, there: readonly number[]): boolean => (all === null || (all.length === there.length && all.every((one) => there.includes(one)))) && more.every((one) => there.includes(one)) && !fewer.some((one) => there.includes(one))

const changeTask: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  if (Object.keys(input).every((name) => without(input, name))) throw new BadInput('Say what to change: nothing here does.')
  if (isText(input.addText) && input.text !== undefined) throw new BadInput('Give "text" or "addText", and not both.')
  const title = input.title === undefined ? null : titleOf(input.title)
  const before = await taskNow(parts, WITH_TEXT)
  const status = isText(input.state) ? stateIn(await listAt(parts, itsId(before.list, 'the list of the task')), input.state) : null
  const people = await wantedPeople(parts)
  const there = peopleOn(before)
  const old = isText(before.markdown_description) ? before.markdown_description.trimEnd() : ''
  const text = isText(input.addText) ? `${old}\n\n${writtenText(parts, input.addText)}`.trimStart() : input.text === undefined ? null : writtenText(parts, String(input.text ?? '')).trim()
  await writeDown({ changedAt: changedAtOf(before) })
  await send(parts, 'PUT', { path: '/task/{task}', values: { task: taskId(before) } }, {
    // "To clear the task description, include Description with " ""
    ...(title !== null && { name: title }), ...(text !== null && (text === '' ? { description: ' ' } : { markdown_content: text })), ...(status !== null && { status }), ...(input.priority !== undefined && { priority: priorityFor(input.priority) }), ...timesIn(input), ...(typeof input.isArchived === 'boolean' && { archived: input.isArchived }),
    ...(people && { assignees: { add: [...(people.all ?? []), ...people.more].filter((one) => !there.includes(one)), rem: [...(people.all ? there.filter((one) => !people.all!.includes(one)) : []), ...people.fewer].filter((one) => there.includes(one)) } }),
  })
  return { task: idOf(before) }
}
const changedTask: AppFunction = async (parts) => {
  const { input, known } = parts
  const there = await taskAt(parts, taskIn(parts), WITH_TEXT)
  const people = await wantedPeople(parts)
  const said = (field: 'text' | 'addText'): string => lettersOf(withMentions(asMeant(String(input[field] ?? '')), (id, name) => `@${name || id}`))
  const isSameTime = (field: 'due' | 'start'): boolean => { const now = timeIn(there[`${field}_date`]); return input[field] === undefined || (input[field] === null ? now === null : now !== null && Date.parse(now) === msOf(input[field])) }
  const isThere = changedAtOf(there) !== partOf(known, 'changedAt') && (input.title === undefined || there.name === titleOf(input.title)) && (input.text === undefined || lettersOf(textFrom(there)) === said('text')) && (!isText(input.addText) || lettersOf(textFrom(there)).endsWith(said('addText')))
    && (!isText(input.state) || isLike(stateName(there.status), input.state)) && (input.priority === undefined || priorityIn(there) === input.priority) && isSameTime('due') && isSameTime('start') && (typeof input.isArchived !== 'boolean' || (there.archived === true) === input.isArchived) && (!people || isAs(people, peopleOn(there)))
  return { found: isThere ? [{ task: idOf(there) }] : [] }
}

const moveTask: AppFunction = async (parts) => {
  const { input, note, writeDown } = parts
  taskIn(parts)
  const to = await listHere(parts, input.list)
  const wanted = isText(input.state) ? stateIn(to, input.state) : null
  const before = await taskNow(parts)
  if (isText(before.parent)) throw new BadInput('This is a subtask, and it stays in the list of its task. Move that one.')
  const [state, from] = [stateName(before.status), idOf(before.list)]
  const was = { task: taskId(before), listBefore: from, stateBefore: state }
  const isKnown = to.states.some((each) => isLike(stateName(each), state))
  if (wanted === null && !isKnown) throw new BadInput(`The list "${to.name}" has no state "${state}". Say in "state" which one the task gets: ${named(to.states.map(stateName))}.`)
  if (from === to.id) {
    if (wanted !== null && !isLike(wanted, state)) throw new BadInput('The task is in this list already. The action that changes a task gives it another state.')
    return was
  }
  const filled = list<JsonObject>(before.custom_fields).filter((field) => valueIn(field) !== null)
  const kept = filled.length > 0 ? listOf((await get(parts, { path: '/list/{list}/field', values: { list: to.id } })).value, 'fields').map(idOf) : []
  const lost = filled.filter((field) => !kept.includes(idOf(field)))
  if (lost.length > 0) note(`The new list does not have these own fields of the task, and their values are gone: ${named(lost.map((field) => nameIn(field) ?? 'one without a name'))}.`)
  await writeDown({ was })
  await send(parts, 'PUT', { of: 'workspace', path: '/tasks/{task}/home_list/{list}', values: { task: was.task, list: to.id } }, wanted === null || isLike(wanted, state) ? {} : { status_mappings: [{ source_status: state, destination_status: wanted }] })
  return was
}
const movedTask: AppFunction = async (parts) => {
  const { input, known } = parts
  const to = await listIn(parts, input.list)
  const there = await taskAt(parts, taskIn(parts))
  return { found: idOf(there.list) === to && (!isText(input.state) || isLike(stateName(there.status), input.state)) && isObject(known?.was) ? [known.was] : [] }
}

/** ClickUp takes one field with each request, and two requests could stop in between. */
async function oneField(parts: Pick<FunctionParts, 'input' | 'fields'>): Promise<Written> {
  const [first, ...others] = await checkedMore(parts, false)
  if (!first) throw new BadInput('Say in "more" which field gets a value.')
  if (others.length > 0) throw new BadInput('ClickUp takes one own field at a time. Fill in the others with steps of their own.')
  return first
}
const fillIn: AppFunction = async (parts) => {
  const [field, before] = [await oneField(parts), await taskNow(parts)]
  const { id, data } = valueFor(nameIn(before.list) ?? '', list(before.custom_fields), field)
  const at = { path: '/task/{task}/field/{field}', values: { task: taskId(before), field: id } }
  if (data) await parts.ask({ method: 'POST', path: at.path, body: '${input.data}' }, { ...at.values, data })
  else await remove(parts, at)
  return { task: idOf(before) }
}
const filledIn: AppFunction = async (parts) => {
  const [field, there] = [await oneField(parts), await taskAt(parts, taskIn(parts))]
  return { found: isFilled(field, there) ? [{ task: idOf(there) }] : [] }
}

const TAGGED = { path: '/task/{task}/tag/{tag}' } as const
const hasTag = (task: JsonObject, name: string): boolean => tagNames(task).some((each) => isLike(each, name))
const addTag: AppFunction = async (parts) => {
  const name = String(parts.input.tag).trim()
  const before = await taskNow(parts)
  // taking it away again would take away what was there before
  if (hasTag(before, name)) throw new BadInput(`The task has the tag "${name}" already.`)
  const [tag] = await tagsIn(parts, itsId(before.space, 'the space of the task'), [name])
  await parts.ask({ method: 'POST', path: TAGGED.path }, { task: taskId(before), tag: tag! })
  return { task: idOf(before), tag: tag! }
}
const removeTag: AppFunction = async (parts) => {
  const name = String(parts.input.tag).trim()
  const before = await taskNow(parts)
  const tag = tagNames(before).find((each) => isLike(each, name))
  if (tag === undefined) throw new BadInput(`The task has no tag "${name}".`)
  await remove(parts, { ...TAGGED, values: { task: taskId(before), tag } })
  return { task: idOf(before), tag }
}
const tagged = (isOn: boolean): AppFunction => async (parts) => {
  const [name, there] = [String(parts.input.tag).trim(), await taskAt(parts, taskIn(parts))]
  return { found: hasTag(there, name) === isOn ? [{ task: idOf(there), tag: tagNames(there).find((each) => isLike(each, name)) ?? name }] : [] }
}

const deleteTask: AppFunction = async (parts) => {
  const before = await taskNow(parts)
  await remove(parts, { path: '/task/{task}', values: { task: taskId(before) } })
  return {}
}
/** Whether something is not there any more. */
async function isGone(ask: () => Promise<unknown>): Promise<Json> {
  try {
    await ask()
    return { found: [] }
  } catch (error) {
    if (isNotThere(error)) return { found: [{}] }
    throw error
  }
}

/** The comments that our account has written since our attempt, with the same words: at the task, or as answers to one. */
async function sameComments(parts: Pick<FunctionParts, 'ask' | 'me' | 'run'>, { task, answerTo, comment }: Comment): Promise<string[]> {
  const [me, since] = [await parts.me(), sinceAttempt(parts.run)]
  const all = answerTo === null ? await commentsOf(parts, task, { isOver: (one) => Number(one.date) < since }) : await answersTo(parts, answerTo)
  return all.filter((one) => Number(one.date) >= since && idOf(one.user) === me && lettersIn(one.comment) === lettersIn(comment)).map((one) => itsId(one, 'the number of a comment'))
}
interface Comment { task: string; answerTo: string | null; comment: JsonObject[] }
async function commentFor(parts: Named & Pick<FunctionParts, 'input'>): Promise<Comment> {
  const answerTo = isText(parts.input.answerTo) ? commentIn(parts.input, 'answerTo') : null
  const found = await taskAt(parts, taskIn(parts))
  return { task: taskId(found), answerTo, comment: await piecesOf(parts, String(parts.input.text)) }
}
const writeComment: AppFunction = async (parts) => {
  const made = await commentFor(parts)
  const { task, answerTo, comment } = made
  if (answerTo !== null) await checkComment(parts, task, answerTo)
  await parts.writeDown({ before: await sameComments(parts, made) })
  return { task, comment: idOf(await send(parts, 'POST', answerTo === null ? { path: '/task/{task}/comment', values: { task } } : { path: '/comment/{comment}/reply', values: { comment: answerTo } }, { comment, notify_all: false })) }
}
const commented: AppFunction = async (parts) => {
  const [made, before] = [await commentFor(parts), new Set(numbersIn(parts.known))]
  return { found: (await sameComments(parts, made)).filter((id) => !before.has(id)).map((comment) => ({ task: made.task, comment })) }
}
const deleteComment: AppFunction = async (parts) => {
  const comment = commentIn(parts.input)
  const task = taskId(await taskAt(parts, taskIn(parts)))
  // it can be an answer too, and those stand only below their comment
  const [answered, seen]: [JsonObject[], JsonObject[]] = [[], []]
  await commentsOf(parts, task, { most: 1, isWanted: (one) => { if (Number(one.reply_count) > 0) answered.push(one); if (idOf(one) === comment) seen.push(one); return idOf(one) === comment } })
  for (const above of seen.length > 0 ? [] : answered) if ((await answersTo(parts, itsId(above, 'the number of a comment'))).some((one) => idOf(one) === comment)) { seen.push({}); break }
  if (seen.length === 0) throw new BadInput(`The task has no comment with the number ${comment}.`)
  await remove(parts, { path: '/comment/{comment}', values: { comment } })
  return {}
}

// ── Files ────

const addFile: AppFunction = async (parts) => {
  const { input, ask, file, writeDown } = parts
  const before = await taskAt(parts, taskIn(parts))
  file(input.file)
  await writeDown({ before: filesIn(before).map(idOf) })
  const made = one(await ask({ method: 'POST', path: '/task/{task}/attachment', as: 'multipart', body: { attachment: { file: '${input.file}' } } }, { task: taskId(before), file: input.file! }))
  return { task: idOf(before), file: idOf(made) }
}
const addedFile: AppFunction = async (parts) => {
  const { input, known, file } = parts
  const [there, before, { name, size }] = [await taskAt(parts, taskIn(parts)), new Set(numbersIn(known)), file(input.file)]
  return { found: filesIn(there).filter((each) => !before.has(idOf(each) ?? '') && Number(each.size) === size && lettersOf(each.title) === lettersOf(name)).map((each) => ({ task: idOf(there), file: idOf(each) })) }
}
const removeFile: AppFunction = async (parts) => {
  const [task, file] = [taskIn(parts), fileIn(parts.input)]
  if (!filesIn(await taskAt(parts, task)).some((each) => idOf(each) === file)) throw new BadInput('The task has no file with this number.')
  await remove(parts, { of: 'workspace', path: '/attachments/{file}', values: { file } })
  return {}
}
/** Without the task there is no file either. */
const removedFile: AppFunction = async (parts) => {
  const file = fileIn(parts.input)
  let isThere = true
  const gone = await isGone(async () => { isThere = filesIn(await taskAt(parts, taskIn(parts))).some((each) => idOf(each) === file) })
  return isThere ? gone : { found: [{}] }
}

// ── What is new ──────────────────────────────────────────────────────────────

const isBetween = (at: Json | undefined, { since, until }: FunctionParts['run']): boolean => Number(at) >= Date.parse(since!) && Number(at) <= Date.parse(until!)
/** The tasks that somebody has made or touched in this time, the oldest first. */
async function newestIn(parts: FunctionParts, field: 'date_created' | 'date_updated'): Promise<JsonObject[]> {
  const { input, run } = parts
  const at = isText(input.list) ? await listIn(parts, input.list) : null
  // what somebody touches in between is told the next time, so the end is not asked for
  const all = await tasksOf(parts, where(at), { ...WITH_TEXT, order_by: field === 'date_created' ? 'created' : 'updated', subtasks: true, include_closed: true, [`${field}_gt`]: Date.parse(run.since!) - 1 }, { isWanted: (task) => { if (isElsewhere(parts, task)) throw elsewhere('list'); return true }, onCut: () => { throw new BadInput(`More than ${MOST_PAGES * 100} tasks have changed at once. Name a list.`) } })
  return all.toSorted((a, b) => Number(a[field]) - Number(b[field]))
}
const newTasks: AppFunction = async (parts) => {
  const me = parts.input.alsoOwn === true ? null : await parts.me()
  return { tasks: (await newestIn(parts, 'date_created')).filter((task) => isBetween(task.date_created, parts.run) && isOther(task.creator, me)).map(taskFrom) }
}
const changedTasks: AppFunction = async (parts) => ({
  changes: (await newestIn(parts, 'date_updated')).filter((task) => isBetween(task.date_updated, parts.run) && Number(task.date_updated) - Number(task.date_created) > MAKING_MS).map((task) => ({ ...taskFrom(task), change: filled`${idOf(task)}-${task.date_updated}` })),
})
const movedTasks: AppFunction = async (parts) => {
  const { input, run } = parts
  const tasks = await newestIn(parts, 'date_updated')
  const moves: JsonObject[] = []
  for (let from = 0; from < tasks.length; from += PER_ASK) {
    const some = tasks.slice(from, from + PER_ASK)
    const times = one(await parts.ask({ method: 'GET', path: '/task/bulk_time_in_status/task_ids', query: { task_ids: '${input.tasks}' } }, { tasks: some.map(taskId) }))
    for (const task of some) {
      const now = partOf(times[taskId(task)], 'current_status')
      const [state, since] = [stateName(now), partOf(partOf(now, 'total_time'), 'since')]
      if (since === null || !isBetween(since, run) || Number(since) - Number(task.date_created) <= MAKING_MS || (isText(input.state) && !isLike(state, input.state))) continue
      moves.push({ task: idOf(task), number: isText(task.custom_id) ? task.custom_id : null, title: task.name ?? '', state, isDone: isDoneIn(task.status), list: idOf(task.list), listName: nameIn(task.list), move: `${taskId(task)}-${String(since)}`, at: timeIn(since)!, link: task.url! })
    }
  }
  return { moves: moves.toSorted((a, b) => String(a.at).localeCompare(String(b.at))) }
}
const newComments: AppFunction = async (parts) => {
  const { input, run } = parts
  const me = input.alsoOwn === true ? null : await parts.me()
  const tasks = isText(input.task) ? [await taskAt(parts, taskIn(parts))] : await newestIn(parts, 'date_updated')
  const since = Date.parse(run.since!)
  const all: Array<{ comment: JsonObject; task: JsonObject }> = []
  for (const task of tasks) {
    const found = await commentsOf(parts, taskId(task), { isOver: (one) => Number(one.date) < since, isWanted: (one) => isBetween(one.date, run) && isOther(one.user, me) })
    all.push(...found.map((comment) => ({ comment, task })))
  }
  return { comments: all.toSorted((a, b) => Number(a.comment.date) - Number(b.comment.date)).map(({ comment, task }) => { const { answers: _, isDone: __, ...told } = commentFrom(comment); return { task: idOf(task), title: task.name ?? '', ...told, link: task.url! } }) }
}

/** What a company has set up. Every list has states of its own, and the tags are those of its space. */
export const CHOICES: ChoicesOf = {
  async list(parts) {
    const all = await allLists(parts)
    const isOnly = (wanted: Listed, name: (each: Listed) => string) => all.filter((each) => isLike(name(each), name(wanted))).length === 1
    // where two have one name, the space and the folder stand before it
    const valueOf = (each: Listed) => (isOnly(each, ({ name }) => name) && !NUMBER.test(each.name) && !each.name.includes('/') ? each.name : isOnly(each, pathOf) ? pathOf(each) : inAnswer(each.id, 'the number of a list'))
    return all.map((each) => ({ value: valueOf(each), title: each.name, about: [each.spaceName, ...(each.folderName === null ? [] : [each.folderName])].join(' / ') }))
  },
  state: async (parts) => eachOnce((await listHere(parts, withinOne(parts, 'list'))).states.map((each) => ({ name: stateName(each) }))),
  tag: async (parts) => eachOnce((await tagsOf(parts, (await listHere(parts, withinOne(parts, 'list'))).space)).map((name) => ({ name }))),
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-tasks': find, 'read-task': read, 'read-comments': readComments, 'read-file': readFile, 'find-lists': findLists, 'read-list': readList,
  'make-task': makeTask, 'made-task': madeTask, 'change-task': changeTask, 'changed-task': changedTask, 'move-task': moveTask, 'moved-task': movedTask, 'fill-in-field': fillIn, 'filled-in': filledIn, 'add-tag': addTag, 'added-tag': tagged(true), 'remove-tag': removeTag, 'removed-tag': tagged(false),
  'delete-task': deleteTask, 'gone-task': (parts) => isGone(() => taskAt(parts, taskIn(parts))), 'write-comment': writeComment, commented, 'delete-comment': deleteComment, 'gone-comment': (parts) => isGone(() => answersTo(parts, commentIn(parts.input))),
  'add-file': addFile, 'added-file': addedFile, 'remove-file': removeFile, 'removed-file': removedFile,
  'new-tasks': newTasks, 'changed-tasks': changedTasks, 'moved-tasks': movedTasks, 'new-comments': newComments,
}
