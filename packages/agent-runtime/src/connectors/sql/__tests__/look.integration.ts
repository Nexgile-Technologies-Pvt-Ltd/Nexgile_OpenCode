/** What the watch over the business map learns from a real PostgreSQL, with the account and the connections of the reads. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { changesFor, databaseEvidence, type DatabaseNeed, type DatabaseNow, type Facts } from '@nexgile/agent-ontology/evidence'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { JsonObject } from '../../../contracts/index.ts'
import { randomFrom } from '../../../testing/random.ts'
import type { DatabaseLook } from '../index.ts'
import { expectSameTables } from './told-before.ts'
import { callOf, openShop, type Shop } from './world.ts'

let shop: Shop
beforeAll(async () => { shop = await openShop() })
afterAll(() => shop.close())

const need = (...tables: DatabaseNeed['tables']): DatabaseNeed => ({ kind: 'database', ref: 'warehouse', tables, query: null })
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
    expect(queries.get('sums')).toEqual({ kind: 'columns', columns: [{ name: 'country', kind: 'text', type: 'text' }, { name: 'total', kind: 'decimal', type: 'decimal' }, { name: 'orders', kind: 'integer', type: 'integer' }, { name: 'last', kind: 'moment', type: 'date-time without a zone' }] })
    expect(queries.get('person')).toMatchObject({ kind: 'columns' })
    expect(queries.get('lists')).toEqual({ kind: 'columns', columns: [{ name: 'tags', kind: 'list', items: 'text', type: 'list of text' }, { name: 'numbers', kind: 'list', items: 'decimal', type: 'list of decimal' }, { name: 'weight', kind: 'decimal', type: 'measured number' }, { name: 'open', kind: 'boolean', type: 'boolean' }] })
    expect(queries.get('writes')).toEqual({ kind: 'columns', columns: [{ name: 'n', kind: 'integer', type: 'integer' }] })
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

describe('what is told about a query is what its read notices', () => {
  type Column = { name: string; kind: 'text' | 'integer' | 'numeric' | 'date' | 'boolean' }
  const VALUES: Record<Column['kind'], string> = { text: "'open'", integer: '7', numeric: '12.50', date: "'2026-12-05'", boolean: 'true' }
  const SHAPES: Record<Column['kind'], DataSchema> = { text: { type: 'string' }, integer: { type: 'integer' }, numeric: { type: 'string', format: 'decimal' }, date: { type: 'string', format: 'date' }, boolean: { type: 'boolean' } }
  const KINDS = Object.keys(VALUES) as Column['kind'][]
  /** The names of PostgreSQL are small without quotes, and the fields of an output have capitals. */
  const FIELDS = ['orderId', 'total', 'holder', 'dueOn', 'isOpen', 'region']

  /** A view with one row, and beside it a second one that `select a.*, b.*` puts next to it. */
  const makeView = async (name: string, columns: readonly Column[]) => {
    await shop.admin.query(`drop view if exists shop.${name}; create view shop.${name} as select ${columns.map((one) => `${VALUES[one.kind]}::${one.kind} as ${one.name}`).join(', ')}; grant select on shop.${name} to ${shop.reader}`)
  }

  test('a view gets other columns in 200 ways: the read fails or loses a field exactly when the entry is stopped, unless a column that it takes is of another sort', async () => {
    const seen: Record<string, number> = {}
    for (let seed = 1; seed <= 200; seed++) {
      const { below, pick, shuffle } = randomFrom(seed)
      const columns = shuffle(FIELDS).slice(0, 2 + below(4)).map((name): Column => ({ name, kind: pick(KINDS) }))
      const taken = shuffle(columns).slice(0, 1 + below(columns.length))
      const output: DataSchema = { type: 'object', properties: Object.fromEntries(taken.map(({ name, kind }) => [name, SHAPES[kind]])), required: taken.filter(() => below(2) === 0).map(({ name }) => name) }
      const need: DatabaseNeed = { kind: 'database', ref: 'warehouse', tables: [], query: { output } }
      const operation = query('select a.*, b.* from shop.first a cross join shop.second b')

      const lookAndRead = async (before: Facts | null) => {
        const { now, queries } = await look([need], { it: operation })
        const found = databaseEvidence(need, now, 'It', queries.get('it')!)
        if (!found.ok) throw new Error(found.why)
        const answer = await shop.connector.read(callOf(operation, {}, { outputSchema: output as unknown as JsonObject }))
        return { facts: found.evidence.facts, changes: changesFor(before, found.evidence), fields: answer.kind === 'done' ? Object.keys(answer.output as object).toSorted() : [answer.code] }
      }
      await makeView('first', columns)
      await makeView('second', [{ name: 'rate', kind: 'numeric' }])
      const first = await lookAndRead(null)
      expect(first).toMatchObject({ changes: [], fields: taken.map(({ name }) => name).toSorted() })

      const what = pick(['renamed', 'gone', 'other kind', 'new', 'moved', 'twice'])
      const hit = pick(columns)
      const rest = columns.filter((one) => one !== hit)
      const other = pick(KINDS.filter((kind) => kind !== hit.kind))
      if (what === 'renamed') await makeView('first', columns.map((one) => (one === hit ? { ...one, name: 'other_name' } : one)))
      if (what === 'gone') await makeView('first', rest)
      if (what === 'other kind') await makeView('first', columns.map((one) => (one === hit ? { ...one, kind: other } : one)))
      if (what === 'new') await makeView('first', [{ name: 'brand_new', kind: other }, ...columns])
      if (what === 'moved') await makeView('first', shuffle(columns))
      if (what === 'twice') await makeView('second', [{ name: 'rate', kind: 'numeric' }, { name: hit.name, kind: hit.kind }])

      const after = await lookAndRead(first.facts)
      const isTaken = taken.includes(hit)
      const isNoticed = JSON.stringify(after.fields) !== JSON.stringify(first.fields)
      const isStopped = after.changes.some(({ effect }) => effect === 'broken')
      const story = `${seed}: ${hit.name} (${hit.kind}) ${what}${isTaken ? '' : ', which is not taken'}`
      expect(`${story}, stopped: ${isStopped}`).toBe(`${story}, stopped: ${isNoticed || (what === 'other kind' && isTaken)}`)
      expect(after.changes.slice(1)).toEqual([])
      const key = `${what}${isTaken ? '' : ' beside'}${isStopped ? ', stopped' : ''}`
      seen[key] = (seen[key] ?? 0) + 1
    }
    expect(Object.keys(seen).toSorted()).toEqual(['gone beside', 'gone, stopped', 'moved', 'moved beside', 'new', 'new beside', 'other kind beside', 'other kind, stopped', 'renamed beside', 'renamed, stopped', 'twice beside, stopped', 'twice, stopped'])
  }, 60_000)
})

test('a table that a read finds is there for the look, by whatever name, and one that it does not find is not', async () => {
  const own = await openShop()
  try {
    await own.admin.query(`
      create schema sales; create schema archive; create schema aside; create table sales.deals (id int); create table archive.deals (id int); create table archive.lone (id int); create table aside.other (id int);
      create table sales.log (id int, year int) partition by list (year); create table sales.log_2027 partition of sales.log for values in (2027); create table sales."Größen.x" (id int); create table sales."select" (id int);
      create view sales.shown as select 1 as id; create materialized view sales.kept as select 1 as id; grant usage on schema sales, archive, aside to ${own.reader};
      grant select on all tables in schema sales, archive, aside to ${own.reader}; alter role ${own.reader} set search_path = sales, archive`)
    const [there, gone] = [{ column: 'id', is: 'there' }, { column: 'id', is: 'gone' }] as const
    await expectSameTables(own.connector, {
      'sales.deals': there, lone: there, 'sales.log': there, shown: there, 'sales.kept': there, select: there, '"Größen.x"': there, 'sales."Größen.x"': there, [`${own.settings.database}.sales.deals`]: there,
      // in two schemas, and the account looks into this one first
      deals: there,
      // a part of a partitioned table: no draft is made of it
      'sales.log_2027': there, log_2027: there, 'pg_catalog.pg_class': { column: 'relname', is: 'there' },
      // the account does not look there without the schema
      other: gone, 'Sales.deals': gone, 'sales.Deals': gone, 'sales.nothing': gone, '[sales].[deals]': gone,
    })
    const need = { ...ORDERS, tables: [{ table: 'other', isRead: true as const, columns: [] }] }
    const seen = await own.connector.look('sales', 'warehouse', { needs: [need], queries: [] })
    expect(databaseEvidence(need, (seen as { now: DatabaseNow }).now, 'It')).toMatchObject({ evidence: { missing: [{ what: 'the table "other"', instead: 'There is a table "aside.other", which this name does not lead to. Write it so.' }] } })
  } finally {
    await own.close()
  }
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
    // a test cluster may let everybody in without a password, so the refused one is a role that is not there
    shop.connections.nobody = { settings: { ...shop.settings, user: 'nobody_here' }, password: 'not-the-password' }
    const refused = await failed('nobody')
    expect(refused).toMatchObject({ code: 'no_login' })
    expect(JSON.stringify(refused)).not.toContain('not-the-password')
    const owner = new URL(process.env.TEST_DATABASE_URL!)
    shop.connections.root = { settings: { ...shop.settings, user: decodeURIComponent(owner.username) }, password: decodeURIComponent(owner.password) || 'x' }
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
  shop.connections.narrow = { settings: { ...shop.settings, at_once: 1 }, password: shop.connections.warehouse!.password }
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
