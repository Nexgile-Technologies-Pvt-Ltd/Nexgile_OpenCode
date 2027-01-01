/**
 * Reads the semantic views of Snowflake in their YAML form, which is also the form of the older semantic model files on a stage.
 *
 * - https://docs.snowflake.com/en/user-guide/views-semantic/semantic-view-yaml-spec
 * - What a name in a formula means: https://docs.snowflake.com/en/user-guide/views-semantic/validation-rules ("Name resolution")
 * - The older words `measures`, `default_aggregation`, `unique` and `join_type`: `semantic_model.proto` in Snowflake-Labs/semantic-model-generator
 *
 * A view that exists only in the database is written as YAML by `SYSTEM$READ_YAML_FROM_SEMANTIC_VIEW`.
 */
import { addField, columnBehind, lazy, madeBy, onlyDay, type Field } from './fields.ts'
import { emptyModel, refuse, type Left, type Lies, type ModelFile, type Place, type ReadModel, type Said, type TheirModel, type TheirTable, type Translated } from './model.ts'
import { Ids, Nested } from './nested.ts'
import type { Columns, Found, Names, Notes } from './scope.ts'
import { kindOfType, wholeTable } from './sql/column.ts'
import { Formula } from './sql/formula.ts'
import type { Sql } from './sql/parse.ts'
import { all, tablesOf, yes, type ColumnName } from './tree.ts'
import { filled, get, groupOf, has, listOf, pair, textsOf, unknownIn, valueOf } from './values.ts'
import { Untold, type WhyCode } from './why.ts'

interface RowField extends Field {
  sort: 'dimension' | 'time' | 'fact'
}
interface Metric {
  name: string
  place: Place
  expr: string
  sql(): Sql
  group: unknown
  /** Null: it belongs to the view, and can be made of the numbers of several tables. */
  sheet: Sheet | null
  view: View
  /** `default_aggregation` of a fact: how it is added up when nobody says it. */
  aggregation?: { name: string; field: RowField }
}
/** One table of a view, with its fields and numbers by their small letters. */
interface Sheet {
  table: TheirTable
  view: View
  why: Untold | null
  fields: Map<string, RowField[]>
  metrics: Map<string, Metric[]>
  /** The spelling of each column that is known. Snowflake takes `order_id` and `ORDER_ID` for the same. */
  letters: Map<string, string>
  uniqueKeys: string[][]
  /** The columns that hold its days, once somebody has asked. */
  days?: (ColumnName | null)[]
}
interface View {
  sheets: Map<string, Sheet[]>
  metrics: Map<string, Metric[]>
  /** Fields of the whole view, which are added up by groups first. */
  byGroup: Set<string>
  variables: Set<string>
}

const set = (...names: string[]): ReadonlySet<string> => new Set(names)
const ROOT = set('name', 'description', 'comment', 'execute_as', 'imports', 'tables', 'relationships', 'variables', 'metrics', 'facts', 'dimensions', 'verified_queries', 'custom_instructions', 'module_custom_instructions', 'max_staleness', 'materializations', 'tags')
const TABLE = set('name', 'synonyms', 'description', 'base_table', 'primary_key', 'unique_keys', 'foreign_keys', 'dimensions', 'time_dimensions', 'facts', 'measures', 'metrics', 'filters', 'tags', 'is_imported')
const FIELD = set('name', 'synonyms', 'description', 'expr', 'data_type', 'unique', 'is_enum', 'sample_values', 'cortex_search_service', 'cortex_search_service_name', 'labels', 'tags', 'access_modifier', 'default_aggregation')
const METRIC = set('name', 'synonyms', 'description', 'expr', 'data_type', 'access_modifier', 'non_additive_dimensions', 'using_relationships', 'filter', 'tags', 'sample_values')
const RELATIONSHIP = set('name', 'left_table', 'right_table', 'relationship_columns', 'join_type', 'relationship_type', 'expr', 'description', 'synonyms')
const RELATED = set('left_column', 'right_column', 'type', 'right_range')
const MANY: Readonly<Record<string, 'from' | 'to' | 'both' | 'none'>> = { many_to_one: 'from', one_to_many: 'to', many_to_many: 'both', one_to_one: 'none' }

const SNOWFLAKE = { backslash: true } as const
const YES = yes(true)
const small = (name: string): string => name.toLowerCase()
const add = <Of>(map: Map<string, Of[]>, name: string, one: Of): void => { const list = map.get(small(name)); if (list) list.push(one); else map.set(small(name), [one]) }
const saidIn = (group: unknown): Said => { const also = textsOf(get(group, 'synonyms')); return { ...pair('description', filled(get(group, 'description')) ?? filled(get(group, 'comment'))), ...(also.length > 0 ? { also } : {}) } }

/** True for a file that holds `create semantic view` and no YAML. */
export const isSemanticViewSql = (text: string): boolean => /^(?:\s|--[^\n]*\n)*create\s+(?:or\s+(?:replace|alter)\s+)?semantic\s+view\b/i.test(text.slice(0, 20_000))

export function readSnowflake(files: readonly ModelFile[]): ReadModel {
  const model = emptyModel('snowflake')
  const reader = new SnowflakeReader(model)
  for (const file of files) {
    const read = valueOf(file)
    if (!read.ok) return read
    reader.file(file.path, read.value)
  }
  if (!reader.isOne) return refuse('not_a_model', 'No semantic view of Snowflake is in here: there is no "tables" with a "base_table".')
  return { ok: true, model }
}

class SnowflakeReader {
  isOne = false
  private readonly ids = new Ids()
  private readonly nested = new Nested<Metric>()
  private readonly byId = new Map<string, Sheet>()
  /** One spelling for the columns of each table of the database, also when two views name it. */
  private readonly spellings = new Map<string, Map<string, string>>()
  private readonly model: TheirModel

  constructor(model: TheirModel) { this.model = model }

  private leave(kind: Left['kind'], name: string, place: Place, code: WhyCode, more?: string, said?: string): void {
    this.model.left.push({ kind, name, place, why: more === undefined ? { code } : { code, name: more }, ...(said === undefined ? {} : { said }) })
  }

  file(file: string, value: unknown): void {
    const at = (where: string): Place => ({ file, at: where })
    const root = groupOf(value)
    if (!root || (!Array.isArray(root.tables) && !Array.isArray(root.imports))) { this.leave('other', file, at('file'), 'no_part'); return }
    this.isOne = true
    const view: View = { sheets: new Map(), metrics: new Map(), byGroup: new Set(), variables: new Set() }
    this.model.left.push(...unknownIn(root, ROOT, at('file')))
    const own = filled(root.name) ?? file
    for (const name of ['description', 'comment']) { const said = filled(root[name]); if (said !== undefined) this.leave('other', `${own}: ${name}`, at(name), 'about_all', undefined, said) }
    for (const [name, code] of [['execute_as', 'rights'], ['max_staleness', 'speed'], ['materializations', 'speed'], ['tags', 'settings'], ['custom_instructions', 'orders']] as const) if (has(root, name)) this.leave('other', `${own}: ${name}`, at(name), code)
    for (const name of Object.keys(groupOf(root.module_custom_instructions) ?? {})) this.leave('other', `${own}: ${name}`, at(`module_custom_instructions.${name}`), 'orders')
    for (const one of listOf(root.imports)) { const name = filled(get(one, 'name')) ?? '?'; this.leave('other', name, at(`imports.${name}`), 'another_file', name) }
    for (const one of listOf(root.variables)) { const name = filled(get(one, 'name')) ?? '?'; view.variables.add(small(name)); this.leave('other', name, at(`variables.${name}`), 'parameter', name) }
    for (const list of ['facts', 'dimensions']) for (const one of listOf(root[list])) { const name = filled(get(one, 'name')) ?? '?'; view.byGroup.add(small(name)); this.leave('field', name, at(`${list}.${name}`), 'by_group', undefined, filled(get(one, 'expr'))) }
    for (const one of listOf(root.verified_queries)) { const name = filled(get(one, 'question')) ?? filled(get(one, 'name')) ?? '?'; this.leave('question', name, at(`verified_queries.${filled(get(one, 'name')) ?? name}`), 'question') }

    const sheets = listOf(root.tables).flatMap((one) => this.table(one, view, at, has(root, 'imports')) ?? [])
    for (const one of listOf(root.metrics)) this.metric(one, 'metrics', null, view, at)
    for (const sheet of sheets) this.finishTable(sheet)
    this.links(listOf(root.relationships), view, at)
    for (const metric of [...sheets.flatMap(({ metrics }) => [...metrics.values()].flat()), ...[...view.metrics.values()].flat()]) this.number(metric)
  }

  private table(one: unknown, view: View, at: (where: string) => Place, hasImports: boolean): Sheet | null {
    const name = filled(get(one, 'name'))
    if (name === undefined) { this.leave('table', 'a table without a name', at('tables'), 'not_readable', 'it has no name'); return null }
    const place = at(`tables.${name}`)
    this.model.left.push(...unknownIn(one, TABLE, place))
    const base = get(one, 'base_table')
    const definition = filled(get(base, 'definition'))
    const lies = ((): Lies | null => {
      const own = filled(get(base, 'table'))
      if (own !== undefined) return { ...pair('database', filled(get(base, 'database'))), ...pair('schema', filled(get(base, 'schema'))), name: own }
      const query = definition ?? (groupOf(base) ? undefined : filled(base))
      return query === undefined ? null : wholeTable(/^\s*(?:select|with)\b/i.test(query) ? query : `select * from ${query}`)
    })()
    const why = lies ? null : base === undefined ? (hasImports || has(one, 'is_imported') ? new Untold('another_file', name) : new Untold('not_readable', 'nothing says where the table lies')) : new Untold('made_table')
    const table: TheirTable = { id: this.ids.for(name), name, place, lies, fields: [], key: [], ...saidIn(one) }
    const spelling = JSON.stringify(lies ? [lies.database, lies.schema, lies.name].map((part) => part && small(part)) : table.id)
    const letters = this.spellings.get(spelling) ?? new Map<string, string>()
    this.spellings.set(spelling, letters)
    const sheet: Sheet = { table, view, why, fields: new Map(), metrics: new Map(), letters, uniqueKeys: [] }
    add(view.sheets, name, sheet)
    this.byId.set(table.id, sheet)
    if (why) this.leave('table', name, place, why.why.code, why.why.name, definition)
    if (has(one, 'tags')) this.leave('other', `${name}: tags`, { ...place, at: `${place.at}.tags` }, 'settings')

    for (const list of ['dimensions', 'time_dimensions', 'facts', 'measures'] as const) for (const field of listOf(get(one, list))) this.field(field, list, sheet)
    const sampled = ['dimensions', 'time_dimensions', 'facts', 'measures', 'metrics'].flatMap((list) => listOf(get(one, list))).filter((field) => has(field, 'sample_values')).length
    if (sampled > 0) this.leave('other', `${name}: sample values of ${sampled} ${sampled === 1 ? 'field' : 'fields'}`, { ...place, at: `${place.at}.sample_values` }, 'sample_values')
    for (const filter of listOf(get(one, 'filters'))) { const own = filled(get(filter, 'name')) ?? '?'; this.leave('filter', `${name}.${own}`, { ...place, at: `${place.at}.filters.${own}` }, 'filter_alone', undefined, filled(get(filter, 'expr'))) }
    for (const metric of listOf(get(one, 'metrics'))) this.metric(metric, `tables.${name}.metrics`, sheet, view, at)

    const columnsOf = (group: unknown): string[] => textsOf(get(group, 'columns')).map((column) => this.physical(sheet, column))
    table.key = columnsOf(get(one, 'primary_key'))
    sheet.uniqueKeys.push(...(table.key.length > 0 ? [table.key] : []), ...listOf(get(one, 'unique_keys')).map(columnsOf))
    return sheet
  }

  private field(one: unknown, list: 'dimensions' | 'time_dimensions' | 'facts' | 'measures', sheet: Sheet): void {
    const { table, view } = sheet
    const name = filled(get(one, 'name'))
    const place = { ...table.place, at: `${table.place.at}.${list}.${name ?? '?'}` }
    if (name === undefined) { this.leave('field', `${table.name}.?`, place, 'not_readable', 'it has no name'); return }
    this.model.left.push(...unknownIn(one, FIELD, place))
    const expr = filled(get(one, 'expr')) ?? name
    const type = filled(get(one, 'data_type'))
    const field: RowField = {
      name, place, expr, sql: lazy(expr, SNOWFLAKE), names: null as unknown as Names<Sql>, said: saidIn(one), ...pair('kind', type === undefined ? undefined : kindOfType(type)),
      sort: list === 'dimensions' ? 'dimension' : list === 'time_dimensions' ? 'time' : 'fact',
    }
    field.names = this.namesIn(sheet, field)
    add(sheet.fields, name, field)
    if (textsOf(get(one, 'labels')).some((label) => small(label) === 'filter')) this.leave('filter', `${table.name}.${name}`, { ...place, at: `${place.at}.filter` }, 'filter_alone', undefined, expr)
    for (const [key, code] of [['tags', 'settings'], ['cortex_search_service', 'settings'], ['cortex_search_service_name', 'settings']] as const) if (has(one, key)) this.leave('other', `${table.name}.${name}: ${key}`, { ...place, at: `${place.at}.${key}` }, code)
    if (small(filled(get(one, 'access_modifier')) ?? '') === 'private_access') this.leave('other', `${table.name}.${name}: private`, { ...place, at: `${place.at}.access_modifier` }, 'rights')
    const aggregation = filled(get(one, 'default_aggregation'))
    if (aggregation !== undefined) add(sheet.metrics, name, { name, place, expr: `${small(aggregation)}(${expr})`, sql: field.sql, group: one, sheet, view, aggregation: { name: small(aggregation), field } })
  }

  private metric(one: unknown, where: string, sheet: Sheet | null, view: View, at: (where: string) => Place): void {
    const name = filled(get(one, 'name'))
    const place = at(`${where}.${name ?? '?'}`)
    if (name === undefined) { this.leave('number', `${sheet ? `${sheet.table.name}.` : ''}?`, place, 'not_readable', 'it has no name'); return }
    this.model.left.push(...unknownIn(one, METRIC, place))
    if (has(one, 'tags')) this.leave('other', `${name}: tags`, { ...place, at: `${place.at}.tags` }, 'settings')
    const expr = filled(get(one, 'expr')) ?? ''
    // the number that somebody has written counts more than the usual way to add a fact up
    const before = sheet?.metrics.get(small(name))
    if (before?.some(({ aggregation }) => aggregation)) sheet!.metrics.set(small(name), before.filter(({ aggregation }) => !aggregation))
    add((sheet ?? view).metrics, name, { name, place, expr, sql: lazy(expr, SNOWFLAKE), group: one, sheet, view })
  }

  /** The column as it was written first. */
  private letters({ letters }: Sheet, name: string): string {
    const before = letters.get(small(name))
    if (before !== undefined) return before
    letters.set(small(name), name)
    return name
  }
  /** Keys and links name a column, or a field that is one. */
  private physical(sheet: Sheet, name: string): string {
    const fields = sheet.fields.get(small(name)) ?? []
    for (const field of fields) { try { const behind = columnBehind(field); if (behind && !behind.isDay && behind.column.table === sheet.table.id) return behind.column.field } catch (error) { if (!(error instanceof Untold)) throw error } }
    return this.letters(sheet, name)
  }

  private finishTable(sheet: Sheet): void {
    const { table, why, fields } = sheet
    for (const field of [...fields.values()].flat()) {
      if (why) this.leave('field', `${table.name}.${field.name}`, field.place, why.why.code, why.why.name)
      else addField(table, field, this.model.left)
    }
    if (!why) this.model.tables.push(table)
  }

  private links(list: readonly unknown[], view: View, at: (where: string) => Place): void {
    const made = list.flatMap((one, order) => {
      const [left, right] = [filled(get(one, 'left_table')) ?? '?', filled(get(one, 'right_table')) ?? '?']
      const name = filled(get(one, 'name')) ?? `${left} → ${right}${order === 0 ? '' : ` ${order + 1}`}`
      const place = at(`relationships.${name}`)
      this.model.left.push(...unknownIn(one, RELATIONSHIP, place))
      const stays = (code: WhyCode, more?: string, said?: string): [] => { this.leave('link', name, place, code, more, said); return [] }
      const [from, to] = [view.sheets.get(small(left)), view.sheets.get(small(right))].map((found) => (found?.length === 1 ? found[0]! : null))
      if (!from || !to) return stays('link_without_end')
      if (from.why || to.why) { const { code, name: more } = (from.why ?? to.why)!.why; return stays(code, more) }
      const columns = listOf(get(one, 'relationship_columns'))
      for (const column of columns) this.model.left.push(...unknownIn(column, RELATED, place))
      const pairs = columns.map((column) => [filled(get(column, 'left_column')), filled(get(column, 'right_column'))] as const)
      if (columns.length === 0 || pairs.some(([own, other]) => own === undefined || other === undefined)) return stays('link_by_formula', undefined, filled(get(one, 'expr')))
      const special = columns.map((column) => small(filled(get(column, 'type')) ?? '')).find((type) => type !== '' && type !== 'equal' && type !== 'equality')
      if (special !== undefined) return stays('link_by_formula', undefined, `${special}: ${pairs.map(([own, other]) => `${left}.${own} / ${right}.${other}`).join(', ')}`)
      const [own, other] = [pairs.map(([column]) => this.physical(from, column!)), pairs.map(([, column]) => this.physical(to, column!))]
      const isOne = ({ uniqueKeys }: Sheet, of: readonly string[]) => uniqueKeys.some((key) => key.length > 0 && key.every((column) => of.includes(column)))
      // columns that nobody calls unique make a link from many to many, as Snowflake takes it
      const many = MANY[small(filled(get(one, 'relationship_type')) ?? '')] ?? (isOne(to, other) ? (isOne(from, own) ? 'none' : 'from') : isOne(from, own) ? 'to' : 'both')
      return [{ name, place, from: { table: from.table.id, columns: own }, to: { table: to.table.id, columns: other }, many, ...saidIn(one), ends: JSON.stringify([from.table.lies, to.table.lies]) }]
    })
    const count = Map.groupBy(made, ({ ends }) => ends)
    for (const { ends, ...link } of made) this.model.links.push(count.get(ends)!.length > 1 ? { ...link, role: link.name.replaceAll('_', ' ').toLowerCase() } : link)
  }

  private number(metric: Metric): void {
    const { name, place, group, expr, aggregation } = metric
    const filter = aggregation ? undefined : filled(get(get(group, 'filter'), 'expr'))
    this.model.numbers.push({
      name, place, said: `${expr}${filter === undefined ? '' : ` where ${filter}`}`, ...saidIn(group),
      translate: (columns, notes) => {
        const made = this.translated(metric, columns, notes)
        if (small(filled(get(group, 'access_modifier')) ?? '') === 'private_access') notes.add('hidden')
        return { formula: made.formula, day: this.dayOf(made, columns, notes) }
      },
    })
  }

  private translated(metric: Metric, columns: Columns, notes: Notes): Translated {
    return this.nested.of(metric, metric.name, columns, notes, (own) => {
      const { sheet, view, group, aggregation } = metric
      if (sheet?.why) throw sheet.why
      const table = sheet?.table.id ?? ''
      if (aggregation) return { formula: this.aggregated(aggregation, table, columns, own), day: null }
      if (listOf(get(group, 'non_additive_dimensions')).length > 0) throw new Untold('not_over_days')
      if (listOf(get(group, 'using_relationships')).length > 0) throw new Untold('other_link')
      const names = sheet ? this.namesIn(sheet, metric, columns, own) : this.namesOver(view, columns, own)
      const formula = new Formula(table, names, columns, own, 'snowflake')
      const filter = filled(get(get(group, 'filter'), 'expr'))
      const when = filter === undefined ? YES : all(formula.condition(lazy(filter, SNOWFLAKE)()))
      return { formula: formula.outside(metric.sql(), when), day: null }
    })
  }
  private aggregated({ name, field }: NonNullable<Metric['aggregation']>, table: string, columns: Columns, notes: Notes) {
    const isDistinct = name === 'count_distinct'
    if (!isDistinct && !['sum', 'avg', 'min', 'max', 'count'].includes(name)) throw new Untold('function', name)
    return new Formula(table, field.names, columns, notes, 'snowflake').outside({ is: 'call', name: isDistinct ? 'count' : name, args: [field.sql()], ...(isDistinct ? { isDistinct } : {}) }, YES)
  }

  /** Without a word of the model, the only day of its table is the one. */
  private dayOf({ formula }: Translated, columns: Columns, notes: Notes): ColumnName | null {
    const ids = tablesOf(formula)
    const sheet = ids.length === 1 ? this.byId.get(ids[0]!) : undefined
    if (!sheet) return null
    if (!sheet.days) {
      const fields = [...sheet.fields.values()].flat()
      const times = fields.filter(({ sort }) => sort === 'time')
      sheet.days = (times.length > 0 ? times : fields.filter(({ kind }) => kind === 'date' || kind === 'moment')).map(dayBehind)
    }
    return onlyDay(sheet.days, columns, notes)
  }

  /** Inside of a table, a name is a field or a number of it, and then a column. The same name inside of its own formula is the column. */
  private namesIn(sheet: Sheet, self: RowField | Metric, columns?: Columns, notes?: Notes): Names<Sql> {
    return {
      find: (parts, isInRow) => {
        const { view, table } = sheet
        if (parts.length > 2) throw new Untold('not_in_file', parts.join('.'))
        const [name, of] = [parts.at(-1)!, parts.length === 2 ? parts[0]! : null]
        if (of !== null && small(of) !== small(table.name)) return once(this.other(view, of, name, columns, notes, `${table.name}, ${of}`), isInRow)
        const found = this.named(sheet, name, self, columns, notes)
        if (found) return once(found, isInRow)
        if (of === null && view.variables.has(small(name))) throw new Untold('parameter', name)
        if (of === null && view.byGroup.has(small(name))) throw new Untold('by_group')
        return { is: 'column', column: { table: table.id, field: this.letters(sheet, name) } }
      },
    }
  }

  private named(sheet: Sheet, name: string, self: RowField | Metric | null, columns?: Columns, notes?: Notes): Found<Sql> | null {
    const fields = (sheet.fields.get(small(name)) ?? []).filter((one) => one !== self)
    const metrics = (sheet.metrics.get(small(name)) ?? []).filter((one) => one !== self && !one.aggregation)
    if (fields.length + metrics.length === 0) return null
    if (metrics.length > 1 || (metrics.length === 1 && fields.length > 0) || new Set(fields.map(({ expr }) => expr)).size > 1) throw new Untold('twice', name)
    return metrics[0] ? this.asNumber(metrics[0], columns, notes) : madeBy(fields[0]!)
  }
  private asNumber(metric: Metric, columns?: Columns, notes?: Notes): Found<Sql> {
    // a field that is made of a number adds it up for each row of its table
    if (!columns || !notes) throw new Untold('by_group')
    return { is: 'number', formula: this.translated(metric, columns, notes).formula }
  }

  /** A number of another table can stand here. A field of it would count once for each row of this one. */
  private other(view: View, of: string, name: string, columns: Columns | undefined, notes: Notes | undefined, both: string): Found<Sql> {
    const sheet = this.sheetOf(view, of, name)
    const found = this.named(sheet, name, null, columns, notes)
    if (found?.is !== 'number') throw new Untold(found ? 'several_tables' : 'not_in_file', found ? both : `${of}.${name}`)
    return found
  }
  private sheetOf(view: View, of: string, name: string): Sheet {
    const sheets = view.sheets.get(small(of)) ?? []
    if (sheets.length !== 1) throw new Untold(sheets.length === 0 ? 'not_in_file' : 'twice', `${of}.${name}`)
    if (sheets[0]!.why) throw sheets[0]!.why
    return sheets[0]!
  }

  /** In a number of the whole view, a name is a number or a field of any table, and never a column alone. */
  private namesOver(view: View, columns: Columns, notes: Notes): Names<Sql> {
    return {
      find: (parts, isInRow) => {
        const name = parts.at(-1)!
        if (parts.length > 2) throw new Untold('not_in_file', parts.join('.'))
        if (parts.length === 2) {
          const found = this.named(this.sheetOf(view, parts[0]!, name), name, null, columns, notes)
          if (!found) throw new Untold('not_in_file', parts.join('.'))
          return once(found, isInRow)
        }
        const own = view.metrics.get(small(name)) ?? []
        const inTables = [...view.sheets.values()].flat().flatMap((sheet) => (sheet.fields.has(small(name)) || sheet.metrics.has(small(name)) ? [sheet] : []))
        if (own.length + inTables.length > 1) throw new Untold('twice', name)
        if (own.length === 1) return once(this.asNumber(own[0]!, columns, notes), isInRow)
        if (inTables.length === 1) { if (inTables[0]!.why) throw inTables[0]!.why; return once(this.named(inTables[0]!, name, null, columns, notes)!, isInRow) }
        if (view.byGroup.has(small(name))) throw new Untold('by_group')
        throw new Untold(view.variables.has(small(name)) ? 'parameter' : 'not_in_file', name)
      },
    }
  }
}

/** A number inside of a sum is added up by groups first. */
function once(found: Found<Sql>, isInRow: boolean): Found<Sql> {
  if (isInRow && found.is === 'number') throw new Untold('by_group')
  return found
}

/** The column whose day a field is, also when the field is only its month. */
function dayBehind(field: RowField): ColumnName | null {
  try {
    const sql = field.sql()
    const inside = sql.is === 'call' && sql.name === 'date_trunc' && sql.args[1] ? sql.args[1] : null
    return columnBehind(inside ? { sql: () => inside, names: field.names } : field)?.column ?? null
  } catch (error) { if (error instanceof Untold) return null; throw error }
}
