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
  /** So many of its rows fit, and only those can give a key. Somebody has counted them. Null: nobody has. */
  fits: number | null
  /** So many rows its largest table has, with those that do not fit. Null: nobody knows. */
  of: number | null
}
/** So many rows take a source longer than one question in vain. */
const MANY = 500_000
/** What lets through more than this share of the rows is not about a few of them. */
export const FEW = 0.2
/**
 * A name fits one row of a million and "is in Germany" a quarter of them, and both read the same here. So of very many rows a condition that can be about a few is tried: the others wait for its keys,
 * and are asked for everything only when there are too many. `rows`: about so many fit, and nobody has counted them.
 */
export const canBeFew = (rows: number | null, of: number | null): boolean => rows !== null && of !== null && of > MANY && rows <= of * FEW

/** Which share of the rows is left when those of another table choose among them. */
const CHOSEN = 0.5
/** Which share of the rows a condition lets through, by its form alone. `known`: where more than its form is known. */
function share(expr: Expr, known: (expr: Expr) => number | null): number {
  const sure = known(expr)
  if (sure !== null) return sure
  switch (expr.kind) {
    case 'logic': return expr.op === 'and' ? share(expr.left, known) * share(expr.right, known) : Math.min(1, share(expr.left, known) + share(expr.right, known))
    case 'not': return Math.max(0.1, 1 - share(expr.of, known))
    case 'compare': return expr.op === '==' ? 0.1 : expr.op === '!=' ? 0.9 : 0.4
    case 'call': return expr.name === 'is_missing' ? 0.1 : 0.2
    default: return 0.5
  }
}

export function sizeOf({ tables, where, chosen }: Group, rowsOf: (object: string) => number | null, counted?: ReadonlyMap<string, number>): Size {
  const fits = (tables.length === 1 && chosen.length === 0 ? counted?.get(tables[0]!.table.id) : undefined) ?? null
  const counts = tables.map(({ table }) => rowsOf(table.id))
  if (counts.some((count) => count === null)) return { rows: null, surely: null, fits, of: null }
  const most = Math.max(...(counts as number[]))
  /** With the number of one customer there is one of them, and of its orders as many as a customer has. With the numbers of three there are three. */
  const byKey = (expr: Expr): number | null => {
    const [sides, values] = expr.kind === 'compare' && expr.op === '==' ? [[expr.left, expr.right], 1] : expr.kind === 'call' && expr.name === 'one_of' ? [expr.args.slice(0, 1), expr.args.length - 1] : [[], 0]
    const at = tables.findIndex(({ as, table: { key } }) => key.length === 1 && sides.some((side) => columnOf(side) === `${as}.${key[0]!}`))
    return at < 0 ? null : Math.min(1, values / Math.max(1, counts[at]!))
  }
  const conditions = [...where, ...tables.flatMap(({ table }) => everyOf(table.seen.where)), ...tables.flatMap(({ on }) => on?.only ?? [])]
  const rows = Math.max(1, Math.round(conditions.reduce((left, expr) => left * share(expr, byKey), most) * CHOSEN ** chosen.length))
  return { rows: most === 0 ? 0 : rows, surely: conditions.length + chosen.length === 0 && tables.length === 1 ? most : null, fits, of: most }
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
