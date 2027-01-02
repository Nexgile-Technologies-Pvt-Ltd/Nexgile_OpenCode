/**
 * From the tree that the parser of a database makes of a query to the small one of this folder: what is read, how it is joined, which rows count, by what
 * they are grouped and what comes out. The parser itself stays outside of this package, so its tree comes in as JSON. Nothing is run here.
 */
import { Untold } from '../from-models/why.ts'
import type { Name, Sql } from '../from-models/sql/parse.ts'
import { calledBy, GIVEN_DAY, type Given, queriesIn, type Routine } from './routine.ts'

/** What the parser gives for one statement. */
export type Json = Readonly<Record<string, unknown>>

export interface Source {
  /** The name before the point of its columns. */
  alias: string | null
  of: { is: 'table'; name: Name[] } | { is: 'query'; query: Query } | { is: 'other'; why: Untold }
  join: 'first' | 'inner' | 'left' | 'each_with_each'
  on: Sql | null
  /** `using (a, b)`. */
  using?: string[]
}

export interface Output {
  name: string
  /** Null: this one cannot be read, and the others can. */
  of: Sql | null
  why?: Untold
}

export interface Query {
  sources: Source[]
  where: Sql | null
  /** Null: there is no "group by". */
  groups: Sql[] | null
  outputs: Output[]
  /** `select *` and `select o.*`, with the name before the point. */
  all: (string | null)[]
  /** It shows only some of its groups or rows, by what comes out. */
  having: boolean
  isDistinct: boolean
  isLimited: boolean
  /** Why nothing of it can be read. */
  refused: Untold | null
}

const MOST_LEVELS = 40
const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
/** The only name in an object, with what it holds: `{ "BinaryOp": { … } }`. A word alone is one without a content. */
function partOf(value: unknown): [string, unknown] {
  if (typeof value === 'string') return [value, null]
  const [only] = isJson(value) ? Object.entries(value) : []
  return only ?? ['', null]
}
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const no = (name: string): never => { throw new Untold('function', name) }

/** One part of a name, as it is written. */
function nameOf(value: unknown): Name {
  const inside = isJson(value) && isJson(value.Identifier) ? value.Identifier : value
  if (!isJson(inside) || typeof inside.value !== 'string') throw new Untold('not_readable', 'a name')
  return typeof inside.quote_style === 'string' ? { text: inside.value, isQuoted: true } : { text: inside.value }
}
/** BigQuery puts a whole name into one pair of quotes: `project.data.table`. */
const namesOf = (value: unknown): Name[] => listOf(value).map(nameOf).flatMap((name) => (name.isQuoted && name.text.includes('.') && listOf(value).length === 1 ? name.text.split('.').map((text) => ({ text, isQuoted: true as const })) : [name]))

/** The name of a type with its size, such as `decimal(18,2)`. */
function typeOf(value: unknown): string {
  const [name, size] = partOf(value)
  const plain = name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  if (plain === 'custom') return namesOf(listOf(size)[0]).map(({ text }) => text).join('.').toLowerCase()
  if (plain === 'timestamp' || plain === 'datetime') return listOf(size)[1] === 'Tz' || listOf(size)[1] === 'WithTimeZone' ? 'timestamptz' : plain
  const word = plain === 'character varying' || plain === 'char varying' ? 'varchar' : plain === 'double' || plain === 'double precision' ? plain : plain.replaceAll(' ', '')
  if (!isJson(size)) return word
  const [how, digits] = partOf(size)
  if (how === 'PrecisionAndScale') return `${word}(${listOf(digits).join(',')})`
  if (how === 'Precision') return `${word}(${String(digits)})`
  return how === 'IntegerLength' && isJson(digits) ? `${word}(${String(digits.length)})` : word
}

const OPERATORS: Readonly<Record<string, (left: Sql, right: Sql) => Sql>> = {
  Plus: (left, right) => ({ is: 'math', op: '+', left, right }), Minus: (left, right) => ({ is: 'math', op: '-', left, right }),
  Multiply: (left, right) => ({ is: 'math', op: '*', left, right }), Divide: (left, right) => ({ is: 'math', op: '/', left, right }),
  Modulo: (left, right) => ({ is: 'call', name: 'mod', args: [left, right] }),
  // `a div b`
  MyIntegerDivide: (left, right) => ({ is: 'call', name: 'div', args: [left, right] }),
  Eq: (left, right) => ({ is: 'compare', op: '==', left, right }), NotEq: (left, right) => ({ is: 'compare', op: '!=', left, right }),
  Lt: (left, right) => ({ is: 'compare', op: '<', left, right }), LtEq: (left, right) => ({ is: 'compare', op: '<=', left, right }),
  Gt: (left, right) => ({ is: 'compare', op: '>', left, right }), GtEq: (left, right) => ({ is: 'compare', op: '>=', left, right }),
  And: (left, right) => ({ is: 'logic', op: 'and', left, right }), Or: (left, right) => ({ is: 'logic', op: 'or', left, right }),
  StringConcat: (left, right) => ({ is: 'call', name: 'concat', args: [left, right] }),
  Spaceship: (left, right) => ({ is: 'same', left, right }),
}
/** The same function under the name that the reader of formulas knows. */
const SAME: Readonly<Record<string, string>> = { iif: 'iff', count_big: 'count', datetrunc: 'date_trunc', char_length: 'length', to_varchar: 'to_char', len: 'length', substr: 'substring', strftime: 'format_date', countif: 'count_if' }
const NOW: ReadonlySet<string> = new Set(['getdate', 'sysdatetime', 'now', 'current_timestamp', 'sysdate', 'localtimestamp'])
const today: Sql = { is: 'call', name: 'current_date', args: [] }

/** What stands around a query inside of a procedure: the values that are given with each call, and the tables that live only there, by their names in small letters. */
export interface Inside { given: Given; tables: ReadonlyMap<string, Query> }
const ALONE: Inside = { given: new Map(), tables: new Map() }
const isYes = (sql: Sql, value: boolean): boolean => sql.is === 'yes' && sql.value === value

class Reader {
  private level = 0
  constructor(private readonly given: Given) {}

  /** The value that is given with each call, when this is one. */
  private givenIn(value: unknown): 'day' | 'other' | null {
    let [name, of] = partOf(value)
    while (name === 'Nested' || (name === 'Cast' && isJson(of))) [name, of] = partOf(name === 'Cast' && isJson(of) ? of.expr : of)
    if (this.given.size === 0) return null
    const word = name === 'Identifier' && isJson(of) && of.quote_style == null ? String(of.value) : name === 'Value' && isJson(of) && partOf(of.value)[0] === 'Placeholder' ? String(partOf(of.value)[1]) : null
    return word === null ? null : this.given.get(word.toLowerCase()) ?? null
  }

  /** One step further inside. A tree of thousands of steps is no formula that a person reads. */
  private deeper<Value>(read: () => Value): Value {
    if (this.level >= MOST_LEVELS * 8) throw new Untold('too_large')
    this.level++
    try { return read() } finally { this.level-- }
  }

  expr(value: unknown): Sql { return this.deeper(() => this.one(...partOf(value))) }

  private one(name: string, of: unknown): Sql {
    const at = isJson(of) ? of : {}
    const negated = (sql: Sql): Sql => (at.negated === true ? { is: 'not', of: sql } : sql)
    switch (name) {
      case 'Identifier': { const word = nameOf(of); const given = this.givenIn({ [name]: of }); if (given === 'day') return { is: 'day', text: GIVEN_DAY }; if (given === 'other' || /^[@:$]/.test(word.text)) throw new Untold('parameter', word.text); return { is: 'name', parts: [word] } }
      case 'CompoundIdentifier': return { is: 'name', parts: listOf(of).map(nameOf) }
      case 'Nested': return this.expr(of)
      case 'Value': if (this.givenIn({ [name]: of }) === 'day') return { is: 'day', text: GIVEN_DAY }; return this.value(at.value)
      case 'TypedString': {
        const inside = this.value(isJson(at.value) ? at.value.value : at.value)
        const type = typeOf(at.data_type)
        if (inside.is !== 'text' || !/^(?:date|timestamp|datetime)/.test(type)) return no(type)
        return { is: 'day', text: inside.text }
      }
      case 'BinaryOp': {
        const [op] = partOf(at.op)
        const write = Object.hasOwn(OPERATORS, op) ? OPERATORS[op]! : no(op)
        const left = this.expr(at.left)
        // "@customer is null or …": without one it says nothing
        if (this.given.size > 0 && ((op === 'Or' && isYes(left, true)) || (op === 'And' && isYes(left, false)))) return left
        return write(left, this.expr(at.right))
      }
      case 'UnaryOp': {
        const [op] = partOf(at.op)
        if (op === 'Plus') return this.expr(at.expr)
        if (op !== 'Minus' && op !== 'Not') return no(op)
        return { is: op === 'Minus' ? 'minus' : 'not', of: this.expr(at.expr) }
      }
      // what nobody has given is missing: so the number of everybody is asked for, and not the one of a customer
      case 'IsNull': return this.givenIn(of) ? { is: 'yes', value: true } : { is: 'missing', of: this.expr(of) }
      case 'IsNotNull': return this.givenIn(of) ? { is: 'yes', value: false } : { is: 'not', of: { is: 'missing', of: this.expr(of) } }
      case 'IsTrue': return { is: 'truth', of: this.expr(of), value: true }
      case 'IsFalse': return { is: 'truth', of: this.expr(of), value: false }
      case 'IsNotTrue': return { is: 'not', of: { is: 'truth', of: this.expr(of), value: true } }
      case 'IsNotFalse': return { is: 'not', of: { is: 'truth', of: this.expr(of), value: false } }
      case 'IsDistinctFrom': case 'IsNotDistinctFrom': {
        const [left, right] = listOf(of)
        const same: Sql = { is: 'same', left: this.expr(left), right: this.expr(right) }
        return name === 'IsDistinctFrom' ? { is: 'not', of: same } : same
      }
      case 'Between': return negated({ is: 'between', of: this.expr(at.expr), low: this.expr(at.low), high: this.expr(at.high) })
      case 'InList': return negated({ is: 'in', of: this.expr(at.expr), list: listOf(at.list).map((one) => this.expr(one)) })
      case 'In': {
        const [how, list] = partOf(at.target)
        if (how !== 'List') throw new Untold('query_inside')
        return negated({ is: 'in', of: this.expr(at.expr), list: listOf(list).map((one) => this.expr(one)) })
      }
      // state = any (array['A', 'C']), as PostgreSQL writes an "in" back
      case 'AnyOp': case 'AllOp': {
        const [op] = partOf(at.compare_op)
        let inside = partOf(at.right)
        while (inside[0] === 'Nested' || inside[0] === 'Cast') inside = partOf(inside[0] === 'Cast' && isJson(inside[1]) ? inside[1].expr : inside[1])
        if (inside[0] === 'Subquery') throw new Untold('query_inside')
        if (inside[0] !== 'Array' || !isJson(inside[1]) || (name === 'AnyOp' ? op !== 'Eq' : op !== 'NotEq')) return no(name === 'AnyOp' ? 'any' : 'all')
        const is: Sql = { is: 'in', of: this.expr(at.left), list: listOf(inside[1].elem).map((one) => this.expr(one)) }
        return name === 'AnyOp' ? is : { is: 'not', of: is }
      }
      case 'Like': if (at.escape_char != null) return no('like … escape'); return negated({ is: 'like', of: this.expr(at.expr), pattern: this.expr(at.pattern) })
      case 'ILike': throw new Untold('any_case')
      case 'Case': {
        const operand = at.operand == null ? null : this.expr(at.operand)
        const when = listOf(at.conditions).map((one) => {
          const part = isJson(one) ? one : {}
          const on = this.expr(part.condition)
          return { on: operand === null ? on : ({ is: 'compare', op: '==', left: operand, right: on } as Sql), then: this.expr(part.result) }
        })
        return { is: 'case', when, otherwise: at.else_result == null ? { is: 'nothing' } : this.expr(at.else_result) }
      }
      case 'Cast': return this.cast(at.expr, typeOf(at.data_type))
      case 'Convert': {
        const type = typeOf(at.data_type)
        if (listOf(at.styles).length > 0 && /char/.test(type)) return { is: 'call', name: 'convert', args: [{ is: 'text', text: type }, this.expr(at.expr), ...listOf(at.styles).map((one) => this.expr(one))] }
        return this.cast(at.expr, type)
      }
      case 'Extract': return { is: 'call', name: 'extract', args: [{ is: 'text', text: partOf(at.field)[0].toLowerCase() }, this.expr(at.expr)] }
      case 'Interval': {
        const [inside, unit] = [this.expr(at.value), at.leading_field == null ? '' : partOf(at.leading_field)[0]]
        const [, size, word] = /^\s*(\d{1,5})\s*([a-z]*)\s*$/i.exec(inside.is === 'text' || inside.is === 'number' ? inside.text : '') ?? []
        const by = (unit || word || '').toLowerCase().replace(/s$/, '')
        if (size === undefined || (by !== 'day' && by !== 'week')) return no('interval')
        return { is: 'call', name: 'interval', args: [{ is: 'number', text: String(Number(size) * (by === 'week' ? 7 : 1)) }] }
      }
      // a time of one zone is another day in the next one
      case 'AtTimeZone': throw new Untold('time_of_day')
      case 'Substring': return { is: 'call', name: 'substring', args: [this.expr(at.expr), ...[at.substring_from, at.substring_for].filter((one) => one != null).map((one) => this.expr(one))] }
      case 'Trim': return no('trim')
      case 'Ceil': case 'Floor': return { is: 'call', name: name.toLowerCase(), args: [this.expr(at.expr)] }
      case 'Subquery': case 'Exists': case 'InSubquery': throw new Untold('query_inside')
      case 'Function': return this.called(at)
      default: return no(name === '' ? 'this part' : name)
    }
  }

  private value(value: unknown): Sql {
    const [kind, of] = partOf(value)
    if (kind === 'Number') return { is: 'number', text: String(listOf(of)[0]) }
    if (kind === 'Boolean') return { is: 'yes', value: of === true }
    if (kind === 'Null') return { is: 'nothing' }
    if (kind === 'Placeholder') throw new Untold('parameter', String(of))
    if (/String/.test(kind) && typeof of === 'string') return { is: 'text', text: of }
    return no(kind)
  }

  /** A fixed value with a type is that value: PostgreSQL writes `'X'::text` and `(1)::numeric` into every view. */
  private cast(value: unknown, type: string): Sql {
    const of = this.expr(value)
    if (type === 'date' && of.is === 'call' && of.args.length === 0 && (NOW.has(of.name) || of.name === 'current_date')) return today
    if (of.is === 'text' && /^(?:date|timestamp|datetime)/.test(type)) return { is: 'day', text: of.text }
    if (of.is === 'text' && /^(?:n?varchar|n?char|bpchar|text|string|name)$/.test(type)) return of
    if (of.is === 'number' && (/^(?:float|double|real|decimal$|numeric$|number$)/.test(type) || (/int/.test(type) && /^\d+$/.test(of.text)) || /^(?:decimal|numeric|number)\(/.test(type))) return of
    if (of.is === 'yes' && /^bool/.test(type)) return of
    if (of.is === 'nothing') return of
    return { is: 'cast', of, type }
  }

  private called(at: Json): Sql {
    const names = namesOf(at.name)
    const name = names.map(({ text }) => text).join('.').toLowerCase()
    if (at.over != null) throw new Untold('over_rows')
    const [among, second] = listOf(at.within_group)
    // percentile_cont(0.9) within group (order by amount): the value stands behind the share
    const order = among === undefined ? null : /^percentile_(?:cont|disc)$/.test(name) && !second && isJson(among) && isJson(among.options) && [null, 'Asc', 'Desc'].includes((among.options.sort ?? null) as null) ? { of: among.expr, isDown: among.options.sort === 'Desc' } : undefined
    if (order === undefined) throw new Untold(/listagg|string_agg|group_concat/.test(name) ? 'list' : 'function', name)
    const [how, inside] = partOf(at.args)
    if (how === 'Subquery') throw new Untold('query_inside')
    const list = isJson(inside) ? inside : {}
    if (listOf(list.clauses).length > 0) throw new Untold('over_rows')
    const args = listOf(list.args).map((one): Sql => {
      const [kind, arg] = partOf(one)
      const [form, expr] = partOf(kind === 'Named' && isJson(arg) ? arg.arg : arg)
      if (form === 'Wildcard') return { is: 'star' }
      if (form === 'QualifiedWildcard') return { is: 'star', of: namesOf(expr).map(({ text }) => text).join('.') }
      return this.expr(expr)
    })
    if (order) args.push(this.expr(order.of), ...(order.isDown ? [{ is: 'yes', value: true } as const] : []))
    const only = at.filter == null ? undefined : this.expr(at.filter)
    const plain = Object.hasOwn(SAME, name) ? SAME[name]! : name
    if (args.length === 0 && name === 'today') return today
    // the day of this moment, cut to its month, is asked with a day
    if ((plain === 'isnull' || plain === 'coalesce' || plain === 'nvl' || plain === 'ifnull') && args.length >= 2) return args.slice(0, -1).reduceRight((rest, one) => ({ is: 'call', name: 'coalesce', args: [one, rest] }), args.at(-1)!)
    if (plain === 'getdate' || plain === 'sysdatetime') return { is: 'call', name: 'current_timestamp', args: [] }
    return { is: 'call', name: plain, args, ...(list.duplicate_treatment === 'Distinct' ? { isDistinct: true as const } : {}), ...(only ? { only } : {}) }
  }

  query(value: unknown, around: ReadonlyMap<string, Query>): Query {
    return this.deeper(() => {
      const at = isJson(value) ? value : {}
      const known = new Map(around)
      if (isJson(at.with)) {
        for (const one of listOf(at.with.cte_tables)) {
          if (!isJson(one) || !isJson(one.alias)) continue
          const name = nameOf(one.alias.name).text
          const inside = at.with.recursive === true && JSON.stringify(one.query).includes(`"value":${JSON.stringify(name)}`) ? refusal(new Untold('circle', name)) : this.query(one.query, known)
          known.set(name.toLowerCase(), renamed(inside, listOf(one.alias.columns)))
        }
      }
      const [kind, body] = partOf(at.body)
      if (kind === 'Query') return this.query(body, known)
      if (kind !== 'Select' || !isJson(body)) return refusal(new Untold('made_table'))
      const isLimited = (at.limit_clause != null && !isAll(at.limit_clause)) || at.fetch != null || body.top != null
      try { return { ...this.select(body, known), isLimited } } catch (error) { if (error instanceof Untold) return refusal(error); throw error }
    })
  }

  private select(at: Json, known: ReadonlyMap<string, Query>): Omit<Query, 'isLimited'> {
    if (at.qualify != null) throw new Untold('over_rows')
    if (at.distinct != null && at.distinct !== 'Distinct' && partOf(at.distinct)[0] !== 'All') throw new Untold('over_rows')
    for (const part of ['lateral_views', 'connect_by', 'prewhere', 'cluster_by', 'distribute_by']) if (Array.isArray(at[part]) ? (at[part] as unknown[]).length > 0 : at[part] != null) throw new Untold('function', part.replace('_', ' '))
    const sources = listOf(at.from).flatMap((one, index) => this.joined(one, known, index === 0 ? 'first' : 'each_with_each'))
    const outputs: Output[] = []
    const all: (string | null)[] = []
    for (const one of listOf(at.projection)) {
      const [kind, of] = partOf(one)
      if (kind === 'Wildcard') { all.push(null); continue }
      if (kind === 'QualifiedWildcard') { all.push(namesOf(partOf(listOf(of)[0])[1]).at(-1)?.text ?? null); continue }
      const [expr, alias] = kind === 'ExprWithAlias' && isJson(of) ? [of.expr, nameOf(of.alias).text] : [of, null]
      const [form, inside] = partOf(expr)
      // select @total = sum(a): the variable that takes it
      const name = (alias?.startsWith('@') ? calledBy(alias) : alias) ?? (form === 'Identifier' ? nameOf(inside).text : form === 'CompoundIdentifier' ? nameOf(listOf(inside).at(-1)).text : form === 'Function' && isJson(inside) ? namesOf(inside.name).at(-1)!.text.toLowerCase() : `column ${outputs.length + 1}`)
      try { outputs.push({ name, of: this.expr(expr) }) } catch (error) { if (!(error instanceof Untold)) throw error; outputs.push({ name, of: null, why: error }) }
    }
    return { sources, where: at.selection == null ? null : this.expr(at.selection), groups: this.groups(at.group_by, outputs), outputs, all, having: at.having != null, isDistinct: at.distinct === 'Distinct', refused: null }
  }

  private groups(value: unknown, outputs: readonly Output[]): Sql[] | null {
    const [kind, of] = partOf(value)
    // "group by all": everything that is not counted or added up
    if (kind === 'All') return outputs.flatMap(({ of: one }) => (one && !isOverRows(one) ? [one] : []))
    const [list, more] = listOf(of)
    if (listOf(more).length > 0) throw new Untold('by_group')
    const groups = listOf(list).map((one) => {
      const [form] = partOf(one)
      if (form === 'Rollup' || form === 'Cube' || form === 'GroupingSets') throw new Untold('by_group')
      const sql = this.expr(one)
      const at = sql.is === 'number' ? outputs[Number(sql.text) - 1] : undefined
      if (sql.is === 'number' && !at?.of) throw at?.why ?? new Untold('not_readable', `group by ${sql.text}`)
      return at?.of ?? sql
    })
    return groups.length > 0 ? groups : null
  }

  private joined(value: unknown, known: ReadonlyMap<string, Query>, first: Source['join']): Source[] {
    const at = isJson(value) ? value : {}
    const sources = this.relation(at.relation, known, first)
    for (const one of listOf(at.joins)) {
      if (!isJson(one)) continue
      const [how, by] = partOf(one.join_operator)
      const [kind, on] = partOf(by)
      const join = how === 'Join' || how === 'Inner' ? 'inner' : how === 'Left' || how === 'LeftOuter' ? 'left' : how === 'CrossJoin' ? 'each_with_each' : how === 'Right' || how === 'RightOuter' ? 'right' : null
      if (join === null || kind === 'Natural') throw new Untold('made_table')
      const condition = { on: kind === 'On' ? this.expr(on) : null, ...(kind === 'Using' ? { using: listOf(on).map((name) => namesOf(name).at(-1)!.text) } : {}) }
      const added = this.relation(one.relation, known, join === 'right' ? 'first' : join)
      if (join === 'right') {
        // a right join b is b left join a, as long as it is the first one
        if (sources.length !== 1 || first !== 'first' || added.length !== 1) throw new Untold('made_table')
        sources.unshift({ ...added[0]!, join: 'first' })
        sources[1] = { ...sources[1]!, join: 'left', ...condition }
        continue
      }
      // a left join (b join c on …) on …
      if (added.length > 1) {
        if (join === 'left') throw new Untold('made_table')
        sources.push(...added.slice(0, -1), { ...added.at(-1)!, on: both(added.at(-1)!.on, condition.on) })
      } else sources.push({ ...added[0]!, ...condition })
    }
    return sources
  }

  private relation(value: unknown, known: ReadonlyMap<string, Query>, join: Source['join']): Source[] {
    const [kind, of] = partOf(value)
    const at = isJson(of) ? of : {}
    const alias = isJson(at.alias) ? nameOf(at.alias.name).text : null
    const source = (one: Source['of']): Source[] => [{ alias, of: one, join, on: null }]
    if (kind === 'NestedJoin') {
      const inside = this.joined(at.table_with_joins, known, join)
      if (alias !== null) throw new Untold('made_table')
      return inside
    }
    if (kind === 'Derived') return at.lateral === true ? source({ is: 'other', why: new Untold('query_inside') }) : source({ is: 'query', query: renamed(this.query(at.subquery, known), isJson(at.alias) ? listOf(at.alias.columns) : []) })
    if (kind !== 'Table' || at.args != null) return source({ is: 'other', why: new Untold('made_table') })
    const name = namesOf(at.name)
    const made = name.length === 1 ? known.get(name[0]!.text.toLowerCase()) : undefined
    return made ? [{ alias: alias ?? name[0]!.text, of: { is: 'query', query: made }, join, on: null }] : source({ is: 'table', name })
  }
}

const both = (left: Sql | null, right: Sql | null): Sql | null => (left && right ? { is: 'logic', op: 'and', left, right } : (left ?? right))
const isAll = (clause: unknown): boolean => { const [, of] = partOf(clause); return isJson(of) && of.limit == null && of.offset == null }
export const refusal = (refused: Untold): Query => ({ sources: [], where: null, groups: null, outputs: [], all: [], having: false, isDistinct: false, isLimited: false, refused })

/** `with a (x, y) as (…)`: the names stand outside. */
function renamed(query: Query, columns: readonly unknown[]): Query {
  if (columns.length === 0 || query.refused) return query
  if (query.all.length > 0) return refusal(new Untold('not_readable', 'names for the columns of "*"'))
  const names = columns.map((one) => nameOf(isJson(one) && isJson(one.name) ? one.name : one).text)
  return { ...query, outputs: query.outputs.map((output, at) => ({ ...output, name: names[at] ?? output.name })) }
}

const OVER_ROWS = /^(?:sum|avg|average|count|min|max|median|stddev|variance|measure|agg|mean|try_sum|try_avg|sumif|listagg|string_agg|array_agg|group_concat|approx|percentile|any_value|first_value|last_value|quantile)(?:$|_)/
/** A function over many rows stands somewhere in it. */
export function isOverRows(sql: Sql): boolean {
  if (sql.is === 'call' && OVER_ROWS.test(sql.name)) return true
  return Object.values(sql).some((value) => (Array.isArray(value) ? value : [value]).some((one: unknown) => isJson(one) && ('is' in one ? isOverRows(one as unknown as Sql) : 'on' in one && 'then' in one ? isOverRows(one.on as Sql) || isOverRows(one.then as Sql) : false)))
}

/** The query of a statement: of a question, of `create view … as`, and of the text of a view alone. It is refused with the reason when there is none. */
export function queryIn(statement: unknown, { given, tables }: Inside = ALONE): Query {
  const [kind, of] = partOf(statement)
  const query = kind === 'Query' ? of : isJson(of) && (kind === 'CreateView' || kind === 'CreateTable') ? of.query : null
  if (query === null || query === undefined) return refusal(new Untold('not_readable', 'it is no query'))
  const reader = new Reader(given)
  const names = kind === 'CreateView' && isJson(of) ? listOf(of.columns) : []
  try { return renamed(reader.query(query, tables), names) } catch (error) { if (error instanceof Untold) return refusal(error); throw error }
}
const COUNTS = /\b(?:sum|count|count_big|avg|min|max|median|percentile_cont)\s*\(/i
/**
 * What a procedure counts, each query alone. `parse`: the tree of the database's parser, or null. Nothing of it is run. Empty: it counts nothing for anybody, as most procedures do.
 */
export function countedIn(routine: Routine, parse: (text: string) => unknown): Query[] {
  const { queries, given, changed, writes } = queriesIn(routine)
  const tables = new Map<string, Query>()
  // what it shows comes first, because people know it by that name, and what it writes is called as programmers call it
  const shown: Query[] = []
  const written: Query[] = []
  for (const one of queries) {
    const tree = parse(one.text)
    const read = tree === null ? refusal(new Untold('not_readable', 'a query of it')) : queryIn(tree, { given, tables })
    const query = one.names ? withNames(read, one.for === 'variables' ? one.names.map((name) => name && calledBy(name)) : one.names) : read
    const isCounting = COUNTS.test(one.text) || query.sources.some(({ of }) => of.is === 'query')
    if (one.fills !== null) tables.set(one.fills.toLowerCase(), changed.has(one.fills.toLowerCase()) ? refusal(new Untold('changed_table', one.fills)) : query)
    // what it writes is counted for somebody, and so is what it shows. What it looks up on the way while it changes tables is no number of the company, and neither is what is left of a table that it changes
    else if (isCounting && (one.for === 'table' || writes.size === 0 || (one.for === 'caller' && !isOver(query, writes)))) (one.for === 'table' ? written : shown).push(query)
  }
  const counted = [...shown, ...written]
  // one name for two things, such as the two halves of an "if": nobody can say which of them is meant
  const named = Map.groupBy(counted.flatMap((query) => query.outputs.map(({ name }) => ({ name: name.toLowerCase(), query }))), ({ name }) => name)
  const isTwice = (name: string) => new Set(named.get(name.toLowerCase())!.map(({ query }) => JSON.stringify(query))).size > 1
  const once = new Map(counted.map((query) => [JSON.stringify(query), query]))
  return [...once.values()].map((query) => ({ ...query, outputs: query.outputs.map((output) => (output.of && isOverRows(output.of) && isTwice(output.name) ? { name: output.name, of: null, why: new Untold('twice', output.name) } : output)) }))
}

const isOver = ({ sources }: Query, tables: ReadonlySet<string>): boolean => sources.some(({ of }) => (of.is === 'table' ? tables.has(of.name.at(-1)!.text.toLowerCase()) : of.is === 'query' && isOver(of.query, tables)))

/** The same query with other names for its columns. Null: this one keeps its own. */
function withNames(query: Query, names: readonly (string | null)[]): Query {
  if (query.refused || query.all.length > 0 || names.length !== query.outputs.length) return query
  return { ...query, outputs: query.outputs.map((output, at) => ({ ...output, name: names[at] ?? output.name })) }
}
