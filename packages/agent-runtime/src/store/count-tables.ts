/**
 * Has PostgreSQL look at the tables that hold rows and that it never looked at. After a move to a newer major version, or back from a file of
 * `pg_dump`, it knows nothing of them and reads a whole table for one row. Its own clean-up comes by after some minutes, and to a table that
 * nobody changes it never comes.
 */
import { SQL } from 'bun'
import { openingError } from './errors.ts'

/** Smaller ones are read in no time, whatever PostgreSQL thinks of them, and a new database has only such. */
const LARGE = 256 * 1024

/**
 * How many tables it looked at now, with the login of their owner. Programs may work on them meanwhile. `problem`: why it could not look at all of
 * them. Nothing is wrong then but the time that questions take. A server that forgot what it did, as after a crash, looks at them once more.
 */
export async function countTables(ownerUrl: string): Promise<{ tables: number; problem: string | null }> {
  let tables = 0
  const sql = new SQL(ownerUrl, { max: 1, connectionTimeout: 10 })
  try {
    // those of others in the same database are not ours to touch
    const uncounted = (await sql`
      select s.schemaname as schema, s.relname as name from pg_stat_user_tables s join pg_class c on c.oid = s.relid
      where s.last_analyze is null and s.last_autoanalyze is null and pg_table_size(s.relid) >= ${LARGE}::int and pg_has_role(c.relowner, 'usage') order by 1, 2`) as { schema: string; name: string }[]
    for (const { schema, name } of uncounted) {
      await sql`analyze ${sql(schema)}.${sql(name)}`
      tables++
    }
    return { tables, problem: null }
  } catch (err) {
    const problem = openingError(err, 'the statistics of the tables')
    return { tables, problem: problem instanceof Error ? problem.message : String(problem) }
  } finally {
    await sql.close().catch(() => {})
  }
}
