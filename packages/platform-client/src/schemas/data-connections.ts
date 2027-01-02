/**
 * The databases and warehouses of an organisation that a chat can ask (WIS-4; docs/cloud/data-connections.md). A question goes from the chat to the
 * platform, the platform asks the warehouse, and the chat gets rows. The password stays here.
 *
 * GET    /api/v1/orgs/:orgId/data-connections                                   data.list               data.ask
 * POST   /api/v1/orgs/:orgId/data-connections                                   data.create             data.manage
 * GET    /api/v1/orgs/:orgId/data-connections/:connectionId                     data.get                data.ask
 * PATCH  /api/v1/orgs/:orgId/data-connections/:connectionId                     data.update             data.manage
 * DELETE /api/v1/orgs/:orgId/data-connections/:connectionId                     data.delete             data.manage
 * POST   /api/v1/orgs/:orgId/data-connections/:connectionId/check               data.check              data.manage
 * GET    /api/v1/orgs/:orgId/data-connections/:connectionId/tables              data.tables             data.ask
 * GET    /api/v1/orgs/:orgId/data-connections/:connectionId/table               data.table              data.ask
 * POST   /api/v1/orgs/:orgId/data-connections/:connectionId/questions           data.ask                data.ask
 * POST   /api/v1/orgs/:orgId/data-connections/:connectionId/estimates           data.estimate           data.ask
 * GET    /api/v1/orgs/:orgId/data-connections/:connectionId/questions           data.questions          data.ask
 * GET    /api/v1/orgs/:orgId/data-connections/:connectionId/questions/:questionId   data.question       data.ask
 * GET    /api/v1/orgs/:orgId/data-connections/:connectionId/costs               data.costs              data.ask
 * GET    /api/v1/orgs/:orgId/workspaces/:workspaceId/data-questions             data.workspaceQuestions data.ask, and read in the workspace
 *
 * Whoever may ask sees the connections that are open for them, and no word of the others: they answer 404, as one that is not there. An Owner or Admin
 * sees all. While `cloud.data_agent` is off every route answers 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, isOneLine, noBidiControls, Page, PageQuery, Timestamp } from './common.ts'
import { RELAY_SYSTEM_KINDS, type RelaySystemKind } from './relay.ts'
import { isTimeZone, TIME_ZONE_MAX } from './workspaces.ts'

/** Systems that are no database (ACR-8, docs/cloud/data-apps.md): their objects are its tables. Each call to them takes a part of what the company may send them, so the calls are counted. */
export const DATA_APPS = ['salesforce', 'sap', 'servicenow', 'dynamics'] as const
export type DataApp = (typeof DATA_APPS)[number]
export const isDataApp = (system: string): system is DataApp => (DATA_APPS as readonly string[]).includes(system)
export const DATA_SYSTEMS = ['snowflake', 'bigquery', 'databricks', 'redshift', 'postgresql', 'sqlserver', ...DATA_APPS] as const
export type DataSystem = (typeof DATA_SYSTEMS)[number]
/** How each one is called by whoever makes it. */
export const DATA_SYSTEM_TITLES: Readonly<Record<DataSystem, string>> = {
  snowflake: 'Snowflake', bigquery: 'BigQuery', databricks: 'Databricks', redshift: 'Amazon Redshift', postgresql: 'PostgreSQL', sqlserver: 'SQL Server',
  salesforce: 'Salesforce', sap: 'SAP (OData)', servicenow: 'ServiceNow', dynamics: 'Microsoft Dynamics',
}

export const DATA_LIMITS = {
  connections: 50,
  nameChars: 60,
  aboutChars: 500,
  /** Of a field of the settings, a certificate too. */
  settingChars: 20_000,
  /** Of a part of a secret: the key file of a service account has about 2,400. */
  secretChars: 20_000,
  schemas: 500,
  tables: 2_000,
  hidden: 500,
  people: 500,
  secondsMin: 5,
  secondsMax: 60,
  rowsMin: 1,
  rowsMax: 10_000,
  bytesMin: 1_000_000,
  bytesMax: 100_000_000_000_000,
  settings: 30,
  priceMax: 10_000,
  titleChars: 120,
  statementChars: 50_000,
  /** Of a statement in a list. The whole one is at its own address. */
  statementInListChars: 1_000,
  /** Tables that are read and kept of one connection. */
  tablesKept: 10_000,
  columns: 5_000,
  questionsKeptDays: 180,
  /** So long somebody has on a page of a system to sign in there with their own account (ACR-8). */
  signInMinutes: 10,
  /** ACR-5: what is kept of a person so that a column can say whose a row is. */
  fields: 20,
  fieldChars: 40,
  fieldValues: 50,
  fieldValueChars: 200,
  /** Tables that are counted when somebody looks what another person would get. Each is a question to the database. */
  triedTables: 20,
  /** ACR-8: calls to a system that is no database, for one question and for a connection in a day. */
  calls: 20,
  dayCalls: 1_000_000,
  /** ACR-9: questions that a source gets at the same time, and minutes of its work in an hour. */
  atOnce: 50,
  hourMinutes: 3_000,
} as const
export const DATA_DEFAULTS = { seconds: 60, rows: 1_000, bytes: 10_000_000_000, personDayBytes: 20_000_000_000 } as const
/** What a source takes from all of us together when nobody said something else (ACR-9). */
export const DATA_BUDGET_DEFAULTS = { atOnce: 6, hourMinutes: null, peopleOnly: null } as const
export const DATA_CALLS_DEFAULTS = { question: 20, day: 2_000 } as const

/** How an account proves who it is. `key_pair`: it signs with a key. `key`: the key file of a service account. `oauth` and `access_key`: what it has is good for an hour. */
export const DATA_WAYS = ['password', 'key_pair', 'key', 'oauth', 'access_key', 'certificate'] as const
export type DataWay = (typeof DATA_WAYS)[number]
export interface DataFormField {
  name: string
  isRequired: boolean
  type: 'text' | 'number' | 'long' | 'choice'
  choices?: readonly string[]
}
export interface DataForm {
  /** What it asks for with every way to sign in. */
  fields: readonly DataFormField[]
  /** The usual way first. */
  ways: ReadonlyArray<{ way: DataWay; fields: readonly DataFormField[]; secret: readonly DataFormField[] }>
}
const need = (name: string, type: DataFormField['type'] = 'text'): DataFormField => ({ name, isRequired: true, type })
const may = (name: string, type: DataFormField['type'] = 'text'): DataFormField => ({ name, isRequired: false, type })
const PORT = may('port', 'number')
const CA = may('ca', 'long')
/** What the database calls the person who asks, for rules of its own about rows (ACR-5). Nothing is typed: `DATA_PERSON_SETTING`. */
const PERSON = may('person_setting')
export const DATA_PERSON_SETTING = 'nexgile.person'
const CERTIFICATE = [need('certificate', 'long'), may('certificate_password')]
/** Such as `Europe/Berlin`. By which clock a database writes the times that it keeps without a zone; in a system that is no database, by whose clock a day begins: it keeps moments, and a question asks for days. */
const ZONE = may('time_zone')
/** What a page asks for, for each system. The words for each name are in the locale (`web.data.fields.<name>`). A test holds it against the settings that the library takes. */
export const DATA_FORMS: Readonly<Record<DataSystem, DataForm>> = {
  snowflake: {
    fields: [need('host'), need('warehouse'), need('database'), may('role'), may('account'), ZONE, CA],
    ways: [
      { way: 'key_pair', fields: [need('user')], secret: [need('private_key', 'long'), may('private_key_password')] },
      { way: 'oauth', fields: [need('token_url'), need('client_id'), may('scope')], secret: [need('client_secret')] },
    ],
  },
  bigquery: { fields: [need('project'), need('location'), may('host'), ZONE, CA], ways: [{ way: 'key', fields: [], secret: [need('key', 'long')] }] },
  databricks: { fields: [need('host'), need('warehouse_id'), need('catalog'), ZONE, CA], ways: [{ way: 'oauth', fields: [need('client_id')], secret: [need('client_secret')] }] },
  redshift: {
    fields: [need('host'), PORT, need('database'), ZONE, CA],
    ways: [
      { way: 'password', fields: [need('user')], secret: [need('password')] },
      { way: 'access_key', fields: [may('user'), may('region'), may('cluster'), may('workgroup'), may('role'), may('external_id')], secret: [need('access_key_id'), need('secret_access_key'), may('session_token')] },
    ],
  },
  postgresql: {
    fields: [need('host'), PORT, need('database'), need('user'), ZONE, CA, PERSON],
    ways: [{ way: 'password', fields: [], secret: [need('password')] }, { way: 'certificate', fields: [], secret: [...CERTIFICATE, may('password')] }],
  },
  sqlserver: {
    fields: [need('host'), PORT, need('database'), ZONE, CA, PERSON],
    ways: [
      { way: 'password', fields: [need('user')], secret: [need('password')] },
      { way: 'oauth', fields: [need('tenant'), need('client_id'), may('sign_in_url')], secret: [need('client_secret')] },
      { way: 'certificate', fields: [need('tenant'), need('client_id'), may('sign_in_url')], secret: CERTIFICATE },
    ],
  },
  salesforce: { fields: [need('host'), need('client_id'), ZONE, CA], ways: [{ way: 'oauth', fields: [], secret: [need('client_secret')] }] },
  sap: {
    fields: [need('host'), PORT, need('services', 'long'), may('client'), may('language'), ZONE, CA],
    ways: [
      { way: 'password', fields: [need('user')], secret: [need('password')] },
      { way: 'oauth', fields: [need('token_url'), need('client_id'), may('scope')], secret: [need('client_secret')] },
    ],
  },
  servicenow: {
    fields: [need('host'), ZONE, CA],
    ways: [
      { way: 'oauth', fields: [need('client_id')], secret: [need('client_secret')] },
      { way: 'password', fields: [need('user')], secret: [need('password')] },
    ],
  },
  dynamics: {
    fields: [need('host'), need('tenant'), need('client_id'), may('sign_in_url'), ZONE, CA],
    ways: [{ way: 'oauth', fields: [], secret: [need('client_secret')] }, { way: 'certificate', fields: [], secret: CERTIFICATE }],
  },
}

/** Those that are asked over HTTPS. The others have a line of their own to the database. */
const OVER_HTTPS: readonly DataSystem[] = ['snowflake', 'bigquery', 'databricks', ...DATA_APPS]
/** Whether what a relay offers in the network of a company (private-network.ts) can be a database of this system. A relay signs in by itself at a PostgreSQL alone. */
export function fitsRelaySystem(system: DataSystem, { kind, signsIn }: { kind: RelaySystemKind; signsIn: boolean }): boolean {
  if (OVER_HTTPS.includes(system)) return !signsIn && (kind === 'tcp' || kind === 'https')
  return kind === 'tcp' || (kind === 'postgres' && (system === 'postgresql' || (system === 'redshift' && !signsIn)))
}
/** What nobody types when the database is behind a relay, because the relay says it: where it is, the certificate when it answers with its own, and the account when it signs in by itself. */
export const saidByRelay = ({ kind, signsIn }: { kind: RelaySystemKind; signsIn: boolean }): readonly string[] => ['host', 'port', ...(signsIn ? ['user', 'ca'] : kind === 'https' ? ['ca'] : [])]

/**
 * `checking`: it is tried out. `choose`: it works, and nobody has said yet what may be seen. `failing`: the last try did not work. `confirm`: it works, and the system does not tell whether
 * its account may change something, so somebody has to look at the role of the account there and say that it can only read (`confirmsReading`; only `DATA_APPS`).
 */
export const DATA_STATES = ['checking', 'choose', 'ready', 'failing', 'paused', 'confirm'] as const
export type DataState = (typeof DATA_STATES)[number]
/** What the check looks at, in its order. `no_write`: a try to make a table was refused, and the account has no right to change anything. */
export const DATA_CHECKS = ['reached', 'certificate', 'sign_in', 'can_read', 'no_write'] as const
export type DataCheckName = (typeof DATA_CHECKS)[number]
/** How much of a hidden column a chat gets. `last_four`: its last four letters. `behind_at`: what stands behind the @ of an email address. `whether`: only that there is a value. */
export const DATA_SHOWN = ['nothing', 'whether', 'last_four', 'behind_at'] as const
export type DataShown = (typeof DATA_SHOWN)[number]
/** `all`: an exception, for a column that another rule would hide. */
export const DATA_HIDING = [...DATA_SHOWN, 'all'] as const

export const DATA_QUESTION_STATES = ['running', 'ok', 'refused', 'over_limit', 'failed', 'stopped'] as const
export type DataQuestionState = (typeof DATA_QUESTION_STATES)[number]
/** Why a question was not asked (`refused`, `over_limit`) or gave nothing (`failed`, `stopped`). */
export const DATA_REASONS = [
  // the check of the statement
  'not_read', 'several', 'writes', 'hidden_column', 'no_table', 'no_column', 'function', 'unknown_part', 'too_long',
  // the limits. `calls`: it needs more calls to a system that is no database than one question may take. `hour`: the work of this hour is used up, by all together. `people_only`: at this hour
  // only people may ask, and nobody waits for this one
  'bytes', 'day', 'no_estimate', 'calls', 'hour', 'people_only',
  // the connection
  'not_ready', 'look_at_view', 'lost_rule', 'too_many_at_once',
  // whose rows they are (ACR-5)
  'rows_not_set', 'rows_no_value', 'rows_nobody', 'rows_others_read', 'rows_own_account',
  // the warehouse
  'not_reachable', 'sign_in', 'no_right', 'database', 'time', 'too_large', 'connection_lost', 'stopped',
] as const
export type DataReason = (typeof DATA_REASONS)[number]

// ── answers ─────────────────────────────────────────────────────────────────

const Bytes = z.number().int().min(0)
const Name = z.string().max(300)
const TableName = z.strictObject({ schema: Name, name: Name })
export type DataTableName = z.infer<typeof TableName>
/** As somebody sends it: one with signs that nobody sees is never chosen. */
const Chosen = z.string().min(1).max(300).refine(noBidiControls, { message: 'must not contain bidirectional control characters' })
const ChosenTable = z.strictObject({ schema: Chosen, name: Chosen })
const TrustedView = TableName.extend({ mark: z.string().regex(/^[\w-]{43}$/) })
const Person = z.strictObject({ id: Id.nullable(), name: z.string().max(200).nullable() })
export const DataSettings = z.record(z.string().max(40), z.union([z.string().max(DATA_LIMITS.settingChars), z.number()]))
export type DataSettings = z.infer<typeof DataSettings>

/** `schema` and `table` null: in every one. A name counts whatever its capitals are. Of two rules for a column the one that names more holds, and of two equal ones the one that shows less. */
export const DataHidden = z.strictObject({ schema: Name.nullable(), table: Name.nullable(), column: z.string().min(1).max(300), shown: z.enum(DATA_HIDING) })
export type DataHidden = z.infer<typeof DataHidden>

/**
 * Whose rows a question gets (ACR-5). `everyone`: the same ones, whoever asks. `database`: the database has rules of its own, and hears who asks. `column`: a column says whose a row is.
 * `own_account`: each person is asked for with an account of their own.
 */
export const DATA_ROWS_BY = ['everyone', 'database', 'column', 'own_account'] as const
export type DataRowsBy = (typeof DATA_ROWS_BY)[number]
/** What of a person the column is compared with: their address, the names of their groups, or a field that an administrator keeps for them. */
export const DATA_ROWS_IS = ['address', 'groups', 'field'] as const
/** The name of a field that is kept for people, such as `region`. It is the same in capitals. */
export const DataField = z.string().trim().min(1).max(DATA_LIMITS.fieldChars).regex(/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u, 'must be letters and numbers')
export const dataFieldKey = (name: string): string => name.normalize('NFC').toLowerCase()
/** `all`: everybody sees all of its rows. `own`: only those that are theirs. */
export const DataRowsTable = z.strictObject({ schema: Name, name: Name, sees: z.enum(['all', 'own']), column: z.string().min(1).max(300).nullable(), is: z.enum(DATA_ROWS_IS).nullable(), field: DataField.nullable() })
export type DataRowsTable = z.infer<typeof DataRowsTable>
/** A table that is not in the list is closed for everybody but whoever looks after the connection, unless `by` is `everyone`. */
export const DataRowRules = z.strictObject({ by: z.enum(DATA_ROWS_BY), tables: z.array(DataRowsTable).max(DATA_LIMITS.tables) })
export type DataRowRules = z.infer<typeof DataRowRules>
/** Systems in which a rule of the database itself can be about the person: they take along who asks. */
export const DATA_ROWS_BY_DATABASE: readonly DataSystem[] = ['postgresql', 'sqlserver']
/** What a person types to sign in with an account of their own. Null: this way to sign in has one account for a program, and none for a person. */
export function ownAccountFields(system: DataSystem, way: DataWay): readonly DataFormField[] | null {
  const form = DATA_FORMS[system].ways.find((one) => one.way === way)
  const user = [...DATA_FORMS[system].fields, ...(form?.fields ?? [])].find(({ name, isRequired }) => name === 'user' && isRequired)
  return form && user ? [user, ...form.secret] : null
}
/** Where the program of a connection is one that people can let in, too (ACR-8): each signs in on a page of the system, which sends them back. */
const BY_PAGE: readonly DataSystem[] = ['salesforce', 'servicenow', 'dynamics']
/** How each person asks with an account of their own. `typed`: with what `ownAccountFields` names. `page`: on a page of the system. Null: this way to sign in has one account for a program, and none for a person. */
export const ownAccountBy = (system: DataSystem, way: DataWay): 'typed' | 'page' | null => (way === 'oauth' && BY_PAGE.includes(system) ? 'page' : ownAccountFields(system, way) === null ? null : 'typed')

export const DataLimits = z.strictObject({
  /** The longest that the warehouse works on one question. */
  seconds: z.number().int().min(DATA_LIMITS.secondsMin).max(DATA_LIMITS.secondsMax),
  rows: z.number().int().min(DATA_LIMITS.rowsMin).max(DATA_LIMITS.rowsMax),
  /** What one question may read, by the estimate of the warehouse before it is asked. */
  bytes: Bytes.min(DATA_LIMITS.bytesMin).max(DATA_LIMITS.bytesMax),
  /** What one person may read in a day (UTC). */
  personDayBytes: Bytes.min(DATA_LIMITS.bytesMin).max(DATA_LIMITS.bytesMax),
  /** A question of which the warehouse does not say how much it would read is asked all the same. The limit of time holds. */
  asksWithoutEstimate: z.boolean(),
})
export type DataLimits = z.infer<typeof DataLimits>
/** How often a system that is no database is called (ACR-8): for one question, and for all of a connection in a day (UTC). */
export const DataCalls = z.strictObject({ question: z.number().int().min(1).max(DATA_LIMITS.calls), day: z.number().int().min(1).max(DATA_LIMITS.dayCalls) })
export type DataCalls = z.infer<typeof DataCalls>
const ClockTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'must be a time such as 08:00')
/** Hours in which nothing but people may ask a source, such as while the books are closed. 1 is Monday. They begin on these days, and may go on behind midnight. `from` and `to` the same: the whole day. */
export const DataPeopleOnly = z
  .strictObject({
    days: z.array(z.number().int().min(1).max(7)).min(1).max(7).refine((days) => new Set(days).size === days.length, { message: 'names a day twice' }), from: ClockTime, to: ClockTime,
    timeZone: z.string().min(1).max(TIME_ZONE_MAX).refine(isTimeZone, { message: 'must be an IANA time zone name such as Europe/Berlin or UTC' }),
  })
  .refine(({ days, from, to }) => from !== to || days.length < 7, { path: ['to'], message: 'leaves no hour of the week to orders by the clock. Leave a day or an hour' })
export type DataPeopleOnly = z.infer<typeof DataPeopleOnly>
/** ACR-9: what a source takes from everybody together: all people, chats, orders by the clock and programs, and every copy of the platform. */
export const DataBudget = z.strictObject({
  /** Questions at the same time. Whoever comes later waits for their turn. */
  atOnce: z.number().int().min(1).max(DATA_LIMITS.atOnce),
  /** Minutes of its work in an hour: two questions of a minute at the same time are two. Null: nobody counts them. */
  hourMinutes: z.number().int().min(1).max(DATA_LIMITS.hourMinutes).nullable(),
  peopleOnly: DataPeopleOnly.nullable(),
})
export type DataBudget = z.infer<typeof DataBudget>
/** How a source is now. `away`: it gives no answer since then, and is tried once in half a minute. `slow`: it answers so many times slower than it usually does, so it gets `atOnce` questions at the same time. */
export const DataLoad = z.strictObject({
  away: z.strictObject({ since: Timestamp, nextAt: Timestamp }).nullable(),
  slow: z.strictObject({ since: Timestamp, times: z.number().min(1), atOnce: z.number().int().min(1) }).nullable(),
  /** Questions that run there, and that wait for their turn. Only for who looks after it. */
  running: z.number().int().min(0).nullable(),
  waiting: z.number().int().min(0).nullable(),
  /** Minutes of its work in the last hour. Only for who looks after it. */
  hourMinutes: z.number().min(0).nullable(),
})
export type DataLoad = z.infer<typeof DataLoad>
/** What the warehouse costs, for the numbers beside a question. In US dollars. */
export const DataPrice = z.strictObject({ perTerabyte: z.number().min(0).max(DATA_LIMITS.priceMax).nullable(), perHour: z.number().min(0).max(DATA_LIMITS.priceMax).nullable() })
export type DataPrice = z.infer<typeof DataPrice>

export const DataProof = z.strictObject({
  at: Timestamp,
  /** The account can only read: the warehouse refused to make a table, and it has no right to change anything. */
  onlyReads: z.boolean(),
  steps: z.array(z.strictObject({ name: z.enum(DATA_CHECKS), state: z.enum(['yes', 'no', 'not_tested']), code: z.string().max(60).nullable(), message: z.string().max(2_000) })).max(10),
  version: z.string().max(200).nullable(),
  warnings: z.array(z.string().max(1_000)).max(20),
})
export type DataProof = z.infer<typeof DataProof>

export const DataConnection = z.strictObject({
  id: Id,
  name: z.string().max(DATA_LIMITS.nameChars),
  about: z.string().max(DATA_LIMITS.aboutChars),
  system: z.enum(DATA_SYSTEMS),
  state: z.enum(DATA_STATES),
  /** The account that signs in there. */
  account: z.string().max(300).nullable(),
  /** Where it is. Only for who looks after it, as the ones below. */
  settings: DataSettings.nullable(),
  /** The database is in the network of the company, and their relay calls it. `isChanged`: there is another address behind it now, so nobody asks until somebody says that it is right. */
  relay: z.strictObject({ systemId: Id, name: z.string().max(200).nullable(), isChanged: z.boolean(), isGone: z.boolean(), kind: z.enum(RELAY_SYSTEM_KINDS), signsIn: z.boolean() }).nullable(),
  /** A check of it is ordered or runs. */
  isChecking: z.boolean(),
  secretSetAt: Timestamp.nullable(),
  proof: DataProof.nullable(),
  /** Schemas with all their tables, also those that come later, and single tables. */
  seen: z.strictObject({ schemas: z.array(Name).max(DATA_LIMITS.schemas), tables: z.array(TableName).max(DATA_LIMITS.tables) }),
  hidden: z.array(DataHidden).max(DATA_LIMITS.hidden),
  /** Views over hidden columns that somebody has looked at, each as it was then: when it changes, it has another `mark`. */
  trustedViews: z.array(TrustedView).max(DATA_LIMITS.tables),
  limits: DataLimits,
  /** Null for a database, where nobody counts them. `today`: those of all its questions since midnight (UTC), for who looks after it. */
  calls: DataCalls.extend({ today: z.number().int().min(0).nullable() }).nullable(),
  /** What it takes from everybody together, and how it is now. Null while the company map is off: then each copy of the platform has its own share. */
  budget: DataBudget.nullable(),
  load: DataLoad.nullable(),
  /** Who has looked at the role of the account there and said that it can only read, where the system does not tell it. Only for who looks after it. */
  confirmed: z.strictObject({ by: Person, at: Timestamp }).nullable(),
  price: DataPrice,
  /** `everyone`: every Owner, Admin and Editor. */
  audience: z.enum(['everyone', 'people']),
  people: z.array(Person).max(DATA_LIMITS.people),
  /** Whose rows a question gets. The list of tables is only for who looks after it. */
  rows: DataRowRules,
  /** With `own_account`: the account of the person who looks at this. Null: they have none. Its name is null when the system did not say it. `isEnded`: the system does not take it any more. */
  myAccount: z.strictObject({ account: z.string().max(300).nullable(), setAt: Timestamp, isEnded: z.boolean() }).nullable(),
  /** With `own_account`: how each person signs in there, which `settings` says only to who looks after it. */
  accountWay: z.enum(DATA_WAYS).nullable(),
  /** What is in it, as it was read last. `toLookAt`: tables and views that nobody can ask until somebody has looked at them. `rowsNotSet`: those of which nobody has said who sees which rows. */
  catalogue: z.strictObject({ at: Timestamp, tables: z.number().int().min(0), isCut: z.boolean(), toLookAt: z.number().int().min(0), rowsNotSet: z.number().int().min(0) }).nullable(),
  /** What the person has read there today, by the estimates or by what the warehouse said afterwards. */
  myDayBytes: Bytes,
  version: z.number().int().min(1),
  createdBy: Person.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  may: z.strictObject({ manage: z.boolean(), ask: z.boolean() }),
})
export type DataConnection = z.infer<typeof DataConnection>

/** `seen`: a chat can ask it. `not_chosen`: it is not among what may be seen. `look_at_view`: it is made of a table with hidden columns. `lost_rule`: a column that was hidden is not there any more, so it has another name now or is gone. `own_rows`: a chat can ask it, and gets the rows of the person. `rows_not_set`: nobody has said whose rows they are, so it is closed. */
export const DATA_TABLE_STATES = ['seen', 'not_chosen', 'look_at_view', 'lost_rule', 'own_rows', 'rows_not_set'] as const
export const DataTableEntry = z.strictObject({
  schema: Name,
  name: Name,
  kind: z.enum(['table', 'view']),
  about: z.string().max(2_000).nullable(),
  /** So many rows, as the warehouse believes. Null too for whoever gets only some of them. */
  rows: z.number().min(0).nullable(),
  columns: z.number().int().min(0),
  hidden: z.number().int().min(0),
  state: z.enum(DATA_TABLE_STATES),
})
export type DataTableEntry = z.infer<typeof DataTableEntry>
export const DataColumn = z.strictObject({ name: Name, type: z.string().max(300), about: z.string().max(2_000).nullable(), shown: z.enum(['all', ...DATA_SHOWN]) })
export type DataColumn = z.infer<typeof DataColumn>
export const DataTable = DataTableEntry.extend({
  columns: z.array(DataColumn).max(DATA_LIMITS.columns),
  /** Columns that were hidden by their name and are not there any more. */
  lost: z.array(Name).max(DATA_LIMITS.hidden),
  /** Of a view that somebody has to look at: how it is made, when the warehouse says it, and the tables with hidden columns behind it. Only for who looks after it. */
  view: z.strictObject({ definition: z.string().max(20_000).nullable(), uses: z.array(TableName).max(200), mark: z.string() }).nullable(),
})
export type DataTable = z.infer<typeof DataTable>

export const DataQuestion = z.strictObject({
  id: Id,
  connection: z.strictObject({ id: Id.nullable(), name: z.string().max(DATA_LIMITS.nameChars) }),
  /** What it asks, in a few words. */
  title: z.string().max(DATA_LIMITS.titleChars),
  statement: z.string().max(DATA_LIMITS.statementChars),
  state: z.enum(DATA_QUESTION_STATES),
  reason: z.enum(DATA_REASONS).nullable(),
  message: z.string().max(2_000).nullable(),
  person: Person,
  workspace: z.strictObject({ id: Id, name: z.string().max(200) }).nullable(),
  sessionId: z.string().max(200).nullable(),
  tables: z.array(z.string().max(600)).max(200),
  rows: z.number().int().min(0).nullable(),
  /** What the warehouse said before it was asked, and what it read. In steps (1, 2, 5, 10 …) for whoever gets only some of the rows, because the exact number says something about the others. */
  statedBytes: Bytes.nullable(),
  readBytes: Bytes.nullable(),
  usd: z.number().min(0).nullable(),
  /** So many calls to a system that is no database. Null for a database. */
  calls: z.number().int().min(0).nullable(),
  ms: z.number().int().min(0).nullable(),
  /** It waits for its turn, and so many others come before it. Null: it does not wait. */
  before: z.number().int().min(0).nullable(),
  at: Timestamp,
})
export type DataQuestion = z.infer<typeof DataQuestion>

/** Each value as the text that the warehouse writes, so no digit is lost. Null: there is none. */
export const DataRows = z.strictObject({
  columns: z.array(z.strictObject({ name: z.string().max(1_000), kind: z.string().max(40) })).max(DATA_LIMITS.columns),
  rows: z.array(z.array(z.string().nullable())),
  /** There were more than the limit. */
  isCut: z.boolean(),
  notes: z.array(z.string().max(1_000)).max(50),
})
export type DataRows = z.infer<typeof DataRows>

// ── bodies ──────────────────────────────────────────────────────────────────

const Version = z.number().int().min(1).max(2_147_483_647)
const Words = z.string().trim().refine(isOneLine, { message: 'must be one line' }).refine(noBidiControls, { message: 'must not contain bidirectional control characters' })
const ConnectionName = Words.pipe(z.string().min(1).max(DATA_LIMITS.nameChars))
const About = Words.pipe(z.string().max(DATA_LIMITS.aboutChars))
/** The parts of the secret by their names (`DATA_FORMS`). */
const Secret = z.record(z.string().max(40), z.string().max(DATA_LIMITS.secretChars))
const Seen = z.strictObject({ schemas: z.array(Chosen).max(DATA_LIMITS.schemas), tables: z.array(ChosenTable).max(DATA_LIMITS.tables) })

export const DataConnectionBody = z.strictObject({ name: ConnectionName, about: About.default(''), system: z.enum(DATA_SYSTEMS), way: z.enum(DATA_WAYS), settings: DataSettings, secret: Secret, relaySystemId: Id.nullable().default(null) })
export type DataConnectionBody = z.input<typeof DataConnectionBody>
/** What is left out stays as it is. A secret stays only as long as it goes to the same place. */
export const DataConnectionPatch = z
  .strictObject({
    expectedVersion: Version,
    name: ConnectionName.optional(),
    about: About.optional(),
    place: z.strictObject({ way: z.enum(DATA_WAYS), settings: DataSettings, relaySystemId: Id.nullable(), secret: Secret.optional() }).optional(),
    seen: Seen.optional(),
    hidden: z.array(DataHidden).max(DATA_LIMITS.hidden).optional(),
    trustedViews: z.array(ChosenTable.extend({ mark: TrustedView.shape.mark })).max(DATA_LIMITS.tables).optional(),
    limits: DataLimits.optional(),
    /** Only of a system that is no database. */
    calls: DataCalls.optional(),
    /** Only while the company map is on. */
    budget: DataBudget.optional(),
    /** "I have looked at the role of this account there, and it can only read." Only where the system does not tell it, and only for the place and the account as they are now. */
    confirmsReading: z.literal(true).optional(),
    price: DataPrice.optional(),
    audience: z.strictObject({ of: z.enum(['everyone', 'people']), people: z.array(Id).max(DATA_LIMITS.people) }).optional(),
    rows: z.strictObject({ by: z.enum(DATA_ROWS_BY), tables: z.array(DataRowsTable.extend({ schema: Chosen, name: Chosen })).max(DATA_LIMITS.tables) }).optional(),
    isPaused: z.boolean().optional(),
  })
export type DataConnectionPatch = z.input<typeof DataConnectionPatch>
export const DataQuestionBody = z.strictObject({
  /** Made by whoever asks. The same question sent twice, after a line that broke, is asked once; the second answer has no rows. */
  id: Id.optional(),
  title: Words.pipe(z.string().min(1).max(DATA_LIMITS.titleChars)),
  statement: z.string().min(1).max(DATA_LIMITS.statementChars),
})
export type DataQuestionBody = z.input<typeof DataQuestionBody>
export const DataEstimateBody = z.strictObject({ statement: z.string().min(1).max(DATA_LIMITS.statementChars) })
/** What a question would read, by the word of the warehouse. `reason`: why it would not be asked; null: it would. */
export const DataEstimate = z.strictObject({ reason: z.enum(DATA_REASONS).nullable(), message: z.string().max(2_000).nullable(), statedBytes: Bytes.nullable(), usd: z.number().min(0).nullable(), calls: z.number().int().min(0).nullable(), tables: z.array(z.string().max(600)).max(200) })
export type DataEstimate = z.infer<typeof DataEstimate>

/** What a source was asked and did for it, added up. `seconds`: how long it worked. `bytes`, `usd`, `calls`: null where it says none. `refused`: questions that never got there. */
const CostLine = {
  questions: z.number().int().min(0), refused: z.number().int().min(0), seconds: z.number().min(0), bytes: Bytes.nullable(), usd: z.number().min(0).nullable(), calls: z.number().int().min(0).nullable(),
}
/** ACR-9: what our questions cost a source. Days of UTC, as the limits of a day are. Whoever looks after the connection sees everybody, and everybody else sees themselves. */
export const DataCosts = z.strictObject({
  of: z.enum(['everyone', 'me']),
  /** Every day, the oldest first, and the last one is today. */
  days: z.array(z.strictObject({ day: z.iso.date(), ...CostLine })).max(DATA_LIMITS.questionsKeptDays),
  /** The most work first. `programs`: what orders and programs asked, in whosever name. `others`: all who come after the first ones, added up. */
  people: z.array(z.strictObject({ is: z.enum(['person', 'programs', 'others']), person: Person.nullable(), ...CostLine })).max(100),
  /** So many people are in the line `others`. */
  others: z.number().int().min(0),
})
export type DataCosts = z.infer<typeof DataCosts>

const Org = z.strictObject({ orgId: Id })
const OfConnection = Org.extend({ connectionId: Id })
const Answer = z.strictObject({ connection: DataConnection })
const at = '/api/v1/orgs/:orgId/data-connections' as const
const reads = { auth: 'session_or_token', scopes: ['data:read'], scope: 'org' } as const
const people = { auth: 'session', scope: 'org' } as const
const Search = z.string().trim().min(1).max(200).optional()

export const DATA_CONNECTION_ROUTES = {
  /** `mayBePlain`: this installation lets a connection to some private addresses go without encryption (`tls: off`). */
  'data.list': defineRoute({ id: 'data.list', method: 'GET', path: at, params: Org, response: z.strictObject({ items: z.array(DataConnection).max(DATA_LIMITS.connections), may: z.strictObject({ manage: z.boolean() }), mayBePlain: z.boolean() }), ...reads }),
  'data.create': defineRoute({ id: 'data.create', method: 'POST', path: at, params: Org, body: DataConnectionBody, response: Answer, status: 201, idempotency: 'supported', ...people }),
  'data.get': defineRoute({ id: 'data.get', method: 'GET', path: `${at}/:connectionId`, params: OfConnection, response: Answer, ...reads }),
  'data.update': defineRoute({ id: 'data.update', method: 'PATCH', path: `${at}/:connectionId`, params: OfConnection, body: DataConnectionPatch, response: Answer, ...people, idempotency: 'supported' }),
  'data.delete': defineRoute({ id: 'data.delete', method: 'DELETE', path: `${at}/:connectionId`, params: OfConnection, response: z.strictObject({ ok: z.literal(true) }), ...people, idempotency: 'supported' }),
  /** Tries the connection out and reads its tables again. The answer comes at once, and `state` says when it is over. */
  'data.check': defineRoute({ id: 'data.check', method: 'POST', path: `${at}/:connectionId/check`, params: OfConnection, response: Answer, status: 202, idempotency: 'supported', ...people }),
  'data.tables': defineRoute({
    id: 'data.tables', method: 'GET', path: `${at}/:connectionId/tables`, params: OfConnection,
    query: PageQuery.extend({ query: Search, schema: Name.min(1).optional(), state: z.enum(['seen', 'to_look_at', 'rows_not_set', 'chosen']).optional() }),
    response: Page(DataTableEntry).extend({ schemas: z.array(z.strictObject({ name: Name, tables: z.number().int().min(0) })).max(DATA_LIMITS.schemas) }), ...reads,
  }),
  'data.table': defineRoute({ id: 'data.table', method: 'GET', path: `${at}/:connectionId/table`, params: OfConnection, query: z.strictObject({ schema: Name.min(1), name: Name.min(1) }), response: z.strictObject({ table: DataTable }), ...reads }),
  'data.ask': defineRoute({
    id: 'data.ask', method: 'POST', path: `${at}/:connectionId/questions`, params: OfConnection, body: DataQuestionBody,
    response: z.strictObject({ question: DataQuestion, answer: DataRows.nullable() }), answerSeconds: 110, ...people,
  }),
  'data.estimate': defineRoute({ id: 'data.estimate', method: 'POST', path: `${at}/:connectionId/estimates`, params: OfConnection, body: DataEstimateBody, response: z.strictObject({ estimate: DataEstimate }), answerSeconds: 110, idempotency: 'supported', ...people }),
  'data.questions': defineRoute({
    id: 'data.questions', method: 'GET', path: `${at}/:connectionId/questions`, params: OfConnection,
    query: PageQuery.extend({ query: Search, state: z.enum(DATA_QUESTION_STATES).optional(), person: Id.optional() }), response: Page(DataQuestion), ...reads,
  }),
  'data.question': defineRoute({ id: 'data.question', method: 'GET', path: `${at}/:connectionId/questions/:questionId`, params: OfConnection.extend({ questionId: Id }), response: z.strictObject({ question: DataQuestion }), ...reads }),
  /** What the questions cost the source, by the day and by the person. */
  'data.costs': defineRoute({
    id: 'data.costs', method: 'GET', path: `${at}/:connectionId/costs`, params: OfConnection, query: z.strictObject({ days: z.coerce.number().int().min(1).max(DATA_LIMITS.questionsKeptDays).default(30) }),
    response: z.strictObject({ costs: DataCosts }), ...reads,
  }),
  /** The questions of the chats in a workspace, for the panel beside a chat. */
  'data.workspaceQuestions': defineRoute({
    id: 'data.workspaceQuestions', method: 'GET', path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/data-questions', params: Org.extend({ workspaceId: Id }),
    query: PageQuery.extend({ sessionId: z.string().min(1).max(200).optional() }), response: Page(DataQuestion), ...people,
  }),
} as const
