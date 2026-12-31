/**
 * How it is seen that a restored database is the one of before (RDY-7). With each daily copy, the rows of every table are counted at one moment to which PostgreSQL can come back exactly, a named point in its log. The
 * tried restore goes to that point, counts again, and both have to be the same. Of tables that are not large the content is added up too, so a changed value is noticed as well as a missing row.
 */
import { SQL } from 'bun'

export interface TableCount {
  rows: number
  /** Of the content. Null: the table is large, and its rows alone are counted. */
  sum: string | null
}
export type Counts = Record<string, TableCount>

/** Up to this size a table is read as a whole. */
const SMALL_BYTES = 64 * 1024 * 1024
const PAUSE_MS = 20
/** So long a moment is looked for in which nothing is being written. */
const LOOK_MS = 60_000

const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`

/** As one person, with one way to write a value: what it says depends on nothing but the rows. */
async function countIn(sql: Pick<SQL, 'unsafe'>): Promise<Counts> {
  await sql.unsafe(`set local timezone = 'UTC'; set local datestyle = 'ISO, YMD'; set local intervalstyle = 'postgres'; set local bytea_output = 'hex'; set local extra_float_digits = 1; set local search_path = pg_catalog`).simple()
  const tables = (await sql.unsafe(`
    select n.nspname as schema, c.relname as name, pg_table_size(c.oid)::float8 as bytes from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and c.relpersistence = 'p' and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname !~ '^pg_' order by 1, 2`)) as Array<{ schema: string; name: string; bytes: number }>
  const counts: Counts = {}
  for (const { schema, name, bytes } of tables) {
    const isSmall = bytes <= SMALL_BYTES
    const [row] = (await sql.unsafe(`select count(*)::float8 as rows, ${isSmall ? `coalesce(sum(hashtextextended(t::text, 0)::numeric), 0)::text` : 'null'} as sum from ${quoted(schema)}.${quoted(name)} t`)) as [TableCount]
    counts[`${schema}.${name}`] = { rows: row.rows, sum: row.sum }
  }
  return counts
}

/** `adminUrl`: a superuser, who sees the rows of every area. */
export async function countRows(adminUrl: string): Promise<Counts> {
  const sql = new SQL(adminUrl, { max: 1 })
  try {
    return await sql.begin('isolation level repeatable read read only', (tx) => countIn(tx))
  } finally {
    await sql.close()
  }
}

export interface Mark {
  /** The name of the point. */
  point: string
  at: Date
  /** The piece of the log in which the point is. */
  file: string
  /** Null: there was no moment in which nothing was written. The record proves itself without it. */
  counts: Counts | null
}

/**
 * Sets the point `name` in the log, and counts what the database has at that point.
 *
 * What a transaction sees and a place in the log are two things. They are the same when no transaction was under way and none began in between: PostgreSQL gives each one that writes a number, so the
 * numbers before and after say it.
 */
export async function markPoint(adminUrl: string, name: string, lookMs = LOOK_MS): Promise<Mark> {
  if (!/^[a-z0-9_]{1,60}$/.test(name)) throw new Error('This is no name of a point')
  const [seeing, writing] = [new SQL(adminUrl, { max: 1 }), new SQL(adminUrl, { max: 1 })]
  const nextNumber = async (): Promise<bigint> => {
    const [row] = (await writing.unsafe(`select pg_current_xact_id()::text as id`)) as [{ id: string }]
    return BigInt(row.id)
  }
  try {
    const until = performance.now() + lookMs
    for (let tries = 0; ; tries++) {
      const isGivenUp = performance.now() > until
      const before = await nextNumber()
      const found = await seeing.begin('isolation level repeatable read read only', async (tx) => {
        const [seen] = (await tx.unsafe(`select pg_snapshot_xmin(s)::text as low, pg_snapshot_xmax(s)::text as high from pg_current_snapshot() s`)) as [{ low: string; high: string }]
        const isQuiet = BigInt(seen.low) === before + 1n && BigInt(seen.high) === before + 1n
        if (!isQuiet && !isGivenUp) return null
        // several points with one name: a restore stops at the first one, so each try has its own number
        const point = `${name}_${tries}`
        const [made] = (await writing.unsafe(`select clock_timestamp() as at, pg_walfile_name(pg_create_restore_point('${point}')) as file`)) as [{ at: Date; file: string }]
        const isSame = isQuiet && (await nextNumber()) === before + 1n
        if (!isSame && !isGivenUp) return null
        return { ...made, point, counts: isSame ? await countIn(tx) : null }
      })
      if (found) return found
      await Bun.sleep(PAUSE_MS)
    }
  } finally {
    await Promise.all([seeing.close(), writing.close()])
  }
}

/** The tables in which they differ. */
export const differences = (before: Counts, now: Counts): string[] =>
  [...new Set([...Object.keys(before), ...Object.keys(now)])].filter((name) => before[name]?.rows !== now[name]?.rows || (before[name]!.sum !== null && now[name]!.sum !== null && before[name]!.sum !== now[name]!.sum)).sort()

export const rowsOf = (counts: Counts): number => Object.values(counts).reduce((sum, { rows }) => sum + rows, 0)
