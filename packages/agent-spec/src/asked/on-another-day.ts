/**
 * "How many open claims did we have at the end of June?" (#2481). "Open claims" are those without a last day, and a table says how they stand now: with the end of June beside it only what was written then
 * and is open today is left. That was 0, and nobody heard that 52 had been open. What had begun by a day and had not ended by it is open on it, and both days stand in the table. So whoever asks is told
 * how such a number reads for another day, and the answer says of a time that is over that the rest of the number is as of today. A mark or a state has no days: nobody knows how that stood before.
 */
import type { Expr } from '../expr/tree.ts'
import { columnsIn } from '../meanings/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import { type Askable, type AskableAcross, type AskableNumber, type AskableTable, openColumns } from './askable.ts'
import type { CheckedQuestion } from './check.ts'
import { NAME, NO_COLUMN, WORD } from './names-in-text.ts'
import type { AskedExpr } from './parse.ts'
import { columnsNamed, conditionsOf, inAQuestion, usualOf } from './usual.ts'
import { within } from './walk.ts'

const isDay = (field: ObjectField | undefined): boolean => field?.type === 'string' && (field.format === 'date' || field.format === 'date-time')

/** In the line of a number that the map says so: what holds today, and for another day it is another question. */
export const OF_TODAY = 'It says how things are today.'
/** Everything that its line says of it, also how it reads for another day. */
export const TOLD_OF_TODAY = /It says how things are today\. (?:How it was on 2019-08-14, when that day was over: .+? Any other day in the same way, with the day after it\.|No day says since when .+? is not known here\. What is of a month is counted as with any other number\.)/
/**
 * Behind it stands how it reads for another day, such as this one. It is a day that nobody asks about: the end of 2025 stood here, and "how many were on rent on 31 December 2026?" was counted for the
 * 31 December of the example, in every second try of a small model (#2558).
 */
export const ON_ANOTHER_DAY = 'How it was on 2019-08-14, when that day was over:'
const LAST = "'2019-08-14'"
/** The day after the one of the example, as it is written behind `ended >=`. */
export const DAY_AFTER_IT = "'2019-08-15'"
const NEXT = DAY_AFTER_IT
/** Of a number that goes by a mark or a state. */
export const NO_DAY_SAYS = 'No day says since when'
/** With this ends what the answer says of a mark in a question about a day that is over. */
export const MARK_OF_TODAY = 'is as it is today here, and no day says since when.'
/** In the middle of what the answer says of a number that goes by today, when the question chooses a time that is over. Or by one day, when the question is split into months. */
export const AS_OF_ONE_DAY = /as it (?:is today|was on \d{4}-\d\d-\d\d)\. The time here goes by/

/** Behind the column of a time that has no end: `closes_on > '2026-09-30'`. */
export const FROM_THERE_ON = ', from there on'
/** With this ends what the answer says when a question looks at who had not ended by a day, and takes only those that began in some time before it. */
export const CAME_THEN = 'What was there before is left out, also when it had not ended by then.'

export interface OfToday {
  /** The titles of the columns that say how it is today. */
  by: string[]
  /** How the number reads for that day of the example. Null: no column says since when, or until when. */
  then: string | null
}
/** `own`: no table stands in front of it. */
interface Column { name: string; table: AskableTable; field: ObjectField; own: boolean }

/** What a number with a day of its own counts is another number in each month, and nobody takes it for how things are. Null: this is one of them, or nobody can read it. */
export function ofToday(askable: Askable, number: AskableNumber | AskableAcross): OfToday | null {
  const { formula, where, day } = number.written
  const rows = askable.tables.find(({ id }) => id === number.table)
  if (day !== undefined || where === null || !rows) return null
  const columnsOf = (text: string): Array<Column | null> => [...text.matchAll(WORD)].flatMap(({ 0: word, index }) => {
    if (/^["']/.test(word) || NO_COLUMN.has(word.toLowerCase()) || /^\s*\(/.test(text.slice(index + word.length))) return []
    const [table, name] = word.includes('.') ? [askable.tables.find(({ id, name: as }) => [id, as].includes(word.slice(0, word.lastIndexOf('.')))), word.slice(word.lastIndexOf('.') + 1)] : [rows, word]
    const field = table?.fields[name]
    return [table && field && openColumns(table).includes(name) ? { name: word, table, field, own: table === rows } : null]
  })
  const worksWith = new Set(columnsOf(formula).map((one) => one?.name))
  const all = conditionsOf(where)
  const begins: Column[] = []
  const [by, marks, then] = [new Set<string>(), new Set<string>(), [] as string[]]
  for (const condition of all.length === 0 ? [`(${where})`] : all) {
    const named = columnsOf(condition)
    if (named.includes(null)) return null
    const columns = named as Column[]
    const says = (to: Set<string>, some = columns): void => { for (const { name, field } of some) to.add(field.title ?? name) }
    const days = columns.filter(({ field }) => isDay(field))
    const [, isNot, missing] = /^(not\s+)?\(?\s*is_missing\(\s*([^()\s]+)\s*\)\s*\)?$/.exec(condition) ?? []
    const isUsual = columns.every(({ name, table }) => isHabit(askable, [rows, table], name.slice(name.lastIndexOf('.') + 1), missing !== undefined && !isNot))
    if (/\btoday\(\)/.test(condition)) {
      says(by, days)
      // `begins_on <= today()` and `days_between(sent_at, today())`, and not `ends_on >= today()`
      begins.push(...days.filter(({ name }) => new RegExp(`${RegExp.escape(name)}\\s*(?:<=?|,)\\s*today\\(\\)`, 'u').test(condition)))
      // a question takes the day of a time by its name
      const times = new Set(days.filter(({ field }) => 'format' in field && field.format === 'date-time').map(({ name }) => name))
      then.push(condition.replaceAll(/\btoday\(\)/g, LAST).replace(/\b(?:working_)?days_between\([^()]*\)/g, (call) => call.replace(NAME, (word) => (times.has(word) ? `date(${word})` : word))))
    } else if (missing !== undefined && days.length === 1 && !isUsual && !worksWith.has(missing)) {
      says(by)
      then.push(isNot ? `${missing} < ${NEXT}` : `(${missing} IS NULL OR ${missing} >= ${NEXT})`)
      if (isNot) begins.push(...days)
    } else {
      if (!isUsual && !isLeftOut(condition, all) && columns.some(({ name, field }) => field.type === 'boolean' || isState(name, field))) says(marks)
      then.push(condition)
    }
  }
  if (by.size === 0) return marks.size === 0 ? null : { by: [...marks], then: null }
  return { by: [...by], then: inWords(askable, rows, formula, then, begins.length > 0, columnsOf(formula)) }
}
/** `state != "cancelled"` and `not is_void` take one kind of rows out, as the numbers of each month do. "Neither won nor lost" says what is open. */
function isLeftOut(condition: string, all: readonly string[]): boolean {
  const column = /^(?:not\s+\(?\s*([\p{L}\p{N}_.-]+)\s*\)?|([\p{L}\p{N}_.-]+)\s*!=\s*"(?:[^"\\]|\\.)*")$/u.exec(condition)?.slice(1).find(Boolean)
  return column !== undefined && all.filter((one) => one.startsWith(`${column} `) || one.endsWith(` ${column}`)).length < 2
}
/**
 * Most numbers of the company leave these rows out, also those of each month: that an order was not cancelled says nothing of today. What only "Open claims" and "Claims that are open for a month" have in
 * common is how things are today.
 */
function isHabit(askable: Askable, tables: readonly AskableTable[], name: string, isMissing: boolean): boolean {
  const column = name.toLowerCase()
  return tables.some(({ id }) => usualOf(askable, id).some((one) => columnsNamed(one).has(column)))
    && [...askable.numbers, ...(askable.overThings?.numbers ?? [])].some(({ written: { day, where } }) => day !== undefined && conditionsOf(where ?? '').some((one) => columnsNamed(one).has(column) && (!isMissing || one.startsWith('is_missing('))))
}
const STATES = /(?<![\p{L}\p{N}])(?:status|state|stage|phase|zustand|statut|etat|état|estado|stato|situacao|situação)(?![\p{L}\p{N}])/iu
const isState = (name: string, { title }: ObjectField): boolean => [name.replaceAll(/[._]/g, ' '), title ?? ''].some((text) => STATES.test(text))

/** The whole query, when everything stands in one table. Else the conditions. */
function inWords(askable: Askable, rows: AskableTable, formula: string, conditions: readonly string[], hasBegun: boolean, counted: ReadonlyArray<Column | null>): string {
  const firsts = hasBegun ? [] : firstDays(askable, rows)
  const where = [...(firsts.length === 1 ? [`${firsts[0]!} < ${NEXT}`] : []), ...conditions.map(inAQuestion)].join(' AND ')
  const begun = hasBegun || firsts.length === 1 ? '' : `, and only what had begun by then${firsts.length === 0 ? '' : ` (${firsts.slice(0, 4).join(', ')})`}`
  const [, how, what] = /^(sum|avg|min|max|count|count_different)\(([\p{L}_][\p{L}\p{N}_]*)?\)$/u.exec(formula) ?? []
  const isOfOne = counted.every((one) => one?.own === true) && !conditions.some((one) => /[\p{L}\p{N}_]\.[\p{L}_]/u.test(one.replaceAll(/"(?:[^"\\]|\\.)*"/g, '""')))
  const amount = what === undefined ? undefined : rows.fields[what]
  // an amount with its currency beside it is no plain sum
  if (!isOfOne || how === undefined || (what === undefined && how !== 'count') || (amount && 'currency_field' in amount && amount.currency_field)) return `${formula} of the rows with ${where}${begun}`
  return `SELECT ${how === 'count_different' ? `count(DISTINCT ${what})` : `${how}(${what ?? '*'})`} FROM ${rows.name} WHERE ${where}${begun}`
}
/** The day on which a row began: the one by which most other numbers count the rows of this table, or the only one that is always there. */
function firstDays(askable: Askable, rows: AskableTable): string[] {
  const own = openColumns(rows).filter((name) => isDay(rows.fields[name]) && rows.fields[name]!.nullable !== true)
  const same = [...askable.numbers, ...(askable.overThings?.numbers ?? [])].flatMap(({ table, written: { day } }) => (table === rows.id && day !== undefined && own.includes(day) ? [day] : []))
  const most = own.toSorted((a, b) => same.filter((day) => day === b).length - same.filter((day) => day === a).length)[0]
  return most !== undefined && same.includes(most) ? [most] : own
}

/** What its line in the map says of it. */
export function sayOfToday(askable: Askable, number: AskableNumber | AskableAcross): string {
  const found = ofToday(askable, number)
  if (found === null) return ''
  return ` ${OF_TODAY} ${found.then === null ? `${NO_DAY_SAYS} ${found.by.map((one) => `"${one}"`).join(' and ')} is as it is, so how many there were on a day that is over is not known here. What is of a month is counted as with any other number.` : `${ON_ANOTHER_DAY} ${found.then}. Any other day in the same way, with the day after it.`}`
}

/** What is counted together: the conditions of the whole question, and those that one of its numbers has of its own, such as `count(*) FILTER (WHERE …) AS june`. */
interface Counted { all: Expr[]; /** The numbers of the company in it. */ numbers: string[]; /** Of a number that is made of several tables: the time of its own days that is over. */ times: TimeOver[]; /** And its first and its last day. */ came: Came[] }
/** What began in this time. */
interface Came { title: string; from: string; to: string }
function countedIn({ where, columns, used, across, today }: CheckedQuestion, askable: Askable): Counted[] {
  const [whole, all] = [allIn(where), used.numbers]
  if (across) return across.asked.map(({ number, wanted }) => {
    const ids = (askable.overThings?.numbers ?? []).flatMap((one) => (one.number === number && all.includes(one.id) ? [one.id] : []))
    const days = wanted.days ?? []
    const named = number.parts.flatMap(({ day }) => { const field = day && askable.overThings?.map.objects[day.object]?.fields[day.field]; return field ? [field.title ?? day.field] : [] })
    const titles = wanted.day !== null || (days.length > 0 && days.every(({ to }) => to < today)) ? named : []
    return { all: allIn(wanted.where?.expr ?? null), numbers: ids.length > 0 ? ids : all, came: wanted.day === null && days.length === 1 ? named.map((title) => ({ title, ...days[0]! })) : [], times: titles.map((title) => ({ title, isMoment: days.length === 1 && days[0]!.from === days[0]!.to, isUntil: false })) }
  })
  const made = columns.flatMap(({ from, number }) => {
    return ('formula' in from ? filtersIn(from.formula) : []).map((own) => ({ all: [...whole, ...own], numbers: number === null ? all : [number], times: [], came: [] }))
  })
  const named = new Set(made.flatMap(({ numbers }) => numbers))
  const rest = all.filter((one) => !named.has(one))
  return made.length === 0 || rest.length > 0 ? [{ all: whole, numbers: rest, times: [], came: [] }, ...made] : made
}
/** `count(a)` and `sum(x, a)`: only the rows with `a` are in it. "Now less three months ago" is made of two, and the days of the one say nothing of the other. */
function filtersIn(expr: Expr): Expr[][] {
  if (expr.kind === 'call') { const own = expr.args.slice(expr.name === 'count' ? 0 : 1).flatMap((one) => allIn(one)); return own.length === 0 ? [] : [own] }
  return expr.kind === 'math' ? [...filtersIn(expr.left), ...filtersIn(expr.right)] : expr.kind === 'minus' ? filtersIn(expr.of) : []
}

/** `isMoment`: one day, or everything until a day. `isOneDay`: only what has its day then. `isUntil`: everything until a day that is over. `isSince`: everything from such a day on. */
interface TimeOver { title: string; isMoment: boolean; isUntil: boolean; isSince?: true; isOneDay?: true }
/** The columns by which a time that is over is chosen, or by which it is split into times. What stands inside of EXISTS chooses among other rows. */
function timesOver({ tables, keys, used, across, today }: CheckedQuestion, askable: Askable, all: readonly Expr[]): TimeOver[] {
  const ids = new Map(tables.map(({ as, id }) => [as, id]))
  const at = (path: string, isMoment: boolean, isUntil = false): TimeOver[] => {
    const [as, name] = [path.slice(0, path.lastIndexOf('.')), path.slice(path.lastIndexOf('.') + 1)]
    const table = ids.get(as) ?? (across ? as : undefined)
    const field = table === undefined ? undefined : (askable.tables.find(({ id }) => id === table)?.fields[name] ?? askable.overThings?.map.objects[table]?.fields[name])
    return field && isDay(field) ? [{ title: field.title ?? name, isMoment, isUntil }] : []
  }
  const from = new Map(all.flatMap((one) => daysAgainst(one, '>')).map(({ path, day }) => [path, day]))
  const until = all.flatMap((one) => daysAgainst(one, '<')).filter(({ day, isIn }) => day < today || (day === today && !isIn))
  return [
    ...(across ? used.periods.filter(({ to }) => to < today).flatMap(({ field, from: first, to }) => at(field, first === to).map((one) => ({ ...one, ...(first === to && { isOneDay: true as const }) }))) : []),
    ...[...from].filter(([path, day]) => day < today && !all.some((one) => daysAgainst(one, '<').some((other) => other.path === path))).flatMap(([path]) => at(path, false).map((one) => ({ ...one, isSince: true as const }))),
    ...until.flatMap(({ path, day }) => at(path, !from.has(path) || from.get(path) === day, !from.has(path) && day < today).map((one) => ({ ...one, ...(from.get(path) === day && { isOneDay: true as const }) }))),
    ...keys.flatMap((key) => (key.kind === 'part' ? at(key.field, false) : [])),
  ]
}
/** The columns that have to lie before a day (`<`), or behind it (`>`). `isIn`: on the day itself too. */
function daysAgainst(expr: Expr, sign: '<' | '>'): Array<{ path: string; day: string; isIn: boolean }> {
  if (expr.kind === 'logic') return [...daysAgainst(expr.left, sign), ...daysAgainst(expr.right, sign)]
  if (expr.kind !== 'compare' || !(expr.op.startsWith(sign) || expr.op === '==')) return []
  const { left, right } = expr
  return left.kind === 'reference' && left.reference.root === 'row' && right.kind === 'literal' && typeof right.value === 'string' && /^\d{4}-\d\d-\d\d/.test(right.value) ? [{ path: left.reference.path.join('.'), day: right.value.slice(0, 10), isIn: expr.op.endsWith('=') }] : []
}

/**
 * What the answer says: by what it goes as it is today, and by what the time. `by`: the titles of the columns that are said with it. `gone`: what is said already of numbers that leave out who has come
 * to an end since, such as a customer who left. `text`: the query as it was written.
 */
export function goesByToday(text: string, question: CheckedQuestion, askable: Askable, gone: readonly string[] = []): { notes: string[]; by: string[] } {
  // "overdue for more than 30 days" is written with today(), and `due_on < '2026-12-01'` beside "Overdue" is what was due by then and is unpaid to this day
  const isFromToday = /\btoday\s*\(/i.test(text)
  const said = countedIn(question, askable).flatMap(({ all, numbers: ids, times: own }) => {
    const numbers = ids.flatMap((id) => askable.numbers.find((one) => one.id === id) ?? askable.overThings?.numbers.find((one) => one.id === id) ?? [])
    const ofNow = [...numbers.flatMap((number) => {
      const found = gone.some((note) => note.startsWith(`"${number.title}" `)) ? null : ofToday(askable, number)
      return found === null ? [] : [{ title: number.title, by: found.by, begun: begunBy(askable, number, found.by), isMark: found.then === null, on: null, isOne: false }]
    }), ...byHand(question, askable, all, new Set(numbers.flatMap(({ written }) => [...columnsNamed(written.where ?? '')]))), ...statesByHand(question, askable, all)]
    const times = ofNow.length === 0 ? [] : [...own, ...timesOver(question, askable, all)]
    // "products on sale" with `last_day >= '2025-12-31' OR last_day IS NULL` beside it: 8,893 that are on sale today, and 9,234 were
    const twice = (by: readonly string[]): TimeOver | undefined => all.flatMap((one) => {
      const end = endsAfter(one)
      const field = end === null || end.day >= question.today ? undefined : columnAt(question, askable, [end.path])?.field
      return field?.title !== undefined && by.includes(field.title) ? [{ title: field.title, isMoment: false, isUntil: true }] : []
    })[0]
    return ofNow.flatMap(({ title, by, begun = [], isMark, on, isOne }) => {
      // "on rent on 31 December" as the contracts that began on that day and still run: 6 in place of 185. Those of a month are asked for as they are, and what was due by a day is said below
      const isOther = (one: TimeOver): boolean => !by.includes(one.title) || (begun.includes(one.title) && one.isOneDay === true)
      // "the cancelled ones of June" are right by the mark of today, and "how many were open on 30 June" is not
      // "open opportunities at the end of September" as those that close after it: each of them is open today. What is open today and was written since October is right by the day on which it ends
      const time = times.find((one) => isOther(one) && (isMark ? (one.isMoment && !isOne) || one.isSince : !one.isSince)) ?? (isMark || isFromToday ? undefined : (times.find((one) => one.isUntil && by.includes(one.title)) ?? (on === null ? twice(by) : undefined)))
      return time === undefined ? [] : [{ by, note: `"${title}" goes by ${by.map((one) => `"${one}"`).join(' and ')} as it ${on === null ? 'is today' : `was on ${on}`}. The time here goes by "${time.title}"${time.isSince ? FROM_THERE_ON : ''}.` }]
    })
  })
  return { notes: [...new Set([...said.map(({ note }) => note), ...countedIn(question, askable).flatMap(({ all, came }) => [...markedToday(question, askable, all), ...cameThen(question, askable, all, came)]), ...looksToday(question, askable)])], by: said.flatMap(({ by }) => by) }
}
/** "Turnover of 2026 with customers who rented a crane", looked for among the contracts that run today: whoever has brought the crane back since is missing, and 2.9 million stood there in place of 15.3 (#2558). */
function looksToday(question: CheckedQuestion, askable: Askable): string[] {
  const time = timesOver(question, askable, allIn(question.where)).find(({ isSince }) => !isSince)
  return time === undefined ? [] : (question.chosen ?? []).flatMap(({ isNot, tables, where }) => {
    const among = { ...question, tables }
    const found = isNot ? [] : allIn(where).flatMap((one) => daysAgainst(one, '>')).flatMap(({ path, day }) => (day < question.today ? [] : (columnAt(among, askable, [path]) ?? [])))
    const by = [...new Set(found.map(({ name, field }) => field.title ?? name))]
    return by.length === 0 ? [] : [`"${found[0]!.table.title}" goes by ${by.map((one) => `"${one}"`).join(' and ')} as it is today. The time here goes by "${time.title}".`]
  })
}
/** Nothing in it is of some day: it counts what is there now, by hand or with numbers that say how things are today. `text`: the query as it was written. */
export function isOnlyOfToday(text: string, question: CheckedQuestion, askable: Askable): boolean {
  if (question.used.periods.length > 0 || /\btoday\s*\(|_between\s*\(/i.test(text)) return false
  return question.used.numbers.every((id) => {
    const number = askable.numbers.find((one) => one.id === id) ?? askable.overThings?.numbers.find((one) => one.id === id)
    if (number === undefined || /_between\s*\(/.test(number.written.where ?? '')) return false
    // `count(*)` became the number of the claims, and nobody wrote that
    return number.written.where === null ? !new RegExp(`\\b${RegExp.escape(number.name)}\\b`, 'iu').test(text) : ofToday(askable, number) !== null
  })
}
const allIn = (expr: Expr | null): Expr[] => (expr === null ? [] : expr.kind === 'logic' && expr.op === 'and' ? [...allIn(expr.left), ...allIn(expr.right)] : [expr])
/** The table and the field of a column of a plain question. */
function columnAt({ tables, across }: CheckedQuestion, askable: Askable, path: readonly string[]): { table: AskableTable; name: string; field: ObjectField } | null {
  const whole = path.join('.')
  const name = whole.slice(whole.lastIndexOf('.') + 1)
  const of = whole.slice(0, whole.lastIndexOf('.'))
  const table = askable.tables.find(({ id }) => id === (across ? of : tables.find(({ as, isOptional }) => as === of && !isOptional)?.id))
  const field = table?.fields[name]
  return table && field ? { table, name, field } : null
}
const missingIn = (expr: Expr): readonly string[] | null => (expr.kind === 'call' && expr.name === 'is_missing' && expr.args[0]?.kind === 'reference' && expr.args[0].reference.root === 'row' ? expr.args[0].reference.path : null)
/** The columns by which a number of today begins, `begins_on <= today()`, when it goes by another one too: a time by such a day alone is what began then. */
function begunBy(askable: Askable, { table, written: { where } }: AskableNumber | AskableAcross, by: readonly string[]): string[] {
  const names = [...(where ?? '').matchAll(/([\p{L}_][\p{L}\p{N}_.]*)\s*<=?\s*today\(\)/gu)].map(([, name]) => name!)
  const titles = names.flatMap((name) => {
    const [as, field] = [name.slice(0, Math.max(0, name.lastIndexOf('.'))), name.slice(name.lastIndexOf('.') + 1)]
    return askable.tables.find(({ id, name: called }) => (as === '' ? id === table : [id, called].includes(as)))?.fields[field]?.title ?? field
  })
  return by.every((one) => titles.includes(one)) ? [] : titles
}
/** What is missing, or comes after a day: `closed_at IS NULL OR closed_at >= '2026-07-01'`. */
function endsAfter(expr: Expr): { path: string; day: string } | null {
  if (expr.kind !== 'logic' || expr.op !== 'or') return null
  for (const [missing, other] of [[expr.left, expr.right], [expr.right, expr.left]] as const) {
    const path = missingIn(missing)?.join('.')
    const found = path === undefined ? undefined : daysAgainst(other, '>').find((one) => one.path === path)
    if (found) return found
  }
  return null
}
/** What is as it is today. `on`: or as it was on this day. `isOne`: one state is chosen, as in "the cancelled orders of 1 October", and that is no question about how it stood. */
interface OfNow { title: string; by: string[]; /** Those among them by which it begins. */ begun?: string[]; isMark: boolean; on: string | null; isOne: boolean }
/** "Open opportunities on 1 October" as `stage != 'Won' AND stage != 'Lost' AND closes_on > '2026-10-01'`, without the number of the company: it is the stage of today in the same way. */
function statesByHand(question: CheckedQuestion, askable: Askable, all: readonly Expr[]): OfNow[] {
  const left = new Map<string, number>()
  const see = (expr: Expr, isNot: boolean): void => {
    if (expr.kind === 'not') see(expr.of, !isNot)
    else if (expr.kind === 'logic' && isNot === (expr.op === 'or')) { see(expr.left, isNot); see(expr.right, isNot) }
    else if (expr.kind === 'compare' && (expr.op === '==' || expr.op === '!=') && expr.left.kind === 'reference' && expr.left.reference.root === 'row' && expr.right.kind === 'literal') {
      const path = expr.left.reference.path.join('.')
      left.set(path, (left.get(path) ?? 0) + (isNot === (expr.op === '==') ? 1 : 0))
    }
  }
  for (const one of all) see(one, false)
  return [...left].flatMap(([path, many]) => {
    const column = columnAt(question, askable, [path])
    // a number of the company has said it already, and an order that was not cancelled says nothing of today
    const isSaid = question.used.numbers.some((id) => columnsNamed([...askable.numbers, ...(askable.overThings?.numbers ?? [])].find((one) => one.id === id)?.written.where ?? '').has(column?.name.toLowerCase() ?? ''))
    return column && !isSaid && isState(column.name, column.field) && !isHabit(askable, [column.table], column.name, false) ? [{ title: column.table.title, by: [column.field.title ?? column.name], isMark: true, on: null, isOne: many < 2 }] : []
  })
}
/**
 * `closed_at IS NULL`, written without a number of the company. Nothing has ended after a day that is still to come, so that is the same. `on`: the lines are months, and what had not ended by one day is
 * counted in all of them, also in those that came after it.
 */
function byHand(question: CheckedQuestion, askable: Askable, all: readonly Expr[], /** What a number of the company says itself. */ said: ReadonlySet<string>): OfNow[] {
  const split = question.keys.find(({ kind }) => kind === 'part')
  const last = all.flatMap((one) => daysAgainst(one, '<')).filter(({ path }) => split?.kind === 'part' && path === split.field).map(({ day }) => day).toSorted()[0] ?? question.today
  return all.flatMap((one) => {
    const after = endsAfter(one)
    const isNow = after !== null && after.day >= question.today
    const path = missingIn(one)?.join('.') ?? (after !== null && (isNow || (split !== undefined && after.day < last)) ? after.path : null)
    const column = path === null ? null : columnAt(question, askable, [path])
    return column && isDay(column.field) && !said.has(column.name.toLowerCase()) && !isHabit(askable, [column.table], column.name, true) ? [{ title: column.table.title, by: [column.field.title ?? column.name], isMark: false, on: after === null || isNow ? null : after.day, isOne: false }] : []
  })
}
/**
 * "How many key accounts did we have a year ago?": whoever asks for what had not ended by a day of the past, and for a mark beside it, gets the mark of today. And so does who takes everything that had begun
 * by such a day, and forgets that some of it has ended since: 266 key accounts, and no word about it. A state is left alone there: "the orders before October that were cancelled" are right.
 */
function markedToday(question: CheckedQuestion, askable: Askable, all: readonly Expr[]): string[] {
  const isOpen = all.some((one) => (endsAfter(one)?.day ?? question.today) < question.today)
  const from = new Set(all.flatMap((one) => daysAgainst(one, '>')).map(({ path }) => path))
  if (!isOpen && !all.some((one) => daysAgainst(one, '<').some(({ path, day }) => day < question.today && !from.has(path)))) return []
  const marks = all.flatMap((one) => (one.kind === 'logic' ? [] : columnsIn(one).flatMap((path) => { const found = columnAt(question, askable, [path]); return found && !isHabit(askable, [found.table], found.name, false) && (found.field.type === 'boolean' || (isOpen && isState(found.name, found.field))) ? [found.field.title ?? found.name] : [] })))
  return [...new Set(marks)].map((title) => `"${title}" ${MARK_OF_TODAY}`)
}
/** The day by which something had not ended: `closed_at IS NULL OR closed_at >= '2026-12-01'`, and also `closed_at IS NULL OR NOT during(closed_at, '2026-11-30')`. */
function notEndedBy(expr: Expr): { path: string; day: string } | null {
  const found = endsAfter(expr)
  if (found !== null || expr.kind !== 'logic' || expr.op !== 'or') return found
  for (const [missing, other] of [[expr.left, expr.right], [expr.right, expr.left]] as const) {
    const path = missingIn(missing)?.join('.')
    const of = other.kind === 'not' ? daysAgainst(other.of, '>').find((one) => one.path === path) : undefined
    if (of) return of
  }
  return null
}
/**
 * "How many open claims did we have a month ago?" as `during(written_at, '2026-11-30') AND (closed_at IS NULL OR …)`: 4 claims were written on that day and not closed on it, and 70 were open. It is right
 * for "how many claims of November were still open at its end", and the answer says which of the two it is.
 */
function cameThen(question: CheckedQuestion, askable: Askable, all: readonly Expr[], own: readonly Came[]): string[] {
  const ends = all.flatMap((one) => { const end = notEndedBy(one); return end !== null && end.day < question.today ? [end.path] : [] })
  if (ends.length === 0) return []
  const until = all.flatMap((one) => daysAgainst(one, '<'))
  const came = all.flatMap((one) => daysAgainst(one, '>')).flatMap(({ path, day, isIn }): Came[] => {
    const last = until.find((other) => other.path === path)
    // a line for each month is of what began in it, and whoever reads it sees so
    if (ends.includes(path) || last === undefined || question.keys.some((key) => key.kind === 'part' && key.field === path)) return []
    // also of another table: "customers on 1 January" were once those who ordered on that day, and once those who ordered in the year before it
    const column = columnAt(question, askable, [path])
    return column && isDay(column.field) ? [{ title: column.field.title ?? column.name, from: isIn ? day : dayBeside(day, 1), to: last.isIn ? last.day : dayBeside(last.day, -1) }] : []
  })
  return [...own, ...came].map(({ title, from, to }) => `Only what has a "${title}" from ${from} to ${to} counts here. ${CAME_THEN}`)
}
const dayBeside = (day: string, by: number): string => new Date(Date.parse(day) + by * 86_400_000).toISOString().slice(0, 10)

/** `written_at < '2026-02-01' AND (closed_at IS NULL OR closed_at >= '2026-02-01')`: what had begun by a day and had not ended. */
const wasThere = (when: AskedExpr): boolean => { const { begun, notEnded } = daysOf(when); return notEnded.some(({ name }) => begun.some((other) => other.name !== name)) }
interface NamedDay { name: string; table: string | null; day: string; /** On the day itself too. */ isIn: boolean; /** Beside "is missing". */ isOpen: boolean }
/** The columns that lie before a day, and those that lie behind one or are missing. */
function daysOf(when: AskedExpr): { begun: NamedDay[]; notEnded: NamedDay[] } {
  const beside = (expr: AskedExpr, sign: '<' | '>'): NamedDay[] => {
    if (expr.kind === 'logic' && expr.op === 'or') return [[expr.left, expr.right], [expr.right, expr.left]].flatMap(([missing, other]) => (missing!.kind === 'missing' && missing!.of.kind === 'name' ? beside(other!, sign).filter(({ name }) => name === (missing!.of as { name: string }).name.toLowerCase()).map((one) => ({ ...one, isOpen: true })) : []))
    if (expr.kind !== 'compare' || !expr.op.startsWith(sign) || expr.op === '<>' || expr.left.kind !== 'name' || (expr.right.kind !== 'text' && expr.right.kind !== 'day') || !/^\d{4}-\d\d/.test(expr.right.value)) return []
    return [{ name: expr.left.name.toLowerCase(), table: expr.left.table?.toLowerCase() ?? null, day: expr.right.value.slice(0, 10), isIn: expr.op.endsWith('='), isOpen: false }]
  }
  const all = andIn(when)
  return { begun: all.flatMap((one) => beside(one, '<')), notEnded: all.flatMap((one) => beside(one, '>')) }
}
/**
 * "How many open opportunities did we have on 1 October?" as `closes_on < '2026-10-02' AND (closes_on IS NULL OR closes_on >= '2026-10-02')`: no row is both, and the answer was 0. The table has one day
 * only, and it stood for the first one and for the last one. Null: this can be.
 */
export function neverThere(when: AskedExpr): string | null {
  const { begun, notEnded } = daysOf(when)
  const found = notEnded.find((end) => end.isOpen && begun.some((one) => one.name === end.name && one.table === end.table && (one.day < end.day || (one.day === end.day && !(one.isIn && end.isIn)))))
  return found === undefined ? null : `"${found.name}" cannot lie before a day and behind it, so this counts nothing. What had begun by a day and had not ended needs two columns: the day on which it began, and the day on which it ended. When the table has no such two columns, nobody can count it.`
}
const andIn = (expr: AskedExpr): AskedExpr[] => (expr.kind === 'logic' && expr.op === 'and' ? [...andIn(expr.left), ...andIn(expr.right)] : [expr])
/**
 * "Open claims month by month" as one CASE with a WHEN for the end of each month: 47, 45, 41 in place of 47, 50, 46. A row counts in the first WHEN that fits it, and a claim that was open at the end of
 * three months stands in the first of them only. Null: the rows of this CASE are apart.
 */
export const standsInSeveral = ({ cases, otherwise }: Pick<Extract<AskedExpr, { kind: 'case' }>, 'cases' | 'otherwise'>, where: AskedExpr | null): string | null => (
  cases.filter(({ when }) => wasThere(when)).length > 1 || (otherwise !== null && otherwise.kind !== 'nothing' && where !== null && andIn(where).some((one) => isOfTwoDays(one, cases))) ? SEVERAL_DAYS : null
)
/**
 * "More open claims now than three months ago?" as `CASE WHEN closed_at IS NULL THEN 'now' ELSE 'then' END … WHERE closed_at IS NULL OR (written_at < '2026-10-01' AND closed_at >= '2026-10-01')`: what was
 * open then and still is stands under "now" alone, 38 in place of 47. With the first day outside of OR it is another question and right: which of those that were open then still are.
 */
function isOfTwoDays(expr: AskedExpr, cases: ReadonlyArray<{ when: AskedExpr }>): boolean {
  if (expr.kind !== 'logic' || expr.op !== 'or') return false
  return [[expr.left, expr.right], [expr.right, expr.left]].some(([now, then]) => {
    const of = now!.kind === 'missing' && now!.of.kind === 'name' ? now!.of.name.toLowerCase() : null
    const { begun, notEnded } = daysOf(then!)
    return of !== null && begun.some(({ name }) => name !== of) && notEnded.some(({ name }) => name === of) && cases.some(({ when }) => within(when).some((one) => one.kind === 'name' && one.name.toLowerCase() === of))
  })
}
const SEVERAL_DAYS = "A row counts only in the first WHEN that fits it, and what was there on several of these days belongs to each of them. Write one column for each of these days, and no CASE and no GROUP BY for them: the same count or sum as now, with FILTER (WHERE began < '2026-02-01' AND (ended IS NULL OR ended >= '2026-02-01')) AS january, and so on. For now it is FILTER (WHERE ended IS NULL)."
