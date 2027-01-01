/** DRF-5 (#2450): the conditions of a number one by one, and the same number with one of them more, less or otherwise. What else stands in it stays as somebody has written it. */
import { type CompareOp, type Expr, parseExpression } from '@nexgile/agent-spec/expr'

export interface Term {
  text: string
  expr: Expr
}
const cut = (text: string, { from, to }: Pick<Expr, 'from' | 'to'>): string => text.slice(from, to)
const sameText = (text: string): string => text.replace(/\s+/g, ' ').trim()
export const isSameTerm = (a: string, b: string): boolean => sameText(a) === sameText(b)

/** What has to hold at the same time. None: there is no condition. Null: nobody can read it. */
export function termsOf(where: unknown): Term[] | null {
  if (where === undefined) return []
  if (typeof where !== 'string') return null
  const parsed = parseExpression(where, { inRows: true, ofTables: true })
  if (!parsed.ok) return null
  const terms: Term[] = []
  const walk = (expr: Expr): void => {
    if (expr.kind === 'logic' && expr.op === 'and') { walk(expr.left); walk(expr.right) }
    else terms.push({ expr, text: expr.kind === 'logic' ? `(${cut(where, expr)})` : cut(where, expr) })
  }
  walk(parsed.expr)
  return terms
}
/** Null: no condition is left. */
export const joined = (terms: readonly string[]): string | null => (terms.length === 0 ? null : terms.join(' and '))

/** Every part of an expression, the outer one first. */
export function* partsOfExpr(expr: Expr): Generator<Expr> {
  yield expr
  if (expr.kind === 'not' || expr.kind === 'minus') yield* partsOfExpr(expr.of)
  else if (expr.kind === 'compare' || expr.kind === 'math' || expr.kind === 'logic') { yield* partsOfExpr(expr.left); yield* partsOfExpr(expr.right) }
  else if (expr.kind === 'call') for (const arg of expr.args) yield* partsOfExpr(arg)
}
/** `invoice.paid_on`. Null: it is no field. */
export const nameIn = (expr: Expr): string | null => (expr.kind === 'reference' && expr.reference.root === 'row' ? expr.reference.path.join('.') : null)

/** With the value itself or without it, and the other side. */
const OTHERWISE: Readonly<Record<CompareOp, readonly CompareOp[]>> = { '==': ['!='], '!=': ['=='], '<': ['<=', '>='], '<=': ['<', '>'], '>': ['>=', '<='], '>=': ['>', '<'] }
export interface Turned {
  text: string
  /** What of it is new, for whoever holds it against the words of a person. */
  about: string[]
}
/** The same text with one comparison, one value or one `not` otherwise. `valuesOf`: other values that a field can have, as they are written in a condition. */
export function turned(text: string, expr: Expr, valuesOf: (field: string) => readonly string[]): Turned[] {
  const found: Turned[] = []
  const put = ({ from, to }: Pick<Expr, 'from' | 'to'>, other: string, about: string[]): void => void found.push({ text: text.slice(0, from) + other + text.slice(to), about })
  for (const part of partsOfExpr(expr)) {
    if (part.kind === 'compare') {
      const field = nameIn(part.left)
      const between = { from: part.left.to, to: part.right.from }
      for (const op of OTHERWISE[part.op]) put(between, text.slice(between.from, between.to).replace(part.op, op), field === null ? [] : [field])
      if (field === null || part.right.kind !== 'literal') continue
      const now = cut(text, part.right)
      for (const value of valuesOf(field)) if (value !== now) put(part.right, value, [field, value])
    }
    else if (part.kind === 'not') put(part, cut(text, part.of), [...partsOfExpr(part.of)].flatMap((one) => nameIn(one) ?? []))
    else if (part.kind === 'call' && part.name === 'is_missing' && !isUnderNot(expr, part)) put(part, `not ${cut(text, part)}`, part.args.flatMap((one) => nameIn(one) ?? []))
  }
  return found
}
const isUnderNot = (expr: Expr, part: Expr): boolean => [...partsOfExpr(expr)].some((one) => one.kind === 'not' && one.of === part)
