/** `connection:prove database <system>` (RDY-4): one database, with a second login that may make a schema, with a schema that somebody has made, or without one. */
import { createSqlConnector, type SqlSettings, SqlSettingsSchema, settingsProblem } from '../../../packages/agent-runtime/src/connectors/sql/index.ts'
import { isApp, type SystemName } from '../../../packages/agent-runtime/src/connectors/sql/settings.ts'
import { SYSTEMS } from '../../../packages/agent-runtime/src/connectors/sql/systems.ts'
import type { Around } from '../../../packages/agent-runtime/src/connectors/sql/driver.ts'
import { databaseDoor, databasePlan, newPlace, proofWithSetup, readerIn, scriptOf, type Setup, statementsToDrop, withSetup } from '../../../packages/agent-runtime/src/connectors/sql/proof/index.ts'
import { Proof } from '../../../packages/agent-runtime/src/proof/index.ts'
import { CannotSignIn } from '../cannot-sign-in.ts'
import { secretFor, settingsIn, wrongIn } from './files.ts'
import type { Asked, Prepared } from './prepared.ts'

export const DATABASES = Object.keys(SYSTEMS) as SystemName[]
export const titleOfDatabase = (system: SystemName): string => SYSTEMS[system].title
const NAME = /^[a-z][a-z0-9_]{0,40}$/
/** Of an object of a system that is no database: `Account`, `API_SALES_ORDER_SRV.A_SalesOrder`. */
const OBJECT = /^[A-Za-z][\w.]{0,120}$/
const CONNECTION = 'to-prove'

function settingsOf(system: SystemName, file: string | undefined, option: string): SqlSettings {
  const given = { system, ...settingsIn(file, option, EXAMPLES[system]) }
  if (given.system !== system) throw wrongIn(file!, `it is for ${String(given.system)}, and not for ${system}.`)
  const problem = settingsProblem(given)
  if (problem !== null) throw wrongIn(file!, problem)
  return SqlSettingsSchema.parse(given)
}
/** The account as the database calls it, so that it may read the tables of the check. */
function readerOf(settings: SqlSettings, reader: string | undefined, secret: string | null = null): string | null {
  const known = reader ?? (settings.system === 'bigquery' ? mailIn(secret) : readerIn(settings))
  if (known === undefined) throw new CannotSignIn(`Say with "--reader" what ${titleOfDatabase(settings.system)} calls the account of the connection, so that it may read the tables of the check.`)
  return known
}
/** The file with a key of Google says whose it is. */
function mailIn(secret: string | null): string | undefined {
  try {
    return (JSON.parse(secret ?? '') as { client_email?: string }).client_email
  } catch {
    return undefined
  }
}
const placeOf = (settings: SqlSettings): Prepared['place'] => {
  const all = settings as { host?: string; port?: number; database?: string; catalog?: string; project?: string; region?: string }
  const at = all.host ?? all.project ?? all.region ?? settings.system
  const name = all.database ?? all.catalog ?? all.project ?? at
  return { id: `${settings.system} ${at}${all.port === undefined ? '' : `:${all.port}`} ${name}`, name }
}

export async function prepareDatabase({ system: asked, terminal, fetch, options }: Asked): Promise<Prepared> {
  const system = asked as SystemName
  const { title } = SYSTEMS[system]
  const { schema, setup: setupFile, 'reads-only': isReadsOnly, 'clean-up': isCleanUp } = options
  const isOfApp = isApp(system)
  if (isOfApp && (setupFile !== undefined || isCleanUp)) throw new CannotSignIn(`Nothing is ever made in ${title}, so the check has no second login there. Name an object whose records it may read with "--schema".`)
  if (isOfApp && schema !== undefined && !OBJECT.test(schema)) throw new CannotSignIn('Write the name of one object, such as "Account" or "API_SALES_ORDER_SRV.A_SalesOrder".')
  if (!isOfApp && schema !== undefined && !NAME.test(schema)) throw new CannotSignIn('The name of the schema has small letters, digits and "_", and at most 41 of them.')
  if ([schema !== undefined, setupFile !== undefined, isReadsOnly].filter(Boolean).length > 1) throw new CannotSignIn('Take one of "--setup", "--schema" and "--reads-only".')
  if (isCleanUp && setupFile === undefined) throw new CannotSignIn('Only the login that may make a schema can take one away: name its settings with "--setup".')
  const settings = settingsOf(system, options.settings, 'settings')
  const own = setupFile === undefined ? null : settingsOf(system, setupFile, 'setup')
  const place = placeOf(settings)
  if (own && placeOf(own).id !== place.id) throw new CannotSignIn('Both logins have to lead to the same database.')
  const password = await secretFor(terminal, 'sql', settings, 'the connection')
  const reader = own && !isCleanUp ? readerOf(settings, options.reader, password) : null
  const setup: Setup | null = own && { settings: own, password: (await secretFor(terminal, 'sql', own, 'the login that may make a schema')) ?? '', reader, around: aroundWith(fetch) }

  const connector = createSqlConnector({ connectionOf: () => Promise.resolve({ settings, password: password ?? '' }), fetch })
  const door = databaseDoor(connector, { areaId: 'check', connection: CONNECTION, settings })
  return {
    system, title, with: 'real_account', place, makes: setup !== null,
    says: isOfApp ? [`The check only reads there: ${schema === undefined ? (system === 'sap' ? 'without "--schema" and the name of an entity set it only signs in' : 'the people or groups of the system') : `the records of "${schema}"`}. What it reads stands nowhere.`] : setup ? ['The check makes a schema there, called "nexgile_check_" with a number, writes some tables with made-up rows into it, and takes it away again. Everywhere else it only reads.']
      : schema === undefined ? ['The check only reads there, and it reads nothing that is yours: only values that it writes into its questions.', ...(isReadsOnly ? [] : ['For everything that needs tables, name a second login with "--setup", or a schema with "--schema". "--script" writes what an administrator runs for it.'])]
        : [`The check only reads there, and nothing outside the schema "${schema}".`],
    begin: (more) => (setup ? proofWithSetup({ door, setup, ...more }) : new Proof(databasePlan({ door, place: schema === undefined ? null : { name: schema, isMade: false } }), more)),
    ...(setup && { clear: (names, signal) => clear(setup, names, signal) }),
    close: () => Promise.resolve(connector.close()),
  }
}
const aroundWith = (fetch: Asked['fetch']): Around => ({ fetch, now: () => new Date(), kept: new Map(), area: 'check' })
async function clear({ settings, password, around }: Setup, names: readonly string[], signal: AbortSignal): Promise<string[]> {
  const left: string[] = []
  for (const name of names) await withSetup(settings, password, around, statementsToDrop({ system: settings.system, name }), signal).catch(() => left.push(name))
  return left
}

/** What an administrator runs, when nobody gives a login that may make a schema. */
export function scriptFor(asked: string, { settings: file, reader, schema = newPlace() }: Pick<Asked['options'], 'settings' | 'reader' | 'schema'>): { name: string; make: string[]; drop: string[] } {
  const system = asked as SystemName
  const settings = settingsOf(system, file, 'settings')
  if (!NAME.test(schema)) throw new CannotSignIn('The name of the schema has small letters, digits and "_", and at most 41 of them.')
  return { name: schema, ...scriptOf(settings, schema, readerOf(settings, reader)!)! }
}

const example = (...lines: string[]): string => `${lines.join('\n')}\n`
const onServer = example('host: db.example.com', 'database: shop', 'user: nexgile_reader')
export const EXAMPLES: Readonly<Record<SystemName, string>> = {
  postgresql: onServer, mysql: onServer, mariadb: onServer, sqlserver: onServer, oracle: onServer, mongodb: onServer,
  snowflake: example('host: example-eu1.snowflakecomputing.com', 'database: SHOP', 'warehouse: NEXGILE_WH', 'role: NEXGILE_READER', 'user: NEXGILE_READER'),
  databricks: example('host: example-eu1.cloud.databricks.com', 'warehouse_id: 0123456789abcdef', 'catalog: shop', 'client_id: 00000000-0000-0000-0000-000000000000'),
  bigquery: example('project: example-shop', 'location: europe-west3', 'sign_in: key'),
  redshift: example('host: example.abc123.eu-central-1.redshift.amazonaws.com', 'database: shop', 'user: nexgile_reader'),
  dynamodb: example('region: eu-central-1', 'sign_in: access_key'),
  salesforce: example('host: example.my.salesforce.com', 'client_id: 3MVG9example'),
  sap: example('host: sap.example.com', 'services: /sap/opu/odata/sap/API_SALES_ORDER_SRV', 'user: NEXGILE_READER'),
  servicenow: example('host: example.service-now.com', 'sign_in: oauth', 'client_id: 0123456789abcdef'),
  dynamics: example('host: example.crm4.dynamics.com', 'tenant: example.com', 'client_id: 00000000-0000-0000-0000-000000000000'),
}
