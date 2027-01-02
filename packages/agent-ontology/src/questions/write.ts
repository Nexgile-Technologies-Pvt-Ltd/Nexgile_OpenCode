/**
 * Writes a condition or a formula over the rows of a table for one database (DAT-4, docs/agents/questions.md). It takes the trees that the check of
 * a package gives (`checkRows`, `checkNumber` of `@nexgile/agent-spec/meanings`), and nothing else: a column stands in the query by the name that
 * the database has for it, a text goes beside the query, and days and numbers are put together from their digits.
 *
 * A part of a condition is true or not true. A column that is empty fits no comparison, except for "!=" and "not", also where a database would say
 * that it does not know.
 */
import { FIRST_MONDAY, type CheckedKey, type DayPart, ON_LAST_DAY, ON_LAST_PERIOD } from '@nexgile/agent-spec/asked'
import { parseDay, type Expr } from '@nexgile/agent-spec/expr'
import type { KeyReading, WrittenDay } from '@nexgile/agent-spec/schema'
import { COINS, columnOf, type Columns, columnsIn, factorOf, type Kept, keptOf, moved, RATE_IN_ROW, WORKING_DAY_IN_ROW } from '@nexgile/agent-spec/meanings'
import { countedDays, numberOfWorkingDay } from '@nexgile/agent-spec/working-days'
import { columnOf as columnIn, type TableDescription } from '../from-sql/describe.ts'
import { UNKNOWN_SORT, type ColumnSort } from '../from-sql/plain.ts'
import { beginOf, dayAfter, FAR, rulesOf, shiftAt, shiftsApart, shiftsOf, shiftsWithin, type Clocks, type Shift, type Summers, summersOf } from './clock.ts'
import { EVERY, type DaysLeft } from './days-left.ts'
import { commonKeySql, type KeyEngine, keyIsNear, keyIsOneOf } from './key-sql.ts'
import { exactOf, written } from './exact.ts'
import { isPlain, type QuestionSql } from './sql.ts'

/** Why nothing can be written, in a sentence for the owner of the entry. */
export class NotWritten extends Error {
  override name = 'NotWritten'
}

export interface AskedRows {
  /** The name of the table in the query. */
  alias: string
  /** The fields of its business object. */
  fields: Columns
  /** What the database says about it now. */
  table: TableDescription
  clocks: Clocks
}

export interface Asking {
  /** Year-month-day, by the clock of the company. */
  today: string
  /** Who asks. Only where rows are chosen for a person. */
  person?: { id: string; email: string | null }
  /** So many lines an answer has at the most when the question names no number of them. */
  most?: number
  /** Only rows that belong to one of these keys, which another source has given. More rows than that change nothing: whoever asks puts the two together again. */
  among?: Among
  /** Only some of the lines, for a source that gives no more of them at once. */
  portion?: Portion
  /** The days of a column that the whole query lets through. A row of another day is never in the answer, so nobody works out its time by another clock. */
  daysOf?(path: string): DaysLeft
}

export interface Among {
  /** What the texts are written for. */
  engine: KeyEngine
  /** The columns in which the keys are looked for, such as `t1.kunnr`. Several only with a rule. */
  columns: readonly string[]
  /** How they become the common key. Null: the column is compared as it is. */
  rule: KeyReading | null
  /** With a rule: the column with the new number of a row that got one. Where it is filled, the key is made of it. */
  moved?: string
  /** Each once. */
  keys: readonly string[]
}

/**
 * A portion of the lines of a part. They come in the order of everything that tells them apart, and the next portion begins behind a line and not behind a number of lines: what is added to the
 * source in between moves nobody into another portion.
 */
export interface Portion {
  /** So many. One more is asked for, so that somebody notices that there are others. */
  lines: number
  /** What `mark` of the query before gave for its last line. */
  behind?: ReadonlyArray<string | null>
}

/** The parts of a day as the trees of a question name them. */
export const PARTS: Readonly<Record<string, DayPart>> = { year_of: 'year', quarter_of: 'quarter_of_year', month_of: 'month_of_year', day_of: 'day_of_month', weekday_of: 'weekday' }
export const textOf = (expr: Expr): string => {
  if (expr.kind !== 'literal' || expr.type !== 'text') throw new NotWritten('A text has to stand here.')
  return expr.value
}

export type CompareOp = Extract<Expr, { kind: 'compare' }>['op']
export const FLIPPED: Record<CompareOp, CompareOp> = { '==': '==', '!=': '!=', '<': '>', '<=': '>=', '>': '<', '>=': '<=' }
const SIGN: Record<Exclude<CompareOp, '!='>, string> = { '==': '=', '<': '<', '<=': '<=', '>': '>', '>=': '>=' }
const [ALWAYS, NEVER] = ['1 = 1', '1 = 0']
const later = (one: string, other: string): string => (one > other ? one : other)
/** The parts of a condition that all have to be true. */
const allOf = (expr: Expr): Expr[] => (expr.kind === 'logic' && expr.op === 'and' ? [...allOf(expr.left), ...allOf(expr.right)] : [expr])
/** So many of the times at which a clock changes stand beside each other in a statement. */
const MOST_BESIDE = 6
/** So many days stand in a statement as somebody reads them: those of a year, and some more. */
const MOST_DAYS = 14

/** Of a time as its source writes it. `shift`: so many minutes later is it by the clock of UTC. */
interface MinuteParts { time: string; shift: string }
/** What a function gives for each row is a number. */
export const IS_NUMBER: ReadonlySet<string> = new Set(['days_between', 'minutes_between', 'minute_of', 'value_or', WORKING_DAY_IN_ROW])

interface Column {
  /** The field of the business object. */
  id: string
  /** As it stands in the query, with the name of its table. */
  name: string
  sort: ColumnSort
  field: Columns[string]
  /** The database says that something stands there in each row. */
  isFilled: boolean
  /** Of its table. */
  clocks: Clocks
  /** The digits of a day, as its source keeps them. `name` is the day that is made of them. */
  digits?: Digits
  /** The source keeps cents or thousands of it. `name` is what stands there. */
  kept?: Kept
}
/** `isInOrder`: a smaller one is an earlier day, and the database can say so. */
interface Digits { name: string; sort: ColumnSort; written: WrittenDay; isWritten: string; isInOrder: boolean }
type Side =
  | { is: 'text column'; column: Column }
  | { is: 'day column'; column: Column }
  | { is: 'flag'; expr: Expr }
  | { is: 'text'; text: string }
  | { is: 'address'; text: string }
  | { is: 'day'; day: string }
  | NumberSide

/** `isFixed`: it is always there. `column`: it is this column and nothing else. */
interface NumberSide { is: 'number'; sql: string; isFixed: boolean; column?: Column }

/**
 * `values`: the texts beside the query, in the order in which their places stand in it. So what is written first has to stand first. Several
 * tables of one query have a writer each, and share the list.
 */
export class RowsWriter {
  readonly values: string[]
  /** The columns (`t0.placed_at`) with a time without a zone that was put by another clock here: what comes out is only right when `Clocks.from` is. */
  readonly withoutZone = new Set<string>()
  private readonly sql: QuestionSql
  private readonly asking: Asking
  /** By the name in front of a column, `t0` of `t0.region`. With "" a column has none. */
  private readonly tables: ReadonlyMap<string, AskedRows>

  constructor(sql: QuestionSql, rows: AskedRows | ReadonlyMap<string, AskedRows>, asking: Asking, values: string[] = []) {
    this.sql = sql
    this.tables = rows instanceof Map ? rows : new Map([['', rows as AskedRows]])
    this.asking = asking
    this.values = values
  }

  /** The table, or the one with this name. */
  from(as = ''): string {
    const { table, alias } = this.tables.get(as)!
    return `${this.sql.quoted(table.schema)}.${this.sql.quoted(table.name)} ${alias}`
  }

  /** A condition that is true for the rows that fit. For the others it is not true, or nothing. */
  condition(expr: Expr): string {
    // the first and the last day of a column in digits belong together, in whatever order somebody writes them
    const parts = allOf(expr)
    const spans = this.spansIn(parts)
    if (spans.size === 0) return this.asked(expr, true)
    const written = parts.flatMap((part) => {
      const span = this.spanOf(part)
      const all = span && spans.get(span.name)
      if (!span || !all) return [this.asked(part, true)]
      return all.at === part ? [this.between(span.name, all.first, all.last)] : []
    })
    return written.length === 1 ? written[0]! : `(${written.join(' and ')})`
  }
  /** The columns in digits that have a first and a last day, by their names. `at`: the part that says so first. */
  private spansIn(parts: readonly Expr[]): Map<string, { first: string; last: string; at: Expr }> {
    const found = new Map<string, { first: string; last: string; at: Expr }>()
    for (const at of parts) {
      const span = this.spanOf(at)
      if (!span) continue
      const before = found.get(span.name) ?? { ...EVERY, at }
      found.set(span.name, { ...before, first: later(before.first, span.first), last: later(before.last, span.last) === before.last ? span.last : before.last })
    }
    for (const [name, { first, last }] of found) if (first === EVERY.first || last === EVERY.last) found.delete(name)
    return found
  }
  private spanOf(expr: Expr): { name: string; first: string; last: string } | null {
    if (expr.kind !== 'compare' || expr.op === '!=') return null
    const isLeft = columnOf(expr.left) !== null
    const name = columnOf(isLeft ? expr.left : expr.right)
    if (name === null || !this.column(name).digits?.isInOrder) return null
    const day = this.side(isLeft ? expr.right : expr.left)
    if (day.is !== 'day') return null
    const op = isLeft ? expr.op : FLIPPED[expr.op]
    if (day.day >= FAR.last) return null
    const [first, last] = [op === '>' ? dayAfter(day.day) : day.day, op === '<' ? dayAfter(day.day, -1) : day.day]
    return { name, first: op === '<' || op === '<=' ? EVERY.first : first, last: op === '>' || op === '>=' ? EVERY.last : last }
  }

  /** Only the rows of these days, the first and the last one among them. */
  between(name: string, first: string, last: string): string {
    const column = this.column(name)
    const { digits } = column
    if (digits?.isInOrder) {
      // every whole number from the 1st to the last day of a month is a day of it, so that nobody has to look at the calendar
      const isDay = first.slice(0, 7) !== last.slice(0, 7) ? `${column.name} is not null` : digits.sort.kind === 'integer' ? '' : digits.isWritten
      return [...(first === last ? [digitsBeside(digits, '==', first)] : [digitsBeside(digits, '>=', first), digitsBeside(digits, '<=', last)]), ...(isDay === '' ? [] : [isDay])].join(' and ')
    }
    return `${this.withDay(column, '>=', first)} and ${this.withDay(column, '<=', last)}`
  }

  /**
   * The rows whose key is one of these, and no other one: somebody who asks for the rest of the keys later gets no row a second time. Where the database takes "ac100" and "AC100" as one, a first
   * condition helps its index, and a second one looks at the letters.
   */
  among({ engine, columns, rule, moved, keys }: Among): string {
    if (keys.length === 0) return NEVER
    const own = columns.map((path) => this.column(path))
    const keyAt = ({ id, name, sort }: (typeof own)[number]) => ({ field: id.slice(id.indexOf('.') + 1), name, sort })
    const put = (value: string): string => this.place(value)
    if (rule !== null) {
      const [of, newOne] = [own.map(keyAt), moved === undefined ? undefined : keyAt(this.column(moved))]
      // it stands first, and some systems count their places from the beginning
      const near = keyIsNear(engine, of, rule, keys, put, newOne)
      const isOne = keyIsOneOf(engine, commonKeySql(engine, of, rule, put, newOne), keys, put)
      return near === null ? isOne : `${near} and ${isOne}`
    }
    const [column, ...others] = own
    if (column === undefined || others.length > 0) throw new Error('Several columns are one key only with a rule.')
    const { field, name, sort } = column
    if (field.type === 'integer' || (field.type === 'string' && field.format === 'decimal')) {
      const numbers = keys.map((value) => this.worked({ kind: 'literal', type: 'decimal', value, from: 0, to: 0 }).sql)
      const own = numbers.map((number) => this.besideNumber(column, number))
      return `${own.find((one) => one !== name) ?? name} in (${numbers.join(', ')})`
    }
    if (field.type === 'string' && (field.format === 'date' || field.format === 'date-time')) return `(${keys.map((value) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) throw new Error('A key of a column of days is a day.')
      return this.withDay(column, '==', this.realDay(value))
    }).join(' or ')})`
    const [text, typed] = [this.sql.text(name, sort), this.ownTypes(sort, keys)]
    if (typed?.length === 0) return NEVER
    const first = typed === null ? keyIsOneOf(engine, text, keys, put) : this.isOne(name, sort, typed)
    if (this.sql.exactly) return `${first} and ${keyIsOneOf(engine, this.sql.exactly(text), keys, put)}`
    return typed === null || keys.every((key) => this.sql.isToTheLetter?.(sort, key)) ? first : `${first} and ${keyIsOneOf(engine, text, keys, put)}`
  }

  /** The same for somebody who reads the query: which column, and how many keys. */
  amongShown({ columns, rule, keys }: Among): string {
    const names = columns.map((path) => this.column(path).name).join(', ')
    return `${rule === null ? names : `common_key(${names})`} in (/* ${keys.length.toLocaleString('en-US')} ${keys.length === 1 ? 'key' : 'keys'} */)`
  }

  /** `wanted`: whether it has to be true, or not true. "not (a and b)" becomes "not a or not b", so that each part says for itself what an empty column means. */
  private asked(expr: Expr, wanted: boolean): string {
    switch (expr.kind) {
      case 'not': return this.asked(expr.of, !wanted)
      case 'logic': return `(${this.asked(expr.left, wanted)} ${(expr.op === 'and') === wanted ? 'and' : 'or'} ${this.asked(expr.right, wanted)})`
      case 'compare': return this.compared(expr, wanted)
      case 'literal': return expr.value === 'true' || (expr.value as unknown) === true ? (wanted ? ALWAYS : NEVER) : wanted ? NEVER : ALWAYS
      case 'reference': {
        const column = this.column(this.nameOf(expr))
        return this.wanted(wanted, [column.name], () => this.sql.yes(column.name, this.flagSort(column)))
      }
      case 'call': return this.called(expr, wanted)
      default: throw new NotWritten('This is no condition.')
    }
  }

  /** What has to be true when all of `present` are there, or the opposite of it, also when one of them is not. */
  /** Rows of the same table once more, and only those that the person may see. The name of the table means the inner one in there, so the conditions are written as everywhere else. */
  private amongSeen(as: string, when: Expr): string {
    const rows: AskedRows & { seen?: Expr | null } = this.tables.get(as)!
    return [...(rows.seen ? [new RowsWriter(this.sql, rows, this.asking, this.values).condition(rows.seen)] : []), this.condition(when)].join(' and ')
  }
  private wanted(wanted: boolean, present: readonly string[], write: () => string): string {
    return wanted ? write() : `(${[...present.map((name) => `${name} is null`), `not (${write()})`].join(' or ')})`
  }

  private called(expr: Extract<Expr, { kind: 'call' }>, wanted: boolean): string {
    const [first, ...others] = expr.args
    switch (expr.name) {
      case 'is_missing': {
        const { name, sort } = this.column(this.nameOf(first!))
        const isThere = this.sql.hasValue(name, sort)
        return wanted ? `(${name} is null or not (${isThere}))` : `(${isThere})`
      }
      case 'one_of': {
        const parts = others.map((other) => this.compared({ kind: 'compare', op: '==', left: first!, right: other, from: expr.from, to: expr.to }, wanted))
        return `(${parts.join(wanted ? ' or ' : ' and ')})`
      }
      case 'starts_with':
      case 'contains': {
        const names: string[] = []
        const written = `${this.position(first!, others[0]!, names)} ${expr.name === 'contains' ? '> 0' : '= 1'}`
        // a blank text is nothing, and nothing holds it. Not every system sees it so
        const part = this.side(others[0]!)
        return this.wanted(wanted, names, () => (part.is === 'text column' ? `(${this.sql.hasValue(part.column.name, part.column.sort)} and ${written})` : written))
      }
      // how something stood: the last day among these rows, and with a part of a day the last one of each
      case ON_LAST_DAY: {
        const name = this.nameOf(first!)
        const [of, as] = [this.column(name), name.includes('.') ? name.slice(0, name.indexOf('.')) : '']
        const day = of.digits ? (of.digits.isInOrder ? of.digits.name : this.dayIn(of)) : of.name
        return this.wanted(wanted, [day], () => {
          const only = this.amongSeen(as, others[1]!)
          const parts = textOf(others[0]!).split(' ').filter(Boolean)
          return `${day} ${parts.length === 0 ? '=' : 'in'} (select max(${day}) from ${this.from(as)} where ${only}${parts.length === 0 ? '' : ` group by ${parts.map((part) => this.part(name, part as DayPart)).join(', ')}`})`
        })
      }
      // the same for a year and a month, which are one number together
      case ON_LAST_PERIOD: {
        const names = columnsIn(first!)
        const [time, as] = [this.number(first!), names[0]!.includes('.') ? names[0]!.slice(0, names[0]!.indexOf('.')) : '']
        return this.wanted(wanted, names.map((name) => this.column(name).name), () => {
          const only = this.amongSeen(as, others[0]!)
          const parts = others.slice(1).map((one) => this.column(this.nameOf(one)).name)
          return `${time} ${parts.length === 0 ? '=' : 'in'} (select max(${time}) from ${this.from(as)} where ${only}${parts.length === 0 ? '' : ` group by ${parts.join(', ')}`})`
        })
      }
      // of a question: big and small letters are the same for whoever asks
      case 'same_word': {
        const { name, sort } = this.column(this.nameOf(first!))
        return this.wanted(wanted, [name], () => this.sameAddress(name, sort, textOf(others[0]!)))
      }
      case 'begins_word':
      case 'holds_word': {
        const { name, sort } = this.column(this.nameOf(first!))
        return this.wanted(wanted, [name], () => {
          const part = textOf(others[0]!)
          const first = expr.name === 'begins_word' ? (this.sql.begins?.(name, sort, part, (pattern) => this.place(pattern)) ?? null) : null
          const [before, whole] = [this.values.length, this.sql.anyCase(this.sql.text(name, sort))]
          const written = this.sql.position(whole, this.sql.anyCase(this.place(part)))
          if (this.values.length !== before + 1) throw new Error('One text has one place.')
          const exactly = `${written} ${expr.name === 'holds_word' ? '> 0' : '= 1'}`
          return first === null ? exactly : `(${first} and ${exactly})`
        })
      }
      default: throw new NotWritten(`"${expr.name}" is not possible in a condition over rows.`)
    }
  }

  private position(whole: Expr, part: Expr, names: string[]): string {
    const text = (expr: Expr): string => {
      const side = this.side(expr)
      if (side.is === 'text column') { names.push(side.column.name); return this.sql.text(side.column.name, side.column.sort) }
      if (side.is === 'text' || side.is === 'address') return this.place(side.text)
      throw new NotWritten('Only texts have a beginning.')
    }
    // the places are counted in the order in which they stand in the query, and only the database knows which of the two comes first there
    const [before, ofWhole] = [this.values.length, text(whole)]
    const wholeValues = this.values.splice(before)
    const ofPart = text(part)
    const partValues = this.values.splice(before)
    const written = this.sql.position('\u0001', '\u0002')
    const order = [...written].filter((sign) => sign === '\u0001' || sign === '\u0002')
    for (const sign of order) this.values.push(...(sign === '\u0001' ? wholeValues : partValues))
    return written.replaceAll('\u0001', () => ofWhole).replaceAll('\u0002', () => ofPart)
  }

  private compared(expr: Extract<Expr, { kind: 'compare' }>, wanted: boolean): string {
    // empty rows fit "!=", as they fit "not (… == …)"
    if (expr.op === '!=') return this.compared({ ...expr, op: '==' }, !wanted)
    const [left, right] = [this.side(expr.left), this.side(expr.right)]
    const isFixed = (side: Side) => side.is === 'text' || side.is === 'address' || side.is === 'day' || (side.is === 'number' && side.isFixed)
    return isFixed(left) && !isFixed(right) ? this.sides(FLIPPED[expr.op], right, left, wanted) : this.sides(expr.op, left, right, wanted)
  }

  private sides(op: CompareOp, left: Side, right: Side, wanted: boolean): string {
    const sign = SIGN[op as keyof typeof SIGN]
    if (left.is === 'flag' || right.is === 'flag') {
      const [a, b] = [left, right].map((side) => { if (side.is !== 'flag') throw new NotWritten('Only yes and no can be compared with yes and no.'); return side.expr }) as [Expr, Expr]
      return `(${this.asked(a, true)} and ${this.asked(b, wanted)} or ${this.asked(a, false)} and ${this.asked(b, !wanted)})`
    }
    if (left.is === 'day' && right.is === 'day') return isTrue(op, left.day, right.day) === wanted ? ALWAYS : NEVER
    if (left.is === 'day column' && right.is === 'day') return this.wanted(wanted, [this.orNull(left.column)], () => this.withDay(left.column, op, right.day))
    if (left.is === 'day column' && right.is === 'day column') return this.wanted(wanted, [this.orNull(left.column), this.orNull(right.column)], () => `${this.dayIn(left.column)} ${sign} ${this.dayIn(right.column)}`)
    if (left.is === 'number' && right.is === 'number') {
      const [a, b] = this.asKept(left, right)
      if (a !== left || b !== right) return this.sides(op, a, b, wanted)
      // nothing that is no number has an equal sign for one that somebody has written there
      const columns = op === '==' && (left.isFixed || right.isFixed) ? [] : [left, right].flatMap(({ column }) => (column && this.holdsNone(column) ? [column] : []))
      return this.wanted(wanted, [left, right].filter(({ isFixed }) => !isFixed).map(({ sql, column }) => (column ? this.orNull(column) : sql)), () => {
        const compared = `${this.beside(left, right)} ${sign} ${this.beside(right, left)}`
        return columns.length === 0 ? compared : `(${[compared, ...columns.map(({ name, sort }) => this.sql.hasValue(name, sort))].join(' and ')})`
      })
    }
    if (op === '==' && left.is === 'text column') {
      const { name, sort } = left.column
      if (right.is === 'text') return this.wanted(wanted, [name], () => this.sameText(name, sort, right.text))
      if (right.is === 'address') return this.wanted(wanted, [name], () => this.sameAddress(name, sort, right.text))
      if (right.is === 'text column') {
        const other = right.column
        // two that are blank are not the same thing
        return this.wanted(wanted, [name, other.name], () => `(${this.sql.hasValue(name, sort)} and ${this.sql.sameColumns(this.sql.text(name, sort), this.sql.text(other.name, other.sort))})`)
      }
    }
    if (op === '==' && (left.is === 'text' || left.is === 'address') && (right.is === 'text' || right.is === 'address')) return (left.text === right.text) === wanted ? ALWAYS : NEVER
    throw new NotWritten('These two cannot be compared in a database.')
  }

  /** `net > 10000` is `net_ct > 1000000` there, so that an index of the source is used. Beside anything else than a number of the question, the column is worked out. */
  private asKept(left: NumberSide, right: NumberSide): readonly [NumberSide, NumberSide] {
    const one = (side: NumberSide, other: NumberSide): readonly [NumberSide, NumberSide] => {
      const { column } = side
      const kept = column?.kept
      if (!column || kept === undefined) return [side, other]
      const fixed = other.isFixed && 'moves' in kept ? moved(other.sql.replace(/^\((-.+)\)$/, '$1'), -kept.moves) : null
      if (fixed === null) return [{ is: 'number', sql: this.ifThere(column, this.inFull(column, this.sql.number(column.name, column.sort))), isFixed: false }, other]
      const { kept: _, ...own } = column
      return [{ ...side, column: own }, { ...other, sql: fixed.startsWith('-') ? `(${fixed})` : fixed }]
    }
    const [a, b] = one(left, right)
    const [d, c] = one(b, a)
    return [c, d]
  }
  private beside({ sql, column }: NumberSide, other: NumberSide): string {
    return column ? this.besideNumber(column, other.isFixed ? other.sql : null) : sql
  }
  private besideNumber(column: Column, number: string | null): string {
    const own = this.sql.beside?.(column.name, column.sort, number) ?? null
    return own === null ? column.name : this.ifThere(column, own)
  }

  /** A day that is made of digits is one of the calendar, or nothing. */
  private holdsNone({ sort, digits }: Column): boolean {
    return digits === undefined && (this.sql.holdsNone?.(sort) ?? null) !== null
  }
  /** What is worked out of a column, and null where the column holds no value. */
  private ifThere(column: Column, worked: string): string {
    return this.holdsNone(column) ? `(case when ${this.sql.hasValue(column.name, column.sort)} then ${worked} end)` : worked
  }
  /** What is null where a column holds no value. */
  private orNull(column: Column): string {
    return this.holdsNone(column) ? this.ifThere(column, '1') : column.name
  }

  private sameText(name: string, sort: ColumnSort, text: string): string {
    const place = () => this.place(text)
    const own = this.sql.ownType === undefined ? null : this.sql.ownType(sort, text, place)
    if (own === undefined) return NEVER
    if (own !== null && this.sql.isToTheLetter?.(sort, text)) return this.isOne(name, sort, [own])
    const exactly = this.sql.same(name, sort, place)
    return own === null ? exactly : `(${this.isOne(name, sort, [own])} and ${exactly})`
  }

  private isOne(name: string, sort: ColumnSort, values: readonly string[]): string {
    return this.sql.isOne?.(name, sort, values) ?? (values.length === 1 ? `${name} = ${values[0]}` : `${name} in (${values.join(', ')})`)
  }

  /** An address, however it is written. Where capitals do not count for the column itself, its index finds it. In the other systems the company makes an index for `lower(column)`. */
  private sameAddress(name: string, sort: ColumnSort, text: string): string {
    const place = () => this.place(text)
    const first = sort.kind === 'text' && sort.anyCase && isPlain(text, 320) ? this.isOne(name, sort, [this.sql.ownType?.(sort, text, place) ?? place()]) : null
    const exactly = this.sql.sameAddress(name, sort, place)
    return first === null ? exactly : `(${first} and ${exactly})`
  }

  /** `ownType` for many texts, in the order of their places: null when one of them is to be read as a text alone. */
  private ownTypes(sort: ColumnSort, texts: readonly string[]): string[] | null {
    const before = this.values.length
    const own = texts.map((text) => (this.sql.ownType === undefined ? null : this.sql.ownType(sort, text, () => this.place(text))))
    if (own.every((one) => one !== null)) return own.filter((one) => one !== undefined)
    this.values.length = before
    return null
  }

  /** A day beside a column. The column stays as it is, so that its index is used: a day is everything from its first moment to the first one of the next day. */
  private withDay(column: Column, op: CompareOp, day: string): string {
    const { name, sort, field, digits } = column
    // the index of the company has the digits, and between two days there are also digits that are none
    if (digits?.isInOrder) return `(${digitsBeside(digits, op, day)} and ${name} is not null)`
    const isDay = this.sql.timeSort(this.timed(column)) === 'day'
    const isOutermost = day === FAR.last || (day === FAR.first && this.sql.isEndless === true)
    if (isDay && !isOutermost && !(this.holdsNone(column) && op.startsWith('<'))) return `${name} ${SIGN[op as keyof typeof SIGN]} ${this.sql.fixedDay(day)}`
    const isDayAlone = isDay || (field.type === 'string' && field.format === 'date')
    const begin = (one: string) => (isDay ? this.sql.fixedDay(one) : this.sql.fixedTime(isDayAlone ? `${one} 00:00:00` : beginOf(one, this.clocksOf(column)), sort))
    // nothing comes after the last day there is, and nothing before the first one
    const isThere = this.sql.hasValue(name, this.timed(column))
    const before = (condition: string) => (this.holdsNone(column) ? `(${isThere} and ${condition})` : condition)
    // some types of a time begin in the year 1970, and what lies before it is the same to them as no day at all
    const since = (one: string) => (one < '1971-01-01' ? before : String)(`${name} >= ${begin(one)}`)
    const from = day === FAR.first && this.sql.isEndless ? null : since(day)
    const until = day === FAR.last ? null : `${name} < ${begin(dayAfter(day))}`
    switch (op) {
      case '==': return from !== null && until !== null ? `(${from} and ${until})` : (from ?? until)!
      case '>=': return from ?? isThere
      case '>': return day === FAR.last ? NEVER : since(dayAfter(day))
      case '<': return from === null ? NEVER : before(`${name} < ${begin(day)}`)
      default: return until === null ? isThere : before(until)
    }
  }

  private clocksOf({ id, sort, clocks: { from, to } }: Column): Clocks {
    if (this.sql.timeSort(sort) === 'instant') return { from: 'UTC', to }
    if (from !== to) this.withoutZone.add(id)
    return { from, to }
  }

  /** The day of a column in each row, by the clock of the company. */
  dayIn(column: Column): string {
    return this.orNoDay(column, this.calendarDay(column))
  }
  private orNoDay(column: Column, day: string): string {
    return this.daysOf(column).first === FAR.first ? this.ifThere(column, day) : day
  }
  private calendarDay(column: Column): string {
    if (this.sql.timeSort(this.timed(column)) === 'day') return this.sql.isEndless ? this.without(column, column.name, (day, sign) => ({ when: `${column.name} ${sign} ${this.sql.fixedDay(day)}`, then: this.sql.fixedDay(day) })) : column.name
    // a day that a system keeps at midnight stays this day by every clock
    return this.sql.dayOf(column.field.type === 'string' && column.field.format === 'date' ? this.withinTime(column, column.name, column.name, column.sort) : this.localTime(column))
  }

  /** A time in each row, by the clock of the company. */
  private localTime(column: Column): string {
    const { time, isInstant } = this.ownTime(column)
    const local: ColumnSort = { kind: 'moment', type: isInstant ? '' : column.sort.type }
    const shifts = this.shiftsOf(column)
    const only = shifts.length === 1 && !shifts[0]!.months ? shifts[0]!.minutes : null
    if (only !== null) return this.withinTime(column, time, only === 0 ? time : this.sql.later(time, String(only)), local)
    return this.withinTime(column, time, this.inZone(column) ?? this.sql.later(time, this.shifted(column, this.clocksOf(column), this.daysOf(column))), local)
  }
  /** How the clock of the company differs from that of this column, on the days that the question asks for. */
  private shiftsOf(column: Column): Shift[] {
    const clocks = this.clocksOf(column)
    return shiftsWithin(shiftsOf(clocks, this.asking.today), this.daysOf(column), clocks)
  }
  private daysOf({ id }: Column): DaysLeft {
    return this.asking.daysOf?.(id) ?? EVERY
  }
  /** The time by the clock of the company, where the database itself knows that clock. */
  private inZone(column: Column): string | undefined {
    const clocks = this.clocksOf(column)
    return clocks.from === 'UTC' && /^[A-Za-z][\w+-]*(?:\/[\w+-]+)*$/.test(clocks.to) ? this.sql.inZone?.(column.name, this.ownTime(column).isInstant, clocks.to) : undefined
  }

  /**
   * `shown`, except on the last day there is and on the first one. They stand for "without an end" and for "nobody has filled it in", so they are the same day by every clock, and most systems cannot
   * count an hour beyond them.
   */
  private withinTime(column: Column, time: string, shown: string, sort: ColumnSort): string {
    const at = (text: string) => this.sql.fixedTime(text, sort)
    const outermost = (day: string, sign: '<' | '>') => at(`${day} ${sign === '>' ? '23:59:59' : '00:00:00'}`)
    if (shown === time) return this.sql.isEndless ? this.without(column, time, (day, sign) => ({ when: `${time} ${sign} ${outermost(day, sign)}`, then: outermost(day, sign) })) : time
    return this.without(column, shown, (day, sign) => (sign === '>'
      ? { when: `${time} >= ${at(`${day} 00:00:00`)}`, then: this.sql.isEndless ? `least(${time}, ${outermost(day, sign)})` : time }
      : { when: `${time} < ${at(`${FAR.second} 00:00:00`)}`, then: this.sql.isEndless ? `greatest(${time}, ${outermost(day, sign)})` : time }))
  }
  /** The minutes to the other clock, and none for the last day and the first one, as `withinTime` leaves them. */
  private withoutShift(column: Column, minutes: string): string {
    const { time, isInstant } = this.ownTime(column)
    const at = (day: string) => this.sql.fixedTime(`${day} 00:00:00`, { kind: 'moment', type: isInstant ? '' : column.sort.type })
    return this.without(column, minutes, (day, sign) => ({ when: sign === '>' ? `${time} >= ${at(day)}` : `${time} < ${at(FAR.second)}`, then: '0' }))
  }
  /** `shown`, and something else for what is as far away as the last day or the first one, if the conditions of the question let such a row in. */
  private without(column: Column, shown: string, far: (day: string, sign: '<' | '>') => { when: string; then: string }): string {
    if (column.digits) return shown
    const { first, last } = this.daysOf(column)
    const ends = [...(last === FAR.last ? [far(FAR.last, '>')] : []), ...(first === FAR.first ? [far(FAR.first, '<')] : [])]
    return ends.length === 0 ? shown : `(case ${ends.map(({ when, then }) => `when ${when} then ${then}`).join(' ')} else ${shown} end)`
  }

  /** A time in each row as its source writes it, and one with a zone by the clock of UTC. */
  private ownTime(column: Column): { time: string; isInstant: boolean } {
    const isInstant = this.sql.timeSort(this.timed(column)) === 'instant'
    return { time: isInstant ? this.sql.inUtc(column.name) : column.name, isInstant }
  }
  /** So many minutes later is it by the other clock. Where the differences of both clocks together fill more of the statement than those of each one, it has each one: an hour of UTC lies between them. */
  private shifted(column: Column, clocks: Clocks, days: DaysLeft): string {
    const inText = (shifts: readonly Shift[]): string => this.chosenShift(column, shiftsWithin(shifts, days, clocks))
    const together = inText(shiftsOf(clocks, this.asking.today))
    if (clocks.from === 'UTC' || clocks.to === 'UTC') return together
    const apart = `(${shiftsApart(clocks, this.asking.today).map(inText).join(' - ')})`
    return apart.length < together.length ? apart : together
  }
  /**
   * Since 1916 many clocks were changed 250 times. Years of one rule are two lists of whole numbers, and the other changes stand in groups, and the groups in groups, so that no statement has all of
   * them in one row: its check takes such a row for an attack, and refuses it.
   */
  private chosenShift(column: Column, shifts: readonly Shift[]): string {
    const { time, isInstant } = this.ownTime(column)
    if (shifts.length === 1) return this.ofShift(time, shifts[0]!)
    const local: ColumnSort = { kind: 'moment', type: isInstant ? '' : column.sort.type }
    const chosen = (of: ReadonlyArray<{ since: string | null; then: string }>): string =>
      of.length === 1 ? of[0]!.then : `(case ${of.map(({ since, then }, at) => (at === of.length - 1 ? `else ${then}` : `when ${time} >= ${this.sql.fixedTime(since!, local)} then ${then}`)).join(' ')} end)`
    const all = shifts.length > MOST_BESIDE ? summersOf(shifts) : shifts
    let each = all.map((one) => ({ since: one.since, then: 'others' in one ? this.inSummers(time, one) : this.ofShift(time, one) }))
    while (each.length > MOST_BESIDE) {
      // the newest time stands first, so the last one of a group is where it begins
      const groups = Array.from({ length: Math.ceil(each.length / MOST_BESIDE) }, (_, at) => each.slice(at * MOST_BESIDE, (at + 1) * MOST_BESIDE))
      each = groups.map((group) => ({ since: group.at(-1)!.since, then: chosen(group) }))
    }
    return chosen(each)
  }
  private ofShift(time: string, { minutes, months }: Shift): string {
    if (!months || months.every((one) => one === minutes)) return String(minutes)
    return `(case ${this.sql.part('month', time)} ${months.flatMap((one, at) => (one === minutes ? [] : [`when ${at + 1} then ${one}`])).join(' ')} else ${minutes} end)`
  }
  private inSummers(time: string, { minutes, others }: Summers): string {
    const part = (unit: Parameters<QuestionSql['part']>[0]) => this.sql.part(unit, time)
    // nearly all clocks are changed at a full hour
    const isHours = others.every(({ years }) => years.every(({ spans }) => spans.every(([from, to]) => from % 100 === 0 && to % 100 === 59)))
    const hour = `(${part('month')} * 100 + ${part('day')}) * 100 + ${part('hour')}`
    const at = isHours ? hour : `(${hour}) * 100 + ${part('minute')}`
    const spans = others.flatMap(({ minutes: other, years }) => Array.from({ length: Math.max(...years.map((one) => one.spans.length)) }, (_, place) => {
      const edge = (end: 0 | 1) => this.inEachYear(part('year'), years.flatMap(({ year, spans }) => (spans[place] ? [{ year, at: isHours ? Math.floor(spans[place][end] / 100) : spans[place][end] }] : [])), isHours ? 100 : 10_000)
      return `when (${at}) between ${edge(0)} and ${edge(1)} then ${other}`
    }))
    return `(case ${spans.join(' ')} else ${minutes} end)`
  }
  /**
   * The time in the year of each row, for these years. Forty years of "the last Sunday of March" are one rule and take the room of eight years. Most of the other rows are of this year and of the ones
   * before it, so a database finds them at the beginning of the list. In a year that stands in neither nothing was changed.
   */
  private inEachYear(year: string, each: ReadonlyArray<{ year: number; at: number }>, day: number): string {
    const now = Number(this.asking.today.slice(0, 4))
    const { rules, rest } = rulesOf(each, day)
    const ruled = rules.map(({ first, last, latest, offset }) => {
      const days = `(floor(${year} * 1.25) + ${offset})`
      return `when ${year} between ${first} and ${last} then ${latest} - ${day} * (${days} - 7 * floor(${days} / 7.0))`
    })
    const listed = [...rest.filter((one) => one.year <= now), ...rest.filter((one) => one.year > now).reverse()].map((one) => `when ${one.year} then ${one.at}`)
    const list = listed.length === 0 ? '' : `(case ${year} ${listed.join(' ')} end)`
    return ruled.length === 0 ? list : `(case ${ruled.join(' ')}${list && ` else ${list}`} end)`
  }

  /** The minutes from one time to the other. In the night in which the clock changes an hour is there twice, or not at all, so both are counted by the clock of UTC. */
  private minutesBetween(from: string, to: string): string {
    const [start, end] = [from, to].map((name) => this.minuteParts(name)) as [MinuteParts, MinuteParts]
    const local = [from, to].filter((name) => this.sql.timeSort(this.column(name).sort) === 'local')
    // between two times of the same clock it matters to nobody which one that is
    if (local.length === 1) this.withoutZone.add(local[0]!)
    const shift = start.shift === end.shift && /^-?\d+$/.test(start.shift) ? '' : ` + ${end.shift} - ${start.shift}`
    if (this.sql.minuteOf) return `(${this.sql.minuteOf(end.time)} - ${this.sql.minuteOf(start.time)}${shift})`
    const less = (unit: 'hour' | 'minute') => `(${this.sql.part(unit, end.time)} - ${this.sql.part(unit, start.time)})`
    return `(${this.sql.daysBetween(this.sql.dayOf(start.time), this.sql.dayOf(end.time))} * ${this.sql.minutesOfDay ?? '1440'} + ${less('hour')} * 60 + ${less('minute')}${shift})`
  }
  /** The minutes since the first moment of that Monday, by the clock of UTC: for a time that another source is asked for too. */
  private minuteOf(name: string): string {
    const { time, shift } = this.minuteParts(name)
    if (this.sql.timeSort(this.column(name).sort) === 'local') this.withoutZone.add(name)
    return `(${this.sinceMonday(time, this.sql.dayOf(time))}${shift === '0' ? '' : ` + ${shift}`})`
  }
  private sinceMonday(time: string, day: string): string {
    if (this.sql.minuteOf) return `${this.sql.minuteOf(time)} - ${parseDay(FIRST_MONDAY)! * 1440}`
    return `${this.sql.daysBetween(this.sql.fixedDay(FIRST_MONDAY), day)} * ${this.sql.minutesOfDay ?? '1440'} + ${this.sql.part('hour', time)} * 60 + ${this.sql.part('minute', time)}`
  }
  private minuteParts(name: string): MinuteParts {
    const column = this.column(name)
    if (!this.isTime(name) || this.sql.timeSort(this.timed(column)) === 'day') throw new NotWritten(`The database keeps ${this.saidOf(column.name)} as a day without a time, so nobody knows the minutes. Count the days with days_between(start, end).`)
    const own = this.ownTime(column)
    const time = this.withinTime(column, own.time, own.time, { kind: 'moment', type: own.isInstant ? '' : column.sort.type })
    const clocks = { from: this.sql.timeSort(column.sort) === 'instant' ? 'UTC' : column.clocks.from, to: 'UTC' }
    const { first, last } = this.daysOf(column)
    // the days are those of the company, and its midnight is another one than that of UTC
    const days = { first: first === EVERY.first ? first : dayAfter(first, -1), last: last === EVERY.last ? last : dayAfter(last) }
    const shift = this.shifted(column, clocks, first > last ? { first, last } : days)
    return { time, shift }
  }

  /** The number of a day, or of a part of it, for groups and for an order. `partRead` makes a word of it again. */
  part(name: string, part: DayPart): string {
    const column = this.column(name)
    const day = this.dayIn(column)
    const days = this.sql.daysBetween(this.sql.fixedDay(FIRST_MONDAY), day)
    const months = `${this.sql.part('year', day)} * 12 + ${this.sql.part('month', day)} - 1`
    switch (part) {
      case 'year': return this.sql.part('year', day)
      case 'quarter': return `floor((${months}) / 3)`
      case 'month': return `(${months})`
      // some systems throw away what is behind the point when both are whole numbers, and before that Monday this is the wrong way
      case 'week': return this.weeksIn(days)
      case 'day': return days
      case 'quarter_of_year': return `floor((${this.sql.part('month', day)} + 2) / 3)`
      case 'month_of_year': return this.sql.part('month', day)
      case 'weekday': return `(${days} - 7 * ${this.weeksIn(days)} + 1)`
      default: return this.sql.part('day', day)
    }
  }

  private weeksIn(days: string): string {
    return this.sql.weeksIn?.(days) ?? `floor(${days} / 7.0)`
  }

  /** The minutes since the first moment of that Monday, for a time that is shown. */
  minutes(name: string): string {
    const column = this.column(name)
    const day = this.dayIn(column)
    if (this.sql.timeSort(this.timed(column)) === 'day') return `(${this.sql.daysBetween(this.sql.fixedDay(FIRST_MONDAY), day)} * ${this.sql.minutesOfDay ?? '1440'})`
    const shifts = this.shiftsOf(column)
    if (shifts.length === 1 || this.inZone(column) !== undefined) return `(${this.sinceMonday(this.localTime(column), day)})`
    // its day, its hour and its minute are those of its own clock, so that the long list of the differences stands here once
    const { time, isInstant } = this.ownTime(column)
    const own = this.withinTime(column, time, time, { kind: 'moment', type: isInstant ? '' : column.sort.type })
    return `(${this.sinceMonday(own, this.orNoDay(column, this.sql.dayOf(own)))} + ${this.withoutShift(column, this.shifted(column, this.clocksOf(column), this.daysOf(column)))})`
  }

  /**
   * The same minutes by the clock of the source, and what makes those of the company out of them when they have come back. The difference of two clocks is a list of years with up to ten thousand
   * letters, and a list with the seven times of an order had more of them than a statement may have. Null: it takes no such list.
   */
  minutesOfSource(name: string): { sql: string; shown: (minutes: number) => number } | null {
    const column = this.column(name)
    if (column.digits || this.sql.timeSort(this.timed(column)) === 'day') return null
    const shifts = this.shiftsOf(column)
    if (shifts.length === 1 || this.inZone(column) !== undefined) return null
    const shift = shiftAt(shifts, FIRST_MONDAY, this.sql.dayRead)
    const { time, isInstant } = this.ownTime(column)
    const own = this.withinTime(column, time, time, { kind: 'moment', type: isInstant ? '' : column.sort.type })
    return { sql: `(${this.sinceMonday(own, this.orNoDay(column, this.sql.dayOf(own)))})`, shown: (minutes) => minutes + shift(minutes) }
  }

  /** Whether a column holds a time and not only a day. */
  isTime(name: string): boolean {
    const { field } = this.column(name)
    return field.type === 'string' && field.format === 'date-time'
  }

  isText(name: string): boolean {
    const { field } = this.column(name)
    return field.type === 'string' && field.format !== 'date' && field.format !== 'date-time' && field.format !== 'decimal'
  }

  /** What stands in a column, for a program that goes on with it: each text as it is, and each sign of it counts. */
  asItIs(name: string): string {
    if (!this.isText(name)) return this.shown(name)
    const { name: own, sort } = this.column(name)
    const text = this.sql.text(own, sort)
    return this.sql.exactly?.(text) ?? text
  }

  /**
   * A column by which an index of the company has the rows in the same order as what is shown of it. `isSame`: two rows that show the same are the same there too, and
   * not two seconds of one minute. `only`: what leaves out the rows that show nothing, when they would stand in front or between the others. Null: there is no such column.
   */
  byIndex(name: string, isDescending: boolean, isOptional: boolean): { sql: string; isSame: boolean; only: string | null } | null {
    const { byIndex } = this.sql
    if (!byIndex) return null
    const column = this.column(name)
    const { name: sql, sort, field, isFilled, digits, kept } = column
    if (digits) return digits.isInOrder ? { sql: digits.name, isSame: true, only: `${sql} is not null` } : null
    if (this.isText(name)) return sort.kind !== 'text' || this.sql.inOrder || this.sql.text(sql, sort) !== sql ? null : { sql, isSame: true, only: byIndex.filled(sql, sort) }
    const isDay = sort.kind === 'date' || sort.kind === 'moment'
    if (field.type === 'boolean' || (!isDay && sort.kind !== 'integer' && sort.kind !== 'decimal')) return null
    const isAlwaysThere = isFilled && !isOptional && !this.holdsNone(column)
    const isBehind = this.sql.holdsNone?.(sort) !== 'at both ends' && byIndex.empty === (isDescending ? 'first' : 'last')
    const isSame = isDay ? this.sql.timeSort(sort) === 'day' : !/float|double|real/i.test(sort.type)
    // 900 yen stand behind 901 cents there, and are much more
    if (kept && 'byCurrencyIn' in kept) return null
    return { sql, isSame, only: isAlwaysThere || isBehind ? null : byIndex.filled(sql, sort) }
  }

  /** A value of a key as the database gave it, to be compared with the same key. */
  valueOf(key: CheckedKey, cell: string): string {
    if ((key.kind === 'field' && this.isText(key.field)) || (key.kind === 'level' && this.isText(key.fields[0]!))) return this.place(cell)
    // some write a half as ".5"
    const number = exactOf(cell)
    if (!number) throw new NotWritten('The database gave no number where one was asked for.')
    const digits = written(number, 38)
    return digits.startsWith('-') ? `(${digits})` : digits
  }

  /** What stands in a column, for a line of an answer. An empty text is nothing. */
  shown(name: string): string {
    const column = this.column(name)
    const { sort, field } = column
    if (field.type === 'integer' || (field.type === 'string' && field.format === 'decimal')) return this.number({ kind: 'reference', reference: { root: 'row', path: [name] }, from: 0, to: 0 })
    if (field.type === 'boolean') return `case when ${this.sql.yes(column.name, this.flagSort(column))} then 1 when ${column.name} is not null then 0 end`
    return `case when ${this.sql.hasValue(column.name, sort)} then ${this.sql.text(column.name, sort)} end`
  }

  /** Two columns that are the same thing, as the link of the map says. They stay as they are, so that an index is used. */
  joined(left: string, right: string): string {
    const [a, b] = [this.column(left), this.column(right)]
    if (a.digits && b.digits && a.digits.sort.kind === b.digits.sort.kind && a.digits.written === b.digits.written) return `${a.digits.name} = ${b.digits.name} and ${a.name} is not null`
    // beside a column of which nobody said that it holds days, the digits are compared as they stand there
    const beside = (column: Column, other: Column) => (column.digits && !other.digits && other.sort.kind !== 'date' && other.sort.kind !== 'moment' ? { ...column.digits, only: ` and ${column.name} is not null` } : { ...column, only: '' })
    const [one, two] = [beside(a, b), beside(b, a)]
    return `${one.sort.kind === two.sort.kind ? `${one.name} = ${two.name}` : `${this.sql.text(one.name, one.sort)} = ${this.sql.text(two.name, two.sort)}`}${one.only}${two.only}`
  }

  /** The sort of a column that holds a day or a time, or a sentence that says what to do about one that does not. */
  private timed({ sort, name, field }: Column): ColumnSort {
    if (sort.kind === 'date' || sort.kind === 'moment') return sort
    const isDay = field.type === 'string' && field.format === 'date'
    if (isDay && field.written !== undefined) throw new NotWritten(`The database keeps ${this.saidOf(name)} as ${inWords(sort)}, and the entry says that a day stands there as ${field.written === 'yyyymmdd' ? '20261104' : '2026-11-04'}. Correct "written" in the entry.`)
    if (isDay && canWriteDay(sort.kind, 'yyyymmdd')) throw new NotWritten(`The database keeps ${this.saidOf(name)} as ${inWords(sort)}, and the entry says that it is a day. If it stands there as 20261104, say so in the entry with "written: yyyymmdd". Else let the database give it as a day, for example in a view.`)
    throw new NotWritten(`The database keeps ${this.saidOf(name)} as ${inWords(sort)}, and the entry says that it is a day. Let the database give it as a day, for example in a view${field.type === 'string' ? '' : ', or correct the entry'}.`)
  }
  private flagSort({ sort, name }: Column): ColumnSort {
    if (sort.kind === 'boolean' || sort.kind === 'integer') return sort
    throw new NotWritten(`The database keeps ${this.saidOf(name)} as ${inWords(sort)}, and nobody knows which of its values means yes. Compare the column with a value, or let the database give it as yes and no.`)
  }

  private saidOf(name: string): string {
    return `the column ${name.slice(name.indexOf('.') + 1)}`
  }

  /** A number in each row. */
  number(expr: Expr): string {
    return this.worked(expr).sql
  }

  private worked(expr: Expr): NumberSide {
    switch (expr.kind) {
      case 'literal': {
        const digits = String(expr.value)
        if (!/^-?\d{1,30}(?:\.\d{1,30})?$/.test(digits)) throw new NotWritten('This is no number.')
        // two signs in a row begin a comment
        return { is: 'number', sql: digits.startsWith('-') ? `(${digits})` : digits, isFixed: true }
      }
      case 'minus': {
        const { sql, isFixed } = this.worked(expr.of)
        return { is: 'number', sql: `(-(${sql}))`, isFixed }
      }
      case 'math': {
        const [left, right] = [this.worked(expr.left), this.worked(expr.right)]
        // a rate that is turned round keeps its digits: some databases leave six of a quotient
        const turned = expr.op === '/' && left.sql === '1' && expr.right.kind === 'call' && expr.right.name === RATE_IN_ROW ? this.sql.reciprocal?.(right.sql) : undefined
        const sql = turned !== undefined ? turned : expr.op === '/' ? this.sql.divided(`(${left.sql})`, `(${right.sql})`) : expr.op === '*' && this.sql.times ? this.sql.times(left.sql, right.sql) : `${left.sql} ${expr.op} ${right.sql}`
        return { is: 'number', sql: `(${sql})`, isFixed: left.isFixed && right.isFixed && expr.op !== '/' }
      }
      case 'reference': {
        const column = this.column(this.nameOf(expr))
        const { name, sort } = column
        if (sort.kind !== 'integer' && sort.kind !== 'decimal' && sort.kind !== 'boolean') throw new NotWritten(`The database keeps ${this.saidOf(name)} as ${inWords(sort)}, and the entry says that it is a number. Let the database give it as a number, for example in a view.`)
        return { is: 'number', sql: this.ifThere(column, this.inFull(column, this.sql.number(name, sort))), isFixed: false }
      }
      case 'call': {
        // of a question over several sources: how many rows stand behind a line in which this source has none
        if (expr.name === 'value_or') return { is: 'number', sql: `coalesce(${this.worked(expr.args[0]!).sql}, ${this.worked(expr.args[1]!).sql})`, isFixed: false }
        if (Object.hasOwn(PARTS, expr.name)) return { is: 'number', sql: this.part(this.nameOf(expr.args[0]!), PARTS[expr.name]!), isFixed: false }
        if (expr.name === RATE_IN_ROW) return { is: 'number', sql: this.rateInRow(expr.args), isFixed: false }
        if (expr.name === WORKING_DAY_IN_ROW) return { is: 'number', sql: this.workingDayOf(expr.args), isFixed: false }
        if (expr.name === 'minute_of') return { is: 'number', sql: this.minuteOf(this.nameOf(expr.args[0]!)), isFixed: false }
        if (expr.name === 'minutes_between') return { is: 'number', sql: this.minutesBetween(this.nameOf(expr.args[0]!), this.nameOf(expr.args[1]!)), isFixed: false }
        if (expr.name !== 'days_between') throw new NotWritten(`"${expr.name}" gives no number in a database.`)
        const [from, to] = expr.args.map((arg) => this.side(arg))
        const day = (side: Side | undefined): string => {
          if (side?.is === 'day') return this.sql.fixedDay(side.day)
          if (side?.is === 'day column') return this.dayIn(side.column)
          throw new NotWritten('Days lie between two days.')
        }
        return { is: 'number', sql: this.sql.daysBetween(day(from), day(to)), isFixed: from?.is === 'day' && to?.is === 'day' }
      }
      default: throw new NotWritten('This is no number.')
    }
  }

  /** Whether its source keeps it in cents or in thousands, and not in full. */
  isKept(path: string): boolean { return this.column(path).kept !== undefined }
  /** What the source keeps in cents or in thousands, as the number that it means. */
  private inFull({ id, kept, sort }: Column, sql: string): string {
    if (kept === undefined) return sql
    const times = (moves: number): string => (moves < 0 ? (this.sql.partOf?.(sql, factorOf(-moves), sort) ?? null) : null) ?? `${sql} * ${factorOf(moves)}`
    if ('moves' in kept) return `(${times(kept.moves)})`
    const currency = this.column(`${id.slice(0, id.lastIndexOf('.') + 1)}${kept.byCurrencyIn}`)
    const code = this.sql.text(currency.name, currency.sort)
    const isOneOf = (codes: readonly string[]): string => `${code} in (${codes.flatMap((one) => [`'${one}'`, `'${one.toLowerCase()}'`]).join(', ')})`
    return `(case when ${isOneOf(COINS[0])} then ${sql} when ${isOneOf(COINS[3])} then ${times(-3)} when ${isOneOf(COINS[4])} then ${times(-4)} else ${times(-2)} end)`
  }

  /**
   * The exchange rate that counts for an amount of this row. Between two currencies that are the same it is 1, also where the source leaves 0 or nothing, and so it is where neither a currency nor a rate
   * stands. One below 0 is written the other way round, as SAP keeps it: -1.08 is what one unit of the other currency is worth.
   */
  private rateInRow([rate, ...sides]: readonly Expr[]): string {
    const { sql } = this.worked(rate!)
    const known = sides.flatMap((side) => (side.kind === 'literal' ? [String(side.value)] : []))
    const columns = sides.flatMap((side) => (side.kind === 'literal' ? [] : [this.column(this.nameOf(side))]))
    const code = ({ name, sort }: Column): string => this.sql.text(name, sort)
    const isThere = columns.map(({ name, sort }) => this.sql.hasValue(name, sort)).join(' and ')
    const turned = this.sql.reciprocal?.(`(-(${sql}))`) ?? this.sql.divided('1', `(-(${sql}))`)
    const own = `case when ${sql} < 0 then ${turned} else nullif(${sql}, 0) end`
    const inDigits = this.sql.rate ?? ((number: string): string => `(${number})`)
    if (columns.length === 0) return inDigits(own)
    const isSame = columns.length > 1 ? `${isThere} and ${this.sql.sameColumns(code(columns[0]!), code(columns[1]!))}` : `${code(columns[0]!)} in (${[known[0]!, known[0]!.toLowerCase()].map((one) => `'${one}'`).join(', ')})`
    return inDigits(`case when ${isSame} then 1 when (${isThere}) or ${sql} <> 0 then ${own} else 1 end`)
  }

  /**
   * How many working days there are from that Monday up to the day of this row: those of the weeks that are over, those of its own week, and without the days on which nobody works.
   */
  private workingDayOf([of, days]: readonly Expr[]): string {
    const counted = String((days as Extract<Expr, { kind: 'literal' }>).value)
    const side = this.side(of!)
    if (side.is === 'day') return `(${numberOfWorkingDay(counted, side.day)})`
    if (side.is !== 'day column') throw new NotWritten('A working day is counted of a day.')
    const { upTo, free } = countedDays(counted)
    const name = this.nameOf(of!)
    const all = upTo[6]!
    const inWeek = upTo.flatMap((count, at) => (count === all ? [] : [`when ${at + 1} then ${count}`]))
    const worked = `${all} * ${this.part(name, 'week')} + ${inWeek.length === 0 ? all : `case ${this.part(name, 'weekday')} ${inWeek.join(' ')} else ${all} end`}`
    const before = this.daysBefore(name, free)
    return `(${worked}${before === '0' ? '' : ` - ${before}`})`
  }
  /** How many of these days there are up to the day of a row, as far as the question asks for it. */
  private daysBefore(name: string, days: readonly string[]): string {
    const column = this.column(name)
    const { first, last } = this.daysOf(column)
    const known = days.filter((day) => day <= first).length
    const open = days.filter((day) => day > first && day <= last)
    if (open.length === 0) return String(known)
    // those of a year stand there as somebody reads them, the newest first
    if (open.length <= MOST_DAYS) return `(case ${open.map((day, at) => `when ${this.withDay(column, '>=', day)} then ${known + at + 1}`).reverse().join(' ')} else ${known} end)`
    const isDayAlone = column.field.type === 'string' && column.field.format === 'date'
    // a day by the clock of the company is a long list of years in some systems, and the first minute of one by the clock of the source is a number like all others
    const own = isDayAlone ? null : this.minutesOfSource(name)
    const since = (time: string): number => Math.round((Date.parse(`${time.replace(' ', 'T')}Z`) - Date.parse(`${FIRST_MONDAY}T00:00:00Z`)) / 60_000)
    const counted = own === null ? this.sql.upTo(this.part(name, 'day'), open.map((day) => parseDay(day)! - parseDay(FIRST_MONDAY)!)) : this.sql.upTo(own.sql, open.map((day) => since(beginOf(day, this.clocksOf(column)))))
    return known === 0 ? counted : `(${known} + ${counted})`
  }

  /** A column whose different values are counted. */
  counted(name: string): string {
    const column = this.column(name)
    const { sort, field } = column
    if (field.type === 'string' && (field.format === 'date' || field.format === 'date-time')) return this.dayIn(column)
    if (sort.kind !== 'text') return this.ifThere(column, column.name)
    return `case when ${this.sql.hasValue(column.name, sort)} then ${this.sql.apart(this.sql.text(column.name, sort))} end`
  }

  private side(expr: Expr): Side {
    if (expr.kind === 'literal') {
      const value = String(expr.value)
      switch (expr.type) {
        case 'text': return { is: 'text', text: value }
        case 'date': return { is: 'day', day: this.realDay(value) }
        case 'whole':
        case 'decimal': return this.worked(expr)
        default: return { is: 'flag', expr }
      }
    }
    if (expr.kind === 'reference') {
      if (expr.reference.root === 'person') return this.ofPerson(expr.reference.field)
      const column = this.column(this.nameOf(expr))
      const { field } = column
      if (field.type === 'integer' || (field.type === 'string' && field.format === 'decimal')) return this.compareNumber(column)
      if (field.type === 'boolean') return { is: 'flag', expr }
      if (field.type === 'string') return field.format === 'date' || field.format === 'date-time' ? { is: 'day column', column } : { is: 'text column', column }
      throw new NotWritten(`${this.saidOf(column.name)} holds several values in one row.`)
    }
    if (expr.kind === 'call' && expr.name === 'today') return { is: 'day', day: this.realDay(this.asking.today) }
    if (expr.kind === 'minus' || expr.kind === 'math' || (expr.kind === 'call' && (IS_NUMBER.has(expr.name) || Object.hasOwn(PARTS, expr.name)))) return this.worked(expr)
    return { is: 'flag', expr }
  }

  /** A column that is only compared stays as it is, so that its index is used. */
  private compareNumber(column: Column): NumberSide {
    const worked = this.worked({ kind: 'reference', reference: { root: 'row', path: [column.id] }, from: 0, to: 0 })
    return column.sort.kind === 'boolean' ? worked : { ...worked, sql: column.name, column }
  }

  private ofPerson(field: 'id' | 'email'): Side {
    const { person } = this.asking
    if (!person) throw new NotWritten('Nobody is asking here, so there is no person whose rows could be meant.')
    if (field === 'id') return { is: 'text', text: person.id }
    if (person.email === null) throw new NotWritten('Nobody knows the email address of the person who asks.')
    return { is: 'address', text: person.email }
  }

  private realDay(day: string): string {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new NotWritten('This is no day.')
    return day
  }

  private place(text: string): string {
    return this.sql.place(this.values.push(text))
  }

  private nameOf(expr: Expr): string {
    const name = columnOf(expr)
    if (name === null) throw new NotWritten('Only a column can stand here.')
    return name
  }

  private column(path: string): Column {
    const at = path.indexOf('.')
    const rows = this.tables.get(at < 0 ? '' : path.slice(0, at))
    if (!rows) throw new NotWritten(`Nobody knows the table of "${path}".`)
    const { fields, table, alias, clocks } = rows
    const name = path.slice(at + 1)
    if (!Object.hasOwn(fields, name)) throw new NotWritten(`This table has no field "${name}".`)
    const field = fields[name]!
    const inEntry = field.column ?? name
    // whether capitals count in a name, the check of the table has asked already
    const there = columnIn(table, inEntry) ?? table.columns.find((column) => column.name.toLowerCase() === inEntry.toLowerCase())
    const own: Column = { id: path, name: `${alias}.${this.sql.quoted(there?.name ?? field.column ?? name)}`, sort: there ?? UNKNOWN_SORT, field, isFilled: there?.nullable === false, clocks }
    if (field.type === 'string' && field.written !== undefined) return this.madeDay(own, field.written)
    const kept = keptOf(field)
    return kept === null ? own : { ...own, kept }
  }

  /** A day that stands there in digits. Where the source keeps a real day by now, that one counts. */
  private madeDay(column: Column, written: WrittenDay): Column {
    const { name, sort } = column
    if (!canWriteDay(sort.kind, written)) return column
    const isInOrder = sort.kind !== 'text' || !this.sql.hasNoOrder?.(sort.type)
    const { day, isWritten } = this.sql.writtenDay(name, sort, written)
    return { ...column, name: day, sort: MADE_DAY, isFilled: false, digits: { name, sort, written, isWritten, isInOrder } }
  }
}

const MADE_DAY: ColumnSort = { kind: 'date', type: 'date' }
/** Whether a column of this kind can keep its days so: a whole number has no lines between its digits. */
export const canWriteDay = (kind: ColumnSort['kind'], written: WrittenDay): boolean => kind === 'text' || (written === 'yyyymmdd' && (kind === 'integer' || kind === 'decimal'))
/** A day beside the digits of a column, which stays as it is, so that its index is used. */
function digitsBeside({ name, sort, written }: Digits, op: CompareOp, day: string): string {
  const digits = written === 'yyyymmdd' ? day.replaceAll('-', '') : day
  return `${name} ${SIGN[op as keyof typeof SIGN]} ${sort.kind === 'text' ? `'${digits}'` : String(Number(digits))}`
}

export const isTrue = (op: CompareOp, left: string, right: string): boolean =>
  op === '==' ? left === right : op === '!=' ? left !== right : op === '<' ? left < right : op === '<=' ? left <= right : op === '>' ? left > right : left >= right

const WORDS: Partial<Record<ColumnSort['kind'], string>> = { text: 'a text', integer: 'a whole number', decimal: 'a number', boolean: 'yes and no', date: 'a day', moment: 'a time', time: 'a time of the day' }
const inWords = ({ kind, type }: ColumnSort): string => WORDS[kind] ?? `"${type}"`
