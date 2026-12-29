/**
 * Makes the indexes that find the nearest vectors over tables that are filled already (#2103): pgvector came later, a database came back without
 * its indexes, or one broke. Over a million vectors that takes many minutes. So it runs beside the work of the programs, and has as long as it
 * needs, as long as it goes forward.
 *
 * PostgreSQL does the work, and it goes on when this program is gone: whoever comes next finds it at work and waits for it. When PostgreSQL was
 * stopped in the middle, what it leaves is no index, and the next run begins again.
 */
import { SQL } from 'bun'
import { sqlState } from '@nexgile/db/src/errors.ts'
import { makeVectorIndex, type MissingVectorIndex, readVectorSupport } from '@nexgile/db/src/vector.ts'
import { openingError } from './errors.ts'
import { INDEX_LOCK, type IndexesMade, missingIndexes, TIES, VECTOR_TABLES } from './vector-indexes.ts'

const MB = 1024 * 1024
/** What PostgreSQL takes at least, whatever its settings say. */
const LEAST_MEMORY = 64 * MB
/** For so few vectors, a helper needs longer to begin than it helps. */
const HELPERS_FROM = 10_000
/** How often it says how far it is. */
const TELL_EVERY_MS = 10_000
/** A build that has not gone forward for so long is ended. One that waits for others is not: all of its work would be lost. */
const STILL_MS = 30 * 60_000

export interface IndexBuild {
  index: string
  /** So many vectors, by a sample of them. */
  vectors: number
  /** What the build takes. */
  memory: number
  /** What it would take to have all of it in the memory. With less, it is many times slower. */
  wants: number
  /** Processes beside its own. */
  helpers: number
}
export interface IndexProgress {
  /** Null: another program holds the lock and builds nothing at this moment. */
  index: string | null
  /** Null while it is not counted: before it reads, and when all is read. */
  percent: number | null
  /** It waits until transactions have ended that began before it, such as a backup. */
  waits: boolean
  /** Another program builds it. */
  byAnother: boolean
  ms: number
}

export interface BuildOptions {
  onBegin?(build: IndexBuild): void
  onProgress?(progress: IndexProgress): void
  onMade?(index: string, ms: number): void
  /** It does not wait any longer. PostgreSQL goes on with the index that it is at. */
  signal?: AbortSignal
  everyMs?: number
  stillMs?: number
}

/** What a vector takes in the memory of a build: its numbers with two bytes each, and its ties to others. */
export const memoryFor = (vectors: number, numbers: number): number => Math.max(LEAST_MEMORY, Math.ceil(vectors * (2 * numbers + 32 * TIES.neighbours + 300) * 1.1))

interface Limits {
  own: number
  shared: number
  helpers: number
  workers: number
}

/**
 * What the server has to give, as its settings say. Nobody can ask it for the memory of its machine, and a server that takes more than there is
 * gets ended. The memory that it holds for everybody, which whoever sets it up makes a quarter of the machine, is a size that it bears once more.
 * The login of the owner can have a larger `maintenance_work_mem` of its own.
 */
export const sharesOf = ({ own, shared, helpers, workers }: Limits, wants: number, vectors: number): { memory: number; helpers: number } => ({
  memory: Math.max(LEAST_MEMORY, Math.min(wants, Math.max(own, shared))),
  helpers: vectors < HELPERS_FROM ? 0 : Math.max(helpers, Math.floor(workers / 2)),
})

interface AtWork {
  pid: number
  index: string | null
  phase: string
  done: number
  total: number
  parts: number
  others: number
}

const lookAtWork = async (conn: SQL): Promise<AtWork | null> => {
  const [row] = (await conn`
    select p.pid, c.relname::text as index, p.phase, p.blocks_done::float8 as done, p.blocks_total::float8 as total, p.tuples_done::float8 as parts, p.lockers_done::float8 as others
    from pg_stat_progress_create_index p left join pg_class c on c.oid = p.index_relid
    where p.datname = current_database() and p.relid in (select to_regclass('public.' || name) from unnest(string_to_array(${VECTOR_TABLES.join()}, ',')) as name) limit 1`) as AtWork[]
  return row ?? null
}

const isReading = ({ phase }: AtWork): boolean => phase === 'building index: loading tuples'
const isWaiting = ({ phase }: AtWork): boolean => phase.startsWith('waiting for')
export const percentOf = (work: AtWork): number | null => (isReading(work) && work.total > 0 ? Math.min(99, Math.floor((100 * work.done) / work.total)) : null)

type Counts = Array<{ length: number; found: number }>
const COUNTED: Record<(typeof VECTOR_TABLES)[number], (conn: SQL, share: number) => PromiseLike<Counts>> = {
  search_vectors: (conn, share) => conn`select cardinality(embedding) as length, count(*)::float8 as found from search_vectors tablesample system (${share}) group by 1`,
  agent_memory_search: (conn, share) => conn`select cardinality(embedding) as length, count(*)::float8 as found from agent_memory_search tablesample system (${share}) where embedding is not null group by 1`,
}

/** How many vectors of each size there are, by a part of the table when it is large. */
async function countVectors(conn: SQL): Promise<Map<string, number>> {
  const counts = new Map<string, number>()
  for (const table of VECTOR_TABLES) {
    const [size] = (await conn`select coalesce(pg_table_size(to_regclass(${`public.${table}`})), 0)::float8 as bytes`) as Array<{ bytes: number }>
    if (size!.bytes === 0) continue
    const share = size!.bytes > 256 * MB ? 1 : 100
    const rows = await COUNTED[table](conn, share)
    for (const { length, found } of rows) counts.set(`${table} ${length}`, Math.round((found * 100) / share))
  }
  return counts
}

const pause = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    if (signal?.aborted) done()
    signal?.addEventListener('abort', done, { once: true })
  })

/** 53100 disk_full, which is also what a container says whose shared memory (`/dev/shm`) is too small for helpers, and 53200 out_of_memory. */
const lacksRoom = (err: unknown): boolean => ['53100', '53200'].includes(sqlState(err) ?? '')

class StandsStill extends Error {}

/** Makes every index that is missing, however long that takes. Rejects only when the database is away. */
export async function buildSearchIndexes(ownerUrl: string, { onBegin, onProgress, onMade, signal, everyMs = TELL_EVERY_MS, stillMs = STILL_MS }: BuildOptions = {}): Promise<IndexesMade> {
  const pool = new SQL(ownerUrl, { max: 2, connectionTimeout: 10 })
  const made: string[] = []
  /** Looks again and again how far it is, until `end`. `ours`: the session that builds. Null: another program does. */
  const watch = async (watcher: SQL, end: AbortSignal, ours: number | null): Promise<void> => {
    const begun = performance.now()
    let last = { words: '', at: begun }
    while (!end.aborted) {
      await pause(everyMs, end)
      if (end.aborted) return
      const work = await lookAtWork(watcher)
      const now = performance.now()
      const words = JSON.stringify(work)
      if (words !== last.words || (work && isWaiting(work))) last = { words, at: now }
      if (now - last.at > stillMs) {
        if (ours !== null) await watcher`select pg_cancel_backend(${ours})`
        throw new StandsStill()
      }
      onProgress?.({ index: work?.index ?? null, percent: work && percentOf(work), waits: work !== null && isWaiting(work), byAnother: ours === null, ms: Math.round(now - begun) })
    }
  }

  const build = async (builder: SQL, watcher: SQL, one: MissingVectorIndex, vectors: number): Promise<void> => {
    const [limits] = (await builder`
      select pg_backend_pid() as pid, pg_size_bytes(reset_val || unit)::float8 as own, pg_size_bytes(current_setting('shared_buffers'))::float8 as shared,
        (select reset_val::int from pg_settings where name = 'max_parallel_maintenance_workers') as helpers, current_setting('max_parallel_workers')::int as workers
      from pg_settings where name = 'maintenance_work_mem'`) as Array<Limits & { pid: number }>
    const wants = memoryFor(vectors, one.length)
    const { memory, helpers } = sharesOf(limits!, wants, vectors)
    // helpers need all of the memory at once and from a place of its own, which containers often keep small. Without them, only what is used is taken
    const ways = [{ memory, helpers }, ...(helpers > 0 ? [{ memory, helpers: 0 }] : []), ...(memory > LEAST_MEMORY ? [{ memory: LEAST_MEMORY, helpers: 0 }] : [])]
    for (const [i, way] of ways.entries()) {
      await builder`select set_config('maintenance_work_mem', ${`${Math.floor(way.memory / 1024)}kB`}, false), set_config('max_parallel_maintenance_workers', ${String(way.helpers)}, false)`
      if (vectors > 0) onBegin?.({ index: one.name, vectors, wants, ...way })
      const over = new AbortController()
      const work = makeVectorIndex(builder, { ...one, isInTheWay: one.isInTheWay || i > 0 }).finally(() => over.abort())
      const stop = (): void => over.abort()
      signal?.addEventListener('abort', stop, { once: true })
      try {
        // what comes first of the two says how it went. The other one ends with it
        const watched = watch(watcher, over.signal, limits!.pid)
        await Promise.race([work, watched.then(() => (signal?.aborted ? undefined : work))])
        return
      } catch (err) {
        if (i + 1 === ways.length || !lacksRoom(err)) throw err
      } finally {
        over.abort()
        signal?.removeEventListener('abort', stop)
        work.catch(() => {})
      }
    }
  }

  try {
    const builder = await pool.reserve()
    const support = await readVectorSupport(builder)
    if (support.state !== 'ready') return { support, made, left: [], problem: null }
    let missing = await missingIndexes(builder)
    if (missing.length === 0) return { support, made, left: [], problem: null }
    const watcher = await pool.reserve()
    // the server says nothing to a program that may be gone, does not look whether it is, and lets the lock go when nobody asks for anything more.
    // A firewall forgets a connection on which nothing is said for minutes
    await builder`
      select set_config(name, wanted, false) from (values ('statement_timeout', '0'), ('lock_timeout', '0'), ('client_min_messages', 'error'), ('client_connection_check_interval', '0'), ('tcp_keepalives_idle', '30'), ('idle_session_timeout', '60s')) as ours (name, wanted)
      where exists (select 1 from pg_settings s where s.name = ours.name)`
    await builder`select set_config('agent_runtime.area_id', '*', false)`
    try {
      const over = new AbortController()
      const stop = (): void => over.abort()
      signal?.addEventListener('abort', stop, { once: true })
      try {
        const lock = async (): Promise<boolean> => ((await builder`select pg_try_advisory_lock(${INDEX_LOCK}) as ours`) as Array<{ ours: boolean }>)[0]!.ours
        if (!(await lock())) {
          const others = watch(watcher, over.signal, null)
          others.catch(() => {})
          while (!signal?.aborted && !(await lock())) await Promise.race([pause(Math.min(everyMs, 2000), signal), others])
        }
      } finally {
        over.abort()
        signal?.removeEventListener('abort', stop)
      }
      if (signal?.aborted) return { support, made, left: missing.map(({ name }) => name), problem: null }
      const counts = await countVectors(builder)
      const vectorsOf = ({ table, length }: MissingVectorIndex): number => counts.get(`${table} ${length}`) ?? 0
      missing = (await missingIndexes(builder)).sort((a, b) => vectorsOf(b) - vectorsOf(a))
      for (const one of missing) {
        if (signal?.aborted) break
        const begun = performance.now()
        await build(builder, watcher, one, vectorsOf(one))
        if (signal?.aborted) break
        made.push(one.name)
        onMade?.(one.name, Math.round(performance.now() - begun))
      }
      return { support, made, left: missing.map(({ name }) => name).filter((name) => !made.includes(name)), problem: null }
    } catch (err) {
      const left = missing.map(({ name }) => name).filter((name) => !made.includes(name))
      if (signal?.aborted) return { support, made, left, problem: null }
      if (err instanceof StandsStill) return { support, made, left, problem: 'it did not go forward any more' }
      const state = sqlState(err)
      if (state === null || state === undefined || state.startsWith('08') || state.startsWith('57P')) throw err
      return { support, made, left, problem: `SQLSTATE ${state}` }
    }
  } catch (err) {
    throw openingError(err, 'the indexes for the search by meaning')
  } finally {
    // a statement that is still at work goes on without this connection
    await pool.close({ timeout: 0 }).catch(() => {})
  }
}
