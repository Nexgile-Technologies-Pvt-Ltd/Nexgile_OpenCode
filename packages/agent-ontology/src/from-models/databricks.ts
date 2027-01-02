/**
 * Reads the metric views of Databricks: their YAML, and the SQL that holds it between two `$$`.
 *
 * - https://docs.databricks.com/aws/en/uc-semantics/metric-views/yaml-reference
 * - Which rows a number over a joined table counts: https://docs.databricks.com/aws/en/uc-semantics/metric-views/joins
 *
 * A view counts the rows of one table. What is joined to it as `many_to_one` is looked up for each of these rows, so a sum over it is another number than
 * the sum over its own table, and stays out. A table that is joined as `one_to_many` is counted by itself.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { Expr } from '@nexgile/agent-spec/expr'
import { wordsOf } from '../from-sql/names.ts'
import { addField, columnBehind, lazy, madeBy, onlyDay, Spellings, withRoles, type Field } from './fields.ts'
import { emptyModel, refuse, type Left, type Lies, type ModelFile, type Place, type ReadModel, type Said, type TheirLink, type TheirModel, type TheirTable, type Translated } from './model.ts'
import { Ids, Nested } from './nested.ts'
import type { Columns, Found, Names, Notes } from './scope.ts'
import { wholeTable } from './sql/column.ts'
import { Formula, withCondition } from './sql/formula.ts'
import type { Sql } from './sql/parse.ts'
import { Rows } from './sql/rows.ts'
import { all, tablesOf, yes, type ColumnName } from './tree.ts'
import { filled, get, groupOf, has, listOf, pair, textsOf, unknownIn, valueOf } from './values.ts'
import { Untold, type WhyCode } from './why.ts'

interface RowField extends Field {
  /** A field can use only the ones before it. The same name further down is the column. */
  order: number
  /** It says itself that it holds a day. */
  isDay: boolean
}
interface Metric {
  name: string
  place: Place
  expr: string
  sql(): Sql
  group: unknown
  view: View
}
/** The source of a view, or a table that is joined to it. */
interface Member {
  table: TheirTable
  why: Untold | null
  /** The names that lead to it, from the source on. Empty for the source itself. */
  path: string[]
  up: Member | null
  isMany: boolean
  joins: Map<string, Member>
  /** Its columns that lead to the table above it, once the link is read. */
  keys: string[]
  spell: (column: string) => string
}
interface View {
  name: string
  place: (at: string) => Place
  source: Member
  /** The view that this one stands on, when it is in the same files. */
  base: View | null
  /** So many views are below it. */
  height: number
  fields: Map<string, RowField[]>
  metrics: Map<string, Metric[]>
  parameters: Set<string>
  filter: (() => Sql) | null
  /** `source.*`: who asks this view also sees the fields, or the numbers, of its source. */
  passes: { fields: boolean; numbers: boolean }
  /** So many fields are in it. */
  count: number
  days?: { column: ColumnName; isDay: boolean }[]
}
interface Written { file: string; name: string; /** SQL names a view, and a file may only be called like one. */ isNamed: boolean;  /** In front of each place, when one file holds several views. */ before: string; root: Record<string, unknown> }

const set = (...names: string[]): ReadonlySet<string> => new Set(names)
const ROOT = set('version', 'source', 'comment', 'filter', 'joins', 'fields', 'dimensions', 'measures', 'parameters', 'materialization')
const JOIN = set('name', 'source', 'on', 'using', 'joins', 'cardinality', 'rely')
const FIELD = set('name', 'expr', 'comment', 'display_name', 'format', 'synonyms')
const MEASURE = set(...FIELD, 'window', 'partition')
/** Joins inside of joins, and views on views. */
const DEEPEST = 20

const DATABRICKS = { doubleQuotes: 'text', backslash: true } as const
const YES = yes(true)
const small = (name: string): string => name.toLowerCase()
const add = <Of>(map: Map<string, Of[]>, name: string, one: Of): void => { const list = map.get(small(name)); if (list) list.push(one); else map.set(small(name), [one]) }
const saidIn = (group: unknown): Said => { const also = textsOf(get(group, 'synonyms')); return { ...pair('title', filled(get(group, 'display_name'))), ...pair('description', filled(get(group, 'comment'))), ...(also.length > 0 ? { also } : {}) } }
/** What a field or a number without a name is called: its column, or its formula without the spaces. */
function nameFrom(expr: string): string {
  try {
    const sql = lazy(expr, DATABRICKS)()
    const of = sql.is === 'cast' ? sql.of : sql
    if (of.is === 'name') return of.parts.at(-1)!.text
  } catch (error) { if (!(error instanceof Untold)) throw error }
  return expr.replace(/("[^"]*"|'[^']*'|`[^`]*`)|\s+/g, (_, quoted: string | undefined) => quoted ?? '')
}
/** `customer.nation.* except (n_name)` */
const starIn = (expr: string): string | null => /^\s*(\S[^*]{0,500})\.\*(?:\s+except\s*\([^)]*\))?\s*$/i.exec(expr)?.[1]?.trim() ?? null

const HEAD = /\b(?:create|alter)\b[^;$]{0,200}?\bview\s+(?:if\s+not\s+exists\s+)?([^\s(]+)[^$]*$/i
/** True for SQL that makes metric views: the YAML of each one stands between two `$$`. */
export const isMetricViewSql = (text: string): boolean => /\bwith\s+metrics\b[^$]{0,2000}\$\$/i.test(text) || /^\s*alter\s+view\b[^$]{0,2000}\$\$/i.test(text)

/** `line`: so many lines of the file stand before the text. */
function* viewsInSql(text: string): Generator<{ name: string; text: string; line: number }> {
  let [end, line] = [0, 0]
  const linesIn = (part: string): number => part.split('\n').length - 1
  for (;;) {
    const from = text.indexOf('$$', end)
    const to = from < 0 ? -1 : text.indexOf('$$', from + 2)
    if (to < 0) return
    const head = HEAD.exec(text.slice(Math.max(end, from - 4_000), from))
    line += linesIn(text.slice(end, from))
    if (head) yield { name: head[1]!.replaceAll('`', ''), text: text.slice(from + 2, to), line }
    line += linesIn(text.slice(from, to))
    end = to + 2
  }
}

export function readDatabricks(files: readonly ModelFile[]): ReadModel {
  const model = emptyModel('databricks')
  const written: Written[] = []
  for (const file of files) {
    const nameOfFile = file.path.split('/').at(-1)!.replace(/(?:[._-]metric[_-]?views?)?\.(?:ya?ml|json|sql)$/i, '')
    const isSql = isMetricViewSql(file.text)
    const given = isSql ? [...viewsInSql(file.text)] : [{ name: nameOfFile, text: file.text, line: 0 }]
    for (const { name, text, line } of given) {
      const read = valueOf({ path: file.path, text }, line)
      if (!read.ok) return read
      const root = groupOf(read.value)
      if (!root || (root.source === undefined && !Array.isArray(root.measures))) { model.left.push({ kind: 'other', name: file.path, place: { file: file.path, at: 'file' }, why: { code: 'no_part' } }); continue }
      const version = filled(root.version)
      if (version !== undefined && Number(version) >= 2) return refuse('other_version', `"${file.path}" is a metric view of version ${startOf(version, 20)}, and versions 0.1 and 1.1 are known here.`, { file: file.path })
      written.push({ file: file.path, name, isNamed: isSql, before: given.length > 1 ? `${name}: ` : '', root })
    }
  }
  if (written.length === 0) return refuse('not_a_model', 'No metric view of Databricks is in here: there is no "source" with "measures" or "fields".')
  new DatabricksReader(model, written).all()
  return { ok: true, model }
}

class DatabricksReader {
  private readonly ids = new Ids()
  private readonly nested = new Nested<Metric>()
  private readonly spellings = new Spellings()
  /** The members of all views, by the id of their table. */
  private readonly members = new Map<string, Member>()
  /** Views by the last part of their name, which another one can have as its source. */
  private readonly named: Map<string, Written[]>
  private readonly ready = new Map<Written, View | null>()
  private readonly model: TheirModel
  private readonly written: readonly Written[]

  constructor(model: TheirModel, written: readonly Written[]) {
    this.model = model
    this.written = written
    this.named = Map.groupBy(written, ({ name }) => small(name.split('.').at(-1)!))
  }

  all(): void { for (const one of this.written) this.view(one) }

  private leave(kind: Left['kind'], name: string, place: Place, code: WhyCode, more?: string, said?: string): void {
    this.model.left.push({ kind, name, place, why: more === undefined ? { code } : { code, name: more }, ...(said === undefined ? {} : { said }) })
  }

  /**
   * The view of these files that lies there. A view never has the name of its own source, so a file `orders.yaml` over the table `orders` says nothing about
   * that table. Where only a file has the name, `root` has to use a number of it: a table has none.
   */
  private viewAt(lies: Lies, root?: Record<string, unknown>): Written | undefined {
    const own = new Set(listOf(root?.measures).flatMap((one) => small(filled(get(one, 'name')) ?? '')))
    const usesNumbers = listOf(root?.measures).some((one) => {
      const expr = filled(get(one, 'expr')) ?? ''
      return (!has(one, 'name') && /^source\s*\.\s*\*/i.test(expr)) || [...expr.matchAll(/\bmeasure\s*\(\s*(source\s*\.)?\s*`?([^`)]{1,300})/gi)].some(([, source, name]) => source !== undefined || !own.has(small(name!.trim())))
    })
    return (this.named.get(small(lies.name)) ?? []).find(({ name, isNamed, root: other }) => {
      const source = liesIn(filled(other.source) ?? '')
      return isSame(lies, name) && (isNamed || usesNumbers) && !(source && JSON.stringify(source).toLowerCase() === JSON.stringify(lies).toLowerCase())
    })
  }

  /** Each view once, and the one below it first. Null while it is being read: it stands on itself. */
  private view(one: Written, above = 0): View | null {
    const before = this.ready.get(one)
    if (before !== undefined) return before
    this.ready.set(one, null)
    const { root, file, name } = one
    const place = (at: string): Place => ({ file, at: `${one.before}${at}` })
    this.model.left.push(...unknownIn(root, ROOT, place('view')))
    const about = filled(root.comment)
    if (about !== undefined) this.leave('other', `${name}: comment`, place('comment'), 'about_all', undefined, about)
    if (has(root, 'materialization')) this.leave('other', `${name}: materialization`, place('materialization'), 'speed')

    const source = filled(root.source)
    const lies = source === undefined ? null : liesIn(source)
    const below = lies ? this.viewAt(lies, root) : undefined
    const isCircle = below !== undefined && this.ready.get(below) === null
    const found = below && !isCircle && above < DEEPEST ? this.view(below, above + 1) : null
    const base = found && found.height < DEEPEST ? found : null
    const why = isCircle ? new Untold('circle', name) : below && !base ? new Untold('too_large') : source === undefined ? new Untold('not_readable', 'nothing says where the table lies') : lies ? null : new Untold('made_table')
    const view: View = {
      name, place, base, height: base ? base.height + 1 : 0, fields: new Map(), metrics: new Map(), parameters: new Set(), filter: null, passes: { fields: false, numbers: false }, count: 0,
      source: base ? { ...base.source, joins: new Map() } : this.member(lies?.name ?? name, lies, why, place('source'), source),
    }
    this.ready.set(one, view)
    const filter = filled(root.filter)
    if (filter !== undefined) view.filter = lazy(filter, DATABRICKS)
    for (const parameter of listOf(root.parameters)) { const own = filled(get(parameter, 'name')) ?? '?'; view.parameters.add(small(own)); this.leave('other', own, place(`parameters.${own}`), 'parameter', own) }

    const joined: { member: Member; group: unknown; at: string }[] = []
    this.joins(listOf(root.joins), view.source, 'joins', view, joined)
    let shown = 0
    for (const list of ['dimensions', 'fields'] as const) for (const field of listOf(root[list])) { this.field(field, list, view); if (has(field, 'format')) shown++ }
    for (const measure of listOf(root.measures)) { this.metric(measure, view); if (has(measure, 'format')) shown++ }
    if (shown > 0) this.leave('other', `${name}: how ${shown} ${shown === 1 ? 'value is' : 'values are'} shown`, place('format'), 'display')
    if (filter !== undefined && view.metrics.size === 0) this.leave('filter', `${name}: filter`, place('filter'), 'filter_alone', undefined, filter)

    for (const field of [...view.fields.values()].flat()) this.finish(field, view)
    // `ship_nation` and `bill_nation` are both the table of the nations
    const members = [view.source, ...joined.map(({ member }) => member)]
    for (const same of Map.groupBy(members.filter(({ table: { lies: own } }) => own !== null), ({ table: { lies: own } }) => JSON.stringify(own)).values()) if (same.length > 1) for (const { table } of same) table.name = table.lies!.name
    for (const member of base ? members.slice(1) : members) if (!member.why) this.model.tables.push(member.table)
    this.links(joined, view)
    for (const metric of [...view.metrics.values()].flat()) this.number(metric, filter)
    return view
  }

  private member(name: string, lies: Lies | null, why: Untold | null, place: Place, said: string | undefined, up: Member | null = null, step: string[] = [], isMany = false): Member {
    const table: TheirTable = { id: this.ids.for(name), name, place, lies, fields: [], key: [] }
    const member: Member = { table, why, up, isMany, path: [...(up?.path ?? []), ...step], joins: new Map(), keys: [], spell: this.spellings.for(lies, table.id) }
    this.members.set(table.id, member)
    if (why) this.leave('table', name, place, why.why.code, why.why.name, lies ? undefined : said)
    return member
  }

  private joins(list: readonly unknown[], up: Member, at: string, view: View, joined: { member: Member; group: unknown; at: string }[]): void {
    for (const one of list) {
      const name = filled(get(one, 'name'))
      const place = view.place(`${at}.${name ?? '?'}`)
      if (name === undefined) { this.leave('table', 'a table without a name', place, 'not_readable', 'it has no name'); continue }
      if (up.path.length >= DEEPEST) { this.leave('table', name, place, 'too_large'); continue }
      this.model.left.push(...unknownIn(one, JOIN, place))
      const source = filled(get(one, 'source'))
      const lies = source === undefined ? null : liesIn(source)
      const why = source === undefined ? new Untold('not_readable', 'nothing says where the table lies') : lies && !this.viewAt(lies) ? null : new Untold('made_table')
      const member = this.member(name, lies, why, place, source, up, [name], small(filled(get(one, 'cardinality')) ?? '') === 'one_to_many')
      if (up.joins.has(small(name))) this.leave('link', member.path.join('.'), place, 'twice', name)
      else { up.joins.set(small(name), member); joined.push({ member, group: one, at: place.at }) }
      this.joins(listOf(get(one, 'joins')), member, `${at}.${name}.joins`, view, joined)
    }
  }

  private field(one: unknown, list: 'fields' | 'dimensions', view: View): void {
    const expr = filled(get(one, 'expr')) ?? filled(get(one, 'name'))
    const star = expr === undefined || has(one, 'name') ? null : starIn(expr)
    if (expr === undefined) { this.leave('field', `${view.name}.?`, view.place(`${list}.?`), 'not_readable', 'it is empty'); return }
    if (star !== null) { if (small(star) === 'source') view.passes.fields = true; this.star(star, expr, list, view); return }
    const name = filled(get(one, 'name')) ?? nameFrom(expr)
    const place = view.place(`${list}.${name}`)
    this.model.left.push(...unknownIn(one, FIELD, place))
    const order = view.count++
    const format = small(filled(get(get(one, 'format'), 'type')) ?? '')
    add(view.fields, name, { name, place, expr, sql: lazy(expr, DATABRICKS), names: this.namesIn(view, order), said: saidIn(one), order, isDay: format === 'date' || format === 'date_time' || wordsOf(name).some((word) => /^(?:date|day|datum|tag)$/.test(word)) })
  }

  /** What another view has comes in with that view, and the columns of a table come from the source. */
  private star(of: string, expr: string, list: string, view: View): void {
    const isSource = small(of) === 'source'
    const place = view.place(`${list}.${expr}`)
    if (isSource && view.base) this.leave('other', `${view.name}: ${expr}`, place, 'another_file', view.base.name)
    else this.leave('other', `${view.name}: ${expr}`, place, 'all_columns', isSource ? view.source.table.name : of)
  }

  private metric(one: unknown, view: View): void {
    const expr = filled(get(one, 'expr')) ?? ''
    const star = has(one, 'name') ? null : starIn(expr)
    if (star !== null) { if (small(star) === 'source') view.passes.numbers = true; this.star(star, expr, 'measures', view); return }
    const name = filled(get(one, 'name')) ?? (expr === '' ? '?' : nameFrom(expr))
    const place = view.place(`measures.${name}`)
    this.model.left.push(...unknownIn(one, MEASURE, place))
    add(view.metrics, name, { name, place, expr, sql: lazy(expr, DATABRICKS), group: one, view })
  }

  /** A field of a joined table says something about the column of that table. */
  private finish(field: RowField, view: View): void {
    let { table, why } = view.source
    try { const behind = columnBehind(field); const member = behind && this.members.get(behind.column.table); if (member) ({ table, why } = member) } catch (error) { if (!(error instanceof Untold)) throw error }
    if (why) this.leave('field', `${view.name}.${field.name}`, field.place, why.why.code, why.why.name, field.expr)
    else addField(table, field, this.model.left)
  }

  private links(joined: readonly { member: Member; group: unknown; at: string }[], view: View): void {
    const made = joined.flatMap(({ member, group, at }): { link: TheirLink; ends: string }[] => {
      const name = member.path.join('.')
      const place = { ...member.table.place, at }
      const said = filled(get(group, 'on'))
      const stays = (code: WhyCode, more?: string): [] => { this.leave('link', name, place, code, more, said); return [] }
      const why = member.why ?? member.up!.why
      if (why) return stays(why.why.code, why.why.name)
      const using = textsOf(get(group, 'using'))
      let pairs: { own: string; other: string; of: Member }[]
      try {
        pairs = using.length > 0 ? using.map((column) => ({ own: member.spell(column), other: member.up!.spell(column), of: member.up! })) : this.equals(said, member, view)
      } catch (error) { if (!(error instanceof Untold)) throw error; return stays(error.why.code, error.why.name) }
      const [first] = pairs
      if (!first || pairs.some(({ of }) => of !== first.of)) return stays('link_by_formula')
      if (first.of === member.up) member.keys = pairs.map((one) => one.own)
      const [own, other] = [{ table: member.table.id, columns: pairs.map((one) => one.own) }, { table: first.of.table.id, columns: pairs.map((one) => one.other) }]
      const [from, to] = member.isMany ? [own, other] : [other, own]
      return [{ link: { name: member.path.at(-1)!, place, from, to, many: 'from' }, ends: JSON.stringify([from, to].map((end) => this.members.get(end.table)!.table.lies)) }]
    })
    this.model.links.push(...withRoles(made))
  }
  /** The columns that have to be equal. Without the name of a table, a column is one of the table that is joined. */
  private equals(on: string | undefined, member: Member, view: View): { own: string; other: string; of: Member }[] {
    if (on === undefined) throw new Untold('not_readable', 'nothing says which columns belong together')
    const parts: Sql[] = []
    const into = (sql: Sql): void => { if (sql.is === 'logic' && sql.op === 'and') { into(sql.left); into(sql.right) } else parts.push(sql) }
    into(lazy(on, DATABRICKS)())
    return parts.map((part) => {
      if (part.is !== 'compare' || part.op !== '==' || part.left.is !== 'name' || part.right.is !== 'name') throw new Untold('link_by_formula')
      const sides = [part.left, part.right].map((side) => this.placed((side as Extract<Sql, { is: 'name' }>).parts.map(({ text }) => text), member, view))
      const [left, right] = sides as [(typeof sides)[number], (typeof sides)[number]]
      // `o_custkey = c_custkey`: only who knows the tables knows which column is in which one
      if (left.isBare && right.isBare && small(left.column) !== small(right.column)) throw new Untold('not_readable', 'nothing says in which table each column is')
      const other = left.of === member && !(left.isBare && right.isBare) ? right : left
      const own = other === right ? left : right
      const of = left.isBare && right.isBare ? member.up! : other.of
      if (own.of !== member || of === member) throw new Untold('link_by_formula')
      return { own: member.spell(own.column), other: of.spell(other.column), of }
    })
  }
  private placed(parts: readonly string[], member: Member, view: View): { of: Member; column: string; isBare: boolean } {
    const [column, before] = [parts.at(-1)!, parts.slice(0, -1).map(small)]
    if (before.length === 0) return { of: member, column, isBare: true }
    // a table around this one can be named by its own name alone
    if (before.length === 1) for (let one: Member | null = member; one; one = one.up) if (one.path.length > 0 && small(one.path.at(-1)!) === before[0]) return { of: one, column, isBare: false }
    const { of, rest } = this.inside(parts, view)
    if (rest.length !== 1) throw new Untold('link_by_formula')
    if (of !== view.source || !view.base) return { of, column: rest[0]!, isBare: false }
    const behind = columnBehind({ sql: () => ({ is: 'name', parts: [{ text: 'source' }, { text: column }] }), names: this.namesIn(view, 0) })
    if (behind?.column.table !== of.table.id) throw new Untold('link_by_formula')
    return { of, column: behind.column.field, isBare: false }
  }

  private number(metric: Metric, filter: string | undefined): void {
    const { name, place, group, expr } = metric
    const windows = listOf(get(group, 'window')).map((window) => ` over ${filled(get(window, 'order')) ?? '?'}: ${filled(get(window, 'range')) ?? '?'}${has(window, 'offset') ? `, ${filled(get(window, 'offset'))}` : ''}`)
    const format = get(group, 'format')
    const kind = small(filled(get(format, 'type')) ?? '')
    const unit = kind === 'currency' ? filled(get(format, 'currency_code')) : kind === 'byte' ? 'bytes' : undefined
    this.model.numbers.push({
      name, place, said: `${expr}${windows.join(',')}${filter === undefined ? '' : ` where ${filter}`}`, ...saidIn(group), ...pair('unit', unit),
      translate: (columns, notes) => {
        const made = this.translated(metric, columns, notes)
        if (kind === 'percentage') notes.add('percent')
        return { formula: made.formula, day: this.dayOf(made, metric.view, columns, notes) }
      },
    })
  }

  private translated(metric: Metric, columns: Columns, notes: Notes): Translated {
    return this.nested.of(metric, metric.name, columns, notes, (own) => {
      const { view, group } = metric
      const { source } = view
      if (source.why) throw source.why
      for (const window of listOf(get(group, 'window'))) {
        const range = small(filled(get(window, 'range')) ?? '')
        throw new Untold(has(window, 'offset') && range !== 'all' ? 'over_time' : range === 'current' ? 'not_over_days' : range === 'all' ? 'share_of_all' : 'over_time')
      }
      if (has(group, 'partition')) throw new Untold(has(get(group, 'partition'), 'exclude') ? 'share_of_all' : 'by_group')
      const formula = new Formula(source.table.id, this.namesIn(view, Infinity, columns, own), columns, own, 'databricks')
      const filters: Expr[] = []
      for (const one of downFrom(view)) if (one.filter) filters.push(new Formula(source.table.id, this.namesIn(one, Infinity), columns, own, 'databricks').condition(one.filter()))
      const said = formula.outside(metric.sql(), filters.length === 0 ? YES : all(...filters))
      return { formula: withCondition(said, this.ownRows(said, source, columns, own)), day: null }
    })
  }

  /**
   * What makes a formula count the same rows when it stands at its own table, without the view around it. A row of a table that is joined as `one_to_many`
   * counts when it has a partner in the table above it.
   */
  private ownRows(formula: Expr, source: Member, columns: Columns, notes: Notes): Expr {
    const when: Expr[] = []
    for (const id of tablesOf(formula)) {
      const member = this.members.get(id)
      if (!member || id === source.table.id) continue
      const both = (other: string) => new Untold('several_tables', `${other}, ${member.path.join('.')}`)
      const keysOf = (one: Member): ColumnName[] => { if (one.keys.length === 0) throw new Untold('link_by_formula'); return one.keys.map((field) => ({ table: one.table.id, field })) }
      for (let one: Member | null = member; one && one.path.length > 0; one = one.up) {
        if (!one.isMany) throw both(source.table.name)
        // whether the order of a line has a customer is no question for the lines
        if (one !== member && keysOf(one).some((key) => columns.canBeMissing(key))) throw both(one.path.join('.'))
      }
      // each of its rows stands there once for each row of the tables below it
      if (member.joins.size > 0 && !countsOnce(formula)) throw new Untold('counts_twice', member.table.name)
      notes.add('only_joined', `${member.table.name} → ${member.up!.table.name}`)
      when.push(new Rows({ find: () => { throw new Untold('not_readable') } }, columns, notes, 'databricks').there(keysOf(member)))
    }
    return when.length === 0 ? YES : all(...when)
  }

  /** No view says by which day its numbers count. The only day among its fields is the one. */
  private dayOf({ formula }: Translated, view: View, columns: Columns, notes: Notes): ColumnName | null {
    const ids = tablesOf(formula)
    const own = view.source.table.id
    if (ids.length !== 1 || ids[0] !== own) return null
    view.days ??= [...new Map(downFrom(view).flatMap(({ fields }) => [...fields.values()].flat()).flatMap((field) => { const day = dayBehind(field); return day && day.column.table === own ? [[day.column.field, { column: day.column, isDay: day.isCut || field.isDay }] as const] : [] })).values()]
    const day = onlyDay(view.days.flatMap(({ column, isDay }) => (isDay || columns.kindOf(column) !== undefined ? [column] : [])), columns, notes)
    if (day && columns.kindOf(day) === undefined) columns.learn(day, 'date')
    return day
  }

  /** A name is a field of the view, and then a column. In a formula around sums, it is another number. */
  private namesIn(view: View, order: number, columns?: Columns, notes?: Notes): Names<Sql> {
    return {
      find: (parts, isInRow) => {
        const own = (one: View, name: string, before: number): Found<Sql> | null => {
          const metrics = isInRow ? [] : (one.metrics.get(small(name)) ?? [])
          const fields = (one.fields.get(small(name)) ?? []).filter((field) => field.order < before)
          if (metrics.length > 1 || new Set(fields.map(({ expr }) => expr)).size > 1) throw new Untold('twice', name)
          if (metrics[0]) { if (!columns || !notes) throw new Untold('by_group'); return { is: 'number', formula: this.translated(metrics[0], columns, notes).formula } }
          return fields[0] ? madeBy(fields[0]) : null
        }
        // whoever asks a view sees its fields and its numbers, and not the columns behind them
        const ofSource = (one: View, name: string): Found<Sql> => {
          if (!one.base) return this.column([name], one)
          const found = own(one.base, name, Infinity)
          if (found) return found
          if (!one.base.passes.fields && (isInRow || !one.base.passes.numbers)) throw new Untold('not_in_file', `${one.base.name}.${name}`)
          return ofSource(one.base, name)
        }
        const [first, second] = parts as [string, string?]
        if (second !== undefined) return parts.length === 2 && small(first) === 'source' ? ofSource(view, second) : this.column(parts, view)
        const found = own(view, first, order)
        if (!found && view.parameters.has(small(first))) throw new Untold('parameter', first)
        return found ?? ofSource(view, first)
      },
    }
  }
  private column(parts: readonly string[], view: View): Found<Sql> {
    const { of, rest } = this.inside(parts, view)
    if (rest.length !== 1) throw new Untold('not_in_file', parts.join('.'))
    if (of.joins.has(small(rest[0]!))) throw new Untold('not_readable', `"${parts.join('.')}" is a whole table`)
    if (of.why) throw of.why
    return { is: 'column', column: { table: of.table.id, field: of.spell(rest[0]!) } }
  }
  /** The table to which the names lead, and what is left of them: a column, or a part of one. */
  private inside(parts: readonly string[], view: View): { of: Member; rest: readonly string[] } {
    let of = view.source
    let at = parts.length > 1 && small(parts[0]!) === 'source' ? 1 : 0
    if (at === 0) for (let next = of.joins.get(small(parts[0]!)); next && at < parts.length - 1; next = of.joins.get(small(parts[at]!))) { of = next; at++ }
    return { of, rest: parts.slice(at) }
  }
}

/** The view and all that it stands on. */
function downFrom(view: View): View[] {
  const views = [view]
  for (let one = view.base; one; one = one.base) views.push(one)
  return views
}

/** The table of `a.b.c` or `select * from a.b.c`. */
const liesIn = (source: string): Lies | null => wholeTable(/^\s*(?:select|with|\()/i.test(source) ? source : `select * from ${source}`)
/** `main.sales.orders` and a view that its file calls `orders`, or `sales.orders`. */
function isSame(lies: Lies, name: string): boolean {
  const own = [lies.name, lies.schema, lies.database].filter((part) => part !== undefined).map(small)
  const other = name.split('.').reverse().map(small)
  return own.slice(0, other.length).every((part, at) => part === other[at])
}

/** The smallest, the largest and how many different ones: a row that stands there twice changes none of them. */
function countsOnce(formula: Expr): boolean {
  switch (formula.kind) {
    case 'minus': return countsOnce(formula.of)
    case 'math': return countsOnce(formula.left) && countsOnce(formula.right)
    case 'call': return formula.name === 'min' || formula.name === 'max' || formula.name === 'count_different'
    default: return true
  }
}

/** The column whose day a field is, also when the field is only its month. */
function dayBehind(field: RowField): { column: ColumnName; isCut: boolean } | null {
  try {
    const sql = field.sql()
    const inside = sql.is === 'call' && sql.name === 'date_trunc' && sql.args[1] ? sql.args[1] : null
    const behind = columnBehind(inside ? { sql: () => inside, names: field.names } : field)
    return behind && { column: behind.column, isCut: inside !== null || behind.isDay }
  } catch (error) { if (error instanceof Untold) return null; throw error }
}
