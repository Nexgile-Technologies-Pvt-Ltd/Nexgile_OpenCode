/** A cell of a decision table as a condition: `{ more: "500.00" }` for the input `amount` is `${input.amount} > 500.00`. */
import type { DataSchema } from '../schema/data.ts'
import type { Cell, Range } from '../schema/rules.ts'
import { dateProblem, decimalProblem, momentProblem } from '../schema/values.ts'
import { checkExpression, checkTree, sayType, typeOfData } from '../expr/index.ts'
import type { CheckedExpression, Expr, ExprCheck, ExprProblem, ExprType, ExprTypes } from '../expr/index.ts'

export interface CellCheck {
  condition: CheckedExpression | null
  errors: ExprProblem[]
  warnings: ExprProblem[]
  /** The values that are surely there where the cell fits, and where it does not. */
  known: ExprCheck['known']
}

class CellError extends Error {}

const nowhere = { from: 0, to: 0 }
const RANGE_SIGNS = [['at_least', '>='], ['more', '>'], ['at_most', '<='], ['less', '<']] as const
const HAS_ORDER: ReadonlySet<ExprType['kind']> = new Set(['whole', 'decimal', 'money', 'date', 'time'])

/** The value of a cell as a literal of the type that the input has. */
function literal(value: string | number | boolean, type: ExprType): Expr {
  const wrong = (hint: string): never => {
    throw new CellError(`This input is ${sayType(type)}. ${hint}`)
  }
  // `amount: "< 500.00"`, as people write it in a sheet
  const range = typeof value === 'string' && HAS_ORDER.has(type.kind) ? /^\s*([<>]=?)\s*([^\s<>=]+)\s*$/.exec(value) : null
  if (range) wrong(`Write { ${RANGE_SIGNS.find(([, sign]) => sign === range[1])![0]}: ${type.kind === 'whole' ? range[2] : `"${range[2]}"`} }.`)
  switch (type.kind) {
    case 'text': return typeof value === 'string' ? { kind: 'literal', type: 'text', value: value.normalize('NFC'), ...nowhere } : wrong(`Put the value in quotes: "${value}".`)
    case 'boolean': return typeof value === 'boolean' ? { kind: 'literal', type: 'boolean', value, ...nowhere } : wrong('Write true or false, without quotes.')
    case 'whole': return typeof value === 'number' ? { kind: 'literal', type: 'whole', value: String(value), ...nowhere } : wrong('Write a whole number, without quotes.')
    case 'decimal':
    case 'money': {
      const problem = typeof value === 'string' ? decimalProblem(value) : typeof value === 'number' ? null : 'Write a number, for example "5000.00".'
      return problem ? wrong(problem) : { kind: 'literal', type: 'decimal', value: String(value), ...nowhere }
    }
    case 'date':
    case 'time': {
      const problem = typeof value !== 'string' ? 'Write it in quotes.' : type.kind === 'date' ? dateProblem(value) : momentProblem(value)
      return problem ? wrong(problem) : { kind: 'literal', type: type.kind, value: value as string, ...nowhere }
    }
    default: return wrong('Only { expr: "..." } can ask about it, for example with contains(…).')
  }
}

function treeOf(name: string, cell: Exclude<Cell, { expr: string }>, type: ExprType): Expr {
  const input: Expr = { kind: 'reference', reference: { root: 'input', path: [name] }, ...nowhere }
  if (Array.isArray(cell)) return { kind: 'call', name: 'one_of', args: [input, ...cell.map((one) => literal(one, type))], ...nowhere }
  if (typeof cell !== 'object') return { kind: 'compare', op: '==', left: input, right: literal(cell, type), ...nowhere }
  const range = cell as Range
  return RANGE_SIGNS.flatMap(([word, op]): Expr[] => (range[word] === undefined ? [] : [{ kind: 'compare', op, left: input, right: literal(range[word], type), ...nowhere }]))
    .reduce((left, right) => ({ kind: 'logic', op: 'and', left, right, ...nowhere }))
}

const isExpression = (cell: Cell): cell is { expr: string } => typeof cell === 'object' && !Array.isArray(cell) && 'expr' in cell

/** Checks one cell. `types` are those of the rule: its input. */
export function checkCell(name: string, cell: Cell, schema: DataSchema, types: ExprTypes): CellCheck {
  if (isExpression(cell)) {
    const { expression, errors, warnings, known } = checkExpression(cell.expr, types, { result: 'boolean' })
    return { condition: expression, errors, warnings, known }
  }
  try {
    const { expression, errors, warnings, known } = checkTree(treeOf(name, cell, typeOfData(schema)), sayCell(cell), types, { result: 'boolean' })
    const message = `The input "${name}" may be missing, and then the rule stops with an error. Name it under "required" of the input, or ask with { expr: "not is_missing(\${input.${name}}) and …" }.`
    return { condition: expression, errors, warnings: warnings.map((warning) => (warning.code === 'may_be_missing' ? { ...warning, message } : warning)), known }
  } catch (error) {
    if (error instanceof CellError) return { condition: null, errors: [{ code: 'wrong_type', message: error.message, ...nowhere }], warnings: [], known: { whenTrue: new Set(), whenFalse: new Set() } }
    throw error
  }
}

const RANGE_WORDS = [['more', 'more than'], ['at_least', 'at least'], ['less', 'less than'], ['at_most', 'at most']] as const

/** The cell in words: `more than 500.00 and at most 5000.00`. */
export function sayCell(cell: Cell): string {
  if (isExpression(cell)) return cell.expr
  if (Array.isArray(cell)) return cell.map(String).join(', ')
  if (typeof cell !== 'object') return String(cell)
  return RANGE_WORDS.flatMap(([word, said]) => ((cell as Range)[word] === undefined ? [] : [`${said} ${(cell as Range)[word]}`])).join(' and ')
}

/** The conditions of a row in words, for a sentence: `amount is more than 4999.99 and less than 5000.00, and country is DE`. */
export function sayWhen(when: Readonly<Record<string, Cell>>): string {
  const said = Object.entries(when).map(([name, cell]) => (isExpression(cell) ? cell.expr : `${name} is ${Array.isArray(cell) && cell.length > 1 ? `one of ${sayCell(cell)}` : sayCell(cell)}`))
  return said.length < 2 ? said.join('') : `${said.slice(0, -1).join(', ')}, and ${said.at(-1)}`
}
