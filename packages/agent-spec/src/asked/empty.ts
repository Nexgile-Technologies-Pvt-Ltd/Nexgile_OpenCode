/**
 * `t.customer IS NULL OR NOT EXISTS (SELECT 1 FROM customer c WHERE c.number = t.customer)`: a row whose column is empty finds nothing in the other table, so the second half says it all, and OR
 * goes. Everybody writes the first half to be safe, and a choice by another table can only stand beside others with AND.
 */
import { partsOfAnd } from './outside.ts'
import type { AskedExpr } from './parse.ts'

type NamedColumn = Extract<AskedExpr, { kind: 'name' }>
const fold = (text: string): string => text.toLowerCase()

const partsOfOr = (expr: AskedExpr): AskedExpr[] => (expr.kind === 'logic' && expr.op === 'or' ? [...partsOfOr(expr.left), ...partsOfOr(expr.right)] : [expr])
/** The column that has to be empty: `x IS NULL`, `is_missing(x)`, `x = ''`. */
function emptyIn(expr: AskedExpr): NamedColumn | null {
  if (expr.kind === 'missing') return expr.of.kind === 'name' ? expr.of : null
  if (expr.kind === 'call' && expr.name === 'is_missing') return expr.args[0]?.kind === 'name' ? expr.args[0] : null
  if (expr.kind !== 'compare' || expr.op !== '=' || expr.left.kind !== 'name') return null
  return expr.right.kind === 'text' && expr.right.value.trim() === '' ? expr.left : null
}
/** The columns that have to be equal in the table inside, for it to have such a row: all of them stand there with AND. */
function neededBy(expr: AskedExpr): NamedColumn[] {
  if (expr.kind !== 'not' || expr.of.kind !== 'rows') return []
  const { of, query } = expr.of
  const pairs = query.where === null ? [] : partsOfAnd(query.where)
  return [...(of === null ? [] : [of]), ...pairs.flatMap((part) => (part.kind === 'compare' && part.op === '=' ? [part.left, part.right].filter((side) => side.kind === 'name') : []))]
}

export function withoutEmpty(expr: AskedExpr): AskedExpr {
  const parts = partsOfOr(expr)
  const none = parts.find((part) => part.kind === 'not' && part.of.kind === 'rows')
  if (parts.length < 2 || none === undefined) return expr
  const needed = neededBy(none)
  const isNeeded = (one: NamedColumn): boolean => needed.some(({ table, name }) => fold(name) === fold(one.name) && (table === null || one.table === null || fold(table) === fold(one.table)))
  return parts.every((part) => { const empty = part === none ? null : emptyIn(part); return part === none || (empty !== null && isNeeded(empty)) }) ? none : expr
}
