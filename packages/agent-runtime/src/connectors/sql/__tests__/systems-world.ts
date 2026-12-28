/** A database of a small company on a real MySQL, MariaDB or Oracle, as an administrator would prepare it. */
import { randomBytes } from 'node:crypto'
import type { JsonObject } from '../../../contracts/index.ts'
import { openAdmin, type Admin, type TestDatabase, type TestSystem } from '../../../testing/databases.ts'
import { createSqlConnector, type SqlConnector } from '../index.ts'
import type { SqlSettings } from '../settings.ts'

/** How the systems write the same thing. */
export interface Manner {
  /** A name as it stands in a statement. The tables here have small letters, also in Oracle, where they need quotes for it. */
  q(name: string): string
  /** `shop.orders` in the words of the system. */
  t(table: string): string
  /** Types with the same meaning. */
  types: Record<'text' | 'short' | 'amount' | 'int' | 'big' | 'yes' | 'day' | 'local' | 'moment' | 'float' | 'long' | 'photo', string>
  /** A value for a column of such a type, in a statement. */
  value(type: keyof Manner['types'], text: string): string
  yes(is: boolean): string
  /** Behind a select without a table. */
  dual: string
  insertMany(table: string, columns: readonly string[], rows: readonly string[]): string
}

const mysql: Manner = {
  q: (name) => `\`${name.replaceAll('`', '``')}\``,
  t: (table) => table.split('.').map((part) => mysql.q(part)).join('.'),
  types: { text: 'varchar(100)', short: 'char(5)', amount: 'decimal(38, 2)', int: 'int', big: 'bigint', yes: 'boolean', day: 'date', local: 'datetime(6)', moment: 'timestamp(6) null', float: 'double', long: 'longtext', photo: 'longblob' },
  value: (type, text) => (type === 'moment' || type === 'local' ? `timestamp('${text.replace('T', ' ').replace(/Z$/, '')}')` : `'${text.replaceAll('\\', '\\\\').replaceAll("'", "''")}'`),
  yes: (is) => (is ? '1' : '0'),
  dual: '',
  insertMany: (table, columns, rows) => `insert into ${mysql.t(table)} (${columns.map(mysql.q).join(', ')}) values ${rows.map((row) => `(${row})`).join(', ')}`,
}
const oracle: Manner = {
  q: (name) => `"${name}"`,
  t: (table) => table.split('.').map((part) => oracle.q(part)).join('.'),
  types: { text: 'varchar2(100 char)', short: 'char(5 char)', amount: 'number(38, 2)', int: 'number(10)', big: 'number(19)', yes: 'number(1)', day: 'date', local: 'timestamp(6)', moment: 'timestamp(6) with time zone', float: 'binary_double', long: 'clob', photo: 'blob' },
  value: (type, text) =>
    type === 'day' ? `date '${text}'` : type === 'local' ? `timestamp '${text.replace('T', ' ')}'` : type === 'moment' ? `timestamp '${text.replace('T', ' ').replace(/Z$/, ' +00:00')}'` : `'${text.replaceAll("'", "''")}'`,
  yes: (is) => (is ? '1' : '0'),
  dual: ' from dual',
  insertMany: (table, columns, rows) => `insert into ${oracle.t(table)} (${columns.map(oracle.q).join(', ')}) ${rows.map((row) => `select ${row} from dual`).join(' union all ')}`,
}
export const mannerOf = (system: TestSystem): Manner => (system === 'oracle' ? oracle : mysql)

export interface SystemShop extends Manner {
  system: TestSystem
  run(text: string, values?: Array<string | number | null>): Promise<Array<Record<string, unknown>>>
  reader: string
  secret: string
  settings: SqlSettings
  connections: Record<string, { settings: JsonObject; password: string }>
  connector: SqlConnector
  /** Lets the account of the connection read a table, or the one that is named. */
  grant(table: string, right?: string, account?: string): Promise<unknown>
  /** Another account, which may sign in and nothing more. */
  login(name: string): Promise<{ user: string }>
  /** Another schema, which is dropped at the end. */
  makeSchema(name: string): Promise<void>
  close(): Promise<void>
}

/** Says of the schema that a test made it, so that nobody loses one of their own that has this name. */
const MARK = 'made_by_the_tests_of_nexgile'

export async function openSystemShop(system: TestSystem, server: TestDatabase): Promise<SystemShop> {
  const manner = mannerOf(system)
  const { q, t, types, value, yes } = manner
  const admin: Admin = await openAdmin(system, server)
  const isOracle = system === 'oracle'
  const secret = `Shop${randomBytes(8).toString('hex')}`
  const id = randomBytes(3).toString('hex')
  const logins: string[] = []
  const one = async (text: string) => Number(Object.values((await admin.run(text))[0]!)[0])
  const schemas: string[] = []
  const drop = (name: string) => admin.run(isOracle ? `drop user "${name}" cascade` : `drop database ${name}`)
  const makeSchema = async (name: string) => {
    const isThere = await one(isOracle ? `select count(*) from all_users where username = '${name}'` : `select count(*) from information_schema.schemata where schema_name = '${name}'`)
    if (isThere > 0) {
      const isOurs = await one(isOracle ? `select count(*) from all_tables where owner = '${name}' and table_name = '${MARK}'` : `select count(*) from information_schema.tables where table_schema = '${name}' and table_name = '${MARK}'`)
      if (isOurs === 0) throw new Error(`This server has a schema "${name}" that no test made. Take another server for the tests.`)
      await drop(name)
    }
    await admin.run(isOracle ? `create user "${name}" identified by "${secret}" quota unlimited on users` : `create database ${name} character set utf8mb4`)
    schemas.push(name)
    await admin.run(`create table ${t(`${name}.${MARK}`)} (${q('n')} ${types.int})`)
  }
  await makeSchema('shop')
  const login = async (name: string) => {
    const user = `${name}_${id}`
    logins.push(user)
    await admin.run(isOracle ? `create user ${user} identified by "${secret}"` : `create user '${user}'@'%' identified by '${secret}'`)
    if (isOracle) await admin.run(`grant create session to ${user}`)
    else await admin.run(`grant select on shop.${MARK} to '${user}'@'%'`)
    return { user }
  }
  const { user: reader } = await login('reader')
  const to = isOracle ? reader : `'${reader}'@'%'`
  const grant = (table: string, right = 'select', account = to) => admin.run(`grant ${right} on ${t(table)} to ${account}`)
  const odd = isOracle ? "Odd ]name'.x" : 'Odd `name".x'
  const columns: Array<[string, keyof Manner['types'], string?]> = [
    ['order_no', 'text', ' not null primary key'], ['code', 'text'], ['buyer_mail', 'text', ' not null'], ['country', 'short'], ['amount', 'amount'], ['price', 'amount'], ['weight', 'float'], ['placed_at', 'moment'], ['shipped_at', 'local'], ['due', 'day'],
    ['open', 'yes'], ['lines', 'int'], ['big', 'big'], ['photo', 'photo'], ['note', 'long'], [odd, 'text'], ['salary', 'amount'],
  ]
  await admin.run(`create table ${t('shop.orders')} (${columns.map(([name, type, more = '']) => `${q(name)} ${types[type]}${more}`).join(', ')})`)
  await admin.run(manner.insertMany('shop.orders', ['order_no', 'code', 'buyer_mail', 'country', 'amount', 'price', 'open', 'lines'], [`'r-1', 'A', 'mia@acme.test', 'DE', 120.00, 99.5, ${yes(true)}, 2`, `'r-2', 'B', 'mia@acme.test', 'AT', 80.10, 1, ${yes(false)}, 1`, `'r-3', 'C', 'ben@acme.test', 'DE', 5000.01, null, ${yes(true)}, 7`]))
  await admin.run(`create table ${t('shop.tickets')} (${q('id')} ${types.int} primary key, ${q('owner')} varchar(100) not null, ${q('title')} varchar(100) not null)`)
  await admin.run(manner.insertMany('shop.tickets', ['id', 'owner', 'title'], Array.from({ length: 40 }, (_, at) => `${at + 1}, '${(at + 1) % 2 === 0 ? 'mia' : 'ben'}@acme.test', 'Ticket ${at + 1}'`)))
  await admin.run(`create view ${t('shop.ticket_view')} as select ${q('id')}, ${q('owner')} from ${t('shop.tickets')}`)
  for (const [table, rows] of Object.entries({ open_notes: ["1, 'mia@acme.test'", "2, 'ben@acme.test'"], log: [] as string[], hidden: ["1, 'nobody'"] })) {
    await admin.run(`create table ${t(`shop.${table}`)} (${q('id')} ${types.int}, ${q('owner')} varchar(100))`)
    if (rows.length > 0) await admin.run(manner.insertMany(`shop.${table}`, ['id', 'owner'], rows))
  }
  await admin.run(`create table ${t('shop.countries')} (${q('code')} char(2), ${q('name')} varchar(50))`)
  await admin.run(manner.insertMany('shop.countries', ['code', 'name'], ["'DE', 'Germany'"]))
  // Oracle has no right for some columns of a table
  if (isOracle) await grant('shop.orders')
  else await admin.run(`grant select (${columns.map(([name]) => name).filter((name) => name !== 'salary').map(q).join(', ')}) on ${t('shop.orders')} to ${to}`)
  for (const table of ['tickets', 'ticket_view', 'open_notes', 'countries', 'log']) await grant(`shop.${table}`)
  const settings = { system, host: server.host, port: server.port, database: isOracle ? server.service : 'shop', user: reader, tls: 'off' } as SqlSettings
  const connections: SystemShop['connections'] = { warehouse: { settings, password: secret } }
  const connector = createSqlConnector({ connectionOf: (areaId, name) => Promise.resolve(areaId === 'sales' ? (connections[name] ?? null) : null) })
  return {
    ...manner,
    system,
    run: (text, values) => admin.run(text, values),
    reader,
    secret,
    settings,
    connections,
    connector,
    grant,
    login,
    makeSchema,
    async close() {
      connector.close()
      // a session that is just ending still holds its user for a moment
      for (const user of logins) for (let left = 20; ; left--) {
        try {
          await admin.run(isOracle ? `drop user ${user} cascade` : `drop user '${user}'@'%'`)
          break
        } catch (error) {
          if (left === 0) throw error
          await Bun.sleep(100)
        }
      }
      for (const name of schemas) await drop(name)
      await admin.close()
    },
  }
}
