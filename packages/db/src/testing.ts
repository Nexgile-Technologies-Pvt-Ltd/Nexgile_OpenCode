/**
 * Test harness: each test file gets a fresh database copied from a template that is migrated once per set of
 * migration files. `withOrg` and `withUser` run as `nexgile_app` (never as the admin user of TEST_DATABASE_URL,
 * which is a superuser in the local container and would pass every isolation test).
 *
 *   const t = await createTestDatabase()      // { db, url, name, drop }
 *   const { orgA, orgB } = await twoOrgFixture(t.db)
 *   await t.drop()
 *
 *   bun packages/db/src/testing.ts --drop-all   drop every nexgile_test_* database (development and test only)
 */
import { SQL } from 'bun'
import { createHash, randomBytes } from 'node:crypto'
import { createDb, type CreateDbOptions } from './connect.ts'
import type { Db } from './db.ts'
import { MIGRATIONS_DIR, readMigrationFiles, runMigrations } from './migrate.ts'
import { readVectorSupport } from './vector.ts'
import { isPostgresUrl, withCredentials } from './url.ts'

export { asPatientAsAsked } from './outage.ts'

export const TEMPLATE_LOCK_ID = 727002
export const NOT_REACHABLE_MESSAGE = 'TEST_DATABASE_URL is not set or not reachable; start PostgreSQL (docs/cloud/database.md)'

export const ORG_A = { id: '00000000-0000-7000-8000-00000000000a', slug: 'test-a', name: 'Test A' } as const
export const ORG_B = { id: '00000000-0000-7000-8000-00000000000b', slug: 'test-b', name: 'Test B' } as const

export interface TestDatabase {
  db: Db
  /** Admin URL of the new database (superuser locally). Never print it. */
  url: string
  name: string
  /** Time to copy the template, in ms. */
  createdMs: number
  drop(): Promise<void>
}

export interface TestDatabaseOptions extends Partial<Omit<CreateDbOptions, 'url' | 'env'>> {
  migrationsDir?: string
  /** false: an empty database (no migrations), for tests of the startup migration check. */
  migrate?: boolean
  /** Of an empty database: the alphabet in which it keeps its texts, such as LATIN1 (default: the one of the server). */
  encoding?: string
  /** Print the template copy time (default true). */
  report?: boolean
}

export function testAdminUrl(env: Record<string, string | undefined> = process.env): string {
  const url = env.TEST_DATABASE_URL
  if (!url || !isPostgresUrl(url)) throw new Error(NOT_REACHABLE_MESSAGE)
  return url
}

/** True when TEST_DATABASE_URL is set and answers within 3 s. */
export async function testDatabaseReachable(env: Record<string, string | undefined> = process.env): Promise<boolean> {
  let url: string
  try {
    url = testAdminUrl(env)
  } catch {
    return false
  }
  const sql = new SQL(url, { max: 1, connectionTimeout: 3 })
  try {
    await Promise.race([sql`select 1`, Bun.sleep(3000).then(() => Promise.reject(new Error('timeout')))])
    return true
  } catch {
    return false
  } finally {
    await sql.close().catch(() => {})
  }
}

/**
 * Whether the test server has a pgvector that search by meaning can use, for `describe.skipIf`: PostgreSQL as a developer's
 * machine has it often lacks the extension (docs/cloud/database.md, "Search by meaning"), CI's never may.
 */
export async function serverHasVector(): Promise<boolean> {
  const sql = new SQL(withCredentials(testAdminUrl(), { database: 'postgres' }), { max: 1, connectionTimeout: 5 })
  try {
    const support = await readVectorSupport(sql)
    if (support.state !== 'not_installed') return true
    if (process.env.CI === 'true') throw new Error('the PostgreSQL of CI must have pgvector')
    console.log('[db-harness] this PostgreSQL has no pgvector 0.8.0 or later: the tests of search by meaning are skipped (docs/cloud/database.md, "Search by meaning")')
    return false
  } finally {
    await sql.close().catch(() => {})
  }
}

/** The template name for a set of migration files: nexgile_test_template_<12 hex of their sha256>. */
export function templateName(dir = MIGRATIONS_DIR): string {
  const h = createHash('sha256')
  for (const f of readMigrationFiles(dir)) h.update(`${f.file}\n${f.sha256}\n`)
  return `nexgile_test_template_${h.digest('hex').slice(0, 12)}`
}

/** The name of the template on this server: one made before pgvector was installed there would lack it. */
export async function templateOnServer(sql: Parameters<typeof readVectorSupport>[0], dir = MIGRATIONS_DIR): Promise<string> {
  return `${templateName(dir)}${(await readVectorSupport(sql)).state === 'not_installed' ? '' : '_v'}`
}

export async function createTestDatabase(options: TestDatabaseOptions = {}): Promise<TestDatabase> {
  const adminUrl = testAdminUrl()
  const dir = options.migrationsDir ?? MIGRATIONS_DIR
  const migrate = options.migrate ?? true
  const name = `nexgile_test_${randomBytes(6).toString('hex')}`
  const admin = new SQL(withCredentials(adminUrl, { database: 'postgres' }), { max: 1, connectionTimeout: 5 })
  let createdMs = 0
  try {
    const conn = await admin.reserve()
    try {
      await conn`select pg_advisory_lock(${TEMPLATE_LOCK_ID})`
      if (migrate) {
        const tpl = await templateOnServer(conn, dir)
        const exists = (await conn`select 1 from pg_database where datname = ${tpl}`).length > 0
        if (!exists) {
          // it gets its name once every migration ran: a run that was stopped halfway leaves no template that lacks some
          const making = `${tpl}_making`
          await conn.unsafe(`drop database if exists "${making}" with (force)`)
          await conn.unsafe(`create database "${making}"`)
          const lines: string[] = []
          const result = await runMigrations({ url: withCredentials(adminUrl, { database: making }), dir, env: 'test', print: (l) => lines.push(l) })
          if (result.code !== 0) {
            await conn.unsafe(`drop database if exists "${making}" with (force)`)
            throw new Error(`could not migrate the test template:\n${lines.join('\n')}`)
          }
          await conn.unsafe(`alter database "${making}" rename to "${tpl}"`)
        }
        // runMigrations closed its connection; nothing else may be connected while the template is copied.
        const started = performance.now()
        await conn.unsafe(`create database "${name}" template "${tpl}"`)
        createdMs = Math.round(performance.now() - started)
      } else {
        await conn.unsafe(`create database "${name}"${options.encoding === undefined ? '' : ` encoding '${options.encoding}' template template0 locale_provider libc lc_collate 'C' lc_ctype 'C'`}`)
      }
    } finally {
      await conn`select pg_advisory_unlock(${TEMPLATE_LOCK_ID})`.catch(() => {})
      conn.release()
    }
  } finally {
    await admin.close().catch(() => {})
  }
  if (migrate && options.report !== false) console.log(`[db-harness] created a test database from the template in ${createdMs} ms`)
  const url = withCredentials(adminUrl, { database: name })
  const db = await createDb({
    url,
    env: 'test',
    poolMax: options.poolMax ?? 10,
    statementTimeoutMs: options.statementTimeoutMs,
    acquireTimeoutMs: options.acquireTimeoutMs,
    observer: options.observer,
    systemUrl: options.systemUrl,
  })
  let dropped = false
  return {
    db,
    url,
    name,
    createdMs,
    async drop() {
      if (dropped) return
      dropped = true
      await db.close()
      await dropDatabase(adminUrl, name)
    },
  }
}

export async function dropDatabase(adminUrl: string, name: string): Promise<void> {
  if (!/^nexgile_(test|verify)_[a-z0-9_]+$/.test(name)) throw new Error(`refusing to drop ${name}: not a test database`)
  const admin = new SQL(withCredentials(adminUrl, { database: 'postgres' }), { max: 1 })
  try {
    await admin.unsafe(`drop database if exists "${name}" with (force)`)
  } finally {
    await admin.close().catch(() => {})
  }
}

/** Organisations A and B with fixed ids, each created inside its own withOrg. */
export async function twoOrgFixture(db: Db): Promise<{ orgA: typeof ORG_A; orgB: typeof ORG_B }> {
  for (const org of [ORG_A, ORG_B]) {
    await db.withOrg(org.id, (tx) => tx.sql`insert into organizations (id, slug, name) values (${org.id}, ${org.slug}, ${org.name}) on conflict (id) do nothing`)
  }
  return { orgA: ORG_A, orgB: ORG_B }
}

/**
 * What PostgreSQL can know of a table right after a large write, until autovacuum has looked, up to a minute later: nothing, or
 * that it was empty. It takes each condition for one that finds a row or two then, and a read that goes through a whole
 * table again for each row of another shows itself in one of the two.
 */
export const LATE_STATISTICS = ['none', 'of an empty table'] as const

/** Keeps what PostgreSQL knows of these tables at one of `LATE_STATISTICS`, whatever is written to them from here on. */
export async function lateStatistics(admin: SQL, known: (typeof LATE_STATISTICS)[number], tables: readonly string[]): Promise<void> {
  const [rows, pages] = known === 'none' ? [-1, 0] : [0, 1]
  for (const table of tables) {
    await admin`alter table ${admin(table)} set (autovacuum_enabled = false)`
    await admin`delete from pg_statistic where starelid = ${table}::regclass`
    await admin`update pg_class set reltuples = ${rows}, relpages = ${pages} where oid = ${table}::regclass`
  }
}

/** Drop every nexgile_test_* database (templates included). Returns how many. */
export async function dropAllTestDatabases(adminUrl: string): Promise<number> {
  const admin = new SQL(withCredentials(adminUrl, { database: 'postgres' }), { max: 1 })
  try {
    const rows = await admin`select datname from pg_database where datname like 'nexgile\_test\_%' order by datname`
    for (const r of rows) await admin.unsafe(`drop database if exists "${r.datname as string}" with (force)`)
    return rows.length
  } finally {
    await admin.close().catch(() => {})
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  if (!args.includes('--drop-all')) {
    console.error('usage: bun packages/db/src/testing.ts --drop-all')
    process.exit(2)
  }
  const env = process.env.NEXGILE_ENV
  if (env && env !== 'development' && env !== 'test') {
    console.error(`refusing to drop test databases with NEXGILE_ENV=${env} (development and test only)`)
    process.exit(1)
  }
  let url: string
  try {
    url = testAdminUrl()
  } catch (err) {
    console.error((err as Error).message)
    process.exit(1)
  }
  try {
    const n = await dropAllTestDatabases(url)
    console.log(`dropped ${n} test ${n === 1 ? 'database' : 'databases'}`)
    process.exit(0)
  } catch {
    console.error(NOT_REACHABLE_MESSAGE)
    process.exit(1)
  }
}

export interface TcpProxy {
  readonly port: number
  /** How often a client asked something after it had heard from the server, on all connections together: what a distance to the server multiplies. */
  readonly trips: number
  /** Close the listener and every open connection, as if the database stopped. */
  down(): void
  /** Listen again on the same port. */
  up(): void
  /**
   * From now on nothing passes on the connections that are open, and neither side hears when the other one closes; new ones work.
   * `answers`: what is asked still arrives, and only the answers are lost.
   */
  silence(lost?: 'all' | 'answers'): void
  /**
   * The next COMMIT is the last thing on its connection, and the client hears that the connection is gone. `answer`: the server has
   * done it. `question`: it never arrived. With `serverHears: false` the server keeps the transaction open, as it does when the
   * client's machine is gone.
   */
  loseCommit(lost: 'answer' | 'question', options?: { serverHears?: boolean }): void
  stop(): void
}

interface ProxyPair {
  client: import('bun').Socket<ProxyPair>
  upstream: import('bun').Socket<unknown> | null
  toUpstream: Uint8Array[]
  toClient: Uint8Array[]
  closed: boolean
  lost: 'all' | 'answers' | null
  /** Whether the client spoke last. */
  asks: boolean
  /** The COMMIT that was asked last is done when the server speaks next, and then the client is cut off. */
  cutAtAnswer?: boolean
}

/** COMMIT as a statement of the protocol, not as a word in one. */
const COMMIT_STATEMENT = /(?:^|\0)(?:Q[^]{4})?commit\0/i

function writeAll(socket: import('bun').Socket<never> | import('bun').Socket<unknown>, queue: Uint8Array[], chunk?: Uint8Array): void {
  if (chunk) queue.push(chunk)
  while (queue.length > 0) {
    const next = queue[0]!
    const n = socket.write(next)
    if (n >= next.byteLength) queue.shift()
    else {
      queue[0] = next.subarray(Math.max(0, n))
      return
    }
  }
}

/**
 * A TCP proxy in front of PostgreSQL for outage tests: `down()` drops every connection and refuses new ones,
 * `up()` accepts again. `silence()` is a server that vanished and another that took over: nothing passes any more on
 * the connections that are open, they are not closed either, and new ones work. Point DATABASE_URL at `127.0.0.1:<proxy.port>`.
 */
export function startTcpProxy(target: { host: string; port: number }, port = 0): TcpProxy {
  const pairs = new Set<ProxyPair>()
  let listener: import('bun').TCPSocketListener<ProxyPair> | null = null
  let boundPort = port
  let trips = 0
  let losing: { lost: 'answer' | 'question'; serverHears: boolean } | null = null
  const closePair = (pair: ProxyPair) => {
    if (pair.closed || pair.lost) return
    pair.closed = true
    pairs.delete(pair)
    pair.client.end()
    pair.upstream?.end()
  }
  const open = () => {
    listener = Bun.listen<ProxyPair>({
      hostname: '127.0.0.1',
      port: boundPort,
      socket: {
        open(client) {
          const pair: ProxyPair = { client, upstream: null, toUpstream: [], toClient: [], closed: false, lost: null, asks: false }
          client.data = pair
          pairs.add(pair)
          Bun.connect<unknown>({
            hostname: target.host,
            port: target.port,
            socket: {
              data(_s, d) {
                pair.asks = false
                if (pair.cutAtAnswer) return client.terminate()
                if (!pair.lost) writeAll(client, pair.toClient, new Uint8Array(d))
              },
              drain: (s) => writeAll(s, pair.toUpstream),
              close: () => closePair(pair),
              error: () => closePair(pair),
            },
          }).then(
            (upstream) => {
              if (pair.closed) return void upstream.end()
              pair.upstream = upstream
              writeAll(upstream, pair.toUpstream)
            },
            () => closePair(pair),
          )
        },
        data(client, d) {
          const pair = client.data
          if (!pair.asks) trips++
          pair.asks = true
          if (pair.lost === 'all') return
          if (losing && COMMIT_STATEMENT.test(Buffer.from(d).toString('latin1'))) {
            const { lost, serverHears } = losing
            losing = null
            if (lost === 'answer') pair.cutAtAnswer = true
            else {
              if (!serverHears) pair.lost = 'all'
              return client.terminate()
            }
          }
          if (pair.upstream) writeAll(pair.upstream, pair.toUpstream, new Uint8Array(d))
          else pair.toUpstream.push(new Uint8Array(d))
        },
        drain(client) {
          writeAll(client, client.data.toClient)
        },
        close: (client) => closePair(client.data),
        error: (client) => closePair(client.data),
      },
    })
    boundPort = listener.port
  }
  open()
  return {
    get port() {
      return boundPort
    },
    get trips() {
      return trips
    },
    down() {
      listener?.stop(true)
      listener = null
      for (const p of [...pairs]) {
        p.closed = true
        p.client.terminate()
        p.upstream?.terminate()
      }
      pairs.clear()
    },
    up() {
      if (!listener) open()
    },
    silence(lost = 'all') {
      for (const p of pairs) p.lost = lost
    },
    loseCommit(lost, { serverHears = true } = {}) {
      losing = { lost, serverHears }
    },
    stop() {
      this.down()
    },
  }
}
