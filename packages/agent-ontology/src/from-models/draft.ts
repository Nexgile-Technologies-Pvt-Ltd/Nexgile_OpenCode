/**
 * From a model to the finds that the map takes in. A table is looked for in the connected sources, and its columns come from there. Where no source has
 * it, the draft says what the file and its formulas say. Each formula is checked against its table, and what does not fit is listed and never bent.
 */
import { checkNumber } from '@nexgile/agent-spec/meanings'
import { MAX_EXPRESSION_LENGTH, type Expr } from '@nexgile/agent-spec/expr'
import { PACKAGE_LIMITS, textProblem, type ObjectField, type Source } from '@nexgile/agent-spec/schema'
import { withoutStrange } from '@nexgile/agent-spec/signs'
import { contentTextOrNull } from '../entry/canonical.ts'
import type { EntryContent, EntryFields } from '../entry/entry.ts'
import { idFrom } from '../entry/map.ts'
import type { Find } from '../entry/merge.ts'
import type { OpenPoint } from '../entry/open.ts'
import { placeOf, type ColumnDescription, type ColumnKind, type TableDescription } from '../from-sql/describe.ts'
import { descriptionFrom, isOrder, type FieldDraft } from '../from-sql/fields.ts'
import { Names, titleFrom, wordsOf } from '../from-sql/names.ts'
import { fieldForColumn, objectDraft } from '../from-sql/objects.ts'
import { functionsIn, withWhere } from './formula.ts'
import { inFullOf, movesOfField, type MovesOf } from './kept.ts'
import { FORMAT_NAMES, type Left, type Lies, type Place, type Said, type TheirField, type TheirModel, type TheirNumber, type TheirTable } from './model.ts'
import { Notes, type Columns } from './scope.ts'
import { columnsOf, tablesOf, write, type ColumnName } from './tree.ts'
import { NOTES_OF_LOW_RISK, sayNote, Untold, type Note, type WhyCode } from './why.ts'

/** A table of a source that is connected, as the product knows it already. */
export interface KnownTable {
  /** The source, by the name that the map has for it. */
  source: string
  /** The database, catalogue or project in which it lies, when the source has several. */
  database?: string
  table: TableDescription
  /** The object that the map has for it. */
  object?: EntryContent
  /** Nobody has touched that object since a machine wrote it, and nobody approved it: what the company says in its own model is better. */
  isUntouched?: boolean
  /** What a machine found last for that object. */
  found?: EntryFields
  /** Columns of it that somebody closed, in whole or in part. No number counts them. */
  closed?: ReadonlySet<string>
}
/** One table of one source. */
export interface TableAt {
  source: string
  database?: string
  schema: string
  name: string
}

export interface FromModel {
  model: TheirModel
  /** What the map calls the model: each entry names it as its source, so a newer file with the same name finds them again. */
  ref: string
  readAt: string
  tables?: readonly KnownTable[]
  /** Which table a person chose where several have the name that the model says, by the id of the table in the model. Null: none of them. */
  which?: ReadonlyMap<string, TableAt | null>
}

/** A number that came in, with everything that a person compares before it is taken. */
export interface NumberFound {
  /** Its place in `finds`. */
  find: number
  name: string
  place: Place
  said: string
  /** What it does not say of itself. */
  notes: Note[]
  /** Where its table lies. Null: the table is not connected here. */
  source: string | null
}

export interface Counted {
  /** So many the file has. */
  there: number
  /** So many are in an entry. */
  taken: number
  /** So many are in `left`. */
  left: number
}

export interface ModelDrafts {
  finds: Find[]
  numbers: NumberFound[]
  left: Left[]
  /** Tables of the model that no connected source has (`fits` is empty), or several have: then a person says which one is meant. `id`: what `which` calls it. */
  unmatched: { id: string; table: string; lies: string; fits: TableAt[] }[]
  counts: { tables: Counted; fields: Counted; links: Counted; numbers: Counted }
  /** So many objects of the map to which the model adds nothing. They are not among the finds. */
  same: number
}

const upTo = (text: string, max: number): string => ([...text].length <= max ? text : `${[...text].slice(0, max - 1).join('')}…`)
/** A name of the file as one line that an entry may hold. Names are data: nothing that hides or turns a text comes along. */
export const lineFrom = (text: string | undefined, max: number = PACKAGE_LIMITS.title): string | undefined => {
  const line = text === undefined ? '' : withoutStrange(text.toWellFormed()).replace(/\s+/gu, ' ').trim()
  return line === '' || textProblem(upTo(line, max), 'one') !== null ? undefined : upTo(line, max)
}
/** A formula as it stands in the file, without signs that nobody can see. */
const quoteFrom = (said: string): string => upTo(withoutStrange(said.slice(0, 4 * PACKAGE_LIMITS.quote).toWellFormed().replace(/\r\n?/g, '\n')).trim(), PACKAGE_LIMITS.quote)
/** "Net turnover", "GrossMargin" and "GMV" are written for people. "NET_TURNOVER" and "TURNOVER" come from a database. */
const isWritten = (name: string): boolean => /[\s\p{Lu}]/u.test(name.slice(1)) && !/_/.test(name) && (/[\s\p{Ll}]/u.test(name) || /\d/.test(name) || [...name].length <= 4)
const titleOfName = (name: string): string => lineFrom(isWritten(name) ? name : titleFrom(wordsOf(name), name)) ?? 'No name'
/** An agent reads the title of an entry in every answer, so one that speaks to a program is none. */
const titleOf = (said: Said, name: string): string => { const line = lineFrom(said.title); return line === undefined || isOrder(line) ? titleOfName(name) : line }
/** In some programs people write the name of a table themselves, and it can be an order too. Then it is called what the source calls it. */
const titleOfTable = (table: TheirTable): string => { const title = titleOf(table, table.name); return isOrder(title) && table.lies !== null ? titleOfName(table.lies.name) : title }
/** "orders" is the number of orders, and not one of them. */
const titleOfNumber = ({ title, name }: TheirNumber): string => {
  const line = lineFrom(title)
  return line !== undefined && !isOrder(line) ? line : (lineFrom(isWritten(name) ? name : wordsOf(name).join(' ').replace(/^./u, (first) => first.toUpperCase())) ?? 'No name')
}
const hasOrder = (...said: readonly (Said & { name?: string; column?: string })[]): boolean => said.some(({ title, description, name, column }) => [title, description, name, column].some(isOrder) || (name !== undefined && isOrder(titleOfName(name))) || (column !== undefined && isOrder(titleOfName(column))))

/** Other words that are no order to a model, each once, and never the title again. */
function otherWords(words: readonly (string | undefined)[], title: string): string[] {
  const seen = new Set([plain(title)])
  const kept: string[] = []
  for (const word of words) {
    const line = lineFrom(word)
    if (line === undefined || isOrder(line) || seen.has(plain(line))) continue
    seen.add(plain(line))
    kept.push(line)
  }
  return kept.slice(0, PACKAGE_LIMITS.otherNames)
}
const plain = (text: string): string => text.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()

const sameLetters = (left: string, right: string): boolean => left.toLowerCase() === right.toLowerCase()

/** The tables of the sources that this can be. A file often leaves the database or the schema out, and its capitals are seldom those of the database. */
function fitting(lies: Lies, known: readonly KnownTable[]): KnownTable[] {
  const fits = known.filter(({ table, database }) => sameLetters(table.name, lies.name) && (lies.schema === undefined || sameLetters(table.schema, lies.schema)) && (lies.database === undefined || database === undefined || sameLetters(database, lies.database)))
  const exact = fits.filter(({ table }) => table.name === lies.name && (lies.schema === undefined || table.schema === lies.schema))
  return exact.length > 0 && exact.length < fits.length ? exact : fits
}

/** One table of the map, which several tables of a model can be: the customers of an order, and those of a delivery. */
interface Table {
  theirs: TheirTable[]
  known: KnownTable | null
  /** What the source says, or what the file and its formulas say. */
  described: TableDescription
  /** The object of the map, or the draft of it. */
  content: EntryContent
  find: Find | null
  /** Whether the draft may say what agents may do with this field. Where a person said it, or approved it, that stays. */
  mayGive(field: string): boolean
}

const liesAs = (lies: Lies | null): string => (lies === null ? '' : [lies.database, lies.schema, lies.name].filter((part) => part !== undefined).join('.'))

/** Words in the name of a column that say what it holds, for a file that does not. */
const kindByName = (column: string): ColumnKind => {
  const words = wordsOf(column)
  return /^(?:is|has)$/.test(words[0] ?? '') ? 'boolean' : words.some((word) => /^(?:date|day|datum|tag)$/.test(word)) ? 'date' : words.some((word) => /^(?:at|time|timestamp|ts)$/.test(word)) ? 'moment' : 'text'
}

/** What is known about the columns of all tables. Of a table that no source has, the formulas tell more with each number. */
class Known implements Columns {
  private readonly learned = new Map<string, Map<string, ColumnKind>>()
  private readonly described = new Map<string, Map<string, ColumnDescription>>()
  private readonly said = new Map<string, Map<string, TheirField>>()

  constructor(model: TheirModel, known: ReadonlyMap<string, KnownTable | null>) {
    for (const { id, fields } of model.tables) {
      const table = known.get(id)
      if (table) this.described.set(id, new Map(table.table.columns.flatMap((column) => [[column.name, column], [column.name.toLowerCase(), column]])))
      this.said.set(id, new Map(fields.map((field) => [field.column, field])))
    }
  }
  column({ table, field }: ColumnName): ColumnDescription | undefined { const columns = this.described.get(table); return columns?.get(field) ?? columns?.get(field.toLowerCase()) }
  kindOf(name: ColumnName): ColumnKind | undefined {
    if (this.described.has(name.table)) return this.column(name)?.kind
    return this.said.get(name.table)?.get(name.field)?.kind ?? this.learned.get(name.table)?.get(name.field)
  }
  isKnown({ table }: ColumnName): boolean { return this.described.has(table) }
  canBeMissing(name: ColumnName): boolean { return this.column(name)?.nullable ?? true }
  isLearned({ table, field }: ColumnName): boolean { return !this.described.has(table) && this.said.get(table)?.get(field)?.kind === undefined }
  learn(name: ColumnName, kind: ColumnKind): void {
    if (this.described.has(name.table)) return
    const own = this.learned.get(name.table) ?? new Map<string, ColumnKind>()
    this.learned.set(name.table, own.set(name.field, kind))
  }
  learnedIn(table: string): ReadonlyMap<string, ColumnKind> { return this.learned.get(table) ?? new Map() }
}

const tableAt = ({ source, database, table: { schema, name } }: KnownTable): TableAt => ({ source, ...(database === undefined ? {} : { database }), schema, name })
const isAt = (one: KnownTable, at: TableAt): boolean => one.source === at.source && one.database === at.database && one.table.schema === at.schema && one.table.name === at.name

export function draftFromModel({ model, ref, readAt, tables: known = [], which = new Map() }: FromModel): ModelDrafts {
  const left: Left[] = [...model.left]
  const format = FORMAT_NAMES[model.format]
  // the map finds an entry again by its place, so two parts with one name have to have two
  const files = new Map<string, Set<string>>()
  for (const { place } of [...model.tables, ...model.links, ...model.numbers]) files.set(place.at, (files.get(place.at) ?? new Set()).add(place.file))
  const placeIn = ({ file, at }: Place): string => (files.get(at)!.size > 1 ? `${at} (${file})` : at)
  const sourceIn = (place: Place, said?: string): Source => {
    const quote = said === undefined ? undefined : quoteFrom(said)
    return {
      kind: 'code', ref: lineFrom(ref, PACKAGE_LIMITS.value)!, place: lineFrom(placeIn(place), PACKAGE_LIMITS.value) ?? 'model', read_at: readAt,
      ...(quote ? { quote } : {}), found_by: { method: 'description' },
    }
  }

  // which table of which source each one is
  const matches = new Map<string, KnownTable | null>()
  const unmatched: ModelDrafts['unmatched'] = []
  for (const table of model.tables) {
    const fits = table.lies === null ? [] : fitting(table.lies, known)
    const chosen = which.get(table.id)
    const one = fits.length === 1 && chosen !== null ? fits[0]! : chosen ? fits.find((fit) => isAt(fit, chosen)) ?? null : null
    matches.set(table.id, one)
    if (one === null) unmatched.push({ id: table.id, table: titleOfTable(table), lies: liesAs(table.lies), fits: fits.map(tableAt) })
  }
  const columns = new Known(model, matches)

  // the numbers first: they tell what a column holds when nobody else does
  const translated = model.numbers.map((number) => {
    const notes = new Notes()
    try { return { number, notes, ...number.translate(columns, notes) } } catch (error) {
      if (!(error instanceof Untold)) throw error
      left.push({ kind: 'number', name: number.title ?? number.name, place: number.place, why: error.why, said: number.said })
      return null
    }
  }).filter((one) => one !== null)

  // the objects
  const joined = new Map<string, Set<string>>()
  for (const { from, to } of model.links) for (const end of [from, to]) for (const column of end.columns) joined.set(end.table, (joined.get(end.table) ?? new Set()).add(column))
  const byPlace = new Map<string, TheirTable[]>()
  for (const table of model.tables) {
    const match = matches.get(table.id)
    const place = match ? JSON.stringify(['known', match.source, match.database ?? '', match.table.schema, match.table.name]) : table.lies === null ? JSON.stringify(['made', table.id]) : JSON.stringify(['said', liesAs(table.lies).toLowerCase()])
    const before = byPlace.get(place)
    if (before) before.push(table)
    else byPlace.set(place, [table])
  }
  const finds: Find[] = []
  const tables = new Map<string, Table>()
  const names = new Names(model.tables.map(({ id, lies }) => ({ schema: matches.get(id)?.table.schema ?? lies?.schema ?? '', name: lies?.name ?? id })))
  const ids = new Map<string, number>()
  const idOf = (title: string, kind: Find['kind']): string => {
    const wish = idFrom(title, kind)
    let id = wish
    let at = ids.get(`${kind}/${wish}`) ?? 1
    while (ids.has(`${kind}/${id}`)) id = `${wish.slice(0, 55)}-${++at}`
    ids.set(`${kind}/${wish}`, at)
    ids.set(`${kind}/${id}`, ids.get(`${kind}/${id}`) ?? 1)
    return id
  }
  // what the map has already keeps its id, whatever comes before it in the file
  for (const match of matches.values()) if (match?.object) ids.set(`object/${match.object.id}`, 1)
  const usedBy = Map.groupBy(translated.flatMap(({ formula, day }) => [...columnsOf(formula), ...(day ? [day] : [])]), ({ table }) => table)
  for (const given of byPlace.values()) {
    // the one that has all rows, and the most to say, gives its name to the object
    const theirs = given.toSorted((left, right) => Number(left.isPart ?? false) - Number(right.isPart ?? false) || right.fields.length - left.fields.length)
    const [first] = theirs as [TheirTable]
    const match = matches.get(first.id) ?? null
    const described = match?.table ?? describedBy(theirs, columns, joined, usedBy)
    const table: Table = { theirs, known: match, described, content: { id: '', title: '' }, find: null, mayGive: () => true }
    if (match?.object) withTheirWords(table, match, { ref: lineFrom(ref, PACKAGE_LIMITS.value)!, ofModel: sourceIn(first.place), left })
    else {
      const find = objectOf(table, names, { readAt, format, source: match?.source ?? null, linked: new Set(theirs.flatMap(({ id }) => [...(joined.get(id) ?? [])])), sourceIn })
      find.content.id = idOf(find.content.title, 'object')
      table.find = find
      table.content = find.content as EntryContent
    }
    if (table.find) finds.push(table.find)
    for (const { id, fields } of theirs) {
      tables.set(id, table)
      for (const field of fields) if (fieldForColumn(table.content, columnIn(described, field.column)) === null) left.push({ kind: 'field', name: `${first.name}.${field.column}`, place: field.place, why: isGone(table, field.column) ? { code: 'does_not_fit', name: `its table has no column "${field.column}"` } : described.columns.length > PACKAGE_LIMITS.fields ? { code: 'too_many_fields' } : { code: 'does_not_fit', name: `${notInObject(table)} "${field.column}"` } })
    }
  }

  // the links
  let linksTaken = 0
  const said = new Set<string>()
  for (const link of model.links) {
    const [from, to] = [tables.get(link.from.table), tables.get(link.to.table)]
    const stays = (code: WhyCode, name?: string) => left.push({ kind: 'link', name: link.title ?? link.name, place: link.place, why: name === undefined ? { code } : { code, name } })
    if (!from || !to) { stays('link_without_end'); continue }
    const [fromFields, toFields] = [[from, link.from.columns], [to, link.to.columns]].map(([table, list]) => (list as string[]).map((column) => fieldForColumn((table as Table).content, columnIn((table as Table).described, column))))
    const gone = [...fromFields!.flatMap((name, at) => (name === null ? [link.from.columns[at]!] : [])), ...toFields!.flatMap((name, at) => (name === null ? [link.to.columns[at]!] : []))]
    if (gone.length > 0) { stays('does_not_fit', `there is no column ${gone.map((name) => `"${name}"`).join(', ')}`); continue }
    if (from === to && fromFields!.join('\n') === toFields!.join('\n')) { stays('link_to_itself'); continue }
    if (fromFields!.length > PACKAGE_LIMITS.keyParts) { stays('link_by_formula'); continue }
    const role = lineFrom(link.role)
    linksTaken++
    // several files can say the same about two tables
    const same = JSON.stringify([from.content.id, to.content.id, link.many, ...fromFields!.map((name, at) => [name, toFields![at]]).sort()])
    if (said.has(same)) continue
    said.add(same)
    finds.push({
      kind: 'link',
      content: {
        id: idOf(`${from.content.id} ${role ?? ''} ${to.content.id}`, 'link'),
        title: upTo(lineFrom(link.title) ?? `${from.content.title} → ${to.content.title}${role ? ` (${role})` : ''}`, PACKAGE_LIMITS.title),
        ...descriptionFrom(link.description),
        from: { object: from.content.id, fields: fromFields }, to: { object: to.content.id, fields: toFields }, many: link.many,
        source: sourceIn(link.place),
      },
      open: [{ kind: 'guess', code: 'link_of_model', risk: 'middle', text: `The model of ${format} says that these belong together. Nobody has looked yet whether the values of both sides fit.` }],
    })
  }

  // the numbers
  const numbers: NumberFound[] = []
  const names_ = Map.groupBy(translated, ({ number }) => plain(titleOfNumber(number)))
  for (const { number, notes, formula: whole, day } of translated) {
    const stays = (code: WhyCode, name?: string) => left.push({ kind: 'number', name: number.title ?? number.name, place: number.place, why: name === undefined ? { code } : { code, name: upTo(name, 200) }, said: number.said })
    const used = columnsOf(whole)
    const names = tablesOf(whole)
    const over = [...new Set(names.map((table) => tables.get(table)))]
    if (over.length !== 1 || !over[0]) {
      if (over.length > 1) stays('several_tables', names.map((name) => tables.get(name)?.content.title ?? name).join(', '))
      else stays('no_number')
      continue
    }
    const [table] = over as [Table]
    if (table.known === null && table.theirs.every(({ lies }) => lies === null)) { stays('made_table'); continue }
    const gone = used.filter((name) => fieldForColumn(table.content, columnIn(table.described, name.field)) === null)
    if (gone.length > 0) { stays('does_not_fit', `${gone.some(({ field }) => isGone(table, field)) ? 'its table has no column' : notInObject(table)} ${[...new Set(gone.map(({ field }) => `"${field}"`))].join(', ')}`); continue }
    const closed = [...used, ...(day ? [day] : [])].flatMap(({ table: of, field }) => { const column = columnIn(table.described, field); return tables.get(of) === table && table.known?.closed?.has(column) ? [`"${column}"`] : [] })
    if (closed.length > 0) { stays('closed_column', [...new Set(closed)].join(', ')); continue }
    const fieldOf = ({ field }: ColumnName): string => fieldForColumn(table.content, columnIn(table.described, field))!
    // a model divides the cents itself, and the table has the amounts in full
    const moves: MovesOf = ([, field]) => movesOfField(fieldsIn(table.content)[fieldOf({ table: '', field: field! })] as ObjectField | undefined)
    const { formula, where } = withWhere(inFullOf(whole, moves))
    const [formulaText, whereText] = [write(formula, fieldOf), where && write(where, fieldOf)]
    if (Math.max(formulaText.length, whereText?.length ?? 0) > MAX_EXPRESSION_LENGTH) { stays('too_large'); continue }
    const dayField = day && tables.get(day.table) === table ? fieldForColumn(table.content, columnIn(table.described, day.field)) : null
    const unit = lineFrom(number.unit, PACKAGE_LIMITS.unit)
    const draft = { formula: formulaText, ...(whereText === null ? {} : { where: whereText }), ...(unit === undefined ? {} : { unit }), ...(dayField === null || !holdsDay(table.content, dayField) ? {} : { day: dayField }) }
    // whether agents may use a column is decided by people later. Here only counts whether the formula means something
    const [problem] = checkNumber(draft, { fields: withAllRights(table.content) }).problems.filter(({ severity }) => severity === 'error')
    if (problem) { stays('does_not_fit', problem.message); continue }
    const title = titleOfNumber(number)
    // the first few are enough, and the number itself can be one of them
    const twins = names_.get(plain(title))!.slice(0, MOST_TWINS + 1).filter((other) => other.number !== number)
    for (const { number: twin } of twins.slice(0, MOST_TWINS)) notes.add('same_name', `${twin.place.file} ${twin.place.at}`)
    const also = otherWords([...(number.also ?? []), number.title === undefined ? undefined : titleOfNumber({ ...number, title: undefined })], title)
    giveRights(table, formula, where, draft.day)
    numbers.push({ find: finds.length, name: title, place: number.place, said: quoteFrom(number.said), notes: notes.all, source: table.known?.source ?? null })
    finds.push({
      kind: 'number',
      content: { id: idOf(title, 'number'), title, ...descriptionFrom(number.description), object: table.content.id, ...draft, ...(also.length > 0 ? { also } : {}), source: sourceIn(number.place, number.said) },
      open: openOf(notes.all, { format, isConnected: table.known !== null, orders: hasOrder(number) }),
    })
  }

  const countOf = (kind: Left['kind'], taken: number): Counted => { const stayed = left.filter((one) => one.kind === kind).length; return { there: taken + stayed, taken, left: stayed } }
  const fields = model.tables.reduce((sum, table) => sum + table.fields.length, 0)
  const fieldsGone = left.filter(({ kind, why: { code } }) => kind === 'field' && (code === 'too_many_fields' || code === 'does_not_fit')).length
  // an object of the map to which the model adds nothing is no news
  const isNews = finds.map((find) => { const known = knownOf.get(find); return known === undefined || contentTextOrNull({ ...known, source: undefined }) !== contentTextOrNull({ ...(find.content as EntryContent), source: undefined }) })
  const placeNow = isNews.map(((at) => (is: boolean) => (is ? at++ : -1))(0))
  return { finds: finds.filter((_, at) => isNews[at]), numbers: numbers.map((number) => ({ ...number, find: placeNow[number.find]! })), left: left.map(clean), unmatched, same: isNews.filter((is) => !is).length, counts: { tables: countOf('table', model.tables.length), fields: countOf('field', fields - fieldsGone), links: countOf('link', linksTaken), numbers: countOf('number', numbers.length) } }
}

/** What stays out is read by a person who decides, so nothing in it may hide or turn a text, and no name fills the page. */
const clean = ({ name, place, why, said, ...one }: Left): Left => ({
  ...one, name: lineFrom(name) ?? 'No name', place: { file: lineFrom(place.file, PACKAGE_LIMITS.value) ?? '?', at: lineFrom(place.at, PACKAGE_LIMITS.value) ?? '?' },
  why: why.name === undefined ? why : { ...why, name: lineFrom(why.name, PACKAGE_LIMITS.value) ?? '?' }, ...(said === undefined ? {} : { said: quoteFrom(said) }),
})

/** For the find of an object that the map has already: that object. */
const knownOf = new WeakMap<Find, EntryContent>()

/**
 * The object of the map with what the model says about it. What a person wrote or approved stays as it is: only what is missing is added, and what this model said last and says
 * otherwise now. Words of the model that stay out for that reason are listed.
 */
function withTheirWords(table: Table, { object, isUntouched = false, found }: KnownTable, { ref, ofModel, left }: { ref: string; ofModel: Source; left: Left[] }): void {
  const sources = (content: EntryFields): Source[] => (Array.isArray(content.source) ? content.source : content.source ? [content.source as Source] : [])
  const content = structuredClone(object!)
  const last = found && sources(found).some((one) => one.kind === 'code' && one.ref === ref) ? found : undefined
  const lastFields = last === undefined ? {} : fieldsIn(last as EntryContent)
  const same = (one: unknown, other: unknown): boolean => JSON.stringify(one) === JSON.stringify(other)
  const say = (group: { title?: string; description?: string }, before: { title?: string; description?: string } | undefined, field: 'title' | 'description', text: string | undefined, what: Pick<Left, 'name' | 'place'>, isBetter: boolean) => {
    if (text === undefined || text === group[field]) return
    if (group[field] === undefined || isBetter || (before !== undefined && same(before[field], group[field]))) group[field] = text
    else left.push({ kind: 'other', ...what, why: { code: 'own_words' }, said: text })
  }
  const { theirs, described } = table
  const [first] = theirs as [TheirTable]
  const title = first.isPart || isOrder(first.title) ? undefined : lineFrom(first.title)
  say(content, last as { title?: string } | undefined, 'title', title, { name: first.name, place: first.place }, isUntouched)
  say(content as { description?: string }, last as { description?: string } | undefined, 'description', first.isPart ? undefined : descriptionFrom(first.description).description, { name: first.name, place: first.place }, isUntouched)
  const add = (group: { also?: string[] }, words: readonly (string | undefined)[], name: string) => { const all = otherWords([...(group.also ?? []), ...words], name); if (all.length > (group.also?.length ?? 0)) group.also = all }
  const questions = content.questions as { also?: string[] } | undefined
  if (questions) add(questions, [...(first.also ?? []), ...theirs.slice(1).filter(({ isPart }) => !isPart).flatMap((other) => [titleOfTable(other), ...(other.also ?? [])])], content.title)
  const fields = fieldsIn(content)
  for (const { fields: all } of theirs) for (const field of all) {
    const name = fieldForColumn(content, columnIn(described, field.column))
    const own = name === null ? undefined : fields[name]
    if (!own) continue
    const what = { name: `${first.name}.${field.column}`, place: field.place }
    say(own, lastFields[name!], 'title', isOrder(field.title) ? undefined : lineFrom(field.title), what, isUntouched)
    say(own, lastFields[name!], 'description', descriptionFrom(field.description).description, what, false)
    add(own, field.also ?? [], own.title ?? field.column)
  }
  for (const column of table.known?.closed ?? []) { const field = fields[fieldForColumn(content, column) ?? '']; if (field && isUntouched) field.agents_may = 'never' }
  if (!sources(content).some((one) => one.kind === 'code' && one.ref === ref)) content.source = [...sources(content), ofModel]
  table.content = content
  table.mayGive = (name) => isUntouched || (last !== undefined && same(lastFields[name]?.agents_may, fields[name]?.agents_may))
  // one without a source could not be found again by its place, so nothing is said about it
  if (sources(object!).length === 0) { table.content = object!; return }
  table.find = { kind: 'object', content }
  knownOf.set(table.find, object!)
}
/** Whether the source has no such column. Else it is the object of the map that leaves it out. */
const isGone = ({ described }: Table, column: string): boolean => !described.columns.some(({ name }) => name === columnIn(described, column))
const notInObject = ({ content }: Table): string => `the object "${content.title}" has no field for the column`

/** The column as the source writes it, when a file writes its letters in another way. */
function columnIn(table: TableDescription, name: string): string {
  let own = written.get(table)
  if (!own) {
    own = { exact: new Set(table.columns.map((column) => column.name)), small: new Map(table.columns.toReversed().map((column) => [column.name.toLowerCase(), column.name])) }
    written.set(table, own)
  }
  return own.exact.has(name) ? name : own.small.get(name.toLowerCase()) ?? name
}
const written = new WeakMap<TableDescription, { exact: ReadonlySet<string>; small: ReadonlyMap<string, string> }>()

/** A table that no source has, as its file and the formulas over it tell about it. */
function describedBy(theirs: readonly TheirTable[], columns: Known, joined: ReadonlyMap<string, ReadonlySet<string>>, used: ReadonlyMap<string, readonly ColumnName[]>): TableDescription {
  const [first] = theirs as [TheirTable]
  const found = new Map<string, ColumnDescription>()
  const add = (name: string, kind: ColumnKind | undefined, comment?: string) => { const before = found.get(name); if (!before) found.set(name, { name, kind: kind ?? kindByName(name), type: kind ?? '', nullable: true, ...(comment === undefined ? {} : { comment }) }) }
  for (const { id, fields, key } of theirs) {
    const learned = columns.learnedIn(id)
    for (const field of fields) add(field.column, field.kind ?? learned.get(field.column), field.description)
    for (const name of [...key, ...(joined.get(id) ?? [])]) add(name, learned.get(name) ?? 'text')
    for (const [name, kind] of learned) add(name, kind)
    for (const name of used.get(id) ?? []) add(name.field, columns.kindOf(name))
  }
  return { schema: first.lies?.schema ?? '', name: first.lies?.name ?? first.name, kind: 'table', columns: [...found.values()], primaryKey: first.key.length > 0 ? first.key : null, uniqueKeys: [], foreignKeys: [], rows: { count: null, how: 'unknown' }, readable: false }
}

/** The draft of the object, with the titles and the words of the model. */
function objectOf(table: Table, names: Names, { readAt, format, source, linked, sourceIn }: { readAt: string; format: string; source: string | null; linked: ReadonlySet<string>; sourceIn(place: Place): Source }): Find {
  const { theirs, described } = table
  const [first] = theirs as [TheirTable]
  const given = theirs.find(({ key }) => key.length > 0)?.key.map((column) => columnIn(described, column))
  const isOne = (columns: readonly string[]) => given !== undefined && given.length === columns.length && given.every((column) => columns.includes(column))
  const key = described.primaryKey ? { columns: described.primaryKey, by: 'key' as const } : given ? { columns: given, by: 'key' as const } : null
  const title = titleOfTable(first)
  const meaning = new Map<string, { title?: string; also?: string[] }>()
  for (const { fields } of theirs) for (const field of fields) {
    const own = isOrder(field.title) ? undefined : lineFrom(field.title)
    const also = otherWords(field.also ?? [], own ?? field.column)
    const column = columnIn(described, field.column)
    if (!meaning.has(column) && (own !== undefined || also.length > 0)) meaning.set(column, { ...(own === undefined ? {} : { title: own }), ...(also.length > 0 ? { also } : {}) })
  }
  const saidOf = new Map(theirs.flatMap(({ fields }) => fields).toReversed().map((field) => [columnIn(described, field.column), field.description]))
  const withWords: TableDescription = { ...described, columns: described.columns.map((column) => { const said = saidOf.get(column.name); return said === undefined || said.trim() === '' ? column : { ...column, comment: said } }) }
  const draft = objectDraft({ name: source ?? format }, names, withWords, { key, linked, at: readAt, ask: source ?? 'not-connected', rowsAtSource: true })
  const content = draft.content as EntryContent & { fields: Record<string, FieldDraft>; questions?: { connection?: string; also?: string[] } }
  for (const [column, said] of meaning) {
    const field = content.fields[fieldForColumn(content, column) ?? '']
    if (!field) continue
    if (said.title !== undefined) field.title = said.title
    if (said.also) field.also = said.also
  }
  // what is closed in the source is closed for agents, whatever its name says
  for (const column of table.known?.closed ?? []) { const field = content.fields[fieldForColumn(content, column) ?? '']; if (field) field.agents_may = 'never' }
  const also = otherWords([...(first.also ?? []), ...theirs.slice(1).filter(({ isPart }) => !isPart).flatMap((other) => [titleOfTable(other), ...(other.also ?? [])])], title)
  if (content.questions && also.length > 0) content.questions.also = also
  const open = [...(draft.open ?? [])]
  if (source === null) {
    delete content.questions
    content.table = liesAs(first.lies) || first.name
    open.unshift({ kind: 'question', code: 'not_connected', field: 'table', risk: 'high', text: `No connected source has the table "${liesAs(first.lies) || first.name}". Connect the source, or say which table it is. Until then, nobody gets an answer out of it, and its numbers are not tried.` })
  } else if (given && described.primaryKey && !isOne(described.primaryKey)) open.push({ kind: 'warning', code: 'other_key', field: 'key', risk: 'middle', text: `The model of ${format} takes ${given.map((name) => `"${name}"`).join(' and ')} as the key. The database declares ${described.primaryKey.map((name) => `"${name}"`).join(' and ')}.` })
  if (!open.some(({ code }) => code === ORDER.code) && hasOrder(...theirs, ...theirs.flatMap(({ fields }) => fields))) open.push(ORDER)
  const { description: inDatabase, ...rest } = content
  const description = descriptionFrom(first.description).description ?? inDatabase
  const ofModel = sourceIn(first.place)
  return {
    kind: 'object',
    content: { ...rest, title, ...(description === undefined ? {} : { description: description as string }), source: source === null ? ofModel : [{ kind: 'database', ref: source, place: placeOf(described), read_at: readAt, found_by: { method: 'key' } }, ofModel] },
    ...(open.length > 0 ? { open } : {}),
  }
}

const ORDER: OpenPoint = { kind: 'warning', code: 'orders', field: 'description', risk: 'high', text: 'A name or a description in the model speaks to a program and not to people. Such a text was left out where the entry can do without it. Say yourself what is meant, and ask who wrote it.' }

type Fields = Record<string, FieldDraft>
const fieldsIn = (content: EntryContent): Fields => (content.fields ?? {}) as Fields
const withAllRights = (content: EntryContent) => Object.fromEntries(Object.entries(fieldsIn(content)).map(([name, field]) => [name, { ...field, agents_may: ['show', 'group', 'add_up', 'join'] }])) as unknown as Parameters<typeof checkNumber>[1]['fields']
const holdsDay = (content: EntryContent, name: string): boolean => { const field = fieldsIn(content)[name]; return field?.type === 'string' && (field.format === 'date' || field.format === 'date-time') }

/** The company adds this column up already, so its draft says that agents may. What is about a person stays "never", and a person decides. */
function giveRights({ find, content, mayGive }: Table, formula: Expr, where: Expr | null, day: string | undefined): void {
  // what a person wrote in the map stays as it is
  if (!find) return
  const fields = fieldsIn(content)
  const give = (name: string, right: 'show' | 'group' | 'add_up') => {
    const field = fields[name]
    if (!field || field.agents_may === 'never' || !mayGive(name)) return
    field.agents_may = [...new Set([...(field.agents_may ?? ['show' as const]), right])]
  }
  const nameOf = ({ field }: ColumnName) => fieldForColumn(content, field) ?? field
  for (const one of functionsIn(formula)) if (one.name === 'sum' && one.args[0]) for (const column of columnsOf(one.args[0])) { const name = nameOf(column); const field = fields[name]; if (field?.type === 'integer' || (field?.type === 'string' && field.format === 'decimal')) give(name, 'add_up') }
  for (const column of columnsOf(formula, where)) give(nameOf(column), 'show')
  if (day !== undefined) give(day, 'group')
}

function openOf(notes: readonly Note[], { format, isConnected, orders }: { format: string; isConnected: boolean; orders: boolean }): OpenPoint[] {
  return [
    ...notes.map((note): OpenPoint => ({ kind: 'warning', code: note.code, field: note.code === 'several_days' || note.code === 'which_day' ? 'day' : 'formula', risk: NOTES_OF_LOW_RISK.has(note.code) ? 'low' : 'middle', text: sayNote(note) })),
    ...(orders ? [ORDER] : []),
    { kind: 'question', code: 'not_tried', field: 'known', risk: 'middle', text: isConnected ? `This number was translated from ${format}, and nobody has compared it yet. Write down one answer that you know from there, and the check compares it.` : `This number was translated from ${format}. Its table is not connected here, so it was not tried.` },
  ]
}
/** So many others of the same name are shown with a number. */
const MOST_TWINS = 5
