/**
 * Writes the query of a question for one database (DAT-5, docs/agents/questions.md), from the tree that `checkQuestion` of `@nexgile/agent-spec/asked` gives.
 * No word of the model stands in it: the tables and columns are those of the map, texts go beside the query, and days and numbers are put together from
 * their digits.
 *
 * It has two parts, one in the other. The inner one takes the rows that the person may see and that the question asks for, and works out what each of
 * them has. The outer one makes the lines of the answer. So no text has two places, and every database groups by a column with a name.
 */
import { type CheckedKey, type CheckedQuestion, type CheckedTable, exprChangedFrom, placesOfLevel } from '@nexgile/agent-spec/asked'
import type { Expr } from '@nexgile/agent-spec/expr'
import { columnsIn } from '@nexgile/agent-spec/meanings'
import { aroundPlaces, ofLines } from './around-places.ts'
import { daysLeft } from './days-left.ts'
import { hiddenIn } from './hidden.ts'
import { bare, functionOf, isChangedAmount, isNumber, keyRead, lastOf, nameOf, numberRead, readFormula, type FunctionKind, type ReadFormula, wholeIn } from './read.ts'
import type { QuestionSql } from './sql.ts'
import { NotWritten, type Portion, RowsWriter, type AskedRows, type Asking } from './write.ts'

export interface QuestionTable extends AskedRows {
  /** Which rows the person sees, with the names of the table alone. Null: every row. */
  seen: Expr | null
}

export interface WrittenQuestion {
  /** Texts of the query, and between them the number of a value, counted from 0. */
  parts: Array<string | number>
  values: string[]
  /** The names of the columns that come back. */
  names: string[]
  /** With `among`, or behind a portion: the query as somebody may read it, and the values that go with it. What stands in the rows of a source is in neither: of its keys only how many there are. */
  shown?: { parts: Array<string | number>; values: string[] }
  /** A line of the answer, one value for each column of the question. Null: there is none. */
  read(cells: ReadonlyArray<string | null>): Array<string | null>
  /**
   * It is in the order of a column, so that an index of the company gives the first rows at once. `isWhole`: no row was left out. Else those without a value in this column
   * are missing, and when fewer lines come than the answer may have, somebody has to ask again with `isPlain`. `isOne`: the largest or the smallest value of all rows, as the
   * first row has it. Without a row no line comes, and the answer is one with nothing in it.
   */
  early?: { isWhole: boolean; isOne?: true }
  /** The columns (`t0.placed_at`) with a time without a zone that was put by another clock. When nobody said by which clock the source writes, the answer has to say what was taken (`sayWithoutZone`). */
  withoutZone: string[]
  /** Where a line stands among the others of a part, for the portion that comes behind it. It holds values of the source. */
  mark(cells: ReadonlyArray<string | null>): Array<string | null>
}

const MARK = '\u0001'

export function writeQuestion(sql: QuestionSql, question: CheckedQuestion, tables: ReadonlyMap<string, QuestionTable>, asking: Asking, { isPlain = true }: { /** False: in the order of an index, where there can be one. See `early`. */ isPlain?: boolean } = {}): WrittenQuestion {
  const { refused } = hiddenIn(question, tables)
  if (refused !== null) throw new NotWritten(refused)
  // where a value stands is only known when the whole query is there
  const marked: QuestionSql = { ...sql, place: (at) => `${MARK}${at - 1}${MARK}` }
  const values: string[] = []
  const chosen = question.chosen ?? []
  const whereOf = (path: string): Expr | null => chosen.find((one) => one.tables.some(({ as }) => path.startsWith(`${as}.`)))?.where ?? question.where
  const rows = new RowsWriter(marked, tables, { ...asking, daysOf: (path) => daysLeft(whereOf(path), path) }, values)
  const names = new Names()

  const keys = question.keys.map((key) => names.add(nameOf(key)))
  const keyAt = (at: number): string => keyOf(rows, question.keys[at]!, question.isPart === true)
  // What stands in a list and in no order of it can be put by the clock of the company when it is here. The lines of a part are put together afterwards, so two of them may have the same time then
  const isLater = (at: number): boolean => (question.isPart || !question.isGrouped) && !question.order.some(({ by }) => 'key' in by && by.key === at)
  const later = question.keys.map((key, at) => (key.kind === 'field' && rows.isTime(key.field) && isLater(at) ? rows.minutesOfSource(key.field) : null))
  const inner = question.keys.map((_, at) => `${later[at]?.sql ?? keyAt(at)} as ${sql.quoted(keys[at]!)}`)
  const functions = new Functions(marked, rows, names, inner)

  const seen = (as: string): string[] => {
    const table = tables.get(as)!
    return table.seen === null ? [] : [new RowsWriter(marked, table, asking, values).condition(table.seen)]
  }
  const asks = question.columns.map((column) => ('key' in column.from ? null : functions.formula(column.from.formula)))
  const having = question.having === null ? null : functions.condition(question.having, true)
  const ofKey = (at: number, isDescending: boolean): Array<Outer & { isDescending: boolean }> => {
    const [key, own] = [question.keys[at]!, { sql: `r.${sql.quoted(keys[at]!)}`, mayBeEmpty: true, isDescending }]
    return sql.inOrder && ((key.kind === 'field' && rows.isText(key.field)) || (key.kind === 'level' && rows.isText(key.fields[0]!))) ? [{ ...own, sql: sql.inOrder(own.sql) }, own] : [own]
  }
  const order = question.order.flatMap(({ by: what, isDescending }) => ('key' in what ? ofKey(what.key, isDescending) : [{ ...functions.written(what.formula), isDescending }]))
  // what the answer shows of a time is worked out, and no index has it. Of very many rows the newest ones are there at once when the order is that of the column itself
  const [by, ...behindBy] = question.order
  const first = !isPlain && !question.isGrouped && !question.isPart && !asking.portion && by && 'key' in by.by ? question.keys[by.by.key]! : null
  // the last day of an order is such a row too, when the question asks for nothing else
  const [lone, ...others] = functions.all
  const outermost = !isPlain && question.isGrouped && !question.isPart && keys.length === 0 && having === null && others.length === 0 && lone?.column && (lone.kind === 'max' || lone.kind === 'min') ? { field: lone.column, isDescending: lone.kind === 'max', value: lone.value! } : null
  const firstBy = outermost ?? (first?.kind === 'field' || (first?.kind === 'part' && first.part === 'day') ? { field: first.field, isDescending: by!.isDescending } : null)
  const found = firstBy && rows.byIndex(firstBy.field, firstBy.isDescending, question.tables.find(({ as }) => firstBy.field.startsWith(`${as}.`))?.isOptional === true)
  const index = found && (found.isSame || behindBy.length === 0) ? found : null
  if (index) {
    const name = names.add('in_order')
    inner.push(`${index.sql} as ${sql.quoted(name)}`)
    order.splice(0, order.length - behindBy.length, { sql: `r.${sql.quoted(name)}`, mayBeEmpty: false, isDescending: firstBy!.isDescending })
  }
  const isOne = index !== null && outermost !== null
  if (isOne) lone!.sql = outermost.value
  if (inner.length === 0) inner.push(`1 as ${sql.quoted(names.add('line'))}`)

  const onOf = ({ as, on }: CheckedTable): string[] => [...on!.pairs.map(([own, other]) => rows.joined(own, other)), ...(on!.only ? [rows.condition(on!.only)] : []), ...seen(as)]
  const joined = (table: CheckedTable, others: readonly CheckedTable[] = []): string => {
    const own = [rows.from(table.as), ...others.map((one) => `join ${rows.from(one.as)} on ${onOf(one).join(' and ')}`)].join(' ')
    return `${table.isOptional ? 'left join' : 'join'} ${others.length > 0 ? `(${own})` : own} on ${onOf(table).join(' and ')}`
  }
  /** Those that stay away together are put together first. */
  const allJoined = (all: readonly CheckedTable[]): string[] => {
    const groups: CheckedTable[][] = []
    for (const table of all) if (table.isWith && table.isOptional && groups.length > 0) groups.at(-1)!.push(table); else groups.push([table])
    return groups.map(([first, ...others]) => joined(first!, others))
  }
  const [lead, ...joining] = question.tables as [CheckedTable, ...CheckedTable[]]
  const from = [`from ${rows.from(lead.as)}`, ...allJoined(joining)]
  // rows of other tables only say which rows count, so they never make two of one
  const choices = (): string[] => chosen.map(({ isNot, tables: [first, ...others], where }) => `${isNot ? 'not ' : ''}exists (select 1 from ${[rows.from(first!.as), ...allJoined(others)].join(' ')} where ${[...onOf(first!), ...(where ? [rows.condition(where)] : [])].join(' and ')})`)
  // each part is written when it stands there, because some systems count the places of the values from the left
  const conditions = [...seen(question.tables[0]!.as), ...(question.where ? [rows.condition(question.where)] : []), ...(index?.only ? [index.only] : []), ...choices()]
  // what stands in the rows of a source: the keys, and the row with which the portion before ended
  const beforeRows = values.length
  const among = asking.among ? { asked: [rows.among(asking.among)], shown: [rows.amongShown(asking.among)] } : null
  // by the names of the keys: how one of them is made can take thousands of letters, and here it stands up to three times
  const next = asking.portion?.behind ? { asked: behind(asking.portion.behind, (at) => `r.${sql.quoted(keys[at]!)}`, (at, value) => rows.valueOf(question.keys[at]!, value)), shown: '/* behind the rows that came before */' } : null
  const countOfRows = values.length - beforeRows

  // each column of the answer, and those of a formula that is worked out here
  const outer: string[] = []
  const back: string[] = []
  /** The lines say how often each value is there, and only those around some places are needed. A portion is asked line by line, and the lines of a part are put together afterwards. */
  const near = question.near && !asking.portion && !question.isPart && having === null && question.order.length === 0 && functions.all.every(({ kind }) => kind !== 'count_different') && question.near.places.every(({ many }) => asks[many]?.uses.functions.size === 1) ? question.near : null
  const place = (text: string, name: string): number => { const own = back.length; outer.push(`${text} as ${sql.quoted(name)}`); back.push(name); return own }
  const placed = new Map<number, number>()
  const readers = question.columns.map((column, at) => {
    const { from: source } = column
    if ('key' in source) {
      const key = question.keys[source.key]!
      const name = `r.${sql.quoted(keys[source.key]!)}`
      const value = near?.key === source.key ? ofLines('min', name) : name
      const own = placed.get(source.key) ?? place(isNumber(key, column) ? sql.written(value) : value, keys[source.key]!)
      placed.set(source.key, own)
      const shown = later[source.key]?.shown
      const byClock = (cell: string | null): string | null => (cell === null || !shown ? cell : String(shown(wholeIn(cell))))
      return (cells: ReadonlyArray<string | null>) => keyRead(key, column, byClock(cells[own] ?? null), question.isPart, sql.dayRead)
    }
    const { uses, read } = asks[at]!
    const isDivided = uses.isDivided || column.isChanged === true || isChangedAmount(source.formula, (id) => rows.isKept(id))
    return (cells: ReadonlyArray<string | null>) => numberRead(column, read((value) => cells[functionPlaces.get(value)!] ?? null), isDivided, question.isPart, sql.dayRead)
  })
  const functionPlaces = new Map<number, number>()
  for (const { uses } of asks.filter((one) => one !== null)) for (const at of uses.functions) if (!functionPlaces.has(at)) functionPlaces.set(at, place(sql.written(near ? ofLines(functions.all[at]!.kind, `r.${sql.quoted(functions.all[at]!.name)}`) : functions.all[at]!.sql), functions.all[at]!.name))

  const rowsWith = (only: readonly string[]): string[] => [`  select ${inner.join(', ')}`, ...from.map((line) => `  ${line}`), ...(only.length > 0 ? [`  where ${only.join('\n    and ')}`] : [])]
  const nameOfMany = (at: number): string => sql.quoted(functions.all[[...asks[at]!.uses.functions][0]!]!.name)
  const around = near && aroundPlaces({
    keys: keys.flatMap((name, at) => (at === near.key ? [] : [sql.quoted(name)])), value: sql.quoted(keys[near.key]!), functions: functions.all.map((one) => ({ ...one, name: sql.quoted(one.name) })),
    places: near.places.map(({ many, share }) => ({ many: nameOfMany(many), share })),
  }, (wanted) => sql.quoted(names.add(wanted)))
  const linesWith = (only: readonly string[], onlyNext: string | undefined): string[] => around ? [`select ${outer.join(', ')}`, ...around(rowsWith(only))] : [
    `select ${outer.join(', ')}`,
    'from (',
    ...rowsWith(only),
    ') r',
    ...(onlyNext === undefined ? [] : [`where ${onlyNext}`]),
    ...(question.isGrouped && keys.length > 0 ? [`group by ${keys.map((name) => `r.${sql.quoted(name)}`).join(', ')}`] : []),
    ...(having === null ? [] : [`having ${having}`]),
  ]
  // one line has no order
  const isMany = !question.isGrouped || keys.length > 0 || isOne
  const isPortion = asking.portion !== undefined
  const ordered = isPortion ? keys.map((name) => ({ sql: `r.${sql.quoted(name)}`, mayBeEmpty: true, isDescending: false })) : [...order, ...(isMany && question.isGrouped && !question.isPart ? keys.flatMap((_, at) => (at === near?.key ? [] : ofKey(at, false))) : [])].filter((one, at, all) => all.findIndex((other) => other.sql === one.sql) === at)
  const end: string[] = []
  if (isMany) {
    if (ordered.length > 0) end.push(`order by ${ordered.map((one) => `${one.mayBeEmpty ? `case when ${one.sql} is null then 1 else 0 end, ` : ''}${one.sql}${one.isDescending ? ' desc' : ''}`).join(', ')}`)
    // one more, so that somebody notices that there are others
    end.push(sql.limited(ordered.length > 0 ? '' : sql.anyOrder, isOne ? 1 : (asking.portion?.lines ?? question.limit) + 1).trim())
  }
  const partsWith = (which: 'asked' | 'shown'): Array<string | number> => [...linesWith([...conditions, ...(among?.[which] ?? [])], next?.[which]), ...end].join('\n').split(MARK).map((part, at) => (at % 2 === 0 ? part : Number(part)))
  return {
    parts: partsWith('asked'), values, names: back, read: (cells) => readers.map((read) => read(cells)),
    ...((among || next) && { shown: { parts: partsWith('shown').map((one) => (typeof one === 'number' && one >= beforeRows ? one - countOfRows : one)), values: values.toSpliced(beforeRows, countOfRows) } }),
    ...(index && { early: { isWhole: isOne || index.only === null, ...(isOne && { isOne }) } }),
    withoutZone: [...rows.withoutZone],
    mark: (cells) => keys.map((_, at) => { const own = placed.get(at); if (own === undefined) throw new Error('This key does not come back.'); return cells[own] ?? null }),
  }
}

/** What comes after a line in the order of its keys, in which nothing stands at the end. */
function behind(mark: NonNullable<Portion['behind']>, key: (at: number) => string, value: (at: number, cell: string) => string): string {
  const from = (at: number): string => {
    const [cell, isLast] = [mark[at]!, at === mark.length - 1]
    if (cell === null) return isLast ? '1 = 0' : `(${key(at)} is null and ${from(at + 1)})`
    const later = `${key(at)} > ${value(at, cell)} or ${key(at)} is null`
    return isLast ? `(${later})` : `(${later} or ${key(at)} = ${value(at, cell)} and ${from(at + 1)})`
  }
  return from(0)
}

/** Names that every database takes, each of them once. */
class Names {
  private readonly taken = new Set<string>()

  add(wanted: string): string {
    const base = wanted.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^[_0-9]+/, '').slice(0, 30) || 'value'
    let name = base
    for (let at = 2; this.taken.has(name); at++) name = `${base}_${at}`
    this.taken.add(name)
    return name
  }
}
function keyOf(rows: RowsWriter, key: CheckedKey, isPart: boolean): string {
  switch (key.kind) {
    case 'field': return isPart && rows.isText(key.field) ? rows.asItIs(key.field) : rows.isTime(key.field) ? rows.minutes(key.field) : rows.shown(key.field)
    case 'part': return rows.part(key.field, key.part)
    case 'number': return rows.number(key.expr)
    case 'level': {
      const value = (field: string): string => (isPart && rows.isText(field) ? rows.asItIs(field) : rows.shown(field))
      const { above, own } = placesOfLevel(key)
      return above.length === 0 ? value(own) : `case ${above.map(({ when, field }) => `when ${rows.condition(when)} then ${value(field)}`).join(' ')} else ${value(own)} end`
    }
    // only the number of the group: its name is a text that the model wrote
    default: return `case ${key.cases.map(({ when }, at) => `when ${rows.condition(when)} then ${at}`).join(' ')} else ${key.cases.length} end`
  }
}

interface Outer {
  sql: string
  mayBeEmpty: boolean
}

/** The column whose values have the same order as this: it alone, or the days from a fixed one to it. */
function aloneIn(expr: Expr): string | null {
  const own = expr.kind === 'call' && expr.name === 'days_between' && expr.args[0]!.kind === 'literal' ? expr.args[1]! : expr
  return own.kind === 'reference' ? (columnsIn(own)[0] ?? null) : null
}

/** The functions of the formulas, each of them once, with what it takes of each row. */
class Functions {
  /** `column`: it is about what stands in this one. `value`: what it takes of each row. */
  readonly all: Array<{ sql: string; name: string; mayBeEmpty: boolean; kind: FunctionKind; column: string | null; value: string | null }> = []
  private readonly known = new Map<string, number>()
  private readonly sql: QuestionSql
  private readonly rows: RowsWriter
  private readonly names: Names
  private readonly inner: string[]
  private readonly taken = new Map<string, string>()

  constructor(sql: QuestionSql, rows: RowsWriter, names: Names, inner: string[]) {
    this.sql = sql
    this.rows = rows
    this.names = names
    this.inner = inner
  }

  /** What one of them takes of each row, as a column of the inner query. */
  private value(name: string, key: unknown, write: () => string): string {
    const same = bare([name, key])
    const known = this.taken.get(same)
    if (known !== undefined) return known
    const own = this.names.add(name)
    this.inner.push(`${write()} as ${this.sql.quoted(own)}`)
    const made = `r.${this.sql.quoted(own)}`
    this.taken.set(same, made)
    return made
  }

  private add(kind: FunctionKind, of: Expr | undefined, when: Expr | undefined): number {
    const same = bare([kind, of, when])
    const before = this.known.get(same)
    if (before !== undefined) return before
    const name = of ? lastOf(columnsIn(of)[0] ?? 'value') : 'line'
    const only = (write: () => string): string => (when ? `case when ${this.rows.condition(when)} then ${write()} end` : write())
    const [text, mayBeEmpty, value = null] = ((): [string, boolean, string?] => {
      if (kind === 'count') return [this.sql.count(of || when ? this.value(name, [of, when], () => only(() => (of ? this.rows.number(of) : '1'))) : '*'), false]
      if (kind === 'count_different') return [this.sql.count(`distinct ${this.value(`different_${name}`, [of, when], () => only(() => this.rows.counted(columnsIn(of!)[0]!)))}`), false]
      const value = this.value(name, [of, when], () => only(() => this.rows.number(of!)))
      return kind === 'sum' ? [`coalesce(sum(${value}), 0)`, false] : [`${kind}(${value})`, true, value]
    })()
    const at = this.all.push({ sql: text, name: this.names.add(kind === 'count' || kind === 'count_different' ? 'count' : `${kind}_${name}`), mayBeEmpty, kind, column: of && !when ? aloneIn(of) : null, value }) - 1
    this.known.set(same, at)
    return at
  }

  formula(expr: Expr): ReadFormula {
    return readFormula(expr, (kind, value, when) => this.add(kind, value, when))
  }

  private sqlOf({ op }: Extract<Expr, { kind: 'math' }>, left: Outer, right: Outer): string {
    return op === '/' ? `(${this.sql.divided(`(${left.sql})`, `(${right.sql})`)})` : `(${left.sql} ${op} ${right.sql})`
  }
  /** The same in the words of the database, for an order and for HAVING. */
  written(expr: Expr): Outer {
    switch (expr.kind) {
      case 'literal': {
        if (!/^-?\d{1,30}(?:\.\d{1,30})?$/.test(String(expr.value))) throw new NotWritten('This is no number.')
        return { sql: String(expr.value).startsWith('-') ? `(${String(expr.value)})` : String(expr.value), mayBeEmpty: false }
      }
      case 'minus': { const of = this.written(expr.of); return { ...of, sql: `(-(${of.sql}))` } }
      case 'math': {
        const [left, right] = [this.written(expr.left), this.written(expr.right)]
        const before = exprChangedFrom(expr)
        if (before !== null) return { sql: `(case when ${this.written(before).sql} > 0 then ${this.sqlOf(expr, left, right)} end)`, mayBeEmpty: true }
        return { sql: this.sqlOf(expr, left, right), mayBeEmpty: expr.op === '/' || left.mayBeEmpty || right.mayBeEmpty }
      }
      case 'call': {
        const { kind, value, when } = functionOf(expr)
        if (kind !== 'average') return this.all[this.add(kind, value, when)]!
        return { sql: `(${this.sql.divided(this.all[this.add('sum', value, when)]!.sql, this.all[this.add('count', value, when)]!.sql)})`, mayBeEmpty: true }
      }
      default: throw new NotWritten('A formula is made of functions and numbers.')
    }
  }

  /** A comparison of formulas. As in the rows, what is empty fits nothing but "not". */
  condition(expr: Expr, wanted: boolean): string {
    switch (expr.kind) {
      case 'not': return this.condition(expr.of, !wanted)
      case 'logic': return `(${this.condition(expr.left, wanted)} ${(expr.op === 'and') === wanted ? 'and' : 'or'} ${this.condition(expr.right, wanted)})`
      case 'compare': {
        if (expr.op === '!=') return this.condition({ ...expr, op: '==' }, !wanted)
        const [left, right] = [this.written(expr.left), this.written(expr.right)]
        const text = `${left.sql} ${expr.op === '==' ? '=' : expr.op} ${right.sql}`
        return wanted ? text : `(${[...[left, right].filter(({ mayBeEmpty }) => mayBeEmpty).map(({ sql }) => `${sql} is null`), `not (${text})`].join(' or ')})`
      }
      default: throw new NotWritten('HAVING needs a comparison.')
    }
  }
}
