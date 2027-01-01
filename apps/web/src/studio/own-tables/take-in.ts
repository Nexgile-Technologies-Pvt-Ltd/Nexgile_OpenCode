/**
 * The tables of a file become a part of the project (DAT-6), without React: a business object for each sheet, with its columns and with who sees its rows, and
 * for the agents that were chosen the read to ask them with. Everything of it is a draft that somebody approves on the business map, as a table of a database is.
 * The same file again, with the rows of today, takes the place of its table and keeps what a person has said about it.
 */
import type { TFunction } from 'i18next'
import { rightInFile } from '@nexgile/agent-ontology/columns'
import { idFrom, type Command } from '@nexgile/agent-spec/edit'
import type { PackageFiles, PackageModel } from '@nexgile/agent-spec/files'
import { columnTypeOf, isJsonName, tableId } from '@nexgile/agent-spec/own-tables'
import {
  filePath, MOST_PARTS, nameOfPart, PACKAGE_LIMITS, sameWord, type Agent, type BusinessObject, type ColumnType, type Json, type ObjectField,
} from '@nexgile/agent-spec/schema'
import { withoutStrange } from '@nexgile/agent-spec/signs'
import { ownerOf } from '../edit/new-things'
import { toolsOf } from '../documents/shelf'
import { allowAsking, askingRead, freeRead, has, readsOn, runAll } from './asking'
import type { HowMeant, SeenColumn, SeenTable, Within } from './table-file'

type Fields = { [name: string]: Json }

/** `asked`: agents may use it. `person`: it says something about a person, and no question touches it. `closed`: no question touches it either. */
export type ColumnUse = 'asked' | 'person' | 'closed'
export const proposedUse = ({ isPersonal, isFreeText }: Pick<SeenColumn, 'isPersonal' | 'isFreeText'>): ColumnUse => (isPersonal ? 'person' : isFreeText ? 'closed' : 'asked')

export interface SheetToTake {
  at: number
  /** Null: the file has no sheets. */
  sheet: string | null
  /** The table around it, for a list inside of the rows of another one. */
  within?: Within
  table: Pick<SeenTable, 'columns' | 'count' | 'key'>
  /** What somebody chose, by the letter of the column. */
  uses: Readonly<Record<string, ColumnUse>>
  /** The table of the project whose place it takes. */
  before: BusinessObject | null
}

const placeOf = (name: string, sheet: string): string => `${isJsonName(name) ? 'list' : 'sheet'} "${sheet}"`
const stemOf = (name: string): string => name.replace(/\.(?:csv|tsv|txt|xlsx|xlsm|json|jsonl|ndjson)$/i, '')
/** What a list in a file of JSON is called: `returns, lines`. */
export const listName = (name: string, list: string | null): string => (list === null ? stemOf(name) : `${stemOf(name)}, ${list}`)
const cut = (text: string, most: number): string => [...withoutStrange(text).replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ')].slice(0, most).join('').trim()

const connectionOf = ({ connections }: PackageModel): string | undefined => Object.entries(connections?.connections ?? {}).find(([, { kind }]) => kind === 'tables')?.[0]
/** The objects whose rows came as a file, by their titles. */
export const tablesFromFiles = (model: PackageModel): BusinessObject[] =>
  Object.values(model.objects).filter(({ questions, table }) => table !== undefined && questions !== undefined && model.connections?.connections[questions.connection]?.kind === 'tables')
    .sort((one, other) => one.title.localeCompare(other.title, undefined, { numeric: true }) || (one.id < other.id ? -1 : 1))

/** The name of a file as an object remembers it. */
export const fileOf = ({ source }: Pick<BusinessObject, 'source'>): { name: string; place: string | null } | null => {
  const found = [source].flat().find(({ kind }) => kind === 'document')
  return found ? { name: found.ref, place: found.place ?? null } : null
}
/** Rows of a text of CSV, without its first line. A quoted value can go on in the next line. */
function rowsIn(text: string): number {
  let rows = 0
  let isQuoted = false
  for (let at = 0; at < text.length; at++) {
    const sign = text.charCodeAt(at)
    if (sign === 34) isQuoted = !isQuoted
    else if (sign === 10 && !isQuoted) rows++
  }
  return Math.max((text.endsWith('\n') ? rows : rows + 1) - 1, 0)
}
export interface FileOfTables {
  name: string
  /** 0: the file has none, it is one table. */
  sheets: number
  /** JSON has lists in place of sheets, and the file itself can be one of them. */
  lists: number
  rows: number
  /** The ids of its objects. */
  objects: string[]
}
/** The files that the tables came from, by their names. */
export function filesOfTables(model: PackageModel): FileOfTables[] {
  const rowsOf = new Map<string, number>()
  for (const [id, text] of Object.entries(model.tables)) {
    const table = id.replace(/\.\d+$/, '')
    rowsOf.set(table, (rowsOf.get(table) ?? 0) + rowsIn(text))
  }
  const files = new Map<string, FileOfTables>()
  for (const object of tablesFromFiles(model)) {
    const from = fileOf(object)
    const name = from?.name ?? object.title
    const one = files.get(name) ?? { name, sheets: 0, lists: 0, rows: 0, objects: [] }
    const isList = isJsonName(name)
    files.set(name, { name, sheets: one.sheets + (from?.place != null && !isList ? 1 : 0), lists: one.lists + (isList ? 1 : 0), rows: one.rows + (rowsOf.get(object.table!) ?? 0), objects: [...one.objects, object.id] })
  }
  return [...files.values()].sort((one, other) => one.name.localeCompare(other.name, undefined, { numeric: true }))
}
/** The table that came from this sheet of a file with this name. */
export function tableBefore(model: PackageModel, name: string, sheet: string | null): BusinessObject | null {
  const own = cut(name, PACKAGE_LIMITS.value)
  const same = tablesFromFiles(model).filter((object) => fileOf(object)?.name === own)
  const place = sheet === null ? null : cut(placeOf(name, sheet), PACKAGE_LIMITS.value)
  // a file with one sheet stays the same table when the sheet gets another name
  return same.find((object) => fileOf(object)!.place === place) ?? null
}

/** Which column of the file is which field of the table that is there, and the fields that have none any more. */
export function fieldsIn({ fields }: Pick<BusinessObject, 'fields'>, columns: readonly Pick<SeenColumn, 'letter' | 'name' | 'heading'>[]): { byLetter: ReadonlyMap<string, string>; missing: string[] } {
  const byLetter = new Map<string, string>()
  const missing: string[] = []
  const isSame = (one: string | null | undefined, other: string | null | undefined): boolean => one != null && other != null && sameWord(one) === sameWord(other)
  for (const [name, field] of Object.entries(fields)) {
    const free = columns.filter(({ letter }) => !byLetter.has(letter))
    const found = free.find(({ heading }) => isSame(heading, field.column)) ?? free.find((column) => column.name === name) ?? free.find(({ heading }) => isSame(heading, field.title))
    if (found) byLetter.set(found.letter, name)
    else missing.push(field.title ?? field.column ?? name)
  }
  return { byLetter, missing }
}

/** How the file is read when it takes the place of a table: with the kinds of its columns, and with its key. */
export function howAsBefore(object: BusinessObject, columns: readonly SeenColumn[]): Pick<HowMeant, 'types' | 'key'> {
  const { byLetter } = fieldsIn(object, columns)
  const types = [...byLetter].flatMap(([letter, name]): Array<[string, ColumnType]> => { const type = columnTypeOf(object.fields[name]!); return type === null ? [] : [[letter, type]] })
  const key = [...byLetter].filter(([, name]) => object.key.includes(name)).map(([letter]) => letter)
  return { ...(types.length > 0 && { types: Object.fromEntries(types) }), ...(key.length > 0 && { key }) }
}

/** `EUR` of "Target (EUR)", or of the sign beside each number. */
function currencyOf({ heading, unit }: Pick<SeenColumn, 'heading' | 'unit'>): string | null {
  const said = unit !== null ? moneyOf(unit) : null
  return said ?? moneyOf(/[([]([^)\]]+)[)\]]\s*$/.exec(heading ?? '')?.[1] ?? '') ?? moneyOf(/\b(EUR|USD|GBP|CHF)$/.exec(heading ?? '')?.[1] ?? '')
}
const SIGNS: Readonly<Record<string, string>> = { '€': 'EUR', '£': 'GBP', Euro: 'EUR' }
const KNOWN = new Set(['EUR', 'USD', 'GBP', 'CHF', 'PLN', 'CZK', 'SEK', 'NOK', 'DKK', 'HUF', 'RON', 'JPY', 'CNY', 'INR', 'CAD', 'AUD', 'TRY', 'BRL', 'MXN', 'SGD', 'HKD', 'NZD', 'ZAR', 'KRW', 'AED', 'SAR', 'ILS'])
const moneyOf = (text: string): string | null => { const word = text.trim(); return Object.hasOwn(SIGNS, word) ? SIGNS[word]! : KNOWN.has(word) ? word : null }

const SHAPES: Readonly<Record<ColumnType, Fields>> = {
  text: { type: 'string' }, whole: { type: 'integer' }, decimal: { type: 'string', format: 'decimal' }, date: { type: 'string', format: 'date' }, time: { type: 'string', format: 'date-time' }, boolean: { type: 'boolean' },
}

/** One column as a field of a new object. `isKey`: it names a row, of this table or of another one. `title`: no other one of the table has it. */
function fieldFrom(t: TFunction, column: SeenColumn, use: ColumnUse, isKey: boolean, title: string): Fields {
  const { type, hasGaps, unit, examples, heading, name } = column
  const currency = type === 'whole' || type === 'decimal' ? currencyOf(column) : null
  const right = rightInFile({ name: heading ?? name, type }, isKey)
  return {
    ...(currency === null ? SHAPES[type] : { ...SHAPES.decimal, currency }),
    ...(hasGaps && { nullable: true }),
    title,
    ...(unit === '%' && { description: t('studio.ownTables.made.share') }),
    ...(use === 'person' && { personal: true }),
    agents_may: use === 'asked' ? (currency === null ? right : right.map((one) => (one === 'group' || one === 'join' ? 'add_up' : one)).filter((one, at, all) => all.indexOf(one) === at)) : 'never',
    ...(use === 'asked' && examples !== null && { examples }),
  }
}

/** Each title once: two columns with one name would be one word with two meanings. */
function titlesOf(names: ReadonlyArray<string>, taken: Iterable<string> = []): string[] {
  const seen = new Set([...taken].map(sameWord))
  return names.map((name) => {
    let own = cut(name, PACKAGE_LIMITS.title - 5)
    for (let count = 2; seen.has(sameWord(own)); count++) own = `${cut(name, PACKAGE_LIMITS.title - 5)} (${count})`
    seen.add(sameWord(own))
    return own
  })
}

// --- Who may ask --------------------------------------------------------------------------------------------------------------------------

const readsOf = (model: PackageModel) => readsOn(model, connectionOf(model))
/** The agents that ask tables from files already. A new table comes to the same read, so they can ask about it too. */
export const askersOf = (model: PackageModel): Agent[] => { const reads = readsOf(model); return Object.values(model.agents).filter((agent) => reads.some((read) => has(agent, read))) }

/** The roles to choose from: of the people who talk with the agents, and those that see rows of a table already. */
export function rolesIn({ agents, objects }: PackageModel): string[] {
  const roles = [...Object.values(agents).flatMap(({ chat }) => chat?.open_to ?? []), ...Object.values(objects).flatMap(({ questions }) => questions?.rows.map(({ who }) => who) ?? [])]
  return [...new Set(roles)].sort()
}

/** By which clock a day with a time in a file is meant: by that of the agent, or of whatever else the project does. */
export function zoneIn({ agents, workflows }: PackageModel, agent: string | null): string {
  const asked = agent !== null && Object.hasOwn(agents, agent) ? agents[agent]!.chat?.time_zone : undefined
  return asked ?? Object.values(agents).find(({ chat }) => chat !== undefined)?.chat?.time_zone ?? Object.values(workflows)[0]?.time_zone ?? 'UTC'
}

// --- What changes -------------------------------------------------------------------------------------------------------------------------

export interface Taken {
  ok: true
  files: PackageFiles
  /** How the rows are written: under which id, and what stands above each column. */
  tables: Array<{ at: number; id: string; names: string[] }>
  /** The ids of the objects, in the order of the sheets. */
  objects: string[]
}
export type NotTaken = { ok: false; code: 'too_many_tables'; most: number } | { ok: false; code: 'refused'; message: string }

export interface TakeIn {
  name: string
  sheets: readonly SheetToTake[]
  roles: readonly string[]
  agents: readonly string[]
  /** As the year, the month and the day. */
  day: string
}

export function takeIn(t: TFunction, { files: before, model }: { files: PackageFiles; model: PackageModel }, { name, sheets, roles, agents, day }: TakeIn): Taken | NotTaken {
  const commands: Command[] = []
  const connections = model.connections?.connections ?? {}
  let connection = connectionOf(model)
  if (connection === undefined) {
    connection = idFrom('files', 'files', new Set(Object.keys(connections)))
    commands.push({ do: 'addThing', part: 'connections', id: connection, value: { kind: 'tables', title: t('studio.ownTables.made.connection'), access: 'itself' } })
  }
  const owner = ownerOf(before)
  const ref = cut(name, PACKAGE_LIMITS.value)
  const asDraft = (place?: string): Fields => ({ state: 'draft', source: { kind: 'document', ref, ...(place !== undefined && { place }) }, ...(owner !== undefined && { owner }), valid: { from: day, until: null } })

  const taken = new Set([...Object.keys(model.objects), ...Object.keys(model.tables).map((id) => id.replace(/\.\d+$/, ''))])
  const titled = Object.values(model.objects).filter(({ questions }) => questions !== undefined).map(({ title }) => title)
  const news = sheets.filter((one) => one.before === null)
  const titles = titlesOf(news.map(({ sheet }) => (sheet === null || (sheets.length === 1 && news.length === 1) ? stemOf(name) : isJsonName(name) ? listName(name, sheet) : `${stemOf(name)}: ${sheet}`)), titled)
  const tables: Taken['tables'] = []
  const objects: string[] = []
  for (const one of sheets) {
    const { at, sheet, within, table: { columns, key }, uses } = one
    const chosenUse = (column: SeenColumn): ColumnUse => uses[column.letter] ?? proposedUse(column)
    if (one.before) {
      const { id, table, fields } = one.before
      const { byLetter } = fieldsIn(one.before, columns)
      const free = columns.filter(({ letter }) => !byLetter.has(letter))
      const newTitles = titlesOf(free.map(({ heading, letter }) => heading ?? letter), Object.entries(fields).map(([field, { title }]) => title ?? field))
      const used = new Set(Object.keys(fields))
      const nameOf = new Map<string, string>()
      for (const [index, column] of free.entries()) {
        let own = column.name
        for (let count = 2; used.has(own); count++) own = `${column.name}_${count}`
        used.add(own)
        nameOf.set(column.letter, own)
        commands.push({ do: 'setField', file: filePath('objects', id), path: ['fields', own], value: fieldFrom(t, column, chosenUse(column), false, newTitles[index]!) })
      }
      for (const { letter, hasGaps } of columns) {
        const field = byLetter.get(letter)
        if (hasGaps && field !== undefined && fields[field]!.nullable !== true) commands.push({ do: 'setField', file: filePath('objects', id), path: ['fields', field, 'nullable'], value: true })
      }
      tables.push({ at, id: table!, names: columns.map(({ letter }) => { const field = byLetter.get(letter); return field === undefined ? nameOf.get(letter)! : (fields[field]!.column ?? field) }) })
      objects.push(id)
      continue
    }
    const title = titles[news.indexOf(one)]!
    const id = tableId(sheet === null || sheets.length === 1 ? stemOf(name) : `${stemOf(name)} ${sheet}`, taken)
    taken.add(id)
    const own = titlesOf(columns.map(({ heading, letter }) => heading ?? t('studio.ownTables.made.column', { letter })))
    commands.push({
      do: 'addThing', part: 'objects', id,
      value: {
        title,
        description: sheet === null ? t('studio.ownTables.made.about', { file: ref }) : t(isJsonName(name) ? 'studio.ownTables.made.aboutList' : 'studio.ownTables.made.aboutSheet', { file: ref, sheet: cut(sheet, PACKAGE_LIMITS.title) }),
        table: id, key: [...key],
        fields: Object.fromEntries(columns.map((column, index) => [column.name, fieldFrom(t, column, chosenUse(column), key.includes(column.name) || column.name === within?.column, own[index]!)])),
        questions: { connection, rows: roles.slice(0, PACKAGE_LIMITS.roleRows).map((who) => ({ who, all: true })) },
        ...asDraft(sheet === null ? undefined : cut(placeOf(name, sheet), PACKAGE_LIMITS.value)),
      },
    })
    tables.push({ at, id, names: columns.map((column) => column.name) })
    objects.push(id)
  }

  commands.push(...linksOf(t, model, sheets, objects, asDraft))

  const reads = readsOf(model)
  const asking = agents.flatMap((id) => (Object.hasOwn(model.agents, id) ? [model.agents[id]!] : []))
  const added = objects.filter((id) => !Object.hasOwn(model.objects, id))
  const wanted = new Set(asking.flatMap((agent) => reads.filter((read) => has(agent, read))))
  let shared = [...wanted][0]?.id ?? reads[0]?.id
  if (reads[0] && asking.some((agent) => !reads.some((read) => has(agent, read)))) wanted.add(reads.find(({ id }) => id === shared)!)
  for (const { id, call } of wanted) {
    const asked = [...call.question, ...added]
    if (asked.length > PACKAGE_LIMITS.askedTables) return { ok: false, code: 'too_many_tables', most: PACKAGE_LIMITS.askedTables }
    if (added.length > 0) commands.push({ do: 'setField', file: filePath('reads', id), path: ['call', 'question'], value: asked })
  }
  if (asking.length > 0 && shared === undefined) {
    if (added.length > PACKAGE_LIMITS.askedTables) return { ok: false, code: 'too_many_tables', most: PACKAGE_LIMITS.askedTables }
    shared = freeRead(model, 'ask-tables')
    commands.push({ do: 'addThing', part: 'reads', id: shared, value: askingRead(connection, objects, { title: t('studio.ownTables.made.read'), description: t('studio.ownTables.made.readAbout') }, asDraft()) })
  }
  const allowed: Array<{ agent: string; read: string }> = []
  for (const agent of asking) {
    const own = reads.find((read) => has(agent, read))?.id ?? shared!
    if (own === shared && !toolsOf(agent).includes(`read:${own}`)) commands.push({ do: 'setField', file: filePath('agents', agent.id), path: ['tools'], value: [...toolsOf(agent), `read:${own}`] })
    allowed.push({ agent: agent.id, read: own })
  }

  const done = runAll(before, commands)
  if (!done.ok) return { ok: false, code: 'refused', message: done.problem.message }
  const open = allowAsking(done.files, allowed, added.length === 0 ? [] : roles)
  if (!open.ok) return { ok: false, code: 'refused', message: open.problem.message }
  return { ok: true, files: open.files, tables, objects }
}

/** A list inside of the rows of another table belongs to them, so a question can go over both. `objects`: the ids, in the order of the sheets. */
function linksOf(t: TFunction, model: PackageModel, sheets: readonly SheetToTake[], objects: readonly string[], asDraft: () => Fields): Command[] {
  const taken = new Set(Object.keys(model.links))
  return sheets.flatMap(({ within, before, table }, index): Command[] => {
    const at = within ? sheets.findIndex((one) => one.at === within.at) : -1
    if (at < 0) return []
    const [own, above] = [objects[index]!, objects[at]!]
    if (Object.values(model.links).some(({ from, to }) => from.object === own && to.object === above)) return []
    // a table that was there before calls its columns as somebody wrote them
    const fieldOf = (object: BusinessObject | null, columns: readonly SeenColumn[], name: string): string => (object ? fieldsIn(object, columns).byLetter.get(columns.find((column) => column.name === name)!.letter) : undefined) ?? name
    const id = idFrom(`${own}-${above}`, 'link', taken)
    taken.add(id)
    const other = sheets[at]!
    return [{
      do: 'addThing', part: 'links', id,
      value: { title: t('studio.ownTables.made.link'), from: { object: own, fields: [fieldOf(before, table.columns, within!.column)] }, to: { object: above, fields: [fieldOf(other.before, other.table.columns, within!.of)] }, many: 'from', ...asDraft() },
    }]
  })
}

/** The files with the rows of one table, and those of its rows from before that nobody needs any more. */
export function rowFiles(files: PackageFiles, id: string, texts: readonly string[]): { set: Array<{ path: string; content: string }>; gone: string[] } {
  const paths = Array.from({ length: MOST_PARTS }, (_, at) => filePath('tables', nameOfPart(id, at + 1)))
  return { set: texts.map((content, at) => ({ path: paths[at]!, content })), gone: paths.slice(texts.length).filter((path) => files.has(path)) }
}
