import { describe, expect, test } from 'bun:test'
import { databricksBytes, type MysqlStep, mysqlBytes, nameOf, type PostgresPlan, postgresBytes, redshiftBytes, sqlServerBytes, sqlServerScans, tablesIn } from '../stated.ts'

const MB = 1_000_000
const step = (type: string, more: Partial<PostgresPlan> = {}): PostgresPlan => ({ 'Node Type': type, 'Startup Cost': 0, 'Total Cost': 1000, 'Plan Rows': 100, 'Plan Width': 10, ...more })
const orders = (more: Partial<PostgresPlan> = {}): PostgresPlan => step('Seq Scan', { Schema: 'trade', 'Relation Name': 'orders', ...more })
const customers = (type: string, more: Partial<PostgresPlan> = {}): PostgresPlan => step(type, { Schema: 'trade', 'Relation Name': 'customers', 'Parent Relationship': 'Inner', ...more })
const sizes = { tables: new Map([[nameOf('trade', 'orders'), 80 * MB], [nameOf('trade', 'customers'), 2 * MB]]), blockBytes: 8192, pageCost: 4 }
const read = (plan: PostgresPlan): number => Math.round(postgresBytes(plan, sizes))

describe('what PostgreSQL would read', () => {
  test('is the whole table when it goes through it', () => {
    expect(read(orders())).toBe(80 * MB)
    expect(read(step('Aggregate', { Plans: [orders()] }))).toBe(80 * MB)
  })
  test('is as many pages as the planner pays for when it has an index, and never more than the table', () => {
    expect(read(customers('Index Scan', { 'Total Cost': 40 }))).toBe(10 * 8192)
    expect(read(customers('Index Scan', { 'Total Cost': 1e9 }))).toBe(2 * MB)
  })
  test('is a part of the table when a limit stops it early, and all of it when it has to be sorted first', () => {
    const first = (below: PostgresPlan): PostgresPlan => step('Limit', { 'Total Cost': 10, Plans: [below] })
    expect(read(first(orders()))).toBe(0.8 * MB)
    expect(read(step('Limit', { 'Startup Cost': 1000, 'Total Cost': 1000.1, Plans: [step('Sort', { 'Startup Cost': 1000, 'Total Cost': 1010, Plans: [orders()] })] }))).toBe(80 * MB)
  })
  test('counts the inner table of a nested loop once for each row of the outer one, unless it is kept', () => {
    const inner = customers('Index Scan', { 'Total Cost': 4 })
    expect(read(step('Nested Loop', { Plans: [orders({ 'Parent Relationship': 'Outer' }), inner] }))).toBe(80 * MB + 100 * 8192)
    const kept = step('Materialize', { 'Parent Relationship': 'Inner', Plans: [customers('Seq Scan')] })
    expect(read(step('Nested Loop', { Plans: [orders({ 'Parent Relationship': 'Outer' }), kept] }))).toBe(82 * MB)
  })
  test('of a table without a size it is what its rows hold', () => {
    expect(read(step('Seq Scan', { Schema: 'trade', 'Relation Name': 'new', 'Plan Rows': 7, 'Plan Width': 30 }))).toBe(210)
  })
  test('names every table that it goes through', () => {
    expect(tablesIn(step('Hash Join', { Plans: [orders(), step('Hash', { Plans: [customers('Seq Scan')] })] }))).toEqual([{ schema: 'trade', name: 'orders' }, { schema: 'trade', name: 'customers' }])
  })
})

describe('what MySQL and MariaDB would read', () => {
  const of = new Map([['t0', { bytes: 80 * MB, rows: 100_000 }], ['t1', { bytes: 2 * MB, rows: 1000 }]])
  const line = (table: string | null, type: string, rows: number | null, more: Partial<MysqlStep> = {}): MysqlStep => ({ id: 1, table, type, rows, filtered: 100, ...more })
  test('is the whole table when it goes through it, and the rows that it looks for when it has an index', () => {
    expect(mysqlBytes([line('t0', 'ALL', 100_000)], of)).toBe(80 * MB)
    expect(mysqlBytes([line('t0', 'range', 1000)], of)).toBe(0.8 * MB)
    // the first 21 rows of an index, and those of which one in ten fits. A whole index is as large as its table here
    expect(mysqlBytes([line('t0', 'index', 21)], of)).toBe(21 * 800)
    expect(mysqlBytes([line('t0', 'index', 21, { filtered: 10 })], of)).toBe(210 * 800)
    expect(mysqlBytes([line('t0', 'index', 100_000, { filtered: 10 })], of)).toBe(80 * MB)
  })
  test('counts a table that is looked up once for each row that is left of the ones before, up to the whole table', () => {
    expect(mysqlBytes([line('t0', 'range', 1000, { filtered: 10 }), line('t1', 'eq_ref', 1)], of)).toBe(0.8 * MB + 100 * 2000)
    expect(mysqlBytes([line('t0', 'ALL', 100_000), line('t1', 'eq_ref', 1)], of)).toBe(82 * MB)
  })
  test('takes a table that is gone through for each row once, because the join keeps it', () => {
    expect(mysqlBytes([line('t0', 'ALL', 100_000), line('t1', 'ALL', 1000)], of)).toBe(82 * MB)
  })
  test('begins anew with the next join, and passes over what it does not know', () => {
    expect(mysqlBytes([line('t0', 'range', 1000), line('t1', 'eq_ref', 1, { id: 2 }), line('<derived2>', 'ALL', 5), line(null, 'ALL', null)], of)).toBe(0.8 * MB + 2000)
  })
})

describe('what Redshift would read', () => {
  test('is the columns that each scan reads, of so many rows as it expects', () => {
    // from https://docs.aws.amazon.com/redshift/latest/dg/c-the-query-plan.html
    const plan = `XN Hash Join DS_BCAST_INNER  (cost=109.98..3871130276.17 rows=172456 width=132)
  Hash Cond: ("outer".eventid = "inner".eventid)
  ->  XN Merge Join DS_DIST_NONE  (cost=0.00..6285.93 rows=172456 width=97)
        Merge Cond: ("outer".listid = "inner".listid)
        ->  XN Seq Scan on listing  (cost=0.00..1924.97 rows=192497 width=44)
        ->  XN Seq Scan on sales  (cost=0.00..1724.56 rows=172456 width=53)
  ->  XN Hash  (cost=87.98..87.98 rows=8798 width=35)
        ->  XN Seq Scan on event  (cost=0.00..87.98 rows=8798 width=35)`
    expect(redshiftBytes(plan.split('\n'))).toBe(192_497 * 44 + 172_456 * 53 + 8_798 * 35)
  })
  test('is nothing twice for a question inside of another one, and counts a table outside of it', () => {
    expect(redshiftBytes(['XN Subquery Scan x  (cost=0.00..5.00 rows=100 width=8)', '  ->  XN Seq Scan on orders  (cost=0.00..5.00 rows=100 width=8)'])).toBe(800)
    expect(redshiftBytes(['  ->  XN S3 Query Scan orders_of_before  (cost=0.00..5.00 rows=1000 width=20)', '        ->  S3 Seq Scan spectrum.orders location:"s3://x" format:PARQUET  (cost=0.00..5.00 rows=1000 width=20)'])).toBe(40_000)
    expect(redshiftBytes(['XN Result  (cost=0.00..0.01 rows=1 width=0)'])).toBe(0)
  })
})

describe('what Databricks would read', () => {
  const plan = (...lines: string[]) => `== Optimized Logical Plan ==\n${lines.join('\n')}\n\n== Physical Plan ==\nAdaptiveSparkPlan isFinalPlan=false\n`
  test('is each table at an end of the tree, and of its columns those that are chosen above it', () => {
    expect(databricksBytes(plan('Aggregate [count(1) AS n#9L], Statistics(sizeInBytes=16.0 B, rowCount=1)', '+- Relation main.shop.orders[id#1] parquet, Statistics(sizeInBytes=5.0 TiB)'))).toBe(5 * 1024 ** 4)
    expect(databricksBytes(plan(
      'Join Inner, (id#1 = id#7), Statistics(sizeInBytes=9.0 MiB)', ':- Project [id#1], Statistics(sizeInBytes=100.0 KiB)', ':  +- Filter isnotnull(id#1), Statistics(sizeInBytes=1000.0 KiB)', ':     +- Relation main.shop.orders[id#1,note#2] parquet, Statistics(sizeInBytes=1000.0 KiB)', '+- Relation main.shop.lines[id#7] parquet, Statistics(sizeInBytes=1.0 KiB)',
    ))).toBe(101 * 1024)
  })
  test('is nothing without a table, and not known when Spark does not know it', () => {
    expect(databricksBytes(plan('Project [1 AS n#1], Statistics(sizeInBytes=5.0 B, rowCount=1)', '+- OneRowRelation, Statistics(sizeInBytes=1.0 B, rowCount=1)'))).toBe(0)
    expect(databricksBytes(plan('Relation main.shop.orders[id#1] csv, Statistics(sizeInBytes=8.0 EiB)'))).toBeNull()
    expect(databricksBytes(plan('Relation main.shop.orders[id#1] csv'))).toBeNull()
    expect(databricksBytes('Error occurred during query planning')).toBeNull()
  })
})

describe('what SQL Server would read', () => {
  const op = (physical: string, table: string, more: string) => `<RelOp NodeId="1" PhysicalOp="${physical}" LogicalOp="x" ${more}><OutputList/><IndexScan><Object Database="[shop]" Schema="[dbo]" Table="[${table}]" Index="[PK]"/></IndexScan></RelOp>`
  const sizes = new Map([['[dbo].[orders]', 80 * MB], ['[dbo].[lines]', 10 * MB]])
  test('is the part of each table that the plan goes through, as often as it does, and never more than the whole for one that stays in memory', () => {
    const scan = op('Clustered Index Scan', 'orders', 'EstimateRows="10" EstimatedRowsRead="1000" TableCardinality="1000" EstimateRebinds="0" EstimateRewinds="0"')
    const seek = (rebinds: number) => op('Clustered Index Seek', 'lines', `EstimateRows="1" EstimatedRowsRead="1" TableCardinality="1000" EstimateRebinds="${rebinds}" EstimateRewinds="0"`)
    expect(sqlServerBytes(sqlServerScans(`<ShowPlanXML>${op('Nested Loops', 'none', 'EstimateRows="10"')}${scan}${seek(9)}</ShowPlanXML>`), sizes)).toBe(80 * MB + 0.1 * MB)
    expect(sqlServerBytes(sqlServerScans(seek(1e6)), sizes)).toBe(10 * MB)
    expect(sqlServerBytes(sqlServerScans(op('Table Scan', 'orders', 'EstimateRows="10"')), sizes)).toBe(80 * MB)
    expect(sqlServerScans('<ShowPlanXML/>')).toEqual([])
  })
})
