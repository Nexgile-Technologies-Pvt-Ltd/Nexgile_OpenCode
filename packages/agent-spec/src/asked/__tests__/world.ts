import type { Expr } from '../../expr/index.ts'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import { askableOf, checkQuestion, type Askable, type CheckedQuestion, type QueryProblem } from '../index.ts'

export const TODAY = '2027-06-01'
export const FIGURES = fixture('figures')
export const TABLES = ['order', 'order-line', 'customer', 'product', 'invoice', 'complaint']
export const ASKABLE = askableOf(FIGURES, TABLES, TODAY)

export const asked = (text: string, askable: Askable = ASKABLE, today = TODAY, limit = 1000): CheckedQuestion => {
  const found = checkQuestion(text, askable, { today, limit })
  if (!found.ok) throw new Error(`${text}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return found.question
}
export const refused = (text: string, askable: Askable = ASKABLE, today = TODAY): QueryProblem[] => {
  const found = checkQuestion(text, askable, { today, limit: 1000 })
  return found.ok ? [] : found.problems
}
export const said = (text: string, askable: Askable = ASKABLE): string[] => refused(text, askable).map(({ code, message }) => `${code}: ${message}`)

/** A condition or a formula as somebody reads it: `(t0.region = "DE" and t0.net_amount > 5)`. */
export function read(expr: Expr | null): string {
  if (expr === null) return '-'
  switch (expr.kind) {
    case 'literal': return expr.type === 'text' ? JSON.stringify(expr.value) : String(expr.value)
    case 'reference': return expr.reference.root === 'row' ? expr.reference.path.join('.') : `person.${(expr.reference as { field: string }).field}`
    case 'not': return `not ${read(expr.of)}`
    case 'minus': return `-${read(expr.of)}`
    case 'compare':
    case 'math': return `(${read(expr.left)} ${expr.op} ${read(expr.right)})`
    case 'logic': return `(${read(expr.left)} ${expr.op} ${read(expr.right)})`
    case 'call': return `${expr.name}(${expr.args.map(read).join(', ')})`
    default: throw new Error('This never stands in a question.')
  }
}
