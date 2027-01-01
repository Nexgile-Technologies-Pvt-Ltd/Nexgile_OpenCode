/**
 * Reads a semantic model of Power BI: the folder that "Save as Power BI project" writes (TMDL), or its JSON (`model.bim`). A `.pbix` is a closed file, and
 * its model cannot be read from outside.
 *
 * - The parts: https://learn.microsoft.com/en-us/analysis-services/tmsl/tabular-model-scripting-language-tmsl-reference
 * - The folder: https://learn.microsoft.com/en-us/power-bi/developer/projects/projects-dataset
 */
import type { ColumnKind } from '../../from-sql/describe.ts'
import { emptyModel, refuse, type Left, type Lies, type ModelFile, type Place, type ReadModel, type TheirLink, type TheirModel, type TheirTable, type Translated } from '../model.ts'
import { Notes, type Columns } from '../scope.ts'
import { wholeTable } from '../sql/column.ts'
import { tablesOf, type ColumnName } from '../tree.ts'
import { filled, get, groupOf, listOf, unknownIn, valueOf, type Group } from '../values.ts'
import { Untold, type WhyCode } from '../why.ts'
import { DaxFormula } from './formula.ts'
import { readDax, type Dax } from './parse.ts'
import { Queries, type Origin } from './query.ts'
import type { DaxColumn, Model } from './rows.ts'
import { partsIn, readTmdl } from './tmdl.ts'

/** What says how something looks, who made it or how it is stored. It is counted together in one line. */
const LOOKS = ['annotations', 'extendedProperties', 'changedProperties', 'changedProperty', 'lineageTag', 'sourceLineageTag', 'formatString', 'displayFolder', 'sortByColumn', 'summarizeBy', 'dataCategory', 'isHidden', 'isPrivate', 'isNullable', 'isUnique', 'isAvailableInMDX', 'isAvailableInMdx', 'isDefaultLabel', 'isDefaultImage', 'isNameInferred', 'isDataTypeInferred', 'keepUniqueRows', 'encodingHint', 'alignment', 'tableDetailPosition', 'state', 'errorMessage', 'modifiedTime', 'structureModifiedTime', 'refreshedTime', 'attributeHierarchy', 'sourceProviderType', 'displayOrdinal', 'sourceColumn', 'excludeFromModelRefresh', 'alternateSourcePrecedence', 'excludeFromAutomaticAggregations', 'showAsVariationsOnly', 'systemManaged', 'evaluationBehavior'] as const
const known = (...names: string[]): ReadonlySet<string> => new Set([...LOOKS, 'name', 'description', ...names])
const ROOT = known('model', 'database', 'compatibilityLevel', 'compatibilityMode', 'id', 'createOrReplace', 'create', 'language', 'defaultPowerBIDataSourceVersion')
const MODEL = known('tables', 'relationships', 'roles', 'perspectives', 'cultures', 'expressions', 'queryGroups', 'dataSources', 'functions', 'culture', 'collation', 'defaultPowerBIDataSourceVersion', 'sourceQueryCulture', 'dataAccessOptions', 'discourageImplicitMeasures', 'defaultMode', 'defaultDataView', 'discourageCompositeModels', 'discourageReportMeasures', 'forceUniqueNames', 'maxParallelismPerRefresh', 'maxParallelismPerQuery', 'directLakeBehavior', 'storageLocation', 'valueFilterBehavior', 'selectionExpressionBehavior', 'bindingInfoCollection', 'automaticAggregationOptions', 'disableAutoExists', 'mAttributes', 'defaultMeasure', 'excludedArtifacts', 'metadataAccessPolicy')
const TABLE = known('columns', 'measures', 'partitions', 'hierarchies', 'calculationGroup', 'refreshPolicy', 'defaultDetailRowsDefinition', 'calendars', 'sets')
const COLUMN = known('type', 'dataType', 'isKey', 'expression', 'variations', 'alternateOf', 'columnOrigin', 'relatedColumnDetails', 'groupByColumns', 'columnOriginTable', 'columnOriginColumn', 'columnOriginTableID', 'columnOriginColumnID')
const MEASURE = known('expression', 'dataType', 'kpi', 'detailRowsDefinition', 'formatStringDefinition', 'isSimpleMeasure')
const LINK = known('fromTable', 'fromColumn', 'toTable', 'toColumn', 'fromCardinality', 'toCardinality', 'isActive', 'crossFilteringBehavior', 'joinOnDateBehavior', 'relyOnReferentialIntegrity', 'securityFilteringBehavior', 'type')

const KINDS: Readonly<Record<string, ColumnKind>> = { string: 'text', int64: 'integer', double: 'decimal', decimal: 'decimal', boolean: 'boolean', datetime: 'date', date: 'date', binary: 'binary' }
/** The calendar that Power BI makes by itself for each column with a day. */
const AUTO_CALENDAR = /^(?:LocalDateTable|DateTableTemplate)_/
const isYes = (value: unknown): boolean => value === true || value === 'true' || value === 'True'
const isNo = (value: unknown): boolean => value === false || value === 'false' || value === 'False'
/** A formula or a description is a text, or a list of its lines. */
const textIn = (value: unknown): string | undefined => filled(Array.isArray(value) ? value.map((line) => (typeof line === 'string' ? line : '')).join('\n') : value)
const same = (left: string, right: string): boolean => left.toLowerCase() === right.toLowerCase()

/** Each part of a model with the file in which it stands. */
type Files = WeakMap<object, string>

interface Table {
  id: string
  name: string
  group: Group
  place: Place
  columns: Map<string, Group>
  /** Calendars, groups of calculations and tables made by a formula are no tables of a source. */
  why: WhyCode | null
  isCalendar: boolean
  origin: Origin
  /** Columns of the source, by the name of each column of the model. */
  fields: Map<string, DaxColumn>
}

export function readPowerBi(files: readonly ModelFile[]): ReadModel {
  const model = emptyModel('power_bi')
  const roots = new Map<string, { group: Group; fileOf: Files; first: string }>()
  for (const file of files) {
    const isTmdl = /\.tmdl$/i.test(file.path)
    if (!isTmdl && /(?:^|\/)(?:diagramLayout|definition\.pbism|definition\.pbidataset|\.platform|localSettings|editorSettings|report|cache|item\.(?:config|metadata)|version|pages?|visual|bookmarks?)\.?(?:json)?$|\.Report\//i.test(file.path)) { model.left.push({ kind: 'other', name: file.path, place: { file: file.path, at: 'file' }, why: { code: 'display' } }); continue }
    let value: Group | null
    if (isTmdl) {
      const read = readTmdl(file.text)
      value = read.value
      for (const { line, message } of read.mistakes.slice(0, 20)) model.left.push({ kind: 'other', name: `line ${line}`, place: { file: file.path, at: `line ${line}` }, why: { code: 'not_readable', name: message } })
    } else {
      const read = valueOf(file)
      if (!read.ok) return read
      value = groupOf(read.value)
    }
    const group = value && modelIn(value, file.path, model.left)
    if (!group) { model.left.push({ kind: 'other', name: file.path, place: { file: file.path, at: 'file' }, why: { code: 'settings' } }); continue }
    const where = isTmdl ? file.path.replace(/(?:^|(?<=\/))(?:definition\/)?(?:(?:tables|roles|cultures|perspectives)\/)?[^/]*$/i, '') : file.path
    const root = roots.get(where) ?? { group: {}, fileOf: new WeakMap<object, string>(), first: file.path }
    if (/(?:^|\/)model\.tmdl$/i.test(file.path)) root.first = file.path
    roots.set(where, root)
    gather(root.group, group, file.path, root.fileOf)
  }
  const found = [...roots].filter(([, { group }]) => listOf(group.tables).length > 0)
  if (found.length === 0) return refuse('not_a_model', 'No model of Power BI is in here. Save the report as a Power BI project (File, Save as, .pbip), and bring in its folder with the name ".SemanticModel".')
  for (const [where, { group, fileOf, first }] of found) new ModelReader(model, group, fileOf, first, found.length > 1 ? `${where.replace(/\/$/, '').split('/').at(-1)!.replace(/\.(?:SemanticModel|Dataset|bim)$/i, '')}: ` : '').read()
  return { ok: true, model }
}

/** The model inside of a file: alone, in its database, or in a command that would write it. */
function modelIn(value: Group, file: string, left: Left[]): Group | null {
  const script = groupOf(value.createOrReplace) ?? groupOf(value.create)
  if (script) return modelIn({ ...script, ...groupOf(script.object), ...groupOf(script.database) }, file, left)
  const database = groupOf(value.database)
  const own = groupOf(value.model) ?? groupOf(database?.model)
  // a file of a folder has its tables on the outside
  const outside = Object.fromEntries(Object.entries(value).filter(([name]) => MODEL.has(name) && name !== 'name'))
  if (own) left.push(...unknownIn(Object.fromEntries(Object.entries(value).filter(([name]) => !MODEL.has(name))), ROOT, { file, at: 'file' }))
  const made = { ...own, ...outside }
  return Object.keys(made).length > 0 ? made : null
}

/** One model is written in many files, and a table may stand in several of them. */
function gather(into: Group, from: Group, file: string, fileOf: Files): void {
  for (const [name, value] of Object.entries(from)) {
    if (!Array.isArray(value)) { if (value !== undefined) into[name] ??= value; continue }
    const list = (into[name] ??= []) as unknown[]
    if (!Array.isArray(list)) continue
    const byName = name === 'tables' ? new Map(list.map((one) => [filled(get(one, 'name')), one])) : null
    for (const one of value) {
      const group = groupOf(one)
      if (!group) continue
      fileOf.set(group, file)
      for (const inside of Object.values(group)) for (const part of listOf(inside)) if (groupOf(part)) fileOf.set(part as object, file)
      const before = groupOf(byName?.get(filled(group.name)))
      if (!before) { list.push(group); byName?.set(filled(group.name), group); continue }
      for (const [key, more] of Object.entries(group)) { const own = before[key]; if (!Array.isArray(more)) before[key] ??= more; else if (Array.isArray(own)) for (const part of more as unknown[]) own.push(part); else before[key] = [...(more as unknown[])] }
    }
  }
}

const noRows = (code: WhyCode): Origin => ({ lies: null, problem: new Untold(code), when: [], from: (name) => ({ is: 'column', name }) })
/** In front of a name of the source, so that it is never taken for one of the model. */
const SOURCE = '\u0000'

class ModelReader implements Model {
  private readonly into: TheirModel
  private readonly group: Group
  private readonly fileOf: Files
  private readonly first: string
  private readonly prefix: string
  private readonly tables = new Map<string, Table>()
  private readonly measures = new Map<string, { name: string; group: Group; table: Table; read?: Dax | Untold }>()
  private readonly words = new Map<string, string[]>()
  /** The columns that lead to a calendar, by their table: the name of the calendar, and of its day. */
  private readonly days = new Map<string, { own: DaxColumn; calendar: string; day: string; isByDay: boolean }[]>()
  private readonly lookedUp = new Set<string>()
  /** The calendars that Power BI makes by itself, one for each column with a day. */
  private readonly auto = new Set<Table>()
  private readonly byId = new Map<string, Table>()
  /** The columns of a table that links of many rows lead to: its key, when it is only one. */
  private readonly ledTo = new Map<string, Set<string>>()
  private looks = 0

  constructor(into: TheirModel, group: Group, fileOf: Files, first: string, prefix: string) {
    this.into = into
    this.group = group
    this.fileOf = fileOf
    this.first = first
    this.prefix = prefix
  }

  private placeOf(part: unknown, at: string, otherwise: Place = { file: this.first, at: '' }): Place { return { file: this.fileOf.get(part as object) ?? otherwise.file, at: this.prefix + at } }
  private leave(kind: Left['kind'], name: string, place: Place, code: WhyCode, more?: string, said?: string): void {
    this.into.left.push({ kind, name, place, why: more === undefined ? { code } : { code, name: more }, ...(said === undefined ? {} : { said }) })
  }
  private countLooks(part: unknown): void { for (const name of LOOKS) { const value = get(part, name); if (value !== undefined && name !== 'sourceColumn') this.looks += Array.isArray(value) ? value.length : 1 } }

  read(): void {
    const { group } = this
    this.into.left.push(...unknownIn(group, MODEL, { file: this.first, at: `${this.prefix}model` }))
    this.countLooks(group)
    this.takeWords()
    const queries = new Queries(new Map(listOf(group.expressions).flatMap((one) => { const [name, text] = [filled(get(one, 'name')), textIn(get(one, 'expression'))]; return name !== undefined && text !== undefined ? [[name, text] as const] : [] })))
    for (const one of listOf(group.tables)) this.table(one as Group, queries)
    for (const table of this.tables.values()) this.columns(table)
    for (const one of listOf(group.relationships)) this.link(one as Group)
    for (const table of this.tables.values()) if (!this.auto.has(table)) this.finishTable(table)
    const [auto] = this.auto
    if (auto) this.leave('other', `${this.prefix}${this.auto.size} calendars that Power BI has made by itself`, auto.place, 'date_table')
    for (const { group: one, table } of [...this.measures.values()]) this.number(one, table)
    for (const [list, code] of [['roles', 'rights'], ['perspectives', 'display'], ['functions', 'function'], ['dataSources', 'settings'], ['expressions', 'settings'], ['queryGroups', 'settings']] as const) {
      for (const one of listOf(group[list])) { const name = filled(get(one, 'name')) ?? filled(get(one, 'folder')) ?? list; this.leave('other', name, this.placeOf(one, `${list}.${name}`), code, code === 'function' ? name : undefined) }
    }
    if (this.looks > 0) this.leave('other', `${this.prefix}${this.looks} formats, folders, sort orders and notes of the program`, { file: this.first, at: `${this.prefix}looks` }, 'display')
  }

  /** Captions in other languages, and the words that people have written for questions. */
  private takeWords(): void {
    const add = (key: string, word: string | undefined) => { if (word === undefined) return; const before = this.words.get(key.toLowerCase()); if (before) before.push(word); else this.words.set(key.toLowerCase(), [word]) }
    for (const culture of listOf(this.group.cultures)) {
      for (const table of listOf(get(get(get(culture, 'translations'), 'model'), 'tables'))) {
        const name = filled(get(table, 'name')) ?? ''
        add(name, filled(get(table, 'translatedCaption')))
        for (const part of [...listOf(get(table, 'columns')), ...listOf(get(table, 'measures'))]) add(`${name}|${filled(get(part, 'name'))}`, filled(get(part, 'translatedCaption')))
      }
      const meta = get(culture, 'linguisticMetadata')
      let content = get(meta, 'content') ?? meta
      if (typeof content === 'string') try { content = JSON.parse(content) as unknown } catch { content = null }
      for (const entity of Object.values(groupOf(get(content, 'Entities')) ?? {})) {
        const binding = get(get(entity, 'Definition'), 'Binding') ?? get(entity, 'Binding')
        const [table, part] = [filled(get(binding, 'ConceptualEntity')), filled(get(binding, 'ConceptualProperty'))]
        if (table === undefined) continue
        // the program makes words of its own, and only those of a person say something new
        for (const term of listOf(get(entity, 'Terms'))) for (const [word, about] of Object.entries(groupOf(term) ?? {})) if (!/^(?:Generated|Suggested|Deleted)$/.test(filled(get(about, 'State')) ?? 'Authored')) add(part === undefined ? table : `${table}|${part}`, word)
      }
    }
  }
  private also(key: string): { also?: string[] } { const words = this.words.get(key.toLowerCase()); return words ? { also: [...new Set(words)] } : {} }

  private table(group: Group, queries: Queries): void {
    const name = filled(group.name)
    const place = this.placeOf(group, `tables.${name}`)
    if (name === undefined) { this.leave('table', 'a table without a name', place, 'not_readable', 'it has no name'); return }
    this.into.left.push(...unknownIn(group, TABLE, place))
    this.countLooks(group)
    const isAuto = AUTO_CALENDAR.test(name) || (isYes(group.showAsVariationsOnly) && /date/i.test(name))
    const calculated = this.madeBy(group)
    const isCalendar = isAuto || filled(group.dataCategory)?.toLowerCase() === 'time' || (calculated !== undefined && /\bCALENDAR(?:AUTO)?\s*\(/i.test(calculated))
    const why: WhyCode | null = group.calculationGroup !== undefined ? 'calculation_group' : isAuto || (calculated !== undefined && isCalendar) ? 'date_table' : calculated !== undefined ? 'made_table' : null
    const table: Table = { id: this.prefix + name, name, group, place, columns: new Map(), why, isCalendar, origin: why === null ? this.originOf(group, queries) : noRows(why), fields: new Map() }
    if (isAuto) this.auto.add(table)
    if (this.tables.has(name.toLowerCase())) { this.leave('table', name, place, 'twice', name); return }
    this.tables.set(name.toLowerCase(), table)
    this.byId.set(table.id, table)
    for (const column of listOf(group.columns)) { const own = filled(get(column, 'name')); if (own !== undefined) table.columns.set(own.toLowerCase(), column as Group) }
    for (const measure of listOf(group.measures)) {
      const own = filled(get(measure, 'name'))
      if (own === undefined) { this.leave('number', `${name}.?`, place, 'not_readable', 'it has no name'); continue }
      // a name of a measure is there once in a whole model
      if (this.measures.has(own.toLowerCase())) this.leave('number', own, this.placeOf(measure, `tables.${name}.measures.${own}`), 'twice', own, textIn(get(measure, 'expression')))
      else this.measures.set(own.toLowerCase(), { name: own, group: measure as Group, table })
    }
  }

  private madeBy(group: Group): string | undefined {
    return listOf(group.partitions).map((one) => get(one, 'source')).filter((source) => filled(get(source, 'type')) === 'calculated').map((source) => textIn(get(source, 'expression')) ?? '')[0]
  }

  /** The table of the source whose rows these are. */
  private originOf(group: Group, queries: Queries): Origin {
    const policy = textIn(get(group.refreshPolicy, 'sourceExpression'))
    if (policy !== undefined) return { loadsPart: 'RangeStart', ...queries.origin(policy) }
    const sources = listOf(group.partitions).map((one) => get(one, 'source'))
    const origins = sources.map((source): Origin => {
      const plain = (lies: Lies): Origin => ({ lies, when: [], from: (name) => ({ is: 'column', name }) })
      const entity = filled(get(source, 'entityName'))
      if (entity !== undefined) { const schema = filled(get(source, 'schemaName')); return plain({ ...(schema === undefined ? {} : { schema }), name: entity }) }
      const query = textIn(get(source, 'query'))
      if (query !== undefined) { const lies = wholeTable(query); return lies ? plain(lies) : noRows('made_table') }
      const expression = textIn(get(source, 'expression'))
      return expression === undefined ? noRows('not_in_file') : queries.origin(expression)
    })
    const [only, ...others] = origins
    if (!only) return noRows('made_table')
    return others.length === 0 ? only : { ...only, problem: only.problem ?? new Untold('changed_table', `${origins.length} partitions`) }
  }

  private columns(table: Table): void {
    for (const group of listOf(table.group.columns) as Group[]) {
      const name = filled(group.name)
      const place = this.placeOf(group, `tables.${table.name}.columns.${name}`, table.place)
      this.countLooks(group)
      if (filled(group.type) === 'rowNumber') { this.looks++; continue }
      if (name === undefined) { this.leave('field', `${table.name}.?`, place, 'not_readable', 'it has no name'); continue }
      this.into.left.push(...unknownIn(group, COLUMN, place))
      for (const variation of listOf(group.variations)) { void variation; this.looks++ }
      if (table.fields.has(name.toLowerCase())) { this.leave('field', `${table.name}.${name}`, place, 'twice', name); continue }
      table.fields.set(name.toLowerCase(), this.column(table, group, name))
    }
  }

  private column(table: Table, group: Group, name: string): DaxColumn {
    const expression = textIn(group.expression)
    const kind = KINDS[filled(group.dataType)?.toLowerCase() ?? '']
    const base = { table: table.name, name, kind, lies: { table: table.id, field: name } }
    if (expression !== undefined) {
      let read: Dax | Untold | undefined
      return { ...base, formula: () => { read ??= dax(expression); if (read instanceof Untold) throw read; return read }, ...(table.why === null || table.why === 'date_table' ? {} : { problem: new Untold(table.why) }) }
    }
    // the day of a calendar stands for the day of the rows that lead to it
    if (table.why === 'date_table' && kind === 'date') return { ...base, isDay: true }
    if (table.why !== null) return { ...base, problem: new Untold(table.why) }
    return { ...base, ...this.sourced(table, filled(group.sourceColumn) ?? name, kind) }
  }
  private sourced({ id, origin, name: of }: Table, source: string, kind: ColumnKind | undefined): Partial<DaxColumn> {
    const from = origin.from(source)
    if (from.is === 'changed') return { problem: from.why }
    if (from.is === 'made') return { table: SOURCE + of, formula: () => from.formula }
    return { lies: { table: id, field: from.name }, ...(from.isDay ? { isDay: true as const, kind: 'date' as const } : {}), ...(from.isWhole && kind === 'integer' ? { isWhole: true as const } : {}) }
  }

  private finishTable(table: Table): void {
    const { name, group, place, why, origin, fields } = table
    const description = textIn(group.description)
    if (why !== null || origin.lies === null) {
      const code = why ?? origin.problem?.why.code ?? 'made_table'
      this.leave('table', name, place, code, why === null ? origin.problem?.why.name : undefined, this.madeBy(group))
      for (const column of listOf(group.columns)) if (filled(get(column, 'type')) !== 'rowNumber') { const own = filled(get(column, 'name')) ?? '?'; this.leave('field', `${name}.${own}`, this.placeOf(column, `tables.${name}.columns.${own}`, place), code, why === null ? origin.problem?.why.name : undefined) }
      for (const item of listOf(get(group.calculationGroup, 'calculationItems'))) { const own = filled(get(item, 'name')) ?? '?'; this.leave('number', `${name}: ${own}`, { ...place, at: `${place.at}.items.${own}` }, 'calculation_group', undefined, textIn(get(item, 'expression'))) }
    } else {
      const theirs: TheirTable = { id: table.id, name, place, lies: origin.lies, fields: [], key: [], ...(description === undefined ? {} : { description }), ...this.also(name) }
      // "Sales" for dbo.fact_sales is what people call it
      if (!same(origin.lies.name, name)) theirs.title = name
      if (origin.problem || origin.when.length > 0 || origin.loadsPart !== undefined) theirs.isPart = true
      const taken = new Set<string>()
      for (const [key, column] of fields) {
        const own = table.columns.get(key)!
        const at = this.placeOf(own, `tables.${name}.columns.${column.name}`, place)
        if (column.problem) { this.leave('field', `${name}.${column.name}`, at, column.problem.why.code, column.problem.why.name); continue }
        if (column.formula) { this.leave('field', `${name}.${column.name}`, at, 'made_field', undefined, textIn(own.expression)); continue }
        const told = { ...(same(column.lies.field, column.name) ? {} : { title: column.name }), ...this.also(`${name}|${column.name}`), ...(textIn(own.description) === undefined ? {} : { description: textIn(own.description)! }) }
        if (taken.has(column.lies.field)) { this.leave('field', `${name}.${column.name}`, at, 'twice', column.lies.field); continue }
        taken.add(column.lies.field)
        theirs.fields.push({ column: column.lies.field, place: at, ...(column.kind === undefined ? {} : { kind: column.kind }), ...told })
      }
      const keys = [...fields].filter(([key]) => isYes(table.columns.get(key)!.isKey)).map(([, column]) => column)
      if (keys.length === 1 && !keys[0]!.formula && !keys[0]!.problem) theirs.key = [keys[0]!.lies.field]
      else { const ends = this.ledTo.get(table.id); if (ends?.size === 1) theirs.key = [...ends] }
      this.into.tables.push(theirs)
    }
    for (const hierarchy of listOf(group.hierarchies)) { const own = filled(get(hierarchy, 'name')) ?? '?'; this.leave('other', `${name}: ${own}`, this.placeOf(hierarchy, `tables.${name}.hierarchies.${own}`, place), 'display') }
    if (group.defaultDetailRowsDefinition !== undefined) this.looks++
  }

  private endOf(group: Group, side: 'from' | 'to'): { table: Table | null; column: DaxColumn | null; shown: string } {
    const own = filled(group[`${side}Column`]) ?? ''
    const [table, column] = group[`${side}Table`] === undefined ? partsIn(own) : [filled(group[`${side}Table`]), own]
    const found = this.tables.get(table?.toLowerCase() ?? '') ?? null
    return { table: found, column: found?.fields.get(column?.toLowerCase() ?? '') ?? null, shown: `${table}[${column}]` }
  }

  private link(group: Group): void {
    const [from, to] = [this.endOf(group, 'from'), this.endOf(group, 'to')]
    const place = this.placeOf(group, `relationships.${from.shown} → ${to.shown}`)
    this.into.left.push(...unknownIn(group, LINK, place))
    this.countLooks(group)
    const shown = `${from.table?.name ?? from.shown} → ${to.table?.name ?? to.shown}`
    const stays = (code: WhyCode, more?: string) => this.leave('link', shown, place, code, more)
    if (!from.table || !to.table || !from.column || !to.column) return stays('link_without_end')
    if (isNo(group.isActive)) return stays('link_not_used')
    if (to.table.isCalendar) {
      const days = this.days.get(from.table.name) ?? []
      days.push({ own: from.column, calendar: to.table.id, day: to.column.lies.field, isByDay: from.column.isDay === true || filled(group.joinOnDateBehavior) === 'datePartOnly' })
      this.days.set(from.table.name, days)
    }
    this.lookedUp.add(to.table.name)
    if (this.auto.has(to.table)) return
    for (const end of [from, to]) {
      if (end.table!.why !== null) return stays(end.table!.why)
      if (end.table!.origin.lies === null) return stays('made_table')
      if (end.column!.formula) return stays('link_by_formula')
      if (end.column!.problem) return stays(end.column!.problem.why.code, end.column!.problem.why.name)
    }
    const [isManyFrom, isManyTo] = [filled(group.fromCardinality)?.toLowerCase() !== 'one', filled(group.toCardinality)?.toLowerCase() === 'many']
    const link: TheirLink = { name: shown, place, from: { table: from.table.id, columns: [from.column.lies.field] }, to: { table: to.table.id, columns: [to.column.lies.field] }, many: isManyFrom ? (isManyTo ? 'both' : 'from') : isManyTo ? 'to' : 'none' }
    this.into.links.push(link)
    if (link.many === 'from') this.ledTo.set(to.table.id, (this.ledTo.get(to.table.id) ?? new Set<string>()).add(to.column.lies.field))
  }

  private number(group: Group, table: Table): void {
    const name = filled(group.name)!
    const place = this.placeOf(group, `tables.${table.name}.measures.${name}`, table.place)
    this.into.left.push(...unknownIn(group, MEASURE, place))
    this.countLooks(group)
    if (group.kpi !== undefined) this.leave('other', `${name}: goal`, { ...place, at: `${place.at}.kpi` }, 'display')
    for (const extra of ['detailRowsDefinition', 'formatStringDefinition']) if (group[extra] !== undefined) this.looks++
    const said = textIn(group.expression) ?? ''
    const format = textIn(group.formatString) ?? ''
    const unit = /[€$£¥₹₺₩₽]|\b(?:EUR|USD|GBP|CHF|JPY|SEK|NOK|DKK|PLN|CZK|INR)\b/.exec(format)?.[0]
    const description = textIn(group.description)
    this.into.numbers.push({
      name, ...(/_/.test(name) ? {} : { title: name }), place, said, ...(description === undefined ? {} : { description }), ...this.also(`${table.name}|${name}`), ...(unit === undefined ? {} : { unit }),
      translate: (columns, notes) => { const made = this.translated(name, format, columns, notes); if (isYes(group.isHidden)) notes.add('hidden'); return made },
    })
  }

  private translated(name: string, format: string, columns: Columns, notes: Notes): Translated {
    const own = new Notes()
    const formula = new DaxFormula(this, columns, own).whole({ is: 'column', name })
    // people know "Order Date", and not "ordered_on"
    const shown = (field: string): string => { for (const id of tablesOf(formula)) { const column = [...(this.byId.get(id)?.fields.values() ?? [])].find(({ lies, formula: made, problem }) => !made && !problem && lies.field === field); if (column) return column.name } return field }
    for (const note of own.all) notes.add(note.code, note.name === undefined ? undefined : shown(note.name))
    if (/%/.test(format.replace(/"[^"]*"|\\./g, ''))) notes.add('percent')
    return { formula, day: this.dayOf(tablesOf(formula), columns, notes) }
  }

  /** The day by which people look at it: the one that leads to a calendar, or the only one that its table has. */
  private dayOf(ids: readonly string[], columns: Columns, notes: Notes): ColumnName | null {
    const table = ids.length === 1 ? this.byId.get(ids[0]!) : undefined
    if (!table) return null
    const isDay = (column: DaxColumn) => !column.formula && !column.problem && ['date', 'moment'].includes(columns.kindOf(column.lies) ?? column.kind ?? '')
    const all = [...table.fields.values()].filter(isDay)
    const leads = new Set(this.days.get(table.name)?.map(({ own }) => own.name))
    const linked = all.filter(({ name }) => leads.has(name))
    const days = linked.length > 0 ? linked : all
    if (days.length > 1) notes.add('which_day', days.slice(0, 5).map(({ name }) => name).join(', '))
    return days.length === 1 ? days[0]!.lies : null
  }

  // what the formulas ask

  tableOf(name: string): string | null { return name.startsWith(SOURCE) ? name : (this.tables.get(name.toLowerCase())?.name ?? null) }
  idOf(table: string): string { return this.prefix + table }
  columnOf(table: string, name: string): DaxColumn | null {
    if (!table.startsWith(SOURCE)) return this.tables.get(table.toLowerCase())?.fields.get(name.toLowerCase()) ?? null
    const own = this.tables.get(table.slice(1).toLowerCase())
    if (!own) return null
    const lies = { table: own.id, field: name }
    const twin = [...own.fields.values()].find((column) => !column.formula && !column.problem && column.lies.field === name)
    return { table, name, kind: twin?.kind, lies }
  }
  measureOf(name: string): { name: string; formula(): Dax } | null {
    const found = this.measures.get(name.toLowerCase())
    if (!found) return null
    return { name: found.name, formula: () => { found.read ??= dax(textIn(found.group.expression) ?? ''); if (found.read instanceof Untold) throw found.read; return found.read } }
  }
  linkTo(name: string, day: ColumnName): ReturnType<Model['linkTo']> {
    const calendar = this.byId.get(day.table)
    if (!calendar?.isCalendar || calendar.name === name) return null
    const link = this.days.get(name)?.find((link) => link.calendar === day.table && link.day === day.field)
    const own = link?.own
    if (!own) throw new Untold('several_tables', `${name}, ${calendar.name}`)
    if (own.formula || own.problem) throw own.problem ?? new Untold('link_by_formula')
    if (own.kind !== 'date') throw new Untold('several_tables', `${name}, ${calendar.name}`)
    return { column: own.lies, isByDay: link.isByDay }
  }
  rowsOf(name: string): ReturnType<Model['rowsOf']> {
    const table = this.tables.get(name.toLowerCase())
    if (!table) throw new Untold('not_in_file', name)
    const { problem, when, loadsPart } = table.origin
    if (problem) throw problem
    return { within: SOURCE + table.name, when, isLookedUp: this.lookedUp.has(table.name), ...(loadsPart === undefined ? {} : { loadsPart }) }
  }
}

const dax = (text: string): Dax | Untold => { try { return readDax(text) } catch (error) { if (error instanceof Untold) return error; throw error } }
