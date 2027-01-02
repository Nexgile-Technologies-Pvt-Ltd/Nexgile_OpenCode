/**
 * Conditions over the rows of a table: which rows a role sees, and which rows count for a number. They are written in the language of the
 * expressions, with the names of the columns as they are: `region == "DE" and sales_person == ${person.email}`.
 *
 * A database answers them and not this program, so only what every database can say is possible here, and two things are read as a database
 * reads them: a column that holds a time counts by its day, and a comparison with a column that is empty is never true, except for "!=".
 */
import { fixedRate, rateOf, ratesOfTable, withRates } from './rate.ts'
import { checkTree, isAboutRate, parseExpression, typeOfData, type CompareOp, type Expr, type ExprField, type ExprProblem, type ExprType, type ExprTypes } from '../expr/index.ts'
import type { BusinessObject, ObjectField } from '../schema/objects.ts'
import type { ColumnRight } from '../schema/questions.ts'
import { withoutKind, wrongKind } from './working-days.ts'

export type Columns = Readonly<Record<string, ObjectField>>
export type AskedTable = Pick<BusinessObject, 'fields'>

/** What a condition may use beside comparisons, `and`, `or`, `not` and `+ - * /`. */
export const ROW_FUNCTIONS = ['one_of', 'is_missing', 'starts_with', 'contains', 'today', 'days_between', 'minutes_between', 'working_days_between'] as const
/** Those of a number alone: which days are working days says a word of the map, and who sees which rows never hangs on it. */
const OF_NUMBERS: ReadonlySet<string> = new Set(['working_days_between'])
/** How each of them is written over rows, where a column has a bare name and holds no list. */
export const ROW_HELP: Readonly<Record<(typeof ROW_FUNCTIONS)[number], { usage: string; help: string }>> = {
  one_of: { usage: 'one_of(column, "a", "b")', help: 'The value is one of these.' },
  is_missing: { usage: 'is_missing(column)', help: 'The column is empty in this row.' },
  starts_with: { usage: 'starts_with(column, "text")', help: 'The text begins with this one.' },
  contains: { usage: 'contains(column, "text")', help: 'The text holds this one somewhere.' },
  today: { usage: 'today()', help: 'The day on which the question is asked.' },
  days_between: { usage: 'days_between(start, end)', help: 'How many days lie between two days. It is less than 0 when the second one is earlier.' },
  minutes_between: { usage: 'minutes_between(start, end)', help: 'How many minutes lie between two times. Hours are minutes_between(start, end) / 60.' },
  working_days_between: { usage: 'working_days_between(start, end)', help: 'How many working days the end is after the start: from Friday to Monday it is 1. Which days are working days, a word of the map says. Without one they are Monday to Friday. Only in a number.' },
}

/** What agents may do with a column. What nobody has said is not allowed. */
export const rightsOf = (field: Pick<ObjectField, 'agents_may'> | undefined): readonly ColumnRight[] => (Array.isArray(field?.agents_may) ? field.agents_may : [])
export const isNever = (field: Pick<ObjectField, 'agents_may'> | undefined): boolean => rightsOf(field).length === 0
/** Nothing of it can stand in an answer, also where tables may be brought together by it. */
export const isKept = (field: Pick<ObjectField, 'agents_may'> | undefined): boolean => rightsOf(field).every((right) => right === 'join')

/** The type of a column in a condition. A time counts by its day, because nobody asks for the turnover since half past nine. */
function columnType(field: ObjectField, currency: string | undefined, columns: Columns, fixed: ReadonlyMap<string, string>): ExprField {
  const type = typeOfData(field)
  const rate = rateOf(field, columns)
  if (rate !== null) return { type: { kind: 'decimal', rate: fixedRate(rate, fixed) } }
  if (type.kind === 'time') return { type: { kind: 'date', ofTime: true } }
  if (type.kind === 'money' && type.currency === null && currency !== undefined) return { type: { kind: 'money', currency } }
  return { type }
}

/** The columns of a table as types. `fixed`: columns that have one value in every row that counts, such as the one of the currency. */
export function rowTypes(columns: Columns, fixed: ReadonlyMap<string, string> = new Map()): ExprType {
  return {
    kind: 'object',
    fields: Object.fromEntries(Object.entries(columns).map(([name, field]) => [name, columnType(field, field.type === 'string' && field.currency_field !== undefined ? fixed.get(field.currency_field) : undefined, columns, fixed)])),
  }
}

const PERSON: ExprType = { kind: 'object', fields: { id: { type: { kind: 'text' } }, email: { type: { kind: 'text' } } } }

export interface CheckedRows {
  /** Null when there is an error. */
  expr: Expr | null
  /** The columns that it names, each once. */
  columns: string[]
  errors: ExprProblem[]
  warnings: ExprProblem[]
}

export interface RowsOptions {
  /** `${person.email}` is known: where it stands which rows a role sees. */
  person?: boolean
  fixed?: ReadonlyMap<string, string>
  /** It belongs to a number of the company, which may count working days. */
  isNumber?: boolean
}

/** Every part of an expression, from the outside to the inside. */
export function* partsOf(expr: Expr): Generator<Expr> {
  yield expr
  switch (expr.kind) {
    case 'not':
    case 'minus': return yield* partsOf(expr.of)
    case 'compare':
    case 'math':
    case 'logic':
      yield* partsOf(expr.left)
      return yield* partsOf(expr.right)
    case 'call': for (const arg of expr.args) yield* partsOf(arg)
  }
}

/** The name of a column, when the expression is nothing else. */
export const columnOf = (expr: Expr | undefined): string | null => (expr?.kind === 'reference' && expr.reference.root === 'row' ? expr.reference.path[0]! : null)
export const columnsIn = (expr: Expr): string[] => [...new Set([...partsOf(expr)].flatMap((part) => columnOf(part) ?? []))]

/** Checks the tree of a condition over the rows of this table. `text`: the whole text in which it stands. */
export function checkRowsTree(expr: Expr, text: string, table: AskedTable, { person = false, fixed, isNumber = false }: RowsOptions = {}): CheckedRows {
  // currency == "EUR" and amount > 100: the first part says in which currency the second one counts
  const types: ExprTypes = { row: rowTypes(table.fields, new Map([...(fixed ?? []), ...fixedIn([expr])])), ...(person && { person: PERSON }) }
  const { errors, warnings } = checkTree(withoutKind(expr), text, types, { result: 'boolean' })
  const found = [...errors.map((problem) => inWordsOfRows(problem, expr, table.fields)), ...notInADatabase(expr, isNumber), ...wrongKind(expr), ...nothingInIt(expr), ...severalIn(expr, table.fields), ...personalValues(expr, table.fields)]
  // whether a column can be empty is no question for a database
  return { expr: found.length === 0 ? expr : null, columns: columnsIn(expr), errors: found, warnings: warnings.filter(({ code }) => code !== 'may_be_missing') }
}

export function checkRows(text: string, table: AskedTable, options: RowsOptions = {}): CheckedRows {
  const parsed = parseExpression(text, { inRows: true })
  if (parsed.ok) { const checked = checkRowsTree(parsed.expr, text, table, options); return { ...checked, expr: checked.expr && withRates(checked.expr, ratesOfTable(table.fields)) } }
  return { expr: null, columns: [], errors: [parsed.problem], warnings: [] }
}

/** The language helps with `decimal(…)`, which no database has here. The table says what a column holds. */
export function inWordsOfRows(problem: ExprProblem, expr: Expr, columns: Columns): ExprProblem {
  const { code, message, from, to } = problem
  const inside = [...partsOf(expr)].filter((part) => part.from >= from && part.to <= to).flatMap((part) => columnOf(part) ?? [])
  if (code === 'wrong_currency' && !isAboutRate(problem)) {
    const amount = inside.find((name) => currencyOf(columns, name) !== undefined)
    if (amount !== undefined) return { ...problem, message: `The amounts in "${amount}" are in the currency that "${currencyOf(columns, amount)}" names in each row. Say which one is meant: ${currencyOf(columns, amount)} == "EUR" and … .` }
  }
  if (message.startsWith('is_missing asks')) return { ...problem, message: 'is_missing asks about one column: is_missing(shipped_day).' }
  // no database here reads a day out of a text
  if (message.includes('parse_date(')) return { ...problem, message: message.replace(/ Read it first: parse_date\(.*\)\.$/, ' Write a date without quotes: 2027-03-31.') }
  if (!message.includes('decimal(')) return problem
  const text = inside.find((name) => Object.hasOwn(columns, name) && columns[name]!.type === 'string')
  return { ...problem, message: `${message.replace(/[^.]*decimal\(…\)[^.]*\./, '').trim()} ${text === undefined ? 'Write numbers without quotes.' : `When "${text}" holds numbers, its table says so with "format: decimal".`}`.trim() }
}
/** The column that holds the currency of this amount. */
export const currencyOf = (columns: Columns, name: string): string | undefined => {
  const field = Object.hasOwn(columns, name) ? columns[name] : undefined
  return field?.type === 'string' ? field.currency_field : undefined
}

function notInADatabase(expr: Expr, isNumber: boolean): ExprProblem[] {
  const possible = ROW_FUNCTIONS.filter((name) => isNumber || !OF_NUMBERS.has(name))
  const list = possible.join(', ')
  return [...partsOf(expr)].flatMap((part): ExprProblem[] => {
    if (part.kind !== 'call' || (possible as readonly string[]).includes(part.name)) return []
    const isAggregate = AGGREGATES.has(part.name)
    return [{ code: 'not_allowed', message: isAggregate ? `"${part.name}" goes through many rows, and a condition looks at one of them.` : `"${part.name}" is not possible in a condition over rows. There are ${list}.`, from: part.from, to: part.to }]
  })
}
/** What nobody has filled in is an empty text in one system and no value at all in the other, so there is one way to ask for both. */
function nothingInIt(expr: Expr): ExprProblem[] {
  return [...partsOf(expr)].flatMap((part): ExprProblem[] => {
    const sides = part.kind === 'compare' ? [part.left, part.right] : part.kind === 'call' && part.name === 'one_of' ? part.args : []
    const blank = sides.find((side) => side.kind === 'literal' && side.type === 'text' && side.value.trim() === '')
    if (!blank) return []
    const name = sides.map(columnOf).find((one) => one !== null) ?? 'state'
    return [{ code: 'not_allowed', message: `A text without a letter is nothing, and an empty column fits no comparison. Ask is_missing(${name}), or not is_missing(${name}).`, from: blank.from, to: blank.to }]
  })
}

/** A list or a group in one row can be compared in few systems, and in each one in another way. */
function severalIn(expr: Expr, columns: Columns): ExprProblem[] {
  return [...partsOf(expr)].flatMap((part): ExprProblem[] => {
    const name = columnOf(part)
    const type = name !== null && Object.hasOwn(columns, name) ? columns[name]!.type : undefined
    return type === 'array' || type === 'object' ? [{ code: 'not_allowed', message: `"${name}" holds several values in one row, and a condition compares one. Let the database give what you need in a column of its own.`, from: part.from, to: part.to }] : []
  })
}

/** The functions of a formula, for a message. */
const AGGREGATES: ReadonlySet<string> = new Set(['sum', 'average', 'median', 'percentile', 'count', 'count_different'])

/**
 * A condition is read by everybody who reads the package. So a column with personal data is compared with the person who asks, or asked
 * whether it is empty, and never with a value that is written out.
 */
function personalValues(expr: Expr, columns: Columns): ExprProblem[] {
  const isPersonal = (part: Expr) => { const name = columnOf(part); return name !== null && Object.hasOwn(columns, name) && columns[name]!.personal === true }
  return [...partsOf(expr)].flatMap((part): ExprProblem[] => {
    const sides = part.kind === 'compare' ? [part.left, part.right] : part.kind === 'call' && part.name !== 'is_missing' ? part.args : []
    const personal = sides.find(isPersonal)
    if (!personal || !sides.some((side) => side.kind === 'literal')) return []
    return [{ code: 'not_allowed', message: `"${columnOf(personal)}" says something about a person, and its value would stand here for everybody who reads the package. Compare it with \${person.email} or \${person.id}, or ask is_missing(${columnOf(personal)}).`, from: part.from, to: part.to }]
  })
}

/** What holds in every row that fits: the parts that are joined by "and". */
export const allOf = (expr: Expr): Expr[] => (expr.kind === 'logic' && expr.op === 'and' ? [...allOf(expr.left), ...allOf(expr.right)] : [expr])

/** The columns that have one fixed text in every row for which these conditions hold: `currency == "EUR"`. */
export function fixedIn(conditions: readonly (Expr | null | undefined)[]): Map<string, string> {
  const fixed = new Map<string, string>()
  for (const condition of conditions) {
    for (const part of condition ? allOf(condition) : []) {
      if (part.kind !== 'compare' || part.op !== ('==' satisfies CompareOp)) continue
      const name = columnOf(part.left) ?? columnOf(part.right)
      const text = [part.left, part.right].find((side) => side.kind === 'literal' && side.type === 'text')
      if (name !== null && text?.kind === 'literal' && typeof text.value === 'string') fixed.set(name, text.value)
    }
  }
  return fixed
}
