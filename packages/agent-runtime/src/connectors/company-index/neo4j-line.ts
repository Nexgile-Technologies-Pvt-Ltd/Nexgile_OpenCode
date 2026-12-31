/** The line to a Neo4j, which speaks Bolt. Its driver keeps the connections, and knows which machine of a cluster takes a change. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BookmarkManager, Driver } from 'neo4j-driver-lite'
import { type GraphLine, IndexAway, StoreProblem } from '../../search/stores/index.ts'
import { within } from '../deadline.ts'
import { SIGN_IN_NEEDED } from '../failure.ts'
import { type Around, readOnly } from './line.ts'
import { cutOff, type Database, IDLE_MS, type Opening, USUAL_AT_ONCE } from './pool.ts'

const CONNECT_MS = 5_000
type Library = (typeof import('neo4j-driver-lite'))['default']
interface Open {
  library: Library
  driver: Driver
  /** So that a question sees what was written before it, whichever machine of a cluster answers. */
  seen: BookmarkManager
  /** Of the certificate of a company, which the driver reads from a file. */
  folder: string | null
}

export class Neo4jPool implements Database<GraphLine> {
  private open: Promise<Open> | null = null
  private busy = 0
  private rest: ReturnType<typeof setTimeout> | null = null
  /** It has answered once, so the settings of the connection are right. */
  private hasAnswered = false
  constructor(private readonly opening: Opening) {}

  with<T>(signal: AbortSignal, around: Around, title: string, work: (line: GraphLine) => Promise<T>): Promise<T> {
    return within(this.lent(({ library, driver, seen }) =>
      work({
        rows: async (text, values, asked, writes) => {
          if (writes && !around.mayWrite) throw readOnly(title)
          asked.throwIfAborted()
          const session = driver.session({ database: this.opening.settings.database!, defaultAccessMode: writes ? library.session.WRITE : library.session.READ, bookmarkManager: seen })
          // it ends the question over there, too
          const stop = (): void => void session.close().catch(() => undefined)
          asked.addEventListener('abort', stop, { once: true })
          try {
            const { records } = await session.run(text, sent(library, values) as Record<string, unknown>, { timeout: Math.max(1, Math.round(around.timeoutMs)) })
            this.hasAnswered = true
            return records.map((record) => came(library, record.toObject()) as Record<string, unknown>)
          } catch (error) {
            throw this.problem(error, title)
          } finally {
            asked.removeEventListener('abort', stop)
            stop()
          }
        },
      }),
    ), signal)
  }
  problem(error: unknown, title: string): Error {
    return graphProblem(error, title, this.hasAnswered)
  }

  private async lent<T>(work: (open: Open) => Promise<T>): Promise<T> {
    this.open ??= this.connect()
    const { open } = this
    if (this.rest !== null) clearTimeout(this.rest)
    this.busy++
    try {
      return await work(await open)
    } finally {
      this.busy--
      if (this.busy === 0 && this.open !== null) {
        this.rest = setTimeout(() => this.close(), IDLE_MS)
        this.rest.unref?.()
      }
    }
  }

  private async connect(): Promise<Open> {
    const { settings: { host, port, user, tls, ca, at_once }, password } = this.opening
    // only who asks such a database loads its driver
    const { default: library } = await import('neo4j-driver-lite')
    const word = await password()
    const folder = ca === undefined ? null : mkdtempSync(join(tmpdir(), 'nexgile-ca-'))
    if (folder !== null) writeFileSync(join(folder, 'ca.pem'), ca!, { mode: 0o600 })
    // without a port it is the name of a cluster, which says itself where its machines are
    const address = port === undefined ? `neo4j://${host!}` : `bolt://${host!}:${port}`
    const driver = library.driver(address, library.auth.basic(user!, word), {
      encrypted: tls === 'off' ? 'ENCRYPTION_OFF' : 'ENCRYPTION_ON',
      ...(folder === null ? { trust: 'TRUST_SYSTEM_CA_SIGNED_CERTIFICATES' as const } : { trust: 'TRUST_CUSTOM_CA_SIGNED_CERTIFICATES' as const, trustedCertificates: [join(folder, 'ca.pem')] }),
      maxConnectionPoolSize: at_once ?? USUAL_AT_ONCE, connectionTimeout: CONNECT_MS, disableLosslessIntegers: true, telemetryDisabled: true, userAgent: 'nexgile-runtime',
      // a label that nobody has used yet is no news
      notificationFilter: { minimumSeverityLevel: 'OFF' },
    })
    return { library, driver, seen: library.bookmarkManager(), folder }
  }

  close(): void {
    if (this.rest !== null) clearTimeout(this.rest)
    void this.open?.then(async ({ driver, folder }) => {
      await driver.close()
      if (folder !== null) rmSync(folder, { recursive: true, force: true })
    }).catch(() => undefined)
    this.open = null
  }
}

/** A whole number is one over there, too. The numbers of a vector have a point, also when nothing stands behind it. */
function sent(library: Library, value: unknown): unknown {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? library.int(value) : value
  if (value instanceof Float64Array || value instanceof Float32Array) return Array.from(value)
  if (Array.isArray(value)) return value.map((one) => sent(library, one))
  return typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, sent(library, one)])) : value
}
/** A moment is its text, in UTC when it says where it was. What else is not JSON is the text that the database gives it. */
function came(library: Library, value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return typeof value === 'bigint' ? Number(value) : value
  if (Array.isArray(value)) return value.map((one) => came(library, one))
  if (library.isDateTime(value)) return value.toStandardDate().toISOString()
  if ([Object.prototype, null].includes(Object.getPrototypeOf(value) as null)) return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, came(library, one)]))
  return String(value)
}

const TRUST = /certificate is not trusted|altname|self.signed|unable to (?:get|verify)/i
function graphProblem(error: unknown, title: string, hasAnswered: boolean): Error {
  if (error instanceof StoreProblem || error instanceof IndexAway || !(error instanceof Error)) return error as Error
  const { code = '', message } = error as Error & { code?: string }
  if (/^Neo\.ClientError\.Security\.(Forbidden|AuthorizationExpired)$/.test(code)) return new StoreProblem('strange', `The account may not do this in ${title}. To read it needs the role "reader", and to write the role "architect", each for its database.`)
  if (code.startsWith('Neo.ClientError.Security.')) return new IndexAway(SIGN_IN_NEEDED, `${title} does not accept the account or its password.`, false)
  if (code === 'Neo.ClientError.Database.DatabaseNotFound') return new IndexAway(SIGN_IN_NEEDED, 'The database of the connection does not exist.', false)
  if (/TimedOut|Terminated/.test(code)) return new IndexAway('timeout', `${title} took too long for the search, and ended it.`, true)
  if (code.startsWith('Neo.TransientError.') || /NotALeader|DatabaseUnavailable|ForbiddenOnReadOnlyDatabase/.test(code)) return new IndexAway('away', `${title} takes no question at the moment (${code.split('.').at(-1)}).`, true)
  if (code === 'Neo.ClientError.Statement.AccessMode') return readOnly(title)
  if (code.startsWith('Neo.')) {
    if (/IndexNotFound/.test(code) || /no such (?:vector|fulltext) schema index/i.test(message)) return new StoreProblem('no_index', `${title} has no such index, or it has gone.`)
    if (/dimension/i.test(message)) return new StoreProblem('cannot', `${title} cannot compare the vector: the ones in the index have another number of numbers.`)
    // its own message can hold a value that was searched
    return new StoreProblem('strange', `${title} refused the question (${code.split('.').at(-1)}). Its own log says why.`)
  }
  if (TRUST.test(message)) return new IndexAway('not_trusted', 'The certificate of the database is not trusted. Put the certificate of your certificate authority into the settings of the connection.', false)
  if (/no longer possible to write/i.test(message)) return new IndexAway('away', `${title} takes no change at the moment: another machine of the cluster takes the lead.`, true)
  if (hasAnswered && /closed by server|SessionExpired/.test(`${code} ${message}`)) return cutOff(title)
  if (/responded HTTP/.test(message)) return new IndexAway('not_reachable', 'This port speaks HTTP. Write the port for Bolt, which is 7687 as long as nobody has changed it.', false)
  if (/ServiceUnavailable|SessionExpired/.test(code) || /timed? ?out|ECONN|EPIPE/i.test(message)) return new IndexAway('not_reachable', 'The database could not be reached, or it does not speak as the settings say: with encryption, or without it.', true)
  return error
}
