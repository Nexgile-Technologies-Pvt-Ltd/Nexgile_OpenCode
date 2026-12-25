/** What the watch over the business map learns from a real PostgreSQL, with the account and the connections of the reads. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { databaseEvidence, type DatabaseNeed } from '@nexgile/agent-ontology/evidence'
import type { JsonObject } from '../../../contracts/index.ts'
import type { DatabaseLook } from '../index.ts'
import { openShop, type Shop } from './world.ts'

let shop: Shop
beforeAll(async () => { shop = await openShop() })
afterAll(() => shop.close())

const need = (...tables: DatabaseNeed['tables']): DatabaseNeed => ({ kind: 'database', ref: 'warehouse', tables, hasQuery: false })
const ORDERS = need({ table: 'shop.orders', columns: [{ name: 'order_no' }, { name: 'tags' }, { name: 'shipped_at' }], key: ['order_no'] })
const look = async (needs: DatabaseNeed[], queries: Record<string, JsonObject> = {}, connection = 'warehouse'): Promise<Extract<DatabaseLook, { ok: true }>> => {
  const seen = await shop.connector.look('sales', connection, { needs, queries: Object.entries(queries).map(([name, operation]) => ({ name, operation })) })
  if (!seen.ok) throw new Error(`${seen.code}: ${seen.message}`)
  return seen
}
const query = (text: string, more: JsonObject = {}): JsonObject => ({ query: text, limit: 10, ...more })

test('tells which tables there are, and describes only those that somebody needs', async () => {
  const { now } = await look([ORDERS, need({ table: 'countries', columns: [] }), need({ table: 'shop.nothing', columns: [] })])
  expect(now.engine).toBe('postgresql')
  expect(now.tables.map(({ name }) => name)).toContain('tickets')
  expect([...now.described.keys()].toSorted()).toEqual(['shop.countries', 'shop.orders'])
  const found = databaseEvidence(ORDERS, now, 'object/order')
  expect(found).toMatchObject({ ok: true, evidence: { missing: [], wrong: [], facts: {
    'shop.orders.order_no': { sort: 'text', says: { type: 'text' } },
    'shop.orders.tags': { sort: 'list of text', says: { type: 'text[]', empty: 'yes' } },
    'shop.orders.shipped_at': { sort: 'date-time' },
    'shop.orders (order_no)': { says: { unique: 'yes' } },
  } } })
})

test('a table of which nobody needs anything is not asked for, and nothing at all is asked without a need', async () => {
  const before = await look([need({ table: 'shop.gone', columns: [] })])
  expect(before.now.tables.length).toBeGreaterThan(5)
  expect(before.now.described.size).toBe(0)
  expect((await look([])).now.tables).toEqual([])
})

describe('a query that a person wrote', () => {
  test('says which columns come out, and never runs', async () => {
    await shop.admin.query('truncate shop.log')
    const { queries } = await look([], {
      sums: query('select country, sum(amount) as total, count(*) as orders, max(shipped_at) as last from shop.orders where country = :country::text group by country'),
      person: query('select order_no from shop.orders where buyer_mail = :person', { person: 'row_rules' }),
      lists: query('select tags, numbers, weight, open from shop.orders where order_no = any(:ids::text[])'),
      writes: query('select shop.write_log() as n'),
    })
    expect(queries.get('sums')).toEqual({ kind: 'columns', columns: [{ name: 'country', sort: 'text' }, { name: 'total', sort: 'decimal' }, { name: 'orders', sort: 'whole number' }, { name: 'last', sort: 'date-time without a zone' }] })
    expect(queries.get('person')).toMatchObject({ kind: 'columns' })
    expect(queries.get('lists')).toEqual({ kind: 'columns', columns: [{ name: 'tags', sort: 'list of text' }, { name: 'numbers', sort: 'list of decimal' }, { name: 'weight', sort: 'number' }, { name: 'open', sort: 'true or false' }] })
    expect(queries.get('writes')).toEqual({ kind: 'columns', columns: [{ name: 'n', sort: 'whole number' }] })
    expect((await shop.admin.query('select * from shop.log')).rows).toEqual([])
  })
  test('is looked at in a transaction that cannot write, also where the database works something out before it runs', async () => {
    await shop.admin.query("create function shop.sneaky() returns int language sql immutable as 'select shop.write_log()'")
    const { queries } = await look([], { sneaky: query('select shop.sneaky() as n where shop.sneaky() > 0 -- the end') })
    expect(queries.get('sneaky')).toMatchObject({ kind: 'not_read' })
  })
  test('that names something that is gone says what, and the queries after it are looked at all the same', async () => {
    const { queries } = await look([ORDERS], { column: query('select total from shop.orders'), table: query('select x from shop.bills'), sort: query("select amount like '1%' as x from shop.orders"), secret: query('select salary from shop.orders'), right: query('select 1 as one') })
    expect(queries.get('column')).toEqual({ kind: 'gone', message: 'The database has no such column: column "total" does not exist.', isTable: false })
    expect(queries.get('table')).toEqual({ kind: 'gone', message: 'The database has no such table: relation "shop.bills" does not exist.', isTable: true })
    expect(queries.get('sort')).toMatchObject({ kind: 'gone', isTable: false, message: expect.stringContaining('operator does not exist') })
    // the account may not read it: that is no word about the query
    expect(queries.get('secret')).toEqual({ kind: 'not_read', message: 'The account of the connection may not read this table or one of its columns.' })
    expect(queries.get('right')).toMatchObject({ kind: 'columns' })
  })
})

test('the account of a read goes on after a look, and the names of the database do not depend on the settings of the account', async () => {
  await shop.admin.query(`alter role ${shop.reader} set search_path = shop, pg_catalog`)
  try {
    const { now } = await look([ORDERS])
    expect(now.described.has('shop.orders')).toBe(true)
  } finally {
    await shop.admin.query(`alter role ${shop.reader} reset search_path`)
  }
})

describe('a look that fails says why, without a secret', () => {
  const failed = async (connection: string, signal?: AbortSignal) => {
    const seen = await shop.connector.look('sales', connection, { needs: [ORDERS], queries: [] }, signal)
    return seen.ok ? null : { code: seen.code, message: seen.message }
  }
  /** Ends the connection of the reader that waits for a lock, as soon as there is one. */
  const endWaiting = async () => {
    for (let ended = 0; ended === 0; ) {
      // within one transaction the list stays as it was seen first
      await shop.admin.query('select pg_stat_clear_snapshot()')
      ended = (await shop.admin.query("select pg_terminate_backend(pid) from pg_stat_activity where usename = $1 and wait_event_type = 'Lock'", [shop.reader])).rowCount!
    }
  }
  test('no connection, another password, another machine, an account that may do everything', async () => {
    shop.connections.away = { settings: { ...shop.settings, port: 1 }, password: 'x' }
    expect(await failed('nothing')).toMatchObject({ code: 'no_connection' })
    expect(await failed('away')).toMatchObject({ code: 'not_reachable' })
    // the test cluster lets everybody in, so only a role that is not there is refused
    shop.connections.nobody = { settings: { ...shop.settings, user: 'nobody_here' }, password: 'not-the-password' }
    const refused = await failed('nobody')
    expect(refused).toMatchObject({ code: 'no_login' })
    expect(JSON.stringify(refused)).not.toContain('not-the-password')
    shop.connections.root = { settings: { ...shop.settings, user: 'postgres' }, password: 'x' }
    expect(await failed('root')).toMatchObject({ code: 'too_many_rights' })
  })
  test('the program ends', async () => {
    expect(await failed('warehouse', AbortSignal.abort())).toEqual({ code: 'canceled', message: 'The look was canceled.' })
  })
  test('somebody holds the catalogue: the look waits two seconds and no longer', async () => {
    await shop.admin.query('begin; lock table pg_catalog.pg_description')
    try {
      expect(await failed('warehouse')).toEqual({ code: 'failed', message: 'The database could not say what is in it (code 55P03).' })
      const seen = failed('warehouse')
      await endWaiting()
      expect(await seen).toMatchObject({ code: 'connection_lost' })
    } finally {
      await shop.admin.query('rollback')
    }
  })
  test('the database ends the connection in the middle', async () => {
    // the look waits for this table until it is ended
    await shop.admin.query('begin; lock table shop.countries')
    const seen = shop.connector.look('sales', 'warehouse', { needs: [ORDERS], queries: [{ name: 'q', operation: query('select code from shop.countries') }] })
    try {
      await endWaiting()
      expect(await seen).toMatchObject({ ok: false, code: 'connection_lost' })
    } finally {
      await shop.admin.query('rollback')
    }
    expect((await look([ORDERS])).now.described.size).toBe(1)
  })
})

test('takes one of the connections that reads may have, and a second look waits', async () => {
  shop.connections.narrow = { settings: { ...shop.settings, at_once: 1 }, password: 'x' }
  let most = 0
  const count = setInterval(async () => {
    const { rows } = await shop.admin.query('select count(*)::int as n from pg_stat_activity where usename = $1', [shop.reader])
    most = Math.max(most, rows[0].n)
  }, 2)
  await shop.admin.query('select pg_terminate_backend(pid) from pg_stat_activity where usename = $1', [shop.reader])
  await Promise.all(Array.from({ length: 5 }, () => look([ORDERS], {}, 'narrow')))
  clearInterval(count)
  expect(most).toBe(1)
})
