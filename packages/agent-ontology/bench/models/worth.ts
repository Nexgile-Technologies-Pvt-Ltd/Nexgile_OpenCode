/**
 * What a number of the map gives over the rows of the made-up shop, worked out here and not by a database. It follows the rules of docs/agents/questions.md:
 * an empty column fits no comparison but `!=`, a text without a letter is none, a time counts by its day, and the sum of no rows is 0.
 */
import { parseExpression, type Expr } from '@nexgile/agent-spec/expr'
import { TODAY, type Row } from './rows.ts'

type Value = string | number | boolean | null
export interface NumberOfMap { formula: string; where?: string }

const DAY = 86_400_000
/** An amount is a text here, as a database gives it. */
const isNumeric = (value: Value): boolean => typeof value === 'number' || (typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value))
const isMoment = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d\d-\d\d \d\d:/.test(value)

function valueIn(expr: Expr, row: Row, columnOf: (field: string) => string): Value {
  const of = (part: Expr) => valueIn(part, row, columnOf)
  switch (expr.kind) {
    case 'literal': return expr.type === 'whole' || expr.type === 'decimal' ? Number(expr.value) : expr.type === 'boolean' ? String(expr.value) === 'true' : String(expr.value)
    case 'reference': {
      if (expr.reference.root !== 'row') throw new Error(`a name of "${expr.reference.root}"`)
      const name = columnOf(String(expr.reference.path[0]))
      if (!Object.hasOwn(row, name)) throw new Error(`no column "${name}"`)
      const value = row[name]!
      return typeof value === 'string' && value.trim() === '' ? null : isMoment(value) ? value.slice(0, 10) : value
    }
    case 'minus': { const value = of(expr.of); return value === null ? null : -Number(value) }
    case 'math': {
      const [left, right] = [of(expr.left), of(expr.right)]
      if (left === null || right === null) return null
      const [a, b] = [Number(left), Number(right)]
      return expr.op === '+' ? a + b : expr.op === '-' ? a - b : expr.op === '*' ? a * b : b === 0 ? null : a / b
    }
    case 'not': return of(expr.of) !== true
    case 'logic': return expr.op === 'and' ? of(expr.left) === true && of(expr.right) === true : of(expr.left) === true || of(expr.right) === true
    case 'compare': {
      const [left, right] = [of(expr.left), of(expr.right)]
      if (left === null || right === null) return expr.op === '!='
      const [a, b] = isNumeric(left) && isNumeric(right) ? [Number(left), Number(right)] : [left, right]
      return { '==': a === b, '!=': a !== b, '<': a < b, '<=': a <= b, '>': a > b, '>=': a >= b }[expr.op]
    }
    case 'call': {
      const args = expr.args.map(of)
      const [first] = args
      switch (expr.name) {
        case 'is_missing': return first === null
        case 'today': return TODAY
        case 'one_of': return first !== null && args.slice(1).includes(first!)
        case 'starts_with': return first !== null && String(first).startsWith(String(args[1]))
        case 'contains': return first !== null && String(first).includes(String(args[1]))
        case 'days_between': return first === null || args[1] === null ? null : (Date.parse(String(args[1])) - Date.parse(String(first))) / DAY
      }
      throw new Error(`no function "${expr.name}"`)
    }
  }
}

/** Null: there is no number. `columnOf`: the column of a field of the object. */
export function worthOf({ formula, where }: NumberOfMap, all: readonly Row[], columnOf: (field: string) => string = (field) => field): number | null {
  const read = (text: string): Expr => { const parsed = parseExpression(text, { inRows: true }); if (!parsed.ok) throw new Error(`${text}: ${parsed.problem.message}`); return parsed.expr }
  const rule = where === undefined ? null : read(where)
  const rows = rule ? all.filter((row) => valueIn(rule, row, columnOf) === true) : all
  const outside = (expr: Expr): number | null => {
    switch (expr.kind) {
      case 'literal': return Number(expr.value)
      case 'minus': { const value = outside(expr.of); return value === null ? null : -value }
      case 'math': {
        const [a, b] = [outside(expr.left), outside(expr.right)]
        if (a === null || b === null) return null
        return expr.op === '+' ? a + b : expr.op === '-' ? a - b : expr.op === '*' ? a * b : b === 0 ? null : a / b
      }
      case 'call': {
        const place = expr.name === 'median' ? 0.5 : expr.name === 'percentile' ? outside(expr.args[1]!)! : null
        const condition = expr.args[expr.name === 'count' ? 0 : expr.name === 'percentile' ? 2 : 1]
        const fitting = condition ? rows.filter((row) => valueIn(condition, row, columnOf) === true) : rows
        if (expr.name === 'count') return fitting.length
        const values = fitting.map((row) => valueIn(expr.args[0]!, row, columnOf)).filter((value) => value !== null)
        if (expr.name === 'count_different') return new Set(values).size
        const numbers = values.map(Number)
        const sum = numbers.reduce((before, value) => before + value, 0)
        if (place !== null) {
          if (numbers.length === 0) return null
          const inOrder = numbers.sort((a, b) => a - b)
          const at = place * (inOrder.length - 1)
          const [low, high] = [inOrder[Math.floor(at)]!, inOrder[Math.ceil(at)]!]
          return low + (high - low) * (at - Math.floor(at))
        }
        switch (expr.name) {
          case 'sum': return sum
          case 'average': return numbers.length === 0 ? null : sum / numbers.length
          case 'min': return numbers.length === 0 ? null : Math.min(...numbers)
          case 'max': return numbers.length === 0 ? null : Math.max(...numbers)
        }
      }
    }
    throw new Error(`no formula: ${expr.kind}`)
  }
  return outside(read(formula))
}
