/**
 * The formula of a number: `sum(net_amount)`, `count(shipped_day <= promised_day) / count()`. What stands inside a function is worked out for
 * each row, and what stands outside is one value. So a column alone, without a function around it, is a mistake.
 */
import { checkTree, closest, parseExpression, type Expr, type ExprField, type ExprProblem, type ExprType, type RateType } from '../expr/index.ts'
import type { PackageNumber } from '../schema/numbers.ts'
import type { ObjectField } from '../schema/objects.ts'
import { isPlace, partsOfPlace, withPlaces, wrongShare } from './middle.ts'
import { taxOfField, taxOfTree, type TaxSaid } from './tax.ts'
import { madeTwice, sayMadeTwice } from './kept.ts'
import type { SaidDays } from '../working-days/index.ts'
import { withoutKind, withWorkingDays, wrongKind } from './working-days.ts'
import { changedInRow, rateOf, ratesOfTable, withRates } from './rate.ts'
import { isMoneyField, unitOfField, unitOfNumber, type UnitOf } from './units.ts'
import { checkRowsTree, checkRows, columnOf, columnsIn, currencyOf, fixedIn, inWordsOfRows, isNever, partsOf, rightsOf, rowTypes, type AskedTable, type Columns } from './rows.ts'

export const NUMBER_FUNCTIONS = ['sum', 'average', 'median', 'percentile', 'min', 'max', 'count', 'count_different'] as const
export type NumberFunction = (typeof NUMBER_FUNCTIONS)[number]
/** How each of them is written and what it gives, for a message and for whoever writes one. */
export const NUMBER_HELP: Readonly<Record<NumberFunction, { usage: string; help: string }>> = {
  sum: { usage: 'sum(amount) or sum(amount, condition)', help: 'All values of the rows added up. Of no row it is 0.' },
  average: { usage: 'average(amount) or average(amount, condition)', help: 'The sum divided by the number of rows that have a value.' },
  median: { usage: 'median(value) or median(value, condition)', help: 'The one in the middle: half of the rows have less, and half have more. A few that are very large change nothing in it.' },
  percentile: { usage: 'percentile(value, 0.9) or percentile(value, 0.9, condition)', help: 'The value below which this share of the rows lies: how long nine of ten wait at most.' },
  min: { usage: 'min(value) or min(value, condition)', help: 'The smallest value.' },
  max: { usage: 'max(value) or max(value, condition)', help: 'The largest value.' },
  count: { usage: 'count() for all rows, or count(condition)', help: 'How many rows there are, or how many fit a condition.' },
  count_different: { usage: 'count_different(column) or count_different(column, condition)', help: 'How many different values a column has. An empty one does not count.' },
}
/** Why a number of several tables has none of them. */
export const NOT_OF_SEVERAL = 'What lies in several tables or sources is put together of their answers, and no median comes out of the medians of each.'
/** What can be worked out for each row beside + - * /: how long something took. */
const IN_EACH_ROW: ReadonlySet<string> = new Set(['days_between', 'minutes_between', 'working_days_between', 'today'])
const isFunction = (name: string): name is NumberFunction => (NUMBER_FUNCTIONS as readonly string[]).includes(name)

export interface CheckedFormula {
  /** Null when there is an error. */
  expr: Expr | null
  /** What it gives. Null when a mistake hides it. */
  type: ExprType | null
  columns: string[]
  errors: ExprProblem[]
  warnings: ExprProblem[]
}

export interface FormulaOptions {
  /** What `fixedIn` gives for the conditions that always hold. */
  fixed?: ReadonlyMap<string, string>
  /** What another number of the map gives that stands in the formula by its name. Null: there is none, or it has a mistake and `say` has said so. Left out: a formula has no names of numbers. */
  numbers?: (name: string, at: Expr, say: (code: ExprProblem['code'], message: string, at: Expr) => null) => ExprType | null
  /** The table with other types for what is added up than for what is compared: amounts that are changed into one currency later. */
  added?: AskedTable
}

class Formula {
  readonly errors: ExprProblem[] = []
  readonly warnings: ExprProblem[] = []
  /** The value of each function, as a column of one row that has them all. */
  private readonly values: Record<string, ExprField> = {}
  private readonly text: string
  private readonly table: AskedTable
  private readonly added: AskedTable
  private readonly fixed: ReadonlyMap<string, string>
  private readonly numbers: FormulaOptions['numbers']

  constructor(text: string, table: AskedTable, { fixed = new Map(), numbers, added = table }: FormulaOptions) {
    this.text = text
    this.table = table
    this.added = added
    this.fixed = fixed
    this.numbers = numbers
  }

  private say(code: ExprProblem['code'], message: string, { from, to }: Expr): null {
    this.errors.push({ code, message, from, to })
    return null
  }

  /** The formula with one value in the place of each function, so that the language itself checks what stands between them. */
  check(expr: Expr): ExprType | null {
    const outer = this.outside(expr)
    if (!outer || this.errors.length > 0) return null
    const { type, errors } = checkTree(outer, this.text, { row: { kind: 'object', fields: this.values } }, { result: ['whole', 'decimal', 'money'] })
    this.errors.push(...errors)
    return type
  }

  private outside(expr: Expr): Expr | null {
    switch (expr.kind) {
      case 'literal': return expr.type === 'whole' || expr.type === 'decimal' ? expr : this.say('wrong_type', 'A formula is made of numbers.', expr)
      case 'minus': {
        const of = this.outside(expr.of)
        return of && { ...expr, of }
      }
      case 'math': {
        const [left, right] = [this.outside(expr.left), this.outside(expr.right)]
        return left && right && { ...expr, left, right }
      }
      case 'reference': {
        const name = columnOf(expr)
        if (name !== null && this.numbers !== undefined) {
          const type = this.numbers(name, expr, (code, message, at) => this.say(code, message, at))
          return type && this.valueOf(type, expr)
        }
        return this.say('not_allowed', name === null ? 'The person who asks changes which rows count, and never how a number is worked out.' : `"${name}" has another value in each row. Say what to make of them, such as sum(${name}) or count_different(${name}).`, expr)
      }
      case 'call': return this.call(expr)
      default: return this.say('not_allowed', 'A formula gives one number. Put a condition inside a function: count(condition).', expr)
    }
  }

  private call(expr: Extract<Expr, { kind: 'call' }>): Expr | null {
    const { name, args } = expr
    if (!isFunction(name)) {
      const near = closest(name, NUMBER_FUNCTIONS)
      return this.say('unknown_function', `"${name}" is no function of a formula. ${near ? `Did you mean ${near}?` : `There are ${NUMBER_FUNCTIONS.join(', ')}.`}`, expr)
    }
    const [value, condition, more] = name === 'count' ? [undefined, args[0], args[1]] : partsOfPlace(expr)
    if (more !== undefined || (name !== 'count' && value === undefined)) return this.say('wrong_arguments', `Write ${NUMBER_HELP[name].usage}.`, expr)
    const ofShare = wrongShare(expr)
    if (ofShare !== null) { this.errors.push(ofShare); return null }
    if (isPlace(name) && this.numbers !== undefined) return this.say('not_allowed', `"${name}" goes over the rows of one table. ${NOT_OF_SEVERAL} Name the table that has the value with "object", in place of "thing".`, expr)
    if (condition) {
      const column = columnOf(condition)
      if (name === 'count' && column !== null && Object.hasOwn(this.table.fields, column) && this.table.fields[column]!.type !== 'boolean') return this.say('wrong_arguments', `"${column}" is no condition. Write count() for all rows, count(not is_missing(${column})) for those that have one, or count_different(${column}) for its different values.`, condition)
      const checked = checkRowsTree(condition, this.text, this.table, { fixed: this.fixed, isNumber: true })
      this.errors.push(...checked.errors)
      this.warnings.push(...checked.warnings)
    }
    const type = name === 'count' || !value ? { kind: 'whole' as const } : this.inEachRow(name, value, condition)
    return type && this.valueOf(type, expr)
  }

  /** The place of one value in the formula. */
  private valueOf(type: ExprType, { from, to }: Expr): Expr {
    const key = String(Object.keys(this.values).length)
    this.values[key] = { type }
    return { kind: 'reference', reference: { root: 'row', path: [key] }, from, to }
  }

  /** What a function other than `count` gives, or null when it cannot be worked out. */
  private inEachRow(name: Exclude<NumberFunction, 'count'>, value: Expr, condition: Expr | undefined): ExprType | null {
    const { fields } = this.added
    const inner = [...partsOf(value)].find((part) => part.kind === 'call' && !IN_EACH_ROW.has(part.name))
    if (inner?.kind === 'call') return this.say('not_allowed', isFunction(inner.name) ? `"${inner.name}" stands inside "${name}", and each of them goes through all rows. Write them side by side.` : `"${inner.name}" is not possible inside "${name}". Only + - * /, days_between, working_days_between and minutes_between are.`, inner)
    const never = columnsIn(value).find((column) => Object.hasOwn(fields, column) && isNever(fields[column]))
    if (never !== undefined) return this.say('not_allowed', `Agents may never use "${never}", so no number is made of it. Say in its table what they may do ("agents_may"), or take another column.`, value)
    // sum(net_amount, currency == "EUR") fixes the currency for this function alone
    const fixed = new Map([...this.fixed, ...fixedIn([condition])])
    const { type, errors, warnings } = checkTree(withoutKind(value), this.text, { row: rowTypes(fields, fixed) })
    this.errors.push(...wrongKind(value), ...errors.map((problem) => inWordsOfRows(problem, value, fields)))
    this.warnings.push(...warnings.filter(({ code }) => code !== 'may_be_missing'))
    if (!type || errors.length > 0) return null
    const column = columnOf(value)
    const rate = type.kind === 'decimal' ? type.rate : undefined
    if (rate !== undefined && name !== 'count_different') return this.ofRate(name, rate, value, fields)
    if (name === 'count_different') return column === null ? this.say('wrong_arguments', `Write ${NUMBER_HELP[name].usage}. Different values are counted of one column.`, value) : type.kind === 'list' || type.kind === 'object' ? this.say('wrong_type', `"${column}" holds several values in one row, so nobody can say how many are different.`, value) : { kind: 'whole' }
    if (name === 'min' || name === 'max') return type.kind === 'whole' || type.kind === 'decimal' || type.kind === 'money' ? this.inOneCurrency(type, value, fields) : this.say('wrong_type', `A number comes out of a formula, and "${name}" of ${column === null ? 'this' : `"${column}"`} is none.`, value)
    if (type.kind !== 'whole' && type.kind !== 'decimal' && type.kind !== 'money') return this.say('wrong_type', `${column === null ? 'This' : `"${column}"`} is no number, so it cannot be added up.`, value)
    const rights = column === null ? null : rightsOf(fields[column])
    // whoever may see each price may see the average price, although a sum of prices means nothing
    if (rights !== null && !rights.includes('add_up') && name !== 'sum' && !rights.includes('show')) return this.say('not_allowed', `There is no ${name} of "${column}": its table says neither "show" nor "add_up" for it. Take another column, or add one of them.`, value)
    if (rights !== null && !rights.includes('add_up') && name === 'sum') return this.say('not_allowed', `"${column}" may not be added up: its table does not say "add_up" for it. A price of one piece or the number of an order has no sum. ${rights.includes('show') ? `Write average(${column}), take` : 'Take'} another column, or add "add_up" when a sum of it means something.`, value)
    const one = this.inOneCurrency(type, value, fields)
    return one && name !== 'sum' && one.kind === 'whole' ? { kind: 'decimal' } : one
  }

  /** The average rate of one currency is a rate still. Pieces times a rate are an amount that nobody has called one. */
  private ofRate(name: Exclude<NumberFunction, 'count' | 'count_different'>, rate: RateType, value: Expr, fields: Columns): ExprType | null {
    const columns = columnsIn(value)
    const isRate = (one: string): boolean => rateOf(fields[one]!, fields) !== null
    if (!columns.every(isRate)) {
      // 12 kg times a rate is nothing that has a name
      if (columns.some((one) => { const unit = unitOfField(fields[one]!, one); return unit !== null && (unit.unit !== null || unit.holder !== null) })) return { kind: 'decimal' }
      return this.inOneCurrency({ kind: 'money', currency: rate.to.currency, ...(rate.to.holder !== null && { currencyField: rate.to.holder }) }, value, fields)
    }
    const open = [rate.from, rate.to].find(({ currency }) => currency === null)
    if (open === undefined) return name === 'sum' ? this.say('not_allowed', `"${columns[0]}" is a rate, and a sum of rates says nothing. Take the amount with it: sum(amount * ${columns[0]}).`, value) : { kind: 'decimal', rate }
    return this.say('wrong_currency', `"${columns[0]}" is the rate of the currency that "${open.holder}" names in each row, and two currencies have no ${name === 'average' || isPlace(name) ? name : 'one'} in common. An amount is taken with the rate of its own row, inside of the sum: sum(amount ${open === rate.from ? '*' : '/'} ${columns[0]}). Or let only one currency count: ${open.holder} == "USD" in "where".`, value)
  }

  private inOneCurrency(type: ExprType, value: Expr, fields: Columns): ExprType | null {
    if (type.kind !== 'money' || type.currency !== null) return type
    const changed = type.currencyField !== undefined && !columnsIn(value).some((name) => currencyOf(fields, name) === type.currencyField) ? type.currencyField : undefined
    const amount = columnsIn(value).find((name) => currencyOf(fields, name) !== undefined)
    const holder = changed ?? (amount === undefined ? undefined : currencyOf(fields, amount))
    if (changed !== undefined) return this.say('wrong_currency', `With its rate this is in the currency that "${changed}" names in each row, and two currencies cannot be added up. Let only one count: ${changed} == "EUR" in "where".`, value)
    const inRow = amount === undefined ? null : changedInRow(amount, fields)
    if (inRow !== null) return this.say('wrong_currency', `The amounts in "${amount}" are in the currency that "${holder}" names in each row, and two currencies cannot be added up. "${inRow.rate}" holds the exchange rate of each row: write ${inRow.formula}, and it is in ${inRow.currency}. Or let only one currency count: ${holder} == "EUR" in "where".`, value)
    // a formula over one table can neither choose by another one nor change these amounts
    if (this.numbers === undefined && holder?.includes('.')) return this.say('wrong_currency', `The amounts in "${amount}" are in the currency that "${holder}" names, and that stands in another table. Make a number over a thing of it, with "thing" in place of "object", and name a table of rates with "rates".`, value)
    return this.say('wrong_currency', `The amounts in "${amount}" are in the currency that "${holder}" names in each row, and two currencies cannot be added up. Let only one count: ${holder} == "EUR" in "where"${this.numbers === undefined ? '' : ', or name a table of rates with "rates", and each amount is changed before'}.`, value)
  }
}

/** Checks a formula over the rows of a table. `fixed`: what `fixedIn` gives for the conditions that always hold. */
export function checkFormula(text: string, table: AskedTable, fixed: ReadonlyMap<string, string> = new Map()): CheckedFormula {
  const parsed = parseExpression(text, { inRows: true })
  return parsed.ok ? checkFormulaTree(parsed.expr, text, table, { fixed }) : { expr: null, type: null, columns: [], errors: [parsed.problem], warnings: [] }
}

/** The same for a tree that is there already. `text`: the one in which it stands. */
export function checkFormulaTree(expr: Expr, text: string, table: AskedTable, options: FormulaOptions = {}): CheckedFormula {
  const formula = new Formula(text, table, options)
  const type = formula.check(expr)
  const isGood = formula.errors.length === 0 && type !== null
  return { expr: isGood ? withPlaces(expr) : null, type: isGood ? type : null, columns: columnsIn(expr), errors: formula.errors, warnings: formula.warnings }
}

export interface NumberProblem extends ExprProblem {
  /** The field of the entry. */
  path: string[]
  severity: 'error' | 'warning'
  /** The id of another number whose mistake this is. Whoever reads the whole package is told there. */
  because?: string
}

export interface CheckedNumber {
  /** Null when there is an error. */
  formula: Expr | null
  where: Expr | null
  /** Only the rows of the known answer, beside its days. */
  knownWhere: Expr | null
  /** The currency in which it comes out, when it is money. */
  currency: string | null
  /** Whether the tax is in it: as its file says, or as its fields do. Null: nobody has said it, or it is no amount. */
  tax: TaxSaid | null
  /** In what it is counted, as its fields say. Null: none of them says it, or it is an amount of money. */
  measure: UnitOf | null
  columns: string[]
  /** The words that say by which working days it counts, when it counts them. Null among them: nobody has said it, and they are Monday to Friday. */
  days: Array<SaidDays | null>
  problems: NumberProblem[]
}

const TAX_WORDS: Readonly<Record<TaxSaid, string>> = { included: 'with the tax in it', excluded: 'without the tax', alone: 'the tax alone' }
/** What a number says of the tax, held against what its formula gives. An amount whose currency nobody has said can have tax in it, and a count or a number of days cannot. */
export function wrongTax({ tax: said, unit }: Pick<PackageNumber, 'tax' | 'unit'>, made: TaxSaid | null, type: ExprType | null): string | null {
  if (said === undefined) return null
  if (type?.kind !== 'money' && (type?.kind !== 'decimal' || (unit !== undefined && !/^[A-Z]{3}$/.test(unit)))) return 'This number is no amount of money, so there is no tax in it. Take "tax" out.'
  return made === null || made === said ? null : `What its formula gives is ${TAX_WORDS[made]}, and "tax" says "${said}". Write ${made}, or repair the formula.`
}

/** A unit that this column has in some row, for an example. */
export const unitLike = (field: ObjectField | undefined): string => String((field?.type === 'string' ? (field.enum?.[0] ?? field.examples?.[0]) : undefined) ?? 'kg')

/**
 * Checks a number against the table over which it is worked out. `said`: what the words of the map say of working days. Without it `working_days_between` stays in the trees as it is written, and no
 * source works it out.
 */
export function checkNumber(number: Pick<PackageNumber, 'formula' | 'where' | 'unit' | 'day' | 'known' | 'tax'> & Partial<Pick<PackageNumber, 'title'>>, table: AskedTable, said?: readonly SaidDays[]): CheckedNumber {
  const problems: NumberProblem[] = []
  const add = (path: string[], { errors, warnings }: { errors: readonly ExprProblem[]; warnings: readonly ExprProblem[] }) =>
    problems.push(...errors.map((one) => ({ ...one, path, severity: 'error' as const })), ...warnings.map((one) => ({ ...one, path, severity: 'warning' as const })))
  const wrong = (path: string[], code: ExprProblem['code'], message: string) => add(path, { errors: [{ code, message, from: 0, to: 0 }], warnings: [] })

  const parsed = number.where === undefined ? null : parseExpression(number.where, { inRows: true })
  const fixed = fixedIn([parsed?.ok ? parsed.expr : null])
  const where = number.where === undefined ? null : checkRows(number.where, table, { fixed, isNumber: true })
  if (where) add(['where'], where)
  const formula = checkFormula(number.formula, table, fixed)
  add(['formula'], formula)
  const currency = formula.type?.kind === 'money' ? formula.type.currency : null
  if (currency !== null && number.unit !== undefined && number.unit !== currency) wrong(['unit'], 'wrong_currency', `This number comes out in ${currency}, and "unit" says "${number.unit}". Nothing is converted. Write ${currency}, or take "unit" out.`)
  const ofFields = formula.expr === null ? null : taxOfTree(formula.expr, ([name]) => (Object.hasOwn(table.fields, name!) ? taxOfField(table.fields[name!]!, '', table.fields[name!]!.title ?? name!) : null))
  for (const { message, from, to, isWarning } of ofFields?.problems ?? []) problems.push({ path: ['formula'], code: 'wrong_tax', message, from, to, severity: isWarning ? 'warning' : 'error' })
  const ofSaid = formula.type === null ? null : wrongTax(number, ofFields?.tax?.tax ?? null, formula.type)
  if (ofSaid !== null) wrong(['tax'], 'wrong_tax', ofSaid)
  const inUnits = formula.expr === null ? null : unitOfNumber({ formula: formula.expr, where: where?.expr ?? null, fixed, unit: number.unit, called: number.title ?? 'This number' },
    ([name]) => { const field = Object.hasOwn(table.fields, name!) ? table.fields[name!]! : null; return field && { unit: unitOfField(field, field.title ?? name!), isMoney: isMoneyField(field) } },
    (holder) => (holder.includes('.') ? null : unitLike(table.fields[holder])))
  for (const { isWarning, ...problem } of inUnits?.problems ?? []) problems.push({ ...problem, code: 'wrong_unit', severity: isWarning ? 'warning' : 'error' })
  for (const [path, expr] of [[['formula'], formula.expr], [['where'], where?.expr ?? null]] as const) {
    for (const one of expr === null ? [] : madeTwice(expr, ([name]) => (Object.hasOwn(table.fields, name!) ? { field: table.fields[name!]!, name: name! } : null))) problems.push({ path: [...path], code: 'made_twice', message: sayMadeTwice(one), from: one.from, to: one.to, severity: 'error' })
  }

  const { day, known } = number
  if (day !== undefined) {
    const field = Object.hasOwn(table.fields, day) ? table.fields[day] : undefined
    if (!field) {
      const near = closest(day, Object.keys(table.fields))
      wrong(['day'], 'unknown_field', `This table has no column "${day}".${near ? ` Did you mean "${near}"?` : ''}`)
    } else if (field.type !== 'string' || (field.format !== 'date' && field.format !== 'date-time')) wrong(['day'], 'wrong_type', `"${day}" holds no day and no time. Name a column with "format: date" or "format: date-time".`)
    else if (isNever(field)) wrong(['day'], 'not_allowed', `Agents may never use "${day}", so nobody could ask for a day of it.`)
  }
  const knownWhere = known?.where === undefined ? null : checkRows(known.where, table, { fixed, isNumber: true })
  if (knownWhere) add(['known', 'where'], knownWhere)
  const days = new Set<SaidDays | null>()
  const inDays = (path: string[], expr: Expr | null): Expr | null => {
    if (expr === null || said === undefined) return expr
    const counted = withWorkingDays(expr, said)
    add(path, { errors: counted.problems, warnings: [] })
    for (const one of counted.by) days.add(one)
    return counted.problems.length > 0 ? null : counted.expr
  }
  const made = inDays(['formula'], formula.expr && withRates(formula.expr, ratesOfTable(table.fields)))
  const [rows, knownRows] = [inDays(['where'], where?.expr ?? null), inDays(['known', 'where'], knownWhere?.expr ?? null)]
  return {
    formula: made, where: rows, knownWhere: knownRows, days: [...days], currency, tax: number.tax ?? ofFields?.tax?.tax ?? null, measure: inUnits?.unit ?? null,
    columns: [...new Set([...formula.columns, ...(where?.columns ?? []), ...(knownWhere?.columns ?? []), ...[made, rows, knownRows].flatMap((expr) => (expr ? columnsIn(expr) : [])), ...(day === undefined ? [] : [day])])],
    problems,
  }
}
