/** What every function for Asana needs: how it is asked, its texts, and the numbers behind the names that people write. */
import { BadInput, KeptClosed } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { attemptAt, CLOCKS_MS, inAnswer, isNotThere, isText } from '../common.ts'
import type { AppFunction, AskedAnswer, AskHow, FunctionParts } from '../index.ts'
import { withMentions } from '../mentions.ts'
import { readAsana, writeAsana } from '../texts/asana.ts'
import { wayOf } from '../texts/way.ts'

export type Asks = Pick<FunctionParts, 'ask' | 'settings'>
type OnlyAsks = Pick<FunctionParts, 'ask'>

/** "The value must be between 1 and 100." */
export const PAGE = 100
export const MOST_PAGES = 100
export const MOST_OF_A_TITLE = 1_024
/** Asana takes files of up to 100 MB. */
export const MOST_BYTES = 50_000_000
export const list = <T>(value: Json | undefined): T[] => (Array.isArray(value) ? (value as T[]) : [])
export const textsIn = (value: Json | undefined): string[] => list<string>(value).filter(isText).map((one) => one.trim())
export const partOf = (one: Json | undefined, field: string): Json => (isObject(one) ? (one[field] ?? null) : null)
export const gidOf = (one: Json | undefined): string | null => (isObject(one) && isText(one.gid) ? one.gid : null)
/** The same where the next question or a change needs it. */
export const itsGid = (one: Json | undefined): string => inAnswer(gidOf(one), 'the number of an entry')
export const nameIn = (one: Json | undefined): string | null => (isObject(one) && isText(one.name) ? one.name : null)
export const named = (names: readonly string[]): string => names.slice(0, 30).map((one) => `"${one}"`).join(', ') + (names.length > 30 ? ` and ${names.length - 30} more` : '')
export const isLike = (one: string | null, name: string): boolean => one !== null && one.trim().toLowerCase() === name.trim().toLowerCase()

// ── Asking ────────────────────────────────────────────────────────────────────

/** The workspace of the connection, in a question or a body. Only its settings know the number. */
export const WORKSPACE = { of: 'the connection' } as const
export const WRITTEN = '${settings.workspace}'
export type Values = Readonly<Record<string, Json | typeof WORKSPACE | undefined>>
/** `at: 'workspace'`: below the address of the workspace that the connection belongs to. */
export interface Place { path: string; at?: string; values?: JsonObject }

export function get({ ask }: OnlyAsks, { path, at, values = {} }: Place, query: Values = {}, how?: AskHow): Promise<AskedAnswer> {
  const given = Object.entries(query).filter(([, value]) => value !== undefined && value !== null)
  // what somebody wrote goes in as a value, and never as a part of the request
  return ask({ method: 'GET', path, ...(at && { at }), query: Object.fromEntries(given.map(([name, value], index) => [name, value === WORKSPACE ? WRITTEN : `\${input.q${index}}`])) }, { ...values, ...Object.fromEntries(given.flatMap(([, value], index) => (value === WORKSPACE ? [] : [[`q${index}`, value as Json]]))) }, how)
}
/** What a change sends stands in "data". It goes once: whoever did not hear the answer looks for it. */
export const send = async ({ ask }: OnlyAsks, method: 'POST' | 'PUT', path: string, values: JsonObject, data: JsonObject): Promise<JsonObject> => one(await ask({ method, path, body: { data: '${input.data}' } }, { ...values, data }))
export const remove = async ({ ask }: OnlyAsks, path: string, values: JsonObject): Promise<void> => void (await ask({ method: 'DELETE', path }, values))
export function one({ value }: AskedAnswer): JsonObject {
  const data = partOf(value, 'data')
  if (!isObject(data)) throw new TypeError('Asana gave no "data".')
  return data
}
export function many({ value }: AskedAnswer): JsonObject[] {
  const data = partOf(value, 'data')
  if (!Array.isArray(data)) throw new TypeError('Asana gave no list.')
  return data as JsonObject[]
}
export interface Paging {
  most?: number
  /** Which entries count. */
  isWanted?(one: JsonObject): boolean
  /** Not everything was read. */
  onCut?(): void
}
export async function pagesOf(parts: OnlyAsks, place: Place, query: Values, { most = Number.POSITIVE_INFINITY, isWanted = () => true, onCut }: Paging = {}): Promise<JsonObject[]> {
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
export const ownNumber = async (parts: OnlyAsks): Promise<string> => itsGid(one(await get(parts, { path: '/users/me' }, { opt_fields: 'name' })))

// ── Texts ─────────────────────────────────────────────────────────────────────

export const BLOCK_END = /(?:<\/(?:h[12]|ul|ol|table|blockquote|pre|object)>|<hr\s*\/>)\s*$/
/** Asana writes the name of whoever is named itself, and wants only the number back. */
export const asSent = (html: string): string => html.replaceAll(/<a\b[^<>]*\bdata-asana-gid="(\d+)"[^<>]*>[^<]*<\/a>/g, (all: string, gid: string) => (all.includes('data-asana-dynamic="false"') ? all : `<a data-asana-gid="${gid}"/>`))
export const insideOf = (html: string): string => html.replace(/^\s*<body[^>]*>/, '').replace(/<\/body>\s*$/, '')
export const wayWith = (isTask: boolean) => wayOf<string>({
  parsed: (value) => readAsana(value as string | null),
  write: (blocks, parts) => writeAsana(blocks, { isTask, ...(parts && { parts }) }),
  joined(before, added) {
    const there = isText(before) ? asSent(insideOf(before)).trimEnd() : ''
    return `<body>${there}${there === '' || BLOCK_END.test(there) ? '' : '\n\n'}${insideOf(String(added))}</body>`
  },
})
/** Headings, tables and pictures stand only in the text of a task. */
export const OF_TASK = wayWith(true)
export const OF_COMMENT = wayWith(false)

export const SIGNS: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
/** What people read in a text, without the names of others, which only Asana writes. */
export const wordsOf = (html: Json | undefined): string =>
  String(html ?? '').replaceAll(/<a\b[^>]*data-asana-gid[^>]*?(?:\/>|>[^<]*<\/a>)/g, ' ').replaceAll(/<[^>]*>/g, ' ').replaceAll(/&(#x?[0-9a-f]+|\w+);/gi, (all, name: string) => (name.startsWith('#') ? String.fromCodePoint(Number(name.slice(1).replace(/^x/i, '0x')) || 32) : (SIGNS[name] ?? all)))
/** The same words, whichever tags Asana keeps them in. */
export const lettersOf = (html: Json | undefined): string => wordsOf(html).replaceAll(/[^\p{L}\p{N}]+/gu, '').toLowerCase()

// ── Where this connection may work ────────────────────────────────────────────

/** What the setting "projects" says: numbers, and "own" for each one that the account of the connection owns. Null: everywhere. */
export function keptTo({ settings }: Pick<Asks, 'settings'>): { isOwn: boolean; numbers: ReadonlySet<string> } | null {
  const said = (settings.projects ?? '').split(',').map((one) => one.trim()).filter((one) => one !== '')
  return said.length === 0 ? null : { isOwn: said.includes('own'), numbers: new Set(said.filter((one) => one !== 'own')) }
}
/** What was asked about a project in one call is not asked again. */
const ASKED = new WeakMap<object, Map<string, Promise<boolean>>>()
/** Whether the connection may work in this project. */
export function isWithin(parts: Asks, project: string | null): Promise<boolean> {
  const kept = keptTo(parts)
  if (kept === null || (project !== null && kept.numbers.has(project))) return Promise.resolve(true)
  if (!kept.isOwn || project === null) return Promise.resolve(false)
  const asked = ASKED.get(parts.ask) ?? new Map<string, Promise<boolean>>()
  ASKED.set(parts.ask, asked)
  const isOwn = async (): Promise<boolean> => gidOf(one(await get(parts, { path: '/projects/{project}', values: { project } }, { opt_fields: 'owner.name' })).owner) === (await ownNumber(parts))
  if (!asked.has(project)) asked.set(project, isOwn())
  return asked.get(project)!
}
const OUTSIDE = 'This connection works only in the projects that its setting "projects" names'
export async function within<T extends string | null>(parts: Asks, project: T): Promise<T> {
  if (!(await isWithin(parts, project))) throw new KeptClosed(`${OUTSIDE}, and ${project === null ? 'nobody can say to which one this belongs' : `${project} is not one of them`}.`)
  return project
}
/** For what touches no project, or all of them: a goal, a field of the whole company, a new project without "own". */
export function onlyOpen(parts: Pick<Asks, 'settings'>, what: string, isOwnEnough = false): void {
  const kept = keptTo(parts)
  if (kept !== null && !(isOwnEnough && kept.isOwn)) throw new KeptClosed(`${OUTSIDE}, and ${what}.`)
}
/** The fields of a task that say in which projects it is. */
export const PLACES = 'memberships.project.name,parent.name'
/** How many tasks can lie above each other. */
const MOST_ABOVE = 6
/** Whether a task, or one above it, is in a project where the connection may work. */
export async function isTaskWithin(parts: Asks, task: JsonObject): Promise<boolean> {
  if (keptTo(parts) === null) return true
  for (let at = task, up = 0; ; up++) {
    for (const { project } of list<JsonObject>(at.memberships)) if (await isWithin(parts, gidOf(project))) return true
    const above = gidOf(at.parent)
    if (above === null || up === MOST_ABOVE) return false
    at = one(await get(parts, { path: '/tasks/{task}', values: { task: above } }, { opt_fields: PLACES }))
  }
}
/** The number of a task in which the connection may work. */
export async function taskWithin(parts: Asks, task: string): Promise<string> {
  if (keptTo(parts) === null) return task
  if (!(await isTaskWithin(parts, one(await get(parts, { path: '/tasks/{task}', values: { task } }, { opt_fields: PLACES }))))) throw new KeptClosed(`${OUTSIDE}, and the task ${task} is in none of them.`)
  return task
}
export const taskIn = (parts: Asks, input: JsonObject, field: 'task' | 'parent' = 'task'): Promise<string> => taskWithin(parts, numberIn(input, field))
/** The same for what hangs on a task: a comment, a file. */
export async function ofTask(parts: Asks, path: string, number: string, field: 'target' | 'parent'): Promise<string> {
  if (keptTo(parts) === null) return number
  const task = gidOf(one(await get(parts, { path, values: { number } }, { opt_fields: `${field}.name` }))[field])
  if (task === null) throw new KeptClosed(`${OUTSIDE}, and nobody can say to which task this belongs.`)
  await taskWithin(parts, task)
  return number
}

// ── Names ─────────────────────────────────────────────────────────────────────

const NUMBER = /^\d{1,30}$/
/** For what has a name too: a project can be called "2027", and no number of Asana is so short. */
export const GID = /^\d{5,30}$/
export const PAGE_OF = {
  task: [/^https:\/\/app\.asana\.com\/1\/[^?#]*\/(?:task|item)\/(\d+)/, /^https:\/\/app\.asana\.com\/0\/(?:inbox\/|search\/|home\/)?\d+\/(\d+)/],
  project: [/^https:\/\/app\.asana\.com\/1\/\d+\/project\/(\d+)/, /^https:\/\/app\.asana\.com\/0\/(\d+)/],
}
/** A number, also out of the address of its page. */
export function gidAt(value: Json | undefined, kind: keyof typeof PAGE_OF): string | null {
  const given = isText(value) ? value.trim() : ''
  return (kind === 'task' ? NUMBER : GID).test(given) ? given : (PAGE_OF[kind].map((pattern) => pattern.exec(given)?.[1]).find((found) => found !== undefined) ?? null)
}
export function numberIn(input: JsonObject, field: string, what = 'the number of a task, or the address of its page'): string {
  const found = field === 'task' || field === 'parent' ? gidAt(input[field], 'task') : isText(input[field]) && NUMBER.test(input[field].trim()) ? input[field].trim() : null
  if (found === null) throw new BadInput(`"${field}" has to be ${what}, such as 1209000000000037.`)
  return found
}

/** What Asana suggests for some letters. It is quick, knows what is new at once, and gives no more than a hundred. */
export type Kind = 'user' | 'project' | 'tag' | 'portfolio' | 'goal' | 'team' | 'custom_field' | 'project_template' | 'task'
export const suggested = async (parts: Asks, kind: Kind, words: string, fields = 'name', count = PAGE): Promise<JsonObject[]> =>
  many(await get(parts, { at: 'workspace', path: '/typeahead' }, { resource_type: kind, query: words, count, opt_fields: fields }))
export function theOne(found: readonly JsonObject[], name: string, { what, isMail = false, see }: { what: string; isMail?: boolean; see: string }): string {
  const same = found.filter((each) => isLike(isMail ? (each.email as string | null) : nameIn(each), name))
  if (same.length === 1) return itsGid(same[0])
  if (same.length > 1) throw new BadInput(`There is more than one ${what} "${name}". Give the number of one: ${same.slice(0, 10).map((each) => gidOf(each)).join(', ')}.`)
  const near = isMail ? [] : found.flatMap((each) => nameIn(each) ?? []).slice(0, 10)
  throw new BadInput(`Asana shows no ${what} "${name}" here.${near.length > 0 ? ` There is ${named(near)}.` : ''} ${see}`)
}
/** A number, a mail address, a name, or "me". */
export async function personIn(parts: Asks, value: Json | undefined): Promise<string> {
  const name = String(value).trim().replace(/^@/, '')
  if (GID.test(name)) return name
  if (name === 'me') return ownNumber(parts)
  const isMail = name.includes('@')
  return theOne(await suggested(parts, 'user', name, isMail ? 'name,email' : 'name'), name, { what: isMail ? 'person with the mail address' : 'person', isMail, see: 'The action that finds people shows who is there.' })
}
export const projectIn = async (parts: Asks, value: Json | undefined): Promise<string> =>
  within(parts, gidAt(value, 'project') ?? theOne(await suggested(parts, 'project', String(value).trim()), String(value), { what: 'project', see: 'The action that finds projects shows their names.' }))
/** A number, or a name in any letters among those that Asana suggests. */
export async function oneOf(parts: Asks, kind: Kind, value: Json | undefined, see: string, what = kind.replace('_', ' ')): Promise<string> {
  const name = String(value).trim()
  return GID.test(name) ? name : theOne(await suggested(parts, kind, name), name, { what, see })
}
export const tagIn = async (parts: Asks, value: Json | undefined): Promise<string> => {
  const name = String(value).trim()
  return GID.test(name) ? name : theOne(await suggested(parts, 'tag', name), name, { what: 'tag', see: 'Somebody has to make a tag in Asana first.' })
}
export const sectionsOf = (parts: Asks, project: string): Promise<JsonObject[]> => pagesOf(parts, { path: '/projects/{project}/sections', values: { project } }, { opt_fields: 'name' })
/** `isStrict`: when two are called the same, somebody has to say which one. Without it, for the actions that were there first, it is the upper one. */
export async function sectionIn(parts: Asks, value: Json | undefined, project: string, { isStrict = false, all: known }: { isStrict?: boolean; all?: readonly JsonObject[] } = {}): Promise<{ gid: string; name: string }> {
  const [name, all] = [String(value).trim(), known ?? (await sectionsOf(parts, project))]
  const same = all.filter((each) => isLike(nameIn(each), name))
  const found = all.find((each) => gidOf(each) === name) ?? same[0]
  if (isStrict && found === same[0] && same.length > 1 && gidOf(found) !== name) throw new BadInput(`This project has ${same.length} sections "${name}". Give the number of one: ${same.map((each) => gidOf(each)).join(', ')}.`)
  if (!found) throw new BadInput(`This project has no section "${name}". There is ${named(all.flatMap((each) => nameIn(each) ?? []))}.`)
  return { gid: itsGid(found), name: nameIn(found)! }
}

/** A text in our words, and whom it names. Each of them is looked up, because only their number stands in a text of Asana. */
export async function withPeople(parts: Asks, text: string): Promise<{ text: string; people: string[] }> {
  const people = new Map<string, string>()
  withMentions(text, (id) => (people.set(id, id), ''))
  for (const id of people.keys()) people.set(id, await personIn(parts, id))
  return { text: withMentions(text, (id, name) => `[@${name.replaceAll(/[[\]\\]/g, '\\$&')}](mention:${people.get(id)!})`), people: [...new Set(people.values())] }
}

// ── What only a paid plan has ─────────────────────────────────────────────────

/** "Payment Required": Asana says itself which plan it wants, and no right opens it. */
export function paidFor(answer: AskedAnswer, what: string): AskedAnswer {
  if (answer.status !== 402) return answer
  const says = list<JsonObject>(partOf(answer.value, 'errors')).map((each) => String(each.message ?? '')).filter(isText).join(' ')
  throw new KeptClosed(`${what} need another plan of Asana.${says === '' ? '' : ` It says: "${says}"`}`)
}
export const PAID: AskHow = { takes: [402] }

// ── Fields of the company ─────────────────────────────────────────────────────

export const FIELD = ['name', 'type', 'precision', 'is_value_read_only', 'enum_options.name', 'enum_options.enabled']
export const optionsOf = (field: JsonObject): JsonObject[] => list<JsonObject>(field.enum_options).filter(({ enabled }) => enabled !== false)
/** The fields that the tasks of a project have. A free plan has none. */
export async function fieldsIn(parts: Asks, project: string): Promise<JsonObject[]> {
  const place = { path: '/projects/{project}/custom_field_settings', values: { project } }
  const query = { opt_fields: FIELD.map((name) => `custom_field.${name}`).join(','), limit: PAGE }
  const first = await get(parts, place, query, { takes: [402] })
  if (first.status === 402) return []
  const next = partOf(partOf(first.value, 'next_page'), 'offset')
  const rest = next === null ? [] : await pagesOf(parts, place, query)
  return (next === null ? many(first) : rest).map((setting) => setting.custom_field as JsonObject)
}

// ── What we have made ─────────────────────────────────────────────────────────

export const numbersIn = (known: JsonObject | null): string[] => list<string>(partOf(known, 'before'))
/** Whether it can be ours: it is no older than our attempt, and was not there before it. */
export const isOurs = ({ known, run }: Pick<FunctionParts, 'known' | 'run'>, me: string) => {
  const [before, from] = [new Set(numbersIn(known)), Date.parse(attemptAt(run)) - CLOCKS_MS]
  return (made: JsonObject): boolean => gidOf(made.created_by) === me && Date.parse(String(made.created_at)) >= from && !before.has(itsGid(made))
}
/** Whether something is not there any more. */
export const gone = (path: string, field: string, what?: string): AppFunction => async (parts) => {
  try {
    await get(parts, { path, values: { number: numberIn(parts.input, field, what) } }, { opt_fields: 'created_at' })
    return { found: [] }
  } catch (error) {
    if (isNotThere(error)) return { found: [{}] }
    throw error
  }
}

