/**
 * What is worked out of the lines of an answer, and of no row of a table: the share that each region has of all orders, a sum that grows from month to month, the average of the twelve months, the
 * middle one of all orders, what the ten largest customers buy together (#2481). The sources are asked for the lines as for every other question, and a program does the rest with exact numbers. So
 * it is the same in every database, over several sources, and for somebody who sees only some of the rows.
 */
import { add, compare as isAbove, divide, type Exact, multiply, negate, parseExact, round, subtract, wholeNumber, writeExact, ZERO } from '../expr/number.ts'
import { parseDay, writeDay } from '../expr/dates.ts'
import type { Expr, Share, Spot } from '../expr/tree.ts'
import { columnsIn, isOpenUnit, looksLikeRate, mixedTax, mixedUnit, partsOf, taxOf, type TaxOf, type UnitOf, type UnitSide, unsaidTax, unsaidUnit } from '../meanings/index.ts'
import { isInCurrency } from '../names/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import type { Askable } from './askable.ts'
import { changedFrom, FROM_NOTHING, hasChange, isSameShape } from './change.ts'
import { isAverageOfRates, SAME_WEIGHT } from './same-weight.ts'
import { type CheckedColumn, type CheckedQuestion, FIRST_MONDAY, type HowMade } from './check.ts'
import { CENTS, isHundreds, isHundredth } from './cents.ts'
import type { AnswerLine } from './facts.ts'
import { FUNCTIONS } from './functions.ts'
import { insideAll } from './numbers.ts'
import { isOfHundred, notOfHundred, type Part } from './of-hundred.ts'
import { digitsOf, isZero } from './outside.ts'
import { type AskedExpr, type AskedItem, type AskedQuery, BEST_OF_EACH, type CompareSign, MAX_ITEMS } from './parse.ts'
import { SHARED_PLACE, sharedPlace } from './shared-place.ts'
import { QueryError, type QueryCode } from './problem.ts'
import { outOfEach } from './scope.ts'
import { type StandsInLines, standsInLines } from './standings.ts'
import { saysTax } from './tax.ts'
import { MIDDLE, valueAt } from './share-of-values.ts'
import { saysUnit } from './units.ts'
import { mapped } from './walk.ts'
import { CountedLines, isWorkingDays, type LineDays, NOT_IN_A_FUNCTION, notesOfLineDays, timeOfLines } from './working-days-of-lines.ts'
import { ONLY_BEHIND_SELECT } from '../working-days/index.ts'

export type LineHow = HowMade
export type LineFormula =
  | { is: 'number'; value: string }
  /** The column of the lines with this place. */
  | { is: 'cell'; at: number }
  | { is: 'math'; op: '+' | '-' | '*' | '/'; left: LineFormula; right: LineFormula }
  | { is: 'minus'; of: LineFormula }
  /** `of`: null for the number of the lines. `by`: of those alone that have the same there. `upTo`: of those that stand before it in this order, and of itself. */
  | { is: 'over'; how: LineHow; of: LineFormula | null; by: number[]; upTo: { at: number; isDescending: boolean } | null; /** Of these lines alone. */ only?: LineTest; /** Of `percentile`. Without it the one in the middle. */ share?: Share; /** Of `percentile`: the column that says how often the value of the line is there. */ many?: number; /** The column with its largest value, where a line can stand for several. */ last?: number }
  /** The place among those that have the same in `by`. Lines with the same value share one, and `isDense` leaves no gap behind them. */
  | { is: 'place'; by: number[]; order: Array<{ by: LineFormula; isDescending: boolean }>; isDense: boolean }
  /** How many working days there are in the time of the line (`working-days-of-lines.ts`), by the days that `writeWorkingDays` has written. */
  | { is: 'days'; of: string }
/** Which lines stay. What is empty is neither more nor less than anything, as in every database. */
export type LineTest =
  | { is: 'compare'; op: CompareSign; left: LineFormula; right: LineFormula }
  | { is: 'and' | 'or'; left: LineTest; right: LineTest }
  | { is: 'not'; of: LineTest }
  | { is: 'missing'; of: LineFormula }
  /** A column of names that has one of these. */
  | { is: 'same'; of: LineFormula; values: string[] }
/** One column of what comes out. */
export interface LineColumn { column: CheckedColumn; from: LineFormula }
export interface OverLines {
  /** Not one of them may be missing. Otherwise the query says by itself how many it takes, such as the ten largest. */
  isOfAll: boolean
  /** First: beside each line what it is among the others. `kept`: those that stay then, such as the three best of each region. */
  each: { columns: LineColumn[]; order: Array<{ by: LineFormula; isDescending: boolean }>; limit: number; kept?: LineTest } | null
  /** Then: one line, made of all of them. */
  one: LineColumn[] | null
  /** Which time a line stands for, when something is worked out of its working days. */
  days?: LineDays
  /** Before all that: the lines say how often each value is there, and these are the groups that were asked for (`value-counts.ts`). `by`: the columns that name a group. `nothing`: the one line, where there is no row at all. */
  groups?: { by: number[]; columns: LineColumn[]; kept?: LineTest; order: Array<{ by: LineFormula; isDescending: boolean }>; asked: Pick<CheckedQuestion, 'keys' | 'columns' | 'having' | 'order' | 'limit' | 'over'>; nothing: AnswerLine }
}

const fail = (code: QueryCode, message: string, { from, to }: Spot): never => { throw new QueryError(code, message, from, to) }
const isOver = (expr: AskedExpr): boolean => everyPart(expr).some(({ kind }) => kind === 'over' || kind === 'place')
const hasDays = (expr: AskedExpr): boolean => everyPart(expr).some(isWorkingDays)
/** A program works it out, and no source. */
const isOfLines = (expr: AskedExpr): boolean => isOver(expr) || hasDays(expr)
/** `insideAll` does not look into what stands in front of OVER, and into nothing else that no formula has. */
const everyPart = (expr: AskedExpr): AskedExpr[] => insideAll(expr).flatMap((part) => (part.kind === 'over' && part.of ? [part, ...everyPart(part.of)] : [part]))
/** What is written there, wherever it stands in the text. */
const shapeOf = (expr: AskedExpr): string => JSON.stringify(expr, (key, value: unknown) => ((key === 'from' || key === 'to') && typeof value === 'number' ? undefined : typeof value === 'string' && key === 'name' ? value.toLowerCase() : value))

interface Wanted { formula: LineFormula; digits: number | null; item: AskedItem }
/** What a query asks of its lines, by the places of the columns that are asked for. */
export interface Split {
  query: AskedQuery
  /** For each column of the query: its place, or what is worked out. */
  each: { items: Array<{ at: number } | Wanted>; order: Array<{ by: LineFormula; isDescending: boolean; spot: Spot }>; limit: number | null; kept: { test: LineTest; spot: Spot } | null } | null
  one: AskedItem[] | null
  /** What a SELECT around it calls each column. */
  names: Array<readonly string[]>
}
const namesOf = ({ as, expr }: AskedItem): string[] => [...(as === null ? [] : [as]), ...(expr.kind === 'name' ? [expr.name] : expr.kind === 'call' && expr.args.length === 0 ? [expr.name] : [])].map((name) => name.toLowerCase())

/** Takes out of a query what is worked out of its lines. Null: nothing is. With neither `each` nor `one` it was one SELECT in another one that says what one alone says. Throws what is wrong with it. `daysOf`: the days that `working_days()` counts. */
export function splitOff(asked: AskedQuery, daysOf: (expr: Extract<AskedExpr, { kind: 'call' }>) => string): Split | null {
  const { around = null, kept = null, ...whole } = withDaysNamed(withLinesChosen(asked))
  const one = around && around.items
  const isEach = kept !== null || whole.items.some(({ expr }) => isOfLines(expr)) || whole.orderBy.some(({ expr }) => isOfLines(expr))
  for (const expr of [whole.where, whole.having, ...whole.groupBy]) {
    const wrong = expr && everyPart(expr).find(isOver)
    if (wrong) fail('not_allowed', `OVER stands behind SELECT, QUALIFY and ORDER BY alone. To choose lines by it, write ${BEST_OF_EACH}.`, wrong)
    const days = expr && everyPart(expr).find(isWorkingDays)
    if (days) fail('not_allowed', ONLY_BEHIND_SELECT, days)
  }
  if (!isEach) return asked.around || one ? { query: whole, each: null, one, names: whole.items.map(namesOf) } : null
  if (whole.isDistinct) fail('not_allowed', `SELECT DISTINCT and ${whole.items.some(({ expr }) => isOver(expr)) ? 'OVER' : 'working_days()'} do not go together. Use GROUP BY.`, whole.items[0]!)

  const items: AskedItem[] = []
  const places = new Map<string, number>()
  const asks = (item: AskedItem): number => { const at = items.push(item) - 1; places.set(shapeOf(item.expr), places.get(shapeOf(item.expr)) ?? at); return at }
  const straight = new Map(whole.items.flatMap((item) => (isOfLines(item.expr) ? [] : [[item, asks(item)] as const])))
  /** `region` for the column `customer.region`: behind GROUP BY there is no other one. */
  const ofGroups = (name: string): [AskedItem, number] | undefined => { const all = whole.groupBy.length === 0 ? [] : [...straight].filter(([item]) => item.as === null && namesOf(item).includes(name.toLowerCase())); return all.length === 1 ? all[0] : undefined }
  /** The place of a column that is needed for it, by its name behind AS or by what it is. */
  const placeOf = (expr: AskedExpr): number => {
    const named = expr.kind === 'name' && expr.table === null ? ([...straight].find(([{ as }]) => as !== null && as.toLowerCase() === expr.name.toLowerCase()) ?? ofGroups(expr.name))?.[1] : undefined
    return named ?? places.get(shapeOf(expr)) ?? asks({ expr, as: null, from: expr.from, to: expr.to })
  }
  /** `rank() OVER (ORDER BY share DESC)`, where the share is worked out of the lines itself. */
  const besideEach = (expr: AskedExpr): LineFormula | null => {
    const meant = expr.kind === 'name' && expr.table === null ? whole.items.find((item) => item.as?.toLowerCase() === expr.name.toLowerCase() && !everyPart(item.expr).some(({ kind }) => kind === 'place'))?.expr : expr
    return meant && isOfLines(meant) ? wantedOf(meant).formula : null
  }
  const formulaOf = (expr: AskedExpr, isInside = false): LineFormula => {
    switch (expr.kind) {
      case 'number': return { is: 'number', value: expr.value }
      case 'minus': return { is: 'minus', of: formulaOf(expr.of, isInside) }
      case 'math': return { is: 'math', op: expr.op, left: formulaOf(expr.left, isInside), right: formulaOf(expr.right, isInside) }
      case 'over': {
        if (isInside) fail('not_allowed', 'One OVER does not stand in another one.', expr)
        const how = howOf(expr)
        return {
          is: 'over', how, ...(expr.share && { share: expr.share }), of: expr.of && formulaOf(expr.of, true), by: expr.by.map(placeOf),
          upTo: expr.upTo && { at: placeOf(expr.upTo.expr), isDescending: expr.upTo.isDescending },
        }
      }
      case 'place': {
        if (isInside) fail('not_allowed', 'One OVER does not stand in another one.', expr)
        return { is: 'place', by: expr.by.map(placeOf), order: expr.order.map((one) => ({ by: besideEach(one.expr) ?? { is: 'cell', at: placeOf(one.expr) }, isDescending: one.isDescending })), isDense: expr.name === 'dense_rank' }
      }
      case 'call': {
        if (isWorkingDays(expr)) return { is: 'days', of: daysOf(expr) }
        // nothing is divided by zero here without a word: there is no number then
        if (expr.name === 'nullif' && expr.args.length === 2 && isZero(expr.args[1]!)) return formulaOf(expr.args[0]!, isInside)
        if (expr.name === 'round' && isOver(expr)) fail('not_allowed', 'round stands around the whole column: round(100 * x / sum(x) OVER (), 1).', expr)
        if (isOver(expr)) fail('not_allowed', `OVER stands in no function but round: "${expr.name}" takes none.`, expr)
        if (hasDays(expr)) fail('not_allowed', expr.name === 'round' ? 'round stands around the whole column: round(sum(net) / working_days(), 1).' : NOT_IN_A_FUNCTION, expr)
      }
    }
    if (hasDays(expr)) fail('not_allowed', 'With working_days() only + - * / and round are possible.', expr)
    if (isOver(expr)) fail('not_allowed', 'With what OVER gives only + - * / and round are possible.', expr)
    return { is: 'cell', at: placeOf(expr) }
  }
  const wantedOf = (expr: AskedExpr): Omit<Wanted, 'item'> => (expr.kind === 'call' && expr.name === 'round' && (expr.args.length === 1 || expr.args.length === 2) ? { formula: formulaOf(expr.args[0]!), digits: digitsOf(expr.args, expr) } : { formula: formulaOf(expr), digits: null })
  const test = kept && { test: testOf(kept, (expr) => wantedOf(expr).formula), spot: kept }
  const columns = whole.items.map((item) => { const at = straight.get(item); return at === undefined ? { ...wantedOf(item.expr), item } : { at } })

  /** What a line is put in order by, when it is worked out. */
  const workedBy = (expr: AskedExpr): LineFormula | null => {
    if (isOfLines(expr)) return wantedOf(expr).formula
    const item = expr.kind === 'number' ? whole.items[Number(expr.value) - 1] : expr.kind === 'name' && expr.table === null ? whole.items.find(({ as }) => as !== null && as.toLowerCase() === expr.name.toLowerCase()) : undefined
    const found = item && columns[whole.items.indexOf(item)]
    return found && 'formula' in found ? found.formula : null
  }
  const orders = whole.orderBy.map((one) => ({ one, by: workedBy(one.expr) }))
  // `ORDER BY 2` means another place where a column is taken out
  const rest = orders.flatMap(({ one, by }) => (by !== null ? [] : one.expr.kind === 'number' && whole.items[Number(one.expr.value) - 1] ? [{ ...one, expr: whole.items[Number(one.expr.value) - 1]!.expr }] : [one]))
  // whoever reads all lines of a source gets them in any order, so what the sources know counts here too
  const order = orders.map(({ one, by }) => ({ by: by ?? { is: 'cell' as const, at: placeOf(rest.find(({ from }) => from === one.from)!.expr) }, isDescending: one.isDescending, spot: one }))
  const groupBy = whole.groupBy.map((expr) => (expr.kind === 'number' && whole.items[Number(expr.value) - 1] ? whole.items[Number(expr.value) - 1]!.expr : expr))
  const all = [...columns.flatMap((one) => ('formula' in one ? [one.formula] : [])), ...order.map(({ by }) => by), ...(test ? insideTest(test.test) : [])].flatMap(everyFormula)
  // which time a line stands for, says what it is grouped by, also when nobody wants to see it
  if (all.some(({ is }) => is === 'days')) for (const expr of groupBy) if (expr.kind === 'call') placeOf(expr)
  // `SELECT working_days() FROM order WHERE during(order_day, 'this month')` alone asks no source for anything, and is one line all the same
  if (items.length === 0) asks({ expr: { kind: 'call', name: 'count', args: [], isDistinct: false, only: null, from: whole.items[0]!.from, to: whole.items[0]!.to }, as: null, from: whole.items[0]!.from, to: whole.items[0]!.to })
  // what is made of each line alone needs no other one, so the first ones are enough
  const isOfEach = test === null && order.every(({ by }) => by.is === 'cell') && !all.some(({ is }) => is === 'over' || is === 'place')
  if (items.length > MAX_ITEMS) fail('too_large', `At most ${MAX_ITEMS} columns can stand here.`, whole.items[0]!)
  return { query: { ...whole, items, groupBy, orderBy: rest, limit: isOfEach ? whole.limit : null }, each: { items: columns, order, limit: whole.limit, kept: test }, one, names: whole.items.map(namesOf) }
}

/**
 * `SELECT region, product FROM (SELECT …, rank() OVER (…) AS place …) WHERE place = 1` chooses among the lines of the one inside, as QUALIFY does there. Of each name stands here then what it is.
 */
function withLinesChosen(query: AskedQuery): AskedQuery {
  if (query.around?.before) {
    const { before, ...last } = query.around
    const first = withLinesChosen({ ...query, around: before })
    if (first.around) fail('not_allowed', 'The SELECT inside gives one line already, so nothing more is made of it.', last.items[0]!)
    return withLinesChosen({ ...first, around: last })
  }
  const { around, kept, ...inner } = query
  const own = new Map(inner.items.flatMap(({ as, expr }) => (as === null ? [] : [[as.toLowerCase(), expr] as const])))
  const first = kept === undefined ? undefined : withNames(kept, (name) => (name.table === null ? own.get(name.name.toLowerCase()) : undefined) ?? name)
  if (!around || (around.isOne && around.where === null)) return { ...query, ...(first && { kept: first }) }
  if (inner.isDistinct || inner.limit !== null) fail('not_allowed', `The SELECT inside takes ${inner.isDistinct ? 'each line once' : 'only its first lines'} already, so nothing more is chosen around it. Write one SELECT, with ${BEST_OF_EACH}.`, around.where ?? around.items[0]!)
  const names = inner.items.map(namesOf)
  const itemOf = (name: string, spot: Spot): AskedItem => inner.items[names.findIndex((one) => one.includes(name.toLowerCase()))] ?? fail('unknown_field', noSuchName(name, names), spot)
  const inside = (expr: AskedExpr): AskedExpr => withNames(expr, ({ name, ...spot }) => itemOf(name, spot).expr)
  const where = around.where && inside(around.where)
  /** `ORDER BY growth`: what the one around calls so comes first, as in every database. */
  const isOwn = (expr: AskedExpr): boolean => expr.kind === 'name' && expr.table === null && around.items.some(({ as }) => as?.toLowerCase() === expr.name.toLowerCase())
  if (first !== undefined && where !== null && isOver(where)) fail('not_allowed', 'The SELECT inside chooses among its lines already, and a place or a share around it would be one among those that stay. Write one SELECT with both conditions behind QUALIFY.', around.where!)
  /** `GROUP BY 1` and `ORDER BY bought` mean what the one inside calls so, whatever is left of it. */
  const meant = (expr: AskedExpr): AskedExpr => (expr.kind === 'number' ? (inner.items[Number(expr.value) - 1]?.expr ?? expr) : expr.kind === 'name' && expr.table === null ? (own.get(expr.name.toLowerCase()) ?? expr) : expr)
  const chosen = [first, where].flatMap((one) => one ?? [])
  return {
    ...inner, groupBy: inner.groupBy.map(meant), ...(chosen.length > 0 && { kept: chosen.reduce((left, right): AskedExpr => ({ kind: 'logic', op: 'and', left, right, from: left.from, to: right.to })) }),
    ...(around.isOne ? { orderBy: [], around } : {
      items: around.items.flatMap((item) => (item.expr.kind === 'name' ? [{ ...itemOf(item.expr.name, item.expr), ...(item.as !== null && { as: item.as }) }] : item.expr.kind === 'all' ? inner.items : [{ ...item, expr: inside(item.expr) }])),
      orderBy: around.orderBy.length > 0 ? around.orderBy.map((one) => ({ ...one, expr: one.expr.kind === 'number' || isOwn(one.expr) ? one.expr : inside(one.expr) })) : inner.orderBy.map((one) => ({ ...one, expr: meant(one.expr) })), limit: around.limit,
    }),
  }
}
/** `SELECT count(*) AS n, working_days() AS d, n / d AS per_day`: a source knows no column "d". One can be made of another one that is made of it, so the query is looked at once more. */
function withDaysNamed(query: AskedQuery, times = 4): AskedQuery {
  // what is made of a rounded number is made of all its digits
  const exact = (expr: AskedExpr): AskedExpr => (expr.kind === 'call' && expr.name === 'round' ? (expr.args[0] ?? expr) : expr)
  const days = new Map(query.items.flatMap(({ as, expr }) => (as !== null && hasDays(expr) ? [[as.toLowerCase(), exact(expr)] as const] : [])))
  let isChanged = false
  const meant = (expr: AskedExpr): AskedExpr => withNames(expr, (name) => { const own = name.table === null ? days.get(name.name.toLowerCase()) : undefined; isChanged ||= own !== undefined; return own ?? name })
  const items = query.items.map((item) => ({ ...item, expr: meant(item.expr) })), kept = query.kept && meant(query.kept)
  const orderBy = query.orderBy.map((one) => (one.expr.kind === 'name' ? one : { ...one, expr: meant(one.expr) }))
  return isChanged && times > 0 ? withDaysNamed({ ...query, items, orderBy, ...(kept && { kept }) }, times - 1) : query
}
const withNames = (expr: AskedExpr, by: (name: Extract<AskedExpr, { kind: 'name' }>) => AskedExpr): AskedExpr => mapped(expr, (one) => (one.kind === 'name' ? by(one) : one))
const noSuchName = (name: string, names: Split['names']): string => `The SELECT inside has no column "${name}". It has ${names.flatMap(([first]) => first ?? []).join(', ') || 'none with a name'}. Give each one a name with AS.`

/** Which lines stay, by numbers that are worked out of them. */
function testOf(expr: AskedExpr, formulaOf: (expr: AskedExpr) => LineFormula): LineTest {
  const inside = (one: AskedExpr): LineTest => testOf(one, formulaOf)
  const compare = (op: CompareSign, left: AskedExpr, right: AskedExpr): LineTest => {
    if ((op === '=' || op === '<>') && right.kind === 'text') { const same: LineTest = { is: 'same', of: formulaOf(left), values: [right.value] }; return op === '=' ? same : { is: 'not', of: same } }
    for (const side of [left, right]) if (side.kind === 'text' || side.kind === 'day' || side.kind === 'flag' || side.kind === 'nothing') fail('wrong_type', ONLY_NUMBERS, side)
    return { is: 'compare', op, left: formulaOf(left), right: formulaOf(right) }
  }
  switch (expr.kind) {
    case 'compare': return compare(expr.op, expr.left, expr.right)
    case 'logic': return { is: expr.op, left: inside(expr.left), right: inside(expr.right) }
    case 'not': return { is: 'not', of: inside(expr.of) }
    case 'between': return { is: 'and', left: compare('>=', expr.of, expr.low), right: compare('<=', expr.of, expr.high) }
    case 'in': return expr.values.map((value) => compare('=', expr.of, value)).reduce((left, right): LineTest => ({ is: 'or', left, right }))
    case 'missing': return { is: 'missing', of: formulaOf(expr.of) }
    default: return fail('wrong_type', ONLY_NUMBERS, expr)
  }
}
const ONLY_NUMBERS = "Lines are chosen by numbers, such as rank() OVER (…) <= 3 or share > 5, or by a name as it stands there: region = 'South'. A condition about a day or a part of a name stands in WHERE, before GROUP BY: in the SELECT inside, when there are two."

function howOf({ name, isDistinct, of, ...spot }: Pick<Extract<AskedExpr, { kind: 'over' }>, 'name' | 'isDistinct' | 'of'> & Spot): LineHow {
  const how = FUNCTIONS[name]!
  if (isDistinct && how !== 'count') return fail('not_allowed', 'DISTINCT goes with count alone.', spot)
  if (of === null && how !== 'count') return fail('wrong_arguments', `${name}(*) means nothing. Name the column.`, spot)
  return isDistinct ? 'count_different' : how
}

/** Of a column of the lines what has to be known before something is made of it. `mayAdd` throws when the map says that a sum of it means nothing. */
interface Cell { column: CheckedColumn; part: Part<LineFormula>; adds: boolean; isMixed: boolean; tax: TaxOf | null; measure: UnitOf | null; /** The column of the lines that names the unit of each of them. */ unitAt: number | null; stands?: StandsInLines | undefined; mayAdd(isSum: boolean): void }
/** The columns that come out, when the lines are those of this question. Throws what does not go together. `limit`: the most lines of an answer. `notes`: what whoever reads the answer has to know of it. */
export function overLinesOf({ query, each, one, names }: Split, question: CheckedQuestion, askable: Askable, limit: number, mayAdd: (at: number, isSum: boolean) => void, notes: Set<string>): OverLines {
  const stands = standsInLines(question, (id) => askable.tables.find((table) => table.id === id))
  const cells = question.columns.map((column, at): Cell => ({ column, stands: stands[at], part: partIn(column, askable), adds: canBeAdded(column, question), isMixed: isInSeveralCurrencies(column, question, askable), tax: taxIn(column, question), ...unitOf(column, question), mayAdd: (isSum) => mayAdd(at, isSum) }))
  const ofEach = question.used.numbers[0] === undefined ? '' : outOfEach(askable, question.used.numbers[0], 'median')
  const isOfOthers = (formula: LineFormula): boolean => everyFormula(formula).some(({ is }) => is === 'over' || is === 'place')
  const withDays = each && [...each.items.flatMap((item) => ('at' in item ? [] : [{ formulas: [item.formula], spot: item.item as Spot }])), ...each.order.map(({ by, spot }) => ({ formulas: [by], spot })), ...(each.kept ? [{ formulas: insideTest(each.kept.test), spot: each.kept.spot }] : [])].find(({ formulas }) => formulas.flatMap(everyFormula).some(({ is }) => is === 'days'))
  const days = withDays ? timeOfLines(question, withDays.spot) : undefined
  const lines = (spot: Spot): void => {
    if (question.isGrouped && question.keys.length === 0) fail('not_allowed', `The query gives one line, of everything, so nothing can be made of its lines. Say with GROUP BY what each line stands for${ofEach === '' ? '.' : `, such as ${ofEach}, with the WHERE inside.`}`, spot)
  }
  const beside = each && {
    columns: each.items.map((item): LineColumn => {
      if ('at' in item) return { column: question.columns[item.at]!, from: { is: 'cell', at: item.at } }
      if (isOfOthers(item.formula)) lines(item.item)
      return { column: columnOf(item.formula, cells, item.digits, item.item, titleOf(item.item), notes), from: item.formula }
    }),
    order: each.order.map(({ by, isDescending, spot }) => { if (by.is !== 'cell') { if (isOfOthers(by)) lines(spot); columnOf(by, cells, null, spot, '', notes) } return { by, isDescending } }),
    limit: Math.min(each.limit ?? limit, limit), ...(each.kept && { kept: checkedTest(each.kept.test, cells, each.kept.spot, notes) }),
  }
  if (each?.kept) lines(each.kept.spot)
  const isOfAll = each !== null && query.limit === null
  const beyond = each && [...each.items.flatMap((item) => ('at' in item ? [] : [{ formulas: everyFormula(item.formula), spot: item.item as Spot }])), ...(each.kept ? [{ formulas: insideTest(each.kept.test).flatMap(everyFormula), spot: each.kept.spot }] : [])].find(({ formulas }) => formulas.some(isOfOthers))
  if (beyond && isOneLine(question)) fail('not_allowed', ALONE, beyond.spot)
  if (one === null) return { isOfAll, each: beside, one: null, ...(days && { days }) }
  const standing = (from: LineFormula): StandsInLines | undefined => everyFormula(from).flatMap((part) => (part.is === 'cell' && cells[part.at]!.stands ? [cells[part.at]!.stands] : []))[0]
  // what stands beside each line can be added up too: the shares of the ten largest
  const own = beside === null ? cells : beside.columns.map(({ column, from }): Cell => (from.is === 'cell' ? { ...cells[from.at]!, ...(isOfNewest(each?.kept?.test, cells[from.at]!.stands) && { stands: undefined }) } : { column, part: partIn(column, askable), adds: isAdded(from, cells), isMixed: false, stands: isOfNewest(each?.kept?.test, standing(from)) ? undefined : standing(from), tax: taxIn(column, question), ...unitOf(column, question, beside.columns), mayAdd: () => undefined }))
  lines(one[0]!)
  return {
    isOfAll: isOfAll || query.limit === null, ...(days && { days }),
    each: beside && { ...beside, limit: each!.limit ?? Infinity },
    one: one.map((item) => {
      const isRound = item.expr.kind === 'call' && item.expr.name === 'round' && (item.expr.args.length === 1 || item.expr.args.length === 2)
      const [expr, digits] = isRound && item.expr.kind === 'call' ? [item.expr.args[0]!, digitsOf(item.expr.args, item.expr)] : [item.expr, null]
      const formula = madeOfAll(expr, names)
      if (everyFormula(formula).every(({ is }) => is === 'number')) fail('unexpected', 'Name what is made of the lines, such as avg(turnover).', item)
      return { column: columnOf(formula, own, digits, item, titleOf(item), notes), from: formula }
    }),
  }
}
/** `rank() OVER (PARTITION BY tank ORDER BY read_at DESC) = 1`: of each tank its newest line alone. */
function isOfNewest(test: LineTest | undefined, stands: StandsInLines | undefined): boolean {
  if (!test || !stands) return false
  if (test.is === 'and') return isOfNewest(test.left, stands) || isOfNewest(test.right, stands)
  if (test.is !== 'compare' || test.op !== '=') return false
  const [place, one] = test.left.is === 'place' ? [test.left, test.right] : [test.right, test.left]
  return place.is === 'place' && one.is === 'number' && Number(one.value) === 1 && stands.isNewest(place.order.flatMap(({ by, isDescending }) => (by.is === 'cell' ? [{ at: by.at, isDescending }] : [])))
}
const ALONE = "WHERE leaves one line here, and the place or the share of a line alone says nothing: it is always the first one and has all of it. Work it out of all lines and choose this one around them: SELECT region, place FROM (SELECT region, turnover, rank() OVER (ORDER BY turnover DESC) AS place FROM order GROUP BY region) WHERE region = 'South'."
/** Whether a condition holds each column by which the lines are made to one value, as `region = 'South'` does for a line for each region. */
function isOneLine({ isGrouped, keys, where }: CheckedQuestion): boolean {
  const parts = (one: Expr): Expr[] => (one.kind === 'logic' && one.op === 'and' ? [...parts(one.left), ...parts(one.right)] : [one])
  const held = new Set((where ? parts(where) : []).flatMap((one) => (one.kind === 'compare' && one.op === '==' ? [[one.left, one.right], [one.right, one.left]].flatMap(([own, other]) => (own!.kind === 'reference' && own!.reference.root === 'row' && other!.kind === 'literal' ? [own!.reference.path.join('.')] : [])) : [])))
  return isGrouped && keys.length > 0 && keys.every((key) => key.kind === 'field' && held.has(key.field))
}
/** Each side has to be a number, and the two may not be of two currencies. */
function checkedTest(test: LineTest, cells: readonly Cell[], spot: Spot, notes: Set<string>): LineTest {
  const of = (formula: LineFormula): CheckedColumn => columnOf(formula, cells, null, spot, '', notes)
  switch (test.is) {
    case 'and':
    case 'or': for (const side of [test.left, test.right]) checkedTest(side, cells, spot, notes); break
    case 'not': checkedTest(test.of, cells, spot, notes); break
    case 'missing': of(test.of); break
    case 'same': if (test.of.is !== 'cell' || cells[test.of.at]!.column.kind !== 'text') fail('wrong_type', ONLY_NUMBERS, spot); break
    case 'compare':
      for (const side of [test.left, test.right]) if (!NUMBERS.has(of(side).kind)) fail('wrong_type', ONLY_NUMBERS, spot)
      of({ is: 'math', op: '-', left: test.left, right: test.right })
  }
  return test
}
const titleOf = ({ as, expr }: AskedItem): string => as ?? (expr.kind === 'over' || expr.kind === 'call' ? `${expr.name} ${nameIn(expr)}`.trim() : 'value')
const nameIn = (expr: AskedExpr): string => everyPart(expr).flatMap((part) => (part.kind === 'name' ? [part.name] : []))[0] ?? ''

/** What stands around the brackets, with the names of what stands inside. */
function madeOfAll(expr: AskedExpr, names: Split['names'], isInside = false): LineFormula {
  const cell = (name: string, spot: Spot): LineFormula => {
    const at = names.findIndex((own) => own.includes(name.toLowerCase()))
    return at >= 0 ? { is: 'cell', at } : fail('unknown_field', noSuchName(name, names), spot)
  }
  switch (expr.kind) {
    case 'number': return { is: 'number', value: expr.value }
    case 'minus': return { is: 'minus', of: madeOfAll(expr.of, names, isInside) }
    case 'math': return { is: 'math', op: expr.op, left: madeOfAll(expr.left, names, isInside), right: madeOfAll(expr.right, names, isInside) }
    case 'name': return isInside ? cell(expr.name, expr) : fail('not_allowed', `"${expr.name}" has another value in each line. Say what to make of them, such as avg(${expr.name}). When the lines themselves are wanted, ask the SELECT inside alone.`, expr)
    case 'call': {
      const [of, ...more] = expr.args
      if (isWorkingDays(expr)) return fail('not_allowed', 'working_days() stands in the SELECT inside, where each line has a time: SELECT avg(per_day) FROM (SELECT sum(net) / working_days() AS per_day … GROUP BY 1).', expr)
      if (expr.name === 'nullif' && more.length === 1 && isZero(more[0]!)) return madeOfAll(of!, names, isInside)
      if (isInside || !Object.hasOwn(FUNCTIONS, expr.name)) return fail('not_allowed', `Around another SELECT stand sum, avg, min, max, median and count, with + - * / and round, and not "${expr.name}".`, expr)
      // `sum(CASE WHEN place <= 10 THEN turnover END)` says the same as FILTER
      if (of?.kind === 'case' && more.length === 0 && expr.only === null && of.cases.length === 1 && (of.otherwise === null || of.otherwise.kind === 'nothing' || (expr.name === 'sum' && isZero(of.otherwise)))) return madeOfAll({ ...expr, args: [of.cases[0]!.then], only: of.cases[0]!.when }, names)
      const isOfLines = of === undefined || of.kind === 'all'
      const only = expr.only && testOf(expr.only, (one) => madeOfAll(one, names, true))
      if (more.length > 0 || (isOfLines && FUNCTIONS[expr.name] !== 'count')) return fail('wrong_arguments', `"${expr.name}" takes one column of the SELECT inside.`, expr)
      return { is: 'over', how: howOf({ name: expr.name, isDistinct: expr.isDistinct, of: isOfLines ? null : of, from: expr.from, to: expr.to }), of: isOfLines ? null : madeOfAll(of, names, true), by: [], upTo: null, ...(only && { only }), ...(expr.share && { share: expr.share }) }
    }
    default: return fail('not_allowed', 'Around another SELECT stand sum, avg, min, max, median and count, with + - * / and round.', expr)
  }
}

// what comes out

/** As far as a unit depends on it: a number, how many there are, or something else. */
const exprOf = (formula: LineFormula, cells: readonly Cell[]): Expr => {
  const at = { from: 0, to: 0 }
  switch (formula.is) {
    case 'number': return { kind: 'literal', type: formula.value.includes('.') ? 'decimal' : 'whole', value: formula.value, ...at }
    case 'minus': return { kind: 'minus', of: exprOf(formula.of, cells), ...at }
    case 'math': return { kind: 'math', op: formula.op, left: exprOf(formula.left, cells), right: exprOf(formula.right, cells), ...at }
    case 'over': return { kind: 'call', name: formula.how, args: [], ...at }
    case 'place': case 'days': return { kind: 'call', name: 'count', args: [], ...at }
    default: return { kind: 'call', name: cells[formula.at]!.column.how ?? 'value', args: [], ...at }
  }
}
const everyFormula = (formula: LineFormula): LineFormula[] => [formula, ...insideFormula(formula).flatMap(everyFormula)]
function insideFormula(formula: LineFormula): LineFormula[] {
  switch (formula.is) {
    case 'math': return [formula.left, formula.right]
    case 'minus': return [formula.of]
    case 'over': return [...(formula.of ? [formula.of] : []), ...(formula.only ? insideTest(formula.only) : [])]
    case 'place': return formula.order.map(({ by }) => by)
    default: return []
  }
}
const insideTest = (test: LineTest): LineFormula[] => (test.is === 'missing' || test.is === 'same' ? [test.of] : test.is === 'not' ? insideTest(test.of) : test.is === 'compare' ? [test.left, test.right] : [...insideTest(test.left), ...insideTest(test.right)])
const isHundred = (formula: LineFormula): boolean => formula.is === 'number' && Number(formula.value) === 100
/** The same for every line, so that it can stand behind a "/" without changing what may be added up. */
const isSameInEach = (formula: LineFormula): boolean => (formula.is === 'over' ? formula.upTo === null && formula.by.length === 0 : formula.is === 'math' ? isSameInEach(formula.left) && isSameInEach(formula.right) : formula.is === 'minus' ? isSameInEach(formula.of) : formula.is === 'number')
/** Whether the lines may be added up: each thing is in one of them, and not in two. */
function isAdded(formula: LineFormula, cells: readonly Cell[]): boolean {
  switch (formula.is) {
    case 'cell': return cells[formula.at]!.adds
    case 'minus': return isAdded(formula.of, cells)
    case 'math': return formula.op === '+' || formula.op === '-' ? isAdded(formula.left, cells) && isAdded(formula.right, cells)
      : (isAdded(formula.left, cells) && isSameInEach(formula.right)) || (formula.op === '*' && isSameInEach(formula.left) && isAdded(formula.right, cells))
    default: return false
  }
}
/** A sum or a count of rows, and what is added to or taken from it. Not how many different ones there are, and no share. */
function canBeAdded({ from, how, unit, kind }: CheckedColumn, { isGrouped }: CheckedQuestion): boolean {
  if ('key' in from) return !isGrouped && (kind === 'number' || kind === 'whole')
  const isOfRows = (expr: Expr): boolean => (expr.kind === 'call' ? expr.name === 'sum' || expr.name === 'count' : expr.kind === 'minus' ? isOfRows(expr.of) : expr.kind === 'math' && (expr.op === '+' || expr.op === '-') && isOfRows(expr.left) && isOfRows(expr.right))
  return unit !== '%' && (how === 'sum' || how === 'count' || isOfRows(from.formula))
}

/** Amounts of which each row names its currency, and no condition says which one is meant: their lines cannot be one sum. */
function isInSeveralCurrencies({ from, unit }: CheckedColumn, { keys, tables }: CheckedQuestion, { tables: all }: Pick<Askable, 'tables'>): boolean {
  if (unit !== null) return false
  const key = 'key' in from ? keys[from.key]! : null
  const paths = key === null ? [...partsOf((from as { formula: Expr }).formula)].flatMap((part) => (part.kind === 'call' && part.name !== 'count' && part.name !== 'count_different' && part.args[0] ? columnsIn(part.args[0]) : []))
    : key.kind === 'field' ? [key.field] : key.kind === 'number' ? columnsIn(key.expr) : []
  return paths.some((path) => fieldAt(path, tables, all)?.currency_field !== undefined)
}
/** Whether the tax is in a column of the lines. Two of them that come out of the same rows differ by the tax alone. */
function taxIn({ title, tax, unit, from }: CheckedColumn, { keys }: CheckedQuestion): TaxOf | null {
  const key = 'key' in from ? keys[from.key]! : null
  const paths = key === null ? columnsIn((from as { formula: Expr }).formula) : key.kind === 'number' ? columnsIn(key.expr) : 'field' in key ? [key.field] : []
  return taxOf({ tax, isAmount: /^[A-Z]{3}$/.test(unit ?? '') }, [...new Set(paths.map((path) => path.slice(0, path.indexOf('.') + 1) || path))].sort().join(' ') || title, title)
}
/** In what a column of the lines is counted. Where each line has a unit of its own, a sum over those of one unit is still one. `all`: the columns that come out, when they are others. */
function unitOf({ title, measure, unitFrom }: CheckedColumn, { keys, columns }: CheckedQuestion, all: readonly LineColumn[] = columns.map((column, at) => ({ column, from: { is: 'cell', at } }))): Pick<Cell, 'measure' | 'unitAt'> {
  const at = unitFrom === undefined ? -1 : all.findIndex(({ column: { from } }) => { const key = 'key' in from ? keys[from.key] : undefined; return key?.kind === 'field' && key.field === unitFrom })
  return { measure: measure === undefined && unitFrom === undefined ? null : { unit: measure ?? null, holder: unitFrom ?? null, called: title }, unitAt: at < 0 ? null : at }
}
/** `t0.amount` */
export function fieldAt(path: string, tables: CheckedQuestion['tables'], all: Askable['tables']): ObjectField | undefined {
  const at = path.indexOf('.')
  return all.find(({ id }) => id === tables.find(({ as }) => as === path.slice(0, at))?.id)?.fields[path.slice(at + 1)]
}

interface Made { kind: CheckedColumn['kind']; unit: string | null; tax: TaxOf | null; measure: UnitOf | null }
const NUMBERS: ReadonlySet<CheckedColumn['kind']> = new Set(['number', 'whole'])
/** Times are written so that the earlier one comes first. */
const TIMES: ReadonlySet<CheckedColumn['kind']> = new Set(['time', 'year', 'quarter', 'month', 'week', 'day'])
function columnOf(formula: LineFormula, cells: readonly Cell[], digits: number | null, spot: Spot, title: string, notes: Set<string>): CheckedColumn {
  const madeOf = (one: LineFormula): Made => {
    switch (one.is) {
      case 'number': return { kind: one.value.includes('.') ? 'number' : 'whole', unit: null, tax: null, measure: null }
      case 'cell': {
        const { column: { title: its, kind, unit }, isMixed, mayAdd, tax, measure } = cells[one.at]!
        // it names the number of the company that changes them, where there is one
        if (isMixed) mayAdd(false)
        if (isMixed) return fail('wrong_currency', `The amounts of "${its}" are in different currencies, and nothing is converted. Choose one currency in WHERE.`, spot)
        return { kind, unit, tax, measure }
      }
      case 'minus': return numbered(madeOf(one.of))
      case 'days': return { kind: 'whole', unit: null, tax: null, measure: null }
      case 'place': {
        const [first] = one.order
        const kinds = one.order.map(({ by }) => (by.is === 'cell' && !cells[by.at]!.isMixed ? cells[by.at]!.column : madeOf(by)).kind)
        if (!NUMBERS.has(kinds[0]!) && !TIMES.has(kinds[0]!)) return fail('wrong_type', `"${first!.by.is === 'cell' ? cells[first!.by.at]!.column.title : 'This'}" says nothing about who is first. Take a number or a time: ${BEST_OF_EACH}.`, spot)
        return { kind: 'whole', unit: null, tax: null, measure: null }
      }
      case 'over': {
        const ofDay = one.upTo && cells[one.upTo.at]!.column
        if (ofDay && !NUMBERS.has(ofDay.kind) && !TIMES.has(ofDay.kind)) return fail('wrong_type', `The lines have no order by "${ofDay.title}" that means something for a sum. Take a time such as date_trunc('month', …), or a number.`, spot)
        if (one.only) checkedTest(one.only, cells, spot, notes)
        if (one.of === null) return { kind: 'whole', unit: null, tax: null, measure: null }
        const made = madeOf(one.of)
        if (one.how === 'count' || one.how === 'count_different') return { kind: 'whole', unit: null, tax: null, measure: null }
        if (!NUMBERS.has(made.kind)) return (one.how === 'min' || one.how === 'max') && TIMES.has(made.kind) && one.of.is === 'cell' ? made : fail('wrong_type', `"${one.of.is === 'cell' ? cells[one.of.at]!.column.title : 'This'}" is no number, so there is no ${one.how === 'percentile' ? 'median' : one.how} of it.`, spot)
        if (one.how === 'sum' && !isAdded(one.of, cells)) {
          const its = everyFormula(one.of).flatMap((part) => (part.is === 'cell' && !cells[part.at]!.adds ? [cells[part.at]!.column.title] : []))[0] ?? 'This'
          return fail('not_allowed', `The lines of "${its}" cannot be added up: a share and an average are no sums, and who is counted once in each line can stand in several of them. For the whole, ask the same number without GROUP BY.`, spot)
        }
        for (const part of one.how === 'sum' ? everyFormula(one.of) : []) {
          const stands = part.is === 'cell' ? cells[part.at]!.stands : undefined
          if (stands && !(stands.times !== null && one.upTo === null && stands.times.every((at) => one.by.includes(at)))) fail('not_allowed', stands.says, spot)
        }
        if (one.how !== 'min' && one.how !== 'max') for (const part of everyFormula(one.of)) if (part.is === 'cell') cells[part.at]!.mayAdd(one.how === 'sum')
        if (isOpenUnit(made.measure) && !everyFormula(one.of).every((part) => part.is !== 'cell' || cells[part.at]!.measure?.holder == null || one.by.includes(cells[part.at]!.unitAt ?? -1))) return fail('wrong_unit', `Each line of "${made.measure.called}" has a unit of its own, and nobody adds up or compares kilograms and pieces. Choose one unit in WHERE, or take only the lines of one unit together: PARTITION BY the column that names it.`, spot)
        // all lines together are other rows than one of them: what was paid in May and the whole year without the tax do not differ by the tax alone
        const tax = made.tax && { ...made.tax, of: `${made.tax.of} ${JSON.stringify([one.by, one.upTo])}` }
        return { ...made, kind: one.how === 'average' || one.how === 'percentile' ? 'number' : made.kind, tax }
      }
      case 'math': {
        // in its own row the two currencies beside it decide whether it counts, and here nobody sees them any more
        for (const part of one.op === '*' || one.op === '/' ? [one.left, one.right] : []) {
          const rate = part.is === 'cell' ? cells[part.at]!.column : null
          if (rate?.isRate) fail('wrong_currency', `"${rate.title}" is the exchange rate of its row, and it belongs to the amounts of this row. Take the amount with it in the lines already, such as SELECT net * rate AS net_changed.`, spot)
        }
        const [left, right] = [numbered(madeOf(one.left)), numbered(madeOf(one.right))]
        const hasUnit = ({ unit }: Made): boolean => unit !== null && unit !== '%'
        // an amount for each order is one, and 20 EUR times 3 orders too
        const isMoney = ({ unit, measure }: Made): boolean => measure === null && unit !== null && (unit === CENTS || isInCurrency(unit))
        const inMain = (of: Made, by: LineFormula, isIt: (value: number | null) => boolean): boolean => of.unit === CENTS && by.is === 'number' && isIt(Number(by.value))
        const tax = (): TaxOf | null => taxOfBoth(one, left.tax, right.tax)
        const measure = unitOfBoth(one, left, right)
        const isMeasured = left.measure !== null || right.measure !== null
        const isOneWord = left.unit === right.unit && left.unit !== '%'
        // 100 kilograms times 100 are no kilograms, and by all of them they are a share
        const part = one.op === '/' && one.left.is === 'math' && one.left.op === '*' ? (isHundred(one.left.left) ? one.left.right : isHundred(one.left.right) ? one.left.left : null) : null
        const isShareOfAll = part !== null && right.measure !== null && right.unit !== null && madeOf(part).unit === right.unit
        const kind = one.op !== '/' && left.kind === 'whole' && right.kind === 'whole' ? 'whole' : 'number'
        if (one.op === '/') return { kind, unit: isMoney(left) && isMoney(right) && left.unit !== right.unit ? fail('wrong_currency', `One is in ${left.unit} and the other one in ${right.unit}, and nothing is converted.`, spot)
          : isShareOfAll ? '%' : isOneWord ? ofHundred(one.left) : inMain(left, one.right, isHundreds) ? null : isMoney(left) ? left.unit : isMeasured ? (measure?.unit ?? null) : hasUnit(left) && right.unit === null ? left.unit : null, tax: tax(), measure }
        if (one.op === '*') return { kind, unit: isMoney(left) && isMoney(right) ? fail('wrong_type', 'Two amounts are never multiplied.', spot) : inMain(left, one.right, isHundredth) || inMain(right, one.left, isHundredth) ? null
          : isMoney(left) ? left.unit : isMoney(right) ? right.unit : !isMeasured && hasUnit(left) ? left.unit : !isMeasured && hasUnit(right) ? right.unit : isShare(one) ? '%' : (measure?.unit ?? null), tax: tax(), measure }
        // kg and KGM are one unit, and what is no unit of a quantity is looked at by its word
        if ((left.measure === null || right.measure === null) && hasUnit(left) && hasUnit(right) && left.unit !== right.unit) return fail('wrong_currency', `One is in ${left.unit} and the other one in ${right.unit}, and nothing is converted.`, spot)
        return { kind, unit: left.unit === right.unit ? left.unit : one.left.is === 'number' ? right.unit : one.right.is === 'number' ? left.unit : (measure?.unit ?? null), tax: tax(), measure }
      }
    }
  }
  const taxOfBoth = ({ op, left, right }: Extract<LineFormula, { is: 'math' }>, a: TaxOf | null, b: TaxOf | null): TaxOf | null => {
    const { tax, wrong, unsaid } = mixedTax(op, a, b, looksLikeRate({ ...(a === null ? left : right), kind: (a === null ? left : right).is }))
    if (wrong !== undefined) return fail('wrong_tax', `${wrong} Show both beside each other, each in a column of its own.`, spot)
    if (unsaid) notes.add(unsaidTax(unsaid))
    return tax
  }
  const unitOfBoth = ({ op, left, right }: Extract<LineFormula, { is: 'math' }>, a: Made, b: Made): UnitOf | null => {
    const side = (formula: LineFormula, { measure, unit }: Made): UnitSide => ({ unit: measure, expr: exprOf(formula, cells), isMoney: measure === null && /^[A-Z]{3}$/.test(unit ?? '') })
    const { unit, wrong, unsaid } = mixedUnit(op, side(left, a), side(right, b))
    if (wrong !== undefined) return fail('wrong_unit', `${wrong} Show both beside each other, each in a column of its own.`, spot)
    if (unsaid) notes.add(unsaidUnit(unsaid))
    return unit
  }
  const numbered = (made: Made): Made => (NUMBERS.has(made.kind) ? made : fail('wrong_type', 'Only numbers are worked out here, and no days or texts.', spot))
  const wrong = notOfHundred(formula, (one) => partOf(one, cells))
  if (wrong !== null) return fail('not_allowed', wrong, spot)
  const made = madeOf(formula)
  const named = everyFormula(formula).flatMap((part) => (part.is === 'cell' ? [cells[part.at]!.column] : []))
  return {
    title, isOwnTitle: true, how: null, kind: digits !== null && made.kind === 'whole' ? 'number' : made.kind, unit: made.unit, digits, ...saysTax(made.tax), ...saysUnit(made.measure),
    isPersonal: everyFormula(formula).some((part) => part.is === 'over' && (part.how === 'min' || part.how === 'max' || part.how === 'percentile' || part.only !== undefined)) && named.some(({ isPersonal }) => isPersonal),
    number: null, from: named.find(({ from }) => 'formula' in from)?.from ?? { formula: { kind: 'literal', type: 'whole', value: '1', from: spot.from, to: spot.to } },
  }
}
function partIn({ title, unit, how, number }: CheckedColumn, { numbers, overThings }: Pick<Askable, 'numbers' | 'overThings'>): Part<LineFormula> {
  const own = [...numbers, ...(overThings?.numbers ?? [])].find(({ id }) => id === number)
  if (own) return { is: isOfHundred(own) ? 'share' : 'count', name: own.name }
  return unit === '%' ? { is: 'share', name: title } : { is: unit !== null || how === 'count' || how === 'count_different' ? 'count' : 'other', name: title }
}
/** What a part of a formula is for whoever looks for a share that is taken for a part of one. Of all lines together it is what it is of each. */
function partOf(formula: LineFormula, cells: readonly Cell[]): Part<LineFormula> {
  switch (formula.is) {
    case 'number': return { is: 'literal', value: Number(formula.value) }
    case 'math': return formula
    case 'minus': return { is: 'same', of: formula.of }
    case 'over': return formula.of === null || formula.how === 'count' || formula.how === 'count_different' ? { is: 'count', name: 'count(*)' } : { is: 'same', of: formula.of }
    case 'days': return { is: 'count', name: 'working_days()' }
    case 'place': return { is: 'other' }
    case 'cell': return cells[formula.at]!.part
  }
}
/** `100 * a / b` of two amounts, or of two counts, is a share in percent. */
const ofHundred = (above: LineFormula): string | null => (everyFormula(above).some(isHundred) ? '%' : null)
/** `a / b * 100` */
const isShare = ({ left, right }: Extract<LineFormula, { is: 'math' }>): boolean => (isHundred(left) && right.is === 'math' && right.op === '/') || (isHundred(right) && left.is === 'math' && left.op === '/')

// the lines

/** There are more lines than one question may take, so what is made of them would be wrong. */
export class TooManyLines extends Error {
  override readonly name = 'TooManyLines'
  /** `isOfValues`: they say how often each value is there. `isApart`: of several things at once, and each of them alone would have fewer. */
  constructor(lines: number, { isOfValues = false, isApart = false }: { isOfValues?: boolean; isApart?: boolean } = {}) {
    super(isOfValues ? `The median is found among all different values, and there are more than ${lines.toLocaleString('en-US')} of them, one line for each in each group. ${isApart ? 'Ask for the median of each thing in a query of its own, with sums and counts of rows alone beside it, or take a shorter time.' : 'Take a shorter time, or fewer groups.'}`
      : `This is worked out of all lines of the query, and there are more than ${lines.toLocaleString('en-US')} of them. Take a shorter time or larger groups, such as months in place of days.`)
  }
}
export interface WorkedOn { question: CheckedQuestion; rows: Array<Array<string | null>>; more: boolean; notes: string[] }

/** What comes out of the lines. `isCut`: the sources have more of them. Without `over` in the question the lines stay as they are. Throws `TooManyLines`. */
export function workOnLines(question: CheckedQuestion, lines: readonly AnswerLine[], isCut: boolean, next?: AnswerLine): WorkedOn {
  if (question.over?.groups) { const made = inGroups(question, lines, isCut); return workOnLines(made.question, made.lines, made.isCut, made.next) }
  const { over, ...asked } = question
  if (over === undefined) return { question, rows: lines.map((line) => [...line]), more: isCut, notes: [...fromNothing(question, lines), ...sharedPlace(question, lines, next)] }
  // (a source can give fewer lines at once than the query takes)
  if (isCut && (over.isOfAll || lines.length < asked.limit)) throw new TooManyLines(lines.length)
  const sameWeight = (made: readonly LineColumn[], madeOf: readonly LineColumn[] | null): string[] => (lines.length > 1 && isAverageOfRates(made.map(({ from }) => from), question, madeOf?.map(({ from }) => from) ?? null) ? [SAME_WEIGHT] : [])
  let now: WorkedOn = { question: asked, rows: lines.map((line) => [...line]), more: false, notes: [] }
  if (over.each) {
    const { columns, order, limit, kept } = over.each
    const made = new Lines(now.rows, asked, over.days)
    const all = made.sorted(order).filter((at) => kept === undefined || made.passes(kept, at))
    const sharedLast = (of: readonly LineColumn[], [first]: typeof order, sorted: readonly number[]): string[] => {
      const by = first && of.find((one) => isSameShape(one.from, first.by))
      const [last, after] = [sorted[limit - 1], sorted[limit]].map((at) => (by === undefined || at === undefined ? null : made.written(by, at, false)))
      // the source was asked for the first ones alone, and for the one behind them
      const behind = after ?? (first?.by.is === 'cell' ? (next?.[first.by.at] ?? null) : null)
      return by !== undefined && NUMBERS.has(by.column.kind) && last != null && last === behind ? [SHARED_PLACE] : []
    }
    now = { question: { ...asked, columns: columns.map(({ column }) => column), ...(order.some(({ by }) => by.is !== 'cell') && { order: [] }) }, rows: all.slice(0, limit).map((at) => columns.map((one) => made.written(one, at, over.one !== null))), more: isCut || all.length > limit, notes: [] }
    const ofDays = over.days ? notesOfLineDays(all.slice(0, limit).map((at) => lines[at]!), over.days, [...new Set([...columns.map(({ from }) => from), ...order.map(({ by }) => by), ...(kept ? insideTest(kept) : [])].flatMap(everyFormula).flatMap((one) => (one.is === 'days' ? [one.of] : [])))], asked.today) : []
    now.notes = over.one ? ofDays : [...ofDays, ...fromNothing(question, now.rows, columns), ...sameWeight(columns, null), ...sharedLast(columns, order, all)]
  }
  if (over.one) {
    const made = new Lines(now.rows, now.question)
    now = {
      question: { ...asked, columns: over.one.map(({ column }) => column), keys: [], isGrouped: true, having: null, order: [] }, rows: [over.one.map((one) => made.written(one, 0))], more: false,
      notes: [...now.notes, `${OUT_OF_LINES} ${now.rows.length} ${now.rows.length === 1 ? 'line' : 'lines'}${keysOf(now.question)}.`, ...(now.rows.length > 1 ? sameWeight(over.one, over.each?.columns ?? null) : [])],
    }
  }
  return now
}
/** The question as it was asked and its lines, as a database would have given them, out of how often each value is there (`value-counts.ts`). Every other question and its lines stay as they are. `next`: the line behind the last one. */
export function inGroups(question: CheckedQuestion, lines: readonly AnswerLine[], isCut: boolean, next?: AnswerLine): { question: CheckedQuestion; lines: readonly AnswerLine[]; isCut: boolean; next?: AnswerLine } {
  const { over, ...asked } = question
  if (!over?.groups) return { question, lines, isCut, ...(next && { next }) }
  const { by, columns, kept, order, asked: its, nothing } = over.groups
  if (isCut) throw new TooManyLines(lines.length, { isOfValues: true, isApart: asked.keys.length > by.length + 1 })
  const made = new Lines(lines.length === 0 && by.length === 0 ? [nothing] : lines, asked)
  // the lines come in the order of their groups, which is that of the database
  const isSorted = order.every(({ by: what, isDescending }, at) => what.is === 'cell' && what.at === at && !isDescending)
  const first = made.firstOfEach(by).filter((at) => kept === undefined || made.passes(kept, at))
  const rows = (isSorted ? first : made.sorted(order, first)).map((at) => columns.map((one) => made.written(one, at, its.over !== undefined)))
  const behind = rows[its.limit]
  const { near: _, ...whole } = asked
  return { question: { ...whole, ...its }, lines: rows.slice(0, its.limit), isCut: behind !== undefined, ...(behind && { next: behind }) }
}
/** What has changed from 0 or from a loss has no number, and an empty place without a word about it looks like a mistake. Of a number over several sources it is said where it is worked out. */
export function fromNothing({ columns, across }: CheckedQuestion, rows: readonly AnswerLine[], each?: readonly LineColumn[]): string[] {
  return (each ?? columns.map((column, at): LineColumn => ({ column, from: { is: 'cell', at } }))).flatMap(({ column, from: formula }, at) => {
    const from = formula.is === 'cell' ? columns[formula.at]!.from : null
    const isChange = from === null ? everyFormula(formula).some((part) => lineChangedFrom(part) !== null) : across === undefined && 'formula' in from && hasChange(from.formula)
    const empty = isChange ? rows.filter((row) => row[at] == null).length : 0
    return empty === 0 ? [] : [`"${column.title}" has no number${rows.length === 1 ? '' : ` in ${empty} of these ${rows.length} lines`}, because ${FROM_NOTHING}. Say so, and do not write 0.`]
  })
}
const lineChangedFrom = (formula: LineFormula): LineFormula | null => changedFrom<LineFormula>(formula, (one) => (one.is === 'number' ? { is: 'literal', value: Number(one.value) } : one.is === 'math' ? one : one.is === 'minus' ? { is: 'same', of: one.of } : { is: 'other' }), { isSame: isSameShape, isOfSame: () => false })
/** With this begins the note of a number that is made of the lines of a query. */
export const OUT_OF_LINES = 'Worked out of'
/** The model reads it once more, because it takes such an average for the one of everything (`same-weight.ts`). */
export const ofSameWeight = (notes: readonly string[]): boolean => notes.includes(SAME_WEIGHT)
/** The average and the middle one of a single line are that line, which looks like an average of many. */
export const ofOneLine = (query: string, notes: readonly string[]): boolean => notes.some((note) => /^Worked out of 1 line[,.]/.test(note)) && /\b(?:avg|median|percentile_cont)\s*\(/i.test(query)
function keysOf({ columns, isGrouped }: CheckedQuestion): string {
  const keys = isGrouped ? columns.flatMap(({ title, from }) => ('key' in from ? [`"${title}"`] : [])) : []
  return keys.length === 0 ? '' : `, one for each ${keys.join(' and ')}`
}

/** So many digits has a share from which something is made once more. */
const ON_WAY = 20

class Lines {
  private readonly lines: readonly AnswerLine[]
  private readonly kinds: ReadonlyArray<CheckedColumn['kind']>
  /** What is made of several lines, by the formula and the lines that it is made of. */
  private readonly known = new Map<LineFormula, { same: ReadonlyMap<string, readonly number[]>; made: Map<string, string | Exact | null> }>()
  private readonly places = new Map<LineFormula, ReadonlyMap<number, Exact>>()

  private readonly days: CountedLines | null

  constructor(lines: readonly AnswerLine[], { columns, today }: Pick<CheckedQuestion, 'columns' | 'today'>, days?: LineDays) {
    this.lines = lines
    this.days = days ? new CountedLines(days, today) : null
    this.kinds = columns.map(({ kind }) => kind)
  }

  /** `isOnWay`: something is made of it once more, so it keeps its digits. */
  written({ column: { kind, digits, unit }, from }: LineColumn, at: number, isOnWay = false): string | null {
    if (from.is === 'cell') return this.lines[at]![from.at] ?? null
    const found = this.any(from, at)
    if (found === null || typeof found === 'string') return found
    // the first and the last day of many rows are counted from a fixed one
    if (kind === 'day') return writeDay(parseDay(FIRST_MONDAY)! + Number(found.num / found.den))
    // more digits than somebody reads come from a division alone
    const text = textOf(round(found, digits ?? Math.max(isOnWay ? ON_WAY : /^[A-Z]{3}$/.test(unit ?? '') ? 2 : 4, found.digits < ON_WAY ? found.digits : 0)))
    return digits === null && text.includes('.') ? text.replace(/\.?0+$/, '') : text
  }
  /** A day stands there as it is written. */
  private any(formula: LineFormula, at: number): string | Exact | null {
    if (formula.is === 'place') return this.placesOf(formula).get(at) ?? null
    if (formula.is !== 'over') return this.value(formula, at)
    const { same, made } = this.known.get(formula) ?? this.begun(formula)
    const group = this.groupOf(formula.by, at)
    const until = formula.upTo && (this.lines[at]?.[formula.upTo.at] ?? null)
    const key = formula.upTo ? JSON.stringify([group, until]) : group
    if (!made.has(key)) for (const [one, value] of formula.upTo ? this.growing(formula, formula.upTo, group, same.get(group) ?? []) : [[key, this.madeOf(formula, same.get(group) ?? [])] as const]) made.set(one, value)
    return made.get(key) ?? null
  }
  private begun(formula: Extract<LineFormula, { is: 'over' }>): { same: ReadonlyMap<string, readonly number[]>; made: Map<string, string | Exact | null> } {
    const one = { same: Map.groupBy(this.lines.keys(), (at) => this.groupOf(formula.by, at)), made: new Map() }
    this.known.set(formula, one)
    return one
  }
  firstOfEach(by: readonly number[]): number[] { return [...Map.groupBy(this.lines.keys(), (at) => this.groupOf(by, at)).values()].map(([at]) => at!) }
  private groupOf(by: readonly number[], at: number): string { return JSON.stringify(by.map((one) => this.lines[at]?.[one] ?? null)) }
  /** Lines with the same time, or the same number, stand beside each other and count together, as in every database. */
  private growing(formula: Extract<LineFormula, { is: 'over' }>, { at: by, isDescending }: { at: number; isDescending: boolean }, group: string, lines: readonly number[]): Array<readonly [string, string | Exact | null]> {
    const steps = [...Map.groupBy(lines, (at) => this.lines[at]![by] ?? null)].sort(([a], [b]) => (a === null || b === null ? Number(a === null) - Number(b === null) : (isDescending ? -1 : 1) * this.order(by, a, b)))
    const until: number[] = []
    const isSum = formula.how === 'sum'
    let sum: Exact | null = null
    return steps.map(([step, more]) => {
      until.push(...more)
      // added to what is there already: with 60,000 lines nobody begins again at each of them
      if (isSum) { const own = this.madeOf(formula, more) as Exact | null; sum = own === null ? sum : sum === null ? own : add(sum, own) }
      return [JSON.stringify([group, step]), isSum ? sum : this.madeOf(formula, until)] as const
    })
  }
  private order(column: number, a: string, b: string): number { return NUMBERS.has(this.kinds[column]!) ? isAbove(parseExact(a) ?? ZERO, parseExact(b) ?? ZERO) : a < b ? -1 : a > b ? 1 : 0 }
  /** The places of the lines in this order. What is empty stands last, as in every answer. */
  sorted(order: ReadonlyArray<{ by: LineFormula; isDescending: boolean }>, among: readonly number[] = [...this.lines.keys()]): number[] {
    if (order.length === 0) return [...among]
    const values = order.map((one) => new Map(among.map((at) => [at, this.sortedBy(one.by, at)])))
    return among.toSorted((a, b) => {
      for (const [at, { isDescending }] of order.entries()) {
        const [first, second] = [values[at]!.get(a)!, values[at]!.get(b)!]
        const found = first === null || second === null ? Number(first === null) - Number(second === null) : (isDescending ? -1 : 1) * inOrder(first, second)
        if (found !== 0) return found
      }
      return a - b
    })
  }
  private sortedBy(by: LineFormula, at: number): string | Exact | null { return by.is === 'cell' && !NUMBERS.has(this.kinds[by.at]!) ? (this.lines[at]![by.at] ?? null) : this.value(by, at) }
  /** A line whose own value is empty has no place. */
  private placesOf(formula: Extract<LineFormula, { is: 'place' }>): ReadonlyMap<number, Exact> {
    const known = this.places.get(formula)
    if (known) return known
    const places = new Map<number, Exact>()
    const last = new Map<string, { at: number; place: number; count: number }>()
    const { by, order, isDense } = formula
    const isSame = (a: number, b: number): boolean => values.every((all) => { const [first, second] = [all[a]!, all[b]!]; return first === null || second === null ? first === second : inOrder(first, second) === 0 })
    const values = order.map((one) => [...this.lines.keys()].map((at) => this.sortedBy(one.by, at)))
    for (const at of this.sorted(order)) {
      if (values[0]![at] === null) continue
      const group = this.groupOf(by, at), before = last.get(group)
      const count = (before?.count ?? 0) + 1
      const place = !before ? 1 : isSame(before.at, at) ? before.place : isDense ? before.place + 1 : count
      last.set(group, { at, place, count })
      places.set(at, wholeNumber(place))
    }
    this.places.set(formula, places)
    return places
  }
  passes(test: LineTest, at: number): boolean { return this.isTrue(test, at) === true }
  /** Null: nobody can say, because something of it is empty. */
  private isTrue(test: LineTest, at: number): boolean | null {
    switch (test.is) {
      case 'missing': { const { of } = test; return of.is === 'cell' ? (this.lines[at]![of.at] ?? null) === null : this.value(of, at) === null }
      case 'same': { const own = test.of.is === 'cell' ? (this.lines[at]![test.of.at] ?? null) : null; return own === null ? null : test.values.includes(own) }
      case 'not': { const found = this.isTrue(test.of, at); return found === null ? null : !found }
      case 'and':
      case 'or': {
        const [left, right] = [this.isTrue(test.left, at), this.isTrue(test.right, at)], decides = test.is === 'or'
        return left === decides || right === decides ? decides : left === null || right === null ? null : !decides
      }
      case 'compare': {
        const [left, right] = [this.value(test.left, at), this.value(test.right, at)]
        if (left === null || right === null) return null
        const found = isAbove(left, right)
        switch (test.op) {
          case '=': return found === 0
          case '<>': return found !== 0
          case '<': return found < 0
          case '<=': return found <= 0
          case '>': return found > 0
          case '>=': return found >= 0
        }
      }
    }
  }
  /** What is empty counts nowhere, as in every database. */
  private madeOf({ how, of, only, share = MIDDLE, many, last }: Extract<LineFormula, { is: 'over' }>, all: readonly number[]): string | Exact | null {
    const lines = only === undefined ? all : all.filter((at) => this.passes(only, at))
    if (of === null) return wholeNumber(lines.length)
    if (of.is === 'cell' && !NUMBERS.has(this.kinds[of.at]!)) {
      const texts = lines.flatMap((at) => this.lines[at]![of.at] ?? [])
      if (how === 'count' || how === 'count_different') return wholeNumber(how === 'count' ? texts.length : new Set(texts).size)
      return texts.reduce<string | null>((best, one) => (best === null || (how === 'min' ? one < best : one > best) ? one : best), null)
    }
    // the lines of a quotient have no digits in common, and a sum of many of them would grow without an end
    const values = lines.flatMap((at) => this.value(of, at) ?? []).map((one) => (one.den % 10n === 0n || one.den === 1n ? one : round(one, 30)))
    switch (how) {
      case 'count': return wholeNumber(values.length)
      case 'count_different': { const sorted = values.toSorted(isAbove); return wholeNumber(sorted.filter((one, at) => at === 0 || isAbove(one, sorted[at - 1]!) !== 0).length) }
      case 'sum': return values.length === 0 ? null : sumOf(values)
      case 'average': return values.length === 0 ? null : divide(sumOf(values), wholeNumber(values.length))
      case 'min': return values.length === 0 ? null : values.reduce((best, one) => (isAbove(one, best) < 0 ? one : best))
      case 'max': return values.length === 0 ? null : values.reduce((best, one) => (isAbove(one, best) > 0 ? one : best))
      case 'percentile': return valueAt(many === undefined ? values.map((value) => ({ value, many: 1n })) : lines.flatMap((at) => { const value = this.value(of, at); return value === null ? [] : [{ value, many: BigInt(this.lines[at]![many] ?? '0'), ...(last !== undefined && { last: this.value({ is: 'cell', at: last }, at) }) }] }), share)
    }
  }
  /** Null: something of it is empty, or it is divided by zero. */
  value(formula: LineFormula, at: number): Exact | null {
    switch (formula.is) {
      case 'number': return parseExact(formula.value)
      case 'cell': { const cell = this.lines[at]?.[formula.at]; return cell == null ? null : parseExact(cell) }
      case 'minus': { const of = this.value(formula.of, at); return of && negate(of) }
      case 'days': { const found = this.days?.at(this.lines[at]!, formula.of); return found ? wholeNumber(found.count) : null }
      case 'place':
      case 'over': { const found = this.any(formula, at); return typeof found === 'string' ? null : found }
      case 'math': {
        const [left, right] = [this.value(formula.left, at), this.value(formula.right, at)]
        if (!left || !right) return null
        const before = lineChangedFrom(formula)
        if (before !== null) { const from = this.value(before, at); if (from && !isAbove0(from)) return null }
        switch (formula.op) {
          case '+': return add(left, right)
          case '-': return subtract(left, right)
          case '*': return multiply(left, right)
          case '/': return right.num === 0n ? null : divide(left, right)
        }
      }
    }
  }
}
const isAbove0 = (value: Exact): boolean => value.num > 0n
const sumOf = (values: readonly Exact[]): Exact => values.reduce(add, ZERO)
const inOrder = (a: string | Exact, b: string | Exact): number => (typeof a === 'string' || typeof b === 'string' ? (a < b ? -1 : a > b ? 1 : 0) : isAbove(a, b))
const textOf = (value: Exact): string => (writeExact(value) as { text: string }).text
