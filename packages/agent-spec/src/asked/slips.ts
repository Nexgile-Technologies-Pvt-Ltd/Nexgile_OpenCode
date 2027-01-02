/**
 * What a model writes by mistake and every database takes without a word (PRV-2, #2477, docs/agents/company-map-measured.md). Each was a wrong number of a real model that looked right. One of them is
 * no question at all and is refused with the way to write it. The others can be meant so: then the answer says what was counted, and a model that asks hears it once before anybody gets the number.
 */
import type { Expr } from '../expr/tree.ts'
import { columnsIn, partsOf, rightsOf } from '../meanings/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import type { Askable, AskableNumber, AskableTable } from './askable.ts'
import type { CheckedQuestion } from './check.ts'
import { everyLine } from './every-line.ts'
import { everyTime } from './histories.ts'
import { calledIn, insideAll } from './numbers.ts'
import type { AskedExpr, AskedQuery } from './parse.ts'
import type { QueryProblem } from './problem.ts'
import { outOfEach } from './scope.ts'
import { everyReading } from './standings.ts'
import { placeOf, saysWhichRow } from './things.ts'
import { forgottenCodes } from './forgotten-codes.ts'
import { looksPast } from './looks-past.ts'
import { markedToo } from './marked.ts'
import { asItStandsIn, lookedAt, lookedIn, onlyIn, overToo, unexplainedIn } from './unexplained.ts'
import { pricedPer, unitsTogether } from './units-together.ts'
import { within } from './walk.ts'
import { addedAlike, takenOff } from './alike.ts'
import { goesByToday } from './on-another-day.ts'
import { sameAgain } from './the-same-again.ts'
import { columnsNamed, LOOKED_IN_MORE, sayUnusual, usualOf } from './usual.ts'
import { sumWithoutToday } from './whom.ts'

/**
 * `SELECT turnover FROM customer HAVING overdue > 0` reads like "of the customers with something overdue" and is the turnover of everybody, or nothing. Null: each group is chosen for itself.
 */
export function chosenByNothing({ having, groupBy }: AskedQuery): QueryProblem | null {
  if (having === null || groupBy.length > 0) return null
  return {
    code: 'not_allowed', from: having.from, to: having.to,
    message: 'HAVING chooses among groups, and without GROUP BY there is only one, of everything: it gives the total of all rows or nothing. To count only some rows, choose them in WHERE: a condition, or EXISTS (SELECT 1 FROM … WHERE …) for those with a row in another table. To choose groups, name them in GROUP BY.',
  }
}

/**
 * "The largest order?" as `SELECT turnover FROM order ORDER BY turnover DESC LIMIT 1`: one line with the turnover of all orders, which looks like that of the largest one. Null: there are lines to choose from, or
 * nothing is chosen: `ORDER BY 1` alone changes nothing.
 */
export function sortedAlone({ orderBy, groupBy, limit }: AskedQuery, { isGrouped, keys, used }: CheckedQuestion, askable: Askable, mayWorkOn: boolean): QueryProblem | null {
  const [first] = orderBy
  if (first === undefined || (limit !== 1 && !orderBy.some(({ isDescending }) => isDescending)) || groupBy.length > 0 || !isGrouped || keys.length > 0) return null
  const each = mayWorkOn && used.numbers[0] !== undefined ? outOfEach(askable, used.numbers[0], 'max') : ''
  return {
    code: 'not_allowed', from: first.expr.from, to: first.expr.to,
    message: `ORDER BY chooses among lines, and without GROUP BY there is only one, with the number of all rows together. Name in GROUP BY what each line is of, such as the customer.${each === '' ? '' : ` The largest one of them all: ${each}, with the WHERE inside.`} Leave ORDER BY out when the number of all rows is meant.`,
  }
}

/** With this begins the note of lines that stand there because of a number that has conditions of its own. */
export const CHOSEN_BY = 'What is found here is decided by'
/**
 * "Who owes more than their limit?" with a number that only counts what is overdue: `HAVING overdue > max(credit_limit)`. Whoever reads "2 customers" sees nothing of that, and a small model takes the
 * number whose name comes near. One that is held against a number that somebody writes, `HAVING turnover > 1000`, is the number that the question is about.
 */
export function chosenBy({ having, items }: AskedQuery, { used, tables }: CheckedQuestion, askable: Askable): string[] {
  const { numbers, overThings } = askable
  if (having === null) return []
  const ofMap = [...numbers, ...(overThings?.numbers ?? [])].filter(({ id, written }) => used.numbers.includes(id) && written.where !== null)
  // also by the name that it has behind AS, which may stand for another one
  const inFull = (expr: AskedExpr, depth = 0): AskedExpr[] => insideAll(expr).flatMap((part) => {
    const item = part.kind === 'name' && part.table === null && depth < 5 ? items.find(({ as }) => as !== null && as.toLowerCase() === part.name.toLowerCase()) : undefined
    return item ? inFull(item.expr, depth + 1) : [part]
  })
  return [...new Set(insideAll(having).filter(({ kind }) => kind === 'compare' || kind === 'between').flatMap((held) => {
    const parts = inFull(held)
    const field = parts.flatMap((part) => (part.kind === 'call' && (part.name === 'max' || part.name === 'min') && part.args[0]?.kind === 'name' ? [`${part.name}(${part.args[0].name})`] : []))[0]
    const names = new Set(parts.flatMap((part) => calledIn(part) ?? (part.kind === 'name' && part.table === null ? part.name : [])).map((name) => name.toLowerCase()))
    return field === undefined ? [] : ofMap.filter(({ id, name, title }) => [id, name, title].some((one) => names.has(one.toLowerCase()))).map((number) => {
      const { name, title, written: { formula, where } } = number
      const other = sumWithoutToday(askable, number, askable.tables.filter(({ id }) => tables.some((one) => one.id === id)), field)
      const how = other === null ? `work it out yourself: ${formula} of the rows that are meant, with GROUP BY, and ${field} in HAVING, in one query without ${name}.`
        : `leave out ${other.without} and work it out yourself, in one query without ${name}: ${other.query}.`
      return `${CHOSEN_BY} "${title}", which counts only the rows with ${where}. When the question means others too, ${how}`
    })
  }))]
}

/** With this begins the note of a number that was counted over all days, although the query names a time. */
export const COUNTED_ALWAYS = 'Counted over all days'
/** A column with days, or with days and the time of day. */
export const isDay = (field: ObjectField | undefined): boolean => field?.type === 'string' && (field.format === 'date' || field.format === 'date-time')
const sideOf = (path: string): string => path.slice(0, path.lastIndexOf('.'))
/** In a question about numbers over several sources a column is `[object, field]`. */
const columnsOf = (expr: Expr): Array<readonly string[]> => [...partsOf(expr)].flatMap((part) => (part.kind === 'reference' && part.reference.root === 'row' ? [part.reference.path] : []))
/** Whether anything but the rows that are looked for is of some day: a condition, one of a single number, or what each line stands for. */
/** The same expression without `is_missing(left_at)`. */
function beyondMissing(expr: Expr): Expr {
  switch (expr.kind) {
    case 'not': case 'minus': return { ...expr, of: beyondMissing(expr.of) }
    case 'compare': case 'math': case 'logic': return { ...expr, left: beyondMissing(expr.left), right: beyondMissing(expr.right) }
    case 'call': return { ...expr, args: expr.name === 'is_missing' ? [] : expr.args.map(beyondMissing) }
    default: return expr
  }
}
function isOfSomeDay({ where, tables, keys, columns, having, across }: CheckedQuestion, { tables: all, overThings }: Askable): boolean {
  if (across?.asked.some(({ wanted: { day, days } }) => day !== null || days !== null)) return true
  const ids = new Map(tables.map(({ as, id }) => [as, id]))
  // whether a day stands there at all is no time
  const paths = [where, having, ...columns.map(({ from }) => ('formula' in from ? from.formula : null))].flatMap((one) => (one ? columnsIn(beyondMissing(one)) : []))
  const grouped = keys.flatMap((key) => (key.kind === 'part' || key.kind === 'field' ? [key.field] : []))
  return [...paths, ...grouped].some((path) => isDay(all.find(({ id }) => id === ids.get(sideOf(path)))?.fields[path.slice(path.lastIndexOf('.') + 1)]))
    || (across?.asked ?? []).some(({ wanted }) => wanted.where !== null && columnsOf(beyondMissing(wanted.where.expr)).some(([object, field]) => isDay(overThings?.map.objects[object!]?.fields[field!])))
}
/** The numbers of a question that have a day of their own, and so are another number in each month. */
const withDays = ({ used }: CheckedQuestion, { numbers, overThings }: Askable): Array<Pick<AskableNumber, 'id' | 'name' | 'title' | 'written'>> => used.numbers.flatMap((id): Array<Pick<AskableNumber, 'id' | 'name' | 'title' | 'written'>> => {
  const one = numbers.find((number) => number.id === id)
  if (one) return one.day === null ? [] : [one]
  const over = overThings?.numbers.find((number) => number.id === id)
  return over?.number?.parts.some(({ day, looksBack }) => day !== null && looksBack === undefined) ? [over] : []
})
/**
 * The titles of the numbers that count every day there is, because nothing in the query is of some day. Who was asked for a quarter and forgot it in the query reads it beside the answer: an agent
 * said the turnover of all years for that of the fourth quarter (#2430). Not those that say by themselves how things are today.
 */
export function ofAllDays(question: CheckedQuestion, askable: Askable): string[] {
  if (question.used.periods.length > 0 || isOfSomeDay(question, askable)) return []
  return withDays(question, askable).filter(({ written: { where } }) => !where?.includes('today()')).map(({ title }) => title)
}
/** "Who bought most in 2026", with 2026 only where the customers are chosen: what they bought is then that of all years. */
function alwaysCounted(question: CheckedQuestion, askable: Askable): string | null {
  const { used, chosen = [] } = question
  const inside = new Map(chosen.flatMap((one) => one.tables.map(({ as, id }) => [as, id] as const)))
  // `during(l.written_at, '2026')`, and `l.written_at >= '2026-01-01'`, which says the same
  const chosenBy = chosen.flatMap(({ tables, where }) => (where === null ? [] : columnsIn(beyondMissing(where)).filter((path) => isDay(askable.tables.find(({ id }) => id === tables.find(({ as }) => as === sideOf(path))?.id)?.fields[path.slice(path.lastIndexOf('.') + 1)]))))
  const days = [...used.periods.map(({ field }) => field), ...chosenBy]
  if (days.length === 0 || days.some((field) => !inside.has(sideOf(field))) || isOfSomeDay(question, askable)) return null
  const titles = withDays(question, askable).map(({ title }) => title)
  if (titles.length === 0) return null
  const names = [...new Set(days.map((field) => askable.tables.find(({ id }) => id === inside.get(sideOf(field)))?.name ?? sideOf(field)))]
  return `${COUNTED_ALWAYS}: the time in this query chooses only among the rows of ${names.join(' and ')}, and ${titles.map((title) => `"${title}"`).join(' and ')} ${titles.length === 1 ? 'has' : 'have'} none here.`
}

/** The numbers over several sources that a formula names, each by its place among those that are asked. */
const placesIn = (expr: Expr): number[] => [...partsOf(expr)].flatMap((part) => (part.kind === 'reference' && part.reference.root === 'row' && part.reference.path.length === 3 && part.reference.path[0] === 'number' ? [Number(part.reference.path[2])] : []))
/**
 * "The largest customers of 2025", with 2025 only where the lines are put in order or chosen: `SELECT name, turnover … ORDER BY turnover FILTER (WHERE during('2025'))`. They are the right customers
 * beside what each of them has bought in all years, and it looks like the turnover of 2025.
 */
function orderedByOtherDays(question: CheckedQuestion, askable: Askable): string | null {
  const { columns, order, having, across } = question
  const shown = columns.flatMap(({ from }) => ('formula' in from ? [from.formula] : []))
  const [orders, chooses] = [order.flatMap(({ by }) => ('formula' in by ? [by.formula] : [])), having === null ? [] : [having]]
  // what the query says beside its formulas holds for all of them
  const onlyIn = (formulas: readonly Expr[]): CheckedQuestion => ({
    ...question, columns: formulas.map((formula) => ({ ...columns[0]!, from: { formula } })), having: null,
    ...(across && { across: { ...across, asked: formulas.flatMap(placesIn).map((place) => across.asked[place]!) } }),
  })
  if (isOfSomeDay(onlyIn(shown), askable)) return null
  const by = [orders, chooses].map((formulas) => formulas.length > 0 && isOfSomeDay(onlyIn(formulas), askable))
  const ids = new Set(shown.flatMap(placesIn).map((place) => across!.asked[place]!.number.id))
  const titles = withDays(question, askable).filter(({ title }) => !across || askable.overThings?.numbers.some((one) => one.title === title && ids.has(one.id))).map(({ title }) => title)
  if (!by.some(Boolean) || titles.length === 0) return null
  const what = [by[0] && 'the order of the lines', by[1] && 'which lines there are'].filter(Boolean).join(' and ')
  return `${COUNTED_ALWAYS}: the time in this query chooses only ${what}, and ${titles.map((title) => `"${title}"`).join(' and ')} ${titles.length === 1 ? 'has' : 'have'} none here.`
}
/** A time in the words of a query: `during('2026-12')`, or a day beside a column. */
const namesDays = (expr: AskedExpr | null): boolean => expr !== null && insideAll(expr).some((part) => (part.kind === 'call' && part.name === 'during') || part.kind === 'day' || (part.kind === 'text' && /^\d{4}-\d\d/.test(part.value)))
/**
 * The same the other way round: "For which regions is the turnover of December above a million?" with December only behind the number that is shown, `SELECT region, turnover FILTER (WHERE
 * during('2026-12')) … HAVING turnover > 1000000`. Each region stands there that ever sold so much, beside a December that is far below (#2478).
 */
export function byAllDays({ items, where, having, orderBy }: AskedQuery, question: CheckedQuestion, askable: Askable): string[] {
  if (namesDays(where)) return []
  const dated = withDays(question, askable).filter(({ written }) => !written.where?.includes('today()'))
  /** The numbers in these expressions. `isOf`: those with a time behind them, or those without any. */
  const inThese = (of: readonly AskedExpr[], isOf: 'days' | 'all'): string[] => of.flatMap(insideAll).flatMap((part) => {
    const only = part.kind === 'call' ? part.only : null
    const name = part.kind === 'name' && part.table === null ? part.name : calledIn(part)
    return name === null || namesDays(only) !== (isOf === 'days') ? [] : dated.filter((one) => [one.id, one.name, one.title].some((own) => own.toLowerCase() === name.toLowerCase())).map(({ title }) => title)
  })
  const shown = items.map(({ expr }) => expr)
  const [ofDays, ofAll] = [inThese(shown, 'days'), inThese(shown, 'all')]
  // a name that stands behind AS is what it names: ORDER BY goes by the column then
  const named = new Set(items.flatMap(({ as }) => (as === null ? [] : [as.toLowerCase()])))
  const places = [orderBy.flatMap(({ expr }) => (expr.kind === 'name' && named.has(expr.name.toLowerCase()) ? [] : [expr])), having === null ? [] : [having]]
  const [orders, chooses] = places.map((of) => inThese(of, 'all').filter((title) => ofDays.includes(title) && !ofAll.includes(title)))
  const titles = [...new Set([...orders!, ...chooses!])]
  if (titles.length === 0) return []
  const what = [orders!.length > 0 && 'the order of the lines', chooses!.length > 0 && 'which lines there are'].filter(Boolean).join(' and ')
  return [`${COUNTED_ALWAYS}: ${titles.map((title) => `"${title}"`).join(' and ')} ${titles.length === 1 ? 'decides' : 'decide'} ${what} by all days, and what is shown has a time.`]
}

/**
 * "Which product groups make more than ten percent of the turnover of 2026?" as `100 * turnover FILTER (WHERE during('2026')) / sum(turnover) OVER ()`: the year of each group against what all of
 * them sold in all years, and no group has ten percent of that (#2481).
 */
export function sharesOfAllDays({ items, where, kept }: AskedQuery, question: CheckedQuestion, askable: Askable): string[] {
  if (namesDays(where)) return []
  const dated = withDays(question, askable).filter(({ written }) => !written.where?.includes('today()'))
  const titlesIn = (expr: AskedExpr, isOf: 'days' | 'all'): string[] => within(expr).flatMap((part) => {
    const name = part.kind === 'name' && part.table === null ? part.name : calledIn(part)
    return name === null || namesDays(part.kind === 'call' ? part.only : null) !== (isOf === 'days') ? [] : dated.filter((one) => [one.id, one.name, one.title].some((own) => own.toLowerCase() === name.toLowerCase())).map(({ title }) => title)
  })
  const titles = [...items.map(({ expr }) => expr), ...(kept ? [kept] : [])].flatMap(within).flatMap((part) => {
    if (part.kind !== 'math' || part.op !== '/') return []
    const ofDays = titlesIn(part.left, 'days')
    return within(part.right).flatMap((below) => (below.kind === 'over' && below.of !== null ? titlesIn(below.of, 'all') : [])).filter((title) => ofDays.includes(title))
  })
  return [...new Set(titles)].map((title) => `${COUNTED_ALWAYS}: "${title}" of one time is held here against "${title}" of all days together.`)
}

/** With this begins the note of an answer that counts numbers of a source, of which one customer can have two. */
export const COUNTED_NUMBERS = 'Counted by'
/** The columns that are counted as different ones, or of which each has a line. */
function countedBy({ isGrouped, keys, columns, having }: CheckedQuestion): string[] {
  const formulas = [...columns.map(({ from }) => ('formula' in from ? from.formula : null)), having].filter((one) => one !== null)
  const different = formulas.flatMap((one) => [...partsOf(one)].flatMap((part) => (part.kind === 'call' && part.name === 'count_different' ? columnsIn(part.args[0]!).slice(0, 1) : [])))
  return [...different, ...(isGrouped ? keys.flatMap((key) => (key.kind === 'field' ? [key.field] : [])) : [])]
}
/** "How many customers ordered", counted by the customer number of the orders: whoever got a new number has two in it. The map says so of the part of the thing to which it leads. */
function countedNumbers(question: CheckedQuestion, { tables, links }: Askable): string[] {
  const ids = new Map(question.tables.map(({ as, id }) => [as, id]))
  return [...new Set(countedBy(question))].flatMap((path) => {
    const [table, field] = [tables.find(({ id }) => id === ids.get(sideOf(path))), path.slice(path.lastIndexOf('.') + 1)]
    if (!table) return []
    for (const { from, to } of links) for (const [own, other] of [[from, to], [to, from]] as const) {
      if (own.table !== table.id || own.fields.length !== 1 || own.fields[0] !== field) continue
      const whole = tables.find(({ id }) => id === other.table)
      if (!whole?.thing || whole.key.length !== 1) continue
      // an order is one order, whatever leads to it. Only a table that the thing is made of has two rows for one of them
      if (table.key.length === 1 && table.key[0] === field && !whole.thing.parts.some((part) => part.table.id === table.id)) continue
      const place = placeOf(whole, other.fields[0]!)
      if (!whole.thing.parts.some((part) => (part.table.id === table.id || part.table.id === place.object) && saysWhichRow(part.key))) continue
      return [`${COUNTED_NUMBERS} "${field}" of ${table.name}: two of them can stand for one and the same of "${whole.title}", and then it counts twice. To count each once, join ${whole.name} and take ${whole.name}.${whole.key[0]}.`]
    }
    return []
  })
}

interface AddedUp { name: string; used: { table: Pick<AskableTable, 'id' | 'title'> } }
/** The number of the company that adds up these amounts in all currencies, each changed into the same one. Null: it has none. */
export function changedIn({ overThings }: Askable, { name, used }: AddedUp): { id: string; name: string; title: string; unit: string } | null {
  const found = overThings?.numbers.find(({ table, number, written }) => table === used.table.id && number?.currency != null && number.parts.some(({ with: changed }) => changed !== null) && written.formula.replace(/\s/g, '') === `sum(${name})`)
  return found ? { id: found.id, name: found.name, title: found.title, unit: found.number!.currency! } : null
}
export function oneCurrency(askable: Askable, added: AddedUp, currency: string): string {
  const all = changedIn(askable, added)
  return `${onlyIn(currency, added.used.table.title)}${all === null ? '' : ` ${all.name} (${all.title}) has all of them, changed into ${all.unit}.`}`
}

/** With this ends the note of a number that leaves out what has come to an end since the time that a question names. */
export const GONE_SINCE = 'is left out, also of the time that this question names.'
const ENDED = /(?<!\bnot\s)\bis_missing\(\s*([\w-]+)\.([\w-]+)\s*\)/g
/**
 * "How many customers ordered in 2025" with the number "Customers", which takes only those who have not left: whoever left in 2026 ordered in 2025 and is missing. Only a day of what the rows belong to,
 * such as the customer of an order: "not paid yet" of the invoices themselves is what somebody asks for.
 */
function goneSince({ used, chosen = [] }: CheckedQuestion, { tables, numbers, overThings }: Askable): string[] {
  const inside = new Set(chosen.flatMap((one) => one.tables.map(({ as }) => as)))
  if (!used.periods.some(({ field }) => !inside.has(sideOf(field)))) return []
  return used.numbers.flatMap((id) => {
    const number = numbers.find((one) => one.id === id) ?? overThings?.numbers.find((one) => one.id === id)
    const where = number?.written.where ?? ''
    if (!number || /\bor\b/.test(where)) return []
    const ends = [...where.matchAll(ENDED)].flatMap(([, of, name]) => {
      const field = tables.find((table) => table.id === of)?.fields[name!]
      return field && isDay(field) ? [`"${field.title}"`] : []
    })
    return ends.length === 0 ? [] : [`"${number.title}" counts only what has no ${ends.join(' and no ')} until today. What has one by now ${GONE_SINCE}`]
  })
}

/** In the note of a list whose names another system says in its own way. */
export const OWN_NAMES = 'has names of its own for the same ones, such as'
/** A name that people say, and no code such as "N", "DE" or "NORTH". */
const isSaid = (value: unknown): value is string => typeof value === 'string' && /\p{Ll}{2}|\p{Lo}{2}/u.test(value)
/**
 * "Turnover by region" with the names that the ERP has for its offices, "Nord" and "Süd", where the CRM says "North" of each customer. Every number is right, and whoever looks for "North" does not
 * find it. Only where a link of the map leads from the one to the other, and the map itself knows the values there.
 */
function ownNamesElsewhere({ isGrouped, keys, tables: used }: CheckedQuestion, { tables, links }: Askable): string[] {
  if (!isGrouped) return []
  const ids = new Map(used.map(({ as, id }) => [as, id]))
  const at = (path: string) => {
    const table = tables.find(({ id }) => id === ids.get(sideOf(path)))
    return table ? { table, place: placeOf(table, path.slice(path.lastIndexOf('.') + 1)) } : null
  }
  const shown = keys.flatMap((key) => (key.kind === 'field' ? [at(key.field)] : [])).filter((one) => one !== null)
  const isShown = (object: string, field: string) => shown.some(({ place }) => place.object === object && place.field === field)
  return shown.flatMap(({ table, place }) => {
    const from = table.thing?.parts.find((part) => part.table.id === place.object)?.table ?? table
    const named = from.fields[place.field]
    if (named?.type !== 'string' || named.format !== undefined || named.enum || from.key.includes(place.field)) return []
    for (const link of links) for (const [own, other] of [[link.from, link.to], [link.to, link.from]] as const) {
      const ends = tables.find(({ id }) => id === other.table)
      if (ends === undefined || own.fields.length !== 1 || !(ends.id === from.id || ends.thing?.parts.some((part) => part.table.id === from.id))) continue
      const start = tables.find(({ id }) => id === own.table)
      const { object, field } = start ? placeOf(start, own.fields[0]!) : { object: '', field: '' }
      const there = start?.thing?.parts.find((part) => part.table.id === object)?.table ?? start
      const says = there?.fields[field]
      if (there === undefined || says?.type !== 'string' || there.connection === from.connection || isShown(object, field) || !rightsOf(says).includes('group')) continue
      const values = ((says.enum ?? []) as unknown[]).filter(isSaid)
      if (values.length < 2 || values.length < says.enum!.length) continue
      // what people ask about is the customer, and not one of its tables
      const whole = tables.find(({ thing }) => thing && Object.values(thing.from).some((one) => one.field === field && thing.parts.find(({ name }) => name === one.part)?.table.id === object))
      return [`"${named.title}" comes from "${from.title}". "${says.title}" of "${(whole ?? there).title}" ${OWN_NAMES} "${values[0]}" and "${values[1]}".`]
    }
    return []
  })
}

/** With this begins the note of rows that the query leaves out, and no number of the company does in most of its conditions. */
export const LEFT_OUT = 'Not counted here'
/** The conditions that all have to hold, and each leaves out rows by something that they have: `is_missing(left_at)`, `not is_closed`. */
function leavesOut(expr: Expr | null): Array<{ path: readonly string[]; isFlag: boolean }> {
  if (expr === null) return []
  if (expr.kind === 'logic' && expr.op === 'and') return [...leavesOut(expr.left), ...leavesOut(expr.right)]
  if (expr.kind === 'call' && expr.name === 'is_missing' && expr.args[0]?.kind === 'reference' && expr.args[0].reference.root === 'row') return [{ path: expr.args[0].reference.path, isFlag: false }]
  return expr.kind === 'not' && expr.of.kind === 'reference' && expr.of.reference.root === 'row' ? [{ path: expr.of.reference.path, isFlag: true }] : []
}
/**
 * "How many customers have an open claim?" is 81, and 79 for whoever takes out those who have left: the handbook of the company says both. So the answer says whom it left out, and whoever holds two
 * numbers against each other sees why they differ. Not what most numbers of the company leave out too, such as a test: that is no choice of this query.
 */
function leftOut(question: CheckedQuestion, askable: Askable, /** Said already, by their titles. */ said: readonly string[]): string[] {
  // `LEFT JOIN order o … WHERE o.order_no IS NULL` asks for those without an order, and leaves out no order
  const ids = new Map(question.tables.flatMap(({ as, id, isOptional }) => (isOptional ? [] : [[as, id] as const])))
  const of = new Map<string, { title: string; missing: string[]; flags: string[] }>()
  for (const { path: [path], isFlag } of leavesOut(question.where)) {
    const [table, name] = [askable.tables.find(({ id }) => id === ids.get(sideOf(path!))), path!.slice(path!.lastIndexOf('.') + 1)]
    const field = table?.fields[name]
    if (!table || !field || usualOf(askable, table.id).some((one) => columnsNamed(one).has(name.toLowerCase())) || said.includes(field.title ?? name)) continue
    const here = of.get(table.id) ?? { title: table.title, missing: [], flags: [] }
    of.set(table.id, here)
    here[isFlag ? 'flags' : 'missing'].push(`"${field.title ?? name}"`)
  }
  return [...of.values()].flatMap(({ title, missing, flags }) => [
    ...(missing.length > 0 ? [`${LEFT_OUT}: rows of "${title}" that have ${missing.join(' or ')}.`] : []), ...(flags.length > 0 ? [`${LEFT_OUT}: rows of "${title}" where ${flags.join(' or ')} is yes.`] : []),
  ])
}

/** What the answer says of it. `text`: the query as it was written. */
export function slipsIn(text: string, question: CheckedQuestion, askable: Askable): string[] {
  // whoever counts without a number of the company hears it of every table (check.ts). A number has its own conditions, and the rows that are looked for beside it have none
  const ids = question.used.numbers.length === 0 ? [] : lookedIn(askable, question.chosen ?? [], lookedAt(text, question, askable).rows)
  const more = sayUnusual(askable, ids.flatMap((id) => askable.tables.find((one) => one.id === id) ?? []), text, LOOKED_IN_MORE, question.tables.flatMap(({ id }) => askable.tables.find((one) => one.id === id)?.name ?? []))
  const gone = goneSince(question, askable)
  const ofToday = goesByToday(text, question, askable, gone)
  return [alwaysCounted(question, askable) ?? orderedByOtherDays(question, askable), ...more, ...countedNumbers(question, askable), ...gone, ...everyLine(question, askable), ...everyTime(question, askable.tables), ...everyReading(question, askable.tables), ...ownNamesElsewhere(question, askable), ...[...asItStandsIn(text, question, askable), ...unitsTogether(text, question, askable), ...pricedPer(text, question, askable), ...addedAlike(text, question, askable), ...sameAgain(text, question, askable), ...takenOff(question, askable)].map(({ note }) => note), ...unexplainedIn(text, question, askable), ...overToo(text, question, askable), ...[...looksPast(text, question, askable), ...forgottenCodes(text, question, askable), ...markedToo(text, question, askable)].map(({ note }) => note), ...ofToday.notes, ...leftOut(question, askable, ofToday.by)].filter((one) => one !== null)
}
