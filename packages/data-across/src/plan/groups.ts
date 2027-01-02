/** Which tables one source is asked for together, and which condition it can look at itself. */
import type { CheckedQuestion } from '@nexgile/agent-spec/asked'
import type { Expr } from '@nexgile/agent-spec/expr'
import { columnsIn } from '@nexgile/agent-spec/meanings'
import { isAlone, isChosen, type UsedTable } from './expand.ts'
import { everyOf, tableOf } from './trees.ts'

/** The tables that are asked with one question to one source. */
export interface Group {
  id: string
  connection: string
  /** The first one is the table by which the others are found. */
  tables: UsedTable[]
  /** The group with which it is put together. Null for the first one. */
  other: string | null
  /** A line stays when this group has no row for it. So it does too when it is meant to have none. */
  isOptional: boolean
  /** Its rows only say which lines count, and this is the place of the choice in the question. Null: they are in the lines. */
  choice: number | null
  /** The rows of this group have to have a partner there, or must not have one, and its own source can look at it. */
  chosen: Group[]
  isNot: boolean
  /** Conditions that its source looks at. */
  where: Expr[]
  /** A line has a row of it and of the group before it, or of neither. */
  isWith: boolean
  /** Conditions beside the keys that only hold between two groups. */
  only: Expr[]
}
export interface Grouped {
  groups: Group[]
  groupOf: ReadonlyMap<string, Group>
  /** What is left of the condition of the question. The last step looks at it. */
  where: Expr[]
  /** The same of each choice. */
  ofChoice: Expr[][]
}

/**
 * Two tables of one connection are put together there, when one is found by the other. JOIN and LEFT JOIN by equal columns can be done in any order, so the source may do its own ones first.
 * The part of a thing stays alone: it is there once, and what its source makes of it cannot be taken back (`isAlone`).
 * A choice goes down with the table to which it belongs when one source has all of it. `canChoose`: whether that source can do so.
 */
export function groupsOf(tables: readonly UsedTable[], question: CheckedQuestion, canChoose: (connection: string) => boolean): Grouped {
  const choices = question.chosen ?? []
  const all: Group[] = []
  const groupOf = new Map<string, Group>()
  /** What stands behind ON of a table that lies in a group, and names a table of another one. */
  const between: Array<{ expr: Expr; choice: number | null }> = []
  for (const table of tables) {
    const { on, as, isOptional } = table
    const before = on === null ? undefined : groupOf.get(on.other)!
    const isRoot = table.choice !== null && before !== undefined && before.choice !== table.choice
    const isInside = (expr: Expr): boolean => columnsIn(expr).every((path) => [table, ...(before?.tables ?? [])].some((one) => one.as === tableOf(path)))
    // with LEFT JOIN what stands behind ON decides about the partner, so its source has to know all of it
    const isTogether = before !== undefined && !isRoot && on!.keys === null && ![table, ...before.tables].some(isAlone) && before.connection === table.table.connection && (!isOptional || table.isWith || on!.only.every(isInside))
    if (isTogether) {
      const [inside, outside] = [on!.only.filter(isInside), on!.only.filter((expr) => !isInside(expr))]
      if (table.isWith && isOptional) before.only.push(...outside)
      else between.push(...outside.map((expr) => ({ expr, choice: table.choice })))
      before.tables.push({ ...table, ...(table.isWith && { isOptional: false }), on: { ...on!, only: inside } })
      groupOf.set(as, before)
      continue
    }
    const isNot = isRoot && choices[table.choice!]!.isNot
    const group: Group = { id: `p${all.length}`, connection: table.table.connection, tables: [table], other: before?.id ?? null, isOptional: on !== null && (isOptional || isNot), isWith: table.isWith === true && isOptional, where: [], only: [], choice: table.choice, chosen: [], isNot }
    all.push(group)
    groupOf.set(as, group)
  }
  const down = new Set<Group>()
  for (const at of choices.keys()) {
    const [own, ...others] = all.filter(({ choice }) => choice === at) as [Group, ...Group[]]
    const other = all.find(({ id }) => id === own.other)!
    const isOne = others.length === 0 && own.connection === other.connection && !other.isOptional && own.tables[0]!.on!.keys === null && ![...own.tables, ...other.tables].some(isAlone)
    if (isOne && canChoose(own.connection)) { other.chosen.push(own); down.add(own) }
  }
  const groups = all.filter((group) => !down.has(group))
  const ids = new Map(groups.map((group, at) => [group.id, `p${at}`]))
  for (const group of groups) Object.assign(group, { id: ids.get(group.id)!, other: group.other === null ? null : ids.get(group.other)! })

  const where: Expr[] = []
  const ofChoice = choices.map((): Expr[] => [])
  const placesOf = (expr: Expr): Group[] => [...new Set(columnsIn(expr).map((path) => groupOf.get(tableOf(path))!))]
  /** A condition of the whole question. A source looks at it when its rows would go anyway: where a line stays without them, they would only look like nothing. */
  const place = (expr: Expr, choice: number | null = null): void => {
    const [only, ...others] = placesOf(expr)
    // a row that is meant to have no partner looks at those that fit, and so their source can choose them
    if (only !== undefined && others.length === 0 && (!only.isOptional || only.isNot) && !isChosen(only.tables[0]!)) only.where.push(expr)
    else (choice === null ? where : ofChoice[choice]!).push(expr)
  }
  /** What stands behind ON of a group that is there with another one decides about both of them. */
  const firstOf = (group: Group): Group => (group.isWith ? firstOf(all.find(({ id }) => id === group.other)!) : group)
  const ofLink = (expr: Expr, choice: number | null): void => place(expr, placesOf(expr).some((one) => one.choice !== null) ? choice : null)
  for (const group of all) {
    group.where.push(...group.tables.flatMap(({ own }) => own))
    const [{ on }] = group.tables as [UsedTable]
    for (const expr of on?.only ?? []) {
      const places = placesOf(expr)
      // of its own rows alone: a row that does not fit is no partner, whatever becomes of the line
      if (places.length === 1 && places[0] === group && !isChosen(group.tables[0]!)) group.where.push(expr)
      else if (!group.isOptional) ofLink(expr, group.choice)
      else firstOf(group).only.push(expr)
    }
  }
  for (const { expr, choice } of between) ofLink(expr, choice)
  for (const expr of everyOf(question.where)) place(expr)
  for (const [at, one] of choices.entries()) for (const expr of everyOf(one.where)) place(expr, at)
  return { groups, groupOf, where, ofChoice }
}
