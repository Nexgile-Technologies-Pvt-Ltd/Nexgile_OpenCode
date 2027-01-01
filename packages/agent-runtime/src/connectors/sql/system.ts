/** What a database is for whoever asks it, whichever one it is, and what is said of an account that may do too much. `systems.ts` has all of them. */
import type { RowQuestions } from '@nexgile/agent-ontology/checks'
import type { DatabaseReader, SqlConnection } from '@nexgile/agent-ontology/from-sql'
import type { AccountReport, Around, Session } from './driver.ts'
import type { DatabaseSecret } from './secret.ts'
import { MOST_SECONDS, type SettingsOf, type SqlSettings, type SystemName } from './settings.ts'

export interface DatabaseSystem<Name extends SystemName = SystemName> {
  title: string
  /** The port when the settings name none. */
  portOf(settings: SettingsOf<Name>): number
  /** One machine that a test can knock at, when `host` can be the name of several of them. Rejects with the code of the DNS. */
  machineOf?(settings: SettingsOf<Name>): Promise<{ host: string; port: number }>
  /** Where it answers over HTTPS, whether somebody is signed in or not: `https://acme-eu1.example.test`. Absent: it has a line of its own. */
  addressOf?(settings: SettingsOf<Name>): string
  /** Opens one connection, or rejects with a `SqlFailure`. */
  open(settings: SettingsOf<Name>, secret: DatabaseSecret, signal: AbortSignal, around: Around): Promise<Session>
  /** Of a warehouse in the cloud, which takes longer and can sleep. */
  inCloud?: {
    /** So long it works on one question. */
    readMs(settings: SettingsOf<Name>): number
  }
  /** For the drafts of the business map and the watch over it. */
  reader(connection: SqlConnection, name: string): DatabaseReader
  /** For the checks of the map. */
  rows(connection: SqlConnection): RowQuestions
  /**
   * Why no read is made with an account that can change something. Null for PostgreSQL alone: its transactions for reading hold by themselves,
   * and connections of before go on with a warning. A test of a new connection refuses such an account everywhere.
   */
  whyOnlyReading: string | null
  /** Why an account can write whose rights say that it only reads, and what to do. Of a server that can run without checking any right. */
  whenNothingIsChecked?: string
  /** What an administrator runs in the database to make an account that can only read. The password is a word to replace. With `hasNoStatement`: what such an account is, in words. */
  accountForReading(settings: SettingsOf<Name>): string
  hasNoStatement?: boolean
}

export const NEW_ACCOUNT = 'nexgile_reader'
export const PASSWORD = '<a long password>'

/** Its settings, in what all of them have in common. */
type InCloud = Pick<SettingsOf<'snowflake'>, 'port' | 'tls' | 'most_seconds'> & { host?: string | undefined }
export const inCloud = { readMs: ({ most_seconds }: InCloud) => (most_seconds ?? MOST_SECONDS) * 1000 }
export const addressOf = ({ host, port, tls }: InCloud) => `${tls === 'off' ? 'http' : 'https'}://${host}${port === undefined ? '' : `:${port}`}`
export const NO_TRANSACTION = 'It has no transaction that can only read, so the account must have no right to change.'

/** Why this account must not be used for reads, or null. */
export function refusalWith(system: DatabaseSystem, settings: SqlSettings, { refusal, canChange }: AccountReport): string | null {
  const { whyOnlyReading } = system
  return refusal ?? (canChange === null || whyOnlyReading === null ? null : `The account can change something (${canChange}). ${whyOnlyReading} ${howToReadWith(system, settings)}`)
}

export const howToReadWith = (system: DatabaseSystem, settings: SqlSettings): string => `Make an account that can only read: ${system.accountForReading(settings)}`
