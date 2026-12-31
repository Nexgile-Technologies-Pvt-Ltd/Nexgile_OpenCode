/** How much the storage of a hosted Runtime takes (RDY-8): of its database and of its files. The limit of its size holds for both together (`Whole` of ../whole-part.ts). */
import { SQL } from 'bun'
import type { WholeOptions } from '../whole-part.ts'
import type { StoredFiles } from './export.ts'

/** Looking through the pages of a large database is worth so much of the time, and no more. */
const MOST_OF_TIME = 0.01

/**
 * The bytes of the database without the room in its files that it can use again. PostgreSQL keeps the room of what was deleted and does not make its files smaller, so without this a database that was full once would
 * stay full, whatever somebody deletes. The tables that all databases of a server share are not part of its size, so their free room does not count either. `adminUrl`: only a superuser asks for the free room. The function for it lives as long as the connection, and nothing of it is in a backup or an export.
 */
export function databaseMeter(adminUrl: string, name: string, onProblem: (err: unknown) => void = () => {}): () => Promise<number> {
  const url = new URL(adminUrl)
  url.pathname = `/${name}`
  let free = 0
  let nextAt = Number.NEGATIVE_INFINITY
  return async () => {
    const sql = new SQL(url.toString(), { max: 1, connectionTimeout: 5 })
    try {
      const [{ bytes }] = (await sql`select pg_database_size(current_database())::float8 as bytes`) as [{ bytes: number }]
      if (performance.now() >= nextAt) {
        const began = performance.now()
        try {
          await sql`create function pg_temp.free_room(regclass, bigint) returns smallint as '$libdir/pg_freespacemap', 'pg_freespace' language c strict`.simple()
          const [row] = (await sql`
            select coalesce(sum(pg_temp.free_room(c.oid, page)), 0)::float8 as free
            from pg_class c cross join lateral generate_series(0, pg_relation_size(c.oid) / current_setting('block_size')::int - 1) page where c.relkind in ('r', 't', 'm') and c.relpersistence = 'p' and not c.relisshared`) as [{ free: number }]
          free = row.free
        } catch (err) {
          // then the whole files count
          free = 0
          onProblem(err)
        }
        nextAt = performance.now() + (performance.now() - began) / MOST_OF_TIME
      }
      return Math.max(0, bytes - free)
    } finally {
      await sql.close().catch(() => {})
    }
  }
}

/** All files of the Runtime, in its bucket or in a folder. */
export async function bytesOf(files: StoredFiles): Promise<number> {
  let bytes = 0
  for await (const file of files.list()) bytes += file.bytes
  return bytes
}

export const measureOf = (database: () => Promise<number>, files: StoredFiles): WholeOptions['measure'] => ({ database, files: () => bytesOf(files) })
