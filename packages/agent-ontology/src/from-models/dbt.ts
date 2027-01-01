/**
 * Reads the semantic layer of dbt: both ways in which its YAML files are written today, and `semantic_manifest.json`, which dbt itself writes with every
 * macro resolved.
 *
 * - Inside of the models, from dbt 1.12 on: https://docs.getdbt.com/docs/build/latest-metrics-spec
 * - Apart, with measures: https://docs.getdbt.com/docs/build/semantic-models, https://docs.getdbt.com/docs/build/measures
 * - Numbers: https://docs.getdbt.com/docs/build/metrics-overview, and their filters there under "Filters"
 *
 * No macro is run. A filter names its field as `{{ Dimension('order__state') }}`, and these few forms are read as names. Any other macro makes its number
 * one that is listed.
 */
import type { ColumnKind } from '../from-sql/describe.ts'
import type { Expr } from '@nexgile/agent-spec/expr'
import { unitOf, type Unit } from './days.ts'
import { emptyModel, type Left, type Lies, type ModelFile, type Place, type ReadModel, type TheirModel, type TheirTable, type Translated } from './model.ts'
import { refuse } from './model.ts'
import { isSum } from './formula.ts'
import { Notes, type Columns, type Found, type Names } from './scope.ts'
import { Formula, withCondition } from './sql/formula.ts'
import { HOLE, MOST_CHARACTERS, readSql, type Sql } from './sql/parse.ts'
import { all, math, tablesOf, yes, type ColumnName } from './tree.ts'
import { filled, get, groupOf, has, listOf, textsOf, unknownIn, valueOf } from './values.ts'
import { Untold, type WhyCode } from './why.ts'

interface Dimension {
  name: string
  isTime: boolean
  expr: string
  unit: Unit
}
interface Entity {
  name: string
  type: string
  expr: string
}
interface Simple {
  agg: string
  expr: string
  aggTime?: string
  notOverDays: boolean
  name: string
}
interface Semantic {
  table: TheirTable
  name: string
  entities: Entity[]
  dimensions: Dimension[]
  primary?: string
  aggTime?: string
  measures: Map<string, Simple>
}
interface Input {
  name: string
  alias?: string
  filters: string[]
  isShifted: boolean
}
interface Metric {
  name: string
  type: string
  place: Place
  group: unknown
  /** `type_params`, which the newer form does not have: there, its fields stand in the number itself. */
  params: unknown
  /** The model in which it stands, in the newer form. */
  within?: Semantic
}

const KNOWN_ROOT: ReadonlySet<string> = new Set(['version', 'models', 'semantic_models', 'metrics', 'saved_queries', 'sources', 'seeds', 'snapshots', 'exposures', 'groups', 'macros', 'unit_tests', 'data_tests', 'tests', 'analyses', 'project_configuration', 'functions'])
const MODEL_FIELDS: ReadonlySet<string> = new Set(['name', 'description', 'config', 'columns', 'semantic_model', 'agg_time_dimension', 'primary_entity', 'metrics', 'derived_semantics', 'label', 'meta', 'docs', 'tags', 'data_tests', 'tests', 'constraints', 'access', 'group', 'latest_version', 'versions', 'deprecation_date', 'alias', 'schema', 'database', 'identifier', 'time_spine', 'freshness'])
const SEMANTIC_FIELDS: ReadonlySet<string> = new Set(['name', 'description', 'label', 'model', 'node_relation', 'defaults', 'entities', 'dimensions', 'measures', 'primary_entity', 'config', 'meta', 'metadata', 'group', 'tags'])
const METRIC_FIELDS: ReadonlySet<string> = new Set(['name', 'description', 'label', 'type', 'type_params', 'filter', 'config', 'meta', 'metadata', 'tags', 'group', 'hidden', 'agg', 'expr', 'percentile', 'percentile_type', 'agg_params', 'non_additive_dimension', 'join_to_timespine', 'fill_nulls_with', 'agg_time_dimension', 'time_granularity', 'numerator', 'denominator', 'input_metrics', 'input_metric', 'window', 'grain_to_date', 'period_agg', 'cumulative_type_params', 'entity', 'calculation', 'base_metric', 'conversion_metric', 'constant_properties', 'conversion_type_params', 'create_metric'])

/** Longer than this, no name and no reference is one. */
const LONGEST_REFERENCE = 2_000
/** So many numbers that are each made of the next one. */
const DEEPEST = 100
const REF = /\b(ref|source)\(\s*(['"])([^'"]*)\2\s*(?:,\s*(['"])([^'"]*)\4\s*)?(?:,[^)]*)?\)/

export function readDbt(files: readonly ModelFile[]): ReadModel {
  const model = emptyModel('dbt')
  const reader = new DbtReader(model)
  // dbt puts the whole layer into this file, with every macro resolved. The files that it was made of say the same once more
  const manifest = files.find(({ path }) => /(?:^|\/)semantic_manifest\.json$/i.test(path))
  for (const file of files) {
    if (manifest && file !== manifest) { reader.leave('other', file.path, { file: file.path, at: 'file' }, 'in_manifest', manifest.path); continue }
    const read = valueOf(file)
    if (!read.ok) return read
    reader.file(file.path, read.value)
  }
  if (!reader.isOne) return refuse('not_a_model', 'No semantic layer of dbt is in here: there is no "semantic_models", no "metrics" and no model with "semantic_model".')
  reader.finish()
  return { ok: true, model }
}

/** What `dbt` calls a place where a time begins. */
const unitFrom = (value: unknown): Unit => unitOf(filled(value) ?? 'day') ?? 'day'

class DbtReader {
  isOne = false
  private readonly semantics: Semantic[] = []
  private readonly metrics = new Map<string, Metric[]>()
  private readonly measures = new Map<string, { semantic: Semantic; simple: Simple }[]>()
  /** Models that only say what a table and its columns are. */
  private readonly described = new Map<string, { group: unknown; place: Place; isUsed: boolean }>()
  private readonly sources = new Map<string, { lies: Lies; place: Place; isUsed: boolean }>()
  /** The numbers that are being translated, from the outside to the inside. */
  private readonly begun = new Set<Metric>()
  /** What each number became, so that one that stands in many others is translated once. */
  private readonly ready = new WeakMap<Columns, Map<Metric, { made: Translated; notes: Notes['all'] }>>()
  private readonly ids = new Map<string, number>()
  private readonly model: TheirModel

  constructor(model: TheirModel) { this.model = model }

  leave(kind: Left['kind'], name: string, place: Place, code: WhyCode, more?: string, said?: string): void {
    this.model.left.push({ kind, name, place, why: more === undefined ? { code } : { code, name: more }, ...(said === undefined ? {} : { said }) })
  }

  file(path: string, value: unknown): void {
    const at = (where: string): Place => ({ file: path, at: where })
    const root = groupOf(value)
    // the other manifest of dbt holds everything but the numbers as they are asked
    if (root && has(root, 'nodes') && has(root, 'metadata')) { this.leave('other', path, at('file'), 'another_file', 'semantic_manifest.json'); return }
    if (!root || /(?:^|\/)(?:dbt_project|packages|dependencies|profiles|selectors|package-lock)\.ya?ml$/.test(path)) { this.leave('other', path, at('file'), 'settings'); return }
    this.model.left.push(...unknownIn(root, KNOWN_ROOT, at('file')))
    for (const source of listOf(root.sources)) for (const table of listOf(get(source, 'tables'))) {
      const [own, name] = [filled(get(source, 'name')), filled(get(table, 'name'))]
      const place = at(`sources.${own}.${name}`)
      if (own && name) this.sources.set(`${own}.${name}`, { place, isUsed: false, lies: { ...pair('database', filled(get(source, 'database'))), schema: filled(get(source, 'schema')) ?? own, name: filled(get(table, 'identifier')) ?? name } })
      else this.leave('table', `${own ?? '?'}.${name ?? '?'}`, place, 'not_readable', 'it has no name')
    }
    for (const one of listOf(root.models)) this.dbtModel(one, at)
    for (const one of listOf(root.semantic_models)) this.semanticModel(one, at)
    for (const one of listOf(root.metrics)) this.metric(one, at)
    for (const one of listOf(root.saved_queries)) this.leave('question', filled(get(one, 'label')) ?? filled(get(one, 'name')) ?? 'saved query', at(`saved_queries.${filled(get(one, 'name'))}`), 'question')
    for (const [name, code] of [['seeds', 'only_described'], ['snapshots', 'only_described'], ['analyses', 'only_described'], ['exposures', 'display'], ['groups', 'settings'], ['macros', 'settings'], ['functions', 'settings'], ['unit_tests', 'test'], ['data_tests', 'test'], ['tests', 'test']] as const) {
      for (const one of listOf(root[name])) { const own = filled(get(one, 'name')) ?? filled(one) ?? name; this.leave('other', own, at(`${name}.${own}`), code) }
    }
  }

  private add(semantic: Semantic): void {
    this.isOne = true
    this.semantics.push(semantic)
    this.model.tables.push(semantic.table)
  }

  private idFor(name: string): string {
    const before = this.ids.get(name)
    if (before === undefined) { this.ids.set(name, 1); return name }
    let at = before + 1
    while (this.ids.has(`${name} (${at})`)) at++
    this.ids.set(name, at)
    return this.idFor(`${name} (${at})`)
  }

  /** A model of the newer form, with its fields, its keys and its numbers inside. */
  private dbtModel(one: unknown, at: (where: string) => Place): void {
    const name = filled(get(one, 'name'))
    if (!name) { this.leave('table', 'a model without a name', at('models'), 'not_readable', 'it has no name'); return }
    const place = at(`models.${name}`)
    this.model.left.push(...unknownIn(one, MODEL_FIELDS, place))
    const own = get(one, 'semantic_model')
    const isOn = own === true || (groupOf(own) !== null && get(own, 'enabled') !== false)
    if (!isOn) {
      const isOff = own !== undefined
      if (isOff) { this.leave('table', name, place, 'switched_off'); for (const metric of listOf(get(one, 'metrics'))) this.leave('number', filled(get(metric, 'label')) ?? filled(get(metric, 'name')) ?? '?', at(`metrics.${filled(get(metric, 'name'))}`), 'switched_off') }
      else this.described.set(name, { group: one, place, isUsed: false })
      return
    }
    const called = filled(get(own, 'name')) ?? name
    const config = get(one, 'config')
    const table: TheirTable = {
      id: this.idFor(called), name: called, place, fields: [], key: [],
      lies: { name: filled(get(config, 'alias')) ?? filled(get(one, 'alias')) ?? name },
      ...words(filled(get(one, 'label')) ?? filled(get(own, 'label')), filled(get(one, 'description')), one, config),
    }
    const semantic: Semantic = { table, name: called, entities: [], dimensions: [], measures: new Map(), ...pair('primary', filled(get(one, 'primary_entity'))), ...pair('aggTime', filled(get(one, 'agg_time_dimension'))) }
    this.add(semantic)
    for (const column of listOf(get(one, 'columns'))) {
      const own = filled(get(column, 'name'))
      if (!own) { this.leave('field', `${called}.?`, place, 'not_readable', 'it has no name'); continue }
      const [entity, dimension] = [get(column, 'entity'), get(column, 'dimension')]
      const isTime = filled(get(dimension, 'type')) === 'time' || has(column, 'granularity')
      const fieldPlace = at(`models.${name}.${own}`)
      table.fields.push({ column: own, place: fieldPlace, ...pair('kind', kindOf(filled(get(column, 'data_type')), isTime, get(column, 'granularity'))), ...words(filled(get(dimension, 'label')) ?? filled(get(entity, 'label')) ?? filled(get(column, 'label')), filled(get(column, 'description')) ?? filled(get(dimension, 'description')) ?? filled(get(entity, 'description')), column, get(column, 'config')) })
      if (entity !== undefined) semantic.entities.push({ name: filled(get(entity, 'name')) ?? own, type: filled(get(entity, 'type')) ?? filled(entity) ?? 'foreign', expr: own })
      if (dimension !== undefined) semantic.dimensions.push({ name: filled(get(dimension, 'name')) ?? own, isTime, expr: own, unit: unitFrom(get(column, 'granularity')) })
      this.tests(column, `${called}.${own}`, fieldPlace)
    }
    const derived = get(one, 'derived_semantics')
    for (const entity of listOf(get(derived, 'entities'))) this.entity(semantic, entity, at(`models.${name}.entities.${filled(get(entity, 'name'))}`))
    for (const dimension of listOf(get(derived, 'dimensions'))) this.dimension(semantic, dimension, at(`models.${name}.dimensions.${filled(get(dimension, 'name'))}`))
    this.tests(one, called, place)
    for (const metric of listOf(get(one, 'metrics'))) this.metric(metric, at, semantic)
    this.keyOf(semantic)
  }

  private tests(one: unknown, name: string, place: Place): void {
    const tests = [...listOf(get(one, 'data_tests')), ...listOf(get(one, 'tests')), ...listOf(get(one, 'constraints'))].length
    if (tests > 0) this.leave('other', `${name}: ${tests} ${tests === 1 ? 'test' : 'tests'}`, { ...place, at: `${place.at}.tests` }, 'test')
  }

  /** A semantic model that stands apart from its table. */
  private semanticModel(one: unknown, at: (where: string) => Place): void {
    const name = filled(get(one, 'name'))
    if (!name) { this.leave('table', 'a semantic model without a name', at('semantic_models'), 'not_readable', 'it has no name'); return }
    const place = at(`semantic_models.${name}`)
    this.model.left.push(...unknownIn(one, SEMANTIC_FIELDS, place))
    const table: TheirTable = { id: this.idFor(name), name, place, fields: [], key: [], lies: null, ...words(filled(get(one, 'label')), filled(get(one, 'description')), one, get(one, 'config')) }
    const semantic: Semantic = { table, name, entities: [], dimensions: [], measures: new Map(), ...pair('primary', filled(get(one, 'primary_entity'))), ...pair('aggTime', filled(get(get(one, 'defaults'), 'agg_time_dimension'))) }
    if (get(get(one, 'config'), 'enabled') === false) { this.leave('table', name, place, 'switched_off'); return }
    this.add(semantic)
    const relation = get(one, 'node_relation')
    const reference = REF.exec((filled(get(one, 'model')) ?? '').slice(0, LONGEST_REFERENCE))
    if (relation !== undefined) {
      const own = filled(get(relation, 'alias'))
      if (own) table.lies = { ...pair('database', filled(get(relation, 'database'))), ...pair('schema', filled(get(relation, 'schema_name'))), name: own }
    } else if (reference) table.lies = { name: reference[1] === 'ref' ? (reference[5] ?? reference[3]!) : `${reference[3]}.${reference[5]}` }
    semanticRefs.set(table, reference)
    for (const entity of listOf(get(one, 'entities'))) this.entity(semantic, entity, at(`semantic_models.${name}.entities.${filled(get(entity, 'name'))}`))
    for (const dimension of listOf(get(one, 'dimensions'))) this.dimension(semantic, dimension, at(`semantic_models.${name}.dimensions.${filled(get(dimension, 'name'))}`))
    for (const measure of listOf(get(one, 'measures'))) {
      const own = filled(get(measure, 'name'))
      if (!own) { this.leave('number', `${name}.?`, place, 'not_readable', 'it has no name'); continue }
      const simple: Simple = { name: own, agg: (filled(get(measure, 'agg')) ?? '').toLowerCase(), expr: filled(get(measure, 'expr')) ?? own, ...pair('aggTime', filled(get(measure, 'agg_time_dimension'))), notOverDays: has(measure, 'non_additive_dimension') }
      semantic.measures.set(own, simple)
      this.measures.set(own, [...(this.measures.get(own) ?? []), { semantic, simple }])
      measurePlaces.set(simple, { place: at(`semantic_models.${name}.measures.${own}`), group: measure })
      // dbt makes a number of it by itself
      if (get(measure, 'create_metric') === true) this.metric({ name: own, label: get(measure, 'label') ?? own, description: get(measure, 'description'), type: 'simple', type_params: { measure: own } }, at)
    }
    this.keyOf(semantic)
  }

  private keyOf({ table, entities }: Semantic): void {
    const primary = entities.filter(({ type }) => type === 'primary')
    const unique = primary.length > 0 ? primary : entities.filter(({ type }) => type === 'unique').slice(0, 1)
    const columns = unique.map(({ expr }) => plainColumn(expr))
    if (columns.length === 1 && columns[0] !== null) table.key = [columns[0]!]
  }

  private entity(semantic: Semantic, one: unknown, place: Place): void {
    const name = filled(get(one, 'name'))
    if (!name) { this.leave('field', `${semantic.name}.?`, place, 'not_readable', 'it has no name'); return }
    const expr = filled(get(one, 'expr')) ?? name
    semantic.entities.push({ name, type: (filled(get(one, 'type')) ?? 'foreign').toLowerCase(), expr })
    // "customer" names the thing that the key leads to, and not the column
    this.field(semantic, plainColumn(expr) ?? name, expr, one, place, undefined)
  }

  private dimension(semantic: Semantic, one: unknown, place: Place): void {
    const name = filled(get(one, 'name'))
    if (!name) { this.leave('field', `${semantic.name}.?`, place, 'not_readable', 'it has no name'); return }
    const expr = filled(get(one, 'expr')) ?? name
    const isTime = filled(get(one, 'type')) === 'time'
    const grain = get(one, 'granularity') ?? get(get(one, 'type_params'), 'time_granularity')
    semantic.dimensions.push({ name, isTime, expr, unit: unitFrom(grain) })
    this.field(semantic, name, expr, one, place, kindOf(undefined, isTime, grain))
  }

  /** A column of the table, or a field that a formula makes: numbers that use it get the formula. */
  private field({ table, name: of }: Semantic, name: string, expr: string, one: unknown, place: Place, kind: ColumnKind | undefined): void {
    const column = plainColumn(expr) ?? dayColumn(expr)
    if (column === null) {
      try { readSql(expr); this.leave('field', `${of}.${name}`, place, 'made_field', undefined, expr) } catch (error) { if (!(error instanceof Untold)) throw error; this.leave('field', `${of}.${name}`, place, 'unreadable_field', undefined, expr) }
      return
    }
    const said = words(filled(get(one, 'label')) ?? (name === column ? undefined : name.replaceAll('_', ' ')), filled(get(one, 'description')), one, get(one, 'config'))
    const before = table.fields.find((field) => field.column === column)
    if (before) { Object.assign(before, { ...said, ...before, ...pair('kind', before.kind ?? kind) }); return }
    table.fields.push({ column, place, ...pair('kind', kind), ...said })
  }

  private metric(one: unknown, at: (where: string) => Place, within?: Semantic): void {
    this.isOne = true
    const name = filled(get(one, 'name'))
    if (!name) { this.leave('number', 'a metric without a name', at('metrics'), 'not_readable', 'it has no name'); return }
    const place = at(`metrics.${name}`)
    this.model.left.push(...unknownIn(one, METRIC_FIELDS, place))
    const metric: Metric = { name, type: (filled(get(one, 'type')) ?? 'simple').toLowerCase(), place, group: one, params: get(one, 'type_params') ?? one, ...(within ? { within } : {}) }
    this.metrics.set(name, [...(this.metrics.get(name) ?? []), metric])
  }

  finish(): void {
    const { model } = this
    for (const { table, entities, dimensions } of this.semantics) {
      const reference = semanticRefs.get(table)
      if (reference?.[1] === 'source') {
        const source = this.sources.get(`${reference[3]}.${reference[5]}`)
        if (source) source.isUsed = true
        table.lies = source?.lies ?? { schema: reference[3]!, name: reference[5]! }
      }
      const described = reference === undefined ? undefined : this.described.get(table.lies?.name ?? '')
      if (!described) continue
      described.isUsed = true
      const config = get(described.group, 'config')
      if (reference?.[1] === 'ref' && filled(get(config, 'alias'))) table.lies = { name: filled(get(config, 'alias'))! }
      table.description ??= filled(get(described.group, 'description'))
      if (table.description === undefined) delete table.description
      const used = new Set([...entities, ...dimensions].map(({ expr }) => plainColumn(expr)))
      for (const column of listOf(get(described.group, 'columns'))) {
        const name = filled(get(column, 'name'))
        if (!name) continue
        const before = table.fields.find((field) => field.column === name)
        const more = { ...pair('description', filled(get(column, 'description'))), ...pair('kind', kindOf(filled(get(column, 'data_type')), false, undefined)) }
        if (before) Object.assign(before, { ...more, ...before })
        else if (!used.has(name)) table.fields.push({ column: name, place: { file: described.place.file, at: `${described.place.at}.${name}` }, ...more })
        this.tests(column, `${table.name}.${name}`, { file: described.place.file, at: `${described.place.at}.${name}` })
      }
      this.tests(described.group, table.name, described.place)
    }
    for (const [name, { place, isUsed, group }] of this.described) if (!isUsed) { this.leave('table', name, place, 'only_described'); for (const metric of listOf(get(group, 'metrics'))) this.leave('number', filled(get(metric, 'name')) ?? '?', { ...place, at: `${place.at}.metrics.${filled(get(metric, 'name'))}` }, 'switched_off') }
    for (const [name, { place, isUsed }] of this.sources) if (!isUsed) this.leave('table', name, place, 'only_described')
    this.links()
    for (const list of this.metrics.values()) for (const metric of list) {
      if (get(get(metric.group, 'config'), 'enabled') === false) { this.leave('number', filled(get(metric.group, 'label')) ?? metric.name, metric.place, 'switched_off'); continue }
      model.numbers.push({
        name: metric.name, place: metric.place, said: saidOf(metric, this.measures),
        ...words(filled(get(metric.group, 'label')), filled(get(metric.group, 'description')), metric.group, get(metric.group, 'config')),
        translate: (columns, notes) => this.formulaOf(metric)(columns, notes),
      })
    }
    // a measure that no number uses is a number that nobody has made yet
    const usedMeasures = new Set([...this.metrics.values()].flat().flatMap((metric) => measuresIn(metric)))
    for (const [name, list] of this.measures) for (const { semantic, simple } of list) {
      if (usedMeasures.has(name)) continue
      const { place, group } = measurePlaces.get(simple)!
      model.numbers.push({
        name, place, said: saidSimple(simple), ...words(filled(get(group, 'label')), filled(get(group, 'description')), group, get(group, 'config')),
        translate: (columns, notes) => this.simple(semantic, simple, [], columns, notes),
      })
    }
  }

  private links(): void {
    const ends = new Map<string, { semantic: Semantic; entity: Entity }[]>()
    for (const semantic of this.semantics) for (const entity of semantic.entities) ends.set(entity.name, [...(ends.get(entity.name) ?? []), { semantic, entity }])
    for (const [name, list] of ends) {
      const keys = list.filter(({ entity }) => entity.type === 'primary' || entity.type === 'unique')
      const target = keys.find(({ entity }) => entity.type === 'primary') ?? keys[0]
      for (const { semantic, entity } of list) {
        if (semantic === target?.semantic) continue
        const place: Place = { ...semantic.table.place, at: `${semantic.table.place.at}.links.${name}` }
        const isForeign = entity.type === 'foreign'
        const shown = `${semantic.name} → ${name}`
        if (!target) { if (isForeign) this.leave('link', shown, place, 'link_without_end'); continue }
        const [own, other] = [plainColumn(entity.expr), plainColumn(target.entity.expr)]
        if (own === null || other === null) { this.leave('link', shown, place, 'link_by_formula', undefined, own === null ? entity.expr : target.entity.expr); continue }
        // "order" in the lines of an order needs no word of its own, and "billing customer" does
        this.model.links.push({ name: `${semantic.name}.${name}`, place, from: { table: semantic.table.id, columns: [own] }, to: { table: target.semantic.table.id, columns: [other] }, many: isForeign ? 'from' : 'none' })
      }
    }
  }

  private formulaOf(metric: Metric): (columns: Columns, notes: Notes) => Translated {
    return (columns, notes) => {
      if (this.begun.has(metric)) throw new Untold('circle', metric.name)
      if (this.begun.size >= DEEPEST) throw new Untold('too_large')
      const ready = this.ready.get(columns) ?? new Map<Metric, { made: Translated; notes: Notes['all'] }>()
      this.ready.set(columns, ready)
      let one = ready.get(metric)
      if (!one) {
        const own = new Notes()
        this.begun.add(metric)
        try { one = { made: this.translated(metric, columns, own), notes: own.all } } finally { this.begun.delete(metric) }
        ready.set(metric, one)
      }
      for (const { code, name } of one.notes) notes.add(code, name)
      return one.made
    }
  }

  private translated(metric: Metric, columns: Columns, notes: Notes): Translated {
    const { params, group } = metric
    const made = this.made(metric, columns, notes)
    const instead = get(params, 'fill_nulls_with') ?? get(group, 'fill_nulls_with') ?? get(get(params, 'measure'), 'fill_nulls_with')
    if (instead !== undefined && !isSum(made.formula)) notes.add('empty_is', String(instead))
    return made
  }

  private made(metric: Metric, columns: Columns, notes: Notes): Translated {
    const { type, params, group } = metric
    const filters = filtersOf(get(group, 'filter'))
    const input = (value: unknown, what: string): Translated => {
      const one = inputOf(value)
      if (!one) throw new Untold('not_readable', `"${what}" is missing`)
      if (one.isShifted) throw new Untold('over_time')
      return this.metricOrMeasure(one, metric, [...filters, ...one.filters], columns, notes)
    }
    switch (type) {
      case 'simple': {
        // the newer form, and the one that dbt writes itself
        const own = get(params, 'metric_aggregation_params')
        const agg = filled(get(own, 'agg')) ?? filled(get(group, 'agg'))
        if (agg !== undefined) {
          const semantic = metric.within ?? this.semantics.find(({ name }) => name === filled(get(own, 'semantic_model')))
          if (!semantic) throw new Untold('not_in_file', 'the model over whose rows it counts')
          const has_ = (name: string) => get(own, name) ?? get(group, name) ?? get(params, name)
          return this.simple(semantic, { name: metric.name, agg: agg.toLowerCase(), expr: filled(get(own, 'expr') ?? get(params, 'expr') ?? get(group, 'expr')) ?? metric.name, ...pair('aggTime', filled(has_('agg_time_dimension'))), notOverDays: has_('non_additive_dimension') !== undefined }, filters, columns, notes)
        }
        const measure = inputOf(get(params, 'measure'))
        if (!measure) throw new Untold('not_readable', 'nothing says what it counts')
        return this.measure(measure, filters, columns, notes)
      }
      case 'ratio': {
        const [over, under] = [input(get(params, 'numerator'), 'numerator'), input(get(params, 'denominator'), 'denominator')]
        return { formula: math('/', over.formula, under.formula), day: sameDay([over, under], notes) }
      }
      case 'derived': {
        const inputs = listOf(get(params, 'input_metrics') ?? get(params, 'metrics')).map((one) => ({ one: inputOf(one), value: one }))
        const expr = filled(get(params, 'expr') ?? get(group, 'expr'))
        if (expr === undefined) throw new Untold('not_readable', '"expr" is missing')
        const byName = new Map<string, () => Translated>()
        const called = new Set(inputs.flatMap(({ one }) => (one ? [one.alias ?? one.name] : [])))
        for (const { one, value } of inputs) if (one) { byName.set((one.alias ?? one.name).toLowerCase(), () => input(value, one.name)); if (one.alias === undefined || one.alias === one.name || !called.has(one.name)) byName.set(one.name.toLowerCase(), () => input(value, one.name)) }
        if (inputs.some(({ one }) => one?.isShifted)) throw new Untold('over_time')
        const parts: Translated[] = []
        const names: Names<Sql> = {
          find: (name) => {
            const found = name.length === 1 ? byName.get(name[0]!.toLowerCase()) : undefined
            if (!found) throw new Untold('not_in_file', name.join('.'))
            const part = found()
            parts.push(part)
            return { is: 'number', formula: part.formula }
          },
        }
        const formula = new Formula('', names, columns, notes).outside(readPlain(expr), yes(true))
        return { formula, day: sameDay(parts, notes) }
      }
      case 'cumulative': throw new Untold('over_time')
      case 'conversion': throw new Untold('conversion')
      default: throw new Untold('unknown', type)
    }
  }

  /** What an input of another number names: a number, or in the older form also a measure. The nearest one counts when there are two of its name. */
  private metricOrMeasure(input: Input, from: Metric, filters: readonly string[], columns: Columns, notes: Notes): Translated {
    const metrics = this.metrics.get(input.name) ?? []
    const near = [...metrics].filter(({ place }) => place.file === from.place.file)
    const found = metrics.length === 1 ? metrics[0] : near.length === 1 ? near[0] : undefined
    if (found) {
      const inside = this.formulaOf(found)(columns, notes)
      if (filters.length === 0) return inside
      return { ...inside, formula: withCondition(inside.formula, this.conditionOf(filters, this.semanticOf(inside), columns, notes)) }
    }
    if (metrics.length > 1) throw new Untold('twice', input.name)
    return this.measure({ ...input, filters: [] }, filters, columns, notes)
  }

  private semanticOf({ formula }: Translated): Semantic {
    const ids = tablesOf(formula)
    const semantic = ids.length === 1 ? this.semantics.find(({ table }) => table.id === ids[0]) : undefined
    if (!semantic) throw new Untold('several_tables', ids.join(', '))
    return semantic
  }

  private measure({ name, filters: own }: Input, filters: readonly string[], columns: Columns, notes: Notes): Translated {
    const found = this.measures.get(name) ?? []
    if (found.length !== 1) throw new Untold(found.length === 0 ? 'not_in_file' : 'twice', name)
    return this.simple(found[0]!.semantic, found[0]!.simple, [...filters, ...own], columns, notes)
  }

  private simple(semantic: Semantic, { agg, expr, aggTime, notOverDays }: Simple, filters: readonly string[], columns: Columns, notes: Notes): Translated {
    if (notOverDays) throw new Untold('not_over_days')
    const when = this.conditionOf(filters, semantic, columns, notes)
    const made = new Formula(semantic.table.id, this.namesIn(semantic), columns, notes)
    const sql = readPlain(expr)
    const one = (name: string, ...args: Sql[]): Expr => made.outside({ is: 'call', name, args }, when)
    const formula = ((): Expr => {
      switch (agg) {
        case 'sum':
        case 'min':
        case 'max': return one(agg, sql)
        case 'average':
        case 'avg': return one('avg', sql)
        case 'count': return one('count', sql)
        case 'count_distinct': return made.outside({ is: 'call', name: 'count', args: [sql], isDistinct: true }, when)
        case 'sum_boolean': return one('count_if', sql)
        case 'median':
        case 'percentile': throw new Untold('function', agg)
        default: throw new Untold('unknown', agg === '' ? 'agg' : agg)
      }
    })()
    return { formula, day: this.dayOf(semantic, aggTime ?? semantic.aggTime) }
  }

  private dayOf(semantic: Semantic, name: string | undefined): ColumnName | null {
    const dimension = name === undefined ? undefined : semantic.dimensions.find((one) => one.name === name)
    const column = dimension && (plainColumn(dimension.expr) ?? dayColumn(dimension.expr))
    return column ? { table: semantic.table.id, field: column } : null
  }

  private conditionOf(filters: readonly string[], semantic: Semantic, columns: Columns, notes: Notes): Expr {
    return all(...filters.map((filter) => {
      const { sql, holes } = withHoles(filter)
      const names = this.namesIn(semantic)
      return new Formula(semantic.table.id, { ...names, hole: (at) => this.holeIn(holes[at]!, semantic) }, columns, notes).condition(sql)
    }))
  }

  /** In a formula, a name is a column of the table. In a filter without a macro it can also be a dimension. */
  private namesIn(semantic: Semantic): Names<Sql> {
    return {
      find: (name) => {
        const [own] = name.length === 1 ? name : name.length === 2 && name[0]!.toLowerCase() === semantic.table.name.toLowerCase() ? name.slice(1) : []
        if (own === undefined) throw new Untold('several_tables', name.join('.'))
        const dimension = semantic.dimensions.find((one) => one.name.toLowerCase() === own.toLowerCase() && one.expr.toLowerCase() !== own.toLowerCase())
        return dimension && !semantic.table.fields.some(({ column }) => column.toLowerCase() === own.toLowerCase()) ? this.dimensionIn(semantic, dimension) : { is: 'column', column: { table: semantic.table.id, field: this.letters(semantic, own) } }
      },
    }
  }
  private letters({ table }: Semantic, name: string): string { return table.fields.find(({ column }) => column.toLowerCase() === name.toLowerCase())?.column ?? name }

  private dimensionIn(semantic: Semantic, { expr, isTime, unit }: Dimension): Found<Sql> {
    const column = plainColumn(expr)
    if (column !== null) return isTime && unit !== 'day' ? { is: 'cut', unit, column: { table: semantic.table.id, field: column } } : { is: 'column', column: { table: semantic.table.id, field: column } }
    return { is: 'made', tree: readPlain(expr), names: { find: (name) => ({ is: 'column', column: { table: semantic.table.id, field: this.letters(semantic, name.at(-1)!) } }) } }
  }

  /** `{{ Dimension('order__state') }}`: the key that leads there, and the dimension. */
  private holeIn(text: string, semantic: Semantic): Found<Sql> {
    const call = /^\s*(Dimension|TimeDimension|Entity|Metric)\(\s*(['"])([^'"]*)\2\s*(?:,\s*(?:time_granularity_name\s*=\s*)?(['"])(\w+)\4\s*)?(?:,\s*)?\)\s*$/.exec(text)
    if (!call) throw new Untold(/^\s*Metric\(/.test(text) ? 'own_result' : 'macro', text.trim())
    const [, sort, , path, , grain] = call
    if (sort === 'Metric') throw new Untold('own_result')
    const parts = path!.split('__')
    const name = parts.at(-1)!
    const through = parts.slice(0, -1)
    const isOwn = through.length === 0 || (through.length === 1 && (semantic.primary === through[0] || semantic.entities.some((entity) => entity.name === through[0] && (entity.type === 'primary' || entity.type === 'unique'))))
    if (sort === 'Entity') {
      const entity = isOwn ? semantic.entities.find((one) => one.name === name) : undefined
      if (!entity) throw new Untold('several_tables', path)
      const column = plainColumn(entity.expr)
      return column === null ? { is: 'made', tree: readPlain(entity.expr), names: this.namesIn(semantic) } : { is: 'column', column: { table: semantic.table.id, field: column } }
    }
    const isMetricTime = name === 'metric_time' && through.length === 0
    const dimension = isMetricTime ? semantic.dimensions.find((one) => one.name === semantic.aggTime) : isOwn ? semantic.dimensions.find((one) => one.name === name) : undefined
    if (!dimension) {
      // the way leads over a key to another table of the model
      const other = this.semantics.find((one) => one !== semantic && one.entities.some((entity) => entity.name === through.at(-1) && entity.type !== 'foreign') && one.dimensions.some((own) => own.name === name))
      throw new Untold(other || through.length > 0 ? 'several_tables' : 'not_in_file', other ? `${semantic.name}, ${other.name}` : path)
    }
    const found = this.dimensionIn(semantic, dimension)
    const unit = grain === undefined ? null : unitOf(grain)
    if (grain !== undefined && unit === null) throw new Untold('time_of_day')
    if (unit === null || unit === 'day') return found.is === 'column' && dimension.isTime ? { is: 'cut', unit: 'day', column: found.column } : found
    if (found.is === 'column' || found.is === 'cut') return { is: 'cut', unit, column: found.column }
    const column = dayColumn(dimension.expr)
    if (column === null) throw new Untold('function', 'date_trunc')
    return { is: 'cut', unit, column: { table: semantic.table.id, field: column } }
  }
}

/** Kept beside the tables and measures, and not in them, because only this reader needs them. */
const semanticRefs = new WeakMap<TheirTable, RegExpExecArray | null>()
const measurePlaces = new WeakMap<Simple, { place: Place; group: unknown }>()

const pair = <Name extends string, Value>(name: Name, value: Value | undefined): { [Key in Name]?: Value } => (value === undefined ? {} : ({ [name]: value } as { [Key in Name]: Value }))

/** Titles, texts and other words. dbt has no field for other words: teams write them into `meta`. */
function words(title: string | undefined, description: string | undefined, ...groups: unknown[]): { title?: string; description?: string; also?: string[] } {
  const also = groups.flatMap((group) => { const meta = get(group, 'meta'); return [...textsOf(get(meta, 'synonyms')), ...textsOf(get(meta, 'aliases'))] })
  // {{ doc('orders') }} stands in a Markdown file
  const from = description?.indexOf('{{') ?? -1
  const text = from >= 0 && description!.includes('}}', from) ? undefined : description
  return { ...pair('title', title), ...pair('description', text), ...(also.length > 0 ? { also } : {}) }
}

/** A name alone, such as `order_id`, `"Order Id"` or `order_id::text`. */
export function plainColumn(expr: string): string | null {
  const plain = /^\s*(?:"([^"]+)"|`([^`]+)`|([\p{L}_][\p{L}\p{N}_$]*))\s*$/u.exec(expr)
  const name = plain?.[1] ?? plain?.[2] ?? plain?.[3] ?? null
  return name !== null && /^(?:true|false|null|current_date|current_timestamp)$/i.test(name) ? null : name
}
/** The column behind `date_trunc('day', ordered_at)` and `cast(ordered_at as date)`: it lies on the same day. */
function dayColumn(expr: string): string | null {
  try {
    const sql = readSql(expr)
    const of = sql.is === 'cast' && /^(?:date|timestamp.*|datetime)$/.test(sql.type) ? sql.of : sql.is === 'call' && sql.name === 'date' ? sql.args[0] : sql.is === 'call' && sql.name === 'date_trunc' && sql.args[0]?.is === 'text' && sql.args[0].text.toLowerCase() === 'day' ? sql.args[1] : undefined
    return of?.is === 'name' && of.parts.length === 1 ? of.parts[0]!.text : null
  } catch { return null }
}

function kindOf(type: string | undefined, isTime: boolean, grain: unknown): ColumnKind | undefined {
  const known = type === undefined ? undefined : kindOfType(type)
  if (known !== undefined) return known
  if (!isTime) return undefined
  return /^(?:hour|minute|second|millisecond)/.test(filled(grain) ?? '') ? 'moment' : 'date'
}
/** What a type of a database holds, by its name. */
export function kindOfType(type: string): ColumnKind | undefined {
  const name = type.toLowerCase().trim()
  if (/^(?:bool|bit$)/.test(name)) return 'boolean'
  if (/^date$/.test(name)) return 'date'
  if (/^(?:timestamp|datetime)/.test(name)) return 'moment'
  if (/^time/.test(name)) return 'time'
  if (/^(?:big|small|tiny|medium)?int|^(?:serial|long|short|byte)/.test(name) || /^(?:number|numeric|decimal)\(\d+(?:,\s*0)?\)$/.test(name)) return 'integer'
  if (/^(?:num|dec|float|double|real|money)/.test(name)) return 'decimal'
  if (/^(?:char|varchar|nvarchar|nchar|text|string|clob|enum)/.test(name)) return 'text'
  if (/^uuid|^uniqueid/.test(name)) return 'uuid'
  if (/^(?:json|variant|object|struct|map|super)/.test(name)) return 'json'
  if (/^(?:array|list)/.test(name)) return 'list'
  if (/^(?:binary|varbinary|bytea|blob|bytes)/.test(name)) return 'binary'
  return undefined
}

function inputOf(value: unknown): Input | null {
  const name = filled(value)
  if (name !== undefined && groupOf(value) === null) return { name, filters: [], isShifted: false }
  const own = filled(get(value, 'name')) ?? filled(get(value, 'measure')) ?? filled(get(value, 'metric'))
  if (own === undefined) return null
  return { name: own, ...pair('alias', filled(get(value, 'alias'))), filters: filtersOf(get(value, 'filter')), isShifted: has(value, 'offset_window') || has(value, 'offset_to_grain') }
}

function filtersOf(value: unknown): string[] {
  const parts = groupOf(value) ? listOf(get(value, 'where_filters')).flatMap((one) => filled(get(one, 'where_sql_template')) ?? []) : Array.isArray(value) ? textsOf(value) : textsOf([value])
  // some files have the quotes of YAML once more inside of a block
  return parts.map((part) => (/^"[^"]*"$/.test(part) ? part.slice(1, -1) : part))
}

/** SQL without anything of Jinja. */
function readPlain(expr: string): Sql {
  if (expr.length > MOST_CHARACTERS) throw new Untold('too_large')
  const macro = /\{\{.*?\}\}|\{%.*?%\}/s.exec(expr)
  if (macro) throw new Untold('macro', macro[0])
  return readSql(expr)
}

function withHoles(filter: string): { sql: Sql; holes: string[] } {
  if (filter.length > MOST_CHARACTERS) throw new Untold('too_large')
  const holes: string[] = []
  const block = /\{%.*?%\}/s.exec(filter)
  if (block) throw new Untold('macro', block[0])
  const text = filter.replaceAll(HOLE, '').replace(/\{\{(.*?)\}\}/gs, (_, inside: string) => `${HOLE}${holes.push(inside) - 1}${HOLE}`)
  try { return { sql: readSql(text), holes } } catch (error) {
    const hole = error instanceof Untold && error.why.code === 'macro' ? holes[Number(error.why.name?.replaceAll(HOLE, ''))] : undefined
    throw hole === undefined ? error : new Untold('macro', hole.trim())
  }
}

function sameDay(parts: readonly Translated[], notes: Notes): ColumnName | null {
  const days = parts.map(({ day }) => day)
  const [first] = days
  if (!first) return null
  const others = new Map(days.flatMap((day) => (day ? [[JSON.stringify(day), day.field] as const] : [])))
  if (others.size > 1) { notes.add('several_days', [...others.values()].join(', ')); return null }
  return days.every((day) => day !== null) ? first : null
}

function measuresIn({ params, type }: Metric): string[] {
  const names = type === 'simple' ? [get(params, 'measure')] : type === 'ratio' ? [get(params, 'numerator'), get(params, 'denominator')] : type === 'cumulative' ? [get(params, 'measure'), get(params, 'input_metric')] : type === 'conversion' ? [get(get(params, 'conversion_type_params'), 'base_measure'), get(get(params, 'conversion_type_params'), 'conversion_measure')] : listOf(get(params, 'metrics') ?? get(params, 'input_metrics'))
  return names.flatMap((name) => inputOf(name)?.name ?? [])
}

const saidSimple = ({ agg, expr }: Simple): string => `${agg || '?'}(${expr})`
/** The formula as the file has it, in one line for a person. */
function saidOf({ type, params, group, name }: Metric, measures: ReadonlyMap<string, { simple: Simple }[]>): string {
  const filters = filtersOf(get(group, 'filter'))
  const named = (value: unknown): string => { const one = inputOf(value); return one === null ? '?' : `${one.name}${one.filters.length > 0 ? ` [${one.filters.join(' and ')}]` : ''}${one.isShifted ? ` (${filled(get(value, 'offset_window')) ?? filled(get(value, 'offset_to_grain'))} earlier)` : ''}` }
  const formula = ((): string => {
    if (type === 'ratio') return `${named(get(params, 'numerator'))} / ${named(get(params, 'denominator'))}`
    if (type === 'derived') return `${filled(get(params, 'expr') ?? get(group, 'expr')) ?? '?'} (${listOf(get(params, 'input_metrics') ?? get(params, 'metrics')).map(named).join(', ')})`
    if (type === 'simple') {
      const own = get(params, 'metric_aggregation_params')
      const agg = filled(get(own, 'agg')) ?? filled(get(group, 'agg'))
      if (agg !== undefined) return `${agg}(${filled(get(own, 'expr') ?? get(params, 'expr') ?? get(group, 'expr')) ?? name})`
      const measure = inputOf(get(params, 'measure'))
      const simple = measure && measures.get(measure.name)?.[0]?.simple
      return `${simple ? saidSimple(simple) : measure?.name ?? '?'}${measure && measure.filters.length > 0 ? ` where ${measure.filters.join(' and ')}` : ''}`
    }
    return `${type} of ${measuresIn({ type, params, group, name, place: { file: '', at: '' } }).join(', ')}`
  })()
  return `${formula}${filters.length > 0 ? ` where ${filters.join(' and ')}` : ''}`
}
