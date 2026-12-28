/**
 * What a question would read, by what the database plans for it, before it runs (DAT-5). A warehouse says it in one number. PostgreSQL, MySQL and MariaDB
 * say how they would go through their tables, and here it becomes bytes. It is what they expect and no measurement, so the limit of time holds beside it.
 */
import type { TableName } from '@nexgile/agent-ontology/from-sql'

/** The most that a question which a model asks may read, and the tables behind the short names in its text. */
export interface Allowed {
  mostBytes: number
  tables: ReadonlyMap<string, TableName>
}

export interface PostgresPlan {
  'Node Type': string
  'Parent Relationship'?: string
  Schema?: string
  'Relation Name'?: string
  'Startup Cost': number
  'Total Cost': number
  'Plan Rows': number
  'Plan Width': number
  Plans?: PostgresPlan[]
}
export interface PostgresSizes {
  /** The bytes of a table, by `nameOf`. */
  tables: ReadonlyMap<string, number>
  blockBytes: number
  /** What the planner takes for one page that it looks for (`random_page_cost`). */
  pageCost: number
}
export const nameOf = (schema: string, name: string): string => JSON.stringify([schema, name])

/** Steps that give a row as soon as they have one, so whoever stops early reads only a part. The others go through everything first. */
const ROW_BY_ROW = new Set(['Append', 'Gather', 'Gather Merge', 'Group', 'Hash Join', 'Limit', 'Merge Append', 'Merge Join', 'Nested Loop', 'Result', 'Subquery Scan', 'Unique', 'WindowAgg'])

export function tablesIn(plan: PostgresPlan): TableName[] {
  const { Schema: schema, 'Relation Name': name, Plans: plans = [] } = plan
  return [...(schema !== undefined && name !== undefined ? [{ schema, name }] : []), ...plans.flatMap(tablesIn)]
}

/** `share`: the part of it that somebody waits for. `times`: how often it runs. */
export function postgresBytes(plan: PostgresPlan, sizes: PostgresSizes, share = 1, times = 1): number {
  const { 'Node Type': type, Plans: plans = [] } = plan
  if (plan['Relation Name'] !== undefined) {
    const all = sizes.tables.get(nameOf(plan.Schema ?? '', plan['Relation Name'])) ?? plan['Plan Rows'] * plan['Plan Width']
    // every page of the table, or as many as the planner pays for
    const once = type.endsWith('Seq Scan') || type === 'Sample Scan' ? all : Math.min(all, (plan['Total Cost'] / sizes.pageCost) * sizes.blockBytes)
    return once * share * times
  }
  const [outer] = plans
  let below = ROW_BY_ROW.has(type) ? share : 1
  if (type === 'Limit' && outer) {
    const [first, whole] = [outer['Startup Cost'], outer['Total Cost']]
    if (whole > first) below = Math.min(1, share * ((plan['Total Cost'] - first) / (whole - first)))
  }
  return plans.reduce((sum, child) => {
    const isInner = child['Parent Relationship'] === 'Inner'
    // what it keeps of an earlier time is not read again
    const again = type === 'Nested Loop' && isInner && outer && child['Node Type'] !== 'Materialize' ? Math.max(1, outer['Plan Rows'] * below) : 1
    return sum + postgresBytes(child, sizes, isInner ? 1 : below, times * again)
  }, 0)
}

/** One line of `explain` of MySQL or MariaDB: a table in the order in which it is gone through. */
export interface MysqlStep {
  /** Steps with the same number are one join. */
  id: number | null
  /** The short name of the table in the query. */
  table: string | null
  type: string | null
  rows: number | null
  /** How many of a hundred rows are left behind this step. */
  filtered: number | null
}
export interface MysqlSize {
  /** All rows of the table. */
  bytes: number
  rows: number
}

export function mysqlBytes(steps: readonly MysqlStep[], sizes: ReadonlyMap<string, MysqlSize>): number {
  let [sum, before, join] = [0, 1, null as number | null]
  for (const { id, table, type, rows, filtered } of steps) {
    if (id !== join) [before, join] = [1, id]
    const size = table === null ? undefined : sizes.get(table)
    if (rows === null) continue
    if (size) {
      const all = Math.max(size.bytes, 1)
      const once = type === 'ALL' || type === 'index' ? all : Math.min(all, rows * (all / Math.max(size.rows, 1)))
      // a table that is gone through whole for each row of the one before is kept in the memory of the join
      sum += type === 'ALL' || type === 'index' ? once : Math.min(once * before, Math.max(all, once))
    }
    before = Math.max(1, before * rows * ((filtered ?? 100) / 100))
  }
  return Math.round(sum)
}
