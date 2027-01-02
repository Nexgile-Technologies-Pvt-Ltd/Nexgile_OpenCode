/**
 * The settings of a connection of the kind `sql`: where the database is and how it is asked. The password is no part of them.
 *
 * Each system has fields of its own beside the ones that all have. `databaseForms` (forms.ts) makes the form of a page from the same schemas.
 */
import { usualWay } from '@nexgile/agent-connectors/secrets'
import { z } from 'zod'
import { isTimeZone, PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { AwsSignInSchema } from '../http/sign-ins/settings.ts'
import { MACHINE, PLAIN_MACHINE } from '../machine.ts'
import { isService } from './apps/service-path.ts'
import { AuthoritySchema, addressSchema, KeptForOthersSchema, line as wordSchema, PerDaySchema, problemIn, TlsSchema } from '../settings.ts'

/** The limits of one question at a warehouse when nothing is written. */
export const MOST_SECONDS = 20
export const MOST_MEGABYTES = 500

const line = (max: number) => z.string().min(1).max(max).regex(/^[^\p{Cc}]*$/u, 'Write one line.')

export const DEFAULT_AT_ONCE = 5

const machine = line(255).regex(MACHINE, 'Write only the name or the address of the machine, without "//" and without a port.')

const port = z.int().min(1).max(65_535).optional()
/** What all of them have at the end, wherever they are. */
const everywhere = {
  ca: AuthoritySchema.optional(),
  /** The zone of times that the database keeps without one. */
  time_zone: z.string().refine(isTimeZone, 'Write a name of the time zone database, such as "Europe/Berlin".').optional(),
  /** Reads at the same time. The others wait. Without it: `DEFAULT_AT_ONCE`. */
  at_once: z.int().min(1).max(50).optional(),
}
/** The most rows that one read may ask for, whatever stands in its file. */
const mostRows = { most_rows: z.int().min(1).max(PACKAGE_LIMITS.readRows).meta({ usual: PACKAGE_LIMITS.readRows }).optional() }

/** What every database on a machine with an address has, in the order in which a page asks for it. */
const onMachine = {
  host: machine,
  port,
  database: line(128),
  user: line(128).describe('An account that can only read, and only what agents may see.'),
  /** `verify`: the connection is encrypted and the certificate is checked. `off`: only for a database on the same machine. */
  tls: TlsSchema.optional(),
  ...everywhere,
  ...mostRows,
}

/** The limits of one question at a warehouse in the cloud, where each one costs money: how long it works, how much it reads, how much it gives. */
const mostSeconds = z.int().min(1).max(60).meta({ usual: MOST_SECONDS }).optional()
/** Only for a system that says how much a question would read before it runs. */
const mostMegabytes = z.int().min(1).max(100_000_000).meta({ usual: MOST_MEGABYTES }).optional()
/** How a warehouse is reached. It is asked over HTTPS. */
const overHttps = { port, tls: TlsSchema.optional(), ...everywhere }

/**
 * The name under which the database gets the person: a setting such as `app.person` on PostgreSQL (`current_setting('app.person', true)`),
 * a key of the session context on SQL Server (`session_context(N'person')`).
 */
const personSetting = z.string().max(100).regex(/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$/, 'Write a name such as "app.person".').optional()
/** `certificate`: the account shows a certificate of its own. Then the secret of the connection has several parts (secret.ts). */
const byCertificate = z.enum(['password', 'certificate']).optional()

/** For the questions that a model asks (DAT-5). These databases say how they would go through their tables or documents, and not to a byte. */
const megabytesOfQuestions = { most_megabytes: mostMegabytes }

const PostgresSettings = z.strictObject({
  system: z.literal('postgresql'),
  ...onMachine,
  ...megabytesOfQuestions,
  person_setting: personSetting.refine((name) => name === undefined || name.includes('.'), 'On PostgreSQL the name of an own setting has a point in it, such as "app.person".'),
  sign_in: byCertificate,
})
const SqlServerSettings = z.strictObject({
  system: z.literal('sqlserver'),
  ...onMachine,
  person_setting: personSetting,
  /**
   * `machine`, `oauth` and `certificate`: Microsoft Entra. The identity that the machine of the Runtime has in Azure, so nothing is stored, or a service principal
   * with a secret or with a certificate. `kerberos`: the Windows account whose ticket the machine has.
   */
  sign_in: z.enum(['password', 'machine', 'oauth', 'certificate', 'kerberos']).optional(),
  user: onMachine.user.optional(),
  /** Of the service principal. For a machine with several identities it names one of them. */
  client_id: wordSchema.optional(),
  tenant: z.string().max(255).regex(/^[A-Za-z0-9][A-Za-z0-9.-]*$/, 'Write the ID of the tenant, or one of its domains.').optional(),
  /** Only for a cloud of its own whose databases do not say it, and for a private endpoint. */
  sign_in_url: addressSchema('https://login.microsoftonline.com').optional(),
  /** Only when the name of the machine is not the one that the domain has written to the account of the database. */
  service_name: z.string().max(300).regex(/^MSSQLSvc\/[A-Za-z0-9.-]+(:[A-Za-z0-9_$-]+)?(@[A-Za-z0-9.-]+)?$/, 'Write the name of the service, such as MSSQLSvc/sql1.corp.example.com:1433.').optional(),
})
const MysqlSettings = z.strictObject({ system: z.literal('mysql'), ...onMachine, ...megabytesOfQuestions, sign_in: byCertificate })
const MariaDbSettings = z.strictObject({ system: z.literal('mariadb'), ...onMachine, ...megabytesOfQuestions, sign_in: byCertificate })
const OracleSettings = z.strictObject({
  system: z.literal('oracle'),
  ...onMachine,
  // the two stand in one text for the driver, where a bracket would begin another part
  host: line(255).regex(PLAIN_MACHINE, 'Write only the name or the address of the machine, without "//" and without a port.'),
  database: line(128).regex(/^[\w.$#-]+$/, 'Write only the name of the service.').describe('The name of the service, such as ORDERS or orders.example.com.'),
  /** `wallet`: the account shows the certificate of a wallet. Then the secret of the connection has several parts (secret.ts). */
  sign_in: z.enum(['password', 'wallet']).optional(),
})

const SnowflakeSettings = z.strictObject({
  system: z.literal('snowflake'),
  host: machine.describe('The address of the account, such as acme-eu1.snowflakecomputing.com.'),
  /** The name of the account, when the address does not begin with it, as with a private line. */
  account: line(255).regex(/^[\w.-]+$/, 'Write the name of the account, such as ACME-EU1.').optional(),
  warehouse: line(255).describe('A small warehouse for the agents alone. Its size is what a second costs.'),
  database: line(255),
  schema: line(255).optional(),
  role: line(255).describe('A role that can only read.').optional(),
  sign_in: z.enum(['key_pair', 'oauth']).optional(),
  user: line(255).optional(),
  token_url: addressSchema('https://login.example.com/oauth2/token').optional(),
  client_id: wordSchema.optional(),
  scope: wordSchema.optional(),
  most_seconds: mostSeconds,
  most_megabytes: mostMegabytes,
  ...mostRows,
  ...overHttps,
})

const DatabricksSettings = z.strictObject({
  system: z.literal('databricks'),
  host: machine.describe('The address of the workspace, such as acme-eu1.cloud.databricks.com.'),
  warehouse_id: z.string().max(100).regex(/^[\w-]+$/, 'Write the ID of the warehouse, as its page shows it.').describe('The ID of a small SQL warehouse for the agents alone. Its size is what a second costs.'),
  catalog: line(255),
  schema: line(255).optional(),
  sign_in: z.enum(['oauth']).optional(),
  /** The application ID of the service principal. */
  client_id: wordSchema,
  // the call that sends a question waits for it, and the service lets no call wait for a shorter or a longer time
  most_seconds: z.int().min(5).max(50).meta({ usual: MOST_SECONDS }).optional(),
  ...mostRows,
  ...overHttps,
})

const BigQuerySettings = z.strictObject({
  system: z.literal('bigquery'),
  project: z.string().regex(/^[a-z][a-z0-9:.-]{4,60}[a-z0-9]$/, 'Write the ID of the project, such as acme-sales-4711.').describe('The ID of the project that pays for the questions.'),
  dataset: z.string().max(1024).regex(/^\w+$/, 'Write only the name of the data set, such as sales.').optional(),
  location: z.string().max(60).regex(/^[A-Za-z][A-Za-z0-9-]*$/, 'Write where the data sets are, such as EU or europe-west3.').describe('Where the data sets are, such as EU or europe-west3. BigQuery asks only in one place at a time.'),
  /** `machine`: the service account of the machine of the Runtime, inside of Google's cloud. Nothing is stored then. `key`: the key file of one. */
  sign_in: z.enum(['machine', 'key']).optional(),
  most_seconds: mostSeconds,
  most_megabytes: mostMegabytes,
  ...mostRows,
  /** For a private address of the company. */
  host: machine.meta({ usual: 'bigquery.googleapis.com' }).optional(),
  ...overHttps,
})

const RedshiftSettings = z.strictObject({
  system: z.literal('redshift'),
  host: machine.describe('The address of the cluster or of the workgroup, such as asks.abc123.eu-central-1.redshift.amazonaws.com.'),
  port,
  database: line(128),
  schema: line(128).optional(),
  /** `machine`: a role of AWS that the machine of the Runtime has, so nothing is stored. `access_key`: an access key of AWS. AWS gives both a password for an hour. */
  sign_in: z.enum(['password', 'machine', 'access_key']).optional(),
  user: line(128).optional(),
  /** These three stand in the usual address too, so they are only for another one. A cluster has machines of its own, and a workgroup is of Redshift Serverless. */
  region: AwsSignInSchema.shape.region.optional(),
  cluster: z.string().regex(/^[a-z][a-z0-9-]{0,62}$/, 'Write the name of the cluster, such as asks.').optional(),
  workgroup: z.string().regex(/^[a-z0-9-]{3,64}$/, 'Write the name of the workgroup, such as asks.').optional(),
  role: AwsSignInSchema.shape.role,
  external_id: AwsSignInSchema.shape.external_id,
  /** Only for private endpoints. Else the region says both. */
  credentials_url: addressSchema('https://redshift.eu-central-1.amazonaws.com').optional(),
  sts_url: AwsSignInSchema.shape.sts_url,
  most_seconds: mostSeconds,
  ...mostRows,
  tls: TlsSchema.optional(),
  ...everywhere,
})

const MongoSettings = z.strictObject({
  system: z.literal('mongodb'),
  // it stands in an address for the driver, where a comma would begin another machine
  host: line(255).regex(PLAIN_MACHINE, 'Write only the name or the address of the machine, without "//" and without a port.').describe('The name of the machine. For a cluster of Atlas it is the name behind "mongodb+srv://", such as shop.ab12c.mongodb.net.'),
  port,
  /** The name is the one of a cluster, whose machines stand in the DNS (`mongodb+srv://`). */
  srv: z.boolean().optional(),
  /** Without it, only the machine of `host` is asked. With it, the one that takes the writes at the moment, whichever of the set that is. */
  replica_set: line(128).regex(/^[\w.-]+$/, 'Write only the name of the replica set, such as rs0.').optional(),
  database: line(63).regex(/^[^/\\. "$*<>:|?]+$/, 'Write only the name of the database, such as shop.'),
  /** `certificate`: the subject of the certificate is the account. */
  sign_in: byCertificate,
  user: onMachine.user.optional(),
  /** Where the account was made. */
  auth_database: line(63).regex(/^[^/\\. "$*<>:|?]+$/, 'Write only the name of the database in which the account was made, such as admin.').meta({ usual: 'admin' }).optional(),
  tls: onMachine.tls,
  ...everywhere,
  ...megabytesOfQuestions,
  ...mostRows,
})

/** Where nothing else is said, a read goes through so much of a table at the most, in millions of bytes. That is about twenty questions to the database. */
export const MOST_MEGABYTES_OF_KEYS = 20
const DynamoSettings = z.strictObject({
  system: z.literal('dynamodb'),
  region: AwsSignInSchema.shape.region.describe('Where the tables are, such as eu-central-1.'),
  /** `machine`: a role of AWS that the machine of the Runtime has, so nothing is stored. `access_key`: an access key of AWS. */
  sign_in: z.enum(['machine', 'access_key']).optional(),
  role: AwsSignInSchema.shape.role,
  external_id: AwsSignInSchema.shape.external_id,
  /** Only for private endpoints. Else the region says it. */
  sts_url: AwsSignInSchema.shape.sts_url,
  most_megabytes: z.int().min(1).max(10_000).meta({ usual: MOST_MEGABYTES_OF_KEYS }).optional(),
  ...mostRows,
  /** For a private address of the company. Else the region says it. */
  host: machine.optional(),
  ...overHttps,
})

/**
 * Systems that are no database (apps/, ACR-8). They are asked over HTTPS, and each call takes a part of what the company may send them in a day. `most_calls`: of one
 * question, its counts among them. One that needs more is refused before. `per_day`: of all questions of a day together, and what comes after them waits.
 */
export const MOST_CALLS_OF_A_QUESTION = 20
const ofApps = { most_calls: z.int().min(1).max(MOST_CALLS_OF_A_QUESTION).meta({ usual: MOST_CALLS_OF_A_QUESTION }).optional(), per_day: PerDaySchema.optional(), most_seconds: mostSeconds, ...mostRows, ...overHttps }
const SalesforceSettings = z.strictObject({
  system: z.literal('salesforce'),
  host: machine.describe('The address of your organisation at Salesforce, such as acme.my.salesforce.com.'),
  /** With a user of its own behind it ("Run As"), which can only read. */
  sign_in: z.enum(['oauth']).optional(),
  client_id: wordSchema.describe('The consumer key of the app that you have made there.'),
  ...ofApps,
  /** Salesforce says with each answer how many calls of the day the whole organisation has used. */
  kept_for_others: KeptForOthersSchema.optional(),
})
const SERVICES = /[\s,]+/
/** One in each line, or with commas. */
export const servicesIn = (text: string): string[] => [...new Set(text.split(SERVICES).filter((one) => one !== ''))]
const SapSettings = z.strictObject({
  system: z.literal('sap'),
  host: machine.describe('The machine that answers for SAP over HTTPS, such as sap.example.com.'),
  services: z.string().min(1).max(8_000).refine((text) => { const all = servicesIn(text); return all.length >= 1 && all.length <= 20 && all.every(isService) }, 'Write the paths of up to 20 services, one in each line, such as /sap/opu/odata/sap/API_SALES_ORDER_SRV.')
    .describe('The services whose records may be seen, each by its path, one in each line, such as /sap/opu/odata/sap/API_SALES_ORDER_SRV.'),
  client: z.string().regex(/^\d{3}$/, 'Write the three digits of the client, such as 100.').optional(),
  /** Of the names of the fields. */
  language: z.string().regex(/^[a-z]{2}$/, 'Write two letters, such as en or de.').meta({ usual: 'en' }).optional(),
  sign_in: z.enum(['password', 'oauth']).optional(),
  user: line(128).optional(),
  token_url: addressSchema('https://sap.example.com/sap/bc/sec/oauth2/token').optional(),
  client_id: wordSchema.optional(),
  scope: wordSchema.optional(),
  ...ofApps,
})
const ServiceNowSettings = z.strictObject({
  system: z.literal('servicenow'),
  host: machine.describe('The address of your instance, such as acme.service-now.com.'),
  sign_in: z.enum(['password', 'oauth']).optional(),
  user: line(128).optional(),
  client_id: wordSchema.optional(),
  ...ofApps,
})
const DynamicsSettings = z.strictObject({
  system: z.literal('dynamics'),
  host: machine.describe('The address of the environment, such as acme.crm4.dynamics.com.'),
  /** A service principal of Microsoft Entra, with a user of its own in the environment that can only read. */
  sign_in: z.enum(['oauth', 'certificate']).optional(),
  tenant: z.string().max(255).regex(/^[A-Za-z0-9][A-Za-z0-9.-]*$/, 'Write the ID of the tenant, or one of its domains.'),
  client_id: wordSchema,
  sign_in_url: addressSchema('https://login.microsoftonline.com').optional(),
  ...ofApps,
})

const ALL = [PostgresSettings, SqlServerSettings, OracleSettings, MysqlSettings, MariaDbSettings, SnowflakeSettings, DatabricksSettings, BigQuerySettings, RedshiftSettings, MongoSettings, DynamoSettings, SalesforceSettings, SapSettings, ServiceNowSettings, DynamicsSettings] as const
const NAMES = ALL.map(({ shape }) => `"${shape.system.value}"`)

/** `asks.abc123.eu-central-1.redshift.amazonaws.com`, or with the number of the account for a workgroup. Behind an address of one's own network nobody sees it. */
const USUAL_ADDRESS = /^([a-z0-9-]+)\.[a-z0-9]+\.([a-z]{2}(?:-[a-z]+)+-\d)\.redshift(-serverless)?\.amazonaws\.com(?:\.cn)?$/i

/** What has the rows, by the settings and else by the address. */
export function placeInAws({ host, region, cluster, workgroup }: Pick<z.infer<typeof RedshiftSettings>, 'host' | 'region' | 'cluster' | 'workgroup'>): { region?: string; cluster?: string; workgroup?: string } {
  const [, name, inRegion, isServerless] = USUAL_ADDRESS.exec(host) ?? []
  const own = cluster ?? workgroup
  const said = own !== undefined ? { cluster, workgroup } : name === undefined || name.includes('-endpoint-') ? {} : isServerless ? { workgroup: name.toLowerCase() } : { cluster: name.toLowerCase() }
  return { region: region ?? inRegion?.toLowerCase(), ...said }
}

const ONLY_FOR_A_ROLE = 'This is only for a role. Write "role", or leave it out.'
const OF_AWS = { region: false, cluster: false, workgroup: false, role: false, external_id: false, credentials_url: false, sts_url: false }
const OF_ENTRA = { tenant: true, client_id: true, sign_in_url: false }
/** Fields that belong to one way to sign in alone. `true`: this way does not work without it. */
export const FIELDS_OF_WAYS: Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, boolean>>>>>> = {
  sqlserver: { password: { user: true }, machine: { client_id: false }, oauth: OF_ENTRA, certificate: OF_ENTRA, kerberos: { service_name: false } },
  snowflake: { key_pair: { user: true }, oauth: { token_url: true, client_id: true, scope: false } },
  redshift: { password: { user: true }, machine: OF_AWS, access_key: OF_AWS },
  mongodb: { password: { user: true, auth_database: false }, certificate: {} },
  sap: { password: { user: true }, oauth: { token_url: true, client_id: true, scope: false } },
  servicenow: { password: { user: true }, oauth: { client_id: true } },
}

export const SqlSettingsSchema = z
  .discriminatedUnion('system', ALL, { error: `There are the systems ${NAMES.slice(0, -1).join(', ')} and ${NAMES.at(-1)}.` })
  .superRefine((settings, ctx) => {
    const ways = FIELDS_OF_WAYS[settings.system]
    if (ways) {
      const way = wayOf(settings)
      const of = ways[way] ?? {}
      for (const name of new Set(Object.values(ways).flatMap((fields) => Object.keys(fields)))) {
        const isThere = (settings as Record<string, unknown>)[name] !== undefined
        if (of[name] === true && !isThere) ctx.addIssue({ code: 'custom', message: `This way to sign in needs it ("sign_in: ${way}").`, path: [name] })
        if (of[name] === undefined && isThere) ctx.addIssue({ code: 'custom', message: `This way to sign in has no use for it ("sign_in: ${way}"). Take it out.`, path: [name] })
      }
      // who holds it is the account until it ends, so it never travels where others can read it
      if (settings.system === 'sqlserver' && ['machine', 'oauth', 'certificate'].includes(way) && settings.tls === 'off') ctx.addIssue({ code: 'custom', message: 'A token of Microsoft Entra only travels on an encrypted connection. Take out "tls: off".', path: ['sign_in'] })
      if (settings.system === 'redshift' && way !== 'password') {
        const { role } = settings
        const { region, cluster, workgroup } = placeInAws(settings)
        if ((cluster === undefined) === (workgroup === undefined)) ctx.addIssue({ code: 'custom', message: 'Write either "cluster" or, for Redshift Serverless, "workgroup": AWS gives the password for one of them, and this address does not say which.', path: ['cluster'] })
        else if (region === undefined) ctx.addIssue({ code: 'custom', message: 'Write "region", such as eu-central-1: this address does not say it.', path: ['region'] })
        for (const name of ['external_id', 'sts_url'] as const) if (role === undefined && settings[name] !== undefined) ctx.addIssue({ code: 'custom', message: ONLY_FOR_A_ROLE, path: [name] })
      }
      if (settings.system === 'mongodb' && settings.srv) for (const name of ['port', 'replica_set'] as const) if (settings[name] !== undefined) ctx.addIssue({ code: 'custom', message: 'The name of a cluster ("srv: true") says this itself. Leave it out.', path: [name] })
      if (settings.system !== 'mongodb') return
    }
    if (settings.system === 'dynamodb') for (const name of ['external_id', 'sts_url'] as const) if (settings.role === undefined && settings[name] !== undefined) ctx.addIssue({ code: 'custom', message: ONLY_FOR_A_ROLE, path: [name] })
    if (['certificate', 'wallet'].includes(wayOf(settings)) && settings.tls === 'off') ctx.addIssue({ code: 'custom', message: 'A certificate is only shown on an encrypted connection. Take out "tls: off".', path: ['sign_in'] })
  })
export type SqlSettings = z.infer<typeof SqlSettingsSchema>
export type SystemName = SqlSettings['system']
/** Those that keep documents, each with fields of its own. They are read by a table and conditions, and take no SQL (documents/). */
export type DocumentSystem = 'mongodb' | 'dynamodb'
/** Those that are no database. Questions to them are SQL all the same, in the words of DuckDB (apps/). */
export const APP_SYSTEMS = ['salesforce', 'sap', 'servicenow', 'dynamics'] as const satisfies readonly SystemName[]
export type AppSystem = (typeof APP_SYSTEMS)[number]
export const isApp = (system: string): system is AppSystem => (APP_SYSTEMS as readonly string[]).includes(system)
export const isOfDocuments = (settings: SqlSettings): settings is SettingsOf<DocumentSystem> => settings.system === 'mongodb' || settings.system === 'dynamodb'

/** How the account signs in. */
export const wayOf = (settings: { system: string; sign_in?: string | undefined }): string => settings.sign_in ?? usualWay(settings.system)
export type SettingsOf<System extends SystemName> = Extract<SqlSettings, { system: System }>

/** The setting on PostgreSQL and the key on SQL Server when nothing is written. */
export const DEFAULT_PERSON_SETTING = 'nexgile.person'

export const personSettingOf = (settings: SqlSettings): string => ('person_setting' in settings ? settings.person_setting : undefined) ?? DEFAULT_PERSON_SETTING

/** What a person has to repair in the settings, or null. */
export const settingsProblem = (settings: unknown): string | null => problemIn(SqlSettingsSchema, settings)
