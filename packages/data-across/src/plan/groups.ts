/** Which tables one source is asked for together, and which condition it can look at itself. */
import type { CheckedQuestion } from '@nexgile/agent-spec/asked'
import type { Expr } from '@nexgile/agent-spec/expr'
import { columnsIn } from '@nexgile/agent-spec/meanings'
import { isAlone, type UsedTable } from './expand.ts'
import { everyOf, tableOf } from './trees.ts'

/** The tables that are asked with one question to one source. */
export interface Group {
  id: string
  connection: string
  /** The first one is the table by which the others are found. */
  tables: UsedTable[]
  /** The group with which it is put together. Null for the first one. */
  other: string | null
  /** A line stays when this group has no row for it. */
  isOptional: boolean
  /** Conditions that its source looks at. */
  where: Expr[]
  /** Conditions beside the keys that only hold between two groups. */
  only: Expr[]
}
export interface Grouped {
  groups: Group[]
  groupOf: ReadonlyMap<string, Group>
  /** What is left of the condition of the question. The last step looks at it. */
  where: Expr[]
}

/**
 * Two tables of one connection are put together there, when one is found by the other. JOIN and LEFT JOIN by equal columns can be done in any order, so the source may do its own ones first.
 * The part of a thing stays alone: it is there once, and what its source makes of it cannot be taken back (`isAlone`).
 */
export function groupsOf(tables: readonly UsedTable[], question: CheckedQuestion): Grouped {
  const groups: Group[] = []
  const groupOf = new Map<string, Group>()
  for (const table of tables) {
    const { on, as, isOptional } = table
    const before = on === null ? undefined : groupOf.get(on.other)!
    const isTogether = before !== undefined && on!.keys === null && ![table, ...before.tables].some(isAlone) && before.connection === table.table.connection
    if (isTogether) { before.tables.push(table); groupOf.set(as, before); continue }
    const group: Group = { id: `p${groups.length}`, connection: table.table.connection, tables: [table], other: before?.id ?? null, isOptional: on !== null && isOptional, where: [], only: [] }
    groups.push(group)
    groupOf.set(as, group)
  }

  const where: Expr[] = []
  const placesOf = (expr: Expr): Group[] => [...new Set(columnsIn(expr).map((path) => groupOf.get(tableOf(path))!))]
  /** A condition of the whole question. A source looks at it when its rows would go anyway: where a line stays without them, they would only look like nothing. */
  const place = (expr: Expr): void => {
    const [only, ...others] = placesOf(expr)
    if (only !== undefined && others.length === 0 && !only.isOptional) only.where.push(expr)
    else where.push(expr)
  }
  for (const group of groups) {
    group.where.push(...group.tables.flatMap(({ own }) => own))
    const [{ on }] = group.tables as [UsedTable]
    for (const expr of on?.only ?? []) {
      const places = placesOf(expr)
      // of its own rows alone: a row that does not fit is no partner, whatever becomes of the line
      if (places.length === 1 && places[0] === group) group.where.push(expr)
      else if (!group.isOptional) place(expr)
      else group.only.push(expr)
    }
  }
  for (const expr of everyOf(question.where)) place(expr)
  return { groups, groupOf, where }
}
