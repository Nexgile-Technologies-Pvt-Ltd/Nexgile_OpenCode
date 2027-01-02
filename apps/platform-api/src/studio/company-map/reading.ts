/**
 * What the copies of the company map read and write in the files of a project (CMP-5). Pure: it runs in a process of its own (`../reading`), because a package can have 20 MB and a step 5,000
 * entries.
 */
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import { diffContents } from '@nexgile/agent-ontology/entry'
import { answerOf, type AnswerTable, type AnswerValue } from '@nexgile/agent-ontology/questions'
import { askableOf, checkQuestion, queryName, type Askable, type AskableNumber, type CheckedQuestion, workOnLines } from '@nexgile/agent-spec/asked'
import { checkPackage, type Finding } from '@nexgile/agent-spec/check'
import { bytesOfDraft, bytesOfWords, PackageMemory, readPackage, valueOfFile, wordsOf, type PackageFiles } from '@nexgile/agent-spec/files'
import { pathOfShared, takeEntries, type EntriesToTake, type EntryToTake, type SharedKind, type TakenEntries } from '@nexgile/agent-spec/library'
import { cellFields, columnTypeOf, fileOfRows, madeUpRows, readTable } from '@nexgile/agent-spec/own-tables'
import { RoleSchema, saidInTest, VISITOR_ROLE, type AgentPackage, type PackageTest } from '@nexgile/agent-spec/schema'
import { answerNumbers, isAcross } from '@nexgile/data-across/numbers'
import type { StudioMapChange, StudioTakeEffect } from '@nexgile/platform-client'
import { findingOf } from '../programs/receive.ts'
import type { Texts } from '../reading/tasks.ts'
import { contentOfFile } from '../ontology/file-content.ts'

const CONNECTIONS = 'connections.yaml'

export interface TakeFromMapTask extends Omit<EntriesToTake, 'entries'> {
  entries: ReadonlyArray<Omit<EntryToTake, 'here'>>
  /** The files that it reads: of each entry its own, and connections.yaml. Others are left alone. */
  files: Texts
  /** Connections that the project does not have yet, by their names, with the names of the sources. */
  add: ReadonlyArray<{ name: string; title: string }>
}
export type TakenFromMap = Omit<TakenEntries, 'sources'> & {
  /** What is written: every file that says something else than before. */
  files: Texts
  /** The connections that were added. */
  added: string[]
}

const textIn = (files: PackageFiles, path: string): string | null => { const bytes = files.get(path); return bytes === undefined ? null : wordsOf(bytes) }

export function takeFromMap({ entries, files, add, ...how }: TakeFromMapTask): TakenFromMap {
  const now: PackageFiles = new Map(files.map(([path, text]) => [path, bytesOfWords(text)]))
  const { sources, ...taken } = takeEntries({ ...how, entries: entries.map((entry) => ({ ...entry, here: textIn(now, pathOfShared(entry)) })) })
  const written: Texts = taken.entries.flatMap(({ content, ...key }): Texts => { const path = pathOfShared(key); return content === null || content === textIn(now, path) ? [] : [[path, content]] })
  const before = textIn(now, CONNECTIONS)
  const said = before === null ? {} : valueOfFile(CONNECTIONS, bytesOfWords(before))
  const connections = isGroup(said) && isGroup(said.connections) ? said.connections : {}
  // a source that only an entry names which nobody takes in the end is left out
  const added = add.filter(({ name }) => sources.includes(name) && !Object.hasOwn(connections, name))
  if (added.length > 0) {
    const next = { ...(isGroup(said) ? said : {}), connections: { ...connections, ...Object.fromEntries(added.map(({ name, title }) => [name, { kind: 'sql', title, access: 'person' }])) } }
    written.push([CONNECTIONS, wordsOf(bytesOfDraft(CONNECTIONS, next, before === null ? undefined : bytesOfWords(before)))])
  }
  return { ...taken, files: written, added: added.map(({ name }) => name) }
}
const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

// ── what it changes ──────────────────────────────────────────────────────────

export interface MapEffectTask extends TakeFromMapTask {
  /** `files` is the whole package here. */
  today: string
  /** So many tests and findings are named, and so many changes of each entry. */
  named: number
  changes: number
}
export interface MapEffect {
  /** What changes in each: of a file of the project's own with the same name, what would be different with the text of the map. */
  taken: Array<Omit<TakenEntries['entries'][number], 'content' | 'instead'> & { changes: StudioMapChange[]; moreChanges: number }>
  conflicts: TakenEntries['conflicts']
  broken: string[]
  added: string[]
  /** The roles of the project, for a table that is new in it. */
  roles: string[]
  tests: StudioTakeEffect['tests']
  findings: StudioTakeEffect['findings']
  moreFindings: number
}

/** What the same finding says, wherever its line stands now. */
const keyOf = ({ code, file, path, message }: Finding): string => JSON.stringify([code, file, path, message])
/** What a person compares: not who approved it. */
function saidIn(kind: SharedKind, id: string, text: string | null): ReturnType<typeof contentOfFile> | null {
  const value = text === null ? null : valueOfFile(pathOfShared({ kind, id }), bytesOfWords(text))
  return isGroup(value) ? contentOfFile(value, id) : null
}

export async function mapEffect({ today, named, changes: most, ...task }: MapEffectTask): Promise<MapEffect> {
  const now: PackageFiles = new Map(task.files.map(([path, text]) => [path, bytesOfWords(text)]))
  const { entries, conflicts, broken, files, added } = takeFromMap(task)
  const then: PackageFiles = new Map([...now, ...files.map(([path, text]) => [path, bytesOfWords(text)] as const)])
  const taken = entries.map(({ content, instead, ...entry }) => {
    const [before, after] = [saidIn(entry.kind, entry.id, textIn(now, pathOfShared(entry))), saidIn(entry.kind, entry.id, instead ?? content)]
    const all = before && after ? diffContents(before, after) : []
    return { ...entry, changes: all.slice(0, most).map(({ path, ...sides }) => ({ path: path.slice(), ...sides })), moreChanges: Math.max(0, all.length - most) }
  })
  // most files are the same before and after: each is read once
  const memory = new PackageMemory()
  const look = (of: PackageFiles): Finding[] => checkPackage(of, { cedar, apps: ALL_FACTS, most: Infinity, memory }).findings
  const all = files.length === 0 ? [] : look(then)
  // most packages have none, and then nobody asks which were there before
  const known = new Set(all.length === 0 ? [] : look(now).map(keyOf))
  const found = all.filter((one) => !known.has(keyOf(one)))
  const changed = taken.filter(({ becomes, changes }) => becomes !== 'new' && becomes !== 'conflict' && changes.length > 0)
  const isTable = taken.some(({ kind, becomes }) => kind === 'object' && becomes === 'new')
  return {
    taken, conflicts, broken, added, roles: isTable ? rolesIn(now, memory, named) : [], tests: await testsThen(now, then, new Set(changed.map(({ kind, id }) => `${kind}/${id}`)), today, named, memory),
    findings: found.slice(0, named).map(findingOf), moreFindings: Math.max(0, found.length - named),
  }
}

/** Every role that the project names: who may talk with an agent, who approves, who answers for something. Whoever has an account is an employee. Visitors of a website have none. */
function rolesIn(files: PackageFiles, memory: PackageMemory, most: number): string[] {
  const found = new Set<string>()
  const walk = (value: unknown): void => {
    if (typeof value === 'string') { if (RoleSchema.safeParse(value).success && value !== VISITOR_ROLE) found.add(value) } else if (typeof value === 'object' && value !== null) for (const one of Object.values(value)) walk(one)
  }
  walk(readPackage(files, memory).package.model)
  return ['role:employee', ...[...found].filter((role) => role !== 'role:employee').sort()].slice(0, most)
}

// ── the tests of the project ─────────────────────────────────────────────────

type Model = AgentPackage
type Shown = StudioTakeEffect['tests']['other'][number]['numbers'][number]

const plain = (text: string): string => text.normalize('NFKC').toLocaleLowerCase('en').replaceAll(/[^\p{L}\p{N}]+/gu, ' ').trim()
/** Everything that a person or a step says in this test, as words with one space between them. */
function wordsIn(test: PackageTest): string {
  const found: string[] = []
  const walk = (value: unknown): void => {
    if (typeof value === 'string') found.push(value)
    else if (typeof value === 'object' && value !== null) for (const one of Object.values(value)) walk(one)
  }
  walk([test.input, saidInTest(test).map(({ says }) => says), test.title])
  return ` ${plain(found.join(' . '))} `
}
/** By which words people ask for this number: its name, its other words, and the words of the company that stand for it. */
function namesOfNumber(model: Model, id: string): string[] {
  const number = model.numbers[id]
  const words = Object.values(model.words).filter(({ stands_for: stands }) => stands?.number === id).flatMap(({ title, also }) => [title, ...(also ?? [])])
  return [...new Set([number?.title, id.replaceAll('-', ' '), ...(number?.also ?? []), ...words].filter((one) => one !== undefined).map(plain).filter((one) => one !== ''))]
}

/** Every entry on which this one rests, and itself: `number/turnover`, `object/order`. */
function restsOf(model: Model, id: string): Set<string> {
  const all = new Set<string>()
  const objects = (name: string): void => { if (Object.hasOwn(model.objects, name)) all.add(`object/${name}`) }
  const things = (name: string): void => {
    if (!Object.hasOwn(model.things, name)) return objects(name)
    all.add(`thing/${name}`)
    for (const { object } of Object.values(model.things[name]!.in)) objects(object)
  }
  const number = (name: string): void => {
    const said = Object.hasOwn(model.numbers, name) ? model.numbers[name]! : null
    if (!said || all.has(`number/${name}`)) return
    all.add(`number/${name}`)
    if (said.object !== undefined) objects(said.object)
    if (said.rates) objects(said.rates.object)
    if (said.thing === undefined) return
    things(said.thing)
    // over a thing a formula can name others, with their links between them, and numbers
    for (const word of new Set([said.formula, said.where ?? '', said.day ?? ''].join(' ').match(/[a-z][a-z0-9_-]*/g))) { number(word.replaceAll('_', '-')); if (Object.hasOwn(model.things, word)) things(word) }
    for (const [name, link] of Object.entries(model.links)) if ([link.from, link.to].some((end) => ('thing' in end && end.thing !== undefined && all.has(`thing/${end.thing}`)) || ('object' in end && end.object !== undefined && all.has(`object/${end.object}`)))) all.add(`link/${name}`)
  }
  number(id)
  return all
}

/** The rows of a test as the program reads the file of a table, so that each value is what it is in a run. */
function tableOf(model: Model, id: string, rows: Parameters<typeof fileOfRows>[1]): AnswerTable | null {
  const object = model.objects[id]!
  const fields = cellFields(object.fields)
  const names = Object.keys(fields)
  const isFlag = names.map((name) => columnTypeOf(fields[name]!) === 'boolean')
  const read: Array<Record<string, AnswerValue>> = []
  const { problems } = readTable({ parts: new Map([[1, fileOfRows(fields, rows)]]), fields }, (cells) => {
    read.push(Object.fromEntries(names.map((name, place) => [name, isFlag[place] && cells[place] !== null ? cells[place] === 'true' : cells[place]!])))
  }, names)
  // whose rows they are is no matter here: the same person asks before and after
  return problems.length > 0 ? null : { fields, rows: read, zone: object.questions?.time_zone ?? 'UTC', seen: null }
}

/** One side of a comparison: the map of the package, and the rows of a test in its tables. */
interface Side {
  askable: Askable
  tables: ReadonlyMap<string, AnswerTable>
}
function sideOf(model: Model, test: PackageTest): Side | null {
  const given = madeUpRows(model, test)
  const tables = new Map<string, AnswerTable>()
  for (const rows of given.values()) for (const [id, lines] of Object.entries(rows)) {
    if (!Object.hasOwn(model.objects, id)) return null
    const table = tableOf(model, id, lines)
    if (!table) return null
    tables.set(id, table)
  }
  const seen = ({ tables: all, ...rest }: Askable): Askable => ({ ...rest, tables: all.map((table) => ({ ...table, seen: { where: null }, ...(table.thing && { thing: { ...table.thing, parts: table.thing.parts.map((part) => ({ ...part, table: { ...part.table, seen: { where: null } } })) } }) })) })
  const askable = askableOf({ ...model, examples: {} }, [...tables.keys()], () => true, undefined, { things: Object.keys(model.things), connections: [...given.keys()] })
  return { askable: seen(askable), tables }
}

/** A question goes to a table for which the test has no rows. */
class NoRows extends Error {}
/** The lines of an answer, or null when nobody can work it out here. */
async function linesOf({ askable, tables }: Side, query: string, today: string): Promise<ReadonlyArray<ReadonlyArray<string | null>> | null> {
  const found = checkQuestion(query, askable, { today, limit: 10_000, overLines: 10_000 })
  if (!found.ok) return null
  const ask = (question: CheckedQuestion) => answerOf(question, (id) => { const table = tables.get(id); if (!table) throw new NoRows(); return table }, { today })
  try {
    const worked = (rows: Parameters<typeof workOnLines>[1]) => workOnLines(found.question, rows, false).rows
    if (!isAcross(found.question)) return worked(ask(found.question))
    const { rows } = await answerNumbers(found.question, askable, (question) => Promise.resolve({ rows: ask(question), more: false }))
    return worked(rows)
  } catch {
    return null
  }
}

const isDay = ({ fields }: Askable['tables'][number], name: string): boolean => (fields[name] as { format?: unknown }).format !== undefined
const NO_TESTS: StudioTakeEffect['tests'] = { count: 0, other: [], otherCount: 0, unsure: [], unsureCount: 0 }
/** Fields by which the rows of a test are parted to see a difference that the total hides. */
const MOST_FIELDS = 12
/** The first place at which this number comes out differently. Null: nowhere. `unknown`: nobody can work it out on one of the sides. */
async function differenceIn(id: string, sides: readonly [Side, Side], titles: { title: string; field: (name: string) => string }, today: string): Promise<Shown | null | 'unknown'> {
  const name = queryName(id)
  const totals = await Promise.all(sides.map((side) => linesOf(side, `select ${name}`, today)))
  if (totals.includes(null)) return 'unknown'
  const [before, after] = totals.map((lines) => lines![0]?.[0] ?? null)
  if (before !== after) return { id, title: titles.title, by: null, before: before!, after: after! }
  const numbers = sides.map(({ askable }) => askable.numbers.find((one) => one.id === id))
  if (numbers.some((one) => !one)) return null
  const tables = sides.map(({ askable }, side) => askable.tables.find(({ id: own }) => own === (numbers[side] as AskableNumber).table)!)
  const fields = Object.entries(tables[0]!.fields).flatMap(([field, { type }]) => ((type === 'string' || type === 'boolean') && Object.hasOwn(tables[1]!.fields, field) ? [field] : []))
    // a country says more than a day
    .sort((one, other) => Number(isDay(tables[0]!, one)) - Number(isDay(tables[0]!, other))).slice(0, MOST_FIELDS)
  for (const field of fields) {
    const parted = await Promise.all(sides.map((side, at) => linesOf(side, `select ${field}, ${name} from ${tables[at]!.name} group by ${field}`, today)))
    if (parted.includes(null)) continue
    const [then, now] = parted.map((lines) => new Map(lines!.map(([key, value]) => [key ?? null, value ?? null])))
    for (const key of new Set([...then!.keys(), ...now!.keys()])) {
      if ((then!.get(key) ?? null) !== (now!.get(key) ?? null)) return { id, title: titles.title, by: `${titles.field(field)}: ${key ?? '–'}`, before: then!.get(key) ?? null, after: now!.get(key) ?? null }
    }
  }
  return null
}

/**
 * Which tests of the project would come out differently. A test has its own rows, so the numbers that it asks for are worked out over them with both texts: no database and no model is asked.
 * Where the words of a test name no number that changes, or nobody can work it out here, the test is one that somebody has to run.
 */
async function testsThen(now: PackageFiles, then: PackageFiles, changed: ReadonlySet<string>, today: string, named: number, memory: PackageMemory): Promise<StudioTakeEffect['tests']> {
  if (changed.size === 0 || ![...now.keys()].some((path) => path.startsWith('tests/'))) return NO_TESTS
  // a mistake in one file, such as in another test, hides nothing that the other files say
  const [before, after] = [now, then].map((files) => readPackage(files, memory).package.model as Model) as [Model, Model]
  const rests = new Map(Object.keys(before.numbers).map((id) => [id, restsOf(before, id)]))
  const touched = [...rests].flatMap(([id, on]) => ([...on, ...restsOf(after, id)].some((name) => changed.has(name)) ? [id] : []))
  const other: StudioTakeEffect['tests']['other'] = []
  const unsure: StudioTakeEffect['tests']['unsure'] = []
  let count = 0
  for (const [id, test] of Object.entries(before.tests)) {
    const rows = madeUpRows(before, test)
    if (rows.size === 0) continue
    count++
    const own = new Set([...rows.values()].flatMap((one) => Object.keys(one).map((object) => `object/${object}`)))
    const about = touched.filter((number) => [...rests.get(number)!].some((name) => own.has(name)))
    const isOwnChanged = [...own].some((name) => changed.has(name))
    if (about.length === 0 && !isOwnChanged) continue
    const says = wordsIn(test)
    const asksFor = Object.keys(before.numbers).filter((number) => namesOfNumber(before, number).some((name) => says.includes(` ${name} `)))
    const asks = asksFor.filter((number) => about.includes(number))
    // it asks for numbers that stay as they are
    if (asks.length === 0 && asksFor.length > 0) continue
    const day = test.at?.slice(0, 10) ?? today
    const sides = [sideOf(before, test), sideOf(after, test)] as const
    const title = test.title
    if (!sides[0] || !sides[1]) { unsure.push({ id, title }); continue }
    const numbers: Shown[] = []
    let isUnsure = asksFor.length === 0
    for (const number of asks) {
      const said = before.numbers[number]!
      const found = await differenceIn(number, sides as [Side, Side], { title: said.title, field: (name) => { const field = said.object === undefined ? undefined : before.objects[said.object]?.fields[name]; return (field as { title?: string } | undefined)?.title ?? name } }, day)
      if (found === 'unknown') isUnsure = true
      else if (found) numbers.push(found)
    }
    if (numbers.length > 0) other.push({ id, title, numbers })
    else if (isUnsure) unsure.push({ id, title })
  }
  return { count, other: other.slice(0, named), otherCount: other.length, unsure: unsure.slice(0, named), unsureCount: unsure.length }
}
