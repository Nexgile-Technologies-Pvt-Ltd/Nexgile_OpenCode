/**
 * The settings of a connection of the kind `sql`: where the database is and how it is asked. The password is no part of them.
 *
 * Each system has fields of its own beside the ones that all have. `describeSettings` (systems.ts) makes the form of a page from the same schemas.
 */
import { z } from 'zod'
import { isTimeZone } from '@nexgile/agent-spec/schema'
import { problemIn } from '../settings.ts'

const line = (max: number) => z.string().min(1).max(max).regex(/^[^\p{Cc}]*$/u, 'Write one line.')

/** What every database on a machine with an address has. */
const onMachine = {
  host: line(255).regex(/^[^\s/@?#]+$/, 'Write only the name or the address of the machine, without "//" and without a port.'),
  port: z.int().min(1).max(65_535).optional(),
  database: line(128),
  user: line(128).describe('An account that can only read, and only what agents may see.'),
  /** `verify`: the connection is encrypted and the certificate is checked. `off`: only for a database on the same machine. */
  tls: z.enum(['verify', 'off']).optional(),
  /** The certificate of the company's own certificate authority, as PEM. */
  ca: z.string().max(100_000).startsWith('-----BEGIN CERTIFICATE-----').optional(),
  /** The zone of times that the database keeps without one. */
  time_zone: z.string().refine(isTimeZone, 'Write a name of the time zone database, such as "Europe/Berlin".').optional(),
  /** Reads at the same time. The others wait. */
  at_once: z.int().min(1).max(50).optional(),
}
/**
 * The name under which the database gets the person: a setting such as `app.person` on PostgreSQL (`current_setting('app.person', true)`),
 * a key of the session context on SQL Server (`session_context(N'person')`).
 */
const personSetting = z.string().max(100).regex(/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$/, 'Write a name such as "app.person".').optional()
/** `certificate`: the account shows a certificate of its own. Then the secret of the connection has several parts (secret.ts). */
const byCertificate = z.enum(['password', 'certificate']).optional()

const PostgresSettings = z.strictObject({
  system: z.literal('postgresql'),
  ...onMachine,
  person_setting: personSetting.refine((name) => name === undefined || name.includes('.'), 'On PostgreSQL the name of an own setting has a point in it, such as "app.person".'),
  sign_in: byCertificate,
})
const SqlServerSettings = z.strictObject({ system: z.literal('sqlserver'), ...onMachine, person_setting: personSetting })
const MysqlSettings = z.strictObject({ system: z.literal('mysql'), ...onMachine, sign_in: byCertificate })
const MariaDbSettings = z.strictObject({ system: z.literal('mariadb'), ...onMachine, sign_in: byCertificate })
const OracleSettings = z.strictObject({
  system: z.literal('oracle'),
  ...onMachine,
  // the two stand in one text for the driver, where a bracket would begin another part
  host: line(255).regex(/^[\w.:-]+$/, 'Write only the name or the address of the machine, without "//" and without a port.'),
  database: line(128).regex(/^[\w.$#-]+$/, 'Write only the name of the service.').describe('The name of the service, such as ORDERS or orders.example.com.'),
  /** `wallet`: the account shows the certificate of a wallet. Then the secret of the connection has several parts (secret.ts). */
  sign_in: z.enum(['password', 'wallet']).optional(),
})

export const SqlSettingsSchema = z
  .discriminatedUnion('system', [PostgresSettings, SqlServerSettings, OracleSettings, MysqlSettings, MariaDbSettings], { error: 'There are the systems "postgresql", "sqlserver", "oracle", "mysql" and "mariadb".' })
  .superRefine((settings, ctx) => {
    if ('sign_in' in settings && settings.sign_in !== undefined && settings.sign_in !== 'password' && settings.tls === 'off') ctx.addIssue({ code: 'custom', message: 'A certificate is only shown on an encrypted connection. Take out "tls: off".', path: ['sign_in'] })
  })
export type SqlSettings = z.infer<typeof SqlSettingsSchema>
export type SystemName = SqlSettings['system']
export type SettingsOf<System extends SystemName> = Extract<SqlSettings, { system: System }>

/** The setting on PostgreSQL and the key on SQL Server when nothing is written. */
export const DEFAULT_PERSON_SETTING = 'nexgile.person'

export const personSettingOf = (settings: SqlSettings): string => ('person_setting' in settings ? settings.person_setting : undefined) ?? DEFAULT_PERSON_SETTING

/** What a person has to repair in the settings, or null. */
export const settingsProblem = (settings: unknown): string | null => problemIn(SqlSettingsSchema, settings)
