/** From tables to business objects, and from links between columns to links between objects. */
import { PACKAGE_LIMITS, sameWord, textProblem, type Questions, type Source } from '@nexgile/agent-spec/schema'
import type { EntryContent } from '../entry/entry.ts'
import { idFrom } from '../entry/map.ts'
import type { Find } from '../entry/merge.ts'
import type { OpenPoint } from '../entry/open.ts'
import { keptsIn, withKept } from '../columns/kept.ts'
import { amountsOfRates, askOfRates, ratesIn, withRate } from '../columns/rate.ts'
import { taxesIn } from '../columns/tax.ts'
import { unitsIn } from '../columns/units.ts'
import { codesIn, type CodeWord } from './codes.ts'
import { columnOf, columnsPlace, placeOf, tableKey, type ColumnKind, type DatabaseReader, type TableDescription, type TableName } from './describe.ts'
import { asUsual, descriptionFrom, fieldsOf, isOrder, shapeOf, type FieldDraft } from './fields.ts'
import { shareOf, type OpenQuestion, type Reason, type TableLink } from './links.ts'
import type { TreeShape } from './trees.ts'
import { proposedRight } from './meanings.ts'
import { amountsOfDays, periodsOf } from './kept-days.ts'
import { Names, plainName, singular, titleFrom } from './names.ts'
import { DAY_AS } from './written-days.ts'

/** What people say for some values of a column, as texts whatever the column holds. */
export interface ValueWord {
  word: string
  values: string[]
}

/** What the model said about a table, after every name in it was looked up (model.ts). */
export interface TableMeaning {
  title?: string
  description?: string
  /** It stands in the map in place of the comment of the table. Otherwise it only helps where there is no comment. */
  isBetter?: boolean
  also?: string[]
  /** `isBetter`: as for the table. The comment of the column is in another language than the map. */
  columns: Map<string, { title?: string; description?: string; isBetter?: boolean; also?: string[]; valueWords?: ValueWord[] }>
  /** From the column of an amount to the column of its currency. */
  currencies: Map<string, string>
  model: string
  prompt: string
}

/** Tables that a program keeps for itself. They are named to the person and not drafted. */
const TECHNICAL = /^(?:schema_migrations|schema_info|flyway_schema_history|databasechangelog(?:lock)?|__efmigrationshistory|_prisma_migrations|knex_migrations(?:_lock)?|alembic_version|django_(?:migrations|session|content_type|admin_log)|ar_internal_metadata|sysdiagrams|spatial_ref_sys|geometry_columns|geography_columns|dbo_?properties|pg_stat_statements(?:_info)?)$/i
/** A name that says of itself that nobody keeps the table. */
const THROWAWAY = /(?:^|[_\s-])(?:tmp|temp|delete_?me|zz)(?:[_\s-]?\d*)$|^(?:tmp|temp|zz)[_\s-]/i
/** What stands in the name of a copy beside the name of its original: `orders_bak_2019`, `copy_of_orders`. */
const COPY = /(?:^|[_\s-])(?:bak|backup|old|alt|copy|kopie|sicherung)(?:[_\s-]?\d*)$|^(?:bak|backup|copy_of|kopie_von)[_\s-]|[_\s-](?:19|20)\d{2}[_-]?(?:[01]\d)?[_-]?(?:[0-3]\d)?$/i

/** `no_columns`: none, or none that an agent can read. `odd_name`: a name with a line break or an invisible mark, which no file may hold. */
export type NoObject = 'technical' | 'copy' | 'throwaway' | 'no_columns' | 'odd_name' | 'unreadable'

/** Says of a table why it becomes no object by what it is, or null. `all`: the tables beside it, in which the original of a copy is looked for. */
export function noObjectAmong(all: readonly TableDescription[]): (table: TableDescription) => Exclude<NoObject, 'unreadable'> | null {
  const isCopy = copiesAmong(all)
  return (table) => {
    if (textProblem(placeOf(table), 'one') !== null) return 'odd_name'
    if (TECHNICAL.test(table.name)) return 'technical'
    if (THROWAWAY.test(table.name)) return 'throwaway'
    if (isCopy(table)) return 'copy'
    return table.columns.some((column) => shapeOf(column) !== null) ? null : 'no_columns'
  }
}

/** True for `reasons_old` and `sales_2024`: only a look at the other tables says whether it is a copy. */
export const isNamedLikeCopy = (table: TableName): boolean => COPY.test(table.name)

/** Columns that a table without the name of its original has to share with it. Fewer, such as a number and a title, are in many tables. */
const COLUMNS_THAT_SAY_IT = 4

/**
 * Whether a table is a copy of another one. The name alone does not say it: `reasons_old` can hold the reasons of an old system, and
 * `sales_2024` the sales of a year. A copy has the columns of its original. Some may be gone there since then, or be new.
 *
 * A database can have a table for each month of twenty years, so the names of the others are read once and not for each of these.
 */
function copiesAmong(all: readonly TableDescription[]): (table: TableDescription) => boolean {
  const columnsOf = (table: TableDescription) => table.columns.map((column) => plainName(column.name))
  const originals = all.some(isNamedLikeCopy) ? all.filter((other) => !isNamedLikeCopy(other) && !THROWAWAY.test(other.name)).map((other) => ({ name: plainName(other.name), columns: new Set(columnsOf(other)) })) : []
  return (table) => {
    if (!isNamedLikeCopy(table)) return false
    let name = table.name
    for (let shorter = name.replace(COPY, ''); shorter !== name; shorter = name.replace(COPY, '')) name = shorter
    const [called, columns] = [plainName(name), columnsOf(table)]
    return (
      originals.some((other) => other.name === called && columns.filter((column) => other.columns.has(column)).length * 2 >= columns.length) ||
      (columns.length >= COLUMNS_THAT_SAY_IT && originals.some((other) => columns.every((column) => other.columns.has(column))))
    )
  }
}

/**
 * Tables that the account may not read, and that become drafts of what the catalogue says: those that a foreign key ties to a table that it
 * may read. An account that may read fewer tables than it may not was made for a part of the database. Then only those count to which a
 * table of this part points, because the others belong to somebody else's work.
 */
export function unreadWithTies(unread: readonly TableDescription[], readable: readonly TableDescription[]): TableDescription[] {
  const [seen, pointedAt] = [new Set(readable.map(tableKey)), new Set(readable.flatMap((table) => table.foreignKeys.map((key) => tableKey(key.to))))]
  return unread.filter((table) => pointedAt.has(tableKey(table)) || (unread.length <= readable.length && table.foreignKeys.some((key) => seen.has(tableKey(key.to)))))
}

const sourceOf = (reader: Pick<DatabaseReader, 'name'>, place: string, at: string, found: NonNullable<Source['found_by']>): Source => ({ kind: 'database', ref: reader.name, place, read_at: at, found_by: found })

/**
 * One table as a draft. `key` is the key that was found by counting when the table declares none. A draft without a key can be read and
 * changed; it can only be approved with one, because the format asks for it.
 */
export function objectDraft(reader: Pick<DatabaseReader, 'name'>, names: Names, described: TableDescription, options: {
  key: FoundKey | null; linked: ReadonlySet<string>; questions?: readonly OpenQuestion[]; meaning?: TableMeaning; at: string
  /** The connection through which agents shall answer questions out of this table. Without it, the draft says nothing about questions. */
  ask?: string
  /** Who sees which rows is said at the source, as it is for the map of a company. An agent of Studio has roles of its own, so the entry has to say it. */
  rowsAtSource?: boolean
}): Find {
  const { key, linked, meaning, at, ask, rowsAtSource = false } = options
  const table = asUsual(described)
  const { fields, names: fieldNames, leftOut } = fieldsOf(table, new Set([...(key?.columns ?? []), ...linked]))
  const place = placeOf(table)
  const open: OpenPoint[] = []
  for (const [column, said] of meaning?.columns ?? []) {
    const field = fields[fieldNames.get(column) ?? '']
    if (!field) continue
    if (said.title !== undefined) field.title = said.title
    // The words of the people who made the table count more than those of a model, unless the readers of the map may not understand them
    if (said.description !== undefined && (field.description === undefined || said.isBetter)) field.description = said.description
  }
  const ofColumn = new Map([...fieldNames].map(([column, name]) => [name, column]))
  // a whole number of cents is an amount as well, and the column beside it has its currency. A number that says which row it is stays one
  const isPart = (name: string): boolean => { const column = ofColumn.get(name) ?? name; return linked.has(column) || key?.columns.includes(column) === true }
  const currencyOf = new Map([...(meaning?.currencies ?? [])].flatMap(([amount, currency]) => { const [own, other] = [fieldNames.get(amount), fieldNames.get(currency)]; return own !== undefined && other !== undefined ? [[own, other] as const] : [] }))
  // what the rows say counts more than what a model has read out of the names
  for (const [name, said] of amountsOfRates(table.columns, (column) => fieldNames.get(column))) {
    const field = fields[name]!
    if (field.type !== 'string' || field.format !== 'decimal') continue
    currencyOf.delete(name)
    Object.assign(field, said)
  }
  const { kepts, guess: ofKept } = keptsIn(Object.fromEntries(Object.entries(fields).flatMap(([name, field]) => (isPart(name) ? [] : [[name, { ...field, ...(currencyOf.has(name) && { currency_field: currencyOf.get(name) }) }] as const]))), (name) => ofColumn.get(name) ?? name)
  for (const [name, kept] of Object.entries(kepts)) fields[name] = withKept(fields[name]!, kept)
  for (const [name, other] of currencyOf) {
    const field = fields[name]!
    if (field.type === 'string' && field.format === 'decimal') field.currency_field = other
  }
  const { taxes, guess: ofTax } = taxesIn(fields, (name) => ofColumn.get(name) ?? name)
  for (const [name, tax] of Object.entries(taxes)) fields[name]!.tax = tax
  const byName = new Map(table.columns.map((column) => [column.name, column]))
  const { units, guess: ofUnit } = unitsIn(fields, (name) => ofColumn.get(name) ?? name, (name) => { const column = byName.get(ofColumn.get(name) ?? name); return column?.choices ?? column?.examples })
  for (const [name, unit] of Object.entries(units)) Object.assign(fields[name]!, unit)
  const { rates, guess: ofRate, unclear } = ratesIn(table.columns, fields, (column) => fieldNames.get(column))
  for (const [name, rate] of Object.entries(rates)) fields[name] = withRate(fields[name]!, rate)
  const keyFields = key?.columns.map((column) => fieldNames.get(column)).filter((name) => name !== undefined) ?? []
  const hasKey = key !== null && keyFields.length === key.columns.length
  if (!hasKey) open.push({ kind: 'question', code: 'no_key', field: 'key', risk: 'high', text: `"${place}" has no key. Which fields together make one row different from all others?` })
  else if (key.by === 'match') open.push({ kind: 'guess', code: 'counted_key', field: 'key', risk: 'middle', text: `"${place}" declares no key. Is it ${keyFields.map((name) => `"${name}"`).join(' and ')}?`, value: keyFields, reason: `It is different in each of the ${key.rows ?? 0} rows that were counted, and never empty.` })
  const many = leftOut.filter((one) => one.why === 'too_many')
  if (many.length > 0) open.push({ kind: 'warning', code: 'fields_left_out', field: 'fields', risk: 'middle', text: `"${place}" has ${table.columns.length} columns, and an object has at most ${Object.keys(fields).length} fields. ${many.length} were left out, such as ${some(many.map((one) => one.column))}. Is one of them needed?` })
  // a list in documents that is a table of its own has fields that an agent can read
  const unknown = leftOut.filter((one) => one.why !== 'too_many' && !table.lists?.includes(`${one.column}[]`))
  if (unknown.length > 0) open.push({ kind: 'warning', code: 'no_shape', field: 'fields', risk: 'low', text: `${unknown.length === 1 ? 'One column holds' : `${unknown.length} columns hold`} something that an agent cannot read, such as a picture, or a name that no file may hold: ${some(unknown.map((one) => one.column))}.` })
  if (table.unnamed?.length) open.push({ kind: 'warning', code: 'no_name', field: 'fields', risk: 'low', text: `Nobody can ask for ${some(table.unnamed)}: a name with a point in it, or with a dollar sign at its beginning, means something else in a query.` })
  for (const question of options.questions ?? []) open.push({ kind: 'question', code: question.code, risk: 'middle', text: question.text })
  const ordering = [...(isOrder(table.comment) ? ['the table'] : []), ...table.columns.filter(({ comment }) => isOrder(comment)).map(({ name }) => `"${name}"`)]
  if (ordering.length > 0) open.push({ kind: 'warning', code: 'orders', risk: 'high', text: `A comment in the database speaks to a program and not to people, so it was left out: ${listed(ordering)}. Say yourself what is meant, and ask who wrote it.` })
  const noticed = noticedIn(table, fieldNames)
  if (noticed !== null) open.push({ kind: 'warning', code: 'seen_in_documents', field: 'fields', risk: 'low', text: noticed })
  if (ofTax !== null) open.push({ kind: 'guess', code: 'tax', field: 'fields', risk: 'middle', ...ofTax })
  if (ofUnit !== null) open.push({ kind: 'guess', code: 'unit', field: 'fields', risk: 'middle', ...ofUnit })
  if (ofKept !== null) open.push({ kind: 'guess', code: 'kept_in', field: 'fields', risk: 'middle', ...ofKept })
  if (ofRate !== null) open.push({ kind: 'guess', code: 'rate', field: 'fields', risk: 'middle', ...ofRate })
  if (unclear.length > 0) open.push({ kind: 'question', code: 'rate', field: 'fields', risk: 'middle', text: askOfRates(unclear) })
  const days = writtenDaysIn(table, fieldNames)
  if (days !== null) open.push({ kind: 'warning', code: 'written_days', field: 'fields', risk: 'low', text: days })
  if (ask !== undefined) {
    open.push(...addRights(table, fields, fieldNames, new Set([...(key?.columns ?? []), ...linked]), meaning))
    if (!rowsAtSource) open.push({ kind: 'question', code: 'rows_of_roles', field: 'questions', risk: 'high', text: 'Which rows may each role see? Until you say it, nobody gets an answer out of this table.' })
  }
  const words = table.list ? names.tableWords(table).map(singular) : names.tableWords(table)
  const said = table.list ? { description: `One row for each item of "${table.list.path.replaceAll('[]', '')}" in the documents of "${table.list.of}".` } : descriptionFrom(table.comment)
  return {
    kind: 'object',
    content: {
      id: idWish(words, table),
      title: meaning?.title ?? titleFrom(words, table.name),
      ...(said.description !== undefined && !((table.list || meaning?.isBetter) && meaning?.description !== undefined) ? said : meaning?.description !== undefined ? { description: meaning.description } : {}),
      table: place,
      ...(hasKey ? { key: keyFields } : {}),
      fields,
      ...(ask === undefined ? {} : { questions: { connection: ask, ...(meaning?.also ? { also: meaning.also } : {}), rows: [] } satisfies Questions }),
      source: sourceOf(reader, place, at, meaning ? { method: 'model', model: meaning.model, prompt: meaning.prompt } : { method: key?.by ?? 'key' }),
    },
    ...(open.length > 0 ? { open } : {}),
  }
}

const KIND_WORDS: Partial<Record<ColumnKind, string>> = { text: 'a text', integer: 'a number', decimal: 'a number', boolean: 'true or false', date: 'a day', moment: 'a time', json: 'a document of its own', list: 'a list' }
const MOST_NOTICED = 6

/** Which columns hold days though their type is another one. The values said it, so a person should have seen it, and above all where something else stands between the days. */
function writtenDaysIn({ columns }: TableDescription, names: ReadonlyMap<string, string>): string | null {
  const days = columns.flatMap(({ name, kind, written }) => (written && names.has(name) ? [{ name, kind, ...written }] : []))
  if (days.length === 0) return null
  const ways = Map.groupBy(days, (one) => `${one.kind === 'text' ? 'a text' : 'a number'} such as ${DAY_AS[one.as]}`)
  const odd = days.filter((one) => one.odd > 0).sort((a, b) => b.odd - a.odd).slice(0, MOST_NOTICED)
  const count = (many: number): string => many.toLocaleString('en-US')
  return [
    ...[...ways].map(([way, those]) => `${listed(those.map(({ name }) => `"${name}"`))} ${those.length === 1 ? 'keeps' : 'keep'} each day as ${way}.`),
    ...odd.map((one) => `In ${count(one.odd)} of ${count(one.filled)} rows "${one.name}" holds something that is no day, and it counts as nothing.`),
  ].join(' ')
}

/** Which fields are missing in some documents, and which are of another kind there. Nothing in the database says it, so a person should have seen it. */
function noticedIn({ columns, list }: TableDescription, names: ReadonlyMap<string, string>): string | null {
  const count = (many: number): string => many.toLocaleString('en-US')
  // of a list only what its items have: the rest stands with the documents themselves
  const seen = columns.flatMap((column) => (column.seen && names.has(column.name) && (!list || column.name.startsWith(list.path)) ? [{ name: column.name, ...column.seen }] : []))
  const said = [
    ...seen.filter(({ others }) => others.length > 0).map(({ name, others }) => `"${name}" is ${new Intl.ListFormat('en').format(others.slice(0, 3).map(({ kind, count: many }) => `${KIND_WORDS[kind] ?? 'something else'} in ${count(many)}`))}`),
    ...seen.filter(({ missing }) => missing > 0).sort((a, b) => b.missing - a.missing).map(({ name, missing }) => `"${name}" is missing in ${count(missing)}`),
  ]
  if (said.length === 0) return null
  return `${count(seen[0]!.documents)} ${list ? 'items' : 'documents'} were looked at: ${said.slice(0, MOST_NOTICED).join(', ')}${said.length > MOST_NOTICED ? `, and ${said.length - MOST_NOTICED} more like that` : ''}. A value that cannot be read as the others counts as nothing.`
}

/** What agents may do with each field, what people say for it and for its values, and a few values. Gives what only a person can answer. */
function addRights(table: TableDescription, fields: Record<string, FieldDraft>, names: ReadonlyMap<string, string>, joins: ReadonlySet<string>, meaning: TableMeaning | undefined): OpenPoint[] {
  const unsaid: string[] = []
  const times: string[] = []
  const standing = amountsOfDays(table)
  const periods = periodsOf(table)
  for (const column of table.columns) {
    const name = names.get(column.name)
    const field = name === undefined ? undefined : fields[name]
    if (!field) continue
    // whole cents are an amount, and no number of something
    const proposed = proposedRight(table, field.kept_in === undefined ? column : { ...column, kind: 'decimal' }, joins.has(column.name))
    // a whole number is only shown as long as nothing says that it counts something, and here the table says it
    const right = column.kind === 'integer' && standing.has(column.name) && Array.isArray(proposed) && !proposed.includes('join') && !proposed.includes('group') ? ['show' as const, 'add_up' as const]
      : periods.has(column.name) && Array.isArray(proposed) && !proposed.includes('group') ? ['show' as const, 'group' as const, ...proposed.filter((one) => one === 'join')] : proposed
    // An amount with more digits than a package has is a text there, and texts are not added up
    const isAmount = field.type === 'integer' || (field.type === 'string' && field.format === 'decimal')
    if (right === null) unsaid.push(name!)
    else field.agents_may = right === 'never' || (isAmount && field.rate === undefined) ? right : right.filter((one) => one !== 'add_up')
    if (right === 'never') continue
    if (field.type === 'string' && field.format === 'date-time') times.push(name!)
    const said = meaning?.columns.get(column.name)
    if (said?.also) field.also = said.also
    if (field.type !== 'integer' && (field.type !== 'string' || field.format !== undefined)) continue
    const typed = (values: readonly string[]) => (field.type === 'integer' ? values.map(Number).filter(Number.isSafeInteger) : values.filter((value) => value.trim() !== '' && textProblem(value, 'one') === null && [...value].length <= PACKAGE_LIMITS.value))
    const examples = field.enum === undefined ? typed(column.examples ?? []).slice(0, SHOWN_EXAMPLES) : []
    if (examples.length > 0) field.examples = examples
    const valueWords = withCodes(said?.valueWords ?? [], codesIn(column)).map(({ word, values }) => ({ word, values: typed(values) })).filter(({ values }) => values.length > 0)
    if (valueWords.length > 0) field.value_words = valueWords
  }
  return [
    ...(unsaid.length === 0 ? [] : [{ kind: 'question' as const, code: 'agents_may', field: 'fields', risk: 'middle' as const, text: `What may agents do with ${listed(unsaid.map((name) => `"${name}"`))}? People may write anything there, also about others, so no question touches ${unsaid.length === 1 ? 'it' : 'them'} until you say so.` }]),
    ...(times.length === 0 ? [] : [{ kind: 'question' as const, code: 'time_zone', field: 'questions.time_zone', risk: 'middle' as const, text: `By which clock does a day begin, for ${listed(times.map((name) => `"${name}"`))}? Until you say it, it is UTC, and what happens in the first hours of a month can count for the month before.` }]),
  ]
}

/** What the comment says of a code for which the model gave no word. The word of the model goes first: it is in the language of the map. */
function withCodes(ofModel: readonly CodeWord[], ofComment: readonly CodeWord[]): CodeWord[] {
  const [words, said] = [new Set(ofModel.map(({ word }) => sameWord(word))), new Set(ofModel.flatMap(({ values }) => values))]
  return [...ofModel, ...ofComment.map(({ word, values }) => ({ word, values: values.filter((value) => !said.has(value)) })).filter(({ word, values }) => values.length > 0 && !words.has(sameWord(word)))]
}

/** Values of a column that a draft holds: enough to see what is in it. */
const SHOWN_EXAMPLES = 5

/** A key that the database declares, or one that was found by counting `rows` rows. */
export interface FoundKey {
  columns: string[]
  by: 'key' | 'match'
  rows?: number
}

const upTo = (text: string, max: number): string => ([...text].length <= max ? text : `${[...text].slice(0, max - 1).join('')}…`)
const listed = (names: readonly string[]): string => (names.length <= 5 ? new Intl.ListFormat('en').format(names) : `${names.slice(0, 5).join(', ')} and ${names.length - 5} more`)
const some = (names: readonly string[]): string => names.slice(0, 3).map((name) => `"${name}"`).join(', ')

/** The id comes from the name of the table and not from the title, so that another title of a model does not make another id. */
const idWish = (words: readonly string[], table: TableName): string => idFrom(titleFrom(words, table.name), 'object')

/** The field of an object in the map that holds this column, also when a person gave it another name. */
export function fieldForColumn(content: EntryContent, column: string): string | null {
  const fields = content.fields as Record<string, { column?: string }> | undefined
  if (fields === undefined || fields === null || typeof fields !== 'object') return null
  const renamed = Object.entries(fields).find(([, field]) => field?.column === column)
  if (renamed) return renamed[0]
  return Object.hasOwn(fields, column) && fields[column]?.column === undefined ? column : null
}

/** A link as a draft. The two objects are the ones of the map, with the ids and the names of fields that they have there. Null when one of the fields is gone. */
export function linkFind(reader: Pick<DatabaseReader, 'name'>, link: TableLink, from: EntryContent, to: EntryContent, at: string, model?: { model: string; prompt: string }): Find | null {
  const fromFields = link.from.columns.map((column) => fieldForColumn(from, column))
  const toFields = link.to.columns.map((column) => fieldForColumn(to, column))
  const whenField = link.when ? fieldForColumn(from, link.when.column) : null
  if (fromFields.includes(null) || toFields.includes(null) || (link.when && whenField === null)) return null
  const share = link.matches ? shareOf(link.matches) : null
  const role = link.role ?? null
  const place = `${columnsPlace(link.from)} = ${columnsPlace(link.to)}${link.when ? ` when ${link.when.column} = ${link.when.equals}` : ''}`
  const kind = (from.fields as Record<string, { type?: string }>)[whenField ?? '']?.type
  const equals = link.when && kind === 'integer' && /^-?\d{1,15}$/.test(link.when.equals) ? Number(link.when.equals) : link.when?.equals
  return {
    kind: 'link',
    content: {
      id: idFrom(`${from.id} ${role ?? ''} ${to.id}`, 'link'),
      title: upTo(`${from.title} → ${to.title}${role ? ` (${role})` : ''}`, PACKAGE_LIMITS.title),
      ...(link.reason === 'versions' && { description: 'There is one row for each version. Choose the one of today, or the one of a day.' }),
      ...(link.reason === 'texts' && { description: 'There is one row for each language. Choose one of them.' }),
      from: { object: from.id, fields: fromFields },
      to: { object: to.id, fields: toFields },
      many: link.many,
      ...(link.inside && { inside: true }),
      ...(link.when ? { when: { field: whenField, equals } } : {}),
      source: sourceOf(reader, upTo(place, PACKAGE_LIMITS.value), at, link.how === 'model' ? { method: 'model', ...model } : link.how === 'match' ? { method: 'match', ...(share === null ? {} : { share }) } : { method: 'key' }),
    },
    ...(link.how === 'key' && !link.inside ? {} : { open: [...(link.how === 'key' ? [] : [guessOf(link, to.title)]), ...(link.inside ? [insideOf(link, link.inside, to.title)] : [])] }),
  }
}

/** Whether a row lies in the one that it points to: nobody can read that in a database. */
function insideOf({ from }: TableLink, { lower, uppers, deeper }: TreeShape, title: string): OpenPoint {
  const column = from.columns.at(-1)!
  return {
    kind: 'guess', code: 'inside', field: 'inside', risk: 'middle',
    text: `Does each "${title}" lie in the one that "${column}" names, as a product group in a larger one?`,
    reason: `${lower === 0 ? `The name "${column}" says it.` : `${lower} rows name ${uppers} others, and ${deeper} of them lie still deeper.`} A question can then take one of them with everything below it.`,
  }
}

/** Where only the values or only a model speaks for a link, it is no surer than this, however many values are there: numbers of a small range meet whatever they mean. */
const ONE_WITNESS = 0.5
/** Fewer values than these can all be there by accident. */
const FEW_VALUES = 20
/** What was guessed about a link that the database does not declare, and why, for the person who decides. */
function guessOf(link: TableLink, to: string): OpenPoint {
  const column = link.from.columns.at(-1)!
  const why: Record<Reason, string> = {
    same: `The name "${column}" says it.`,
    role: `The name "${column}" says it.`,
    part: `"${column}" is a part of the name of the other table.`,
    short: `"${column}" looks like a short form of the name of the other table.`,
    meaning: `"${column}" and the name of the other table mean the same.`,
    key_name: `"${column}" ends with the name of a key of the other table.`,
    person: `"${column}" says that a person stands here, and the other table holds people.`,
    self: `The name "${column}" points to another row of the same table.`,
    columns: 'All columns of the key of the other table are here.',
    comment: `The comment of "${column}" names the other table.`,
    together: `They belong to the same tables as the key of the other table.`,
    key_part: `"${column}" is a part of the key of its table, and only one other table has a column of this name.`,
    same_number: `"${column}" has the name of a number of the other table to which one more table points.`,
    versions: `The other table has a row for each version, and "${column}" is the number of what they are versions of.`,
    texts: `The other table has one row for each language, and "${column}" is the other part of its key.`,
    values: 'No name speaks for it, only the values.',
    none: '',
  }
  const share = link.matches ? shareOf(link.matches) : null
  const isOneWitness = link.how === 'model' || link.reason === 'values' || (link.many === 'both' && link.reason !== 'texts' && link.reason !== 'versions')
  const missing = link.matches ? link.matches.values - link.matches.found : 0
  const values = share === null ? 'There were no values to compare.' : missing === 0 ? `All ${link.matches!.values} different values that were looked at are there.` : `${link.matches!.found} of ${link.matches!.values} different values are there, and ${missing} are not.`
  return {
    kind: 'guess',
    code: 'guessed_link',
    // Without a name or without values only one of two witnesses speaks for it
    risk: share === null || share < 80 || isOneWitness ? 'high' : 'middle',
    text: `The database does not declare this link. ${link.from.columns.length > 1 ? `Do ${link.from.columns.map((name) => `"${name}"`).join(' and ')} together name one "${to}"` : `Does "${column}" hold the number of "${to}"`}${link.when ? ` when "${link.when.column}" is ${link.when.equals}` : ''}?`,
    reason: `${link.how === 'model' ? 'A model proposed it.' : link.when ? `"${link.when.column}" says what "${column}" is the number of.` : why[link.reason ?? 'none']} ${values}`.trim(),
    evidence: { sure: share === null ? 0 : Math.min(share / 100, isOneWitness ? ONE_WITNESS : link.matches!.values >= FEW_VALUES ? 0.99 : link.reason === 'same' ? 0.9 : 0.85), ...(share !== null && { keys: { found: link.matches!.found, of: link.matches!.values } }) },
  }
}

/** Columns of a table that a link uses. They stay among the fields of a very wide table. */
export function linkedColumns(links: readonly TableLink[], table: TableName): Set<string> {
  const same = (side: TableName) => side.schema === table.schema && side.name === table.name
  return new Set(links.flatMap((link) => [...(same(link.from) ? [...link.from.columns, ...(link.when ? [link.when.column] : [])] : []), ...(same(link.to) ? link.to.columns : [])]))
}

/** The key that the database declares: the primary key, or the first other key whose columns are always filled. */
export function declaredKey(table: TableDescription): string[] | null {
  if (table.primaryKey) return table.primaryKey
  return table.uniqueKeys.find((key) => key.every((name) => columnOf(table, name)?.nullable === false)) ?? null
}
