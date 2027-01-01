/** The fields that a formula or a condition names, and the same formula with other names for them (GRF-2). Everything else in it stays as somebody has written it. */
import { type Expr, parseExpression, writeReference } from '@nexgile/agent-spec/expr'

function* fieldsIn(expr: Expr): Generator<{ from: number; to: number; path: readonly string[] }> {
  switch (expr.kind) {
    case 'literal': return
    case 'reference':
      if (expr.reference.root === 'row') yield { from: expr.from, to: expr.to, path: expr.reference.path }
      return
    case 'not':
    case 'minus': return yield* fieldsIn(expr.of)
    case 'call':
      for (const arg of expr.args) yield* fieldsIn(arg)
      return
    default:
      yield* fieldsIn(expr.left)
      yield* fieldsIn(expr.right)
  }
}

/** Null: nobody can read it. */
function read(text: string): { from: number; to: number; path: readonly string[] }[] | null {
  const parsed = parseExpression(text, { inRows: true })
  return parsed.ok ? [...fieldsIn(parsed.expr)] : null
}

export const fieldsOfFormula = (text: string): string[] | null => { const found = read(text); return found && [...new Set(found.flatMap(({ path }) => path.slice(0, 1)))] }

export function withOtherNames(text: string, nameOf: (field: string) => string): string | null {
  const found = read(text)
  if (found === null) return null
  let next = text
  for (const { from, to, path: [first = '', ...rest] } of found.toSorted((a, b) => b.from - a.from)) {
    const name = nameOf(first)
    if (name !== first) next = next.slice(0, from) + writeReference({ root: 'row', path: [name, ...rest] }) + next.slice(to)
  }
  return next
}
