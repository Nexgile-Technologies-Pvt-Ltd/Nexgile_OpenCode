/**
 * The connections of the engine and of its library, made ready before their first statement, and ended when their line is dead.
 *
 * A server that stops closes its connections, and `pg` fails their statements. A server that vanished does not, and neither does a firewall that
 * forgot a connection: no packet comes back, and Linux gives up after about 15 minutes. The store knows a dead line by the time that a statement
 * may take (packages/db/src/pool.ts). A statement of the library may take long, on tables with many runs, so here the server is asked, on a new
 * connection: when it does not work on the statement any more, or cannot be reached either, nobody will answer on the old one.
 *
 * A server whose place another one has taken comes back as its copy, which answers and takes no changes. A connection to it would stay there, and
 * with it whoever gets it from the pool, long after the name of the database leads to the new server. So it is ended after some seconds.
 */
import type { Duplex } from 'node:stream'
import { letGoSql } from '@nexgile/db/src/let-go.ts'
import { COPY_LOOK_MS } from '@nexgile/db/src/pool.ts'
import { PoolGate } from '@nexgile/db/src/pool-gate.ts'
import { Client, DatabaseError, Pool, type PoolClient, type PoolConfig, type QueryResult } from 'pg'
import { forWhom } from '../clock/for-whom.ts'
import { atMost, hangUp, QUIET_MS } from '../store/ear.ts'
import { fromOwnLine } from './outage.ts'
import type { CompleteSettings } from './settings.ts'

const ANSWER_MS = 5_000
/** A statement for which the server is not at work, and has been quiet for this long, is not on its way any more. */
const ON_ITS_WAY_MS = 2_000

/** What `pg` has and does not tell in its types. */
interface Insides {
  activeQuery: object | null
  connection: { stream: Duplex & { bytesRead: number } }
}
const insidesOf = (client: PoolClient): Insides => client as unknown as Insides

/** The number is given again when the process has ended, or by another server. With the time of its beginning it means this one only. */
interface Session {
  pid: number
  began: string
}

interface Line {
  client: PoolClient
  /** Its process at the server. Null until the server has said it. */
  session: Session | null
  /** The statement that has no answer yet, and since when. */
  asked: object | null
  askedAt: number
  /** How much has come until now, and when the last of it. */
  bytes: number
  heardAt: number
  openedAt: number
  /** Its server took no changes when it began. One that becomes a copy ends its connections before. */
  isCopy: boolean
}

const SESSIONS = 'unnest($1::int[], $2::numeric[]) as p (pid, began)'
const sessionsOf = (sessions: readonly Session[]): [number[], string[]] => [sessions.map(({ pid }) => pid), sessions.map(({ began }) => began)]
const quietSince = (line: Line): number => Math.max(line.askedAt, line.heardAt)
/** Whoever waits on one of them hears this. */
const cut = (lines: readonly Line[], why: string, code: string): void => {
  for (const { client } of lines) insidesOf(client).connection.stream.destroy(Object.assign(new Error(why), { code }))
}

/**
 * Says of each error of its connections that it is one of them: whoever has asked the engine hears then that the database is away.
 *
 * With more questions than connections, each of those for whom runs are at work has its turns: the library asks a hundred times for a run, so without this
 * one run that begins beside thousands would wait behind all of them, a hundred times.
 */
class OwnPool extends Pool {
  private readonly gate: PoolGate

  constructor(config: PoolConfig & { max: number; connectionTimeoutMillis: number }) {
    super(config)
    this.gate = new PoolGate(config.max, config.connectionTimeoutMillis)
  }

  override connect(): Promise<PoolClient>
  override connect(then: (err: Error | undefined, client: PoolClient | undefined, done: (release?: unknown) => void) => void): void
  override connect(then?: (err: Error | undefined, client: PoolClient | undefined, done: (release?: unknown) => void) => void): Promise<PoolClient> | void {
    const client = this.inTurn()
    if (!then) return client
    client.then(
      (client) => then(undefined, client, (err) => client.release(err as Error | boolean | undefined)),
      (err: Error) => then(err, undefined, () => {}),
    )
  }

  private async inTurn(): Promise<PoolClient> {
    const free = await this.gate.acquire('the engine', forWhom()).catch((err: unknown) => {
      const late = new Error('timeout exceeded when trying to connect', { cause: err })
      fromOwnLine(late)
      throw late
    })
    try {
      const client = await super.connect()
      const release = client.release.bind(client)
      client.release = (err) => {
        free()
        release(err)
      }
      return client
    } catch (err) {
      free()
      fromOwnLine(err)
      throw err
    }
  }
}

export class Connections {
  private readonly pools: Pool[] = []
  private readonly lines = new Set<Line>()
  private readonly timer: ReturnType<typeof setInterval>
  private isJudging = false

  constructor(private readonly settings: Pick<CompleteSettings, 'databaseUrl' | 'role' | 'silentAfterMs'>) {
    this.timer = setInterval(() => this.look(), settings.silentAfterMs / 10)
    this.timer.unref()
  }

  pool(max: number): Pool {
    const { databaseUrl, role } = this.settings
    const pool = new OwnPool({ connectionString: databaseUrl, max, application_name: 'agent-engine', connectionTimeoutMillis: 10_000, keepAlive: true, keepAliveInitialDelayMillis: QUIET_MS })
    pool.on('error', () => {})
    pool.on('connect', (client) => {
      const line: Line = { client, session: null, asked: null, askedAt: 0, bytes: 0, heardAt: performance.now(), openedAt: performance.now(), isCopy: false }
      this.lines.add(line)
      client.on('end', () => this.lines.delete(line))
      // Whoever holds a connection that breaks hears of it from their query. Without a listener the event itself would end the process
      client.on('error', fromOwnLine)
      // Before the first statement of each connection: also a login that owns the tables works with the rights of the program
      // And with its own settings, whatever those of the customer's server are: who waited for a row goes on with what is in it now instead
      // of failing, and times come in the one form that the driver reads. Of every other form it makes null. And what is confirmed is on the
      // disk, so that a crash of the server takes back nothing that a run has done. And no statement is compiled first: that takes longer than
      // each of them, a second for one with many parts
      client
        .query(`select pid, extract(epoch from backend_start)::text as began, current_setting('transaction_read_only') = 'on' as copy from pg_stat_activity where pid = pg_backend_pid(); set role ${role}; set default_transaction_isolation to 'read committed'; set datestyle to 'ISO, YMD'; set jit to off; select set_config('synchronous_commit', 'on', false) where current_setting('synchronous_commit') = 'off'; ${letGoSql()}`)
        // of several statements it is one result for each
        .then((results) => {
          const [row] = (results as unknown as Array<QueryResult<Session & { copy: boolean }>>)[0]!.rows
          Object.assign(line, { session: row ?? null, isCopy: row?.copy ?? false })
        })
        .catch(() => {})
    })
    this.pools.push(pool)
    return pool
  }

  private look(): void {
    const now = performance.now()
    for (const line of this.lines) {
      const { activeQuery, connection } = insidesOf(line.client)
      if (connection.stream.bytesRead !== line.bytes) Object.assign(line, { bytes: connection.stream.bytesRead, heardAt: now })
      if (activeQuery !== line.asked) Object.assign(line, { asked: activeQuery, askedAt: now })
    }
    cut([...this.lines].filter((line) => line.isCopy && now - line.openedAt >= COPY_LOOK_MS), 'The server of this connection takes no changes', 'ECONNRESET')
    const silent = [...this.lines].filter((line) => line.asked && now - quietSince(line) >= this.settings.silentAfterMs)
    if (silent.length > 0 && !this.isJudging) void this.judge(silent)
  }

  private async judge(silent: readonly Line[]): Promise<void> {
    this.isJudging = true
    const client = new Client({ connectionString: this.settings.databaseUrl, application_name: 'agent-engine-lines', connectionTimeoutMillis: ANSWER_MS, query_timeout: ANSWER_MS })
    client.on('error', () => {})
    try {
      const working = await this.askServer(client, silent.flatMap(({ session }) => session ?? []))
      const gone = silent.filter((line) => {
        // an answer that was there already was read meanwhile
        const { activeQuery, connection } = insidesOf(line.client)
        if (activeQuery !== line.asked || connection.stream.bytesRead !== line.bytes) return false
        const isWorking = line.session === null ? undefined : working?.get(line.session.pid)
        return isWorking === false || (isWorking === undefined && performance.now() - quietSince(line) >= 3 * this.settings.silentAfterMs)
      })
      if (gone.length === 0) return
      // Those that nobody has asked anything since then are as dead, as a rule. Each of them would cost the next one who asks the same time
      const since = Math.min(...gone.map(quietSince))
      const unasked = [...this.lines].filter((line) => insidesOf(line.client).activeQuery === null && line.heardAt <= since)
      const lost = [...gone, ...unasked]
      cut(lost, 'The database does not answer on this connection any more', 'ETIMEDOUT')
      // The server may not know it yet, and holds the rows of a transaction, or stands in line for one
      if (working) await client.query(`select pg_terminate_backend(a.pid) from pg_stat_activity a join ${SESSIONS} on a.pid = p.pid and extract(epoch from a.backend_start) = p.began`, sessionsOf(lost.flatMap(({ session }) => session ?? [])))
    } catch {
      // it lets go of them by itself, only later
    } finally {
      this.isJudging = false
      void hangUp(client)
    }
  }

  /** Whether the server is at work for each of these sessions. One is left out when the server does not know it; null: it cannot be asked. */
  private async askServer(client: Client, sessions: readonly Session[]): Promise<Map<number, boolean> | null> {
    try {
      await client.connect()
      const { rows } = await client.query<{ pid: number; working: boolean | null }>(
        // one that waits for the rest of a question may have to do so for ever, or the question is large
        `select p.pid, case when a.pid is null then false when a.state = 'active' and a.wait_event is distinct from 'ClientRead' then true
             when a.state like 'idle%' then clock_timestamp() - a.state_change < make_interval(secs => $3) end as working
           from ${SESSIONS} left join pg_stat_activity a on a.pid = p.pid and extract(epoch from a.backend_start) = p.began`,
        [...sessionsOf(sessions), ON_ITS_WAY_MS / 1000],
      )
      return new Map(rows.flatMap(({ pid, working }) => (working === null ? [] : [[pid, working]])))
    } catch (err) {
      // A server that has no connection left for this question is there, and may be at work for all of them
      return err instanceof DatabaseError ? new Map(sessions.map(({ pid }) => [pid, true])) : null
    }
  }

  /** Whoever still waits for an answer after this hears that the connection has ended. */
  async end(): Promise<void> {
    await atMost(ANSWER_MS, Promise.all(this.pools.map((pool) => pool.end().catch(() => {}))))
    clearInterval(this.timer)
    for (const { client } of this.lines) insidesOf(client).connection.stream.destroy()
  }
}
