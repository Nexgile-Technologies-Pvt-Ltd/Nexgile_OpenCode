/**
 * Writes a condition or a formula over the rows of a table for one database (DAT-4, docs/agents/questions.md). It takes the trees that the check of
 * a package gives (`checkRows`, `checkNumber` of `@nexgile/agent-spec/meanings`), and nothing else: a column stands in the query by the name that
 * the database has for it, a text goes beside the query, and days and numbers are put together from their digits.
 *
 * A part of a condition is true or not true. A column that is empty fits no comparison, except for "!=" and "not", also where a database would say
 * that it does not know.
 */
import type { Expr } from '@nexgile/agent-spec/expr'
import { columnOf, type Columns } from '@nexgile/agent-spec/meanings'
import { columnOf as columnIn, type TableDescription } from '../from-sql/describe.ts'
import { UNKNOWN_SORT, type ColumnSort } from '../from-sql/plain.ts'
import { beginOf, dayAfter, shiftsOf, type Clocks } from './clock.ts'
import type { QuestionSql } from './sql.ts'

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
}

type CompareOp = Extract<Expr, { kind: 'compare' }>['op']
const FLIPPED: Record<CompareOp, CompareOp> = { '==': '==', '!=': '!=', '<': '>', '<=': '>=', '>': '<', '>=': '<=' }
const SIGN: Record<Exclude<CompareOp, '!='>, string> = { '==': '=', '<': '<', '<=': '<=', '>': '>', '>=': '>=' }
const [ALWAYS, NEVER] = ['1 = 1', '1 = 0']

interface Column {
  /** The field of the business object. */
  id: string
  /** As it stands in the query, with the name of its table. */
  name: string
  sort: ColumnSort
  field: Columns[string]
}
type Side =
  | { is: 'text column'; column: Column }
  | { is: 'day column'; column: Column }
  | { is: 'flag'; expr: Expr }
  | { is: 'text'; text: string }
  | { is: 'address'; text: string }
  | { is: 'day'; day: string }
  | { is: 'number'; sql: string; /** It is always there. */ isFixed: boolean }

/**
 * `values`: the texts beside the query, in the order in which their places stand in it. So what is written first has to stand first. Several
 * tables of one query have a writer each, and share the list.
 */
export class RowsWriter {
  readonly values: string[]
  private readonly sql: QuestionSql
  private readonly asking: Asking
  private readonly own: AskedRows

  constructor(sql: QuestionSql, rows: AskedRows, asking: Asking, values: string[] = []) {
    this.sql = sql
    this.own = rows
    this.asking = asking
    this.values = values
  }

  from(): string {
    const { table, alias } = this.own
    return `${this.sql.quoted(table.schema)}.${this.sql.quoted(table.name)} ${alias}`
  }

  /** A condition that is true for the rows that fit. For the others it is not true, or nothing. */
  condition(expr: Expr): string {
    return this.asked(expr, true)
  }

  /** Only the rows of these days, the first and the last one among them. */
  between(name: string, first: string, last: string): string {
    const column = this.column(name)
    return `${this.withDay(column, '>=', first)} and ${this.withDay(column, '<=', last)}`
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
    if (left.is === 'day column' && right.is === 'day') return this.wanted(wanted, [left.column.name], () => this.withDay(left.column, op, right.day))
    if (left.is === 'day column' && right.is === 'day column') return this.wanted(wanted, [left.column.name, right.column.name], () => `${this.dayIn(left.column)} ${sign} ${this.dayIn(right.column)}`)
    if (left.is === 'number' && right.is === 'number') return this.wanted(wanted, [left, right].filter(({ isFixed }) => !isFixed).map(({ sql }) => sql), () => `${left.sql} ${sign} ${right.sql}`)
    if (op === '==' && left.is === 'text column') {
      const { name, sort } = left.column
      if (right.is === 'text') return this.wanted(wanted, [name], () => this.sql.same(name, sort, () => this.place(right.text)))
      if (right.is === 'address') return this.wanted(wanted, [name], () => this.sql.sameAddress(name, sort, () => this.place(right.text)))
      if (right.is === 'text column') {
        const other = right.column
        // two that are blank are not the same thing
        return this.wanted(wanted, [name, other.name], () => `(${this.sql.hasValue(name, sort)} and ${this.sql.sameColumns(this.sql.text(name, sort), this.sql.text(other.name, other.sort))})`)
      }
    }
    if (op === '==' && (left.is === 'text' || left.is === 'address') && (right.is === 'text' || right.is === 'address')) return (left.text === right.text) === wanted ? ALWAYS : NEVER
    throw new NotWritten('These two cannot be compared in a database.')
  }

  /** A day beside a column. The column stays as it is, so that its index is used: a day is everything from its first moment to the first one of the next day. */
  private withDay(column: Column, op: CompareOp, day: string): string {
    const { name, sort, field } = column
    if (this.sql.timeSort(this.timed(column)) === 'day') return `${name} ${SIGN[op as keyof typeof SIGN]} ${this.sql.fixedDay(day)}`
    const isDayAlone = field.type === 'string' && field.format === 'date'
    const begin = (one: string) => this.sql.fixedTime(isDayAlone ? `${one} 00:00:00` : beginOf(one, this.clocksOf(sort)), sort)
    switch (op) {
      case '==': return `(${name} >= ${begin(day)} and ${name} < ${begin(dayAfter(day))})`
      case '>=': return `${name} >= ${begin(day)}`
      case '>': return `${name} >= ${begin(dayAfter(day))}`
      case '<': return `${name} < ${begin(day)}`
      default: return `${name} < ${begin(dayAfter(day))}`
    }
  }

  private clocksOf(sort: ColumnSort): Clocks {
    const { from, to } = this.own.clocks
    return { from: this.sql.timeSort(sort) === 'instant' ? 'UTC' : from, to }
  }

  /** The day of a column in each row, by the clock of the company. */
  dayIn(column: Column): string {
    const { name, sort, field } = column
    const kind = this.sql.timeSort(this.timed(column))
    if (kind === 'day') return name
    // a day that a system keeps at midnight stays this day by every clock
    if (field.type === 'string' && field.format === 'date') return this.sql.dayOf(name)
    const time = kind === 'instant' ? this.sql.inUtc(name) : name
    const shifts = shiftsOf(this.clocksOf(sort), this.asking.today)
    if (shifts.length === 1) return this.sql.dayOf(shifts[0]!.minutes === 0 ? time : this.sql.later(time, String(shifts[0]!.minutes)))
    const local: ColumnSort = { kind: 'moment', type: kind === 'instant' ? '' : sort.type }
    const minutes = `case ${shifts.map(({ since, minutes }) => (since === null ? `else ${minutes}` : `when ${time} >= ${this.sql.fixedTime(since, local)} then ${minutes}`)).join(' ')} end`
    return this.sql.dayOf(this.sql.later(time, `(${minutes})`))
  }

  /** The sort of a column that holds a day or a time, or a sentence that says what to do about one that does not. */
  private timed({ sort, name, field }: Column): ColumnSort {
    if (sort.kind === 'date' || sort.kind === 'moment') return sort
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

  private worked(expr: Expr): Extract<Side, { is: 'number' }> {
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
        const sql = expr.op === '/' ? this.sql.divided(`(${left.sql})`, `(${right.sql})`) : `${left.sql} ${expr.op} ${right.sql}`
        return { is: 'number', sql: `(${sql})`, isFixed: left.isFixed && right.isFixed && expr.op !== '/' }
      }
      case 'reference': {
        const { name, sort } = this.column(this.nameOf(expr))
        if (sort.kind !== 'integer' && sort.kind !== 'decimal' && sort.kind !== 'boolean') throw new NotWritten(`The database keeps ${this.saidOf(name)} as ${inWords(sort)}, and the entry says that it is a number. Let the database give it as a number, for example in a view.`)
        return { is: 'number', sql: this.sql.number(name, sort), isFixed: false }
      }
      case 'call': {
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

  /** A column whose different values are counted. */
  counted(name: string): string {
    const column = this.column(name)
    const { sort, field } = column
    if (field.type === 'string' && (field.format === 'date' || field.format === 'date-time')) return this.dayIn(column)
    if (sort.kind !== 'text') return column.name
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
    if (expr.kind === 'minus' || expr.kind === 'math' || (expr.kind === 'call' && expr.name === 'days_between')) return this.worked(expr)
    return { is: 'flag', expr }
  }

  /** A column that is only compared stays as it is, so that its index is used. */
  private compareNumber(column: Column): Side {
    const worked = this.worked({ kind: 'reference', reference: { root: 'row', path: [column.id] }, from: 0, to: 0 })
    return column.sort.kind === 'boolean' ? worked : { ...worked, sql: column.name }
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

  private column(name: string): Column {
    const { fields, table, alias } = this.own
    if (!Object.hasOwn(fields, name)) throw new NotWritten(`This table has no field "${name}".`)
    const field = fields[name]!
    const written = field.column ?? name
    // whether capitals count in a name, the check of the table has asked already
    const own = columnIn(table, written) ?? table.columns.find((column) => column.name.toLowerCase() === written.toLowerCase())
    return { id: name, name: `${alias}.${this.sql.quoted(own?.name ?? field.column ?? name)}`, sort: own ?? UNKNOWN_SORT, field }
  }
}

const isTrue = (op: CompareOp, left: string, right: string): boolean =>
  op === '==' ? left === right : op === '!=' ? left !== right : op === '<' ? left < right : op === '<=' ? left <= right : op === '>' ? left > right : left >= right

const WORDS: Partial<Record<ColumnSort['kind'], string>> = { text: 'a text', integer: 'a whole number', decimal: 'a number', boolean: 'yes and no', date: 'a day', moment: 'a time', time: 'a time of the day' }
const inWords = ({ kind, type }: ColumnSort): string => WORDS[kind] ?? `"${type}"`
