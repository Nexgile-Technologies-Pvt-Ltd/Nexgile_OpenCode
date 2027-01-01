/**
 * How an account signs in to SQL Server and Azure SQL (DAT-3). Read on 28 December 2026:
 * - Microsoft Entra: https://learn.microsoft.com/azure/azure-sql/database/authentication-aad-overview and
 *   https://learn.microsoft.com/azure/azure-sql/database/authentication-azure-ad-user-assigned-managed-identity
 * - how a token and the proof of Windows travel: https://learn.microsoft.com/openspecs/windows_protocols/ms-tds/ (LOGIN7, FEDAUTH and SSPI)
 * - the name of the service for Kerberos: https://learn.microsoft.com/sql/database-engine/configure-windows/register-a-service-principal-name-for-kerberos-connections
 *
 * With Entra and with Kerberos there is no password of the database anywhere: not in the settings, not in the store of secrets, not in the log.
 */
import type { Connection, ConnectionConfiguration } from 'tedious'
import type { SecretSource } from '../../secrets/local.ts'
import type { AzureAccess } from '../../secrets/places.ts'
import type { Access } from '../../secrets/service.ts'
import { azureLogin, nameInToken } from '../../secrets/azure.ts'
import { SecretUnreadable } from '../../secrets/unreadable.ts'
import type { Around } from './driver.ts'
import { NoProof, SqlFailure } from './failure.ts'
import { kerberosProof } from './kerberos/index.ts'
import type { DatabaseSecret } from './secret.ts'
import { type SettingsOf, wayOf } from './settings.ts'
import { growing } from './warehouse/caller.ts'
import { waited } from './warehouse/pause.ts'

type Settings = SettingsOf<'sqlserver'>

/** The usual cloud of Microsoft and the two beside it. Each has databases, a sign-in and a name for its tokens of its own: https://learn.microsoft.com/entra/identity-platform/authentication-national-cloud */
const CLOUDS = [
  { hosts: /\.database\.usgovcloudapi\.net$/i, signIn: 'https://login.microsoftonline.us', audience: 'https://database.usgovcloudapi.net' },
  { hosts: /\.database\.chinacloudapi\.cn$/i, signIn: 'https://login.partner.microsoftonline.cn', audience: 'https://database.chinacloudapi.cn' },
]
const USUAL_CLOUD = { signIn: 'https://login.microsoftonline.com', audience: 'https://database.windows.net' }
/** The cloud of a database. Behind an address of one's own network the sign-in says it. */
export function cloudOf({ host, sign_in_url: signIn }: Pick<Settings, 'host' | 'sign_in_url'>): { signIn: string; audience: string } {
  const own = CLOUDS.find((cloud) => cloud.hosts.test(host) || cloud.signIn === signIn) ?? USUAL_CLOUD
  return { signIn: signIn ?? own.signIn, audience: own.audience }
}

/** The ways that ask Microsoft Entra for a token. */
export const ENTRA_WAYS: ReadonlySet<string> = new Set(['machine', 'oauth', 'certificate'])

/** What proves the account for one connection. */
export interface Proof {
  authentication: NonNullable<ConnectionConfiguration['authentication']>
  /** The proof by Kerberos, which goes in place of a name and a password. */
  kerberos?: Buffer
  /** A token of Entra. `isKept`: it was there from before, so another one may be better. */
  token?: { value: string; isKept: boolean }
  /** No read begins on a connection that was opened with it after this moment. */
  endsAt?: number
}

/** Rejects with a `SqlFailure`. While the service that gives the tokens is away it is asked again, until `signal` ends it. `refused`: the database did not take this token. */
export async function proofOf(settings: Settings, secret: DatabaseSecret, signal: AbortSignal, around: Around, refused: string | null = null): Promise<Proof> {
  const way = wayOf(settings)
  if (way === 'password') return { authentication: { type: 'default', options: { userName: settings.user!, password: secret.password } } }
  if (way === 'kerberos') return { authentication: { type: 'ntlm', options: { domain: 'KERBEROS', userName: '', password: '' } }, kerberos: await untilAway(signal, () => kerberosProof(serviceOf(settings), signal)) }
  const access = accessOf(settings, secret, around)
  const kept = access.held()
  const value = await untilAway(signal, () => access.token(refused).catch((error: unknown) => { throw ofAzure(error) }))
  return { authentication: { type: 'azure-active-directory-access-token', options: { token: value } }, token: { value, isKept: value === kept }, endsAt: access.heldUntil() }
}

/** By this name a domain knows a SQL Server, also at another port than the usual one. */
const serviceOf = ({ service_name: name, host, port }: Settings): string => name ?? `MSSQLSvc/${host}:${port ?? 1433}`

const KEPT = 'entra'
const accessOf = (settings: Settings, secret: DatabaseSecret, around: Around): Access => entraAccess(settings, cloudOf(settings), secret, around)
/** What Microsoft Entra gives an account for `audience`. The sessions of one connection share it. */
export function entraAccess(settings: Pick<Settings, 'client_id' | 'tenant' | 'sign_in'>, { signIn, audience }: { signIn: string; audience: string }, secret: DatabaseSecret, { fetch, now, kept }: Pick<Around, 'fetch' | 'now' | 'kept'>): Access {
  const known = kept.get(KEPT) as Access | undefined
  if (known) return known
  const values: Record<string, string | undefined> = { secret: secret.password, certificate: secret.certificate?.pem, password: secret.certificate?.password }
  const own: SecretSource = { read: (place) => Promise.resolve(values[(place as { env: string }).env]!) }
  const made = azureLogin({ access: whoOf(settings, secret), signInAddress: signIn, audience, setting: 'sign_in', orOnPage: 'the page of the connection', identityIn: '"client_id"' }, { fetch, own, now })
  kept.set(KEPT, made)
  return made
}

function whoOf({ client_id: clientId, tenant, sign_in: way }: Pick<Settings, 'client_id' | 'tenant' | 'sign_in'>, { certificate }: DatabaseSecret): AzureAccess {
  if (way === 'machine') return clientId === undefined ? 'machine' : { identity: clientId }
  if (way === 'oauth') return { tenant: tenant!, clientId: clientId!, secret: { env: 'secret' } }
  return { tenant: tenant!, clientId: clientId!, certificate: { env: 'certificate' }, ...(certificate?.password !== undefined && { password: { env: 'password' } }) }
}

export const ofAzure = (error: unknown): unknown => {
  if (!(error instanceof SecretUnreadable)) return error
  return error.code === 'away' ? new NoProof('not_sent', 'sign_in_not_possible', error.message, true) : new NoProof('refused', 'no_login', error.message)
}

const FIRST_PAUSE_MS = 200
const MOST_PAUSE_MS = 3_000
/** Nothing was asked yet, so whoever waits for a sign-in waits as long as the read may take. */
async function untilAway<T>(signal: AbortSignal, ask: () => Promise<T>): Promise<T> {
  const over = Promise.withResolvers<never>()
  over.promise.catch(() => {})
  const stop = () => over.reject(signal.reason as Error)
  signal.throwIfAborted()
  signal.addEventListener('abort', stop, { once: true })
  let last: SqlFailure | null = null
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        return await Promise.race([ask(), over.promise])
      } catch (error) {
        if (signal.aborted || !(error instanceof SqlFailure) || !error.mayPass) throw error
        last = error
      }
      await waited(growing(attempt, FIRST_PAUSE_MS, MOST_PAUSE_MS), signal)
    }
  } catch (error) {
    // it says who did not answer, and not that the database is slow
    throw signal.aborted && last !== null ? new NoProof('not_sent', last.code, `${last.message} The database was not asked.`) : error
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

/** Who the database did not let in, and what its administrator writes. */
export function notLetIn(settings: Settings, { token }: Proof): string {
  const way = wayOf(settings)
  const again = 'The database did not accept the account of the connection, or the account may not use this database.'
  if (way === 'kerberos') return `${again} It is the Windows account of the ticket on this machine. The database needs a login "from windows" for it, and a user.`
  if (!token) return again
  const { name, clientId } = nameInToken(token.value)
  const who = [name === null ? null : `"${name}"`, clientId === null ? null : `client id ${clientId}`].filter((one) => one !== null)
  return `${again} It is an identity of Microsoft Entra${who.length === 0 ? '' : ` (${who.join(', ')})`}. The database needs a user for it, made with "create user [its name] from external provider".`
}

/** The parts of the driver that are not in its description. It knows Windows accounts only with a name and a password (NTLM). */
interface Inside {
  config: { server: string; options: Record<string, unknown> }
  messageIo: { sendMessage(type: number, data: Buffer): void }
  sendLogin7Packet(): void
}
const LOGIN7 = 0x10
const TDS_7_4 = 0x74000004

/** Lets the connection sign in with the proof of Kerberos. The server answers with its own proof and lets it in at once: a second round, as NTLM has one, never comes. */
export async function signInWithKerberos(connection: Connection, proof: Buffer): Promise<void> {
  const { default: Login7Payload } = (await import('tedious/lib/login7-payload.js')) as unknown as { default: new (head: object) => Record<string, unknown> & { toBuffer(): Buffer } }
  const inside = connection as unknown as Inside
  inside.sendLogin7Packet = () => {
    const { server, options } = inside.config
    const login = new Login7Payload({ tdsVersion: TDS_7_4, packetSize: options.packetSize, clientProgVer: 0, clientPid: process.pid, connectionId: 0, clientTimeZone: 0, clientLcid: 0x409 })
    Object.assign(login, { sspi: proof, hostname: 'nexgile', serverName: server, appName: options.appName, libraryName: 'nexgile', language: options.language, database: options.database, clientId: Buffer.from([1, 2, 3, 4, 5, 6]), initDbFatal: true })
    inside.messageIo.sendMessage(LOGIN7, login.toBuffer())
  }
  // the driver would take the answer of the server for a question of NTLM
  Object.defineProperty(connection, 'ntlmpacket', { get: () => undefined, set: () => {} })
}
