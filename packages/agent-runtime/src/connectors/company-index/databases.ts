/**
 * The lines to the two stores that are databases with a protocol of their own: PostgreSQL, and MongoDB. A few connections stay open for the next
 * question, and go when nobody has asked for a while, or when the settings or the secret have changed.
 */
import { MongoClient, type MongoClientOptions, MongoServerError } from 'mongodb'
import pg from 'pg'
import { type CommandLine, IndexAway, type SqlLine, StoreProblem } from '../../search/stores/index.ts'
import { within } from '../deadline.ts'
import { CallFailure, SIGN_IN_NEEDED, whyNoSettings } from '../failure.ts'
import { SqlFailure } from '../sql/failure.ts'
import { connect } from '../sql/postgres.ts'
import { secretOf } from '../sql/secret.ts'
import { type Around, MachineTokens, type LineParts, type OpenConnection, readOnly } from './line.ts'
import { type CompanyIndexSettings, wayOf } from './settings.ts'

const USUAL_AT_ONCE = 5
const IDLE_MS = 60_000

/** What a line of one of them needs to be opened. */
interface Opening {
  settings: CompanyIndexSettings
  secret: string | null
}
type Session = Awaited<ReturnType<typeof connect>>

/**
 * Vectors are asked for with a filter. Without this, an index gives what is nearest first and then takes out what does not fit, until next to
 * nothing is left. It is said in each transaction: behind a pooler the next one has another connection. A pgvector before 0.8.0 does not have
 * it, and refuses the name as soon as a connection has used a vector.
 */
const WITH_FILTERS = [['hnsw', 'ef_search', 'strict_order'], ['ivfflat', 'probes', 'relaxed_order']]
  .map(([index, always, order]) => `select set_config('${index}.iterative_scan', '${order}', true) where current_setting('${index}.${always}', true) is null or current_setting('${index}.iterative_scan', true) is not null`).join('; ')

abstract class Pool<S> {
  private free: Array<{ session: S; since: number }> = []
  private open = 0
  private readonly waiting: Array<() => void> = []
  private readonly sweep: ReturnType<typeof setInterval>
  private isClosed = false

  constructor(private readonly most: number) {
    this.sweep = setInterval(() => this.sweepIdle(), IDLE_MS / 4)
    this.sweep.unref?.()
  }

  protected abstract make(signal: AbortSignal): Promise<S>
  protected abstract end(session: S): void

  async with<T>(signal: AbortSignal, work: (session: S) => Promise<T>): Promise<T> {
    while (this.open >= this.most && this.free.length === 0) await this.turn(signal)
    signal.throwIfAborted()
    const kept = this.free.pop()
    if (!kept) this.open++
    let session: S | null = kept?.session ?? null
    let isGood = false
    const stop = (): void => {
      if (session !== null) this.end(session)
    }
    signal.addEventListener('abort', stop, { once: true })
    try {
      session ??= await this.make(signal)
      const result = await within(work(session), signal)
      isGood = true
      return result
    } catch (error) {
      // the database said no, and the line is as good as before
      isGood = error instanceof StoreProblem
      throw error
    } finally {
      signal.removeEventListener('abort', stop)
      if (isGood && !this.isClosed && session !== null) this.free.push({ session, since: performance.now() })
      else {
        this.open--
        if (session !== null) this.end(session)
      }
      this.waiting.shift()?.()
    }
  }

  /** Until a line is free. Whoever does not wait any more takes no turn away from the others. */
  private async turn(signal: AbortSignal): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>()
    this.waiting.push(resolve)
    try {
      await within(promise, signal)
    } catch (error) {
      const at = this.waiting.indexOf(resolve)
      if (at >= 0) this.waiting.splice(at, 1)
      else this.waiting.shift()?.()
      throw error
    }
  }

  private sweepIdle(): void {
    const from = performance.now() - IDLE_MS
    for (const { session } of this.free.filter(({ since }) => since < from)) {
      this.open--
      this.end(session)
    }
    this.free = this.free.filter(({ since }) => since >= from)
  }

  close(): void {
    this.isClosed = true
    clearInterval(this.sweep)
    for (const { session } of this.free.splice(0)) {
      this.open--
      this.end(session)
    }
  }
}

/** The same account in the words of every other database. */
export const asDatabase = ({ host, database, user, sign_in: signIn }: CompanyIndexSettings): Parameters<typeof secretOf>[0] => ({ system: 'postgresql', host: host!, database: database!, user: user!, sign_in: wayOf(signIn) === 'certificate' ? 'certificate' : 'password' })

class PostgresPool extends Pool<Session> {
  constructor(private readonly opening: Opening, private readonly password: () => Promise<string>) {
    super(opening.settings.at_once ?? USUAL_AT_ONCE)
  }
  protected async make(signal: AbortSignal): Promise<Session> {
    const { settings } = this.opening
    const secret = secretOf(asDatabase(settings), await this.password())
    return connect({ host: settings.host!, port: settings.port, database: settings.database!, user: settings.user!, tls: settings.tls, ca: settings.ca }, secret, signal, 'nexgile-runtime')
  }
  protected end({ destroy }: Session): void {
    destroy()
  }
}

/** Classes of PostgreSQL that can pass by themselves: the line, no more room, a program that ends it, and a restart. */
const PASSES = /^(08|53|57P0|55P03|40)/
const WORDS: Readonly<Record<string, (title: string) => string>> = {
  '42501': (title) => `The account may not read this table of ${title}. Give it SELECT on it.`,
  '42P01': (title) => `${title} has no such table, or it has gone.`,
  '42703': (title) => `A column that the settings name is not in the table of ${title} any more.`,
  '22000': (title) => `${title} cannot compare the vector: the ones in the table have another number of numbers.`,
}
function sqlProblem(error: unknown, title: string): Error {
  if (error instanceof SqlFailure && error.code === 'no_login') return new IndexAway(SIGN_IN_NEEDED, error.message, false)
  if (error instanceof SqlFailure || error instanceof CallFailure) return new IndexAway(error.code, error.message, !['bad_connection', 'no_login'].includes(error.code))
  const { code } = error as { code?: unknown }
  if (typeof code !== 'string' || !/^[0-9A-Z]{5}$/.test(code)) return error as Error
  if (code === '57014') return new IndexAway('timeout', `${title} took too long for the search, and ended it.`, true)
  if (code === '28P01' || code === '28000') return new IndexAway('sign_in_needed', `${title} does not accept the account or its password.`, false)
  if (PASSES.test(code)) return new IndexAway('away', `${title} takes no question at the moment (${code}).`, true)
  // its own message can hold a value that was searched
  const words = WORDS[code]?.(title) ?? `${title} refused the question (${code}). Its own log says why.`
  return new StoreProblem(code === '42P01' ? 'no_index' : code === '42703' ? 'no_field' : 'strange', words)
}

class MongoPool {
  private client: Promise<MongoClient> | null = null
  constructor(private readonly opening: Opening, private readonly password: () => Promise<string>) {}

  async with<T>(work: (client: MongoClient) => Promise<T>): Promise<T> {
    this.client ??= this.connect()
    const { client } = this
    client.catch(() => {
      if (this.client === client) this.client = null
    })
    return work(await client)
  }

  private async connect(): Promise<MongoClient> {
    const { settings } = this.opening
    const isMachine = wayOf(settings.sign_in) === 'machine'
    const options: MongoClientOptions = {
      maxPoolSize: settings.at_once ?? USUAL_AT_ONCE, minPoolSize: 0, maxIdleTimeMS: IDLE_MS, serverSelectionTimeoutMS: 5_000, connectTimeoutMS: 5_000, appName: 'nexgile-runtime', retryReads: true, retryWrites: true,
      ...(isMachine
        ? { authMechanism: 'MONGODB-OIDC' as const, authMechanismProperties: { OIDC_CALLBACK: async () => ({ accessToken: await this.password() }) } }
        : { auth: { username: settings.user!, password: await this.password() }, authSource: 'admin' }),
      tls: settings.tls !== 'off',
      ...(settings.ca !== undefined && { ca: settings.ca }),
    }
    // without a port it is the name of a cluster, and its machines stand in the DNS
    const address = settings.port === undefined ? `mongodb+srv://${settings.host!}` : `mongodb://${settings.host!}:${settings.port}/?directConnection=true`
    return new MongoClient(address, options).connect()
  }

  close(): void {
    void this.client?.then((client) => client.close(true)).catch(() => undefined)
    this.client = null
  }
}

function mongoProblem(error: unknown, title: string): Error {
  if (error instanceof StoreProblem || error instanceof IndexAway || !(error instanceof Error)) return error as Error
  const { code, name, message } = error as Error & { code?: unknown }
  if (code === 18 || code === 8000 || /auth/i.test(name) || /authentication failed|bad auth/i.test(message)) return new IndexAway('sign_in_needed', `${title} does not accept the account or its password.`, false)
  if (code === 13) return new StoreProblem('strange', `The account may not do this in ${title}. It needs the right to read the collection.`)
  if (code === 50 || code === 262) return new IndexAway('timeout', `${title} took too long for the search, and ended it.`, true)
  if (error instanceof MongoServerError) return new StoreProblem('strange', `${title} refused the question (number ${typeof code === 'number' ? code : 'unknown'}). Its own log says why.`)
  if (/ServerSelection|Network|Timeout|Topology/i.test(name)) return new IndexAway('not_reachable', `${title} cannot be reached.`, true)
  return error
}

/** The lines of all areas to databases. */
export class DatabaseLines {
  private readonly pools = new Map<string, { key: string; pool: PostgresPool | MongoPool }>()
  private readonly tokens: MachineTokens

  constructor(private readonly parts: LineParts) {
    this.tokens = new MachineTokens(parts)
  }

  /** The connection is read again for each call, so another secret works at once. */
  private async poolOf({ areaId, connection, uses }: Around, title: string): Promise<{ pool: PostgresPool | MongoPool; settings: CompanyIndexSettings }> {
    const open = await this.parts.connectionOf(areaId, connection).catch((error: unknown) => {
      const { code, message, mayPass } = whyNoSettings(error, connection)
      throw new IndexAway(code, message, mayPass)
    })
    if (!open) throw new IndexAway('no_connection', `The area has no connection "${connection}".`, false)
    const { settings } = open
    const secret = uses === 'old' ? (open.old?.value ?? null) : open.secret
    const isMachine = wayOf(settings.sign_in) === 'machine'
    if (!isMachine && secret === null) throw new IndexAway('no_secret', `The connection to ${title} needs a secret, and none is stored.`, false)
    const place = JSON.stringify([areaId, connection, uses ?? null])
    const key = JSON.stringify([settings, secret])
    const known = this.pools.get(place)
    if (known?.key === key) return { pool: known.pool, settings }
    known?.pool.close()
    const password = isMachine ? () => this.tokens.of(settings) : () => Promise.resolve(secret!)
    const pool = settings.store === 'mongodb-atlas' ? new MongoPool({ settings, secret }, password) : new PostgresPool({ settings, secret }, password)
    this.pools.set(place, { key, pool })
    return { pool, settings }
  }

  private timed(around: Around): AbortSignal {
    return AbortSignal.any([AbortSignal.timeout(around.timeoutMs), ...(around.signal ? [around.signal] : [])])
  }
  private over(error: unknown, signal: AbortSignal, around: Around, title: string): Error {
    if (around.signal?.aborted) return new IndexAway('canceled', 'The search was ended.', false)
    if (signal.aborted) return new IndexAway('timeout', `${title} did not answer within ${Math.round(around.timeoutMs / 100) / 10} seconds.`, true)
    return error as Error
  }

  async sql<T>(around: Around, title: string, work: (line: SqlLine, signal: AbortSignal) => Promise<T>): Promise<T> {
    const signal = this.timed(around)
    try {
      const { pool } = await within(this.poolOf(around, title), signal)
      return await (pool as PostgresPool).with(signal, async ({ client }) => {
        const line: SqlLine = {
          async rows(text, values, asked, writes) {
            if (writes && !around.mayWrite) throw readOnly(title)
            asked.throwIfAborted()
            // the database itself stops what goes on after nobody waits for it, and lets nothing be changed that was not said to change something
            await client.query(`begin${writes ? '' : ' read only'}; set local statement_timeout = ${Math.max(1, Math.round(around.timeoutMs))}; ${WITH_FILTERS}`)
            try {
              const { rows } = await client.query<Record<string, unknown>>({ text, values: [...values], types: pg.types })
              await client.query('commit')
              return rows
            } catch (error) {
              await client.query('rollback').catch(() => undefined)
              throw sqlProblem(error, title)
            }
          },
        }
        return work(line, signal)
      })
    } catch (error) {
      throw signal.aborted ? this.over(error, signal, around, title) : sqlProblem(error, title)
    }
  }

  async commands<T>(around: Around, title: string, work: (line: CommandLine, signal: AbortSignal) => Promise<T>): Promise<T> {
    const signal = this.timed(around)
    try {
      const { pool, settings } = await within(this.poolOf(around, title), signal)
      return await within((pool as MongoPool).with(async (client) => {
        const line: CommandLine = {
          async run(command, asked, { database = settings.database, writes, takes = [] } = {}) {
            if (writes && !around.mayWrite) throw readOnly(title)
            try {
              return (await client.db(database).command({ ...command, maxTimeMS: Math.max(1, Math.round(around.timeoutMs)) }, { signal: asked })) as Record<string, unknown>
            } catch (error) {
              const { code } = error as { code?: unknown }
              if (error instanceof MongoServerError && typeof code === 'number' && takes.includes(code)) return { ok: 0, code }
              throw error
            }
          },
        }
        return work(line, signal)
      }), signal)
    } catch (error) {
      throw signal.aborted ? this.over(error, signal, around, title) : mongoProblem(error, title)
    }
  }

  close(): void {
    for (const { pool } of this.pools.values()) pool.close()
    this.pools.clear()
  }
}

export type { OpenConnection }
