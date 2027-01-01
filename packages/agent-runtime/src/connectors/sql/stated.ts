/**
 * What a question would read, by what the database plans for it, before it runs (DAT-5). A warehouse says it in one number. PostgreSQL, MySQL and MariaDB
 * say how they would go through their tables, and here it becomes bytes. So do Redshift, Databricks and SQL Server (WIS-4). It is what they expect and no measurement, so the limit of time holds beside it.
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
      // who takes the first rows of an index ends early. `rows` are then those that are wanted, and not those that are looked at to find them
      const looked = type === 'index' ? rows / (Math.max(filtered ?? 100, 0.01) / 100) : rows
      const once = type === 'ALL' ? all : Math.min(all, looked * (all / Math.max(size.rows, 1)))
      // a table that is gone through whole for each row of the one before is kept in the memory of the join
      sum += type === 'ALL' || type === 'index' ? once : Math.min(once * before, Math.max(all, once))
    }
    before = Math.max(1, before * rows * ((filtered ?? 100) / 100))
  }
  return Math.round(sum)
}

/**
 * The lines of `explain` of Redshift. It keeps each column on its own, and `width` counts only those that are read.
 * https://docs.aws.amazon.com/redshift/latest/dg/c-the-query-plan.html
 */
export function redshiftBytes(lines: readonly string[]): number {
  return lines.reduce((sum, line) => {
    // "XN Seq Scan on orders  (cost=0.00..87.98 rows=8798 width=17)", and for tables outside of it "XN S3 Query Scan"
    const [, rows, width] = /\bScan\b(?! on (?:volt_|derived))[^(]*\(cost=\S+ rows=(\d+) width=(\d+)\)/.exec(line) ?? []
    return /\bSubquery Scan\b/.test(line) || rows === undefined ? sum
      // who only counts the rows goes through a column too
      : sum + Number(rows) * Math.max(1, Number(width))
  }, 0)
}

const UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB']
/** Without a word about a table, Spark takes it for as large as a number can be. */
const UNKNOWN_BYTES = 2 ** 60

/**
 * The plan of `explain cost` of Databricks, a tree with one line for each step: the tables at its ends, and how large the rows of each step are.
 * It keeps each column on its own, so of a table only the part is read that the first choice of columns above it leaves over.
 * https://docs.databricks.com/aws/en/sql/language-manual/sql-ref-syntax-qry-explain
 */
export function databricksBytes(plan: string): number | null {
  const [, tree = ''] = /== Optimized Logical Plan ==\n([\s\S]*?)(?=\n\s*\n|\n== |$)/.exec(plan) ?? []
  const steps = tree.split('\n').flatMap((line) => {
    const [, before = '', name = ''] = /^([\s:|+-]*)(\w+)/.exec(line) ?? []
    const [, number, unit] = /Statistics\(sizeInBytes=([\d.E+-]+) (\w+)/.exec(line) ?? []
    return name === '' ? [] : [{ depth: before.length, name, bytes: number === undefined || !UNITS.includes(unit!) ? null : Number(number) * 1024 ** UNITS.indexOf(unit!) }]
  })
  let sum = 0
  for (const [at, { depth, name, bytes }] of steps.entries()) {
    const isEnd = !(steps[at + 1] && steps[at + 1]!.depth > depth)
    if (!isEnd || ['LocalRelation', 'OneRowRelation', 'Range'].includes(name)) continue
    if (bytes === null || bytes >= UNKNOWN_BYTES) return null
    let [read, below, from] = [bytes, bytes, depth]
    for (let up = at - 1; up >= 0; up--) {
      const step = steps[up]!
      if (step.depth >= from) continue
      if (!['Project', 'Filter'].includes(step.name) || step.bytes === null) break
      if (step.name === 'Project') {
        read = bytes * Math.min(1, step.bytes / Math.max(1, below))
        break
      }
      ;[below, from] = [step.bytes, step.depth]
    }
    sum += read
  }
  return steps.length === 0 ? null : Math.round(sum)
}

/** What a step of a plan of SQL Server reads of a table. `table`: as `[sales].[orders]`. */
export interface SqlServerScan { table: string; rowsRead: number | null; rowsInTable: number | null; times: number }

/**
 * The scans and seeks in a plan (`set showplan_xml on`).
 * https://learn.microsoft.com/en-us/sql/relational-databases/showplan-logical-and-physical-operators-reference
 */
export function sqlServerScans(xml: string): SqlServerScan[] {
  const number = (tag: string, name: string): number | null => {
    const [, value] = new RegExp(`\\b${name}="([^"]+)"`).exec(tag) ?? []
    return value === undefined ? null : Number(value)
  }
  return xml.split(/(?=<RelOp\b)/).flatMap((step) => {
    const [tag = ''] = /^<RelOp\b[^>]*>/.exec(step) ?? []
    if (!/PhysicalOp="[^"]*(?:Scan|Seek|Lookup)"/.test(tag)) return []
    const [object = ''] = /<Object\b[^>]*>/.exec(step) ?? []
    const [, schema] = /\bSchema="([^"]*)"/.exec(object) ?? []
    const [, table] = /\bTable="([^"]*)"/.exec(object) ?? []
    if (schema === undefined || table === undefined) return []
    return [{ table: `${schema}.${table}`, rowsRead: number(tag, 'EstimatedRowsRead') ?? number(tag, 'EstimateRows'), rowsInTable: number(tag, 'TableCardinality'), times: (number(tag, 'EstimateRebinds') ?? 0) + (number(tag, 'EstimateRewinds') ?? 0) + 1 }]
  })
}

/** `sizes`: the bytes of each table by its name as in the plan. */
export const sqlServerBytes = (scans: readonly SqlServerScan[], sizes: ReadonlyMap<string, number>): number =>
  Math.round(scans.reduce((sum, { table, rowsRead, rowsInTable, times }) => {
    const all = sizes.get(table) ?? 0
    const once = rowsRead === null || !rowsInTable ? all : all * Math.min(1, rowsRead / rowsInTable)
    // what was read once stays in its memory
    return sum + Math.min(once * times, Math.max(all, once))
  }, 0))
