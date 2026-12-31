/**
 * Databases in Notion themselves: made with their columns, changed, and put into the trash; and the templates that people have made for their rows.
 *
 * - https://developers.notion.com/reference/create-database, read on 31 December 2026
 * - https://developers.notion.com/reference/update-data-source-properties
 * - https://developers.notion.com/guides/data-apis/creating-pages-from-templates
 */
import { BadInput, NotYet } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { fieldNameOf } from '../../names.ts'
import { beforeIn, inAnswer, isText, NOTHING_BEGUN, textOrNull } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import type { Show } from '../shown.ts'
import { asOptions, checkColumn, choicesFor, choicesIn, type ColumnParts, columnAt, columnsIn, configOf, described, FILLED, heldBy, type Kind, kindOf, KINDS, nameIn, optionsThere, type Wanted } from './columns.ts'
import {
  type Asks, asTitle, checkChoices, checkedMore, columnId, databaseIn, databaseOf, Everybody, get, hasChoice, idOf, idsIn, idsOf, inDatabase, isAs, isLike, isNothing, itsId, linked, list, named, newOnes, numberIn, one, ourselves, pageIn, pagesOf, partOf, peopleBy, post,
  namesIn, pageId, propertiesFor, propOf, rowsOf, sinceAttempt, sourceAt, sourceId, msOf, titleIn, titleOf, valueOf, wholeOf,
} from './shared.ts'

const DATABASE = '/databases/{database}'
const SOURCE = '/data_sources/{source}'
/** For the title and the description of a database: "maxLength 2000" of each piece. */
const plain = (text: string): JsonObject[] => (text === '' ? [] : [{ type: 'text', text: { content: text } }])
const wholeIdOf = (source: JsonObject): string => inAnswer(partOf(source.parent, 'database_id') as string | undefined, 'the number of the whole database')
/** What is done with a column depends on it, so it has to be there. */
const typeIn = (prop: JsonObject): string => inAnswer(prop.type as string | undefined, 'the kind of a column')
const columnFrom = (prop: JsonObject): JsonObject => ({ column: columnId(prop), name: String(prop.name), field: fieldNameOf(String(prop.name)), kind: kindOf(isText(prop.type) ? prop.type : 'other') })
const change = (parts: Pick<ColumnParts, 'ask'>, source: string, data: JsonObject): Promise<JsonObject> => parts.ask({ method: 'PATCH', path: SOURCE, body: '${input.data}' }, { source, data }, { mayRepeat: true }).then(one)

// ── A new one ─────────────────────────────────────────────────────────────────

/** The databases with this name below the page that our account has made since our attempt. */
async function newDatabases(parts: Asks & Pick<FunctionParts, 'run'>, parent: string, name: string): Promise<string[]> {
  const [us, since] = [await ourselves(parts), sinceAttempt(parts.run)]
  const all = await pagesOf(parts, { path: '/blocks/{parent}/children', values: { parent } }, {}, { isWanted: ({ type }) => type === 'child_database' })
  return idsOf(all.filter((each) => us.has(idOf(each.created_by) ?? '') && msOf(each.created_time) >= since && isLike(partOf(each.child_database, 'title'), name)))
}
interface NewOne { name: string; parent: string; titleField: string; columns: Wanted[]; sums: Wanted[] }
function newOneIn({ input }: Pick<FunctionParts, 'input'>): NewOne {
  const [name, parent, titleField] = [titleIn(input.name), pageIn(input, 'parent'), isText(input.titleField) ? nameIn(input.titleField, 'The title') : 'Name']
  const all = list<JsonObject>(input.columns)
  const seen = [titleField]
  const checked = all.map((column): Wanted => {
    checkColumn(column)
    const own = nameIn(column.name, 'A column')
    if (seen.some((each) => isLike(each, own))) throw new BadInput(`There is more than one column "${own}". The title is a column too, and it is called "${titleField}".`)
    seen.push(own)
    return { ...column, name: own }
  })
  for (const { kind, name: own, through } of checked) if (kind === 'sum' && !checked.some((each) => each.kind === 'relation' && isLike(each.name, String(through)))) throw new BadInput(`"${own}" goes through "${String(through)}", and there is no such relation among the columns.`)
  // a sum goes through a relation that has to be there
  return { name, parent, titleField, columns: checked.filter(({ kind }) => kind !== 'sum'), sums: checked.filter(({ kind }) => kind === 'sum') }
}
async function propertiesOf(parts: Asks, columns: readonly Wanted[], source: JsonObject | null): Promise<JsonObject> {
  const properties: JsonObject = {}
  for (const column of columns) properties[column.name] = { ...(await configOf(parts, column, source)), ...described(column) }
  return properties
}
const asMade = (source: JsonObject): JsonObject => ({ database: sourceId(source), name: titleOf(source), link: textOrNull(source.url), columns: columnsIn(source).map(columnFrom) })
async function withSums(parts: ColumnParts, source: JsonObject, { sums }: NewOne): Promise<JsonObject> {
  const missing = sums.filter(({ name }) => !columnsIn(source).some((prop) => prop.name === name))
  return missing.length === 0 ? source : change(parts, sourceId(source), { properties: await propertiesOf(parts, missing, source) })
}
/** The one that an earlier try has made, although nobody heard of it. */
async function madeBefore(parts: ColumnParts, { parent, name }: NewOne): Promise<JsonObject[]> {
  const { known } = parts
  if (isText(known?.made)) return [await sourceAt(parts, { id: known.made, isAddress: false })]
  if (known === null) return []
  const [before, found] = [beforeIn(known), [] as JsonObject[]]
  for (const id of await newDatabases(parts, parent, name)) if (!before.has(id)) found.push(await sourceAt(parts, { id, isAddress: true }))
  return found
}
const makeDatabase: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  const wanted = newOneIn(parts)
  const [there] = await madeBefore(parts, wanted)
  if (there) return asMade(await withSums(parts, there, wanted))
  const properties = { [wanted.titleField]: { title: {} }, ...(await propertiesOf(parts, wanted.columns, null)) }
  const before = await newDatabases(parts, wanted.parent, wanted.name)
  await writeDown({ before })
  const made = one(await post(parts, { path: '/databases' }, {
    parent: { type: 'page_id', page_id: wanted.parent }, title: plain(wanted.name), ...(isText(input.about) && { description: plain(input.about.trim()) }), is_inline: input.standsInText === true, initial_data_source: { title: plain(wanted.name), properties },
  }))
  const id = itsId(list<JsonObject>(made.data_sources)[0], 'the number of the new database')
  await writeDown({ before, made: id })
  return asMade(await withSums(parts, await sourceAt(parts, { id, isAddress: false }), wanted))
}
const madeDatabase: AppFunction = async (parts) => {
  if (parts.known === null) return NOTHING_BEGUN
  const wanted = newOneIn(parts)
  const found = await madeBefore(parts, wanted)
  const isWhole = (source: JsonObject): boolean => [...wanted.columns, ...wanted.sums].every(({ name }) => columnsIn(source).some((prop) => prop.name === name))
  // the database is there, and its sums are not yet: the same call adds them
  return found.length === 1 && !isWhole(found[0]!) ? NOTHING_BEGUN : { found: found.map(asMade) }
}

// ── The database itself ───────────────────────────────────────────────────────

const wholeAt = async (parts: Asks, source: JsonObject): Promise<JsonObject> => one(await get(parts, { path: DATABASE, values: { database: wholeIdOf(source) } }))
const plainAt = (value: Json | undefined): string => list<JsonObject>(value).map((each) => String(each.plain_text ?? '')).join('')
const changeDatabase: AppFunction = async (parts) => {
  const { input, known, writeDown, ask } = parts
  const [name, about] = [input.name === undefined ? null : titleIn(input.name), typeof input.about === 'string' ? input.about.trim() : null]
  if (name === null && about === null) throw new BadInput('Say what to change: "name" or "about".')
  const source = await sourceAt(parts, databaseIn(input))
  const whole = await wholeAt(parts, source)
  const isAlone = list(whole.data_sources).length <= 1
  if (!isAlone && about !== null) throw new BadInput('This database has more than one table, and what it is about stands at all of them together. Somebody has to change it in Notion.')
  const was = (known?.was as JsonObject | undefined) ?? { nameBefore: titleOf(source), aboutBefore: plainAt(whole.description) || null }
  if (!known) await writeDown({ was }, 'before')
  // people see the name of the whole. One with several tables has a name for each beside it
  if (name !== null) await change(parts, sourceId(source), { title: plain(name) })
  if (isAlone) await ask({ method: 'PATCH', path: DATABASE, body: '${input.data}' }, { database: wholeIdOf(source), data: { ...(name !== null && { title: plain(name) }), ...(about !== null && { description: plain(about) }) } }, { mayRepeat: true })
  return { database: sourceId(source), ...was }
}
/** `isGone`: into the trash. One table of several goes alone. */
const inTrash = (isGone: boolean): AppFunction => async (parts) => {
  const database = databaseIn(parts.input)
  const source = await sourceAt(parts, database)
  const whole = await wholeAt(parts, source)
  if (list(whole.data_sources).length > 1) await change(parts, sourceId(source), { in_trash: isGone })
  else await parts.ask({ method: 'PATCH', path: DATABASE, body: '${input.data}' }, { database: wholeIdOf(source), data: { in_trash: isGone } }, { mayRepeat: true })
  return { database: sourceId(source) }
}

// ── Its columns ───────────────────────────────────────────────────────────────

const addColumn: AppFunction = async (parts) => {
  const { input } = parts
  checkColumn(input)
  const [name, source] = [nameIn(input.name, 'The column'), await sourceAt(parts, databaseIn(input))]
  // Notion would change the one that is there, with all its values
  if (columnsIn(source).some((prop) => isLike(prop.name, name))) throw new BadInput(`"${titleOf(source)}" has a column "${name}" already. "change-column" changes it.`)
  const config = await configOf(parts, { ...input, name, kind: String(input.kind) }, source)
  await parts.writeDown({ begun: true })
  const now = await change(parts, sourceId(source), { properties: { [name]: { ...config, ...described(input) } } })
  return { database: sourceId(source), ...columnFrom(columnAt(now, name)) }
}
const addedColumn: AppFunction = async (parts) => {
  if (parts.known === null) return NOTHING_BEGUN
  const source = await sourceAt(parts, databaseIn(parts.input))
  const found = columnsIn(source).filter(({ name }) => name === nameIn(parts.input.name, 'The column'))
  return { found: found.map((prop) => ({ database: sourceId(source), ...columnFrom(prop) })) }
}

/** So many values can be kept while a column becomes one of another kind, and so many are written back in one go. */
const [MOST_KEPT, AT_ONCE] = [1_000, 250]
/** What the change goes back to when it was cut: which column it was, and what has to stand in it for each row. */
interface Kept extends JsonObject { column: string; type: string; rows: number; lost: number; kept: Array<[page: string, value: Json]> }
const keptIn = (known: JsonObject | null): Kept | null => (isText(known?.column) ? (known as Kept) : null)
const NEVER_ASKED = ['checkbox', 'place', ...FILLED]
const asKind = (source: JsonObject) => ({ kind: sourceId(source), title: titleOf(source), fields: [] })
/** The rows that have a value in this column. Notion has no such question for a box, which always has one, and for what it works out itself. */
const rowsWith = (parts: ColumnParts, source: JsonObject, prop: JsonObject, most?: number): Promise<JsonObject[]> =>
  rowsOf(parts, asKind(source), { filters: NEVER_ASKED.includes(typeIn(prop)) ? [] : [{ property: columnId(prop), [typeIn(prop)]: { is_not_empty: true } }], sorts: [], own: [{ name: 'value', key: `${typeIn(prop)} ${columnId(prop)}`, title: String(prop.name), type: 'other' }], ...(most !== undefined && { most }) })

/** Every value of the column, as the new kind has it. */
async function valuesFor(parts: ColumnParts, source: JsonObject, prop: JsonObject, to: string, choices: readonly string[] | null): Promise<Pick<Kept, 'rows' | 'lost' | 'kept'>> {
  const rows = await rowsWith(parts, source, prop, MOST_KEPT + 1)
  if (rows.length > MOST_KEPT) throw new BadInput(`More than ${MOST_KEPT} rows have a value in "${String(prop.name)}", and nobody can say for all of them that nothing is lost. Add a new column, and fill it in parts.`)
  const read: Array<[string, Json]> = []
  for (const row of rows) {
    const there = propOf(row, columnId(prop))
    if (there) read.push([pageId(row), await wholeOf(parts, pageId(row), there)])
  }
  const type = typeIn(prop)
  const [people, everybody] = [await peopleBy(parts, to === 'people' ? [] : read.flatMap(([, value]) => idsIn(type, value))), new Everybody(parts)]
  const kept: Kept['kept'] = []
  let [lost, first] = [0, '']
  for (const [page, raw] of read) {
    const value = valueOf(type, raw, people)
    if (isNothing(value)) continue
    const held = await heldBy({ from: type, to, everybody, people, choices }, raw, value)
    if (held !== null) kept.push([page, held])
    else if (lost++ === 0) first = page
  }
  if (lost > 0 && parts.input.mayLose !== true) throw new BadInput(`${lost} of ${kept.length + lost} rows have something in "${String(prop.name)}" that a column of the kind "${kindOf(to)}" cannot hold, the first one is ${first}. Nothing was changed. With "mayLose", what cannot be held is gone.`)
  return { rows: kept.length + lost, lost, kept }
}
const isSameAs = (type: string, there: Json, asked: Json): boolean => (type === 'files' ? list(there).length === list(asked).length : isAs(type, there, asked))
/** Writes back what Notion has lost. Whether anything is still missing. */
async function putBack(parts: ColumnParts, source: JsonObject, prop: JsonObject, { kept }: Kept, isAgain: boolean): Promise<boolean> {
  if (kept.length === 0) return false
  const [type, id] = [typeIn(prop), columnId(prop)]
  const there = new Map((await rowsWith(parts, source, prop)).map((row) => [pageId(row), propOf(row, id)] as const))
  let written = 0
  for (const [page, asked] of kept) {
    const value = there.get(page)
    const now = value === undefined ? null : await wholeOf(parts, page, value)
    // in a later try, whatever stands there is by somebody else, or by us
    if (type === 'checkbox' ? now === asked : isAgain ? !isNothing(now) : isSameAs(type, now, asked)) continue
    if (written++ === AT_ONCE) return true
    await parts.ask({ method: 'PATCH', path: '/pages/{page}', body: '${input.data}' }, { page, data: { properties: { [id]: { [type]: type === 'number' ? Number(asked) : asked } } } }, { mayRepeat: true })
  }
  return false
}

/** What becomes of the settings of a column that stays of its kind. */
async function settingsFor(parts: ColumnParts, source: JsonObject, prop: JsonObject): Promise<JsonObject> {
  const { input } = parts
  const [type, kind, name] = [typeIn(prop), kindOf(typeIn(prop)), String(prop.name)]
  const own = partOf(prop, type) as JsonObject | null
  const [more, fewer] = [choicesIn(input.choices, name), choicesIn(input.withoutChoices, name)]
  if (more.length + fewer.length > 0) {
    if (!['select', 'multi_select', 'status'].includes(type)) throw new BadInput(`"${name}" is of the kind "${kind}" and has no choices.`)
    const there = optionsThere(prop)
    for (const each of fewer) {
      if (!there.some((option) => isLike(option.name, each))) throw new BadInput(`"${name}" has no choice "${each}". There is ${named(namesIn(there))}.`)
      if (parts.input.mayLose === true) continue
      const [used] = await rowsOf(parts, asKind(source), { filters: [{ property: columnId(prop), [type]: { [type === 'multi_select' ? 'contains' : 'equals']: String(there.find((option) => isLike(option.name, each))!.name) } }], sorts: [], most: 1 })
      if (used) throw new BadInput(`Rows still have the choice "${each}" of "${name}", such as ${pageId(used)}. Nothing was changed. With "mayLose", it is gone there too.`)
    }
    const stay = there.filter((option) => !fewer.some((each) => isLike(option.name, each)))
    const added = more.filter((each) => !there.some((option) => isLike(option.name, each)))
    // "Omitted options are removed", so all of them go there. One that is new in a status is on the way
    return { [type]: { options: [...stay.map(({ id }) => ({ id: id! })), ...added.map((each) => ({ name: each, ...(type === 'status' && { group: 'In progress' }) }))] } }
  }
  if (isText(input.format)) return { number: { format: input.format } }
  if (isText(input.formula)) return { formula: { expression: input.formula } }
  if (typeof input.prefix === 'string') return { unique_id: { prefix: input.prefix.trim() || null } }
  if (isText(input.through) || isText(input.field) || isText(input.how)) return { rollup: { relation_property_name: input.through ?? own!.relation_property_name!, rollup_property_name: input.field ?? own!.rollup_property_name!, function: input.how ?? own!.function! } }
  return {}
}
const newName = ({ input }: Pick<FunctionParts, 'input'>): string | null => (isText(input.name) ? nameIn(input.name, 'The column') : null)
const changedAs = (source: JsonObject, prop: JsonObject, { type, rows, lost }: Kept): JsonObject => ({ database: sourceId(source), ...columnFrom(prop), kindBefore: kindOf(type), rows, lost })
const byId = (source: JsonObject, id: string): JsonObject => {
  const found = columnsIn(source).find((prop) => columnId(prop) === id)
  if (!found) throw new BadInput('Somebody has deleted this column in the meantime.')
  return found
}
const changeColumn: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  const source = await sourceAt(parts, databaseIn(input))
  let kept = keptIn(parts.known)
  const isAgain = kept !== null
  const prop = kept === null ? columnAt(source, input.column) : byId(source, kept.column)
  const [type, title, name] = [typeIn(prop), String(prop.name), newName(parts)]
  const to = isText(input.kind) ? KINDS[input.kind as Kind] : (kept?.type ?? type)
  if (name !== null && name !== title && columnsIn(source).some((each) => each !== prop && isLike(each.name, name))) throw new BadInput(`"${titleOf(source)}" has a column "${name}" already.`)
  let settings: JsonObject = {}
  if (kept === null) {
    if (to === type) {
      if (type === 'relation' && isText(input.to)) throw new BadInput(`"${title}" leads to another database, and none of its values would be right there. Add a new column.`)
      checkColumn({ ...input, name: title, kind: kindOf(type), ...(type === 'relation' && { to: '-' }), ...(type === 'rollup' && { through: input.through ?? '-', field: input.field ?? '-', how: input.how ?? 'count' }), ...(type === 'formula' && { formula: input.formula ?? '-' }) })
      settings = await settingsFor(parts, source, prop)
      if (name === null && typeof input.about !== 'string' && Object.keys(settings).length === 0) throw new BadInput('Say what to change: nothing here does.')
      kept = { column: columnId(prop), type, rows: 0, lost: 0, kept: [] }
    } else {
      // "The Name property cannot be removed or converted", and "you cannot convert a property to or from place"
      if (type === 'title') throw new BadInput(`"${title}" is the title of the rows, and Notion lets it be of no other kind.`)
      if (type === 'place' || to === 'place') throw new BadInput('Notion lets no column become a place, and no place become something else. Add a new column.')
      checkColumn({ ...input, name: title, kind: String(input.kind) })
      const choices = choicesIn(input.choices, title)
      const isChoice = ['select', 'multi_select', 'status'].includes(to)
      const values = await valuesFor(parts, source, prop, to, isChoice && choices.length > 0 ? choices : null)
      const names = choices.length > 0 ? choices : choicesFor(isChoice ? values.kept.map(([, value]) => value) : [])
      const colours = new Map(optionsThere(prop).map((option) => [String(option.name), option.color!]))
      settings = isChoice && names.length > 0 ? { [to]: { options: asOptions(kindOf(to), names).map((option) => ({ ...option, ...(colours.has(String(option.name)) && { color: colours.get(String(option.name))! }) })) } } : await configOf(parts, { ...input, name: title, kind: String(input.kind) }, source)
      kept = { column: columnId(prop), type, ...values }
    }
    await writeDown({ ...kept, settings }, 'before')
  } else settings = type === to ? {} : ((parts.known!.settings as JsonObject | undefined) ?? {})
  const data = { ...settings, ...(name !== null && name !== title && { name }), ...(typeof input.about === 'string' && { description: input.about.trim() || null }) }
  const now = Object.keys(data).length === 0 ? source : await change(parts, sourceId(source), { properties: { [columnId(prop)]: data } })
  const changed = byId(now, kept.column)
  if (to !== kept.type && (await putBack(parts, now, changed, kept, isAgain))) throw new NotYet(`Notion takes a few changes in a second only, and "${title}" has ${kept.rows} values. The rest of them is written next.`)
  return changedAs(now, changed, kept)
}
const changedColumn: AppFunction = async (parts) => {
  const kept = keptIn(parts.known)
  if (kept === null) return NOTHING_BEGUN
  const source = await sourceAt(parts, databaseIn(parts.input))
  const prop = byId(source, kept.column)
  const [to, name] = [isText(parts.input.kind) ? KINDS[parts.input.kind as Kind] : kept.type, newName(parts)]
  if (prop.type !== to || (name !== null && prop.name !== name)) return NOTHING_BEGUN
  if (to !== kept.type) {
    const there = new Map((await rowsWith(parts, source, prop)).map((row) => [pageId(row), propOf(row, columnId(prop))] as const))
    for (const [page] of kept.kept) if (!there.has(page) || isNothing(there.get(page)![to] ?? null)) return NOTHING_BEGUN
  }
  return { found: [changedAs(source, prop, kept)] }
}

/** Whoever works out something with a column would show nothing without it. */
function checkFree(source: JsonObject, prop: JsonObject): void {
  if (prop.type === 'title') throw new BadInput(`"${String(prop.name)}" is the title of the rows, and Notion lets nobody delete it.`)
  const sums = columnsIn(source).filter((each) => partOf(each.rollup, 'relation_property_id') === columnId(prop) || (each.type === 'formula' && String(partOf(each.formula, 'expression')).includes(`prop("${String(prop.name)}")`)))
  if (sums.length > 0) throw new BadInput(`${named(sums.map(({ name }) => String(name)))} ${sums.length === 1 ? 'is' : 'are'} worked out with "${String(prop.name)}". Delete ${sums.length === 1 ? 'it' : 'them'} first.`)
}
const deleteColumn: AppFunction = async (parts) => {
  const source = await sourceAt(parts, databaseIn(parts.input))
  const known = isText(parts.known?.column) ? parts.known.column : null
  const prop = known === null ? columnAt(source, parts.input.column) : columnsIn(source).find((each) => idOf(each) === known)
  if (prop !== undefined) {
    checkFree(source, prop)
    if (known === null) await parts.writeDown({ column: columnId(prop) })
    // "Set the property entry to null. This removes the column for all pages"
    const [request, values] = [{ method: 'PATCH', path: SOURCE, body: '${input.data}' } as const, { source: sourceId(source), data: { properties: { [columnId(prop)]: null } } }]
    const { status } = await parts.ask(request, values, { takes: [400], mayRepeat: true })
    // the answer was lost, it was asked for once more, and by then the column was gone
    if (status === 400 && columnsIn(await sourceAt(parts, databaseIn(parts.input))).some((each) => idOf(each) === columnId(prop))) await parts.ask(request, values)
  }
  return { database: sourceId(source) }
}
const MOST_COUNTED = 1_000
const columnGone: Show = async (parts) => {
  if (isText(parts.known?.column)) return { parts: [] }
  const source = await sourceAt(parts, databaseIn(parts.input))
  const prop = columnAt(source, parts.input.column)
  checkFree(source, prop)
  const rows = await rowsWith(parts as unknown as ColumnParts, source, prop, MOST_COUNTED + 1)
  const id = columnId(prop)
  const used = rows.filter((row) => { const there = propOf(row, id); return there !== undefined && there.checkbox !== false && !isNothing(there[String(there.type)] ?? null) })
  return { parts: [{ title: titleOf(source), text: String(prop.name) }], ...(rows.length <= MOST_COUNTED && { records: used.length }) }
}

// ── Templates of its rows ─────────────────────────────────────────────────────

const listTemplates: AppFunction = async (parts) => {
  const source = await sourceAt(parts, databaseIn(parts.input))
  const all: JsonObject[] = []
  for (let from: Json = null; all.length <= parts.limit; ) {
    const { value } = await get(parts, { path: `${SOURCE}/templates`, values: { source: sourceId(source) } }, { page_size: '100', start_cursor: from })
    all.push(...list<JsonObject>(partOf(value, 'templates')))
    from = partOf(value, 'next_cursor')
    if (partOf(value, 'has_more') !== true || from === null) break
  }
  return { templates: all.slice(0, parts.limit + 1).map((each) => ({ template: idOf(each), name: textOrNull(each.name), isDefault: each.is_default === true })) }
}
const fromTemplate: AppFunction = async (parts) => {
  const { input } = parts
  const title = titleIn(input.title)
  const kind = await databaseOf(parts, Object.keys((input.more as JsonObject | undefined) ?? {}))
  const [written, everybody] = [checkedMore(parts, kind, false), new Everybody(parts)]
  if (hasChoice(written)) checkChoices(await sourceAt(parts, { id: kind.kind, isAddress: false }), written)
  const properties = await propertiesFor(everybody, written)
  const template = isText(input.template) ? numberIn(input.template.trim()) : null
  if (isText(input.template) && template === null) throw new BadInput('"template" has to be the number of a template, as "list-templates" gives it.')
  await parts.writeDown({ before: idsOf(await newOnes(parts, { title, text: undefined, made: inDatabase(parts, kind, title) })) })
  // Notion puts the text of the template there in the background, some moments later
  return linked(one(await post(parts, { path: '/pages' }, {
    parent: { type: 'data_source_id', data_source_id: kind.kind }, properties: { title: asTitle(title), ...properties },
    template: { ...(template === null ? { type: 'default' } : { type: 'template_id', template_id: template }), ...(isText(input.timeZone) && { timezone: input.timeZone.trim() }) },
  })))
}
const cameFromTemplate: AppFunction = async (parts) => {
  if (parts.known === null) return NOTHING_BEGUN
  const [title, before] = [titleIn(parts.input.title), beforeIn(parts.known)]
  const kind = await databaseOf(parts, [])
  return { found: (await newOnes(parts, { title, text: undefined, made: inDatabase(parts, kind, title) })).filter((each) => !before.has(pageId(each))).map(linked) }
}

export const DATABASE_SHOWS: Readonly<Record<string, Show>> = { 'column-gone': columnGone }
export const DATABASE_RUN: Readonly<Record<string, AppFunction>> = {
  'make-database': makeDatabase, 'made-database': madeDatabase, 'change-database': changeDatabase, 'trash-database': inTrash(true), 'restore-database': inTrash(false),
  'add-column': addColumn, 'added-column': addedColumn, 'change-column': changeColumn, 'changed-column': changedColumn, 'delete-column': deleteColumn,
  'list-templates': listTemplates, 'make-row-from-template': fromTemplate, 'made-row-from-template': cameFromTemplate,
}
