/** About how many rows a part gives. It only decides who is asked first, and never what the answer is. */
import type { Expr } from '@nexgile/agent-spec/expr'
import { columnOf } from '@nexgile/agent-spec/meanings'
import type { Group } from './groups.ts'
import { everyOf, fieldOf } from './trees.ts'

export interface Size {
  /** Null: nobody knows. */
  rows: number | null
  /** So many it has at least: nothing in the question or in the rights of the person chooses among its rows. Null: something does, or nobody knows. */
  surely: number | null
}

/** Which share of the rows is left when those of another table choose among them. */
const CHOSEN = 0.5
/** Which share of the rows a condition lets through, by its form alone. */
function share(expr: Expr): number {
  switch (expr.kind) {
    case 'logic': return expr.op === 'and' ? share(expr.left) * share(expr.right) : Math.min(1, share(expr.left) + share(expr.right))
    case 'not': return Math.max(0.1, 1 - share(expr.of))
    case 'compare': return expr.op === '==' ? 0.1 : expr.op === '!=' ? 0.9 : 0.4
    case 'call': return expr.name === 'is_missing' ? 0.1 : 0.2
    default: return 0.5
  }
}

export function sizeOf({ tables, where, chosen }: Group, rowsOf: (object: string) => number | null): Size {
  const counts = tables.map(({ table }) => rowsOf(table.id))
  if (counts.some((count) => count === null)) return { rows: null, surely: null }
  const most = Math.max(...(counts as number[]))
  const [{ as, table }] = tables as [Group['tables'][number]]
  const isOneRow = (expr: Expr): boolean => expr.kind === 'compare' && expr.op === '==' && [expr.left, expr.right].some((side) => table.key.length === 1 && columnOf(side) === `${as}.${table.key[0]!}`)
  const conditions = [...where, ...tables.flatMap(({ table }) => everyOf(table.seen.where)), ...tables.flatMap(({ on }) => on?.only ?? [])]
  if (tables.length === 1 && where.some(isOneRow)) return { rows: 1, surely: null }
  const rows = Math.max(1, Math.round(conditions.reduce((left, expr) => left * share(expr), most) * CHOSEN ** chosen.length))
  return { rows: most === 0 ? 0 : rows, surely: conditions.length + chosen.length === 0 && tables.length === 1 ? most : null }
}

/** `6.2 million`, `80,000` */
export function about(rows: number): string {
  if (rows >= 1_000_000) return `${(rows / 1_000_000).toFixed(rows >= 10_000_000 ? 0 : 1).replace(/\.0$/, '')} million`
  const digits = rows >= 1_000 ? 1_000 : 1
  return (Math.round(rows / digits) * digits).toLocaleString('en-US')
}
export const dayOf = ({ tables }: Group): string | null => {
  for (const { table } of tables) for (const [name, field] of Object.entries(table.fields)) if (field.type === 'string' && (field.format === 'date' || field.format === 'date-time')) return field.title ?? fieldOf(`.${name}`)
  return null
}
