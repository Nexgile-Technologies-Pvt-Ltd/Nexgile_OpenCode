/**
 * What a number of the map names, as it is written: fields, fields with the name of a table in front of them, and other numbers. Nothing is looked up, so a
 * list of who uses what, and a formula that gets other names, need no map for it.
 */
import { parseExpression } from '../../expr/parse.ts'
import type { Expr } from '../../expr/tree.ts'
import type { PackageNumber } from '../../schema/numbers.ts'
import { partsOf } from '../rows.ts'

export interface NameAt {
  /** `net_amount`, `invoice.net_amount`, `freight_cost` */
  name: string
  from: number
  to: number
  /** Outside of `sum( )` and the others, a name is another number. */
  isNumber: boolean
}

function* namesIn(expr: Expr, isNumber: boolean, longest: number): Generator<NameAt> {
  switch (expr.kind) {
    case 'literal': return
    case 'reference':
      if (expr.reference.root === 'row') yield { name: expr.reference.path.slice(0, longest).join('.'), from: expr.from, to: expr.to, isNumber }
      return
    case 'not':
    case 'minus': return yield* namesIn(expr.of, isNumber, longest)
    case 'call':
      for (const arg of expr.args) yield* namesIn(arg, false, longest)
      return
    default:
      yield* namesIn(expr.left, isNumber, longest)
      yield* namesIn(expr.right, isNumber, longest)
  }
}

/** `over: 'thing'`: the text belongs to a number over a thing, so that the name of a table can stand in front of a field. Null: nobody can read it. */
export function namesInText(text: string, { over, isFormula }: { over: 'object' | 'thing'; isFormula: boolean }): NameAt[] | null {
  const parsed = parseExpression(text, { inRows: true, ofTables: over === 'thing' })
  return parsed.ok ? [...namesIn(parsed.expr, over === 'thing' && isFormula, over === 'thing' ? 2 : 1)] : null
}

/** Of the formula, the condition and the rows of the known answer. What nobody can read names nothing. `calls`: `sum` and the others that the formula has. */
export function namesInNumber(number: Pick<PackageNumber, 'thing' | 'formula' | 'where' | 'known'>): { fields: string[]; numbers: string[]; calls: string[] } {
  const over = number.thing === undefined ? 'object' : 'thing'
  const all = [[number.formula, true], [number.where, false], [number.known?.where, false]] as const
  const found = all.flatMap(([text, isFormula]) => (text === undefined ? [] : (namesInText(text, { over, isFormula }) ?? [])))
  const of = (isNumber: boolean): string[] => [...new Set(found.filter((one) => one.isNumber === isNumber).map(({ name }) => name))]
  const formula = parseExpression(number.formula, { inRows: true, ofTables: over === 'thing' })
  return { fields: of(false), numbers: of(true), calls: formula.ok ? [...new Set([...partsOf(formula.expr)].flatMap((one) => (one.kind === 'call' ? [one.name] : [])))] : [] }
}

/** A name in a formula is an id with "_" in place of "-": `freight_cost` is the number `freight-cost`. */
export const idOfName = (name: string): string => name.replaceAll('_', '-')
export const nameOfId = (id: string): string => id.replaceAll('-', '_')
