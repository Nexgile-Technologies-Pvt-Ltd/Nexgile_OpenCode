/**
 * How the database of a Runtime is, for the report that a customer gives to whoever helps them (docs/agents/report.md).
 *
 * It holds numbers, times, and words of this repository and of PostgreSQL: never a word that somebody of the customer typed, such as the name of an
 * area, a connection, a table of their own or a login. It changes nothing. Each part is asked for itself, because the report is for the day on which
 * something is broken: what does not answer says so, and the rest is there all the same.
 */
import { SQL } from 'bun'
import { sqlState } from '@nexgile/db/src/errors.ts'
import { type AppliedMigration, planMigrations, readMigrationFiles } from '@nexgile/db/src/migrate.ts'
import { LIBRARY_SCHEMA } from '../engine/tables.ts'
import { openingError, PROGRAM_ROLE, STORE_MIGRATIONS_DIR, StoreError } from '../store/index.ts'
import { needsOf } from '../store/open.ts'

/** A part that could not be read, with the code of the reason. */
export interface NotRead {
  notRead: string
}
type Facts = Record<string, unknown>

/** A sick database gets no question that it has to work on for long. */
const PATIENCE_MS = 10_000
const LARGEST = 15
const SCHEMAS = ['public', 'agent_engine', LIBRARY_SCHEMA]
/** What a server, a database or a login may have set in another way, and what then goes wrong or is slow. */
const SERVER_SETTINGS = [
  'autovacuum', 'effective_cache_size', 'idle_in_transaction_session_timeout', 'idle_session_timeout', 'jit', 'lock_timeout', 'maintenance_work_mem', 'max_locks_per_transaction',
  'max_parallel_workers_per_gather', 'max_wal_size', 'max_worker_processes', 'random_page_cost', 'shared_buffers', 'statement_timeout', 'synchronous_commit', 'transaction_timeout', 'wal_level', 'work_mem',
]

const codeOf = (err: unknown): string => (err instanceof StoreError ? err.code : (sqlState(err) ?? (err as { code?: string } | null)?.code ?? 'unknown'))

/** The tables that the migrations of this version make. Another one in the same database is the customer's, and its name too. */
function ownTables(): Set<string> {
  const names = new Set<string>()
  for (const { sql } of readMigrationFiles(STORE_MIGRATIONS_DIR)) for (const [, name] of sql.matchAll(/^\s*create table (?:if not exists )?([a-z_][a-z0-9_.]*)/gim)) names.add(name!.includes('.') ? name! : `public.${name}`)
  return names
}

/** Reads what the database says of itself, with the login of the program and on one connection of its own. Throws a `StoreError` when nothing answers. */
export async function reportDatabase(url: string): Promise<Facts> {
  const sql = new SQL(url, { max: 1, connectionTimeout: 5, idleTimeout: 30 })
  try {
    const began = performance.now()
    let takesNoChanges: boolean
    /** As the login has it: this connection takes another one for itself. */
    let patience: string
    try {
      const [before] = (await sql`select current_setting('transaction_read_only') = 'on' as closed, current_setting('statement_timeout') as patience`) as Array<{ closed: boolean; patience: string }>
      takesNoChanges = before!.closed
      patience = before!.patience
      await sql`select set_config('statement_timeout', ${String(PATIENCE_MS)}, false), set_config('default_transaction_read_only', 'on', false)`
    } catch (err) {
      throw openingError(err, 'report')
    }
    const answeredAfterMs = Math.round(performance.now() - began)
    const part = async <T>(read: () => Promise<T>): Promise<T | NotRead> => {
      try {
        return await read()
      } catch (err) {
        return { notRead: codeOf(err) }
      }
    }
    const first = async (rows: PromiseLike<unknown>): Promise<Facts> => ({ ...(((await rows) as Facts[])[0] ?? {}) })
    return {
      answeredAfterMs,
      server: await part(async () => {
        const asked = Date.now()
        const { now, ...row } = await first(sql`
          select current_setting('server_version') as version, pg_encoding_to_char(d.encoding) as letters, lower('I') = 'i' and upper('i') = 'I' as "knowsSmallLetters", current_setting('TimeZone') as "timeZone",
            pg_is_in_recovery() as "isCopy", current_setting('ssl', true) as encryption, current_setting('max_connections')::int as "mostConnections",
            (select count(*)::int from pg_stat_activity where backend_type = 'client backend') as "openConnections", round(pg_database_size(d.oid) / 1048576.0)::int as "sizeMb",
            age(d.datfrozenxid)::int as "oldestTransaction", clock_timestamp() as now from pg_database d where d.datname = current_database()`)
        return { ...row, takesNoChanges, clockAheadMs: Math.round((now as Date).getTime() - (asked + Date.now()) / 2) }
      }),
      settings: await part(async () => {
        const rows = (await sql`select name, current_setting(name) as value from pg_settings where name in ${sql(SERVER_SETTINGS)} order by name`) as Array<{ name: string; value: string }>
        return Object.fromEntries(rows.map(({ name, value }) => [name, name === 'statement_timeout' ? patience : value]))
      }),
      login: await part(() => first(sql`
        select r.rolsuper as "isSuperuser", exists (select 1 from pg_tables where schemaname = 'public' and tableowner = session_user) as "ownsTables",
          coalesce((select pg_has_role(session_user, p.oid, 'set') from pg_roles p where p.rolname = ${PROGRAM_ROLE}), false) as "mayWorkAsProgram" from pg_roles r where r.rolname = session_user`)),
      extensions: await part(async () => {
        const rows = (await sql`select extname as name, extversion as version from pg_extension where extname in ('plpgsql', 'vector', 'pg_trgm', 'pgcrypto', 'pg_stat_statements') order by 1`) as Array<{ name: string; version: string }>
        return Object.fromEntries(rows.map(({ name, version }) => [name, version]))
      }),
      tables: await part(() => tablesOf(sql)),
      largestTables: await part(() => largestOf(sql)),
      waits: await part(() => first(sql`
        select count(*) filter (where wait_event_type = 'Lock')::int as "forALock", count(*) filter (where state = 'idle in transaction')::int as "idleInTransaction",
          coalesce(round(extract(epoch from max(clock_timestamp() - xact_start)))::int, 0) as "longestTransactionSeconds" from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()`)),
      engine: await part(() => engineOf(sql)),
      studio: await part(() => studioOf(sql)),
    }
  } finally {
    await sql.close().catch(() => {})
  }
}

/** Whether the tables are those of this version. The names of migrations are ours. */
async function tablesOf(sql: SQL): Promise<Facts> {
  const files = readMigrationFiles(STORE_MIGRATIONS_DIR)
  const [there] = (await sql`select to_regclass('public.schema_migrations') is not null as made, to_regclass('public.program_versions') is not null as versions`) as Array<{ made: boolean; versions: boolean }>
  if (!there!.made) return { made: false }
  return await sql.begin(async (tx) => {
    await tx`select set_config('role', ${PROGRAM_ROLE}, true)`
    const applied = (await tx`select id, name, sha256 from schema_migrations order by id`) as AppliedMigration[]
    const versions = there!.versions ? ((await tx`select version, min(migration)::int as "firstMigration" from program_versions group by version order by 2`) as Facts[]) : []
    const plan = planMigrations(files, applied, {})
    return {
      made: true,
      newest: applied.at(-1)?.id ?? 0,
      newestOfThisVersion: files.at(-1)?.id ?? 0,
      missing: plan.pending.map(({ file }) => file),
      inAnotherForm: plan.changed.map(({ file }) => file),
      ofANewerVersion: plan.unknown.map(({ id }) => id),
      thisVersionNeeds: Math.max(0, ...files.map(({ sql: text }) => needsOf(text))),
      versionsThatChangedThem: versions.map((row) => ({ ...row })),
    }
  })
}

async function largestOf(sql: SQL): Promise<Facts> {
  const own = ownTables()
  const rows = (await sql`
    select n.nspname || '.' || c.relname as name, round(pg_total_relation_size(c.oid) / 1048576.0)::int as "sizeMb", greatest(c.reltuples, 0)::bigint::float8 as rows, coalesce(s.n_dead_tup, 0)::float8 as "deadRows",
      greatest(s.last_vacuum, s.last_autovacuum) as "cleanedAt", greatest(s.last_analyze, s.last_autoanalyze) as "countedAt"
    from pg_class c join pg_namespace n on n.oid = c.relnamespace left join pg_stat_user_tables s on s.relid = c.oid
    where c.relkind in ('r', 'p') and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_toast%' order by pg_total_relation_size(c.oid) desc, 1`) as Array<Facts & { name: string; sizeMb: number }>
  const isOwn = ({ name }: { name: string }): boolean => own.has(name) || name.startsWith(`${LIBRARY_SCHEMA}.`) || ['public.schema_migrations', ...SCHEMAS.slice(1).map((schema) => `${schema}.schema_migrations`)].includes(name)
  const others = rows.filter((row) => !isOwn(row))
  return { tables: rows.filter(isOwn).slice(0, LARGEST).map((row) => ({ ...row })), others: { tables: others.length, sizeMb: others.reduce((sum, { sizeMb }) => sum + sizeMb, 0) } }
}

/** Which programs work with this database now, and what the engine has open. */
async function engineOf(sql: SQL): Promise<Facts> {
  const [there] = (await sql`select to_regclass('agent_engine.workers') is not null as made, to_regclass(${`${LIBRARY_SCHEMA}.workflow_status`}) is not null as begun`) as Array<{ made: boolean; begun: boolean }>
  if (!there!.made) return { made: false }
  return await sql.begin(async (tx) => {
    await tx`select set_config('role', ${PROGRAM_ROLE}, true)`
    const programs = (await tx`
      select code_version as version, started_at as "startedAt", round(extract(epoch from now() - seen_at))::int as "seenSecondsAgo" from agent_engine.workers where seen_at > now() - interval '1 day' order by seen_at desc limit 50`) as Facts[]
    const [steps] = (await tx`
      select count(*)::int as open, round(extract(epoch from now() - min(started_at)))::int as "oldestSeconds", count(*) filter (where failures > 0)::int as "failedBefore" from agent_engine.steps where not done`) as Facts[]
    const [waits] = (await tx`select count(*)::int as open, count(*) filter (where until < now())::int as "late" from agent_engine.waits where outcome is null`) as Facts[]
    const runs = there!.begun ? ((await tx.unsafe(`select status, count(*)::int as runs from ${LIBRARY_SCHEMA}.workflow_status group by status order by status`)) as Array<{ status: string; runs: number }>) : []
    return { made: true, programs: programs.map((row) => ({ ...row })), steps: { ...steps }, waits: { ...waits }, runs: Object.fromEntries(runs.map(({ status, runs: count }) => [status, count])) }
  })
}

/** Whether Studio hears this Runtime. Without its name there, its organisation and its address. */
async function studioOf(sql: SQL): Promise<Facts> {
  return await sql.begin(async (tx) => {
    await tx`select set_config('role', ${PROGRAM_ROLE}, true)`
    const [link] = (await tx`
      select paired_at as "pairedAt", heard_at as "heardAt", refused, refused_at as "refusedAt", clock_behind_ms::float8 as "clockBehindMs" from studio_link`) as Facts[]
    return link ? { paired: true, ...link } : { paired: false }
  })
}

export { OWN_CODES } from './codes.ts'
export { type AreaReport, readAreaReport } from '../store/report.ts'
