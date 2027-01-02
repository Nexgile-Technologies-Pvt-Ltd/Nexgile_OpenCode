/**
 * What a question comes to, worked out without a database and without SQL (DAT-5): the rows of the tables one by one, and exact numbers. The program that
 * writes the SQL is held against it, so nothing of that program is used here except the arithmetic of fractions, which has tests of its own.
 */
import { type CheckedColumn, type CheckedKey, type CheckedQuestion, type CheckedTable, everyTableOf, FIRST_MONDAY, ON_LAST_DAY, ON_LAST_PERIOD, placesOfLevel } from '@nexgile/agent-spec/asked'
import { clockAt, minuteOf, parseDay, parseMoment, writeDay, type Expr } from '@nexgile/agent-spec/expr'
import { commonKeyMaker } from '@nexgile/agent-spec/key-rules'
import { columnOf as pathOf, type Columns, columnsIn, factorOf, keptOf, placesOfCoin, RATE_IN_ROW, WORKING_DAY_IN_ROW } from '@nexgile/agent-spec/meanings'
import type { KeyReading, ObjectField } from '@nexgile/agent-spec/schema'
import { holidayOn } from '@nexgile/agent-spec/holidays'
import { HOLIDAY_YEARS, numberOfWorkingDay } from '@nexgile/agent-spec/working-days'
import { WEEKDAYS } from '@nexgile/agent-spec/work-times'
import { by, exactOf, minus, plus, times, written, writtenWith, type Exact } from './exact.ts'
import { DIGITS_OF_PART, isChangedAmount } from './read.ts'

export type AnswerValue = string | number | boolean | null
export interface AnswerTable {
  fields: Columns
  rows: ReadonlyArray<Readonly<Record<string, AnswerValue>>>
  /** By which clock a day begins. */
  zone: string
  /** Which rows the person sees. Null: every row. */
  seen: Expr | null
}
export interface AnswerAsker { today: string; person?: { id: string; email: string | null } }
/**
 * Only the rows that belong to one of these keys, which another source has given. `columns`: of the question, such as `t0.customer_no`. Several only with a rule. `moved`: the column with the
 * new number of a row that got one. Where a key stands in it, that is the key of the row.
 */
export interface AnswerAmong { columns: readonly string[]; rule: KeyReading | null; moved?: string; keys: readonly string[] }

/** How many working days there are up to this day, since a Monday long ago: counted one by one. */
const counting = new Map<string, number[]>()
function workingDaysTo(text: string, day: string): number {
  const first = parseDay(FIRST_MONDAY)!
  const at = parseDay(day)! - first
  let all = counting.get(text)
  if (!all) {
    const [week, place, closed] = text.split('; ') as [string, string, string]
    const [days, off] = [new Set(week.split(' ')), new Set(closed.split(' '))]
    let count = 0
    all = Array.from({ length: 60_000 }, (_, index) => {
      const one = writeDay(first + index)
      const isHoliday = place !== '-' && one >= `${HOLIDAY_YEARS.first}` && one < `${HOLIDAY_YEARS.last + 1}` && holidayOn(place, (first + index) * 86_400_000) !== null
      return (count += days.has(WEEKDAYS[index % 7]!) && !isHoliday && !off.has(one) ? 1 : 0)
    })
    counting.set(text, all)
  }
  // before that Monday and after 2064 nobody has a day here that is free
  return at >= 0 && at < all.length ? all[at]! : numberOfWorkingDay(text, day)
}

type Line = Readonly<Record<string, Readonly<Record<string, AnswerValue>> | null>>
type Side = { is: 'text' | 'day' | 'flag'; value: string | null } | { is: 'number'; value: Exact | null }
const ZERO: Exact = { over: 0n, under: 1n }
const ONE: Exact = { over: 1n, under: 1n }
const isBlank = (value: string | null): boolean => value === null || value.trim() === ''
const small = (value: string): string => value.toUpperCase().toLowerCase()
const order = (a: Exact, b: Exact): number => { const { over } = minus(a, b); return over === 0n ? 0 : over < 0n ? -1 : 1 }

/** So many digits an exact number has where a program goes on with it. */
const ALL_DIGITS = 38

/** The lines of the answer in the order that the question asks for, at most one more than its limit. */
export function answerOf(question: CheckedQuestion, tables: (id: string) => AnswerTable, asker: AnswerAsker, among: AnswerAmong | null = null): Array<Array<string | null>> {
  const isPart = question.isPart === true
  const ids = new Map(everyTableOf(question).map(({ as, id }) => [as, id]))
  const place = (path: string): [as: string, name: string] => { const at = path.indexOf('.'); return at < 0 ? ['', path] : [path.slice(0, at), path.slice(at + 1)] }
  const shape = (path: string) => { const [as, name] = place(path); const table = tables(ids.get(as)!); return { ...(table.fields[name] as { type: string; format?: string }), zone: table.zone } }

  const local = (value: AnswerValue, zone: string): { day: string; minutes: number } => {
    const { day, time } = clockAt(parseMoment(String(value))!, zone)
    return { day: writeDay(day), minutes: Number(time / 60_000_000_000n) }
  }
  /** A number as it is meant, also where the file has cents or thousands. */
  const inFull = (path: string, line: Line): Exact | null => {
    const [as, name] = place(path)
    const row = line[as]
    const number = row == null || (row[name] ?? null) === null ? null : exactOf(String(row[name]))
    const kept = number === null ? null : keptOf(tables(ids.get(as)!).fields[name] as ObjectField)
    return kept === null ? number : times(number!, exactOf(factorOf('moves' in kept ? kept.moves : -placesOfCoin(String(row![kept.byCurrencyIn] ?? ''))))!)
  }
  const side = (expr: Expr, line: Line): Side => {
    switch (expr.kind) {
      case 'literal': return expr.type === 'text' ? { is: 'text', value: expr.value } : expr.type === 'date' ? { is: 'day', value: expr.value } : expr.type === 'boolean' ? { is: 'flag', value: String(expr.value) } : { is: 'number', value: exactOf(String(expr.value)) }
      case 'reference': {
        const { reference } = expr
        if (reference.root === 'person') return { is: 'text', value: reference.field === 'email' ? asker.person!.email : asker.person!.id }
        const path = (reference as { path: string[] }).path[0]!
        const [as, name] = place(path)
        const { type, format, zone } = shape(path)
        const value = line[as]?.[name] ?? null
        if (type === 'boolean') return { is: 'flag', value: value === null ? null : String(value) }
        if (type === 'integer' || format === 'decimal') return { is: 'number', value: inFull(path, line) }
        if (format === 'date-time') return { is: 'day', value: value === null ? null : local(value, zone).day }
        return { is: format === 'date' ? 'day' : 'text', value: value as string | null }
      }
      case 'minus': { const of = numberOf(expr.of, line); return { is: 'number', value: of && { ...of, over: -of.over } } }
      case 'math': {
        const [a, b] = [numberOf(expr.left, line), numberOf(expr.right, line)]
        return { is: 'number', value: a && b && { '+': plus, '-': minus, '*': times, '/': by }[expr.op](a, b) }
      }
      case 'call': {
        if (expr.name === 'today') return { is: 'day', value: asker.today }
        if (expr.name === RATE_IN_ROW) return { is: 'number', value: rateInRow(expr.args, line) }
        if (expr.name === WORKING_DAY_IN_ROW) {
          // day by day, so that the numbers of `working-days` are held against it
          const day = side(expr.args[0]!, line).value as string | null
          return { is: 'number', value: day === null ? null : exactOf(String(workingDaysTo((expr.args[1] as { value: string }).value, day))) }
        }
        if (expr.name === 'days_between') {
          const [from, to] = expr.args.map((arg) => side(arg, line).value as string | null)
          return { is: 'number', value: from && to ? exactOf(String(parseDay(to)! - parseDay(from)!)) : null }
        }
        if (expr.name === 'minutes_between' || expr.name === 'minute_of') {
          const [from, to] = expr.args.map((arg) => { const [as, name] = place(pathOf(arg)!); const value = line[as]?.[name] ?? null; return value === null ? null : minuteOf(parseMoment(String(value))!) })
          if (expr.name === 'minute_of') return { is: 'number', value: from === null || from === undefined ? null : exactOf(String(from - BigInt(parseDay(FIRST_MONDAY)! * 1440))) }
          return { is: 'number', value: from === null || to === null ? null : exactOf(String(to! - from!)) }
        }
        if (/^(year|quarter|month|day|weekday)_of$/.test(expr.name)) {
          const day = side(expr.args[0]!, line).value as string | null
          return { is: 'number', value: day === null ? null : exactOf(partOfDay({ year_of: 'year', quarter_of: 'quarter_of_year', month_of: 'month_of_year', day_of: 'day_of_month', weekday_of: 'weekday' }[expr.name]!, day)) }
        }
        return { is: 'flag', value: String(holds(expr, line)) }
      }
      default: return { is: 'flag', value: String(holds(expr, line)) }
    }
  }
  const numberOf = (expr: Expr, line: Line): Exact | null => side(expr, line).value as Exact | null
  /** The exchange rate that counts for an amount of this row, as `write.ts` has it. */
  const rateInRow = ([rate, ...sides]: readonly Expr[], line: Line): Exact | null => {
    const [value, [from, to]] = [numberOf(rate!, line), sides.map((one) => String(side(one, line).value ?? '').trim().toUpperCase())]
    const isNone = value === null || value.over === 0n
    if (from !== '' && from === to) return ONE
    if (isNone) return from === '' || to === '' ? ONE : null
    return value.over < 0n ? by(ONE, { ...value, over: -value.over }) : value
  }

  const compared = (op: string, a: Side, b: Side, isAddress: boolean): boolean => {
    if (op === '!=') return !compared('==', a, b, isAddress)
    if (a.is === 'flag') return (a.value === 'true') === (b.value === 'true')
    if (a.value === null || b.value === null) return false
    const way = a.is === 'number' ? order(a.value, b.value as Exact) : a.is === 'day' ? (a.value < (b.value as string) ? -1 : a.value > (b.value as string) ? 1 : 0) : null
    if (way !== null) return op === '==' ? way === 0 : op === '<' ? way < 0 : op === '<=' ? way <= 0 : op === '>' ? way > 0 : way >= 0
    const [left, right] = [a.value as string, b.value as string]
    return !isBlank(left) && !isBlank(right) && (isAddress ? small(left) === small(right) : left === right)
  }
  const isAddress = (expr: Expr): boolean => expr.kind === 'reference' && expr.reference.root === 'person' && expr.reference.field === 'email'
  /** The last day among the rows that fit, and of each of these times. */
  const lastDays = new Map<Expr, ReadonlySet<string>>()
  const onLastDay = (expr: Extract<Expr, { kind: 'call' }>, line: Line): boolean => {
    const [as, name] = place(pathOf(expr.args[0]!)!)
    const parts = (expr.args[1] as { value: string }).value.split(' ').filter(Boolean)
    if (!lastDays.has(expr)) {
      const last = new Map<string, string>()
      for (const row of tables(ids.get(as)!).rows) {
        const day = row[name] as string | null
        if (day === null || !sees(as, row) || !holds(expr.args[2]!, { [as]: row })) continue
        const time = parts.map((part) => partOfDay(part, day)).join(' ')
        if (day > (last.get(time) ?? '')) last.set(time, day)
      }
      lastDays.set(expr, new Set(last.values()))
    }
    return lastDays.get(expr)!.has(String(line[as]?.[name] ?? ''))
  }
  /** The same for a year and a month. */
  const lastPeriods = new Map<Expr, ReadonlySet<string>>()
  const onLastPeriod = (expr: Extract<Expr, { kind: 'call' }>, line: Line): boolean => {
    const [time, when, ...parts] = expr.args as [Expr, Expr, ...Expr[]]
    const [as] = place(columnsIn(time)[0]!)
    const ofLine = (one: Line): string => parts.map((part) => written(numberOf(part, one) ?? ZERO, 20)).join(' ')
    if (!lastPeriods.has(expr)) {
      const last = new Map<string, Exact>()
      for (const row of tables(ids.get(as)!).rows) {
        const one = { [as]: row }
        const at = numberOf(time, one)
        if (at === null || !sees(as, row) || !holds(when, one)) continue
        const before = last.get(ofLine(one))
        if (!before || order(at, before) > 0) last.set(ofLine(one), at)
      }
      lastPeriods.set(expr, new Set([...last.values()].map((at) => written(at, 20))))
    }
    const own = line[as] === undefined || line[as] === null ? null : numberOf(time, line)
    return own !== null && lastPeriods.get(expr)!.has(written(own, 20))
  }
  const holds = (expr: Expr, line: Line): boolean => {
    if (expr.kind === 'call' && expr.name === ON_LAST_DAY) return onLastDay(expr, line)
    if (expr.kind === 'call' && expr.name === ON_LAST_PERIOD) return onLastPeriod(expr, line)
    switch (expr.kind) {
      case 'not': return !holds(expr.of, line)
      case 'logic': return expr.op === 'and' ? holds(expr.left, line) && holds(expr.right, line) : holds(expr.left, line) || holds(expr.right, line)
      case 'compare': return compared(expr.op, side(expr.left, line), side(expr.right, line), isAddress(expr.left) || isAddress(expr.right))
      case 'call': {
        const [first, ...others] = expr.args.map((arg) => side(arg, line))
        const text = first!.value as string | null
        switch (expr.name) {
          case 'is_missing': return first!.value === null || (first!.is === 'text' && isBlank(text))
          case 'one_of': return others.some((other) => compared('==', first!, other, false))
          case 'same_word': return text !== null && small(text) === small(others[0]!.value as string)
          case 'begins_word': return text !== null && small(text).startsWith(small(others[0]!.value as string))
          case 'holds_word': return text !== null && small(text).includes(small(others[0]!.value as string))
          case 'contains': return text !== null && !isBlank(others[0]!.value as string) && text.includes(others[0]!.value as string)
          case 'starts_with': return text !== null && !isBlank(others[0]!.value as string) && text.startsWith(others[0]!.value as string)
          default: throw new Error(`"${expr.name}" is no condition.`)
        }
      }
      default: return side(expr, line).value === 'true'
    }
  }
  /** A condition of one table names its columns without the table. */
  const sees = (as: string, row: Readonly<Record<string, AnswerValue>>): boolean => { const { seen } = tables(ids.get(as)!); return seen === null || holds(namedFor(seen, as), { [as]: row }) }

  // the rows of the first table, and beside them those of each other one
  const [first] = question.tables as [CheckedTable]
  let lines: Line[] = tables(first.id).rows.filter((row) => sees(first.as, row)).map((row) => ({ [first.as]: row }))
  /** What a line becomes with the rows of one more table. */
  const withRowsOf = ({ as, id, isOptional, on }: CheckedTable): ((line: Line) => Line[]) => {
    const { pairs, only } = on!
    const own = pairs.map(([a, b]) => (place(a)[0] === as ? [a, b] : [b, a]) as [string, string])
    const byKey = new Map<string, Array<Readonly<Record<string, AnswerValue>>>>()
    for (const row of tables(id).rows) {
      const values = own.map(([name]) => row[place(name)[1]] ?? null)
      if (values.includes(null) || !sees(as, row)) continue
      const key = JSON.stringify(values)
      const same = byKey.get(key)
      if (same) same.push(row)
      else byKey.set(key, [row])
    }
    return (line) => {
      const values = own.map(([, name]) => line[place(name)[0]]?.[place(name)[1]] ?? null)
      const found = (values.includes(null) ? [] : (byKey.get(JSON.stringify(values)) ?? [])).map((row): Line => ({ ...line, [as]: row })).filter((both) => only === null || holds(only, both))
      return found.length > 0 ? found : isOptional ? [{ ...line, [as]: null }] : []
    }
  }
  for (const table of question.tables.slice(1)) lines = lines.flatMap(withRowsOf(table))
  if (question.where) lines = lines.filter((line) => holds(question.where!, line))
  for (const { isNot, tables: others, where } of question.chosen ?? []) {
    const steps = others.map(withRowsOf)
    lines = lines.filter((line) => steps.reduce((all, step) => all.flatMap(step), [line]).some((one) => where === null || holds(where, one)) !== isNot)
  }
  if (among) {
    const keyBy = (columns: readonly string[]) => commonKeyOf({ columns, rule: among.rule }, (path) => shape(path), (path, line: Line) => { const [as, name] = place(path); return line[as]?.[name] ?? null }, (value, zone) => local(value, zone).day)
    const [ownKey, newKey] = [keyBy(among.columns), among.moved === undefined ? null : keyBy([among.moved])]
    const keyOfLine = (line: Line): string | null => newKey?.(line) ?? ownKey(line)
    const keys = new Set(among.keys)
    lines = lines.filter((line) => { const key = keyOfLine(line); return key !== null && keys.has(key) })
  }

  type Cell = { text: string | null; rank: Exact | string | null }
  const keyOf = (key: CheckedKey, column: CheckedColumn | undefined, line: Line): Cell => {
    if (key.kind === 'choice') {
      const at = key.cases.findIndex(({ when }) => holds(when, line))
      return { text: at < 0 ? key.otherwise : key.cases[at]!.then, rank: exactOf(String(at < 0 ? key.cases.length : at)) }
    }
    if (key.kind === 'number') { const number = numberOf(key.expr, line); return { text: number && shown(number, column, true), rank: number } }
    if (key.kind === 'level') { const { above, own } = placesOfLevel(key); return keyOf({ kind: 'field', field: above.find(({ when }) => holds(when, line))?.field ?? own }, column, line) }
    const [as, name] = place(key.field)
    const value = line[as]?.[name] ?? null
    if (value === null || (!isPart && typeof value === 'string' && isBlank(value))) return { text: null, rank: null }
    const { type, format, zone } = shape(key.field)
    if (key.kind === 'part') { const day = format === 'date-time' ? local(value, zone).day : String(value); const text = partOfDay(key.part, day); return { text, rank: /^\d+$/.test(text) ? exactOf(text) : text } }
    if (type === 'boolean') return { text: String(value), rank: exactOf(value === true ? '1' : '0') }
    if (format === 'date-time') { const { day, minutes } = local(value, zone); const text = `${day} ${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`; return { text, rank: text } }
    if (type === 'integer' || format === 'decimal') { const number = inFull(key.field, line)!; return { text: written(number, isPart ? ALL_DIGITS : 10), rank: number } }
    return { text: String(value), rank: String(value) }
  }
  const shown = (number: Exact, column: CheckedColumn | undefined, isDivided: boolean): string => {
    if (column?.kind === 'day') return writeDay(parseDay('1900-01-01')! + Number(number.over / number.under))
    if (column && column.digits !== null) return writtenWith(number, column.digits)
    return isDivided ? written(number, isPart ? DIGITS_OF_PART : /^[A-Z]{3}$/.test(column?.unit ?? '') ? 2 : 4) : written(number, isPart ? ALL_DIGITS : 10)
  }
  /** What a formula comes to over these rows, and whether something was divided in it. */
  const worked = (expr: Expr, group: readonly Line[]): Exact | null => {
    switch (expr.kind) {
      case 'literal': return exactOf(String(expr.value))
      case 'minus': { const of = worked(expr.of, group); return of && { ...of, over: -of.over } }
      case 'math': { const [a, b] = [worked(expr.left, group), worked(expr.right, group)]; return a && b && { '+': plus, '-': minus, '*': times, '/': by }[expr.op](a, b) }
      case 'call': {
        const [value, when] = expr.name === 'count' ? [undefined, expr.args[0]] : expr.args
        const some = when ? group.filter((line) => holds(when, line)) : group
        if (expr.name === 'count') return exactOf(String(some.length))
        const values = some.map((line) => side(value!, line)).filter((one) => (one.is === 'text' ? !isBlank(one.value) : one.value !== null))
        if (expr.name === 'count_different') return exactOf(String(new Set(values.map((one) => (one.is === 'number' ? written(one.value!, 20) : one.value))).size))
        const numbers = values.map((one) => one.value as Exact)
        const sum = numbers.reduce(plus, ZERO)
        if (expr.name === 'sum') return sum
        if (numbers.length === 0) return null
        return expr.name === 'average' ? by(sum, { over: BigInt(numbers.length), under: 1n }) : numbers.reduce((best, one) => (order(one, best) < 0 === (expr.name === 'min') && order(one, best) !== 0 ? one : best))
      }
      default: throw new Error('A formula has functions and numbers.')
    }
  }
  const compares = (expr: Expr, group: readonly Line[]): boolean => {
    if (expr.kind === 'not') return !compares(expr.of, group)
    if (expr.kind === 'logic') return expr.op === 'and' ? compares(expr.left, group) && compares(expr.right, group) : compares(expr.left, group) || compares(expr.right, group)
    if (expr.kind !== 'compare') throw new Error('HAVING compares.')
    return compared(expr.op, { is: 'number', value: worked(expr.left, group) }, { is: 'number', value: worked(expr.right, group) }, false)
  }

  const columnOf = (at: number) => question.columns.find(({ from }) => 'key' in from && from.key === at)
  const groups = new Map<string, { keys: Cell[]; lines: Line[] }>()
  lines.forEach((line, at) => {
    const keys = question.keys.map((key, nth) => keyOf(key, columnOf(nth), line))
    const own = question.isGrouped ? JSON.stringify(keys.map(({ text, rank }) => [text, rank === null])) : String(at)
    const group = groups.get(own)
    if (group) group.lines.push(line)
    else groups.set(own, { keys, lines: [line] })
  })
  if (question.isGrouped && question.keys.length === 0 && groups.size === 0) groups.set('', { keys: [], lines: [] })
  const wanted = [...groups.values()].filter((group) => question.having === null || compares(question.having, group.lines))
  const ranks = (group: { keys: Cell[]; lines: Line[] }) => [...question.order.map(({ by: what, isDescending }) => ({ rank: 'key' in what ? group.keys[what.key]!.rank : worked(what.formula, group.lines), isDescending })), ...(question.isGrouped ? group.keys.map(({ rank }) => ({ rank, isDescending: false })) : [])]
  const sorted = wanted.map((group) => ({ group, ranks: ranks(group) })).sort((a, b) => {
    for (const [at, { rank, isDescending }] of a.ranks.entries()) {
      const other = b.ranks[at]!.rank
      if (rank === null || other === null) { if ((rank === null) !== (other === null)) return rank === null ? 1 : -1; continue }
      const way = typeof rank === 'string' ? (rank < (other as string) ? -1 : rank > (other as string) ? 1 : 0) : order(rank, other as Exact)
      if (way !== 0) return isDescending ? -way : way
    }
    return 0
  })
  return sorted.slice(0, question.limit + 1).map(({ group }) => question.columns.map((column) => {
    if ('key' in column.from) return group.keys[column.from.key]!.text
    const number = worked(column.from.formula, group.lines)
    return number && shown(number, column, column.isChanged === true || isDivision(column.from.formula) || isChangedAmount(column.from.formula, (path) => { const [as, name] = place(path); return keptOf(tables(ids.get(as)!).fields[name] as ObjectField) !== null }))
  }))
}

/** The key of a line as the other source writes it. Null: it has none, and belongs to nobody. */
function commonKeyOf<L>({ columns, rule }: Pick<AnswerAmong, 'columns' | 'rule'>, shapeOf: (path: string) => { type: string; format?: string; zone: string }, valueOf: (path: string, line: L) => AnswerValue, dayOf: (value: AnswerValue, zone: string) => string): (line: L) => string | null {
  const shapes = columns.map(shapeOf)
  const isNumber = ({ type, format }: { type: string; format?: string }): boolean => type === 'integer' || format === 'decimal'
  const textAt = (at: number, line: L): string | null => {
    const value = valueOf(columns[at]!, line)
    if (value === null) return null
    return isNumber(shapes[at]!) ? written(exactOf(String(value))!, ALL_DIGITS) : shapes[at]!.format === 'date-time' ? dayOf(value, shapes[at]!.zone) : String(value)
  }
  if (rule === null) return (line) => textAt(0, line)
  const fields = columns.map((path) => path.slice(path.indexOf('.') + 1))
  const make = commonKeyMaker(fields, rule, new Set(fields.filter((_, at) => isNumber(shapes[at]!))))
  return (line) => make(columns.map((_, at) => textAt(at, line)))
}

const isDivision = (expr: Expr): boolean => (expr.kind === 'math' ? expr.op === '/' || isDivision(expr.left) || isDivision(expr.right) : expr.kind === 'minus' ? isDivision(expr.of) : expr.kind === 'call' && expr.name === 'average')
const namedFor = (expr: Expr, as: string): Expr => JSON.parse(JSON.stringify(expr), (key, value: unknown) => (key === 'path' && Array.isArray(value) ? value.map((name) => `${as}.${String(name)}`) : value)) as Expr

/** `2026-03`, `2026-Q1`, `2026-W05`, and `3` for a Wednesday. */
function partOfDay(part: string, day: string): string {
  const [year, month, date] = day.split('-') as [string, string, string]
  const at = parseDay(day)!
  // 1970-01-01 was a Thursday
  const weekday = ((((at + 3) % 7) + 7) % 7) + 1
  switch (part) {
    case 'year': return year
    case 'quarter': return `${year}-Q${Math.ceil(Number(month) / 3)}`
    case 'month': return `${year}-${month}`
    case 'week': {
      const ofYear = writeDay(at - weekday + 4).slice(0, 4)
      return `${ofYear}-W${String(Math.floor((at - weekday + 4 - parseDay(`${ofYear}-01-01`)!) / 7) + 1).padStart(2, '0')}`
    }
    case 'day': return day
    case 'quarter_of_year': return String(Math.ceil(Number(month) / 3))
    case 'month_of_year': return String(Number(month))
    case 'weekday': return String(weekday)
    default: return String(Number(date))
  }
}
