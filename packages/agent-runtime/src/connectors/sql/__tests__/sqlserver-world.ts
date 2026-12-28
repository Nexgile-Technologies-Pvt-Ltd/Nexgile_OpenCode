/** A database of a small company on a real SQL Server, as an administrator would prepare it. */
import { randomBytes } from 'node:crypto'
import { Connection, Request, TYPES } from 'tedious'
import type { JsonObject } from '../../../contracts/index.ts'
import type { TestSqlServer } from '../../../testing/sqlserver.ts'
import { createSqlConnector, type SqlConnector } from '../index.ts'
import type { SettingsOf } from '../settings.ts'

export interface SqlServerShop {
  run(text: string, values?: Array<string | null>): Promise<Array<Record<string, unknown>>>
  reader: string
  secret: string
  settings: SettingsOf<'sqlserver'>
  connections: Record<string, { settings: JsonObject; password: string }>
  connector: SqlConnector
  /** Another login that has a user in the database. */
  login(name: string): Promise<{ user: string }>
  close(): Promise<void>
}

export async function openSqlServerShop(machine: TestSqlServer): Promise<SqlServerShop> {
  const url = new URL(machine.urlOf('master'))
  const secret = `Shop-${randomBytes(8).toString('hex')}!`
  const id = randomBytes(4).toString('hex')
  const [database, reader] = [`shop_${id}`, `reader_${id}`]
  const server = await connect(url, 'master')
  await ask(server, `create database ${database} collate Latin1_General_CI_AS`)
  const admin = await connect(url, database)
  const logins: string[] = []
  const login = async (name: string) => {
    const user = `${name}_${id}`
    logins.push(user)
    await ask(admin, `create login ${user} with password = '${secret}', check_policy = off; create user ${user} for login ${user}`)
    return { user }
  }
  await login('reader')
  for (const text of [
    'create schema shop',
    'create schema rules',
    `create table shop.orders (
       order_no nvarchar(100) primary key, code varchar(20), buyer_mail varchar(100) not null, country char(5), amount decimal(38, 2), price money, weight float, placed_at datetimeoffset, shipped_at datetime2, due date, old_at datetime, at_time time(0),
       [open] bit, lines int, big bigint, photo varbinary(max), note nvarchar(max), extra xml, guid uniqueidentifier, [Odd ]]name[.x] nvarchar(20), salary money)`,
    `insert into shop.orders (order_no, code, buyer_mail, country, amount, price, [open], lines) values
       ('r-1', 'A', 'mia@acme.test', 'DE', 120.00, 99.5, 1, 2), ('r-2', 'B', 'mia@acme.test', 'AT', 80.10, 1, 0, 1), ('r-3', 'C', 'ben@acme.test', 'DE', 5000.01, null, 1, 7)`,
    'create table shop.tickets (id int primary key, owner varchar(100) not null, title nvarchar(100) not null)',
    "insert into shop.tickets select n, case when n % 2 = 0 then 'mia@acme.test' else 'ben@acme.test' end, concat('Ticket ', n) from (select top (40) row_number() over (order by (select null)) as n from sys.all_objects) n",
    "create function rules.own(@owner varchar(100)) returns table with schemabinding as return select 1 as is_own where @owner = cast(session_context(N'app.person') as varchar(100))",
    'create security policy rules.tickets add filter predicate rules.own(owner) on shop.tickets with (state = on)',
    'create view shop.ticket_view as select id, owner from shop.tickets',
    'create view shop.no_rule_view as select 1 as id, cast(\'mia@acme.test\' as varchar(100)) as owner',
    'create table shop.open_notes (id int, owner varchar(100))',
    "insert into shop.open_notes values (1, 'mia@acme.test'), (2, 'ben@acme.test')",
    'create table shop.countries (code char(2), name nvarchar(50))',
    "insert into shop.countries values ('DE', 'Germany')",
    'create table shop.log (id int identity, text nvarchar(100))',
    "create procedure shop.write_log as insert into shop.log (text) values ('x')",
    `grant select on shop.orders (order_no, code, buyer_mail, country, amount, price, weight, placed_at, shipped_at, due, old_at, at_time, [open], lines, big, photo, note, extra, guid, [Odd ]]name[.x]) to ${reader}`,
    ...['tickets', 'ticket_view', 'no_rule_view', 'open_notes', 'countries', 'log'].map((name) => `grant select on shop.${name} to ${reader}`),
    `grant view definition on object::rules.tickets to ${reader}`,
  ]) await ask(admin, text)
  const settings: SettingsOf<'sqlserver'> = { system: 'sqlserver', host: url.hostname, port: Number(url.port || 1433), database, user: reader, tls: 'off', person_setting: 'app.person' }
  const connections: SqlServerShop['connections'] = { warehouse: { settings, password: secret } }
  const connector = createSqlConnector({ connectionOf: (areaId, name) => Promise.resolve(areaId === 'sales' ? (connections[name] ?? null) : null) })
  return {
    run: (text, values) => ask(admin, text, values),
    reader,
    secret,
    settings,
    connections,
    connector,
    login,
    async close() {
      connector.close()
      admin.close()
      await ask(server, `alter database ${database} set single_user with rollback immediate; drop database ${database}`)
      for (const user of logins) await ask(server, `drop login ${user}`)
      server.close()
    },
  }
}

const connect = (url: URL, database: string): Promise<Connection> =>
  new Promise((resolve, reject) => {
    const connection = new Connection({
      server: url.hostname,
      authentication: { type: 'default', options: { userName: decodeURIComponent(url.username), password: decodeURIComponent(url.password) } },
      options: { port: Number(url.port || 1433), database, encrypt: false, requestTimeout: 30_000 },
    })
    connection.on('error', () => {})
    connection.connect((error) => (error ? reject(error) : resolve(connection)))
  })

/** One after the other: a connection does one thing at a time. */
const lines = new WeakMap<Connection, Promise<unknown>>()
function ask(connection: Connection, text: string, values: Array<string | null> = []): Promise<Array<Record<string, unknown>>> {
  const run = () =>
    new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
      const rows: Array<Record<string, unknown>> = []
      const request = new Request(text, (error) => (error ? reject(error) : resolve(rows)))
      values.forEach((value, index) => request.addParameter(`p${index + 1}`, TYPES.NVarChar, value))
      request.on('row', (cells: Array<{ metadata: { colName: string }; value: unknown }>) => rows.push(Object.fromEntries(cells.map(({ metadata, value }) => [metadata.colName, value]))))
      if (values.length > 0) connection.execSql(request)
      else connection.execSqlBatch(request)
    })
  const next = (lines.get(connection) ?? Promise.resolve()).then(run, run)
  lines.set(connection, next)
  return next
}
