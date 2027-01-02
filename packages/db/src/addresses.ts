/**
 * The addresses of the database, looked at once before the service begins. Whoever sets up an installation writes two of them, and what
 * PostgreSQL says about a wrong one names neither the setting nor what to do. Some wrong ones work, too: with a login that may read the rows of
 * everybody the organisations would not be kept apart, and nothing would say so.
 */
import { SQL } from 'bun'
import { lookup } from 'node:dns/promises'
import { isBehindPooler, isConnectionError, mapDbError, sqlState } from './errors.ts'
import { OWN_SETTINGS } from './pool.ts'
import { databaseName, databaseUser } from './url.ts'

export type AddressSetting = 'DATABASE_URL' | 'DATABASE_SYSTEM_URL'
/** The role of a setting: its login is this role, or has its rights. */
const ROLE_OF: Record<AddressSetting, string> = { DATABASE_URL: 'nexgile_app', DATABASE_SYSTEM_URL: 'nexgile_system' }

/** Something in an address of the database is wrong. The message never has a password; it names the setting, the machine, the login and the database. */
export class DatabaseAddressError extends Error {
  override readonly name = 'DatabaseAddressError'
  constructor(readonly event: string, readonly setting: string, problem: string, options?: { cause?: unknown }) {
    super(`${setting}: ${problem}`, options)
  }
}

/** The machine and its port, as they stand in the address. */
export function databasePlace(url: string): string {
  const address = URL.parse(url)
  return address?.hostname ? `${address.hostname}:${address.port || '5432'}` : 'the machine that it names'
}

const CERTIFICATE = /CERT|SIGNATURE|ISSUER/
const QUIET = new Set(['ERR_POSTGRES_CONNECTION_TIMEOUT', 'ETIMEDOUT'])
const NOBODY = new Set(['ERR_POSTGRES_CONNECTION_REFUSED', 'ECONNREFUSED'])

const isNumber = (host: string): boolean => /^(?:\d+\.){3}\d+$|^\[/.test(host)
const isKnown = (host: string): Promise<boolean> => isNumber(host) ? Promise.resolve(true) : lookup(host).then(() => true, () => false)

/** What went wrong with the first connection to an address, in words for the person who wrote it; null for what has nothing to do with the address. */
export async function addressProblem(error: unknown, setting: string, url: string): Promise<DatabaseAddressError | null> {
  const told = (event: string, problem: string) => new DatabaseAddressError(event, setting, problem, { cause: error })
  const place = databasePlace(url)
  const code = String((error as { code?: unknown } | null)?.code ?? '')
  const words = error instanceof Error ? error.message : ''
  // its own words come from the service, which says what a pooler lacks
  if (isBehindPooler(error)) return null
  switch (sqlState(error)) {
    case '28P01':
      return told('database_login_refused', `the database at ${place} does not take the password of "${databaseUser(url)}". A sign such as / # ? % in a password is written as in an address (%2F %23 %3F %25)`)
    case '28000':
      return told('database_login_refused', `the database at ${place} does not let "${databaseUser(url)}" in: ${words}`)
    case '3D000':
      return told('database_missing', `there is no database "${databaseName(url) || databaseUser(url)}" at ${place}; its name stands behind the last / of the address`)
  }
  if (code === 'ERR_POSTGRES_TLS_NOT_AVAILABLE') return told('database_without_tls', `the database at ${place} speaks no TLS, and the address asks for it with sslmode`)
  if (code === 'ERR_TLS_CERT_ALTNAME_INVALID') return told('database_certificate_refused', `the certificate of the database at ${place} is for another name; write the name that stands in it into the address`)
  if (CERTIFICATE.test(code)) return told('database_certificate_refused', `nobody here trusts the certificate of the database at ${place} (${words}); give the one of its authority with NODE_EXTRA_CA_CERTS`)
  if (!isConnectionError(error)) return null
  const host = URL.parse(url)?.hostname ?? ''
  const why = !(await isKnown(host)) ? `nobody here knows a machine of the name ${host}`
    : QUIET.has(code) ? 'it does not answer; a firewall may keep this machine out'
    : NOBODY.has(code) ? 'nobody listens there'
    : sqlState(error) ? words
    : 'what answers there is no PostgreSQL, or it hangs up'
  return told('database_unavailable', `cannot reach the database at ${place}: ${why}`)
}

interface Login { name: string; super: boolean; database: string; server: string; has_schema: boolean; is_app: boolean; is_system: boolean }

async function loginOf(setting: AddressSetting, url: string): Promise<Login> {
  let sql: SQL | null = null
  try {
    sql = new SQL(url, { max: 1, connectionTimeout: 5, idleTimeout: 1, connection: { ...OWN_SETTINGS } })
    const has = (role: string) => sql!`(select pg_has_role(current_user, oid, 'USAGE') from pg_roles where rolname = ${role})`
    const [row] = await sql`
      select current_user::text as name, current_database()::text as database, pg_postmaster_start_time()::text as server,
        (select rolsuper from pg_roles where rolname = current_user) as super, to_regclass('public.schema_migrations') is not null as has_schema,
        coalesce(${has('nexgile_app')}, false) as is_app, coalesce(${has('nexgile_system')}, false) as is_system`
    return row as Login
  } catch (error) {
    throw (await addressProblem(error, setting, url)) ?? mapDbError(error, 'connect')
  } finally {
    await sql?.close().catch(() => {})
  }
}

/**
 * Signs in once with each address, and throws a DatabaseAddressError for the first that is wrong. `isLax`: in development and tests a superuser may
 * stand in both, and `createDb` then takes the role of the application itself.
 */
export async function checkAddresses({ url, systemUrl, isLax }: { url: string; systemUrl: string | null; isLax: boolean }): Promise<void> {
  const app = await loginOf('DATABASE_URL', url)
  const system = systemUrl ? await loginOf('DATABASE_SYSTEM_URL', systemUrl) : null
  if (system && (system.server !== app.server || system.database !== app.database)) {
    throw new DatabaseAddressError('database_addresses_apart', 'DATABASE_SYSTEM_URL', `leads to another database ("${system.database}" at ${databasePlace(systemUrl!)}) than DATABASE_URL ("${app.database}" at ${databasePlace(url)}); both have to lead to the same one`)
  }
  // without its tables the roles may not be there either, and the service says what is missing
  if (!app.has_schema) return
  const unfit = (setting: AddressSetting, problem: string) => new DatabaseAddressError('database_login_unfit', setting, `${problem}. It has to be ${ROLE_OF[setting]}, or a login with the rights of it`)
  if (!app.super && app.is_system) throw unfit('DATABASE_URL', `signs in as "${app.name}", which reads the rows of every organisation, as the login of DATABASE_SYSTEM_URL does. Perhaps the two are exchanged`)
  if (!app.super && !app.is_app) throw unfit('DATABASE_URL', `signs in as "${app.name}", which has no rights on the tables`)
  if (app.super && !isLax) return
  if (system && !system.super && !system.is_system) throw unfit('DATABASE_SYSTEM_URL', `signs in as "${system.name}", which may not do the work that belongs to no organisation`)
}
