/**
 * Reads open semantic files: Apache Ossie, which was called Open Semantic Interchange before, as YAML or JSON.
 *
 * - https://github.com/apache/ossie/blob/main/core-spec/spec.md, "Name Resolution": a field is made of columns of its source, and a number of fields
 * - https://github.com/apache/ossie/blob/main/core-spec/expression_language.md
 *
 * Version 0.1 has a list of models in one file, and its numbers may name a column that no field has. Since 0.3 a file is one model.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { addField, columnBehind, lazy, madeBy, onlyDay, Spellings, withRoles, type Field } from './fields.ts'
import { emptyModel, refuse, type Left, type Lies, type ModelFile, type Place, type ReadModel, type Said, type TheirLink, type TheirModel, type TheirTable, type Translated } from './model.ts'
import { Ids, Nested } from './nested.ts'
import type { Columns, Found, Names, Notes } from './scope.ts'
import { kindOfType, wholeTable } from './sql/column.ts'
import { Formula } from './sql/formula.ts'
import type { Sql, SqlOptions } from './sql/parse.ts'
import type { Engine } from './sql/rows.ts'
import { tablesOf, yes, type ColumnName } from './tree.ts'
import { filled, get, groupOf, has, listOf, pair, textsOf, unknownIn, valueOf } from './values.ts'
import { Untold, type WhyCode } from './why.ts'

/** A formula with the language that it is written in. */
interface Spelled { text: string; engine: Engine | null; sql(): Sql }
interface RowField extends Field { isTime: boolean }
interface Metric {
  name: string
  place: Place
  spelled: Spelled
  group: unknown
  /** Null: it belongs to the whole model. */
  set: Dataset | null
  whole: Whole
}
interface Dataset {
  table: TheirTable
  whole: Whole
  why: Untold | null
  fields: Map<string, RowField[]>
  metrics: Map<string, Metric[]>
  spell: (column: string) => string
}
interface Whole {
  sets: Map<string, Dataset[]>
  metrics: Map<string, Metric[]>
  /** Version 0.1: a name that is no field is a column. */
  isOld: boolean
}

const set = (...names: string[]): ReadonlySet<string> => new Set(names)
const ROOT = set('version', 'name', 'description', 'ai_context', 'datasets', 'relationships', 'metrics', 'nonportable_extensions', 'custom_extensions', 'semantic_model', 'dialects', 'vendors')
const DATASET = set('name', 'source', 'primary_key', 'unique_keys', 'description', 'ai_context', 'fields', 'metrics', 'nonportable_extensions', 'custom_extensions')
const FIELD = set('name', 'expression', 'dimension', 'label', 'display_name', 'description', 'datatype', 'ai_context', 'extended_metadata', 'nonportable_extensions', 'custom_extensions')
const METRIC = set('name', 'expression', 'display_name', 'description', 'datatype', 'ai_context', 'extended_metadata', 'nonportable_extensions', 'custom_extensions')
const RELATIONSHIP = set('name', 'from', 'to', 'from_columns', 'to_columns', 'cardinality', 'ai_context', 'nonportable_extensions', 'custom_extensions')
const MANY: Readonly<Record<string, 'from' | 'to' | 'none'>> = { manytoone: 'from', onetomany: 'to', onetoone: 'none' }
const KINDS = { string: 'text', integer: 'integer', decimal: 'decimal', float: 'decimal', boolean: 'boolean', date: 'date', time: 'time', datetime: 'moment', datetimetz: 'moment', opaque: 'other' } as const

/** The languages of SQL that are read here, and the first of them counts. Each other one is a language of its own. */
const DIALECTS: readonly (readonly [string, Engine | null, SqlOptions])[] = [
  ['ANSI_SQL', null, {}], ['OSSIE_SQL_2026', 'ossie', {}], ['POSTGRES', null, {}], ['SNOWFLAKE', 'snowflake', { backslash: true }], ['DATABRICKS', 'databricks', { backslash: true, doubleQuotes: 'text' }],
  ['BIGQUERY', null, { backslash: true, doubleQuotes: 'text' }], ['REDSHIFT', null, {}], ['DUCKDB', null, {}], ['TRINO', null, {}],
]
const YES = yes(true)
const small = (name: string): string => name.toLowerCase()
const add = <Of>(map: Map<string, Of[]>, name: string, one: Of): void => { const list = map.get(small(name)); if (list) list.push(one); else map.set(small(name), [one]) }
function saidIn(group: unknown): Said {
  const also = textsOf(get(get(group, 'ai_context'), 'synonyms'))
  return { ...pair('title', filled(get(group, 'display_name'))), ...pair('description', filled(get(group, 'description'))), ...(also.length > 0 ? { also } : {}) }
}
/** A name in a list of keys can stand in quotes, as in a formula. */
const bare = (name: string): string => /^"((?:[^"]|"")+)"$/.exec(name)?.[1]?.replaceAll('""', '"') ?? name

function spelledIn(group: unknown): Spelled | null {
  const expression = get(group, 'expression')
  const own = filled(get(expression, 'sql')) ?? (groupOf(expression) ? undefined : filled(expression))
  if (own !== undefined) return { text: own, engine: 'ossie', sql: lazy(own, {}) }
  const given = [...listOf(get(expression, 'nonportable_dialects')), ...listOf(get(expression, 'dialects'))].flatMap((one) => { const text = filled(get(one, 'expression')); return text === undefined ? [] : [{ text, dialect: (filled(get(one, 'dialect')) ?? 'ANSI_SQL').toUpperCase() }] })
  for (const [name, engine, options] of DIALECTS) { const one = given.find(({ dialect }) => dialect === name); if (one) return { text: one.text, engine, sql: lazy(one.text, options) } }
  const [other] = given
  return other ? { text: other.text, engine: null, sql: () => { throw new Untold('other_language', other.dialect) } } : null
}

export function readOssie(files: readonly ModelFile[]): ReadModel {
  const model = emptyModel('ossie')
  const reader = new OssieReader(model)
  for (const file of files) {
    const read = valueOf(file)
    if (!read.ok) return read
    const root = groupOf(read.value)
    const version = filled(get(root, 'version'))
    const models = root && Array.isArray(root.datasets) ? [root] : listOf(root?.semantic_model).filter((one) => Array.isArray(get(one, 'datasets')))
    if (!root || models.length === 0) { model.left.push({ kind: 'other', name: file.path, place: { file: file.path, at: 'file' }, why: { code: 'no_part' } }); continue }
    if (version !== undefined && !/^0\.\d/.test(version)) return refuse('other_version', `"${file.path}" is a semantic file of version ${startOf(version, 20)}, and versions 0.1 to 0.3 are known here.`, { file: file.path })
    const isOld = !Array.isArray(root.datasets) || /^0\.1(?:\.|$)/.test(version ?? '')
    if (models[0] !== root) model.left.push(...unknownIn(root, ROOT, { file: file.path, at: 'file' }))
    for (const one of models) reader.whole(one, file.path, isOld, models.length > 1 ? `${filled(get(one, 'name')) ?? '?'}: ` : '')
  }
  if (!reader.isOne) return refuse('not_a_model', 'No open semantic file is in here: there are no "datasets".')
  return { ok: true, model }
}

class OssieReader {
  isOne = false
  private readonly ids = new Ids()
  private readonly nested = new Nested<Metric>()
  private readonly spellings = new Spellings()
  private readonly byId = new Map<string, Dataset>()
  private readonly model: TheirModel

  constructor(model: TheirModel) { this.model = model }

  private leave(kind: Left['kind'], name: string, place: Place, code: WhyCode, more?: string, said?: string): void {
    this.model.left.push({ kind, name, place, why: more === undefined ? { code } : { code, name: more }, ...(said === undefined ? {} : { said }) })
  }

  /** `before`: in front of each place, when one file holds several models. */
  whole(root: unknown, file: string, isOld: boolean, before: string): void {
    this.isOne = true
    const at = (where: string): Place => ({ file, at: `${before}${where}` })
    const name = filled(get(root, 'name')) ?? file
    this.model.left.push(...unknownIn(root, ROOT, at('file')))
    const about = filled(get(root, 'description'))
    if (about !== undefined) this.leave('other', `${name}: description`, at('description'), 'about_all', undefined, about)
    this.beside([root], name, at('model'))
    const whole: Whole = { sets: new Map(), metrics: new Map(), isOld }
    const sets = listOf(get(root, 'datasets')).flatMap((one) => this.dataset(one, whole, at) ?? [])
    for (const one of listOf(get(root, 'metrics'))) this.metric(one, 'metrics', null, whole, at)
    this.beside(listOf(get(root, 'metrics')), `${name}: numbers`, at('metrics'))
    for (const one of sets) this.finish(one)
    this.links(listOf(get(root, 'relationships')), whole, at)
    this.beside(listOf(get(root, 'relationships')), `${name}: links`, at('relationships'))
    for (const metric of [...sets.flatMap(({ metrics }) => [...metrics.values()].flat()), ...[...whole.metrics.values()].flat()]) this.number(metric)
  }

  /** What is no meaning stands in the list once for all of them: orders for another program, its settings, and how things are shown. */
  private beside(groups: readonly unknown[], name: string, place: Place): void {
    const say = (what: string, code: WhyCode, holds: (group: unknown) => boolean) => { const count = groups.filter(holds).length; if (count > 0) this.leave('other', `${name}: ${what}${count > 1 ? ` (${count})` : ''}`, { ...place, at: `${place.at}.${what}` }, code) }
    say('instructions', 'orders', (group) => { const context = get(group, 'ai_context'); return (context !== undefined && !groupOf(context)) || has(context, 'instructions') })
    say('extensions', 'settings', (group) => listOf(get(group, 'nonportable_extensions')).length + listOf(get(group, 'custom_extensions')).length > 0)
    say('display', 'display', (group) => has(group, 'label') || Object.keys(groupOf(get(group, 'extended_metadata')) ?? {}).some((key) => key !== 'hidden'))
    for (const group of groups) for (const example of textsOf(get(get(group, 'ai_context'), 'examples'))) this.leave('question', example, { ...place, at: `${place.at}.examples` }, 'question')
  }

  private dataset(one: unknown, whole: Whole, at: (where: string) => Place): Dataset | null {
    const name = filled(get(one, 'name'))
    if (name === undefined) { this.leave('table', 'a table without a name', at('datasets'), 'not_readable', 'it has no name'); return null }
    const place = at(`datasets.${name}`)
    this.model.left.push(...unknownIn(one, DATASET, place))
    const source = get(one, 'source')
    const query = groupOf(source) ? undefined : filled(source)
    const parts = filled(get(source, 'kind')) === 'table' ? textsOf(get(source, 'identifier')) : []
    const [own, schema, database] = parts.toReversed()
    const lies: Lies | null = own !== undefined ? { ...pair('database', database), ...pair('schema', schema), name: own } : query === undefined ? null : wholeTable(/^\s*(?:select|with|\()/i.test(query) ? query : `select * from ${query}`)
    const why = lies ? null : source === undefined ? new Untold('not_readable', 'nothing says where the table lies') : query === undefined ? new Untold('unknown', `source.kind: ${filled(get(source, 'kind')) ?? '?'}`) : new Untold('made_table')
    const table: TheirTable = { id: this.ids.for(name), name, place, lies, fields: [], key: [], ...saidIn(one) }
    const dataset: Dataset = { table, whole, why, fields: new Map(), metrics: new Map(), spell: this.spellings.for(lies, table.id) }
    add(whole.sets, name, dataset)
    this.byId.set(table.id, dataset)
    if (why) this.leave('table', name, place, why.why.code, why.why.name, query)
    this.beside([one, ...listOf(get(one, 'fields')), ...listOf(get(one, 'metrics'))], name, place)
    for (const field of listOf(get(one, 'fields'))) this.field(field, dataset)
    for (const metric of listOf(get(one, 'metrics'))) this.metric(metric, `datasets.${name}.metrics`, dataset, whole, at)
    table.key = textsOf(get(one, 'primary_key')).flatMap((key) => this.columnOf(dataset, key, whole) ?? [])
    return dataset
  }

  private field(one: unknown, { table, fields, spell }: Dataset): void {
    const name = filled(get(one, 'name'))
    const place = { ...table.place, at: `${table.place.at}.fields.${name ?? '?'}` }
    const spelled = spelledIn(one)
    if (name === undefined || !spelled) { this.leave('field', `${table.name}.${name ?? '?'}`, place, 'not_readable', name === undefined ? 'it has no name' : 'it has no formula'); return }
    this.model.left.push(...unknownIn(one, FIELD, place))
    const type = filled(get(one, 'datatype'))?.toLowerCase()
    const kind = type === undefined ? undefined : Object.hasOwn(KINDS, type) ? KINDS[type as keyof typeof KINDS] : kindOfType(type)
    const isTime = get(get(one, 'dimension'), 'is_time')
    add(fields, name, {
      name, place, expr: spelled.text, sql: () => spelled.sql(), said: saidIn(one), ...pair('kind', kind), isTime: typeof isTime === 'boolean' ? isTime : kind === 'date' || kind === 'moment',
      // a field is made of columns, and never of other fields
      names: { find: (parts) => { if (parts.length > 2 || (parts.length === 2 && small(parts[0]!) !== 'source' && small(parts[0]!) !== small(table.name))) throw new Untold('not_in_file', parts.join('.')); return { is: 'column', column: { table: table.id, field: spell(parts.at(-1)!) } } } },
    })
  }

  private metric(one: unknown, where: string, dataset: Dataset | null, whole: Whole, at: (where: string) => Place): void {
    const name = filled(get(one, 'name'))
    const place = at(`${where}.${name ?? '?'}`)
    const spelled = spelledIn(one)
    if (name === undefined || !spelled) { this.leave('number', name ?? '?', place, 'not_readable', name === undefined ? 'it has no name' : 'it has no formula'); return }
    this.model.left.push(...unknownIn(one, METRIC, place))
    add((dataset ?? whole).metrics, name, { name, place, spelled, group: one, set: dataset, whole })
  }

  private finish({ table, why, fields }: Dataset): void {
    for (const field of [...fields.values()].flat()) {
      if (why) this.leave('field', `${table.name}.${field.name}`, field.place, why.why.code, why.why.name)
      else addField(table, field, this.model.left)
    }
    if (!why) this.model.tables.push(table)
  }

  /** The column behind a field that a key or a link names. Null: the field is made by a formula, or nobody knows it. */
  private columnOf(dataset: Dataset, name: string, { isOld }: Whole): string | null {
    const fields = dataset.fields.get(small(bare(name))) ?? []
    if (fields.length === 0) return isOld ? dataset.spell(bare(name)) : null
    try { const behind = fields.length === 1 ? columnBehind(fields[0]!) : null; return behind && !behind.isDay ? behind.column.field : null } catch (error) { if (error instanceof Untold) return null; throw error }
  }

  private links(list: readonly unknown[], whole: Whole, at: (where: string) => Place): void {
    const made = list.flatMap((one): { link: TheirLink; ends: string }[] => {
      const [left, right] = [filled(get(one, 'from')) ?? '?', filled(get(one, 'to')) ?? '?']
      const name = filled(get(one, 'name')) ?? `${left} → ${right}`
      const place = at(`relationships.${name}`)
      this.model.left.push(...unknownIn(one, RELATIONSHIP, place))
      const stays = (code: WhyCode, more?: string): [] => { this.leave('link', name, place, code, more); return [] }
      const [from, to] = [whole.sets.get(small(left)), whole.sets.get(small(right))].map((found) => (found?.length === 1 ? found[0]! : null))
      if (!from || !to) return stays('link_without_end')
      const why = from.why ?? to.why
      if (why) return stays(why.why.code, why.why.name)
      const [own, other] = [textsOf(get(one, 'from_columns')), textsOf(get(one, 'to_columns'))]
      if (own.length === 0 || own.length !== other.length) return stays('not_readable', 'nothing says which columns belong together')
      const sides = [own.map((column) => this.columnOf(from, column, whole)), other.map((column) => this.columnOf(to, column, whole))] as const
      const gone = [...own.filter((_, at_) => sides[0][at_] === null).map((column) => `${left}.${column}`), ...other.filter((_, at_) => sides[1][at_] === null).map((column) => `${right}.${column}`)]
      if (gone.length > 0) return gone.some((column) => this.isMade(column, whole)) ? stays('link_by_formula') : stays('not_in_file', gone.join(', '))
      const many = MANY[small(filled(get(one, 'cardinality')) ?? 'ManyToOne').replaceAll(/[_\s-]/g, '')]
      if (!many) return stays('unknown', `cardinality: ${filled(get(one, 'cardinality'))}`)
      return [{ link: { name, place, from: { table: from.table.id, columns: sides[0] as string[] }, to: { table: to.table.id, columns: sides[1] as string[] }, many, ...saidIn(one) }, ends: JSON.stringify([from.table.lies, to.table.lies]) }]
    })
    for (const link of withRoles(made)) this.model.links.push(link)
  }
  private isMade(name: string, { sets }: Whole): boolean { const at = name.indexOf('.'); return sets.get(small(name.slice(0, at)))?.[0]?.fields.has(small(bare(name.slice(at + 1)))) ?? false }

  private number(metric: Metric): void {
    const { name, place, group, spelled } = metric
    this.model.numbers.push({
      name, place, said: spelled.text, ...saidIn(group),
      translate: (columns, notes) => {
        const made = this.translated(metric, columns, notes)
        if (get(get(group, 'extended_metadata'), 'hidden') === true) notes.add('hidden')
        return { formula: made.formula, day: this.dayOf(made, columns, notes) }
      },
    })
  }

  private translated(metric: Metric, columns: Columns, notes: Notes): Translated {
    return this.nested.of(metric, metric.name, columns, notes, (own) => {
      const { set: dataset, whole, spelled } = metric
      if (dataset?.why) throw dataset.why
      const names = dataset ? this.namesIn(dataset, columns, own) : this.namesOver(whole, columns, own)
      return { formula: new Formula(dataset?.table.id ?? '', names, columns, own, spelled.engine).outside(spelled.sql(), YES), day: null }
    })
  }

  /** The only field of its table that stands for the time. */
  private dayOf({ formula }: Translated, columns: Columns, notes: Notes): ColumnName | null {
    const ids = tablesOf(formula)
    const dataset = ids.length === 1 ? this.byId.get(ids[0]!) : undefined
    return dataset ? onlyDay([...dataset.fields.values()].flat().filter(({ isTime }) => isTime).map((field) => { try { return columnBehind(field)?.column ?? null } catch (error) { if (error instanceof Untold) return null; throw error } }), columns, notes) : null
  }

  /** In a number of a table, a name is a field of it, and `source.` stands before a column. */
  private namesIn(dataset: Dataset, columns: Columns, notes: Notes): Names<Sql> {
    return {
      find: (parts, isInRow) => {
        const [name, of] = [parts.at(-1)!, parts.length === 2 ? parts[0]! : null]
        if (parts.length > 2) throw new Untold('not_in_file', parts.join('.'))
        if (of !== null && small(of) === 'source' && !dataset.fields.has('source')) return { is: 'column', column: { table: dataset.table.id, field: dataset.spell(name) } }
        if (of !== null && small(of) !== small(dataset.table.name)) throw dataset.whole.sets.has(small(of)) ? new Untold('several_tables', `${dataset.table.name}, ${of}`) : new Untold('not_in_file', parts.join('.'))
        return this.named(dataset, name, isInRow, columns, notes)
      },
    }
  }
  private named(dataset: Dataset, name: string, isInRow: boolean, columns: Columns, notes: Notes): Found<Sql> {
    const fields = dataset.fields.get(small(name)) ?? []
    const metrics = isInRow ? [] : (dataset.metrics.get(small(name)) ?? [])
    if (metrics.length > 1 || new Set(fields.map(({ expr }) => expr)).size > 1) throw new Untold('twice', name)
    if (metrics[0]) return { is: 'number', formula: this.translated(metrics[0], columns, notes).formula }
    if (fields[0]) return madeBy(fields[0])
    if (isInRow && dataset.metrics.has(small(name))) throw new Untold('by_group')
    if (!dataset.whole.isOld) throw new Untold('not_in_file', `${dataset.table.name}.${name}`)
    return { is: 'column', column: { table: dataset.table.id, field: dataset.spell(name) } }
  }

  /** In a number of the whole model, a name says its table. In version 0.1, a name alone is the field that only one table has. */
  private namesOver(whole: Whole, columns: Columns, notes: Notes): Names<Sql> {
    return {
      find: (parts, isInRow) => {
        const name = parts.at(-1)!
        if (parts.length > 2) throw new Untold('not_in_file', parts.join('.'))
        const own = parts.length === 1 && !isInRow ? (whole.metrics.get(small(name)) ?? []) : []
        if (own.length > 1) throw new Untold('twice', name)
        if (own[0]) return { is: 'number', formula: this.translated(own[0], columns, notes).formula }
        const sets = parts.length === 2 ? (whole.sets.get(small(parts[0]!)) ?? []) : whole.isOld ? [...whole.sets.values()].flat().filter(({ fields }) => fields.has(small(name))) : []
        if (sets.length !== 1) throw new Untold(sets.length === 0 ? 'not_in_file' : 'twice', parts.join('.'))
        if (sets[0]!.why) throw sets[0]!.why
        return this.named(sets[0]!, name, isInRow, columns, notes)
      },
    }
  }
}
