/**
 * The indexes that find the nearest vectors (`search_vectors`, #1994, and `agent_memory_search`, #2081). No migration can make them: they need pgvector, which may come to a
 * database long after its migrations, and go with it. So `migrateStore` looks after them at its end, with the login of the owner. Without them,
 * the search compares the question with each vector of its shelf.
 *
 * Over an empty table that takes no time. One over a million vectors takes many minutes, and no update may wait for it: `migrateStore` leaves it
 * to `buildSearchIndexes` (build-indexes.ts), which has as long as it needs (#2103).
 */
import { SQL } from 'bun'
import { makeVectorIndex, type MissingVectorIndex, missingVectorIndexes, readVectorSupport, type VectorSupport } from '@nexgile/db/src/vector.ts'
import { sqlState } from '@nexgile/db/src/errors.ts'

/** Of vectors that are not as long as one of these, the rest is filled with zeros, which changes no likeness. pgvector has no index above 4,000 numbers. */
export const VECTOR_SIZES = [384, 768, 1024, 1536, 3072] as const
export type VectorSize = (typeof VECTOR_SIZES)[number]
export const MOST_NUMBERS = VECTOR_SIZES.at(-1)!

export const vectorSizeOf = (numbers: number): VectorSize => {
  const size = VECTOR_SIZES.find((one) => numbers <= one)
  if (size === undefined) throw new RangeError(`A vector has at most ${MOST_NUMBERS} numbers here, and this one has ${numbers}.`)
  return size
}

/** Two programs that make indexes at the same moment do this one after the other. */
export const INDEX_LOCK = 7_241_994
const LOCK_TIMEOUT = '10s'
const STATEMENT_TIMEOUT = '5min'

/** Up to this size of a table, all of its indexes are made within some seconds. That are about 8,000 vectors of 384 numbers. */
export const AT_ONCE_BYTES = 16 * 1024 * 1024

/**
 * More than pgvector takes by itself. A form that stands in thousands of documents is a group of vectors that are nearly the same, and with fewer
 * ties the index does not find its way out of such a group: a question got parts that have nothing to do with it.
 */
export const TIES = { neighbours: 32, chosenFrom: 200 }

export const VECTOR_TABLES = ['search_vectors', 'agent_memory_search'] as const

export const missingIndexes = async (conn: SQL): Promise<MissingVectorIndex[]> => {
  const missing: MissingVectorIndex[] = []
  for (const name of VECTOR_TABLES) missing.push(...(await missingVectorIndexes(conn, { name, lengths: VECTOR_SIZES, ties: TIES })))
  return missing
}

export type IndexesMade = {
  support: VectorSupport
  made: string[]
  /** Those that take long, or that another program makes at this moment. */
  left: string[]
  problem: string | null
}

/** Makes those that take no time. Rejects only when the database is away. An index that cannot be made is a `problem`, and the next run tries again. */
export async function makeSearchIndexes(ownerUrl: string): Promise<IndexesMade> {
  const pool = new SQL(ownerUrl, { max: 1, connectionTimeout: 10 })
  try {
    const conn = await pool.reserve()
    try {
      const support = await readVectorSupport(conn)
      if (support.state !== 'ready') return { support, made: [], left: [], problem: null }
      const made: string[] = []
      try {
        if ((await missingIndexes(conn)).length === 0) return { support, made, left: [], problem: null }
        await conn`select set_config('lock_timeout', ${LOCK_TIMEOUT}, false), set_config('statement_timeout', ${STATEMENT_TIMEOUT}, false)`
        const [lock] = (await conn`select pg_try_advisory_lock(${INDEX_LOCK}) as ours`) as Array<{ ours: boolean }>
        // whoever has it makes all that are missing
        if (!lock!.ours) return { support, made, left: (await missingIndexes(conn)).map(({ name }) => name), problem: null }
        const sizes = (await conn`select name, pg_table_size(to_regclass('public.' || name))::float8 as bytes from unnest(string_to_array(${VECTOR_TABLES.join()}, ',')) as name`) as Array<{ name: string; bytes: number }>
        const left: string[] = []
        for (const one of await missingIndexes(conn)) {
          if ((sizes.find(({ name }) => name === one.table)?.bytes ?? 0) > AT_ONCE_BYTES) left.push(one.name)
          else {
            await makeVectorIndex(conn, one)
            made.push(one.name)
          }
        }
        return { support, made, left, problem: null }
      } catch (err) {
        return { support, made, left: [], problem: `SQLSTATE ${sqlState(err) ?? 'unknown'}` }
      }
    } finally {
      conn.release()
    }
  } finally {
    await pool.close().catch(() => {})
  }
}
