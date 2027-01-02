/** Reading the parts of a formula or of a condition, as the numbers of a model need it (DRF-2). */
import { parseExpression, type Expr } from '@nexgile/agent-spec/expr'

/** `pupil.is_guest`. Null: it is no column alone. */
export const columnIn = (expr: Expr): string | null => (expr.kind === 'reference' && expr.reference.root === 'row' ? expr.reference.path.join('.') : null)

export function* everyPart(expr: Expr): Generator<Expr> {
  yield expr
  if (expr.kind === 'not' || expr.kind === 'minus') yield* everyPart(expr.of)
  else if (expr.kind === 'call') for (const one of expr.args) yield* everyPart(one)
  else if ('left' in expr) { yield* everyPart(expr.left); yield* everyPart(expr.right) }
}
/** What nobody can read has no parts, and says why later. */
const NOTHING: Expr = { kind: 'literal', type: 'boolean', value: true, from: 0, to: 0 }
export function parsed(text: string): Expr { const read = text === '' ? null : parseExpression(text, { inRows: true, ofTables: true }); return read?.ok ? read.expr : NOTHING }
/** `a and b and c` as its parts, each as it is written. Null: it is something else. */
export function conditionsIn(text: string): string[] | null {
  const read = parseExpression(text, { inRows: true, ofTables: true })
  if (!read.ok) return null
  const parts = (expr: Expr): Expr[] => (expr.kind === 'logic' && expr.op === 'and' ? [...parts(expr.left), ...parts(expr.right)] : [expr])
  return parts(read.expr).map(({ from, to }) => text.slice(from, to))
}
