/**
 * What is worked out of the lines of an answer, and of no row of a table: the share that each region has of all orders, a sum that grows from month to month, the average of the twelve months, the
 * middle one of all orders, what the ten largest customers buy together (#2481). The sources are asked for the lines as for every other question, and a program does the rest with exact numbers. So
 * it is the same in every database, over several sources, and for somebody who sees only some of the rows.
 */
import { add, compare as isAbove, divide, type Exact, multiply, negate, parseExact, round, subtract, wholeNumber, writeExact, ZERO } from '../expr/number.ts'
import type { Expr, Spot } from '../expr/tree.ts'
import { columnsIn, isOpenUnit, looksLikeRate, mixedTax, mixedUnit, partsOf, taxOf, type TaxOf, type UnitOf, type UnitSide, unsaidTax, unsaidUnit } from '../meanings/index.ts'
import { isInCurrency } from '../names/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import type { Askable } from './askable.ts'
import { changedFrom, FROM_NOTHING, hasChange, isSameShape } from './change.ts'
import { isAverageOfRates, SAME_WEIGHT } from './same-weight.ts'
import type { CheckedColumn, CheckedQuestion, HowMade } from './check.ts'
import { CENTS, isHundreds, isHundredth } from './cents.ts'
import type { AnswerLine } from './facts.ts'
import { FUNCTIONS } from './functions.ts'
import { insideAll } from './numbers.ts'
import { isOfHundred, notOfHundred, type Part } from './of-hundred.ts'
import { digitsOf, isZero } from './outside.ts'
import { type AskedExpr, type AskedItem, type AskedQuery, MAX_ITEMS } from './parse.ts'
import { QueryError, type QueryCode } from './problem.ts'
import { outOfEach } from './scope.ts'
import { saysTax } from './tax.ts'
import { saysUnit } from './units.ts'

export type LineHow = HowMade | 'median'
export type LineFormula =
  | { is: 'number'; value: string }
  /** The column of the lines with this place. */
  | { is: 'cell'; at: number }
  | { is: 'math'; op: '+' | '-' | '*' | '/'; left: LineFormula; right: LineFormula }
  | { is: 'minus'; of: LineFormula }
  /** `of`: null for the number of the lines. `by`: of those alone that have the same there. `upTo`: of those that stand before it in this order, and of itself. */
  | { is: 'over'; how: LineHow; of: LineFormula | null; by: number[]; upTo: { at: number; isDescending: boolean } | null }
/** One column of what comes out. */
export interface LineColumn { column: CheckedColumn; from: LineFormula }
export interface OverLines {
  /** Not one of them may be missing. Otherwise the query says by itself how many it takes, such as the ten largest. */
  isOfAll: boolean
  /** First: beside each line what it is among the others. */
  each: { columns: LineColumn[]; order: Array<{ by: LineFormula; isDescending: boolean }>; limit: number } | null
  /** Then: one line, made of all of them. */
  one: LineColumn[] | null
}

const fail = (code: QueryCode, message: string, { from, to }: Spot): never => { throw new QueryError(code, message, from, to) }
const isOver = (expr: AskedExpr): boolean => everyPart(expr).some(({ kind }) => kind === 'over')
/** `insideAll` does not look into what stands in front of OVER, and into nothing else that no formula has. */
const everyPart = (expr: AskedExpr): AskedExpr[] => insideAll(expr).flatMap((part) => (part.kind === 'over' && part.of ? [part, ...everyPart(part.of)] : [part]))
/** What is written there, wherever it stands in the text. */
const shapeOf = (expr: AskedExpr): string => JSON.stringify(expr, (key, value: unknown) => ((key === 'from' || key === 'to') && typeof value === 'number' ? undefined : typeof value === 'string' && key === 'name' ? value.toLowerCase() : value))

interface Wanted { formula: LineFormula; digits: number | null; item: AskedItem }
/** What a query asks of its lines, by the places of the columns that are asked for. */
export interface Split {
  query: AskedQuery
  /** For each column of the query: its place, or what is worked out. */
  each: { items: Array<{ at: number } | Wanted>; order: Array<{ by: LineFormula; isDescending: boolean; spot: Spot }>; limit: number | null } | null
  one: AskedItem[] | null
  /** What a SELECT around it calls each column. */
  names: Array<readonly string[]>
}
const namesOf = ({ as, expr }: AskedItem): string[] => [...(as === null ? [] : [as]), ...(expr.kind === 'name' ? [expr.name] : expr.kind === 'call' && expr.args.length === 0 ? [expr.name] : [])].map((name) => name.toLowerCase())

/** Takes out of a query what is worked out of its lines. Null: nothing is. Throws what is wrong with it. */
export function splitOff(asked: AskedQuery): Split | null {
  const { around: one = null, ...whole } = withMedian(asked)
  const isEach = whole.items.some(({ expr }) => isOver(expr)) || whole.orderBy.some(({ expr }) => isOver(expr))
  for (const expr of [whole.where, whole.having, ...whole.groupBy]) {
    const wrong = expr && everyPart(expr).find(({ kind }) => kind === 'over')
    if (wrong) fail('not_allowed', 'OVER stands behind SELECT and ORDER BY alone. To choose lines by it, sort with ORDER BY and take LIMIT.', wrong)
  }
  if (!isEach) return one === null ? null : { query: whole, each: null, one, names: whole.items.map(namesOf) }
  if (whole.isDistinct) fail('not_allowed', 'SELECT DISTINCT and OVER do not go together. Use GROUP BY.', whole.items[0]!)

  const items: AskedItem[] = []
  const places = new Map<string, number>()
  const asks = (item: AskedItem): number => { const at = items.push(item) - 1; places.set(shapeOf(item.expr), places.get(shapeOf(item.expr)) ?? at); return at }
  const straight = new Map(whole.items.flatMap((item) => (isOver(item.expr) ? [] : [[item, asks(item)] as const])))
  /** The place of a column that is needed for it, by its name behind AS or by what it is. */
  const placeOf = (expr: AskedExpr): number => {
    const named = expr.kind === 'name' && expr.table === null ? [...straight].find(([{ as }]) => as !== null && as.toLowerCase() === expr.name.toLowerCase())?.[1] : undefined
    return named ?? places.get(shapeOf(expr)) ?? asks({ expr, as: null, from: expr.from, to: expr.to })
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
          is: 'over', how, of: expr.of && formulaOf(expr.of, true), by: expr.by.map(placeOf),
          upTo: expr.upTo && { at: placeOf(expr.upTo.expr), isDescending: expr.upTo.isDescending },
        }
      }
      case 'call': {
        // nothing is divided by zero here without a word: there is no number then
        if (expr.name === 'nullif' && expr.args.length === 2 && isZero(expr.args[1]!)) return formulaOf(expr.args[0]!, isInside)
        if (expr.name === 'round' && isOver(expr)) fail('not_allowed', 'round stands around the whole column: round(100 * x / sum(x) OVER (), 1).', expr)
        if (isOver(expr)) fail('not_allowed', `OVER stands in no function but round: "${expr.name}" takes none.`, expr)
      }
    }
    if (isOver(expr)) fail('not_allowed', 'With what OVER gives only + - * / and round are possible.', expr)
    return { is: 'cell', at: placeOf(expr) }
  }
  const wantedOf = (expr: AskedExpr): Omit<Wanted, 'item'> => (expr.kind === 'call' && expr.name === 'round' && (expr.args.length === 1 || expr.args.length === 2) ? { formula: formulaOf(expr.args[0]!), digits: digitsOf(expr.args, expr) } : { formula: formulaOf(expr), digits: null })
  const columns = whole.items.map((item) => { const at = straight.get(item); return at === undefined ? { ...wantedOf(item.expr), item } : { at } })

  /** What a line is put in order by, when it is worked out. */
  const workedBy = (expr: AskedExpr): LineFormula | null => {
    if (isOver(expr)) return wantedOf(expr).formula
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
  if (items.length > MAX_ITEMS) fail('too_large', `At most ${MAX_ITEMS} columns can stand here.`, whole.items[0]!)
  return { query: { ...whole, items, groupBy, orderBy: rest, limit: null }, each: { items: columns, order, limit: whole.limit }, one, names: whole.items.map(namesOf) }
}

/** `SELECT median(amount) FROM order`: no database of a map is asked for it, so the rows are the lines. */
function withMedian(query: AskedQuery): AskedQuery {
  const [only, ...others] = query.items
  const expr = only?.expr
  if (query.around || others.length > 0 || query.groupBy.length > 0 || query.having !== null || query.isDistinct || expr?.kind !== 'call' || expr.name !== 'median' || expr.args.length !== 1) return query
  return { ...query, items: [{ ...only!, expr: expr.args[0]!, as: 'value' }], around: [{ ...only!, as: only!.as ?? 'median', expr: { ...expr, args: [{ kind: 'name', table: null, name: 'value', from: expr.from, to: expr.to }] } }] }
}
function howOf({ name, isDistinct, of, ...spot }: Pick<Extract<AskedExpr, { kind: 'over' }>, 'name' | 'isDistinct' | 'of'> & Spot): LineHow {
  const how = name === 'median' ? 'median' : FUNCTIONS[name]!
  if (isDistinct && how !== 'count') return fail('not_allowed', 'DISTINCT goes with count alone.', spot)
  if (of === null && how !== 'count') return fail('wrong_arguments', `${name}(*) means nothing. Name the column.`, spot)
  return isDistinct ? 'count_different' : how
}

/** Of a column of the lines what has to be known before something is made of it. `mayAdd` throws when the map says that a sum of it means nothing. */
interface Cell { column: CheckedColumn; part: Part<LineFormula>; adds: boolean; isMixed: boolean; tax: TaxOf | null; measure: UnitOf | null; /** The column of the lines that names the unit of each of them. */ unitAt: number | null; mayAdd(isSum: boolean): void }
/** The columns that come out, when the lines are those of this question. Throws what does not go together. `limit`: the most lines of an answer. `notes`: what whoever reads the answer has to know of it. */
export function overLinesOf({ query, each, one, names }: Split, question: CheckedQuestion, askable: Askable, limit: number, mayAdd: (at: number, isSum: boolean) => void, notes: Set<string>): OverLines {
  const cells = question.columns.map((column, at): Cell => ({ column, part: partIn(column, askable), adds: canBeAdded(column, question), isMixed: isInSeveralCurrencies(column, question, askable), tax: taxIn(column, question), ...unitOf(column, question), mayAdd: (isSum) => mayAdd(at, isSum) }))
  const ofEach = question.used.numbers[0] === undefined ? '' : outOfEach(askable, question.used.numbers[0], 'median')
  const lines = (spot: Spot): void => {
    if (question.isGrouped && question.keys.length === 0) fail('not_allowed', `The query gives one line, of everything, so nothing can be made of its lines. Say with GROUP BY what each line stands for${ofEach === '' ? '.' : `, such as ${ofEach}, with the WHERE inside.`}`, spot)
  }
  const beside = each && {
    columns: each.items.map((item): LineColumn => {
      if ('at' in item) return { column: question.columns[item.at]!, from: { is: 'cell', at: item.at } }
      lines(item.item)
      return { column: columnOf(item.formula, cells, item.digits, item.item, titleOf(item.item), notes), from: item.formula }
    }),
    order: each.order.map(({ by, isDescending, spot }) => { if (by.is !== 'cell') { lines(spot); columnOf(by, cells, null, spot, '', notes) } return { by, isDescending } }),
    limit: Math.min(each.limit ?? limit, limit),
  }
  if (one === null) return { isOfAll: true, each: beside, one: null }
  // what stands beside each line can be added up too: the shares of the ten largest
  const own = beside === null ? cells : beside.columns.map(({ column, from }): Cell => (from.is === 'cell' ? cells[from.at]! : { column, part: partIn(column, askable), adds: isAdded(from, cells), isMixed: false, tax: taxIn(column, question), ...unitOf(column, question, beside.columns), mayAdd: () => undefined }))
  lines(one[0]!)
  return {
    isOfAll: each !== null || query.limit === null,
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
const titleOf = ({ as, expr }: AskedItem): string => as ?? (expr.kind === 'over' || expr.kind === 'call' ? `${expr.name} ${nameIn(expr)}`.trim() : 'value')
const nameIn = (expr: AskedExpr): string => everyPart(expr).flatMap((part) => (part.kind === 'name' ? [part.name] : []))[0] ?? ''

/** What stands around the brackets, with the names of what stands inside. */
function madeOfAll(expr: AskedExpr, names: Split['names'], isInside = false): LineFormula {
  const cell = (name: string, spot: Spot): LineFormula => {
    const at = names.findIndex((own) => own.includes(name.toLowerCase()))
    return at >= 0 ? { is: 'cell', at } : fail('unknown_field', `The SELECT inside has no column "${name}". It has ${names.flatMap(([first]) => first ?? []).join(', ') || 'none with a name'}. Give each one a name with AS.`, spot)
  }
  switch (expr.kind) {
    case 'number': return { is: 'number', value: expr.value }
    case 'minus': return { is: 'minus', of: madeOfAll(expr.of, names, isInside) }
    case 'math': return { is: 'math', op: expr.op, left: madeOfAll(expr.left, names, isInside), right: madeOfAll(expr.right, names, isInside) }
    case 'name': return isInside ? cell(expr.name, expr) : fail('not_allowed', `"${expr.name}" has another value in each line. Say what to make of them, such as avg(${expr.name}). When the lines themselves are wanted, ask the SELECT inside alone.`, expr)
    case 'call': {
      const [of, ...more] = expr.args
      if (expr.name === 'nullif' && more.length === 1 && isZero(more[0]!)) return madeOfAll(of!, names, isInside)
      if (isInside || !(expr.name === 'median' || Object.hasOwn(FUNCTIONS, expr.name))) return fail('not_allowed', `Around another SELECT stand sum, avg, min, max, median and count, with + - * / and round, and not "${expr.name}".`, expr)
      if (expr.only !== null) return fail('not_allowed', 'To take only some of the lines, put the condition into HAVING of the SELECT inside.', expr.only)
      const isOfLines = of === undefined || of.kind === 'all'
      if (more.length > 0 || (isOfLines && FUNCTIONS[expr.name] !== 'count')) return fail('wrong_arguments', `"${expr.name}" takes one column of the SELECT inside.`, expr)
      return { is: 'over', how: howOf({ name: expr.name, isDistinct: expr.isDistinct, of: isOfLines ? null : of, from: expr.from, to: expr.to }), of: isOfLines ? null : madeOfAll(of, names, true), by: [], upTo: null }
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
    default: return { kind: 'call', name: cells[formula.at]!.column.how ?? 'value', args: [], ...at }
  }
}
const everyFormula = (formula: LineFormula): LineFormula[] => [formula, ...(formula.is === 'math' ? [formula.left, formula.right] : 'of' in formula && formula.of !== null ? [formula.of] : []).flatMap(everyFormula)]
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
      case 'over': {
        const ofDay = one.upTo && cells[one.upTo.at]!.column
        if (ofDay && !NUMBERS.has(ofDay.kind) && !TIMES.has(ofDay.kind)) return fail('wrong_type', `The lines have no order by "${ofDay.title}" that means something for a sum. Take a time such as date_trunc('month', …), or a number.`, spot)
        if (one.of === null) return { kind: 'whole', unit: null, tax: null, measure: null }
        const made = madeOf(one.of)
        if (one.how === 'count' || one.how === 'count_different') return { kind: 'whole', unit: null, tax: null, measure: null }
        if (!NUMBERS.has(made.kind)) return (one.how === 'min' || one.how === 'max') && TIMES.has(made.kind) && one.of.is === 'cell' ? made : fail('wrong_type', `"${one.of.is === 'cell' ? cells[one.of.at]!.column.title : 'This'}" is no number, so there is no ${one.how === 'average' ? 'average' : one.how} of it.`, spot)
        if (one.how === 'sum' && !isAdded(one.of, cells)) {
          const its = everyFormula(one.of).flatMap((part) => (part.is === 'cell' && !cells[part.at]!.adds ? [cells[part.at]!.column.title] : []))[0] ?? 'This'
          return fail('not_allowed', `The lines of "${its}" cannot be added up: a share and an average are no sums, and who is counted once in each line can stand in several of them. For the whole, ask the same number without GROUP BY.`, spot)
        }
        if (one.how !== 'min' && one.how !== 'max') for (const part of everyFormula(one.of)) if (part.is === 'cell') cells[part.at]!.mayAdd(one.how === 'sum')
        if (isOpenUnit(made.measure) && !everyFormula(one.of).every((part) => part.is !== 'cell' || cells[part.at]!.measure?.holder == null || one.by.includes(cells[part.at]!.unitAt ?? -1))) return fail('wrong_unit', `Each line of "${made.measure.called}" has a unit of its own, and nobody adds up or compares kilograms and pieces. Choose one unit in WHERE, or take only the lines of one unit together: PARTITION BY the column that names it.`, spot)
        // all lines together are other rows than one of them: what was paid in May and the whole year without the tax do not differ by the tax alone
        const tax = made.tax && { ...made.tax, of: `${made.tax.of} ${JSON.stringify([one.by, one.upTo])}` }
        return { ...made, kind: one.how === 'average' || one.how === 'median' ? 'number' : made.kind, tax }
      }
      case 'math': {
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
    isPersonal: everyFormula(formula).some((part) => part.is === 'over' && (part.how === 'min' || part.how === 'max' || part.how === 'median')) && named.some(({ isPersonal }) => isPersonal),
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
  constructor(lines: number) { super(`This is worked out of all lines of the query, and there are more than ${lines.toLocaleString('en-US')} of them. Take a shorter time or larger groups, such as months in place of days.`) }
}
export interface WorkedOn { question: CheckedQuestion; rows: Array<Array<string | null>>; more: boolean; notes: string[] }

/** What comes out of the lines. `isCut`: the sources have more of them. Without `over` in the question the lines stay as they are. Throws `TooManyLines`. */
export function workOnLines(question: CheckedQuestion, lines: readonly AnswerLine[], isCut: boolean): WorkedOn {
  const { over, ...asked } = question
  if (over === undefined) return { question, rows: lines.map((line) => [...line]), more: isCut, notes: fromNothing(question, lines) }
  // (a source can give fewer lines at once than the query takes)
  if (isCut && (over.isOfAll || lines.length < asked.limit)) throw new TooManyLines(lines.length)
  const sameWeight = (made: readonly LineColumn[], madeOf: readonly LineColumn[] | null): string[] => (lines.length > 1 && isAverageOfRates(made.map(({ from }) => from), question, madeOf?.map(({ from }) => from) ?? null) ? [SAME_WEIGHT] : [])
  let now: WorkedOn = { question: asked, rows: lines.map((line) => [...line]), more: false, notes: [] }
  if (over.each) {
    const { columns, order, limit } = over.each
    const made = new Lines(now.rows, asked)
    const all = made.sorted(order)
    now = { question: { ...asked, columns: columns.map(({ column }) => column), ...(order.some(({ by }) => by.is !== 'cell') && { order: [] }) }, rows: all.slice(0, limit).map((at) => columns.map((one) => made.written(one, at, over.one !== null))), more: all.length > limit, notes: [] }
    now.notes = over.one ? [] : [...fromNothing(question, now.rows, columns), ...sameWeight(columns, null)]
  }
  if (over.one) {
    const made = new Lines(now.rows, now.question)
    now = {
      question: { ...asked, columns: over.one.map(({ column }) => column), keys: [], isGrouped: true, having: null, order: [] }, rows: [over.one.map((one) => made.written(one, 0))], more: false,
      notes: [`${OUT_OF_LINES} ${now.rows.length} ${now.rows.length === 1 ? 'line' : 'lines'}${keysOf(now.question)}.`, ...(now.rows.length > 1 ? sameWeight(over.one, over.each?.columns ?? null) : [])],
    }
  }
  return now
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

  constructor(lines: readonly AnswerLine[], { columns }: Pick<CheckedQuestion, 'columns'>) {
    this.lines = lines
    this.kinds = columns.map(({ kind }) => kind)
  }

  /** `isOnWay`: something is made of it once more, so it keeps its digits. */
  written({ column: { digits, unit }, from }: LineColumn, at: number, isOnWay = false): string | null {
    if (from.is === 'cell') return this.lines[at]![from.at] ?? null
    const found = this.any(from, at)
    if (found === null || typeof found === 'string') return found
    // more digits than somebody reads come from a division alone
    const text = textOf(round(found, digits ?? Math.max(isOnWay ? ON_WAY : /^[A-Z]{3}$/.test(unit ?? '') ? 2 : 4, found.digits < ON_WAY ? found.digits : 0)))
    return digits === null && text.includes('.') ? text.replace(/\.?0+$/, '') : text
  }
  /** A day stands there as it is written. */
  private any(formula: LineFormula, at: number): string | Exact | null {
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
  sorted(order: ReadonlyArray<{ by: LineFormula; isDescending: boolean }>): number[] {
    const all = [...this.lines.keys()]
    if (order.length === 0) return all
    const isText = ({ by }: { by: LineFormula }): boolean => by.is === 'cell' && !NUMBERS.has(this.kinds[by.at]!)
    const values = order.map((one) => all.map((at) => (one.by.is === 'cell' && isText(one) ? (this.lines[at]![one.by.at] ?? null) : this.value(one.by, at))))
    const compared = (a: string | Exact, b: string | Exact): number => (typeof a === 'string' || typeof b === 'string' ? (a < b ? -1 : a > b ? 1 : 0) : isAbove(a, b))
    return all.sort((a, b) => {
      for (const [at, { isDescending }] of order.entries()) {
        const [first, second] = [values[at]![a]!, values[at]![b]!]
        const found = first === null || second === null ? Number(first === null) - Number(second === null) : (isDescending ? -1 : 1) * compared(first, second)
        if (found !== 0) return found
      }
      return a - b
    })
  }
  /** What is empty counts nowhere, as in every database. */
  private madeOf({ how, of }: Extract<LineFormula, { is: 'over' }>, lines: readonly number[]): string | Exact | null {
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
      case 'median': {
        if (values.length === 0) return null
        const sorted = values.toSorted(isAbove), half = sorted.length >> 1
        return sorted.length % 2 === 1 ? sorted[half]! : divide(add(sorted[half - 1]!, sorted[half]!), wholeNumber(2))
      }
    }
  }
  /** Null: something of it is empty, or it is divided by zero. */
  value(formula: LineFormula, at: number): Exact | null {
    switch (formula.is) {
      case 'number': return parseExact(formula.value)
      case 'cell': { const cell = this.lines[at]?.[formula.at]; return cell == null ? null : parseExact(cell) }
      case 'minus': { const of = this.value(formula.of, at); return of && negate(of) }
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
const textOf = (value: Exact): string => (writeExact(value) as { text: string }).text
