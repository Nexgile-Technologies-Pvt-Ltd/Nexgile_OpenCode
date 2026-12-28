/** A small shop on a real PostgreSQL, with an account that can only read, and a connector to it. */
import { randomBytes } from 'node:crypto'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import pg from 'pg'
import type { JsonObject, ToolCall } from '../../../contracts/index.ts'
import type { Around } from '../driver.ts'
import { createSqlConnector, type SqlConnector } from '../index.ts'
import type { SettingsOf } from '../settings.ts'

export const SECRET = `pw-${randomBytes(9).toString('hex')}`

/** What a session needs of whoever opens it, for a test that opens one itself. */
export const AROUND: Around = { fetch: globalThis.fetch, now: () => new Date(), kept: new Map(), area: 'sales' }

export interface Shop {
  /** With every right: to look at what is there, or to change it behind the connector's back. */
  admin: pg.Client
  reader: string
  settings: SettingsOf<'postgresql'>
  /** The connections of the area `sales`. A test adds its own. */
  connections: Record<string, { settings: JsonObject; password: string }>
  connector: SqlConnector
  close(): Promise<void>
}

export async function openShop(): Promise<Shop> {
  const database = await createTestDatabase({ migrate: false, report: false })
  const admin = new pg.Client({ connectionString: database.url })
  await admin.connect()
  const reader = `shop_reader_${randomBytes(4).toString('hex')}`
  await admin.query(`
    create role ${reader} login password '${SECRET}';
    create schema shop;
    create table shop.orders (
      order_no text primary key, buyer_mail text not null, country char(5), amount numeric(38, 2), price numeric, weight float8, placed_at timestamptz, shipped_at timestamp, due date, at_time time,
      open boolean, lines int, big int8, tags text[], numbers numeric[], extra jsonb, photo bytea, note text, "Odd ""name"".x" text, salary numeric);
    insert into shop.orders (order_no, buyer_mail, country, amount, price, open, lines) values
      ('r-1', 'mia@acme.test', 'DE', 120.00, 99.5, true, 2), ('r-2', 'mia@acme.test', 'AT', 80.10, 1, false, 1), ('r-3', 'ben@acme.test', 'DE', 5000.01, null, true, 7);
    create table shop.tickets (id int primary key, owner text not null, title text not null);
    insert into shop.tickets select n, case when n % 2 = 0 then 'mia@acme.test' else 'ben@acme.test' end, 'Ticket ' || n from generate_series(1, 40) n;
    alter table shop.tickets enable row level security;
    create policy own on shop.tickets using (owner = current_setting('app.person', true));
    create view shop.ticket_view with (security_invoker = true) as select * from shop.tickets;
    -- a view reads its tables as its owner, for whom the rule does not hold
    create view shop.owner_view as select * from shop.tickets;
    create view shop.over_owner_view with (security_invoker = true) as select * from shop.owner_view;
    create view shop.own_view as select * from shop.tickets where owner = current_setting('app.person', true);
    create materialized view shop.kept_view as select * from shop.tickets;
    create table shop.countries (code text, name text);
    insert into shop.countries values ('DE', 'Germany');
    create table shop.open_notes (id int, owner text);
    insert into shop.open_notes values (1, 'mia@acme.test'), (2, 'ben@acme.test');
    create table shop.log (id int generated always as identity, text text);
    create function shop.write_log() returns int language plpgsql volatile security definer as $$ begin insert into shop.log (text) values ('x'); return 1; end $$;
    grant usage on schema shop to ${reader};
    grant select on shop.tickets, shop.ticket_view, shop.owner_view, shop.over_owner_view, shop.own_view, shop.kept_view, shop.countries, shop.open_notes, shop.log to ${reader};
    grant select (order_no, buyer_mail, country, amount, price, weight, placed_at, shipped_at, due, at_time, open, lines, big, tags, numbers, extra, photo, note, "Odd ""name"".x") on shop.orders to ${reader};
  `)
  const url = new URL(database.url)
  const settings: SettingsOf<'postgresql'> = { system: 'postgresql', host: url.hostname, port: Number(url.port), database: database.name, user: reader, tls: 'off', person_setting: 'app.person' }
  const connections: Shop['connections'] = { warehouse: { settings, password: SECRET } }
  const connector = createSqlConnector({ connectionOf: (areaId, name) => Promise.resolve(areaId === 'sales' ? (connections[name] ?? null) : null) })
  return {
    admin,
    reader,
    settings,
    connections,
    connector,
    async close() {
      connector.close()
      await admin.query(`drop owned by ${reader}`)
      await admin.end()
      await database.drop()
      const server = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL })
      await server.connect()
      await server.query(`drop role if exists ${reader}`)
      await server.end()
    },
  }
}

const text = { type: 'string' }
export const rows = (properties: JsonObject, required: string[] = []): JsonObject => ({ type: 'array', items: { type: 'object', properties, ...(required.length > 0 && { required }) } })
export const ROWS = rows({ id: text }, ['id'])

export function callOf(operation: JsonObject, input: JsonObject = {}, more: Partial<ToolCall> = {}): ToolCall {
  return { areaId: 'sales', connection: 'warehouse', operation, input, outputSchema: ROWS, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 10_000, ...more }
}

/** The orders whose number is `${input.id}`. */
export const BY_ID: JsonObject = { table: 'shop.orders', columns: { id: 'order_no' }, where: [{ column: 'order_no', is: 'equals', value: '${input.id}' }], limit: 10 }
