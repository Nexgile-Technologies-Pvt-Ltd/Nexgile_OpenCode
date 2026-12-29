/** The small company of `systems-world.ts` in a made-up warehouse (infra/dev/fake-warehouses), as an administrator would prepare it. */
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import type { SqlEngine } from '@nexgile/agent-ontology/from-sql'
import { startBigQuery, type FakeBigQuery } from '../../../../../../infra/dev/fake-warehouses/bigquery.ts'
import { startDatabricks, type FakeDatabricks } from '../../../../../../infra/dev/fake-warehouses/databricks.ts'
import { startRedshift, type FakeRedshift } from '../../../../../../infra/dev/fake-warehouses/redshift.ts'
import { startSnowflake, type FakeSnowflake } from '../../../../../../infra/dev/fake-warehouses/snowflake.ts'
import type { JsonObject } from '../../../contracts/index.ts'
import type { OpenedDatabase } from '../../../sql-reader/index.ts'
import { askOver } from '../asking.ts'
import { createSqlConnector, type SqlConnection } from '../index.ts'
import { SessionPool } from '../pool.ts'
import { secretOf } from '../secret.ts'
import { SqlSettingsSchema } from '../settings.ts'
import { systemOf } from '../systems.ts'
import type { Manner, SystemShop } from './systems-world.ts'
import { AROUND } from './world.ts'

/** The PostgreSQL that keeps the rows of the made-up warehouses. */
export const storeUrl = (): string => {
  const url = process.env.TEST_DATABASE_URL
  if (!url) throw new Error('The made-up warehouses keep their rows in a PostgreSQL: name one in TEST_DATABASE_URL.')
  return url
}

/** What each made-up warehouse has, whatever it is called. */
interface Fake {
  run(text: string, values?: ReadonlyArray<string | number | null>): Promise<Array<Record<string, unknown>>>
  questions(): Array<{ state: string }>
}
export type WarehouseShop<Of extends Fake = Fake> = SystemShop & Pick<Way<Of>, 'fake' | 'madeAsSaid'>

/** What the product tells an administrator to run, so that an account can only read. */
const statementsFor = (own: JsonObject): string => { const settings = SqlSettingsSchema.parse(own); return systemOf(settings).accountForReading(settings) }

const texts = (text: string): string => `'${text.replaceAll('\\', '\\\\').replaceAll("'", "''")}'`

export const snowflakeManner: Manner = {
  q: (name) => `"${name.replaceAll('"', '""')}"`,
  t: (table) => table.split('.').map((part) => snowflakeManner.q(part)).join('.'),
  types: {
    text: 'varchar(100)', short: 'varchar(5)', amount: 'number(38, 2)', net: 'number(10, 2)', word: 'varchar(10)', wide: 'varchar(10)', int: 'int', big: 'bigint', yes: 'boolean', day: 'date', local: 'timestamp_ntz(6)', moment: 'timestamp_tz(6)', float: 'float', long: 'varchar', photo: 'binary',
  },
  value: (type, text) => (type === 'day' ? `cast('${text}' as date)` : type === 'local' ? `cast('${text.replace('T', ' ')}' as timestamp_ntz)` : type === 'moment' ? `cast('${text.replace('T', ' ').replace(/Z$/, ' +00:00')}' as timestamp_tz)` : texts(text)),
  yes: String,
  dual: '',
  insertMany: (table, columns, rows) => `insert into ${snowflakeManner.t(table)} (${columns.map(snowflakeManner.q).join(', ')}) values ${rows.map((row) => `(${row})`).join(', ')}`,
  key: ' primary key',
  odd: 'Odd "name".x',
  itemsOf: (parameter) => `select value::text from table(flatten(input => parse_json(${parameter})))`,
  // it changes no type into one of another sort
  retype: (table, column, type) => `alter table ${snowflakeManner.t(table)} drop column ${snowflakeManner.q(column)}; alter table ${snowflakeManner.t(table)} add column ${snowflakeManner.q(column)} ${type}`,
  rename: (table, name) => `alter table ${snowflakeManner.t(table)} rename to ${snowflakeManner.t(`${table.split('.')[0]}.${name}`)}`,
  bare: (name) => name.toUpperCase(),
  is: { emptyNothing: false, strictAboutCapitals: true, dayWithTime: false },
}

const slashed = (text: string): string => `'${text.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`
export const databricksManner: Manner = {
  q: (name) => `\`${name.replaceAll('`', '``')}\``,
  t: (table) => table.split('.').map((part) => databricksManner.q(part)).join('.'),
  types: {
    text: 'varchar(100)', short: 'varchar(5)', amount: 'decimal(38,2)', net: 'decimal(10,2)', word: 'varchar(10)', wide: 'varchar(10)', int: 'int', big: 'bigint', yes: 'boolean', day: 'date', local: 'timestamp_ntz', moment: 'timestamp', float: 'double', long: 'string', photo: 'binary',
  },
  value: (type, text) => (type === 'day' ? `cast('${text}' as date)` : type === 'local' ? `cast('${text.replace('T', ' ')}' as timestamp_ntz)` : type === 'moment' ? `cast('${text.replace('T', ' ')}' as timestamp)` : slashed(text)),
  yes: String,
  dual: '',
  insertMany: (table, columns, rows) => `insert into ${databricksManner.t(table)} (${columns.map(databricksManner.q).join(', ')}) values ${rows.map((row) => `(${row})`).join(', ')}`,
  key: ' primary key',
  odd: 'odd "name".x',
  itemsOf: (parameter) => `select explode(from_json(${parameter}, 'array<string>'))`,
  retype: (table, column, type) => `alter table ${databricksManner.t(table)} drop column ${databricksManner.q(column)}; alter table ${databricksManner.t(table)} add column ${databricksManner.q(column)} ${type}`,
  rename: (table, name) => `alter table ${databricksManner.t(table)} rename to ${databricksManner.t(`${table.split('.')[0]}.${name}`)}`,
  bare: (name) => name.toLowerCase(),
  is: { emptyNothing: false, strictAboutCapitals: true, dayWithTime: false },
}

const escaped = (text: string): string => `'${text.replace(/[\\'\n]/g, (sign) => (sign === '\n' ? '\\n' : `\\${sign}`))}'`
export const bigqueryManner: Manner = {
  q: (name) => `\`${name.replace(/[\\`]/g, '\\$&')}\``,
  t: (table) => table.split('.').map((part) => bigqueryManner.q(part)).join('.'),
  types: {
    text: 'string(100)', short: 'string(5)', amount: 'bignumeric(38, 2)', net: 'numeric(10, 2)', word: 'string(10)', wide: 'string(10)', int: 'int64', big: 'int64', yes: 'bool', day: 'date', local: 'datetime', moment: 'timestamp', float: 'float64', long: 'string', photo: 'bytes',
  },
  value: (type, text) => (type === 'day' ? `date '${text}'` : type === 'local' ? `datetime '${text}'` : type === 'moment' ? `timestamp '${text}'` : escaped(text)),
  yes: String,
  dual: '',
  insertMany: (table, columns, rows) => `insert into ${bigqueryManner.t(table)} (${columns.map(bigqueryManner.q).join(', ')}) values ${rows.map((row) => `(${row})`).join(', ')}`,
  key: ' primary key not enforced',
  // it lets no " and no . into the name of a column
  odd: "Odd 'name' & x",
  itemsOf: (parameter) => `select item from unnest(${parameter}) as item`,
  retype: (table, column, type) => `alter table ${bigqueryManner.t(table)} drop column ${bigqueryManner.q(column)}; alter table ${bigqueryManner.t(table)} add column ${bigqueryManner.q(column)} ${type}`,
  rename: (table, name) => `alter table ${bigqueryManner.t(table)} rename to ${bigqueryManner.q(name)}`,
  bare: (name) => name,
  is: { emptyNothing: false, strictAboutCapitals: true, dayWithTime: false },
}

export const redshiftManner: Manner = {
  q: (name) => `"${name.replaceAll('"', '""')}"`,
  t: (table) => table.split('.').map((part) => redshiftManner.q(part)).join('.'),
  types: {
    text: 'varchar(100)', short: 'varchar(5)', amount: 'decimal(38, 2)', net: 'decimal(10, 2)', word: 'varchar(10)', wide: 'varchar(10)', int: 'int', big: 'bigint', yes: 'boolean', day: 'date', local: 'timestamp', moment: 'timestamptz', float: 'double precision', long: 'varchar(65535)', photo: 'varbyte(10)',
  },
  value: (type, text) => (type === 'day' ? `cast('${text}' as date)` : type === 'local' ? `cast('${text.replace('T', ' ')}' as timestamp)` : type === 'moment' ? `cast('${text.replace('T', ' ').replace(/Z$/, '+00')}' as timestamptz)` : texts(text)),
  yes: String,
  dual: '',
  insertMany: (table, columns, rows) => `insert into ${redshiftManner.t(table)} (${columns.map(redshiftManner.q).join(', ')}) values ${rows.map((row) => `(${row})`).join(', ')}`,
  key: ' primary key',
  // it makes small letters of a name in quotes too
  odd: 'odd "name".x',
  itemsOf: (parameter) => parameter,
  retype: (table, column, type) => `alter table ${redshiftManner.t(table)} drop column ${redshiftManner.q(column)}; alter table ${redshiftManner.t(table)} add column ${redshiftManner.q(column)} ${type}`,
  rename: (table, name) => `alter table ${redshiftManner.t(table)} rename to ${redshiftManner.q(name)}`,
  longestText: 65_535,
  bare: (name) => name.toLowerCase(),
  is: { emptyNothing: false, strictAboutCapitals: true, dayWithTime: false },
}

/** The pair of keys of one account: the public one as "create user" takes it. */
export function pairOfKeys(): { secret: string; body: string } {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } })
  return { secret: privateKey, body: publicKey.replace(/-----[^-]+-----|\s/g, '') }
}

type Login = Awaited<ReturnType<SystemShop['login']>>

interface Way<Of extends Fake> {
  fake: Of
  manner: Manner
  settings: JsonObject
  /** Another account, whose connection has no right for a table yet. */
  login(name: string): Promise<Login & { secret: string }>
  grant(table: string, right: string, who: string): Promise<unknown>
  makeSchema(name: string): Promise<unknown>
  dropSchema(name: string): Promise<unknown>
  tablesLike(begin: string): string
  /** The place of a value of `fake.run`, counted from 1. */
  place?(at: number): string
  /** A file with two bytes. */
  bytes?: string
  secretAt?(address: string, secret: string): string
  administrator(): Promise<SqlConnection>
  /** A new account, made with the statements that the product tells an administrator to run. */
  madeAsSaid(): Promise<SqlConnection>
  wrongSecret: string
}

async function openShop<Of extends Fake>({ fake, manner, settings: base, login, grant, makeSchema, dropSchema, tablesLike, administrator, madeAsSaid, wrongSecret, secretAt, place = () => '?', bytes = "x'00ff'" }: Way<Of>): Promise<WarehouseShop<Of>> {
  const { q, t, types, yes } = manner
  const schemas: string[] = []
  const make = async (name: string) => {
    await makeSchema(name)
    schemas.push(name)
  }
  await make('shop')
  const { connect, who, user, secret } = await login('reader')
  const settings = connect.settings as unknown as SystemShop['settings']
  const columns: Array<[string, keyof Manner['types'], string?]> = [
    ['order_no', 'text', ` not null${manner.key}`], ['code', 'text'], ['buyer_mail', 'text', ' not null'], ['country', 'short'], ['amount', 'amount'], ['price', 'amount'], ['weight', 'float'], ['placed_at', 'moment'], ['shipped_at', 'local'], ['due', 'day'],
    ['open', 'yes'], ['lines', 'int'], ['big', 'big'], ['photo', 'photo'], ['note', 'long'], [manner.odd, 'text'], ['salary', 'amount'],
  ]
  const person = types.text
  await fake.run(`create table ${t('shop.orders')} (${columns.map(([name, type, more = '']) => `${q(name)} ${types[type]}${more}`).join(', ')})`)
  await fake.run(manner.insertMany('shop.orders', ['order_no', 'code', 'buyer_mail', 'country', 'amount', 'price', 'open', 'lines'], [`'r-1', 'A', 'mia@acme.test', 'DE', 120.00, 99.5, ${yes(true)}, 2`, `'r-2', 'B', 'mia@acme.test', 'AT', 80.10, 1, ${yes(false)}, 1`, `'r-3', 'C', 'ben@acme.test', 'DE', 5000.01, null, ${yes(true)}, 7`]))
  await fake.run(`create table ${t('shop.tickets')} (${q('id')} ${types.int}${manner.key}, ${q('owner')} ${person} not null, ${q('title')} ${person} not null)`)
  await fake.run(manner.insertMany('shop.tickets', ['id', 'owner', 'title'], Array.from({ length: 40 }, (_, at) => `${at + 1}, '${(at + 1) % 2 === 0 ? 'mia' : 'ben'}@acme.test', 'Ticket ${at + 1}'`)))
  await fake.run(`create view ${t('shop.ticket_view')} as select ${q('id')}, ${q('owner')} from ${t('shop.tickets')}`)
  for (const [table, rows] of Object.entries({ open_notes: ["1, 'mia@acme.test'", "2, 'ben@acme.test'"], log: [] as string[], hidden: ["1, 'nobody'"] })) {
    await fake.run(`create table ${t(`shop.${table}`)} (${q('id')} ${types.int}, ${q('owner')} ${person})`)
    if (rows.length > 0) await fake.run(manner.insertMany(`shop.${table}`, ['id', 'owner'], rows))
  }
  await fake.run(`create table ${t('shop.countries')} (${q('code')} ${types.short}, ${q('name')} ${person})`)
  await fake.run(manner.insertMany('shop.countries', ['code', 'name'], ["'DE', 'Germany'"]))
  const allow = (table: string, right = 'select', account = who) => grant(table, right, account)
  for (const table of ['orders', 'tickets', 'ticket_view', 'open_notes', 'countries', 'log']) await allow(`shop.${table}`)
  const connections: SystemShop['connections'] = { warehouse: connect as SystemShop['connections'][string] }
  const connector = createSqlConnector({ connectionOf: (areaId, name) => Promise.resolve(areaId === 'sales' ? (connections[name] ?? null) : null) })
  return {
    ...manner,
    fake,
    system: base.system as SqlEngine,
    run: (text, values) => fake.run(text, values),
    insert(table, row, file) {
      const names = Object.keys(row)
      return fake.run(`insert into ${t(table)} (${[...names, ...(file === undefined ? [] : [file])].map(q).join(', ')}) values (${[...names.map((_, at) => place(at + 1)), ...(file === undefined ? [] : [bytes])].join(', ')})`, Object.values(row))
    },
    tablesLike: async (begin) => Number(Object.values((await fake.run(tablesLike(begin)))[0]!)[0]),
    administrator: await administrator(),
    madeAsSaid,
    wrongSecret,
    reader: user,
    secret,
    ...(secretAt && { secretAt: (address: string) => secretAt(address, secret) }),
    settings,
    connections,
    connector,
    grant: allow,
    login,
    makeSchema: make,
    async close() {
      connector.close()
      for (const name of schemas) await dropSchema(name)
    },
  }
}

/** A Snowflake whose tables stand in "world"."shop". Each shop has roles and users of its own. */
export async function openSnowflakeShop(fake: FakeSnowflake): Promise<WarehouseShop<FakeSnowflake>> {
  const id = randomBytes(3).toString('hex')
  const address = new URL(fake.url)
  const warehouse = `asks_${id}`.toUpperCase()
  await fake.run(`create warehouse ${warehouse}`)
  const settings: JsonObject = { system: 'snowflake', host: address.hostname, port: Number(address.port), tls: 'off', account: 'ACME-EU1', warehouse, database: fake.database, schema: 'shop', sign_in: 'key_pair', most_seconds: 5 }
  const login = async (name: string) => {
    const own = `${name}_${id}`.toUpperCase()
    const { secret, body } = pairOfKeys()
    await fake.run(`create role ${own}; create user ${own} type = service default_role = ${own} default_secondary_roles = () rsa_public_key = '${body}'; grant role ${own} to user ${own}; grant usage on warehouse ${warehouse} to role ${own}; grant usage on database ${fake.database} to role ${own}`)
    return {
      user: own,
      who: own,
      secret,
      connect: { settings: { ...settings, user: own, role: own }, password: secret },
      async change() {
        const next = pairOfKeys()
        await fake.run(`alter user ${own} set rsa_public_key = '${next.body}'`)
        return next.secret
      },
    }
  }
  return await openShop({
    fake, manner: snowflakeManner, settings, login,
    grant: (table, right, who) => fake.run(`grant ${right} on table ${snowflakeManner.t(table)} to role ${who}`),
    makeSchema: (name) => fake.run(`create schema "${name}"`),
    dropSchema: (name) => fake.run(`drop schema "${name}" cascade`),
    tablesLike: (begin) => `select count(*) from information_schema.tables where startswith(table_name, '${begin}')`,
    async administrator() {
      const { connect, who } = await login('admin')
      await fake.run(`grant role accountadmin to user ${who}`)
      return { ...connect, settings: { ...connect.settings, role: 'ACCOUNTADMIN' } }
    },
    async madeAsSaid() {
      const { secret, body } = pairOfKeys()
      await fake.run(statementsFor({ ...settings, user: 'x' }).replace(/<the public key[^>]*>/, body))
      return { settings: { ...settings, user: 'NEXGILE_READER', role: 'NEXGILE_READER', warehouse: 'NEXGILE_WH' }, password: secret }
    },
    wrongSecret: pairOfKeys().secret,
  })
}

/** A Databricks whose tables stand in world.shop. Each shop has service principals of its own. */
export async function openDatabricksShop(fake: FakeDatabricks): Promise<WarehouseShop<FakeDatabricks>> {
  const address = new URL(fake.url)
  const settings: JsonObject = { system: 'databricks', host: address.hostname, port: Number(address.port), tls: 'off', warehouse_id: fake.warehouse.id, catalog: fake.catalog, schema: 'shop', most_seconds: 5 }
  const { t, q } = databricksManner
  const login = async (name: string) => {
    const id = `${name}-${randomBytes(6).toString('hex')}`
    const secret = `dose${randomBytes(16).toString('hex')}`
    await fake.run(`create service principal \`${id}\` secret '${secret}'; grant use catalog on catalog ${q(fake.catalog)} to ${q(id)}`)
    return {
      user: id, who: id, secret,
      connect: { settings: { ...settings, client_id: id }, password: secret },
      async change() {
        const next = `dose${randomBytes(16).toString('hex')}`
        await fake.run(`alter service principal \`${id}\` secret '${next}'`)
        return next
      },
    }
  }
  return await openShop({
    fake, manner: databricksManner, settings, login,
    place: (at) => `:p${at}`,
    grant: (table, right, who) => fake.run(`grant ${right} on table ${t(table)} to ${q(who)}`),
    makeSchema: (name) => fake.run(`create schema ${q(name)}`),
    dropSchema: (name) => fake.run(`drop schema ${q(name)} cascade`),
    tablesLike: (begin) => `select count(*) as n from information_schema.tables where startswith(table_name, '${begin.toLowerCase()}')`,
    async administrator() {
      const { connect, who } = await login('admin')
      await fake.run(`grant all privileges on catalog ${q(fake.catalog)} to ${q(who)}`)
      return connect
    },
    async madeAsSaid() {
      const [id, secret] = [`said-${randomBytes(6).toString('hex')}`, `dose${randomBytes(16).toString('hex')}`]
      const own = { ...settings, client_id: id }
      await fake.run(`create service principal ${q(id)} secret '${secret}'; ${statementsFor(own)}`)
      return { settings: own, password: secret }
    },
    wrongSecret: 'dose-wrong',
  })
}

/** A BigQuery whose tables stand in the data set "shop". Each shop has service accounts of its own. */
export async function openBigQueryShop(fake: FakeBigQuery): Promise<WarehouseShop<FakeBigQuery>> {
  const address = new URL(fake.url)
  const settings: JsonObject = { system: 'bigquery', project: fake.project, dataset: 'shop', location: fake.location, host: address.hostname, port: Number(address.port), tls: 'off', sign_in: 'key', most_seconds: 5 }
  const { t } = bigqueryManner
  let reader = ''
  /** With a role on a table alone nobody hears which tables there are. */
  const looksInto = (schema: string) => fake.run(`grant \`roles/bigquery.metadataViewer\` on schema ${schema} to "serviceAccount:${reader}"`)
  const login = async (name: string) => {
    const email = `${name}-${randomBytes(6).toString('hex')}@${fake.project}.iam.gserviceaccount.com`
    await fake.run(`create service account \`${email}\``)
    if (name === 'reader') {
      reader = email
      await looksInto('shop')
    }
    const secret = JSON.stringify(fake.keyOf(email))
    return { user: email, who: email, secret, connect: { settings, password: secret }, change: () => Promise.resolve(JSON.stringify(fake.keyOf(email, true))) }
  }
  const wrong = await login('gone')
  await wrong.change()
  return await openShop({
    fake, manner: bigqueryManner, settings, login,
    // the file of the key names the address that gives the token
    secretAt: (address, secret) => JSON.stringify({ ...(JSON.parse(secret) as object), token_uri: `${address}/_sign-in/token` }),
    place: (at) => `@p${at}`,
    bytes: "b'\\x00\\xff'",
    grant: (table, right, who) => fake.run(`grant \`roles/bigquery.${/^select$/i.test(right) ? 'dataViewer' : 'dataEditor'}\` on table ${t(table)} to "serviceAccount:${who}"`),
    async makeSchema(name) {
      await fake.run(`create schema ${bigqueryManner.q(name)}`)
      if (reader !== '') await looksInto(name)
    },
    dropSchema: (name) => fake.run(`drop schema ${bigqueryManner.q(name)} cascade`),
    tablesLike: (begin) => `select count(*) as n from shop.INFORMATION_SCHEMA.TABLES where starts_with(table_name, '${begin}')`,
    async administrator() {
      const { connect, who } = await login('admin')
      await fake.run(`grant \`roles/bigquery.dataOwner\` on schema shop to "serviceAccount:${who}"`)
      return connect
    },
    async madeAsSaid() {
      const name = `said-${randomBytes(6).toString('hex')}`
      await fake.run(statementsFor(settings).replaceAll('nexgile-reader', name).replace('and in BigQuery: ', ''))
      return { settings, password: JSON.stringify(fake.keyOf(`${name}@${fake.project}.iam.gserviceaccount.com`)) }
    },
    wrongSecret: wrong.secret,
  })
}

const goodPassword = (): string => `Pass1${randomBytes(12).toString('hex')}`

/** A Redshift whose tables stand in world.shop. Each shop has users of its own. */
export async function openRedshiftShop(fake: FakeRedshift): Promise<WarehouseShop<FakeRedshift>> {
  const settings: JsonObject = { system: 'redshift', host: fake.host, port: fake.port, tls: 'off', database: fake.database, schema: 'shop', most_seconds: 5 }
  const { t, q } = redshiftManner
  // as the product says it: until then everybody may make tables there
  await fake.run('revoke create on schema public from public')
  const login = async (name: string) => {
    const [user, secret] = [`${name}_${randomBytes(3).toString('hex')}`, goodPassword()]
    await fake.run(`create user ${user} password '${secret}'; grant usage on schema shop to ${user}`)
    return {
      user, who: user, secret,
      connect: { settings: { ...settings, user }, password: secret },
      async change() {
        const next = goodPassword()
        await fake.run(`alter user ${user} password '${next}'`)
        return next
      },
    }
  }
  return await openShop({
    fake, manner: redshiftManner, settings, login,
    place: (at) => `$${at}`,
    bytes: "from_hex('00ff')",
    grant: (table, right, who) => fake.run(`grant usage on schema ${q(table.split('.')[0]!)} to ${who}; grant ${right} on ${t(table)} to ${who}`),
    makeSchema: (name) => fake.run(`create schema ${q(name)}`),
    dropSchema: (name) => fake.run(`drop schema ${q(name)} cascade`),
    tablesLike: (begin) => `select count(*) as n from pg_class where left(relname, ${begin.length}) = '${begin}'`,
    async administrator() {
      const [user, password] = [`admin_${randomBytes(3).toString('hex')}`, goodPassword()]
      await fake.run(`create user ${user} password '${password}' createuser`)
      return { settings: { ...settings, user }, password }
    },
    async madeAsSaid() {
      const password = goodPassword()
      const own = { ...settings, user: 'nexgile_reader' }
      await fake.run(statementsFor(own).replace('<a long password>', password))
      return { settings: own, password }
    },
    wrongSecret: 'Wrong-Password1',
  })
}

/** What a draft and the checks of the map ask a warehouse with, and beside it the way for a question of a test. */
export function openedOver({ settings: own, password }: SqlConnection): OpenedDatabase {
  const settings = SqlSettingsSchema.parse(own)
  const { open, reader, rows, title } = systemOf(settings)
  const around = { ...AROUND, kept: new Map<string, unknown>() }
  const pool = new SessionPool(4, (signal) => open(settings, secretOf(settings, password), signal, around))
  const connection = askOver(pool, { connections: 4, timeoutMs: 15_000, waitMs: 10_000, title })
  return { reader: reader(connection, 'made-up'), rows: rows(connection), connection, close: async () => pool.close() }
}

export const startWarehouse = {
  snowflake: () => startSnowflake({ url: storeUrl() }),
  databricks: () => startDatabricks({ url: storeUrl() }),
  bigquery: () => startBigQuery({ url: storeUrl() }),
  redshift: () => startRedshift({ url: storeUrl() }),
}
