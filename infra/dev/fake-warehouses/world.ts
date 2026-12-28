/**
 * One small shop in each of the four made-up warehouses, with an account that may only read and one that may write: for the program of `agents:dev`
 * (`../fake-warehouses.ts`) and for tests of pages. Every warehouse has the same rows, so whoever asks two of them the same can compare.
 */
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { type FakeBigQuery, startBigQuery } from './bigquery.ts'
import type { AskedQuestion, FaultOrder } from './core.ts'
import { type FakeDatabricks, startDatabricks } from './databricks.ts'
import { type FakeRedshift, startRedshift } from './redshift.ts'
import { type FakeSnowflake, startSnowflake } from './snowflake.ts'

export type SystemName = 'snowflake' | 'databricks' | 'bigquery' | 'redshift'
export const SYSTEM_NAMES: readonly SystemName[] = ['snowflake', 'databricks', 'bigquery', 'redshift']

/** What somebody types into the page "Add a database". */
export interface Login {
  settings: Record<string, string | number>
  /** The parts of its secret. */
  secret: Record<string, string>
}
export interface MadeUpWarehouse {
  /** With every right, in the words of the vendor. */
  run(text: string): Promise<unknown>
  questions(): AskedQuestion[]
  order(order: FaultOrder): void
  settle(): void
  called(): number
  /** Nobody has asked for a while: the next question waits so long. */
  sleep(ms: number): void
  /** May read the tables of the schema "shop", and nothing else. */
  reads: Login
  /** May also add an order, which a connection must not. */
  writes: Login
}
export interface Warehouses extends Record<SystemName, MadeUpWarehouse> {
  fakes: { snowflake: FakeSnowflake; databricks: FakeDatabricks; bigquery: FakeBigQuery; redshift: FakeRedshift }
  close(): Promise<void>
}
/** What stays the same over a new start, so that a connection that somebody saved still works. */
export interface Kept {
  key: { secret: string; body: string }
  secrets: Record<'reads' | 'writes', string>
}
export function newKept(): Kept {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } })
  const word = (): string => `Made1up${randomBytes(12).toString('hex')}`
  return { key: { secret: privateKey, body: publicKey.replace(/-----[^-]+-----|\s/g, '') }, secrets: { reads: word(), writes: word() } }
}

const COUNTRIES = ['DE', 'AT', 'CH', 'FR']
const NAMES = ['Weber Printing', 'Müller & Sons', 'Berg Garden', 'Côté Paper']
/** 120 orders of four customers, the same at each start. `details` is an object, so an answer has one too. */
export const ORDERS = Array.from({ length: 120 }, (_, at) => ({
  order_no: `A-${1000 + at}`,
  customer_no: `C-${1 + (at % 4)}`,
  country: COUNTRIES[at % 4]!,
  amount: ((at * 3791) % 90_000) / 100 + 10,
  is_open: at % 3 === 0,
  placed_at: new Date(Date.UTC(2026, 10, 1) + at * 7 * 3_600_000).toISOString().slice(0, 19).replace('T', ' '),
  details: { gift: at % 10 === 0, items: 1 + (at % 5) },
}))

interface Words {
  text: string
  amount: string
  yes: string
  moment: string
  object: string
  /** `2026-11-01 07:00:00`, in UTC. */
  momentOf(text: string): string
  objectOf(value: { gift: boolean; items: number }): string
}
/** The statements that make the two tables. In capitals where the vendor makes capitals of a name without quotes. */
function shopIn({ text, amount, yes, moment, object, momentOf, objectOf }: Words): string[] {
  const row = ({ order_no, customer_no, country, amount: value, is_open, placed_at, details }: (typeof ORDERS)[number]): string =>
    `select '${order_no}', '${customer_no}', '${country}', cast(${value.toFixed(2)} as ${amount}), ${is_open}, ${momentOf(placed_at)}, ${objectOf(details)}`
  return [
    `create table shop.customers (customer_no ${text} not null, name ${text} not null, country ${text})`,
    `insert into shop.customers (customer_no, name, country) values ${NAMES.map((name, at) => `('C-${at + 1}', '${name}', '${COUNTRIES[at]}')`).join(', ')}`,
    `create table shop.orders (order_no ${text} not null, customer_no ${text}, country ${text}, amount ${amount}, is_open ${yes}, placed_at ${moment}, details ${object})`,
    `insert into shop.orders (order_no, customer_no, country, amount, is_open, placed_at, details) ${ORDERS.map(row).join(' union all ')}`,
  ]
}
const inJson = (value: object): string => `parse_json('${JSON.stringify(value)}')`

/** `ports`: of Snowflake, Databricks, BigQuery, Redshift, and of the services of AWS that give a password for Redshift. */
export async function startWarehouses({ url, ports, kept = newKept() }: { url: string; ports?: readonly [number, number, number, number, number]; kept?: Kept }): Promise<Warehouses> {
  const [snowflakeAt, databricksAt, bigqueryAt, redshiftAt, awsAt] = ports ?? []
  const at = <Name extends string>(name: Name, port: number | undefined) => (port === undefined ? {} : ({ [name]: port } as Record<Name, number>))
  const [snowflake, databricks, bigquery, redshift] = await Promise.all([
    startSnowflake({ url, ...at('port', snowflakeAt) }),
    startDatabricks({ url, ...at('port', databricksAt) }),
    startBigQuery({ url, ...at('port', bigqueryAt) }),
    startRedshift({ url, ...at('port', redshiftAt), ...at('apiPort', awsAt) }),
  ])
  const { key, secrets } = kept
  const placeOf = ({ port }: { port: number }) => ({ host: '127.0.0.1', port, tls: 'off' })
  const inOrder = async (fake: { run(text: string): Promise<unknown> }, statements: string[]): Promise<void> => {
    for (const statement of statements) await fake.run(statement)
  }

  const ofSnowflake = async (): Promise<MadeUpWarehouse> => {
    await inOrder(snowflake, ['create schema shop', ...shopIn({ text: 'varchar(100)', amount: 'number(12, 2)', yes: 'boolean', moment: 'timestamp_tz', object: 'variant', momentOf: (text) => `cast('${text} +00:00' as timestamp_tz)`, objectOf: inJson }), 'create warehouse asks'])
    const login = async (name: 'reads' | 'writes', more = ''): Promise<Login> => {
      const own = `nexgile_${name}`.toUpperCase()
      await snowflake.run(`create role ${own}; create user ${own} type = service default_role = ${own} default_secondary_roles = () rsa_public_key = '${key.body}'; grant role ${own} to user ${own}; grant usage on warehouse asks to role ${own}; grant usage on database ${snowflake.database} to role ${own}; grant usage on schema shop to role ${own}; grant select on table shop.orders to role ${own}; grant select on table shop.customers to role ${own}${more && `; grant ${more} on table shop.orders to role ${own}`}`)
      return { settings: { system: 'snowflake', ...placeOf(snowflake), account: 'ACME-EU1', warehouse: 'ASKS', database: snowflake.database, schema: 'SHOP', user: own, role: own }, secret: { private_key: key.secret } }
    }
    const warehouse = snowflake.warehouse('ASKS')
    return { ...by(snowflake), sleep: (ms) => void Object.assign(warehouse, { state: 'SUSPENDED', wakesInMs: ms }), reads: await login('reads'), writes: await login('writes', 'insert') }
  }
  const ofDatabricks = async (): Promise<MadeUpWarehouse> => {
    const object = 'struct<gift:boolean,items:int>'
    await inOrder(databricks, ['create schema shop', ...shopIn({ text: 'string', amount: 'decimal(12,2)', yes: 'boolean', moment: 'timestamp', object, momentOf: (text) => `cast('${text}Z' as timestamp)`, objectOf: (value) => `from_json('${JSON.stringify(value)}', '${object}')` })])
    const login = async (name: 'reads' | 'writes', more = ''): Promise<Login> => {
      const own = `nexgile-${name}`
      await databricks.run(`create service principal \`${own}\` secret '${secrets[name]}'; grant use catalog on catalog ${databricks.catalog} to \`${own}\`; grant use schema on schema shop to \`${own}\`; grant select on table shop.orders to \`${own}\`; grant select on table shop.customers to \`${own}\`${more && `; grant ${more} on table shop.orders to \`${own}\``}`)
      return { settings: { system: 'databricks', ...placeOf(databricks), warehouse_id: databricks.warehouse.id, catalog: databricks.catalog, schema: 'shop', client_id: own }, secret: { client_secret: secrets[name] } }
    }
    return { ...by(databricks), sleep: (ms) => void Object.assign(databricks.warehouse, { state: 'STOPPED', startsInMs: ms }), reads: await login('reads'), writes: await login('writes', 'modify') }
  }
  const ofBigQuery = async (): Promise<MadeUpWarehouse> => {
    await inOrder(bigquery, ['create schema shop', ...shopIn({ text: 'string', amount: 'numeric(12, 2)', yes: 'bool', moment: 'timestamp', object: 'struct<gift bool, items int64>', momentOf: (text) => `timestamp '${text}+00'`, objectOf: ({ gift, items }) => `struct(${gift} as gift, ${items} as items)` })])
    const login = async (name: 'reads' | 'writes', more = 'dataViewer'): Promise<Login> => {
      const email = `nexgile-${name}@${bigquery.project}.iam.gserviceaccount.com`
      await bigquery.run(`create service account \`${email}\`; grant \`roles/bigquery.metadataViewer\` on schema shop to "serviceAccount:${email}"; grant \`roles/bigquery.dataViewer\` on table shop.customers to "serviceAccount:${email}"; grant \`roles/bigquery.${more}\` on table shop.orders to "serviceAccount:${email}"`)
      return { settings: { system: 'bigquery', project: bigquery.project, dataset: 'shop', location: bigquery.location, ...placeOf(bigquery), sign_in: 'key' }, secret: { key: JSON.stringify(bigquery.keyOf(email)) } }
    }
    return { ...by(bigquery), sleep: (ms) => void (bigquery.waitsMs = ms), reads: await login('reads'), writes: await login('writes', 'dataEditor') }
  }
  const ofRedshift = async (): Promise<MadeUpWarehouse> => {
    await inOrder(redshift, ['revoke create on schema public from public', 'create schema shop', ...shopIn({ text: 'varchar(100)', amount: 'decimal(12, 2)', yes: 'boolean', moment: 'timestamptz', object: 'super', momentOf: (text) => `cast('${text}+00' as timestamptz)`, objectOf: (value) => `json_parse('${JSON.stringify(value)}')` })])
    const login = async (name: 'reads' | 'writes', more = ''): Promise<Login> => {
      const own = `nexgile_${name}`
      await redshift.run(`create user ${own} password '${secrets[name]}'; grant usage on schema shop to ${own}; grant select on shop.orders to ${own}; grant select on shop.customers to ${own}${more && `; grant ${more} on shop.orders to ${own}`}`)
      return { settings: { system: 'redshift', host: redshift.host, port: redshift.port, tls: 'off', database: redshift.database, schema: 'shop', user: own }, secret: { password: secrets[name] } }
    }
    return { ...by(redshift), sleep: (ms) => redshift.sleep(ms), reads: await login('reads'), writes: await login('writes', 'insert') }
  }
  const [ofSnow, ofBricks, ofGoogle, ofAws] = await Promise.all([ofSnowflake(), ofDatabricks(), ofBigQuery(), ofRedshift()])
  const fakes = { snowflake, databricks, bigquery, redshift }
  return {
    snowflake: ofSnow, databricks: ofBricks, bigquery: ofGoogle, redshift: ofAws, fakes,
    close: async () => void (await Promise.all(Object.values(fakes).map((fake) => fake.close()))),
  }
}
type Fake = Warehouses['fakes'][SystemName]
const by = (fake: Fake): Pick<MadeUpWarehouse, 'run' | 'questions' | 'order' | 'settle' | 'called'> => ({ run: (text) => fake.run(text), questions: () => fake.questions(), order: (order) => fake.order(order), settle: () => fake.settle(), called: () => fake.called() })
