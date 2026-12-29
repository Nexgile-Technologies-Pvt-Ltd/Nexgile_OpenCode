import { describe, expect, test } from 'bun:test'
import { type MysqlStep, mysqlBytes, nameOf, type PostgresPlan, postgresBytes, tablesIn } from '../stated.ts'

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
