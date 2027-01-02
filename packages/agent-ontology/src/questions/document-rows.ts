/**
 * Writes conditions and formulas over the rows of documents as expressions of MongoDB (KNW-6, docs/agents/questions.md). It is for documents what `write.ts` is for SQL,
 * and takes the same trees: those of the check of a package and of a question, and nothing else.
 *
 * It looks at rows that `documents.ts` has read already: a field that is asked for stands in them once, with a value of its sort or with nothing. So a condition is
 * true or not true. What is empty fits no comparison, and "not" is everything else.
 */
import { FIRST_MONDAY, type DayPart, ON_LAST_DAY, ON_LAST_PERIOD } from '@nexgile/agent-spec/asked'
import { parseDay, type Expr } from '@nexgile/agent-spec/expr'
import { COINS, columnOf, type Columns, columnsIn, factorOf, type Kept, keptOf, RATE_IN_ROW, WORKING_DAY_IN_ROW } from '@nexgile/agent-spec/meanings'
import { countedDays, numberOfWorkingDay } from '@nexgile/agent-spec/working-days'
import { columnOf as columnIn } from '../from-sql/describe.ts'
import { beginOf, dayAfter, FAR, type Clocks } from './clock.ts'
import { allOf, Beside, chosen, dayAt, dayIn, dayOf, daysFrom, divided, flagIn, isThere, moment, momentIn, named, number, numberIn, patternOf, textIn, withinTime, type Part } from './documents.ts'
import { FLIPPED, IS_NUMBER, isTrue, NotWritten, PARTS, textOf, type AskedRows, type Asking, type CompareOp } from './write.ts'

/** What stands in a row: a text, a number, yes or no, a day as its midnight, or a time. */
export type FieldSort = 'text' | 'number' | 'flag' | 'day' | 'time'
export interface DocumentField {
  /** The name of the table in the question, `t0`. */
  as: string
  /** The field of the business object. */
  name: string
  /** Where the documents have it, with the lists on the way: `lines[].sku`. */
  path: string
  sort: FieldSort
  /** Its days stand there as `20261104`. */
  isInDigits: boolean
  /** The source keeps cents or thousands of it. */
  kept: Kept | null
  /** What the documents hold there, as far as somebody looked: `string or uuid`. */
  type: string
  clocks: Clocks
}
type Side =
  | { is: 'text field' | 'day field' | 'flag field'; field: DocumentField }
  | { is: 'flag'; part: Part }
  | { is: 'text' | 'address'; text: string }
  | { is: 'day'; day: string }
  | { is: 'number'; part: Part; /** The field alone. */ field: DocumentField | null; /** A number of the question. */ fixed: string | null }

const OP: Record<Exclude<CompareOp, '!='>, string> = { '==': '$eq', '<': '$lt', '<=': '$lte', '>': '$gt', '>=': '$gte' }
/** A value of a question inside of an expression: never the name of a field, also when it begins with "$". */
export const fixed = (beside: Beside): Part => ({ $literal: beside })
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const ID = /^[0-9a-f]{24}$/i

const sortOf = (field: Columns[string]): FieldSort => {
  if (field.type === 'integer') return 'number'
  if (field.type === 'boolean') return 'flag'
  if (field.type !== 'string') throw new NotWritten('A field that holds several values in one row cannot be asked for here.')
  return field.format === 'decimal' ? 'number' : field.format === 'date' ? 'day' : field.format === 'date-time' ? 'time' : 'text'
}
const mayBeBinary = ({ type }: DocumentField): boolean => /\b(uuid|binData)\b/.test(type)

/** The texts of a question, each of them once. */
export class Texts {
  readonly values: string[] = []

  beside(text: string, kind: Beside['kind'] = 'text', written = text): Beside {
    const known = this.values.indexOf(text)
    return new Beside(kind, written, known < 0 ? this.values.push(text) - 1 : known)
  }
}

export class DocumentRows {
  /** Which fields of each table a question needs, and of which times the day by the clock of the company. */
  private readonly needed = new Map<string, Map<string, { field: DocumentField; value: boolean; day: boolean }>>()
  /** Where the row of a table stands now: `$t0`, or `$$t1` while it is one of a list. */
  private readonly places = new Map<string, string>()
  private readonly tables: ReadonlyMap<string, AskedRows>
  private readonly asking: Asking
  readonly texts: Texts

  constructor(tables: ReadonlyMap<string, AskedRows>, asking: Asking, texts = new Texts()) {
    this.tables = tables
    this.asking = asking
    this.texts = texts
  }

  /** While `write` runs, the row of this table is one of a list. */
  among<T>(as: string, write: () => T): T {
    this.places.set(as, `$$${as}`)
    try {
      return write()
    } finally {
      this.places.delete(as)
    }
  }

  /** The fields of a row, each read once. `place`: where the documents have a path. */
  row(as: string, place: (path: string) => string): Part {
    const row: { [name: string]: Part } = {}
    for (const { field, value, day } of this.needed.get(as)?.values() ?? []) {
      const at = place(field.path)
      if (value) row[field.name] = this.inFull(field, this.read(field, at), place)
      if (day) row[dayName(field)] = dayOf(this.read(field, at), field.clocks.to)
    }
    return orNothing(row)
  }
  private read(field: DocumentField, at: string): Part {
    switch (field.sort) {
      case 'text': return textIn(at, mayBeBinary(field))
      case 'number': return numberIn(at)
      case 'flag': return flagIn(at)
      case 'day': return dayIn(at, field.clocks.from, field.isInDigits)
      default: return momentIn(at, field.clocks.from)
    }
  }
  /** What the source keeps in cents or in thousands, as the number that it means. */
  private inFull({ as, kept }: DocumentField, of: Part, place: (path: string) => string): Part {
    if (kept === null) return of
    const times = (moves: number): Part => ({ $multiply: [of, number(factorOf(moves))] })
    if ('moves' in kept) return times(kept.moves)
    const currency = this.field(`${as}.${kept.byCurrencyIn}`)
    const code = textIn(place(currency.path), mayBeBinary(currency))
    const isOneOf = (codes: readonly string[]): Part => ({ $in: [code, codes.flatMap((one) => [one, one.toLowerCase()])] })
    return { $switch: { branches: [{ case: isOneOf(COINS[0]), then: of }, { case: isOneOf(COINS[3]), then: times(-3) }, { case: isOneOf(COINS[4]), then: times(-4) }], default: times(-2) } }
  }
  /** A row that is not there: each of its fields is nothing. */
  nobody(as: string): Part {
    return orNothing(Object.fromEntries([...(this.needed.get(as)?.values() ?? [])].flatMap(({ field, value, day }) => [...(value ? [[field.name, null] as const] : []), ...(day ? [[dayName(field), null] as const] : [])])))
  }

  field(path: string, own = ''): DocumentField {
    const at = path.indexOf('.')
    const as = at < 0 ? own : path.slice(0, at)
    const table = this.tables.get(as)
    if (!table) throw new NotWritten(`Nobody knows the table of "${path}".`)
    const name = path.slice(at + 1)
    if (!Object.hasOwn(table.fields, name)) throw new NotWritten(`This table has no field "${name}".`)
    const of = table.fields[name]!
    const written = of.column ?? name
    // the database takes such a name for an operator or for no name at all, and its driver takes the last one for a value of its own
    if ([name, ...written.split('.')].some((part) => part === '' || part.startsWith('$') || part.includes('\u0000') || part === '_bsontype')) throw new NotWritten(`The field "${written}" has a name that no question to documents can hold.`)
    return { as, name, path: written, sort: sortOf(of), isInDigits: of.type === 'string' && of.written === 'yyyymmdd', kept: keptOf(of), type: columnIn(table.table, written)?.type ?? '', clocks: table.clocks }
  }

  /** Where the value of a field stands. */
  value(field: DocumentField): string {
    this.need(field).value = true
    return `${this.places.get(field.as) ?? `$${field.as}`}.${field.name}`
  }
  /** Its day by the clock of the company, as midnight in UTC. */
  day(field: DocumentField): string {
    // a day that a system keeps at midnight stays this day by every clock
    if (field.sort === 'day') return this.value(field)
    if (field.sort !== 'time') throw new NotWritten(`"${field.name}" is no day.`)
    this.need(field).day = true
    return `${this.places.get(field.as) ?? `$${field.as}`}.${dayName(field)}`
  }
  private need(field: DocumentField): { value: boolean; day: boolean } {
    const fields = this.needed.get(field.as) ?? new Map<string, { field: DocumentField; value: boolean; day: boolean }>()
    this.needed.set(field.as, fields)
    const need = fields.get(field.name) ?? { field, value: false, day: false }
    fields.set(field.name, need)
    return need
  }

  /** True for the rows that fit, and false for all others. `own`: the table whose fields stand in it without the name of a table. */
  condition(expr: Expr, own = ''): Part {
    switch (expr.kind) {
      case 'not': return { $not: [this.condition(expr.of, own)] }
      case 'logic': return { [`$${expr.op}`]: partsOf(expr, expr.op).map((part) => this.condition(part, own)) }
      case 'compare': return this.compared(expr, own)
      case 'literal': return expr.value === 'true' || (expr.value as unknown) === true
      case 'reference': return { $eq: [this.value(this.field(nameOf(expr), own)), true] }
      case 'call': return this.called(expr, own)
      default: throw new NotWritten('This is no condition.')
    }
  }

  private called(expr: Extract<Expr, { kind: 'call' }>, own: string): Part {
    const [first, ...others] = expr.args
    switch (expr.name) {
      case 'is_missing': return { $eq: [this.value(this.field(nameOf(first!), own)), null] }
      case 'one_of': return { $or: others.map((other) => this.compared({ kind: 'compare', op: '==', left: first!, right: other, from: expr.from, to: expr.to }, own)) }
      case 'starts_with':
      case 'contains': {
        const [whole, part] = [this.letters(first!, own), this.letters(others[0]!, own)]
        const found: Part = { [expr.name === 'contains' ? '$gte' : '$eq']: [{ $indexOfCP: [whole.part, part.part] }, 0] }
        const mayBeEmpty = [whole, part].filter(({ isFixed }) => !isFixed).map((one) => isThere(one.part))
        return mayBeEmpty.length === 0 ? found : chosen(allOf(mayBeEmpty), found, false)
      }
      // of a question: big and small letters are the same for whoever asks
      case 'same_word': return this.anyCase(this.field(nameOf(first!), own), textOf(others[0]!), 'whole')
      case 'begins_word': return this.anyCase(this.field(nameOf(first!), own), textOf(others[0]!), 'begin')
      case 'holds_word': return this.anyCase(this.field(nameOf(first!), own), textOf(others[0]!), 'inside')
      // a collection would have to be read twice
      case ON_LAST_DAY: {
        const day = nameOf(first!).split('.').at(-1)!
        throw new NotWritten(`Each row says how it stood on one day, so the days are not added up, and this source cannot look for the last day by itself. Name one day, as in ${day} = '2026-12-31', or make a line for each day with GROUP BY ${day}.`)
      }
      case ON_LAST_PERIOD: {
        const names = columnsIn(first!).map((name) => name.split('.').at(-1)!)
        throw new NotWritten(`Each row says how it stood in one period, so the periods are not added up, and this source cannot look for the last one by itself. Name one, as in ${names.map((name) => `${name} = …`).join(' AND ')}, or make a line for each with GROUP BY ${names.join(', ')}.`)
      }
      default: throw new NotWritten(`"${expr.name}" is not possible in a condition over rows.`)
    }
  }
  private anyCase(field: DocumentField, text: string, where: 'whole' | 'begin' | 'inside'): Part {
    return { $regexMatch: { input: this.asLetters(field), regex: fixed(this.pattern(text, where)), options: 'i' } }
  }
  pattern(text: string, where: 'whole' | 'begin' | 'inside'): Beside {
    return this.texts.beside(text, 'pattern', `${where === 'inside' ? '' : '^'}${patternOf(text)}${where === 'whole' ? '\\z' : ''}`)
  }
  /** A field whose values are all texts. An operator for texts fails at another value. */
  private asLetters(field: DocumentField): Part {
    if (field.sort !== 'text') throw new NotWritten('Only texts have a beginning.')
    const at = this.value(field)
    return mayBeBinary(field) ? chosen({ $eq: [{ $type: at }, 'string'] }, at) : at
  }
  private letters(expr: Expr, own: string): { part: Part; isFixed: boolean } {
    const side = this.side(expr, own)
    if (side.is === 'text field') return { part: this.asLetters(side.field), isFixed: false }
    if (side.is === 'text' || side.is === 'address') return { part: fixed(this.texts.beside(side.text)), isFixed: true }
    throw new NotWritten('Only texts have a beginning.')
  }

  private compared(expr: Extract<Expr, { kind: 'compare' }>, own: string): Part {
    // empty rows fit "!=", as they fit "not (… == …)"
    if (expr.op === '!=') return { $not: [this.compared({ ...expr, op: '==' }, own)] }
    const [op, left, right] = this.sides(expr, own)
    const sign = OP[op as keyof typeof OP]
    const flag = (side: Side): Part => {
      if (side.is === 'flag') return side.part
      if (side.is === 'flag field') return { $eq: [this.value(side.field), true] }
      throw new NotWritten('Only yes and no can be compared with yes and no.')
    }
    const both = (parts: readonly Part[], mayBeEmpty: readonly Part[]): Part => allOf([...mayBeEmpty.map(isThere), { [sign]: [...parts] }])
    if (left.is === 'flag' || right.is === 'flag' || left.is === 'flag field' || right.is === 'flag field') return { $eq: [flag(left), flag(right)] }
    if (left.is === 'day' && right.is === 'day') return isTrue(op, left.day, right.day)
    if (left.is === 'day field' && right.is === 'day') return this.withDay(left.field, op, right.day)
    if (left.is === 'day field' && right.is === 'day field') { const days = [this.day(left.field), this.day(right.field)]; return both(days, days) }
    if (left.is === 'number' && right.is === 'number') return both([left.part, right.part], [left, right].filter((side) => side.fixed === null).map(({ part }) => part))
    if (op === '==' && left.is === 'text field') {
      const at = this.value(left.field)
      if (right.is === 'text') return this.sameText(left.field, right.text)
      if (right.is === 'address') return this.anyCase(left.field, right.text, 'whole')
      if (right.is === 'text field') return both([at, this.value(right.field)], [at])
    }
    if (op === '==' && (left.is === 'text' || left.is === 'address') && (right.is === 'text' || right.is === 'address')) return left.text === right.text
    throw new NotWritten('These two cannot be compared in a database.')
  }
  /** What a comparison is about, with the value of the question on its right side. */
  sides(expr: Extract<Expr, { kind: 'compare' }>, own: string): [CompareOp, Side, Side] {
    const [left, right] = [this.side(expr.left, own), this.side(expr.right, own)]
    const isFixed = (side: Side) => side.is === 'text' || side.is === 'address' || side.is === 'day' || (side.is === 'number' && side.fixed !== null)
    return isFixed(left) && !isFixed(right) ? [FLIPPED[expr.op], right, left] : [expr.op, left, right]
  }

  private sameText(field: DocumentField, text: string): Part {
    const value = fixed(this.texts.beside(text))
    // an id that a database or a program has made is the same one in big and in small letters
    const others: Part[] = [...(ID.test(text) && /objectId/.test(field.type) ? [text.toLowerCase()] : []), ...(UUID.test(text) && mayBeBinary(field) ? [new Beside('uuid', text.toLowerCase())] : [])]
    return others.length === 0 ? { $eq: [this.value(field), value] } : { $in: [this.value(field), [value, ...others]] }
  }

  /** A day beside a time is everything from its first moment to the first one of the next day, so that nobody works out the day of each time. */
  private withDay(field: DocumentField, op: CompareOp, day: string): Part {
    const at = this.value(field)
    const begin = (one: string): Beside => (field.sort === 'day' ? dayAt(one) : beginAt(one, field.clocks.to))
    // nothing comes after the last day there is, and nothing before the first one. What is empty comes before every day
    const from = day === FAR.first ? isThere(at) : { $gte: [at, begin(day)] }
    const until = day === FAR.last ? isThere(at) : { $lt: [at, begin(dayAfter(day))] }
    switch (op) {
      case '==': return field.sort === 'day' ? { $eq: [at, begin(day)] } : { $and: [from, until] }
      case '>=': return from
      case '>': return day === FAR.last ? { $literal: false } : { $gte: [at, begin(dayAfter(day))] }
      case '<': return day === FAR.first ? { $literal: false } : { $and: [isThere(at), { $lt: [at, begin(day)] }] }
      default: return { $and: [isThere(at), until] }
    }
  }

  /** The number of a day, or of a part of it, for groups and for an order. `partRead` makes a word of it again. */
  part(path: string, part: DayPart, own = ''): Part {
    const day = this.day(this.field(path, own))
    const days = daysFrom(dayAt(FIRST_MONDAY), day)
    const months: Part = { $add: [{ $multiply: [{ $year: day }, 12] }, { $month: day }, -1] }
    switch (part) {
      case 'year': return { $year: day }
      case 'quarter': return { $toLong: { $floor: { $divide: [months, 3] } } }
      case 'month': return months
      case 'week': return { $toLong: { $floor: { $divide: [days, 7] } } }
      case 'day': return days
      case 'quarter_of_year': return { $toLong: { $ceil: { $divide: [{ $month: day }, 3] } } }
      case 'month_of_year': return { $month: day }
      case 'weekday': return { $isoDayOfWeek: day }
      default: return { $dayOfMonth: day }
    }
  }
  /** The minutes since the first moment of that Monday, for a time that is shown. */
  minutes(path: string): Part {
    const field = this.field(path)
    if (field.sort === 'day') return { $multiply: [daysFrom(dayAt(FIRST_MONDAY), this.value(field)), 1440] }
    const near = (time: string): Part => named('p', { $dateToParts: { date: time, timezone: field.clocks.to } }, (parts) => ({ $dateFromParts: { year: `${parts}.year`, month: `${parts}.month`, day: `${parts}.day`, hour: `${parts}.hour`, minute: `${parts}.minute` } }))
    const local = withinTime(this.value(field), (time) => ({ $min: [time, moment(`${FAR.last} 23:59:59`)] }), (time) => ({ $max: [time, dayAt(FAR.first)] }), near)
    return { $toLong: { $divide: [{ $subtract: [local, dayAt(FIRST_MONDAY)] }, 60_000] } }
  }
  /** The whole minutes since 1970, by the clock of UTC. */
  private minuteOf(path: string, own: string): Part {
    const field = this.field(path, own)
    if (field.sort !== 'time') throw new NotWritten(`"${field.name}" is a day without a time, so nobody knows the minutes. Count the days with days_between(start, end).`)
    return { $toLong: { $floor: { $divide: [{ $toLong: this.value(field) }, 60_000] } } }
  }
  /** What stands in a field, for a line of an answer. */
  shown(path: string): Part {
    const field = this.field(path)
    if (field.sort === 'time' || field.sort === 'day') return this.minutes(path)
    return field.sort === 'flag' ? named('f', this.value(field), (flag) => chosen({ $eq: [flag, null] }, null, chosen(flag, 1, 0))) : this.value(field)
  }
  /** A field whose different values are counted. */
  counted(path: string): Part {
    const field = this.field(path)
    return field.sort === 'time' ? this.day(field) : this.value(field)
  }

  number(expr: Expr, own = ''): Part {
    return this.worked(expr, own).part
  }
  private worked(expr: Expr, own: string): Extract<Side, { is: 'number' }> {
    const made = (part: Part, fixedAs: string | null = null, field: DocumentField | null = null) => ({ is: 'number' as const, part, fixed: fixedAs, field })
    switch (expr.kind) {
      case 'literal': {
        const digits = String(expr.value)
        if (!/^-?\d{1,30}(?:\.\d{1,30})?$/.test(digits)) throw new NotWritten('This is no number.')
        return made(number(digits), digits)
      }
      case 'minus': return made({ $multiply: [this.worked(expr.of, own).part, -1] })
      case 'math': {
        const [left, right] = [this.worked(expr.left, own).part, this.worked(expr.right, own).part]
        return made(expr.op === '/' ? divided(left, right) : { [MATH[expr.op]]: [left, right] })
      }
      case 'reference': {
        const field = this.field(nameOf(expr), own)
        if (field.sort === 'flag') return made(this.shown(`${field.as}.${field.name}`))
        if (field.sort !== 'number') throw new NotWritten(`"${field.name}" is no number.`)
        return made(this.value(field), null, field)
      }
      case 'call': {
        if (Object.hasOwn(PARTS, expr.name)) return made(this.part(nameOf(expr.args[0]!), PARTS[expr.name]!, own))
        if (expr.name === RATE_IN_ROW) return made(this.rateInRow(expr.args, own))
        if (expr.name === WORKING_DAY_IN_ROW) return made(this.workingDayOf(expr.args, own))
        if (expr.name === 'minute_of') return made({ $subtract: [this.minuteOf(nameOf(expr.args[0]!), own), parseDay(FIRST_MONDAY)! * 1440] })
        if (expr.name === 'minutes_between') {
          const [from, to] = expr.args.map((arg) => this.minuteOf(nameOf(arg), own))
          return made({ $subtract: [to!, from!] })
        }
        if (expr.name !== 'days_between') throw new NotWritten(`"${expr.name}" gives no number in a database.`)
        const [from, to] = expr.args.map((arg): Part => {
          const side = this.side(arg, own)
          if (side.is === 'day') return dayAt(side.day)
          if (side.is === 'day field') return this.day(side.field)
          throw new NotWritten('Days lie between two days.')
        })
        return made(daysFrom(from!, to!))
      }
      default: throw new NotWritten('This is no number.')
    }
  }

  /** How many working days there are from that Monday up to the day of this row, as `write.ts` has it. */
  private workingDayOf([of, days]: readonly Expr[], own: string): Part {
    const counted = String((days as Extract<Expr, { kind: 'literal' }>).value)
    const side = this.side(of!, own)
    if (side.is === 'day') return number(String(numberOfWorkingDay(counted, side.day)))
    if (side.is !== 'day field') throw new NotWritten('A working day is counted of a day.')
    const { upTo, free } = countedDays(counted)
    const first = parseDay(FIRST_MONDAY)!
    const since = (day: string): number => parseDay(day)! - first
    const switched = (of: ReadonlyArray<{ since: number; then: Part }>, otherwise: Part, day: string): Part =>
      of.length === 0 ? otherwise : { $switch: { branches: of.toReversed().map((one) => ({ case: { $gte: [day, one.since] }, then: one.then })), default: otherwise } }
    return named('d', daysFrom(dayAt(FIRST_MONDAY), this.day(side.field)), (day) => named('w', { $toLong: { $floor: { $divide: [day, 7] } } }, (week) => {
      const years = [...Map.groupBy(free.map((one, at) => ({ since: since(one), year: one.slice(0, 4), count: at + 1 })), ({ year }) => year).values()]
      const before = switched(years.map(([begin, ...more]) => ({ since: begin!.since, then: switched(more.map((one) => ({ since: one.since, then: one.count })), begin!.count, day) })), 0, day)
      const all = upTo[6]!
      const inWeek = named('n', { $subtract: [day, { $multiply: [week, 7] }] }, (weekday): Part => {
        const some = upTo.flatMap((count, at) => (count === all ? [] : [{ case: { $eq: [weekday, at] }, then: count }]))
        return some.length === 0 ? all : { $switch: { branches: some, default: all } }
      })
      return chosen({ $eq: [{ $ifNull: [day, null] }, null] }, null, { $subtract: [{ $add: [{ $multiply: [week, all] }, inWeek] }, before] })
    }))
  }
  /** The exchange rate that counts for an amount of this row, as `write.ts` has it. */
  private rateInRow([rate, ...sides]: readonly Expr[], own: string): Part {
    const known = sides.flatMap((side) => (side.kind === 'literal' ? [String(side.value)] : []))
    const columns = sides.flatMap((side) => (side.kind === 'literal' ? [] : [this.value(this.field(nameOf(side), own))]))
    return named('r', this.worked(rate!, own).part, (value) => {
      const isNone: Part = { $in: [value, [null, 0]] }
      const written = chosen(isNone, null, chosen({ $lt: [value, 0] }, { $divide: [-1, value] }, value))
      if (columns.length === 0) return written
      const isThere: Part = { $and: columns.map((code) => ({ $ne: [{ $ifNull: [code, null] }, null] })) }
      const isSame: Part = columns.length > 1 ? { $and: [isThere, { $eq: columns }] } : { $in: [{ $ifNull: [columns[0]!, null] }, [known[0]!, known[0]!.toLowerCase()]] }
      return chosen(isSame, 1, chosen({ $or: [isThere, { $not: [isNone] }] }, written, 1))
    })
  }

  private side(expr: Expr, own: string): Side {
    if (expr.kind === 'literal') {
      const value = String(expr.value)
      switch (expr.type) {
        case 'text': return { is: 'text', text: value }
        case 'date': return { is: 'day', day: realDay(value) }
        case 'whole':
        case 'decimal': return this.worked(expr, own)
        default: return { is: 'flag', part: value === 'true' }
      }
    }
    if (expr.kind === 'reference') {
      if (expr.reference.root === 'person') return this.ofPerson(expr.reference.field)
      const field = this.field(nameOf(expr), own)
      return field.sort === 'number' ? this.worked(expr, own) : { is: field.sort === 'text' ? 'text field' : field.sort === 'flag' ? 'flag field' : 'day field', field }
    }
    if (expr.kind === 'call' && expr.name === 'today') return { is: 'day', day: realDay(this.asking.today) }
    if (expr.kind === 'minus' || expr.kind === 'math' || (expr.kind === 'call' && (IS_NUMBER.has(expr.name) || Object.hasOwn(PARTS, expr.name)))) return this.worked(expr, own)
    return { is: 'flag', part: this.condition(expr, own) }
  }
  private ofPerson(field: 'id' | 'email'): Side {
    const { person } = this.asking
    if (!person) throw new NotWritten('Nobody is asking here, so there is no person whose rows could be meant.')
    if (field === 'id') return { is: 'text', text: person.id }
    if (person.email === null) throw new NotWritten('Nobody knows the email address of the person who asks.')
    return { is: 'address', text: person.email }
  }
}

const MATH = { '+': '$add', '-': '$subtract', '*': '$multiply' } as const
/** A row that is only counted has no field, and an empty document has a form of its own. */
const orNothing = (row: { [name: string]: Part }): Part => (Object.keys(row).length === 0 ? { $literal: {} } : row)
const dayName = ({ name }: DocumentField): string => `day of ${name}`
/** The first moment of a day by this clock, in UTC. */
export const beginAt = (day: string, clock: string): Beside => moment(beginOf(day, { from: 'UTC', to: clock }))

/** `a and b and c` as three parts. */
export const partsOf = (expr: Expr, op: 'and' | 'or'): Expr[] => (expr.kind === 'logic' && expr.op === op ? [...partsOf(expr.left, op), ...partsOf(expr.right, op)] : [expr])
export const nameOf = (expr: Expr): string => {
  const name = columnOf(expr)
  if (name === null) throw new NotWritten('Only a column can stand here.')
  return name
}
const realDay = (day: string): string => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new NotWritten('This is no day.')
  return day
}
