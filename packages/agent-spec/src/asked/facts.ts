/**
 * What follows from the lines of an answer: the sum of all of them, how one time differs from another one, and which line is the largest. A program works it
 * out with exact numbers, so that no model adds up a table, and says it in sentences for the model and for the person. The tests write each of them down.
 */
import { add, compare, divide, isWhole, multiply, negate, parseExact, round, subtract, wholeNumber, writeExact, ZERO, type Exact } from '../expr/number.ts'
import type { CheckedColumn, CheckedQuestion, DayPart } from './check.ts'
import { periodOf, type Days } from './periods.ts'
import type { PeriodUsed } from './rows.ts'
import { inWords, sayWords } from './words.ts'

export type AnswerLine = ReadonlyArray<string | null>
type Asked = Pick<CheckedQuestion, 'columns' | 'keys' | 'isGrouped' | 'today' | 'used' | 'allDays'>

const MOST_FACTS = 12
/** Of the lines that went down, or up. More of them say nothing. */
const MOST_NAMED = 3
/** So many names that share the highest or the lowest place are all said. */
const MOST_SHARING = 5
const MOST_GROUPS = 6
/** Fewer lines than that everybody sees at once. */
const LEAST_LINES = 3
const MOST_COLUMNS = 3
const UNITS: ReadonlySet<DayPart> = new Set(['year', 'quarter', 'month', 'week', 'day'])
/** A part of a year that names days only together with a year beside it. */
const WITH_YEAR: Readonly<Partial<Record<DayPart, (year: string, part: number) => string>>> = {
  month_of_year: (year, month) => `${year}-${String(month).padStart(2, '0')}`, quarter_of_year: (year, quarter) => `${year}-Q${quarter}`,
}

export function factsOf(asked: Asked, rows: readonly AnswerLine[], isMore: boolean): string[] {
  const lines = inWords(asked.columns, rows)
  const facts = [...asked.used.periods.map(({ words, from, to }) => `"${words}" is ${from === to ? from : `${from} to ${to}`}.`), ...ofAllDays(asked), ...sayWords(asked.columns, rows)]
  if (lines.length === 0) return [...facts, 'No row fits this question.']
  if (isMore) return [...facts, `There are more lines than these ${lines.length}, so nothing is added up over them.`]
  const numbers = asked.columns.flatMap((column, at) => ('formula' in column.from && (column.kind === 'number' || column.kind === 'whole') && !isUnclear(column) ? [{ column, at }] : [])).slice(0, MOST_COLUMNS)
  if (asked.isGrouped) {
    const compared = new Times(asked, lines).facts(numbers)
    facts.push(...(compared ?? numbers.flatMap((one) => ofAll(asked, lines, one))))
    if (lines.length === 1) facts.push(...besideEachOther(lines[0]!, numbers))
  }
  return facts.slice(0, MOST_FACTS)
}

const ofAllDays = ({ allDays = [] }: Asked): string[] =>
  allDays.length === 0 ? [] : [`The query chooses no time: ${allDays.slice(0, MOST_COLUMNS).map((title) => `"${title}"`).join(' and ')} ${allDays.length === 1 ? 'counts' : 'count'} all days that there are, and not one year, quarter or month.`]

interface Numbered {
  column: CheckedColumn
  at: number
}
/** Amounts in several currencies, or something worked out of several sums for which nobody has a unit. */
const isUnclear = ({ how, unit }: CheckedColumn): boolean => how === null && unit === null
/** How much there was at the end of each month is nothing to add up. */
const isAdded = ({ how, unit, isLast }: CheckedColumn): boolean => (how === 'sum' || how === 'count') && unit !== '%' && isLast !== 'of each'
const valueOf = (line: AnswerLine, at: number): Exact | null => { const cell = line[at]; return cell == null ? null : parseExact(cell) }
const sumOf = (values: ReadonlyArray<Exact | null>): Exact => values.reduce<Exact>((sum, one) => (one ? add(sum, one) : sum), ZERO)

const write = (value: Exact): string => { const said = writeExact(value); return 'text' in said ? said.text : (writeExact(round(value, 4)) as { text: string }).text }
const withUnit = (value: Exact, { unit }: Pick<CheckedColumn, 'unit'>): string => `${write(value)}${unit === null ? '' : ` ${unit}`}`
const absolute = (value: Exact): Exact => (value.num < 0n ? negate(value) : value)
/** To one digit, as a report has it. `42`, and not `42.0`. */
function percent(part: Exact, of: Exact): string {
  const value = round(divide(multiply(wholeNumber(100), part), of), 1)
  return write(isWhole(value) ? { ...round(value, 0) } : value)
}

/** `1200.00 EUR more, which is 8.4 %` */
function difference(now: Exact, before: Exact, column: Pick<CheckedColumn, 'unit'>): string {
  const by = subtract(now, before)
  if (by.num === 0n) return 'the same'
  const word = by.num > 0n ? 'more' : 'less'
  if (column.unit === '%') return `${write(absolute(by))} percentage points ${word}`
  // from nothing or from a loss there is no percentage that somebody could read
  return `${withUnit(absolute(by), column)} ${word}${before.num > 0n ? `, which is ${percent(absolute(by), before)} %` : ''}`
}

// one time beside another one

interface Placed {
  isNow: boolean
  /** Which month of its period, from 0 on. */
  step: number
  days: Days
  name: string
  group: string
  line: AnswerLine
}

class Times {
  private readonly asked: Asked
  private readonly lines: readonly AnswerLine[]

  constructor(asked: Asked, lines: readonly AnswerLine[]) {
    this.asked = asked
    this.lines = lines
  }

  /** Null: the answer does not hold two times, or nobody can say which line belongs to which. */
  facts(numbers: readonly Numbered[]): string[] | null {
    const key = this.timeKey()
    if (key === null || numbers.length === 0) return null
    const pair = this.pair(key)
    if (pair === null) return null
    const [before, now] = pair
    const placed = this.placed(key, before, now)
    if (placed === null) return null
    // "this month" is not over: its days so far are held against the same ones of the time before, as far as the lines tell them apart
    const isOpen = now.to > this.asked.today
    const openFrom = isOpen ? stepOf(key.part, now.from, this.asked.today) : Infinity
    const used = placed.filter(({ step }) => step < openFrom)
    if (openFrom <= 0) return [`"${now.words}" is not over yet: today is ${this.asked.today}. So it is not compared with "${before.words}".`]
    const isEqual = isOpen ? stepOf(key.part, before.from, before.to) + 1 >= openFrom : isAsLong(before, now) && stepOf(key.part, before.from, before.to) === stepOf(key.part, now.from, now.to)
    const facts: string[] = []
    if (isOpen) facts.push(`"${now.words}" is not over yet: today is ${this.asked.today}. Compared are only the times that are over, ${spanOf(used, true)}, with ${spanOf(used, false)}.`)
    for (const one of numbers) facts.push(...this.compared(one, used, before, now, isEqual))
    return facts
  }

  /** The columns that say to which days a line belongs. */
  private timeKey(): { part: DayPart; field: string; at: number; year: number | null } | null {
    const { keys, columns } = this.asked
    const parts = keys.flatMap((key, index) => { const at = columns.findIndex(({ from }) => 'key' in from && from.key === index); return key.kind === 'part' && at >= 0 ? [{ part: key.part, field: key.field, at }] : [] })
    const units = parts.filter(({ part }) => UNITS.has(part))
    const [only] = units
    const inYear = only?.part === 'year' ? parts.find(({ part, field }) => part in WITH_YEAR && field === only.field) : undefined
    if (inYear && units.length === 1) return { ...inYear, part: inYear.part === 'month_of_year' ? 'month' : 'quarter', year: only!.at }
    // a week over the end of a year stands in two lines when the year is a group of its own
    return units.length === 1 ? { ...only!, year: null } : null
  }
  private daysOf({ part, at, year }: { part: DayPart; at: number; year: number | null }, line: AnswerLine): { name: string; days: Days } | null {
    const cell = line[at]
    if (cell == null) return null
    const own = year === null ? cell : line[year] == null ? null : WITH_YEAR[part === 'month' ? 'month_of_year' : 'quarter_of_year']!(line[year], Number(cell))
    const days = own === null ? null : periodOf(own, this.asked.today)
    return own !== null && days ? { name: own, days } : null
  }

  /** The two times of the question, the earlier one first. */
  private pair(key: NonNullable<ReturnType<Times['timeKey']>>): [PeriodUsed, PeriodUsed] | null {
    const named = this.asked.used.periods.filter(({ field }) => field === key.field)
    const years = named.length > 0 ? [] : [...new Set(this.lines.map((line) => this.daysOf(key, line)?.days.from.slice(0, 4)))]
    const all = named.length > 0 ? named : years.some((year) => year === undefined) ? [] : years.map((year): PeriodUsed => ({ words: year!, field: key.field, from: `${year}-01-01`, to: `${year}-12-31` }))
    // without named times, two years are only compared when each has a line for the same months
    if (all.length !== 2 || (named.length === 0 && key.part === 'year')) return null
    const [first, second] = [...all].sort((a, b) => (a.from < b.from ? -1 : 1)) as [PeriodUsed, PeriodUsed]
    return first.to < second.from ? [first, second] : null
  }

  private placed(key: NonNullable<ReturnType<Times['timeKey']>>, before: PeriodUsed, now: PeriodUsed): Placed[] | null {
    const others = this.asked.keys.flatMap((_, index) => { const at = this.asked.columns.findIndex(({ from }) => 'key' in from && from.key === index); return at === key.at || at === key.year || at < 0 ? [] : [at] })
    const all = this.lines.map((line): Placed | null => {
      const time = this.daysOf(key, line)
      if (!time) return null
      const { days, name } = time
      const [isIn, isNow] = [touches(days, before), touches(days, now)]
      if (isIn === isNow) return null
      return { isNow, step: stepOf(key.part, (isNow ? now : before).from, days.from), days, name, group: others.map((at) => line[at] ?? '(empty)').join(', '), line }
    })
    return all.every((one) => one !== null) ? all : null
  }

  private compared({ column, at }: Numbered, placed: readonly Placed[], before: PeriodUsed, now: PeriodUsed, isEqual: boolean): string[] {
    const of = (isNow: boolean, fits: (one: Placed) => boolean = () => true): Exact | null => {
      const values = placed.filter((one) => one.isNow === isNow && fits(one)).map(({ line }) => valueOf(line, at))
      if (isAdded(column)) return sumOf(values)
      // an average of averages is none
      return values.length === 1 ? values[0]! : null
    }
    const groups = [...new Set(placed.map(({ group }) => group))]
    const facts: string[] = []
    const [nowAll, beforeAll] = [of(true), of(false)]
    if (nowAll && beforeAll) {
      const both = `${column.title}: ${withUnit(nowAll, column)} in "${now.words}", ${withUnit(beforeAll, column)} in "${before.words}"`
      facts.push(isEqual ? `${both}. That is ${difference(nowAll, beforeAll, column)}.` : `${both}. The two are not equally long, so no difference is worked out.`)
    }
    if (!isEqual) return facts
    if (groups.length > 1) {
      const changes = groups.flatMap((group) => {
        const [a, b] = [of(true, (one) => one.group === group), of(false, (one) => one.group === group)]
        return a && b ? [{ group, a, b, by: absolute(subtract(a, b)) }] : []
      })
      changes.sort((a, b) => compare(b.by, a.by))
      if (changes.length > 0) facts.push(`${column.title} by group, the largest changes first: ${changes.slice(0, MOST_GROUPS).map(({ group, a, b }) => `${group} ${difference(a, b, column)}`).join('; ')}.`)
      return facts
    }
    return [...facts, ...this.steps({ column, at }, placed)]
  }

  /** The months that went the other way. */
  private steps({ column, at }: Numbered, placed: readonly Placed[]): string[] {
    const steps = [...new Set(placed.map(({ step }) => step))].sort((a, b) => a - b)
    const changes = steps.flatMap((step) => {
      const find = (isNow: boolean) => placed.find((one) => one.step === step && one.isNow === isNow)
      const [now, before] = [find(true), find(false)]
      const read = (one: Placed | undefined): Exact | null => (one ? valueOf(one.line, at) : null) ?? (isAdded(column) ? ZERO : null)
      const [a, b] = [read(now), read(before)]
      return a && b ? [{ name: now?.name ?? `the time after ${before!.name}`, by: subtract(a, b) }] : []
    })
    if (changes.length < LEAST_LINES) return []
    const [up, down] = [changes.filter(({ by }) => by.num > 0n), changes.filter(({ by }) => by.num < 0n)]
    const named = (list: typeof changes, word: string): string => list.map(({ name, by }) => `${name} (${withUnit(absolute(by), column)} ${word})`).join(', ')
    if (up.length === changes.length) return [`${column.title} was higher than before in each of these ${changes.length}.`]
    if (down.length === changes.length) return [`${column.title} was lower than before in each of these ${changes.length}.`]
    if (down.length > 0 && down.length <= MOST_NAMED) return [`${column.title} was lower than before only in ${named(down, 'less')}.`]
    if (up.length > 0 && up.length <= MOST_NAMED) return [`${column.title} was higher than before only in ${named(up, 'more')}.`]
    const furthest = (list: typeof changes) => [...list].sort((a, b) => compare(absolute(b.by), absolute(a.by))).slice(0, 1)
    return [`${column.title} was higher than before in ${up.length} and lower in ${down.length} of these ${changes.length}. The furthest up was ${named(furthest(up), 'more')}, the furthest down ${named(furthest(down), 'less')}.`]
  }
}

const touches = (a: Days, b: Days): boolean => a.from <= b.to && b.from <= a.to
/** How many units lie between two days. */
function stepOf(part: DayPart, from: string, to: string): number {
  const number = (day: string): number => {
    const [year, month] = [Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1]
    if (part === 'year') return year
    if (part === 'quarter') return year * 4 + Math.floor(month / 3)
    if (part === 'month') return year * 12 + month
    const days = Date.parse(`${day}T00:00:00Z`) / 86_400_000
    // 1970-01-01 was a Thursday
    return part === 'week' ? Math.floor((days + 3) / 7) : days
  }
  return number(to) - number(from)
}
/** One month has three days more than another one, and is as long for whoever compares them. */
const isAsLong = (a: Days, b: Days): boolean => Math.abs(stepOf('day', a.from, a.to) - stepOf('day', b.from, b.to)) <= 3
function spanOf(placed: readonly Placed[], isNow: boolean): string {
  const names = placed.filter((one) => one.isNow === isNow).sort((a, b) => a.step - b.step).map(({ name }) => name)
  const [first, last] = [names[0], names.at(-1)]
  return first === undefined ? 'nothing' : first === last ? first : `${first} to ${last}`
}

// lines beside each other

/** Three customers with four claims each: none of them alone has the most. */
function sharing(names: readonly string[]): string {
  const [first] = names
  if (names.length === 1) return first!
  return names.length > MOST_SHARING ? `${names.length} of them, each with the same, such as ${first!}` : `${names.slice(0, -1).join('; ')} and ${names.at(-1)!} alike`
}

function ofAll({ columns, keys }: Asked, lines: readonly AnswerLine[], { column, at }: Numbered): string[] {
  if (lines.length < 2) return []
  const values = lines.map((line) => valueOf(line, at))
  const facts: string[] = []
  const total = isAdded(column) ? sumOf(values) : null
  if (total) facts.push(`${column.title} of all ${lines.length} lines together: ${withUnit(total, column)}.`)
  const named = columns.flatMap(({ from }, index) => ('key' in from ? [index] : []))
  if (lines.length < LEAST_LINES || keys.length === 0) return facts
  const known = lines.flatMap((line, index) => (values[index] ? [{ name: named.map((one) => line[one] ?? '(empty)').join(', '), value: values[index] }] : []))
  if (known.length < LEAST_LINES) return facts
  known.sort((a, b) => compare(b.value, a.value))
  const [highest, lowest] = [known[0]!, known.at(-1)!]
  if (compare(highest.value, lowest.value) === 0) return [...facts, `${column.title} is the same in each line.`]
  const namesOf = (shared: Exact): string[] => known.flatMap(({ name, value }) => (compare(value, shared) === 0 ? [name] : []))
  const first = namesOf(highest.value)
  // a part of a whole makes no sense when something in it goes the other way
  const share = total && total.num > 0n && lowest.value.num >= 0n ? `, ${first.length === 1 ? 'which' : 'each'} is ${percent(highest.value, total)} % of all` : ''
  return [...facts, `${column.title} is highest for ${sharing(first)} (${withUnit(highest.value, column)}${share}) and lowest for ${sharing(namesOf(lowest.value))} (${withUnit(lowest.value, column)}).`]
}

/** `SELECT sum(x) FILTER (this year), sum(x) FILTER (last year)`: one line with two amounts of one kind. */
function besideEachOther(line: AnswerLine, numbers: readonly Numbered[]): string[] {
  const [first, second, ...more] = numbers
  if (!first || !second || more.length > 0 || first.column.unit !== second.column.unit || first.column.how !== second.column.how) return []
  const [a, b] = [valueOf(line, first.at), valueOf(line, second.at)]
  return a && b ? [`${first.column.title} is ${difference(a, b, first.column)} beside ${second.column.title}.`] : []
}
