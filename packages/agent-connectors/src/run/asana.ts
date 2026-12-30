/**
 * Asana: tasks, their comments and files, the projects with their sections and fields, and how a change of ours is found again.
 *
 * - The API: https://developers.asana.com/reference/rest-api-reference
 * - Texts: https://developers.asana.com/docs/rich-text
 * - What a story says: https://developers.asana.com/reference/stories
 *
 * Asana knows no key against repeats. What is there already with the same words is written down before something new is made, and so only a newer one
 * is taken for ours. It takes no version of a task: it is read right before a change. The search needs a paid plan and is behind by up to a minute, so
 * a list of a project, of a section or of somebody is asked for wherever that will do.
 */
import { BadInput, ChangedThere, NotAllowed } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import { fieldNameOf } from '../names.ts'
import { type ChoicesOf, eachOnce, MOST_CHOICES, nameOrNumber, withinOne } from './choices.ts'
import { attemptAt, CLOCKS_MS, isNotThere, isText } from './common.ts'
import { type FieldType, type RecordField, type RecordKind, seenFields, writtenFields } from './fields.ts'
import type { AppFunction, AskedAnswer, AskHow, FieldReader, FunctionParts } from './index.ts'
import { decoded, withMentions } from './mentions.ts'
import { readAsana, writeAsana } from './texts/asana.ts'
import { wayOf } from './texts/way.ts'

type Asks = Pick<FunctionParts, 'ask'>

/** "The value must be between 1 and 100." */
const PAGE = 100
const MOST_PAGES = 100
const MOST_OF_A_TITLE = 1_024
/** Asana takes files of up to 100 MB. */
const MOST_BYTES = 50_000_000
const list = <T>(value: Json | undefined): T[] => (Array.isArray(value) ? (value as T[]) : [])
const textsIn = (value: Json | undefined): string[] => list<string>(value).filter(isText).map((one) => one.trim())
const partOf = (one: Json | undefined, field: string): Json => (isObject(one) ? (one[field] ?? null) : null)
const gidOf = (one: Json | undefined): string | null => (isObject(one) && isText(one.gid) ? one.gid : null)
const nameIn = (one: Json | undefined): string | null => (isObject(one) && isText(one.name) ? one.name : null)
const named = (names: readonly string[]): string => names.slice(0, 30).map((one) => `"${one}"`).join(', ') + (names.length > 30 ? ` and ${names.length - 30} more` : '')
const isLike = (one: string | null, name: string): boolean => one !== null && one.trim().toLowerCase() === name.trim().toLowerCase()

// ── Asking ────────────────────────────────────────────────────────────────────

/** The workspace of the connection, in a question or a body. Only its settings know the number. */
const WORKSPACE = { of: 'the connection' } as const
const WRITTEN = '${settings.workspace}'
type Values = Readonly<Record<string, Json | typeof WORKSPACE | undefined>>
/** `at: 'workspace'`: below the address of the workspace that the connection belongs to. */
interface Place { path: string; at?: string; values?: JsonObject }

function get({ ask }: Asks, { path, at, values = {} }: Place, query: Values = {}, how?: AskHow): Promise<AskedAnswer> {
  const given = Object.entries(query).filter(([, value]) => value !== undefined && value !== null)
  // what somebody wrote goes in as a value, and never as a part of the request
  return ask({ method: 'GET', path, ...(at && { at }), query: Object.fromEntries(given.map(([name, value], index) => [name, value === WORKSPACE ? WRITTEN : `\${input.q${index}}`])) }, { ...values, ...Object.fromEntries(given.flatMap(([, value], index) => (value === WORKSPACE ? [] : [[`q${index}`, value as Json]]))) }, how)
}
/** What a change sends stands in "data". It goes once: whoever did not hear the answer looks for it. */
const send = async ({ ask }: Asks, method: 'POST' | 'PUT', path: string, values: JsonObject, data: JsonObject): Promise<JsonObject> => one(await ask({ method, path, body: { data: '${input.data}' } }, { ...values, data }))
const remove = async ({ ask }: Asks, path: string, values: JsonObject): Promise<void> => void (await ask({ method: 'DELETE', path }, values))
function one({ value }: AskedAnswer): JsonObject {
  const data = partOf(value, 'data')
  if (!isObject(data)) throw new TypeError('Asana gave no "data".')
  return data
}
function many({ value }: AskedAnswer): JsonObject[] {
  const data = partOf(value, 'data')
  if (!Array.isArray(data)) throw new TypeError('Asana gave no list.')
  return data as JsonObject[]
}
interface Paging {
  most?: number
  /** Which entries count. */
  isWanted?(one: JsonObject): boolean
  /** Not everything was read. */
  onCut?(): void
}
async function pagesOf(parts: Asks, place: Place, query: Values, { most = Number.POSITIVE_INFINITY, isWanted = () => true, onCut }: Paging = {}): Promise<JsonObject[]> {
  const all: JsonObject[] = []
  let offset: Json = null
  for (let page = 1; ; page++) {
    const answer = await get(parts, place, { ...query, limit: PAGE, offset })
    all.push(...many(answer).filter(isWanted))
    const next: Json = partOf(partOf(answer.value, 'next_page'), 'offset')
    if (next === null || next === offset || all.length >= most) return all
    if (page === MOST_PAGES) {
      onCut?.()
      return all
    }
    offset = next
  }
}
const ownNumber = async (parts: Asks): Promise<string> => gidOf(one(await get(parts, { path: '/users/me' }, { opt_fields: 'name' })))!

// ── Texts ─────────────────────────────────────────────────────────────────────

const BLOCK_END = /(?:<\/(?:h[12]|ul|ol|table|blockquote|pre|object)>|<hr\s*\/>)\s*$/
/** Asana writes the name of whoever is named itself, and wants only the number back. */
const asSent = (html: string): string => html.replaceAll(/<a\b[^<>]*\bdata-asana-gid="(\d+)"[^<>]*>[^<]*<\/a>/g, (all: string, gid: string) => (all.includes('data-asana-dynamic="false"') ? all : `<a data-asana-gid="${gid}"/>`))
const insideOf = (html: string): string => html.replace(/^\s*<body[^>]*>/, '').replace(/<\/body>\s*$/, '')
const wayWith = (isTask: boolean) => wayOf<string>({
  parsed: (value) => readAsana(value as string | null),
  write: (blocks, parts) => writeAsana(blocks, { isTask, ...(parts && { parts }) }),
  joined(before, added) {
    const there = isText(before) ? asSent(insideOf(before)).trimEnd() : ''
    return `<body>${there}${there === '' || BLOCK_END.test(there) ? '' : '\n\n'}${insideOf(String(added))}</body>`
  },
})
/** Headings, tables and pictures stand only in the text of a task. */
const OF_TASK = wayWith(true)
const OF_COMMENT = wayWith(false)

const SIGNS: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
/** What people read in a text, without the names of others, which only Asana writes. */
const wordsOf = (html: Json | undefined): string =>
  String(html ?? '').replaceAll(/<a\b[^>]*data-asana-gid[^>]*?(?:\/>|>[^<]*<\/a>)/g, ' ').replaceAll(/<[^>]*>/g, ' ').replaceAll(/&(#x?[0-9a-f]+|\w+);/gi, (all, name: string) => (name.startsWith('#') ? String.fromCodePoint(Number(name.slice(1).replace(/^x/i, '0x')) || 32) : (SIGNS[name] ?? all)))
/** The same words, whichever tags Asana keeps them in. */
const lettersOf = (html: Json | undefined): string => wordsOf(html).replaceAll(/[^\p{L}\p{N}]+/gu, '').toLowerCase()

// ── Names ─────────────────────────────────────────────────────────────────────

const GID = /^\d{1,30}$/
const PAGE_OF = {
  task: [/^https:\/\/app\.asana\.com\/1\/[^?#]*\/(?:task|item)\/(\d+)/, /^https:\/\/app\.asana\.com\/0\/(?:inbox\/|search\/|home\/)?\d+\/(\d+)/],
  project: [/^https:\/\/app\.asana\.com\/1\/\d+\/project\/(\d+)/, /^https:\/\/app\.asana\.com\/0\/(\d+)/],
}
/** A number, also out of the address of its page. */
function gidAt(value: Json | undefined, kind: keyof typeof PAGE_OF): string | null {
  const given = isText(value) ? value.trim() : ''
  return GID.test(given) ? given : (PAGE_OF[kind].map((pattern) => pattern.exec(given)?.[1]).find((found) => found !== undefined) ?? null)
}
function numberIn(input: JsonObject, field: string, what = 'the number of a task, or the address of its page'): string {
  const found = field === 'task' || field === 'parent' ? gidAt(input[field], 'task') : isText(input[field]) && GID.test(input[field].trim()) ? input[field].trim() : null
  if (found === null) throw new BadInput(`"${field}" has to be ${what}, such as 1209000000000037.`)
  return found
}

/** What Asana suggests for some letters. It is quick, knows what is new at once, and gives no more than a hundred. */
const suggested = async (parts: Asks, kind: 'user' | 'project' | 'tag', words: string, fields = 'name', count = PAGE): Promise<JsonObject[]> =>
  many(await get(parts, { at: 'workspace', path: '/typeahead' }, { resource_type: kind, query: words, count, opt_fields: fields }))
function theOne(found: readonly JsonObject[], name: string, { what, isMail = false, see }: { what: string; isMail?: boolean; see: string }): string {
  const same = found.filter((each) => isLike(isMail ? (each.email as string | null) : nameIn(each), name))
  if (same.length === 1) return gidOf(same[0])!
  if (same.length > 1) throw new BadInput(`There is more than one ${what} "${name}". Give the number of one: ${same.slice(0, 10).map((each) => gidOf(each)).join(', ')}.`)
  const near = isMail ? [] : found.flatMap((each) => nameIn(each) ?? []).slice(0, 10)
  throw new BadInput(`Asana shows no ${what} "${name}" here.${near.length > 0 ? ` There is ${named(near)}.` : ''} ${see}`)
}
/** A number, a mail address, a name, or "me". */
async function personIn(parts: Asks, value: Json | undefined): Promise<string> {
  const name = String(value).trim().replace(/^@/, '')
  if (GID.test(name)) return name
  if (name === 'me') return ownNumber(parts)
  const isMail = name.includes('@')
  return theOne(await suggested(parts, 'user', name, isMail ? 'name,email' : 'name'), name, { what: isMail ? 'person with the mail address' : 'person', isMail, see: 'The action that finds people shows who is there.' })
}
const projectIn = async (parts: Asks, value: Json | undefined): Promise<string> =>
  gidAt(value, 'project') ?? theOne(await suggested(parts, 'project', String(value).trim()), String(value), { what: 'project', see: 'The action that finds projects shows their names.' })
const tagIn = async (parts: Asks, value: Json | undefined): Promise<string> => {
  const name = String(value).trim()
  return GID.test(name) ? name : theOne(await suggested(parts, 'tag', name), name, { what: 'tag', see: 'Somebody has to make a tag in Asana first.' })
}
const sectionsOf = (parts: Asks, project: string): Promise<JsonObject[]> => pagesOf(parts, { path: '/projects/{project}/sections', values: { project } }, { opt_fields: 'name' })
async function sectionIn(parts: Asks, value: Json | undefined, project: string): Promise<{ gid: string; name: string }> {
  const [name, all] = [String(value).trim(), await sectionsOf(parts, project)]
  const found = all.find((each) => gidOf(each) === name) ?? all.find((each) => isLike(nameIn(each), name))
  if (!found) throw new BadInput(`This project has no section "${name}". There is ${named(all.map((each) => nameIn(each) ?? ''))}.`)
  return { gid: gidOf(found)!, name: nameIn(found)! }
}

/** A text in our words, and whom it names. Each of them is looked up, because only their number stands in a text of Asana. */
async function withPeople(parts: Asks, text: string): Promise<{ text: string; people: string[] }> {
  const people = new Map<string, string>()
  withMentions(text, (id) => (people.set(id, id), ''))
  for (const id of people.keys()) people.set(id, await personIn(parts, id))
  return { text: withMentions(text, (id, name) => `[@${name.replaceAll(/[[\]\\]/g, '\\$&')}](mention:${people.get(id)!})`), people: [...new Set(people.values())] }
}

// ── Fields of the company ─────────────────────────────────────────────────────

const FIELD = ['name', 'type', 'precision', 'is_value_read_only', 'enum_options.name', 'enum_options.enabled']
const VALUE = [...FIELD, 'text_value', 'number_value', 'enum_value.name', 'multi_enum_values.name', 'people_value.name', 'date_value']
const TYPES: Readonly<Record<string, FieldType>> = { text: 'text', number: 'decimal', enum: 'choice', multi_enum: 'choices', date: 'date', people: 'text' }
const optionsOf = (field: JsonObject): JsonObject[] => list<JsonObject>(field.enum_options).filter(({ enabled }) => enabled !== false)

/**
 * A project can have a field of its own with the same name as one of another project, and a task has only those of its projects. So fields with one
 * name and one type are one field here, with the numbers of all of them in `key`.
 */
export const FIELDS: FieldReader = {
  async of(kind, { ask }) {
    if (kind !== 'task') return null
    const all: JsonObject[] = []
    for (let offset: Json = null, page = 0; page < MOST_PAGES; page++) {
      const answer = await get({ ask: ask as FunctionParts['ask'] }, { at: 'workspace', path: '/custom_fields' }, { opt_fields: [...FIELD, 'description'].join(','), limit: PAGE, offset }, { takes: [402] })
      if (answer.status === 402) throw new NotAllowed('The plan of this workspace has no fields of its own.')
      all.push(...many(answer))
      offset = partOf(partOf(answer.value, 'next_page'), 'offset')
      if (offset === null) break
    }
    const groups = new Map<string, JsonObject[]>()
    for (const field of all) {
      const key = `${String(field.type)} ${fieldNameOf(String(field.name))}`
      groups.set(key, [...(groups.get(key) ?? []), field])
    }
    const taken = new Set<string>()
    const fields = [...groups.values()].map((same): RecordField => {
      const [first] = same as [JsonObject]
      const plain = fieldNameOf(String(first.name))
      // the same name for a text and for a choice: both are there, and the later one says what it holds
      const name = taken.has(plain) ? `${plain}_${String(first.type)}` : plain
      taken.add(name)
      const type = TYPES[String(first.type)]
      const choices = [...new Set(same.flatMap(optionsOf).map((option) => nameIn(option)!))]
      return {
        name, key: same.map(gidOf).join(' '), title: String(first.name), type: type === 'decimal' && same.every(({ precision }) => precision === 0) ? 'integer' : (type ?? 'other'),
        ...((type === 'choice' || type === 'choices') && { choices: choices.map((choice) => ({ value: choice, title: choice })) }), ...(first.type === 'text' && { most: 1_024 }),
        ...((type === undefined || same.every((field) => field.is_value_read_only === true)) && { isFixed: true as const }), ...(isText(first.description) && { about: first.description }),
      }
    })
    return { kind: 'task', title: 'Task', fields }
  },
}
/** Which of the fields that a task has over there is meant. */
const fieldAt = (there: readonly JsonObject[], { key, name, type }: RecordField): JsonObject | undefined =>
  there.find((field) => key!.split(' ').includes(gidOf(field)!)) ?? there.find((field) => fieldNameOf(String(field.name)) === name && (TYPES[String(field.type)] ?? 'other') === (type === 'integer' ? 'decimal' : type))
function valueIn(field: JsonObject | undefined, type: FieldType): Json {
  switch (field?.type) {
    case 'text': return field.text_value ?? null
    // an amount is a text here, so that no digit of it is lost
    case 'number': return typeof field.number_value !== 'number' ? null : type === 'integer' ? field.number_value : String(field.number_value)
    case 'enum': return nameIn(field.enum_value)
    case 'multi_enum': return list<JsonObject>(field.multi_enum_values).map((choice) => nameIn(choice)!)
    case 'people': { const names = list<JsonObject>(field.people_value).map((person) => nameIn(person) ?? gidOf(person)!); return names.length === 0 ? null : names.join(', ') }
    case 'date': return partOf(field.date_value, 'date')
    default: return null
  }
}
const wantedFields = async ({ own, fields }: Pick<FunctionParts, 'own' | 'fields'>): Promise<RecordField[]> => (own.length === 0 ? [] : seenFields(await fields('task', own), own))

/** The values of "more" as somebody wrote them, held against the fields of the workspace before anything else is asked. */
async function checkedMore({ input, fields }: Pick<FunctionParts, 'input' | 'fields'>): Promise<Array<{ field: RecordField; value: Json }>> {
  if (!isObject(input.more) || Object.keys(input.more).length === 0) return []
  const kind: RecordKind = await fields('task', Object.keys(input.more))
  const written = writtenFields(kind, input.more, { isNew: false })
  return Object.keys(input.more).map((name) => { const field = kind.fields.find((each) => each.name === name)!; return { field, value: written[field.key!]! } })
}
/** The same values as Asana wants them: a choice by its number, somebody by theirs. `there`: the fields that the task has, or will have. */
async function valuesFor(parts: Asks, more: ReadonlyArray<{ field: RecordField; value: Json }>, there: readonly JsonObject[]): Promise<JsonObject> {
  const out: JsonObject = {}
  for (const { field, value } of more) {
    const found = fieldAt(there, field)
    if (!found) throw new BadInput(`The task has no field "${field.name}". A task has the fields of its projects.${there.length > 0 ? ` There is ${named(there.map((each) => fieldNameOf(String(each.name))))}.` : ''}`)
    const choice = (name: Json): string => {
      const option = optionsOf(found).find((each) => each.name === name)
      if (!option) throw new BadInput(`"${field.name}" has no such choice in this project. There is ${named(optionsOf(found).map((each) => nameIn(each)!))}.`)
      return gidOf(option)!
    }
    const written = async (): Promise<Json> => {
      switch (found.type) {
        case 'enum': return value === null ? null : choice(value)
        case 'multi_enum': return list<Json>(value).map(choice)
        case 'date': return value === null ? null : { date: value }
        case 'people': {
          const people: string[] = []
          for (const name of String(value ?? '').split(',').filter((each) => each.trim() !== '')) people.push(await personIn(parts, name))
          return people
        }
        case 'number': {
          const most = Number(found.precision ?? 0)
          if (value !== null && Number(Number(value).toFixed(most)) !== value) throw new BadInput(most === 0 ? `"${field.name}" takes a whole number.` : `"${field.name}" takes at most ${most} digits after the point.`)
          return value
        }
        default: return value
      }
    }
    out[gidOf(found)!] = await written()
  }
  return out
}
/** Whether a field over there has the value that was sent. */
function hasValue(field: JsonObject | undefined, sent: Json): boolean {
  const same = (there: string[]) => JSON.stringify([...there].sort()) === JSON.stringify([...list<string>(sent)].sort())
  switch (field?.type) {
    case 'enum': return gidOf(field.enum_value) === sent
    case 'multi_enum': return same(list<JsonObject>(field.multi_enum_values).map((choice) => gidOf(choice)!))
    case 'people': return same(list<JsonObject>(field.people_value).map((person) => gidOf(person)!))
    case 'date': return partOf(field.date_value, 'date') === partOf(sent, 'date')
    case 'number': return (field.number_value ?? null) === sent
    default: return (field?.text_value ?? '') === (sent ?? '')
  }
}

// ── A task in our words ───────────────────────────────────────────────────────

const TASK = ['name', 'html_notes', 'completed', 'completed_at', 'assignee.name', 'created_by.name', 'start_on', 'due_on', 'due_at', 'memberships.project.name', 'memberships.section.name', 'tags.name', 'parent.name', 'num_subtasks', 'created_at', 'modified_at', 'permalink_url']
const fieldsFor = (own: readonly RecordField[], ...more: string[]): string => [...TASK, ...more, ...(own.length > 0 ? VALUE.map((name) => `custom_fields.${name}`) : [])].join(',')

const placesOf = (task: JsonObject): JsonObject[] => list<JsonObject>(task.memberships).map(({ project, section }) => ({ project: gidOf(project)!, name: nameIn(project), section: nameIn(section) }))
const taskFrom = (task: JsonObject, own: readonly RecordField[] = []): JsonObject => ({
  task: gidOf(task)!, title: task.name ?? '', text: OF_TASK.read(task.html_notes).trim() || null, isDone: task.completed === true, doneAt: task.completed_at ?? null, assignee: gidOf(task.assignee), assigneeName: nameIn(task.assignee), author: gidOf(task.created_by), authorName: nameIn(task.created_by),
  start: task.start_on ?? null, due: task.due_on ?? null, dueAt: task.due_at ?? null, places: placesOf(task), tags: list<JsonObject>(task.tags).map((tag) => nameIn(tag) ?? ''), parent: gidOf(task.parent), parentTitle: nameIn(task.parent), parts: task.num_subtasks ?? 0,
  madeAt: task.created_at!, changedAt: task.modified_at!, link: task.permalink_url!, more: Object.fromEntries(own.map((field) => [field.name, valueIn(fieldAt(list<JsonObject>(task.custom_fields), field), field.type)])),
})

// ── Finding ──────────────────────────────────────────────────────────────────

/** A place whose tasks Asana lists at once and on every plan, or null. */
async function listOf(parts: Asks, input: JsonObject): Promise<Values | null> {
  const project = isText(input.project) ? await projectIn(parts, input.project) : null
  if (isText(input.section)) {
    if (project === null) throw new BadInput('"section" needs the project beside it.')
    return { section: (await sectionIn(parts, input.section, project)).gid }
  }
  if (project !== null) return { project }
  return isText(input.assignee) ? { assignee: await personIn(parts, input.assignee), workspace: WORKSPACE } : null
}
const find: AppFunction = async (parts) => {
  const { input, limit, note } = parts
  const own = await wantedFields(parts)
  const place = await listOf(parts, input)
  const [assignee, author, tag] = [isText(input.assignee) ? (place?.assignee ?? (await personIn(parts, input.assignee))) : null, isText(input.author) ? await personIn(parts, input.author) : null, isText(input.tag) ? await tagIn(parts, input.tag) : null]
  const words = isText(input.words) ? input.words.trim() : null
  const [madeSince, changedSince] = [input.madeSince, input.changedSince].map((time) => (isText(time) ? Date.parse(time) : null)) as [number | null, number | null]
  const parsedWords = words?.toLowerCase().split(/\s+/) ?? []
  const isWanted = (withWords: boolean) => (task: JsonObject): boolean => {
    const text = withWords ? `${String(task.name)} ${wordsOf(task.html_notes)}`.toLowerCase() : ''
    return (assignee === null || gidOf(task.assignee) === assignee) && (author === null || gidOf(task.created_by) === author) && (tag === null || list<JsonObject>(task.tags).some((each) => gidOf(each) === tag))
      && (typeof input.isDone !== 'boolean' || task.completed === input.isDone) && (!isText(input.dueBefore) || (isText(task.due_on) && task.due_on <= input.dueBefore))
      && (madeSince === null || Date.parse(String(task.created_at)) >= madeSince) && (changedSince === null || Date.parse(String(task.modified_at)) >= changedSince) && (!withWords || parsedWords.every((word) => text.includes(word)))
  }
  const onCut = () => note('There are more tasks than were read.')
  const listed = () => pagesOf(parts, { path: '/tasks' }, { ...place, opt_fields: fieldsFor(own), ...(input.isDone === false && { completed_since: 'now' }), ...(changedSince !== null && { modified_since: new Date(changedSince).toISOString() }) }, { most: limit + 1, isWanted: isWanted(words !== null), onCut })
  const answered = (all: readonly JsonObject[]) => ({ tasks: all.slice(0, limit + 1).map((task) => taskFrom(task, own)) })
  if (words === null && place) return answered(await listed())

  // the search has no pages: the next one begins where the last one ended
  const found = new Map<string, JsonObject>()
  for (let before: Json = null, page = 1; ; page++) {
    const answer = await get(parts, { at: 'workspace', path: '/tasks/search' }, {
      text: words, 'projects.any': place?.project, 'sections.any': place?.section, 'assignee.any': assignee, 'created_by.any': author, 'tags.any': tag, completed: typeof input.isDone === 'boolean' ? input.isDone : undefined,
      'due_on.before': isText(input.dueBefore) ? dayAfter(input.dueBefore) : undefined, 'created_at.after': madeSince === null ? undefined : new Date(madeSince - 1).toISOString(), 'modified_at.after': changedSince === null ? undefined : new Date(changedSince - 1).toISOString(),
      'created_at.before': before, sort_by: 'created_at', sort_ascending: false, limit: PAGE, opt_fields: fieldsFor(own),
    }, { takes: [402] })
    if (answer.status === 402) {
      if (place) return answered(await listed())
      throw new NotAllowed('The search of Asana needs a paid plan. Name a project, or whoever has the tasks: then they are listed without it.')
    }
    const entries = many(answer)
    const known = found.size
    // a task below another one is found through the project of the one above it
    for (const task of entries) if (isWanted(false)(task)) found.set(gidOf(task)!, task)
    if (entries.length === 0 || found.size > limit || (found.size === known && page > 1)) break
    const next = new Date(Date.parse(String(entries.at(-1)!.created_at)) + 1).toISOString()
    if (next === before) break
    if (page === MOST_PAGES) {
      onCut()
      break
    }
    before = next
  }
  return answered([...found.values()])
}
const dayAfter = (day: string): string => new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10)

const read: AppFunction = async (parts) => {
  const task = numberIn(parts.input, 'task')
  const own = await wantedFields(parts)
  const found = one(await get(parts, { path: '/tasks/{task}', values: { task } }, { opt_fields: fieldsFor(own, 'followers.name') }))
  const below = found.num_subtasks === 0 ? [] : await pagesOf(parts, { path: '/tasks/{task}/subtasks', values: { task } }, { opt_fields: 'name,completed,assignee.name' }, { most: 500, onCut: () => undefined })
  const files = await pagesOf(parts, { path: '/attachments' }, { parent: task, opt_fields: 'name,size,resource_subtype,created_at' })
  return {
    ...taskFrom(found, own), followers: list<JsonObject>(found.followers).map((person) => ({ person: gidOf(person)!, name: nameIn(person) })),
    below: below.map((each) => ({ task: gidOf(each)!, title: each.name ?? '', isDone: each.completed === true, assigneeName: nameIn(each.assignee) })),
    files: files.map((file) => ({ file: gidOf(file)!, name: file.name ?? '', bytes: file.size ?? null, isLink: file.resource_subtype !== 'asana', at: file.created_at! })),
  }
}

const COMMENT = 'html_text,created_at,created_by.name,comment_gid,anchor_gid,resource_subtype'
function commentFrom(story: JsonObject, task: string): JsonObject {
  const isAnswer = isText(story.anchor_gid) && story.anchor_gid !== task
  return { comment: gidOf(story)!, thread: isAnswer ? story.anchor_gid! : (story.comment_gid ?? null), isAnswer, by: gidOf(story.created_by), byName: nameIn(story.created_by), text: OF_COMMENT.read(story.html_text).trim(), at: story.created_at! }
}
const readComments: AppFunction = async (parts) => {
  const { input, limit, note } = parts
  const task = numberIn(input, 'task')
  const all = await pagesOf(parts, { path: '/tasks/{task}/stories', values: { task } }, { resource_subtype: 'comment_added', sort_ascending: input.newestFirst !== true, opt_fields: COMMENT }, { most: limit + 1, onCut: () => note('There are more comments than were read.') })
  return { comments: all.slice(0, limit + 1).map((story) => commentFrom(story, task)) }
}

const readFile: AppFunction = async (parts) => {
  const { input, ask, keep } = parts
  const number = numberIn(input, 'file', 'the number of a file')
  const file = one(await get(parts, { path: '/attachments/{file}', values: { file: number } }, { opt_fields: 'name,size,resource_subtype,download_url' }))
  if (!isText(file.download_url) || file.resource_subtype !== 'asana') throw new BadInput('This is a link to a file at another place, and Asana has only the link.')
  if (Number(file.size ?? 0) > MOST_BYTES) throw new BadInput('The file is larger than 50 MB.')
  // the link holds the right to the file, and ends after minutes
  const { file: there } = await ask({ at: 'files', method: 'GET', path: '/' }, {}, { link: file.download_url, asFile: MOST_BYTES })
  const name = String(file.name)
  return { file: number, name, content: keep({ name, type: there!.type, bytes: there!.bytes }) }
}

const findPeople: AppFunction = async (parts) => {
  const { input, limit } = parts
  const all = isText(input.words) ? await suggested(parts, 'user', input.words.trim(), 'name,email', Math.min(PAGE, limit + 1)) : await pagesOf(parts, { path: '/users' }, { workspace: WORKSPACE, opt_fields: 'name,email' }, { most: limit + 1 })
  return { people: all.slice(0, limit + 1).map((person) => ({ person: gidOf(person)!, name: nameIn(person) ?? '', mail: isText(person.email) ? person.email : null })) }
}
const PROJECT = 'name,notes,archived,permalink_url'
const projectFrom = (project: JsonObject): JsonObject => ({ project: gidOf(project)!, name: project.name!, about: isText(project.notes) ? project.notes : null, isArchived: project.archived === true, link: project.permalink_url! })
const findProjects: AppFunction = async (parts) => {
  const { input, limit } = parts
  const all = isText(input.words) ? await suggested(parts, 'project', input.words.trim(), PROJECT, Math.min(PAGE, limit + 1)) : await pagesOf(parts, { path: '/projects' }, { workspace: WORKSPACE, archived: false, opt_fields: PROJECT }, { most: limit + 1 })
  return { projects: all.slice(0, limit + 1).map(projectFrom) }
}
/** The fields that the tasks of a project have. A free plan has none. */
async function fieldsIn(parts: Asks, project: string): Promise<JsonObject[]> {
  const place = { path: '/projects/{project}/custom_field_settings', values: { project } }
  const query = { opt_fields: FIELD.map((name) => `custom_field.${name}`).join(','), limit: PAGE }
  const first = await get(parts, place, query, { takes: [402] })
  if (first.status === 402) return []
  const next = partOf(partOf(first.value, 'next_page'), 'offset')
  const rest = next === null ? [] : await pagesOf(parts, place, query)
  return (next === null ? many(first) : rest).map((setting) => setting.custom_field as JsonObject)
}
const readProject: AppFunction = async (parts) => {
  const project = await projectIn(parts, parts.input.project)
  const found = one(await get(parts, { path: '/projects/{project}', values: { project } }, { opt_fields: PROJECT }))
  const sections = await sectionsOf(parts, project)
  const fields = await fieldsIn(parts, project)
  return {
    ...projectFrom(found), sections: sections.map((section) => ({ section: gidOf(section)!, name: nameIn(section) ?? '' })),
    fields: fields.map((field) => ({ field: fieldNameOf(String(field.name)), name: field.name!, choices: optionsOf(field).map((option) => nameIn(option)!), isFixed: field.is_value_read_only === true })),
  }
}

// ── What we make ──────────────────────────────────────────────────────────────

const numbersIn = (known: JsonObject | null): string[] => list<string>(partOf(known, 'before'))
/** Whether it can be ours: it is no older than our attempt, and was not there before it. */
const isOurs = ({ known, run }: Pick<FunctionParts, 'known' | 'run'>, me: string) => {
  const [before, from] = [new Set(numbersIn(known)), Date.parse(attemptAt(run)) - CLOCKS_MS]
  return (made: JsonObject): boolean => gidOf(made.created_by) === me && Date.parse(String(made.created_at)) >= from && !before.has(gidOf(made)!)
}
function titleOf(value: Json | undefined): string {
  const title = isText(value) ? value.trim() : ''
  if (title === '' || title.length > MOST_OF_A_TITLE) throw new BadInput(`"title" needs between 1 and ${MOST_OF_A_TITLE} characters.`)
  return title
}
/** The dates in the words of Asana. A start stands there only beside a due date. */
function datesOf(input: JsonObject, before: JsonObject | null): JsonObject {
  if (input.due !== undefined && input.dueAt !== undefined) throw new BadInput('Give "due" for a day or "dueAt" for a time, and not both.')
  const due: JsonObject = input.dueAt !== undefined ? { due_at: input.dueAt } : input.due !== undefined ? { due_on: input.due } : {}
  const there: JsonObject = before === null || Object.keys(due).length > 0 ? due : isText(before.due_at) ? { due_at: before.due_at } : isText(before.due_on) ? { due_on: before.due_on } : {}
  const start = input.start === undefined ? (before?.start_on ?? null) : input.start
  if (start !== null && Object.values(there).every((value) => value === null || value === undefined)) throw new BadInput('A task with a start needs a due date too. Give "due", or take the start away with "start: null".')
  return input.start === undefined ? due : { ...there, start_on: input.start }
}

interface Where { project: string | null; section: { gid: string; name: string } | null; parent: string | null; assignee: string | null }
async function whereIn(parts: Asks, input: JsonObject): Promise<Where> {
  const parent = isText(input.parent) ? numberIn(input, 'parent') : null
  if (!isText(input.project) && isText(input.section)) throw new BadInput('"section" needs the project beside it.')
  if (!isText(input.project) && parent === null && !isText(input.assignee)) throw new BadInput('Say where the task goes: a project, a task above it, or whoever gets it. Nobody would find it otherwise.')
  const project = isText(input.project) ? await projectIn(parts, input.project) : null
  return { project, section: project !== null && isText(input.section) ? await sectionIn(parts, input.section, project) : null, parent, assignee: isText(input.assignee) ? await personIn(parts, input.assignee) : null }
}
/** The tasks at the same place that are as new as this attempt. */
async function newestAt(parts: Pick<FunctionParts, 'ask' | 'run'>, { project, parent, assignee }: Where): Promise<JsonObject[]> {
  const query = { modified_since: new Date(Date.parse(attemptAt(parts.run)) - CLOCKS_MS).toISOString(), opt_fields: 'name,html_notes,created_at,created_by.name,permalink_url' }
  return project !== null ? pagesOf(parts, { path: '/tasks' }, { project, ...query })
    : parent !== null ? pagesOf(parts, { path: '/tasks/{parent}/subtasks', values: { parent } }, { opt_fields: query.opt_fields })
      : pagesOf(parts, { path: '/tasks' }, { assignee, workspace: WORKSPACE, ...query })
}
const makeTask: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  const more = await checkedMore(parts)
  const [name, dates] = [titleOf(input.title), datesOf(input, null)]
  const where = await whereIn(parts, input)
  const { project, section, parent, assignee } = where
  const { text, people } = await withPeople(parts, isText(input.text) ? input.text : '')
  const own = more.length === 0 ? null : await valuesFor(parts, more, project === null ? [] : await fieldsIn(parts, project))
  const tags: string[] = []
  for (const tag of textsIn(input.tags)) tags.push(await tagIn(parts, tag))
  const me = await ownNumber(parts)
  const there = await newestAt(parts, where)
  await writeDown({ before: there.filter((task) => task.name === name && gidOf(task.created_by) === me).map((task) => gidOf(task)!) })
  const data: JsonObject = {
    name, ...(text !== '' && { html_notes: OF_TASK.written(text) }), ...(assignee !== null && { assignee }), ...dates, ...(parent !== null && { parent }),
    ...(project !== null && (section ? { memberships: [{ project, section: section.gid }] } : { projects: [project] })),
    // whoever is named hears of it only when they follow the task
    ...(people.length > 0 && { followers: people }), ...(tags.length > 0 && { tags }), ...(own && { custom_fields: own }),
  }
  const made = project !== null || parent !== null ? await send(parts, 'POST', '/tasks', {}, data)
    // without a project and a task above it, Asana has to hear in which workspace it is
    : one(await parts.ask({ method: 'POST', path: '/tasks', body: { data: { ...Object.fromEntries(Object.keys(data).map((key) => [key, `\${input.${key}}`])), workspace: WRITTEN } } }, data))
  return { task: gidOf(made)!, link: made.permalink_url! }
}
const madeTask: AppFunction = async (parts) => {
  const { input } = parts
  const [me, found] = [await ownNumber(parts), await newestAt(parts, await whereIn(parts, input))]
  const [name, letters] = [titleOf(input.title), lettersOf(OF_TASK.written(isText(input.text) ? input.text : ''))]
  return { found: found.filter(isOurs(parts, me)).filter((task) => task.name === name && lettersOf(task.html_notes) === letters).map((task) => ({ task: gidOf(task)!, link: task.permalink_url! })) }
}

const isNothing = (input: JsonObject, name: string): boolean => name === 'task' || name === 'mayLose' || input[name] === undefined || (isObject(input[name]) && Object.keys(input[name]).length === 0)
const changeTask: AppFunction = async (parts) => {
  const { input, run, writeDown } = parts
  if (Object.keys(input).every((name) => isNothing(input, name))) throw new BadInput('Say what to change: nothing here does.')
  if (isText(input.addText) && input.text !== undefined) throw new BadInput('Give "text" or "addText", and not both.')
  const more = await checkedMore(parts)
  const title = input.title === undefined ? null : titleOf(input.title)
  const task = numberIn(input, 'task')
  const before = one(await get(parts, { path: '/tasks/{task}', values: { task } }, { opt_fields: ['html_notes', 'modified_at', 'due_on', 'due_at', 'start_on', ...(more.length > 0 ? VALUE.map((name) => `custom_fields.${name}`) : [])].join(',') }))
  if (isText(run.version) && Date.parse(String(before.modified_at)) !== Date.parse(run.version)) throw new ChangedThere('Somebody has changed this task since it was read. Read it again.')
  const dates = datesOf(input, before)
  const text = isText(input.addText) ? OF_TASK.behind(before.html_notes, (await withPeople(parts, input.addText)).text) : input.text === undefined ? null : OF_TASK.instead(before.html_notes, isText(input.text) ? (await withPeople(parts, input.text)).text : '', input.mayLose === true)
  const own = more.length === 0 ? null : await valuesFor(parts, more, list<JsonObject>(before.custom_fields))
  const data = {
    ...(title !== null && { name: title }), ...(text !== null && { html_notes: text }), ...(input.assignee !== undefined && { assignee: input.assignee === null ? null : await personIn(parts, input.assignee) }),
    ...(typeof input.isDone === 'boolean' && { completed: input.isDone }), ...dates, ...(own && { custom_fields: own }),
  }
  await writeDown({ changedAt: before.modified_at! })
  await send(parts, 'PUT', '/tasks/{task}', { task }, data)
  return { task }
}
const changedTask: AppFunction = async (parts) => {
  const { input, known } = parts
  const [task, more] = [numberIn(input, 'task'), await checkedMore(parts)]
  const there = one(await get(parts, { path: '/tasks/{task}', values: { task } }, { opt_fields: fieldsFor(more.map(({ field }) => field)) }))
  const [sent, fields] = [more.length === 0 ? {} : await valuesFor(parts, more, list<JsonObject>(there.custom_fields)), list<JsonObject>(there.custom_fields)]
  const assignee = isText(input.assignee) ? await personIn(parts, input.assignee) : null
  // Asana may keep the same words in other tags. As long as nobody has touched the task, they are the ones from before.
  const isTouched = there.modified_at !== partOf(known, 'changedAt')
  const written = (field: 'text' | 'addText') => (isText(input[field]) ? OF_TASK.written(input[field]) : '')
  const isSameTime = (field: string, value: Json): boolean => (value === null ? (there[field] ?? null) === null : Date.parse(String(there[field])) === Date.parse(String(value)))
  const isTextThere = input.text === undefined || OF_TASK.read(there.html_notes).trim() === OF_TASK.read(written('text')).trim() || (isTouched && lettersOf(there.html_notes) === lettersOf(written('text')))
  const isThere = (input.title === undefined || there.name === titleOf(input.title)) && isTextThere && (!isText(input.addText) || (isTouched && lettersOf(there.html_notes).endsWith(lettersOf(written('addText')))))
    && (input.assignee === undefined || gidOf(there.assignee) === assignee) && (typeof input.isDone !== 'boolean' || there.completed === input.isDone) && (input.start === undefined || (there.start_on ?? null) === input.start)
    && (input.due === undefined || (there.due_on ?? null) === input.due) && (input.dueAt === undefined || isSameTime('due_at', input.dueAt)) && Object.entries(sent).every(([gid, value]) => hasValue(fields.find((field) => gidOf(field) === gid), value))
  return { found: isThere ? [{ task }] : [] }
}

const MEMBERSHIPS = 'memberships.project.name,memberships.section.name'
const placeIn = async (parts: Asks, task: string, project: string): Promise<JsonObject | undefined> =>
  list<JsonObject>(one(await get(parts, { path: '/tasks/{task}', values: { task } }, { opt_fields: MEMBERSHIPS })).memberships).find((place) => gidOf(place.project) === project)
const moveTask: AppFunction = async (parts) => {
  const { input } = parts
  const [task, project] = [numberIn(input, 'task'), await projectIn(parts, input.project)]
  const section = isText(input.section) ? await sectionIn(parts, input.section, project) : null
  const there = await placeIn(parts, task, project)
  if (!there || (section && gidOf(there.section) !== section.gid)) await send(parts, 'POST', '/tasks/{task}/addProject', { task }, { project, ...(section && { section: section.gid }) })
  return { task, project, section: section?.name ?? nameIn(there?.section) }
}
const movedTo: AppFunction = async (parts) => {
  const { input } = parts
  const [task, project] = [numberIn(input, 'task'), await projectIn(parts, input.project)]
  const there = await placeIn(parts, task, project)
  const isThere = there !== undefined && (!isText(input.section) || gidOf(there.section) === (await sectionIn(parts, input.section, project)).gid)
  return { found: isThere ? [{ task, project, section: nameIn(there.section) }] : [] }
}
const takeOut: AppFunction = async (parts) => {
  const { input, note, writeDown } = parts
  const [task, project] = [numberIn(input, 'task'), await projectIn(parts, input.project)]
  const found = one(await get(parts, { path: '/tasks/{task}', values: { task } }, { opt_fields: `${MEMBERSHIPS},assignee.name,parent.name` }))
  const places = list<JsonObject>(found.memberships)
  const there = places.find((place) => gidOf(place.project) === project)
  if (!there) throw new BadInput('The task is not in this project.')
  if (places.length === 1 && !isObject(found.assignee) && !isObject(found.parent)) note('The task is in no project now, and nobody has it. Only those who follow it still see it.')
  const section = nameIn(there.section)
  await writeDown({ section })
  await send(parts, 'POST', '/tasks/{task}/removeProject', { task }, { project })
  return { task, project, section }
}
const takenOut: AppFunction = async (parts) => {
  const [task, project] = [numberIn(parts.input, 'task'), await projectIn(parts, parts.input.project)]
  const isIn = async (): Promise<boolean> => {
    try {
      return (await placeIn(parts, task, project)) !== undefined
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'not_allowed')) throw error
      // whoever sees a project sees its tasks, so one that nobody shows us any more is not in it
      await get(parts, { path: '/projects/{project}', values: { project } }, { opt_fields: 'name' })
      return false
    }
  }
  return { found: (await isIn()) ? [] : [{ task, project, section: partOf(parts.known, 'section') }] }
}

const tagsOf = async (parts: Asks, task: string): Promise<Array<string | null>> => list<JsonObject>(one(await get(parts, { path: '/tasks/{task}', values: { task } }, { opt_fields: 'tags.name' })).tags).map(gidOf)
const tagging = (isOn: boolean): AppFunction => async (parts) => {
  const [task, tag] = [numberIn(parts.input, 'task'), await tagIn(parts, parts.input.tag)]
  if ((await tagsOf(parts, task)).includes(tag) !== isOn) await send(parts, 'POST', `/tasks/{task}/${isOn ? 'addTag' : 'removeTag'}`, { task }, { tag })
  return {}
}
const isTagged = (isOn: boolean): AppFunction => async (parts) => {
  const [task, tag] = [numberIn(parts.input, 'task'), await tagIn(parts, parts.input.tag)]
  return { found: (await tagsOf(parts, task)).includes(tag) === isOn ? [{}] : [] }
}

const deleteTask: AppFunction = async (parts) => {
  const task = numberIn(parts.input, 'task')
  const before = one(await get(parts, { path: '/tasks/{task}', values: { task } }, { opt_fields: 'modified_at' }))
  if (isText(parts.run.version) && Date.parse(String(before.modified_at)) !== Date.parse(parts.run.version)) throw new ChangedThere('Somebody has changed this task since it was read. Read it again.')
  await remove(parts, '/tasks/{task}', { task })
  return {}
}
/** Whether something is not there any more. */
const gone = (path: string, field: string, what?: string): AppFunction => async (parts) => {
  try {
    await get(parts, { path, values: { number: numberIn(parts.input, field, what) } }, { opt_fields: 'created_at' })
    return { found: [] }
  } catch (error) {
    if (isNotThere(error)) return { found: [{}] }
    throw error
  }
}

/** The comments that are as new as this attempt. "created_after" leaves out the moment itself. */
const newestComments = async (parts: Pick<FunctionParts, 'ask' | 'run'>, task: string): Promise<JsonObject[]> =>
  pagesOf(parts, { path: '/tasks/{task}/stories', values: { task } }, { resource_subtype: 'comment_added', created_after: new Date(Date.parse(attemptAt(parts.run)) - CLOCKS_MS - 1).toISOString(), opt_fields: COMMENT })
const writeComment: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  const task = numberIn(input, 'task')
  const thread = isText(input.thread) ? numberIn(input, 'thread', 'the number of a conversation, as the comments of the task show it') : null
  const { text, people } = await withPeople(parts, String(input.text))
  const html = OF_COMMENT.written(text)
  if (people.length > 0) {
    // whoever does not follow the task is named, and hears nothing of it
    const follow = list<JsonObject>(one(await get(parts, { path: '/tasks/{task}', values: { task } }, { opt_fields: 'followers.name' })).followers).map(gidOf)
    const others = people.filter((person) => !follow.includes(person))
    if (others.length > 0) await send(parts, 'POST', '/tasks/{task}/addFollowers', { task }, { followers: others })
  }
  const me = await ownNumber(parts)
  const same = (await newestComments(parts, task)).filter((story) => gidOf(story.created_by) === me && lettersOf(story.html_text) === lettersOf(html))
  await writeDown({ before: same.map((story) => gidOf(story)!) })
  const made = await send(parts, 'POST', '/tasks/{task}/stories', { task }, { html_text: html, ...(thread !== null && { parent_comment: thread }) })
  return { task, comment: gidOf(made)! }
}
const commented: AppFunction = async (parts) => {
  const { input } = parts
  const [task, me, letters] = [numberIn(input, 'task'), await ownNumber(parts), lettersOf(OF_COMMENT.written(String(input.text)))]
  return { found: (await newestComments(parts, task)).filter(isOurs(parts, me)).filter((story) => lettersOf(story.html_text) === letters).map((story) => ({ task, comment: gidOf(story)! })) }
}
const deleteComment: AppFunction = async (parts) => {
  await remove(parts, '/stories/{comment}', { comment: numberIn(parts.input, 'comment', 'the number of a comment') })
  return {}
}

const filesOf = (parts: Asks, task: string): Promise<JsonObject[]> => pagesOf(parts, { path: '/attachments' }, { parent: task, opt_fields: 'name,size,created_at,resource_subtype' })
const addFile: AppFunction = async (parts) => {
  const { input, ask, file, writeDown } = parts
  const task = numberIn(input, 'task')
  const { name } = file(input.file)
  await writeDown({ before: (await filesOf(parts, task)).filter((each) => each.name === name).map((each) => gidOf(each)!) })
  const made = one(await ask({ method: 'POST', path: '/attachments', as: 'multipart', body: { parent: '${input.task}', file: { file: '${input.file}' } } }, { task, file: input.file! }))
  return { task, file: gidOf(made)! }
}
const addedFile: AppFunction = async (parts) => {
  const { input, known, run, file } = parts
  const [task, { name, size }, before] = [numberIn(input, 'task'), file(input.file), new Set(numbersIn(known))]
  const from = Date.parse(attemptAt(run)) - CLOCKS_MS
  return { found: (await filesOf(parts, task)).filter((each) => each.name === name && each.size === size && Date.parse(String(each.created_at)) >= from && !before.has(gidOf(each)!)).map((each) => ({ task, file: gidOf(each)! })) }
}
const removeFile: AppFunction = async (parts) => {
  await remove(parts, '/attachments/{file}', { file: numberIn(parts.input, 'file', 'the number of a file') })
  return {}
}

// ── What is new ──────────────────────────────────────────────────────────────

const isBetween = (at: Json | undefined, { since, until }: FunctionParts['run']): boolean => Date.parse(String(at)) >= Date.parse(since!) && Date.parse(String(at)) <= Date.parse(until!)
interface Watched { tasks: JsonObject[]; project: string | null; isWanted(by: Json | undefined): boolean }
/** The tasks that somebody has touched, and who we are: without `alsoOwn`, an agent would begin work because of what it has done itself. */
async function touched(parts: FunctionParts, fields: string): Promise<Watched> {
  const { input, run } = parts
  const project = isText(input.project) ? await projectIn(parts, input.project) : null
  const me = input.alsoOwn === true ? null : await ownNumber(parts)
  const tasks = await pagesOf(parts, { path: '/tasks' }, { ...(project !== null ? { project } : { assignee: 'me', workspace: WORKSPACE }), modified_since: run.since!, opt_fields: fields })
  return { tasks, project, isWanted: (by) => me === null || gidOf(by) !== me }
}
/** What happened to one of them in this time. */
async function storiesOf(parts: FunctionParts, task: JsonObject, only?: 'comment_added'): Promise<JsonObject[]> {
  const all = await pagesOf(parts, { path: '/tasks/{task}/stories', values: { task: gidOf(task)! } }, { created_after: new Date(Date.parse(parts.run.since!) - 1).toISOString(), ...(only && { resource_subtype: only }), opt_fields: only ? COMMENT : STORY })
  return all.filter((story) => isBetween(story.created_at, parts.run))
}
const STORY = [
  'resource_subtype', 'created_at', 'created_by.name', 'old_name', 'new_name', 'old_dates', 'new_dates', 'assignee.name', 'old_section.name', 'new_section.name', 'project.name', 'tag.name', 'custom_field.name', 'old_text_value', 'new_text_value', 'old_number_value', 'new_number_value',
  'old_enum_value.name', 'new_enum_value.name', 'old_multi_enum_values.name', 'new_multi_enum_values.name', 'old_people_value.name', 'new_people_value.name', 'old_date_value', 'new_date_value',
].join(',')

const dueIn = (dates: Json | undefined): string | null => (partOf(dates, 'due_at') ?? partOf(dates, 'due_on')) as string | null
const wordOf = (value: Json | undefined): string | null => (value === null || value === undefined || value === '' ? null : Array.isArray(value) ? (value.length === 0 ? null : value.map((each) => nameIn(each) ?? '').join(', ')) : isObject(value) ? (nameIn(value) ?? (partOf(value, 'date') as string | null)) : String(value))
interface Told { field: string; from: string | null; to: string | null }
/** What was changed, by the kind of the story. Whatever is not here is no change of a value, such as a comment or a file. */
const CHANGES: Readonly<Record<string, (story: JsonObject) => Told>> = {
  name_changed: (story) => ({ field: 'title', from: wordOf(story.old_name), to: wordOf(story.new_name) }), notes_changed: () => ({ field: 'text', from: null, to: null }), due_date_changed: (story) => ({ field: 'due', from: dueIn(story.old_dates), to: dueIn(story.new_dates) }),
  marked_complete: () => ({ field: 'isDone', from: 'false', to: 'true' }), marked_incomplete: () => ({ field: 'isDone', from: 'true', to: 'false' }), assigned: (story) => ({ field: 'assignee', from: null, to: nameIn(story.assignee) }), unassigned: () => ({ field: 'assignee', from: null, to: null }),
  added_to_tag: (story) => ({ field: 'tags', from: null, to: nameIn(story.tag) }), removed_from_tag: (story) => ({ field: 'tags', from: nameIn(story.tag), to: null }),
  ...Object.fromEntries(['text', 'number', 'enum', 'date'].map((kind) => [`${kind}_custom_field_changed`, (story: JsonObject) => ownChange(story, `${kind}_value`)])),
  multi_enum_custom_field_changed: (story) => ownChange(story, 'multi_enum_values'), people_custom_field_changed: (story) => ownChange(story, 'people_value'),
}
const ownChange = (story: JsonObject, name: string): Told => ({ field: nameIn(story.custom_field) ?? 'more', from: wordOf(story[`old_${name}`]), to: wordOf(story[`new_${name}`]) })
const inOrder = (all: JsonObject[]): JsonObject[] => all.sort((a, b) => Date.parse(String(a.at)) - Date.parse(String(b.at)))
const eventFrom = (task: JsonObject, story: JsonObject): JsonObject => ({ task: gidOf(task)!, title: task.name ?? '', change: gidOf(story)!, by: gidOf(story.created_by), byName: nameIn(story.created_by), at: story.created_at!, link: task.permalink_url! })

const newTasks: AppFunction = async (parts) => {
  const { tasks, isWanted } = await touched(parts, fieldsFor([]))
  return { tasks: tasks.filter((task) => isBetween(task.created_at, parts.run) && isWanted(task.created_by)).map((task) => taskFrom(task)) }
}
const changedTasks: AppFunction = async (parts) => {
  const { tasks, isWanted } = await touched(parts, 'name,completed,permalink_url')
  const changes: JsonObject[] = []
  for (const task of tasks) for (const story of await storiesOf(parts, task)) {
    const told = Object.hasOwn(CHANGES, String(story.resource_subtype)) && isWanted(story.created_by) ? CHANGES[String(story.resource_subtype)]!(story) : null
    if (told) changes.push({ ...eventFrom(task, story), isDone: task.completed === true, ...told })
  }
  return { changes: inOrder(changes) }
}
const movedTasks: AppFunction = async (parts) => {
  const { tasks, project, isWanted } = await touched(parts, `name,permalink_url,${MEMBERSHIPS}`)
  const inside = project === null || tasks.length === 0 ? null : new Set((await sectionsOf(parts, project)).map(gidOf))
  const moves: JsonObject[] = []
  for (const task of tasks) for (const story of await storiesOf(parts, task)) {
    if (!isWanted(story.created_by)) continue
    const places = list<JsonObject>(task.memberships)
    if (story.resource_subtype === 'section_changed') {
      const to = gidOf(story.new_section)
      // a task can be in several projects, and the story names only the section
      const at = places.find((place) => gidOf(place.section) === to)?.project
      if (inside && !inside.has(to)) continue
      moves.push({ ...eventFrom(task, story), project: gidOf(at) ?? project, projectName: nameIn(at) ?? nameIn(places.find((place) => gidOf(place.project) === project)?.project), from: nameIn(story.old_section), section: nameIn(story.new_section), isNew: false })
    } else if (story.resource_subtype === 'added_to_project' && (project === null || gidOf(story.project) === project)) {
      moves.push({ ...eventFrom(task, story), project: gidOf(story.project), projectName: nameIn(story.project), from: null, section: nameIn(places.find((place) => gidOf(place.project) === gidOf(story.project))?.section), isNew: true })
    }
  }
  return { moves: inOrder(moves).filter((move) => !isText(parts.input.section) || isLike(move.section as string | null, parts.input.section)) }
}
const newComments: AppFunction = async (parts) => {
  const { tasks, isWanted } = await touched(parts, 'name,permalink_url')
  const comments: JsonObject[] = []
  for (const task of tasks) for (const story of await storiesOf(parts, task, 'comment_added')) if (isWanted(story.created_by)) comments.push({ task: gidOf(task)!, title: task.name ?? '', ...commentFrom(story, gidOf(task)!), link: task.permalink_url! })
  return { comments: inOrder(comments) }
}

const namedIn = (all: readonly JsonObject[]) => nameOrNumber(all.map((each) => ({ id: gidOf(each)!, name: nameIn(each) ?? '' })))
/** What a company has set up. A section belongs to one project, and tags to all. */
export const CHOICES: ChoicesOf = {
  project: async (parts) => namedIn(await pagesOf(parts, { path: '/projects' }, { workspace: WORKSPACE, archived: false, opt_fields: 'name' }, { most: MOST_CHOICES })),
  section: async (parts) => eachOnce((await sectionsOf(parts, await projectIn(parts, withinOne(parts, 'project')))).map((each) => ({ name: nameIn(each) ?? '' }))),
  // the list of all tags needs a right that nothing else does. This one shows a hundred, those that were used last first
  tag: async (parts) => namedIn(await suggested(parts, 'tag', '')),
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-tasks': find, 'read-task': read, 'read-comments': readComments, 'read-file': readFile, 'find-people': findPeople, 'find-projects': findProjects, 'read-project': readProject,
  'make-task': makeTask, 'made-task': madeTask, 'change-task': changeTask, 'changed-task': changedTask, 'move-task': moveTask, 'moved-task': movedTo, 'take-out-of-project': takeOut, 'taken-out': takenOut,
  'tag-task': tagging(true), 'tagged-task': isTagged(true), 'untag-task': tagging(false), 'untagged-task': isTagged(false), 'delete-task': deleteTask, 'gone-task': gone('/tasks/{number}', 'task'),
  'write-comment': writeComment, commented, 'delete-comment': deleteComment, 'gone-comment': gone('/stories/{number}', 'comment', 'the number of a comment'),
  'add-file': addFile, 'added-file': addedFile, 'remove-file': removeFile, 'gone-file': gone('/attachments/{number}', 'file', 'the number of a file'),
  'new-tasks': newTasks, 'changed-tasks': changedTasks, 'moved-tasks': movedTasks, 'new-comments': newComments,
}
